import { Inject, Injectable } from '@nestjs/common';
import {
  condicionesGrilla,
  type CampoGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql as dia, listaIds as lista } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { FilaNominaPrima, InasistenciaPrima, RangoPrima } from './primas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dinero = (v: unknown) => Decimal.desdeValorPhp(texto(v) ?? 0);

/** Estado del comprobante de egreso validado (integros_comprobantes_egresos.estado). */
const EGRESO_VALIDADO = 10;
/** Estado anulado de notas y egresos. */
const ANULADO = 20;

/** Tablas opcionales que usa la pantalla de primas (módulo integros y anticipos de prima). */
const ANTICIPOS = 'nomina_prima_anticipos';
const EGRESOS = 'integros_comprobantes_egresos';
const ASIENTOS = 'integros_accounting_bookkeeping';
const NOTAS = 'integros_notas_contables';

/** Empleado de la grilla de primas. */
export interface EmpleadoPrima {
  id: number;
  nombre: string;
  genero: string | null;
  salario: Decimal;
  ingreso: string | null;
  cedula: string | null;
  viveCerca: boolean;
  tipoContrato: number | null;
}

/** Prima registrada (llx_prima) pendiente de egreso. */
export interface PrimaPendienteFila {
  id: number;
  idUsuario: number;
  nombre: string;
  genero: string | null;
  semestre: number;
  anio: number;
  dias: number;
  base: Decimal;
  valor: Decimal;
  anticipado: Decimal;
  idEgreso: number;
}

/** Fila del detalle del historial de un semestre. */
export interface PrimaHistorialFila {
  id: number;
  idUsuario: number;
  nombre: string;
  cedula: string | null;
  ingreso: string | null;
  dias: number;
  base: Decimal;
  valor: Decimal;
  tms: string | null;
  idEgreso: number;
  estadoEgreso: number | null;
  refEgreso: string | null;
  anio: number;
  semestre: number;
}

/** Prima creada en "Crear Primas" con lo necesario para pagarla con egreso. */
export interface PrimaCreadaFila {
  id: number;
  valor: Decimal;
  dias: number;
  /** Tiene egreso validado. */
  pagada: boolean;
  refEgreso: string | null;
  /** Nóminas del semestre (no anuladas) que ya la incluyen. */
  enNomina: number;
}

/** Anticipo de prima registrado. */
export interface AnticipoFila {
  id: number;
  idUsuario: number;
  fecha: string;
  valor: Decimal;
  retencion: Decimal;
  neto: Decimal;
  refEgreso: string | null;
  vigente: boolean;
}

/** Cuentas de un concepto contable según el rol de nómina del empleado. */
export interface CuentaConcepto {
  debito: string | null;
  credito: string | null;
  centroCosto: number | null;
}

/** Campos filtrables de las grillas de primas (expresiones SQL fijas). */
export const CAMPOS_PENDIENTES = {
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  pri_rowid: { sql: 'p.rowid', tipo: 'numero' },
  anio: { sql: 'YEAR(p.fecha)', tipo: 'numero' },
  semestre: { sql: 'p.semestre', tipo: 'numero' },
  valor_prima: { sql: 'p.valor_prima', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoPendientes = keyof typeof CAMPOS_PENDIENTES;

export const CAMPOS_HISTORIAL = {
  ref: { sql: "CONCAT(YEAR(p.fecha), '-', p.semestre)", tipo: 'texto' },
  anio: { sql: 'YEAR(p.fecha)', tipo: 'numero' },
  semestre: { sql: 'p.semestre', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorial = keyof typeof CAMPOS_HISTORIAL;

export const CAMPOS_ANTICIPOS = {
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  cedula: { sql: 'ue.cedula', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoAnticipos = keyof typeof CAMPOS_ANTICIPOS;

/** Contratos civiles (prestación de servicios, honorarios): sin prima. NULL no lo es. */
const LABORAL = sql`COALESCE(ue.tipo_contrato, 0) NOT IN (106, 109)`;

/**
 * SQL de la pantalla de primas (api_primas.class.php y nomina_prima_anticipos.class.php):
 * llx_prima, llx_nomina_prima_anticipos, lo liquidado en llx_nomina_liquidador, novedades
 * (inasistencias, licencias, vacaciones), bonos recurrentes, cuentas del rol y saldos contables.
 */
@Injectable()
export class PrimasRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Tablas opcionales instaladas (anticipos, egresos, asientos). */
  async opcionales(ej: LegacyEjecutor = this.db): Promise<Set<string>> {
    return this.base.tablasExistentes([ANTICIPOS, EGRESOS, ASIENTOS, NOTAS], ej);
  }

  private empleado(o: Fila): EmpleadoPrima {
    return {
      id: entero(o.rowid),
      nombre: texto(o.fullname) ?? '',
      genero: texto(o.gender),
      salario: dinero(o.salary),
      ingreso: texto(o.ingreso),
      cedula: texto(o.cedula),
      viveCerca: entero(o.notlivefar) === 1,
      tipoContrato: enteroONulo(o.tipo_contrato),
    };
  }

  private static readonly COLUMNAS = sql`u.rowid, CONCAT(u.firstname, ' ', u.lastname) AS fullname,
    u.gender, u.salary, ${dia(sql`ue.fechaingreso`)} AS ingreso, ue.cedula, ue.notlivefar,
    ue.tipo_contrato`;

  /**
   * Empleados con prima pendiente de registrar en el semestre (listPrimasUsuarios): activos, del
   * grupo de nómina, con fecha de ingreso, contrato laboral, con al menos una nómina liquidada
   * (status 1 o 2) en el semestre y sin prima ya registrada.
   */
  async pendientesDeRegistrar(
    idGrupo: number,
    rango: { desde: string; hasta: string; anio: number; semestre: number },
    pagina: { desde: number; cantidad: number } | null,
    soloIds?: readonly number[],
  ): Promise<{ filas: EmpleadoPrima[]; total: number }> {
    if (soloIds && soloIds.length === 0) return { filas: [], total: 0 };
    const where = sql`u.statut = 1 AND ue.fechaingreso IS NOT NULL AND ${LABORAL}
      AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                  WHERE ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo})
      AND EXISTS (SELECT 1 FROM ${t('nomina_liquidador')} nl
                  WHERE nl.fk_user = u.rowid AND nl.status IN (1, 2)
                    AND nl.periodo_inicio >= ${rango.desde} AND nl.periodo_fin <= ${rango.hasta})
      AND NOT EXISTS (SELECT 1 FROM ${t('prima')} p
                      WHERE p.fk_user = u.rowid AND YEAR(p.fecha) = ${rango.anio}
                        AND p.semestre = ${rango.semestre})
      ${soloIds ? sql`AND u.rowid IN (${lista(soloIds)})` : sql``}`;
    const desde = sql`FROM ${t('user')} u
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid WHERE ${where}`;
    const [c] = await this.filas(sql`SELECT COUNT(*) AS n ${desde}`);
    const limite = pagina ? sql`LIMIT ${pagina.cantidad} OFFSET ${pagina.desde}` : sql``;
    const filas = await this.filas(
      sql`SELECT ${PrimasRepositorio.COLUMNAS} ${desde} ORDER BY u.rowid ASC ${limite}`,
    );
    return { filas: filas.map((o) => this.empleado(o)), total: entero(c?.n) };
  }

  /** Un empleado de la entidad (para el anticipo); null si no existe. */
  async empleadoPorId(id: number, entidad: number): Promise<EmpleadoPrima | null> {
    const [o] = await this.filas(
      sql`SELECT ${PrimasRepositorio.COLUMNAS} FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entidad})`,
    );
    return o ? this.empleado(o) : null;
  }

  /** Nóminas liquidadas (status 1 o 2) de los empleados dentro del rango, por empleado. */
  async nominas(
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<Map<number, FilaNominaPrima[]>> {
    const out = new Map<number, FilaNominaPrima[]>();
    if (ids.length === 0) return out;
    for (const o of await this.filas(
      sql`SELECT fk_user, ${dia(sql`periodo_inicio`)} AS inicio, ${dia(sql`periodo_fin`)} AS fin,
                 dias_trabajados + COALESCE(dias_descanso_vacaciones, 0) AS dias,
                 total_devengado, COALESCE(valor_vacaciones_periodo, 0) AS vacaciones,
                 COALESCE(valor_prima_periodo, 0) AS prima,
                 COALESCE(auxilio_transporte, 0) AS auxilio, COALESCE(basico, 0) AS basico
          FROM ${t('nomina_liquidador')}
          WHERE fk_user IN (${lista(ids)}) AND status IN (1, 2)
            AND periodo_inicio >= ${desde} AND periodo_fin <= ${hasta}
          ORDER BY periodo_inicio, rowid`,
    )) {
      const id = entero(o.fk_user);
      const l = out.get(id) ?? [];
      l.push({
        inicio: texto(o.inicio) ?? '',
        fin: texto(o.fin) ?? '',
        dias: entero(o.dias),
        devengado: dinero(o.total_devengado),
        vacaciones: dinero(o.vacaciones),
        prima: dinero(o.prima),
        auxilio: dinero(o.auxilio),
        basico: dinero(o.basico),
      });
      out.set(id, l);
    }
    return out;
  }

  /**
   * Inasistencias no remuneradas / suspensiones y licencias no remuneradas que tocan el rango, con
   * el último día ausente (la lectura única de la base común), separadas como las usa la prima.
   */
  async noComputables(
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<{
    inasistencias: Map<number, InasistenciaPrima[]>;
    licencias: Map<number, RangoPrima[]>;
  }> {
    const inasistencias = new Map<number, InasistenciaPrima[]>();
    const licencias = new Map<number, RangoPrima[]>();
    for (const [id, lista] of await this.base.novedadesNoComputables(ids, desde, hasta)) {
      for (const n of lista) {
        if (n.tipo === 'licencia_no_remunerada') {
          licencias.set(id, [...(licencias.get(id) ?? []), { desde: n.desde, hasta: n.hasta }]);
        } else {
          const i = { desde: n.desde, hasta: n.hasta, suspension: n.tipo === 'suspension' };
          inasistencias.set(id, [...(inasistencias.get(id) ?? []), i]);
        }
      }
    }
    return { inasistencias, licencias };
  }

  /** Vacaciones que tocan el rango (vuelve_vacaciones es el último día: inclusivo). */
  async vacaciones(
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<Map<number, RangoPrima[]>> {
    const out = new Map<number, RangoPrima[]>();
    if (ids.length === 0) return out;
    for (const o of await this.filas(
      sql`SELECT fk_user, ${dia(sql`inicia_vacaciones`)} AS desde,
                 ${dia(sql`vuelve_vacaciones`)} AS hasta
          FROM ${t('vacaciones')}
          WHERE fk_user IN (${lista(ids)})
            AND inicia_vacaciones <= ${hasta} AND vuelve_vacaciones >= ${desde}
          ORDER BY inicia_vacaciones`,
    )) {
      const d = texto(o.desde);
      const h = texto(o.hasta);
      if (!d || !h) continue;
      const id = entero(o.fk_user);
      const l = out.get(id) ?? [];
      l.push({ desde: d, hasta: h });
      out.set(id, l);
    }
    return out;
  }

  /** Bonos recurrentes vigentes en una fecha (constitutivos de salario), sumados por empleado. */
  async bonosRecurrentes(ids: readonly number[], fecha: string): Promise<Map<number, Decimal>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT ub.fk_user, COALESCE(SUM(ub.value), 0) AS total
          FROM ${t('user_bonus')} ub
          INNER JOIN ${t('c_bonos_recurrentes')} br ON ub.fk_object = br.rowid
          WHERE br.active = 1 AND ub.fk_user IN (${lista(ids)})
            AND (ub.fecha_inicio IS NULL OR ub.fecha_inicio <= ${fecha})
            AND (ub.fecha_fin IS NULL OR ub.fecha_fin >= ${fecha})
          GROUP BY ub.fk_user`,
    );
    return new Map(f.map((o) => [entero(o.fk_user), dinero(o.total)]));
  }

  /** Anticipado vigente (egreso validado) por empleado en el semestre; null = todos. */
  async anticiposVigentes(
    anio: number,
    semestre: number,
    ids: readonly number[] | null,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, Decimal>> {
    if (ids && ids.length === 0) return new Map();
    const opc = await this.opcionales(ej);
    if (!opc.has(ANTICIPOS) || !opc.has(EGRESOS)) return new Map();
    const f = await this.filas(
      sql`SELECT a.fk_user, SUM(a.valor) AS valor
          FROM ${t(ANTICIPOS)} a
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = a.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE a.anio = ${anio} AND a.semestre = ${semestre}
            ${ids ? sql`AND a.fk_user IN (${lista(ids)})` : sql``}
          GROUP BY a.fk_user`,
      ej,
    );
    return new Map(f.map((o) => [entero(o.fk_user), dinero(o.valor)]));
  }

  /** Anticipos (vigentes o anulados) de los empleados en el semestre. */
  async anticipos(
    ids: readonly number[],
    anio: number,
    semestre: number,
  ): Promise<Map<number, AnticipoFila[]>> {
    const out = new Map<number, AnticipoFila[]>();
    if (ids.length === 0) return out;
    const opc = await this.opcionales();
    if (!opc.has(ANTICIPOS)) return out;
    const conEgresos = opc.has(EGRESOS);
    for (const o of await this.filas(
      sql`SELECT a.rowid, a.fk_user, ${dia(sql`a.fecha_pago`)} AS fecha, a.valor, a.retencion, a.neto,
                 ${conEgresos ? sql`ce.ref AS ref_egreso, ce.estado` : sql`NULL AS ref_egreso, NULL AS estado`}
          FROM ${t(ANTICIPOS)} a
          ${conEgresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON ce.rowid = a.fk_egreso` : sql``}
          WHERE a.fk_user IN (${lista(ids)}) AND a.anio = ${anio} AND a.semestre = ${semestre}
          ORDER BY a.fecha_pago, a.rowid`,
    )) {
      const id = entero(o.fk_user);
      const l = out.get(id) ?? [];
      l.push({
        id: entero(o.rowid),
        idUsuario: id,
        fecha: texto(o.fecha) ?? '',
        valor: dinero(o.valor),
        retencion: dinero(o.retencion),
        neto: dinero(o.neto),
        refEgreso: texto(o.ref_egreso),
        vigente: entero(o.estado) === EGRESO_VALIDADO,
      });
      out.set(id, l);
    }
    return out;
  }

  /** Empleados con prima del semestre ya registrada en "Crear Primas" (llx_prima). */
  async conPrimaRegistrada(
    ids: readonly number[],
    anio: number,
    semestre: number,
    ej: LegacyEjecutor = this.db,
    bloquear = false,
  ): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const f = await this.filas(
      sql`SELECT fk_user FROM ${t('prima')}
          WHERE fk_user IN (${lista(ids)}) AND YEAR(fecha) = ${anio} AND semestre = ${semestre}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
      ej,
    );
    return new Set(f.map((o) => entero(o.fk_user)));
  }

  /**
   * Prima creada en "Crear Primas" de cada empleado en el semestre, con su egreso y cuántas nóminas
   * del semestre (no anuladas) ya la incluyen (anticiposPrima, 31d7b63). La primera por empleado.
   */
  async primasCreadas(
    ids: readonly number[],
    anio: number,
    semestre: number,
  ): Promise<Map<number, PrimaCreadaFila>> {
    const out = new Map<number, PrimaCreadaFila>();
    if (ids.length === 0) return out;
    const conEgresos = (await this.opcionales()).has(EGRESOS);
    const { desde, hasta } =
      semestre === 1
        ? { desde: `${anio}-01-01`, hasta: `${anio}-06-30` }
        : { desde: `${anio}-07-01`, hasta: `${anio}-12-31` };
    for (const o of await this.filas(
      sql`SELECT p.rowid, p.fk_user, p.valor_prima, p.dias_trabajados,
                 ${conEgresos ? sql`ce.estado AS egreso_estado, ce.ref AS egreso_ref` : sql`NULL AS egreso_estado, NULL AS egreso_ref`},
                 (SELECT COUNT(*) FROM ${t('nomina_liquidador')} nl
                   WHERE nl.fk_user = p.fk_user AND nl.status <> 3 AND nl.valor_prima_periodo > 0
                     AND nl.periodo_inicio BETWEEN ${desde} AND ${`${hasta} 23:59:59`}) AS en_nomina
          FROM ${t('prima')} p
          ${conEgresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso` : sql``}
          WHERE p.fk_user IN (${lista(ids)}) AND YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre}
          ORDER BY p.rowid`,
    )) {
      const id = entero(o.fk_user);
      if (out.has(id)) continue;
      out.set(id, {
        id: entero(o.rowid),
        valor: dinero(o.valor_prima),
        dias: entero(o.dias_trabajados),
        pagada: entero(o.egreso_estado) === EGRESO_VALIDADO,
        refEgreso: texto(o.egreso_ref),
        enNomina: entero(o.en_nomina),
      });
    }
    return out;
  }

  /** Bloquea los empleados (serializa el registro de primas de los mismos empleados). */
  async bloquearUsuarios(tx: LegacyEjecutor, ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.filas(
      sql`SELECT rowid FROM ${t('user')} WHERE rowid IN (${lista(ids)}) ORDER BY rowid FOR UPDATE`,
      tx,
    );
  }

  /** Inserta una prima (llx_prima). */
  async insertarPrima(
    tx: LegacyEjecutor,
    p: {
      idAutor: number;
      semestre: number;
      idUsuario: number;
      fecha: string;
      tms: string;
      acumulado: Decimal;
      dias: number;
      valor: Decimal;
      base: Decimal;
      novedades: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('prima')}
            (tms, fk_user_creat, semestre, fk_user, fecha, devengado_acumulado, dias_trabajados,
             valor_prima, base_prima, novedades)
          VALUES (${p.tms}, ${p.idAutor}, ${p.semestre}, ${p.idUsuario}, ${p.fecha},
                  ${p.acumulado.toString()}, ${p.dias}, ${p.valor.toString()},
                  ${p.base.toString()}, ${p.novedades})`,
    );
    return entero((r as unknown as { insertId?: number }).insertId);
  }

  /**
   * Cuentas de un concepto (c_nomina_config_contable) según el rol de nómina del empleado
   * (getCuentaYCentroCostosPorConceptoRol); null si el rol no lo tiene.
   */
  async cuentaConcepto(idUsuario: number, codigo: string): Promise<CuentaConcepto | null> {
    const [o] = await this.filas(
      sql`SELECT cc.cuenta_debito, cc.cuenta_credito, ue.fk_centro_costo
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          INNER JOIN ${t('user_extrafields')} ue ON ue.rol_nomina = cc.fk_rol
          WHERE ue.fk_object = ${idUsuario} AND c.codigo_concepto = ${codigo}
            AND cc.active = 1 AND c.active = 1
          LIMIT 1`,
    );
    if (!o) return null;
    const vacio = (v: unknown) => {
      const s = texto(v);
      return s && s.trim() !== '' ? s : null;
    };
    return {
      debito: vacio(o.cuenta_debito),
      credito: vacio(o.cuenta_credito),
      centroCosto: enteroONulo(o.fk_centro_costo),
    };
  }

  /** Nombre y rol de nómina del empleado (nominaErrorCuentaRol). */
  async rolDe(
    idUsuario: number,
  ): Promise<{ nombre: string; idRol: number | null; rol: string | null }> {
    const [o] = await this.filas(
      sql`SELECT CONCAT(u.firstname, ' ', u.lastname) AS nombre, ue.rol_nomina, r.descripcion AS rol
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = ue.rol_nomina
          WHERE u.rowid = ${idUsuario} LIMIT 1`,
    );
    const idRol = enteroONulo(o?.rol_nomina);
    return {
      nombre: (texto(o?.nombre) ?? '').trim() || `#${idUsuario}`,
      idRol: idRol && idRol > 0 ? idRol : null,
      rol: texto(o?.rol),
    };
  }

  /**
   * Saldo de una cuenta de provisión del empleado (créditos − débitos), sin notas ni egresos
   * anulados (NominaVacacionesPagos::saldoProvision). 0 sin el módulo contable.
   */
  async saldoProvision(cuenta: string, idUsuario: number): Promise<Decimal> {
    const opc = await this.opcionales();
    if (!opc.has(ASIENTOS)) return Decimal.CERO;
    const notas = opc.has(NOTAS);
    const egresos = opc.has(EGRESOS);
    const [o] = await this.filas(
      sql`SELECT COALESCE(SUM(b.credit) - SUM(b.debit), 0) AS total
          FROM ${t(ASIENTOS)} b
          ${notas ? sql`LEFT JOIN ${t(NOTAS)} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc` : sql``}
          ${egresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc` : sql``}
          WHERE b.numero_compte = ${cuenta} AND b.fk_tercero = ${idUsuario} AND b.tipo_tercero = 3
            ${notas ? sql`AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> ${ANULADO})` : sql``}
            ${egresos ? sql`AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> ${ANULADO})` : sql``}`,
    );
    return dinero(o?.total).redondear(0);
  }

  /**
   * Primas registradas sin egreso o con egreso sin validar (primasPendientesEgreso), con el saldo
   * después de los anticipos vigentes; las que ya quedaron en 0 no salen.
   */
  async pendientesDeEgreso(
    c: ConsultaGrilla<CampoPendientes>,
    entidad: number,
  ): Promise<{ filas: PrimaPendienteFila[]; total: number }> {
    const opc = await this.opcionales();
    const conEgresos = opc.has(EGRESOS);
    const conAnticipos = opc.has(ANTICIPOS) && conEgresos;
    const anticipado = conAnticipos
      ? sql`COALESCE((SELECT SUM(a.valor) FROM ${t(ANTICIPOS)} a
            INNER JOIN ${t(EGRESOS)} cea ON cea.rowid = a.fk_egreso AND cea.estado = ${EGRESO_VALIDADO}
            WHERE a.fk_user = p.fk_user AND a.anio = YEAR(p.fecha) AND a.semestre = p.semestre), 0)`
      : sql`0`;
    const sinEgreso = conEgresos
      ? sql`(p.fk_egreso IS NULL OR p.fk_egreso = 0
             OR (ce.rowid IS NOT NULL AND COALESCE(ce.estado, 0) <> ${EGRESO_VALIDADO}))`
      : sql`(p.fk_egreso IS NULL OR p.fk_egreso = 0)`;
    const desde = sql`FROM ${t('prima')} p
      INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
      ${conEgresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso` : sql``}
      WHERE u.entity IN (0, ${entidad}) AND ${sinEgreso}
        AND p.valor_prima - ${anticipado} > 0
        AND ${condicionesGrilla(CAMPOS_PENDIENTES, c.filtros)}`;
    const [n] = await this.filas(sql`SELECT COUNT(*) AS n ${desde}`);
    const orden = ordenGrilla(CAMPOS_PENDIENTES, c.orden, sql`p.rowid DESC`, 'p.rowid DESC');
    const filas = await this.filas(
      sql`SELECT p.rowid, p.fk_user, p.semestre, YEAR(p.fecha) AS anio, p.dias_trabajados,
                 p.base_prima, p.valor_prima, p.fk_egreso, u.gender,
                 CONCAT(u.firstname, ' ', u.lastname) AS fullname, ${anticipado} AS anticipado
          ${desde} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    return {
      total: entero(n?.n),
      filas: filas.map((o) => ({
        id: entero(o.rowid),
        idUsuario: entero(o.fk_user),
        nombre: texto(o.fullname) ?? '',
        genero: texto(o.gender),
        semestre: entero(o.semestre),
        anio: entero(o.anio),
        dias: entero(o.dias_trabajados),
        base: dinero(o.base_prima),
        valor: dinero(o.valor_prima),
        anticipado: dinero(o.anticipado),
        idEgreso: entero(o.fk_egreso),
      })),
    };
  }

  /** Semestres con primas registradas (Historial), con su total y cuántos empleados. */
  async historial(
    c: ConsultaGrilla<CampoHistorial>,
    anio: number | null,
    entidad: number,
  ): Promise<{
    grupos: Array<{ anio: number; semestre: number; valor: Decimal; empleados: number }>;
    total: number;
  }> {
    const where = sql`u.entity IN (0, ${entidad}) AND ${condicionesGrilla(CAMPOS_HISTORIAL, c.filtros)}
      ${anio ? sql`AND YEAR(p.fecha) = ${anio}` : sql``}`;
    const desde = sql`FROM ${t('prima')} p INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
      WHERE ${where}`;
    const [n] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM (SELECT 1 ${desde} GROUP BY YEAR(p.fecha), p.semestre) g`,
    );
    const orden = ordenGrilla(
      CAMPOS_HISTORIAL,
      c.orden,
      sql`anio DESC, p.semestre DESC`,
      'p.semestre DESC',
    );
    const filas = await this.filas(
      sql`SELECT YEAR(p.fecha) AS anio, p.semestre, SUM(p.valor_prima) AS valor,
                 COUNT(p.rowid) AS empleados
          ${desde} GROUP BY YEAR(p.fecha), p.semestre
          ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    return {
      total: entero(n?.n),
      grupos: filas.map((o) => ({
        anio: entero(o.anio),
        semestre: entero(o.semestre),
        valor: dinero(o.valor),
        empleados: entero(o.empleados),
      })),
    };
  }

  /** Detalle por empleado de varios semestres del historial. */
  async detalleHistorial(
    semestres: ReadonlyArray<{ anio: number; semestre: number }>,
    entidad: number,
  ): Promise<PrimaHistorialFila[]> {
    if (semestres.length === 0) return [];
    const egresos = (await this.opcionales()).has(EGRESOS);
    const cual = sql.join(
      semestres.map((s) => sql`(YEAR(p.fecha) = ${s.anio} AND p.semestre = ${s.semestre})`),
      sql` OR `,
    );
    const f = await this.filas(
      sql`SELECT p.rowid, p.fk_user, p.dias_trabajados, p.base_prima, p.valor_prima, p.tms,
                 p.fk_egreso, YEAR(p.fecha) AS anio, p.semestre, ue.cedula,
                 ${dia(sql`ue.fechaingreso`)} AS ingreso,
                 CONCAT(u.firstname, ' ', u.lastname) AS fullname,
                 ${egresos ? sql`ce.estado AS egreso_estado, ce.ref AS ref_egreso` : sql`NULL AS egreso_estado, NULL AS ref_egreso`}
          FROM ${t('prima')} p
          INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          ${egresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso` : sql``}
          WHERE u.entity IN (0, ${entidad}) AND (${cual})
          ORDER BY u.lastname ASC, p.rowid ASC`,
    );
    return f.map((o) => ({
      id: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      nombre: texto(o.fullname) ?? '',
      cedula: texto(o.cedula),
      ingreso: texto(o.ingreso),
      dias: entero(o.dias_trabajados),
      base: dinero(o.base_prima),
      valor: dinero(o.valor_prima),
      tms: texto(o.tms),
      idEgreso: entero(o.fk_egreso),
      estadoEgreso: enteroONulo(o.egreso_estado),
      refEgreso: texto(o.ref_egreso),
      anio: entero(o.anio),
      semestre: entero(o.semestre),
    }));
  }

  /**
   * Primas del semestre bloqueadas para borrarlas; cuántas tienen egreso validado (esas no se
   * pueden borrar).
   */
  async primasDelSemestre(
    tx: LegacyEjecutor,
    anio: number,
    semestre: number,
    entidad: number,
  ): Promise<{ ids: number[]; conEgresoValidado: number }> {
    const egresos = (await this.opcionales(tx)).has(EGRESOS);
    const f = await this.filas(
      sql`SELECT p.rowid, ${egresos ? sql`ce.estado` : sql`NULL AS estado`}
          FROM ${t('prima')} p
          INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
          ${egresos ? sql`LEFT JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso` : sql``}
          WHERE YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre} AND u.entity IN (0, ${entidad})
          FOR UPDATE`,
      tx,
    );
    return {
      ids: f.map((o) => entero(o.rowid)),
      conEgresoValidado: f.filter((o) => entero(o.estado) === EGRESO_VALIDADO).length,
    };
  }

  async borrarPrimas(tx: LegacyEjecutor, ids: readonly number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const [r] = await tx.execute(sql`DELETE FROM ${t('prima')} WHERE rowid IN (${lista(ids)})`);
    return entero((r as unknown as { affectedRows?: number }).affectedRows);
  }

  /**
   * Empleados de la pestaña de anticipos: activos, del grupo de nómina, contrato laboral e
   * ingresados hasta el corte.
   */
  async empleadosAnticipos(
    idGrupo: number,
    corte: string,
    c: ConsultaGrilla<CampoAnticipos>,
  ): Promise<{ filas: EmpleadoPrima[]; total: number }> {
    const desde = sql`FROM ${t('user')} u
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      WHERE u.statut = 1 AND ue.fechaingreso IS NOT NULL AND ue.fechaingreso <= ${corte} AND ${LABORAL}
        AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                    WHERE ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo})
        AND ${condicionesGrilla(CAMPOS_ANTICIPOS, c.filtros)}`;
    const [n] = await this.filas(sql`SELECT COUNT(*) AS n ${desde}`);
    const orden = ordenGrilla(
      CAMPOS_ANTICIPOS,
      c.orden,
      sql`u.firstname, u.lastname, u.rowid`,
      'u.rowid',
    );
    const filas = await this.filas(
      sql`SELECT ${PrimasRepositorio.COLUMNAS} ${desde}
          ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    return { filas: filas.map((o) => this.empleado(o)), total: entero(n?.n) };
  }

  /** Cuentas bancarias abiertas de la entidad (getMetodosPago). */
  async metodosPago(
    entidad: number,
  ): Promise<Array<{ id: number; code: string | null; label: string | null }>> {
    const f = await this.filas(
      sql`SELECT rowid, account_number, label FROM ${t('bank_account')}
          WHERE rowid > 0 AND clos = 0 AND entity IN (0, ${entidad}) ORDER BY label, rowid`,
    );
    return f.map((o) => ({
      id: entero(o.rowid),
      code: texto(o.account_number),
      label: texto(o.label),
    }));
  }

  /** Empleados activos del grupo de nómina (tarjeta de la pantalla). */
  async empleadosDelGrupo(idGrupo: number): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT COUNT(DISTINCT u.rowid) AS n FROM ${t('user')} u
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid
          WHERE u.statut = 1 AND ugu.fk_usergroup = ${idGrupo}`,
    );
    return entero(o?.n);
  }

  /** Primas del semestre: registradas, sin egreso y su valor menos lo anticipado (tarjetas). */
  async resumenSemestre(
    anio: number,
    semestre: number,
    entidad: number,
  ): Promise<{ registros: number; pendientes: number; valorPendiente: Decimal }> {
    const f = await this.filas(
      sql`SELECT p.fk_user, p.valor_prima, (p.fk_egreso IS NULL OR p.fk_egreso = 0) AS sin_egreso
          FROM ${t('prima')} p INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
          WHERE YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre} AND u.entity IN (0, ${entidad})`,
    );
    const pendientes = f.filter((o) => entero(o.sin_egreso) === 1);
    const anticipado = await this.anticiposVigentes(
      anio,
      semestre,
      pendientes.map((o) => entero(o.fk_user)),
    );
    let valor = Decimal.CERO;
    for (const o of pendientes) valor = valor.sumar(dinero(o.valor_prima));
    for (const v of anticipado.values()) valor = valor.restar(v);
    return {
      registros: f.length,
      pendientes: pendientes.length,
      valorPendiente: valor.mayorQue(Decimal.CERO) ? valor : Decimal.CERO,
    };
  }
}
