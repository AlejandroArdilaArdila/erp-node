import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { fechasEntre, masDias } from '../comun/fechas.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { NovedadNoComputable } from '../prestaciones/index.js';
import type { EstadoPago, PagoNomina } from './vacaciones.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
/** Tercero de una entidad de seguridad social (columna valor, texto): (int) del PHP o null. */
const socDe = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number.parseInt(typeof v === 'string' ? v : '', 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// ── Campos de las grillas (filtro y orden con SQL fijo) ─────────────────────────────────────────

/**
 * Grilla de empleados (listVacaciones). Corrige Dolibarr: los días causados, tomados y
 * disponibles ya no se filtran ni ordenan en SQL: salen de `saldoVacaciones` (días 360 menos
 * novedades), que no tiene equivalente SQL; el PHP los filtraba con días calendario.
 */
export const CAMPOS_EMPLEADOS = {
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  u_rowid: { sql: 'u.rowid', tipo: 'numero' },
  ue_cedula: { sql: 'ue.cedula', tipo: 'texto' },
  u_salary: { sql: 'u.salary', tipo: 'numero' },
  sinceDate: { sql: 'ue.fechaingreso', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoEmpleados = keyof typeof CAMPOS_EMPLEADOS;

const DIAS_PERIODO = '(DATEDIFF(v.vuelve_vacaciones, v.inicia_vacaciones) + 1)';

/** Expresión SQL del estado de pago (sqlEstadoPago); alias v (vacaciones) y ce (egreso). */
function sqlEstadoPago(conEgresos: boolean, conPagos: boolean): string {
  const p = PREFIJO_LEGADO;
  const anticipo = conEgresos
    ? "WHEN v.fk_egreso > 0 AND COALESCE(ce.estado, 0) = 10 THEN 'anticipo'"
    : '';
  const nomina = conPagos
    ? `WHEN EXISTS (SELECT 1 FROM ${p}nomina_vacaciones_pagos pn
         INNER JOIN ${p}nomina_liquidador nl ON nl.rowid = pn.fk_nomina_liquidador
         INNER JOIN ${p}liquidaciones_totales lt ON lt.rowid = nl.fk_liquidaciones_totales
         WHERE pn.fk_vacacion = v.rowid AND pn.origen = 'nomina' AND pn.estado = 1
           AND lt.status = 2) THEN 'nomina'`
    : '';
  return anticipo || nomina ? `(CASE ${anticipo} ${nomina} ELSE 'pendiente' END)` : "'pendiente'";
}

/** Campos de las grillas de registros de vacaciones (camposVacacion + camposHistorico). */
export function camposVacaciones(conEgresos: boolean, conPagos: boolean) {
  const estado = sqlEstadoPago(conEgresos, conPagos);
  return {
    fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
    u_rowid: { sql: 'u.rowid', tipo: 'numero' },
    cedula: { sql: 'ue.cedula', tipo: 'texto' },
    vac_ref: { sql: "CONCAT('VAC-', LPAD(v.rowid, 5, '0'))", tipo: 'texto' },
    inicia_vacaciones: { sql: 'v.inicia_vacaciones', tipo: 'fecha' },
    vuelve_vacaciones: { sql: 'v.vuelve_vacaciones', tipo: 'fecha' },
    dias_vacaciones: { sql: 'v.dias_vacaciones', tipo: 'numero' },
    dias_anteriores: { sql: 'COALESCE(v.dias_anteriores, 0)', tipo: 'numero' },
    total_descansado: { sql: DIAS_PERIODO, tipo: 'numero' },
    festivos_domingos: { sql: `GREATEST(0, ${DIAS_PERIODO} - v.dias_vacaciones)`, tipo: 'numero' },
    valor_vacaciones: { sql: 'v.valor_vacaciones', tipo: 'numero' },
    ref_egreso: { sql: conEgresos ? 'ce.ref' : 'NULL', tipo: 'texto' },
    estado_pago: {
      sql: estado,
      tipo: 'lista',
      valores: ['Pagada por anticipo', 'Pagada en nómina', 'Pendiente'],
      condicion: (v: string) => {
        const clave: EstadoPago =
          v === 'Pagada por anticipo'
            ? 'anticipo'
            : v === 'Pagada en nómina'
              ? 'nomina'
              : 'pendiente';
        return sql`${sql.raw(estado)} = ${clave}`;
      },
    },
    trabajadas: {
      sql: "(CASE WHEN COALESCE(v.vacaciones_trabajadas, 0) = 1 THEN 'Sí' ELSE 'No' END)",
      tipo: 'lista',
      valores: ['Sí', 'No'],
      condicion: (v: string) =>
        v === 'Sí'
          ? sql`COALESCE(v.vacaciones_trabajadas, 0) = 1`
          : sql`COALESCE(v.vacaciones_trabajadas, 0) <> 1`,
    },
  } satisfies Record<string, CampoGrilla>;
}
export type CamposVacaciones = ReturnType<typeof camposVacaciones>;
export type CampoVacaciones = keyof CamposVacaciones;

// ── Filas ───────────────────────────────────────────────────────────────────────────────────────

/** Empleado de la grilla de vacaciones. */
export interface EmpleadoVacacionesFila {
  id: number;
  nombre: string;
  genero: string | null;
  salario: string | null;
  fechaIngreso: string;
  cedula: string | null;
  semanaHabil: number;
  diaDescanso: number | null;
  esRotativo: boolean;
}

/** Empleado con lo necesario para programar sus vacaciones. */
export interface EmpleadoVacaciones {
  id: number;
  nombre: string;
  fechaIngreso: string | null;
  salario: string;
  semanaHabil: number | null;
  diaDescanso: number | null;
  esRotativo: boolean;
}

/** Vacación nueva (llx_vacaciones). */
export interface NuevaVacacion {
  idUsuario: number;
  idAutor: number;
  ahora: string;
  diasTrabajados: number;
  trabajadas: boolean;
  inicio: string;
  fin: string;
  dias: number;
  diasAnteriores: number;
  valor: string;
}

/** Registro de vacaciones como lo devuelven vacacionesUsuario / Historial. */
export interface RegistroVacacion {
  rowid: number;
  tms: string | null;
  fk_user_creat: number | null;
  fk_user_modif: number | null;
  fk_user: number;
  fecha: string | null;
  dias_trabajados: number;
  vacaciones_trabajadas: number;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  dias_anteriores: number;
  valor_vacaciones: string;
  fk_egreso: number;
  egreso_estado: number | null;
  support: string | null;
  u_rowid: number;
  firstname: string;
  lastname: string;
  fullname: string;
  gender: string | null;
  cedula: string | null;
  ref_egreso: string | null;
  id_egreso: number | null;
  estado_pago: string;
  trabajadas: string;
  semana_habil: number;
  dia_descanso: number | null;
  es_rotativo: boolean;
}

/** Vacación pendiente de pago (vacacionesPendientesEgreso). */
export interface PendientePagoFila {
  id: number;
  idUsuario: number;
  nombre: string;
  genero: string | null;
  inicio: string | null;
  fin: string | null;
  dias: number;
  valor: string;
  fkEgreso: number;
  semanaHabil: number;
}

/** Vacación para borrar o anticipar. */
export interface VacacionGuardada {
  id: number;
  idUsuario: number;
  inicio: string;
  fin: string;
  dias: number;
  valor: string;
  fkEgreso: number;
  egresoEstado: number | null;
}

/** Datos del empleado para el anticipo. */
export interface EmpleadoAnticipoFila {
  salario: string;
  tipoContrato: number | null;
  tipoContratoTexto: string;
  pensionado: boolean;
  pensionadoDescuentaSalud: boolean;
  rol: number | null;
  /** soc: tercero (societe) de la entidad (c_nomina_configuracion_seguridad_social.valor). */
  eps: { id: number | null; nombre: string | null; soc?: number | null };
  afp: { id: number | null; nombre: string | null; soc?: number | null };
  caja: { id: number | null; nombre: string | null; soc?: number | null };
  /** Centro de costos del empleado (fk_centro_costo). */
  centroCostos?: number | null;
}

/** Cuentas de un concepto o de una entidad de seguridad social en la contabilidad del rol. */
export interface CuentasContables {
  debito: string | null;
  credito: string | null;
}

/**
 * SQL de la pantalla de vacaciones (api_vacaciones.class.php, nomina_vacaciones_pagos.class.php).
 * Las tablas de egresos (integros) y de pagos de vacaciones son opcionales: se revisan antes.
 */
@Injectable()
export class VacacionesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Están instaladas la tabla de egresos (integros) y la de pagos de vacaciones? */
  async tablasPago(ej: LegacyEjecutor = this.db): Promise<{ egresos: boolean; pagos: boolean }> {
    const hay = await this.base.tablasExistentes(
      ['integros_comprobantes_egresos', 'nomina_vacaciones_pagos'],
      ej,
    );
    return {
      egresos: hay.has('integros_comprobantes_egresos'),
      pagos: hay.has('nomina_vacaciones_pagos'),
    };
  }

  /** Columnas del anticipo en la tabla de pagos (conDescuentos, conNota). */
  async columnasAnticipo(ej: LegacyEjecutor = this.db): Promise<boolean> {
    const [neto, nota] = await Promise.all([
      this.base.columnaExiste('nomina_vacaciones_pagos', 'neto', ej),
      this.base.columnaExiste('nomina_vacaciones_pagos', 'fk_nota', ej),
    ]);
    return neto && nota;
  }

  // ── Empleados ─────────────────────────────────────────────────────────────────────────────────

  private desdeEmpleados(entidad: number, idGrupo: number, filtros: SQL): SQL {
    return sql`FROM ${t('user')} u
      INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      WHERE u.statut = 1 AND u.entity IN (0, ${entidad}) AND ue.fechaingreso IS NOT NULL
        AND ${filtros}`;
  }

  /** Empleados de nómina activos con fecha de ingreso (listVacaciones). */
  async empleados(
    c: ConsultaGrilla<CampoEmpleados>,
    entidad: number,
    idGrupo: number,
  ): Promise<{ filas: EmpleadoVacacionesFila[]; total: number }> {
    const desde = this.desdeEmpleados(
      entidad,
      idGrupo,
      condicionesGrilla(CAMPOS_EMPLEADOS, c.filtros),
    );
    const orden = ordenGrilla(CAMPOS_EMPLEADOS, c.orden, sql`u.rowid ASC`, 'u.rowid ASC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(DISTINCT u.rowid) AS n ${desde}`),
      this.filas(
        this.db,
        sql`SELECT DISTINCT u.rowid, u.firstname, u.lastname, u.gender, u.salary,
                   ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso, ue.cedula,
                   COALESCE(ue.semana_habil, 1) AS semana_habil, ue.dia_descanso,
                   COALESCE(ue.es_rotativo, 0) AS es_rotativo
            ${desde} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.n),
      filas: datos.map((f) => ({
        id: entero(f.rowid),
        nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
        genero: texto(f.gender),
        salario: texto(f.salary),
        fechaIngreso: texto(f.fechaingreso) ?? '',
        cedula: texto(f.cedula),
        semanaHabil: entero(f.semana_habil),
        diaDescanso: enteroONulo(f.dia_descanso),
        esRotativo: entero(f.es_rotativo) !== 0,
      })),
    };
  }

  /** Empleados de nómina activos (tarjeta de estadísticas). */
  async totalEmpleados(entidad: number, idGrupo: number): Promise<number> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(DISTINCT u.rowid) AS n FROM ${t('user')} u
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
          WHERE u.statut = 1 AND u.entity IN (0, ${entidad})`,
    );
    return entero(f?.n);
  }

  /** Empleado de la empresa (con FOR UPDATE si se va a registrar algo). */
  async empleado(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<EmpleadoVacaciones | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT u.rowid, u.firstname, u.lastname, u.salary,
                 ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso,
                 ue.semana_habil, ue.dia_descanso, COALESCE(ue.es_rotativo, 0) AS es_rotativo
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim() || 'El empleado',
      fechaIngreso: texto(f.fechaingreso),
      salario: texto(f.salary) ?? '0',
      semanaHabil: enteroONulo(f.semana_habil),
      diaDescanso: enteroONulo(f.dia_descanso),
      esRotativo: entero(f.es_rotativo) !== 0,
    };
  }

  /** Días ya tomados por empleado: dias_vacaciones + dias_anteriores (getVacationsTaken). */
  async tomados(
    ids: readonly number[],
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, SUM(dias_vacaciones + COALESCE(dias_anteriores, 0)) AS dias
          FROM ${t('vacaciones')} WHERE fk_user IN (${listaIds(ids)}) GROUP BY fk_user`,
    );
    return new Map(r.map((f) => [entero(f.fk_user), texto(f.dias) ?? '0']));
  }

  /** Novedades que no cuentan para vacaciones: la lectura única de la base común. */
  noComputables(
    ids: readonly number[],
    desde: string,
    hasta: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, NovedadNoComputable[]>> {
    return this.base.novedadesNoComputables(ids, desde, hasta, ej);
  }

  /** Días con licencia (de cualquier tipo) del empleado: suspenden las vacaciones. */
  async diasLicencia(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<Set<string>> {
    const r = await this.filas(
      ej,
      sql`SELECT ${diaSql(sql`fecha_ida`)} AS ini, ${diaSql(sql`fecha_vuelta`)} AS regreso
          FROM ${t('licencias')}
          WHERE fk_user = ${idUsuario} AND DATE(fecha_vuelta) > ${desde}
            AND DATE(fecha_ida) <= ${hasta}`,
    );
    const out = new Set<string>();
    for (const f of r) {
      const ini = texto(f.ini);
      const regreso = texto(f.regreso);
      if (!ini || !regreso || regreso <= ini) continue;
      for (const d of fechasEntre(ini, masDias(regreso, -1))) out.add(d);
    }
    return out;
  }

  /** ¿Ya tiene vacaciones que se crucen con el rango? */
  async haySolapada(
    tx: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT 1 FROM ${t('vacaciones')}
          WHERE fk_user = ${idUsuario}
            AND DATE(inicia_vacaciones) <= ${fin} AND DATE(vuelve_vacaciones) >= ${inicio}
          LIMIT 1`,
    );
    return r.length > 0;
  }

  /** Registra una vacación; devuelve su rowid. */
  async insertar(tx: LegacyEjecutor, v: NuevaVacacion): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('vacaciones')}
            (tms, fk_user_creat, fk_user, fecha, dias_trabajados, vacaciones_trabajadas,
             inicia_vacaciones, vuelve_vacaciones, dias_vacaciones, dias_anteriores,
             valor_vacaciones)
          VALUES (${v.ahora}, ${v.idAutor}, ${v.idUsuario}, ${v.ahora}, ${v.diasTrabajados},
                  ${v.trabajadas ? 1 : 0}, ${v.inicio}, ${v.fin}, ${v.dias}, ${v.diasAnteriores},
                  ${v.valor})`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  /** Una vacación con el estado de su egreso (FOR UPDATE si se va a borrar). */
  async vacacion(
    ej: LegacyEjecutor,
    id: number,
    bloquear = false,
  ): Promise<VacacionGuardada | null> {
    const { egresos } = await this.tablasPago(ej);
    const [f] = await this.filas(
      ej,
      sql`SELECT v.rowid, v.fk_user, ${diaSql(sql`v.inicia_vacaciones`)} AS ini,
                 ${diaSql(sql`v.vuelve_vacaciones`)} AS fin, v.dias_vacaciones,
                 v.valor_vacaciones, COALESCE(v.fk_egreso, 0) AS fk_egreso,
                 ${egresos ? sql`ce.estado` : sql`NULL`} AS egreso_estado
          FROM ${t('vacaciones')} v
          ${egresos ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = v.fk_egreso` : sql``}
          WHERE v.rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      fin: texto(f.fin) ?? '',
      dias: entero(f.dias_vacaciones),
      valor: texto(f.valor_vacaciones) ?? '0',
      fkEgreso: entero(f.fk_egreso),
      egresoEstado: enteroONulo(f.egreso_estado),
    };
  }

  /** Pagos por nómina de una vacación con el estado de su liquidación (pagosNomina). */
  async pagosNomina(ej: LegacyEjecutor, idVacacion: number): Promise<PagoNomina[]> {
    if (!(await this.tablasPago(ej)).pagos) return [];
    const r = await this.filas(
      ej,
      sql`SELECT p.dias, lt.ref, lt.status
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = p.fk_nomina_liquidador
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE p.origen = 'nomina' AND p.estado = 1 AND p.fk_vacacion = ${idVacacion}`,
    );
    return r.map((f) => ({
      ref: texto(f.ref),
      status: entero(f.status),
      dias: texto(f.dias) ?? '0',
    }));
  }

  /** Nóminas en borrador que incluyen cada vacación (columna nomina_borrador). */
  async borradoresDe(ids: readonly number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (ids.length === 0 || !(await this.tablasPago()).pagos) return out;
    const r = await this.filas(
      this.db,
      sql`SELECT DISTINCT p.fk_vacacion, lt.ref
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = p.fk_nomina_liquidador
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE p.origen = 'nomina' AND p.estado = 1 AND COALESCE(lt.status, 0) <> 2
            AND lt.ref IS NOT NULL AND p.fk_vacacion IN (${listaIds(ids)})
          ORDER BY lt.ref`,
    );
    for (const f of r) {
      const id = entero(f.fk_vacacion);
      out.set(id, [...(out.get(id) ?? []), texto(f.ref) ?? '']);
    }
    return out;
  }

  /** Borra la vacación. */
  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('vacaciones')} WHERE rowid = ${id}`);
  }

  // ── Registros ─────────────────────────────────────────────────────────────────────────────────

  /**
   * Corrige Dolibarr: vacacionesUsuario e Historial pedían `v.support`, que no existe en todas las
   * bases (en mercaboy no): la consulta fallaba. Sin la columna, el soporte sale vacío.
   */
  private async conSoporte(): Promise<boolean> {
    return this.base.columnaExiste('vacaciones', 'support');
  }

  private seleccionRegistro(egresos: boolean, estado: string, soporte: boolean): SQL {
    return sql`SELECT v.rowid, v.tms, v.fk_user_creat, v.fk_user_modif, v.fk_user, v.fecha,
                      v.dias_trabajados, v.vacaciones_trabajadas, v.inicia_vacaciones,
                      v.vuelve_vacaciones, v.dias_vacaciones, COALESCE(v.dias_anteriores, 0) AS dias_anteriores,
                      v.valor_vacaciones, COALESCE(v.fk_egreso, 0) AS fk_egreso, ${soporte ? sql`v.support` : sql`NULL`} AS support,
                      u.rowid AS u_rowid, u.firstname, u.lastname, u.gender, ue.cedula,
                      COALESCE(ue.semana_habil, 1) AS semana_habil, ue.dia_descanso,
                      COALESCE(ue.es_rotativo, 0) AS es_rotativo,
                      ${egresos ? sql`ce.ref` : sql`NULL`} AS ref_egreso,
                      ${egresos ? sql`ce.rowid` : sql`NULL`} AS id_egreso,
                      ${egresos ? sql`ce.estado` : sql`NULL`} AS egreso_estado,
                      ${sql.raw(estado)} AS estado_pago,
                      (CASE WHEN COALESCE(v.vacaciones_trabajadas, 0) = 1 THEN 'Sí' ELSE 'No' END) AS trabajadas`;
  }

  private desdeRegistros(egresos: boolean, entidad: number): SQL {
    return sql`FROM ${t('vacaciones')} v
      INNER JOIN ${t('user')} u ON u.rowid = v.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      ${egresos ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = v.fk_egreso` : sql``}
      WHERE u.entity IN (0, ${entidad})`;
  }

  private registro(f: Fila, textoEstado: (e: string) => string): RegistroVacacion {
    const nombre = texto(f.firstname) ?? '';
    const apellido = texto(f.lastname) ?? '';
    return {
      rowid: entero(f.rowid),
      tms: texto(f.tms),
      fk_user_creat: enteroONulo(f.fk_user_creat),
      fk_user_modif: enteroONulo(f.fk_user_modif),
      fk_user: entero(f.fk_user),
      fecha: texto(f.fecha),
      dias_trabajados: entero(f.dias_trabajados),
      vacaciones_trabajadas: entero(f.vacaciones_trabajadas),
      inicia_vacaciones: texto(f.inicia_vacaciones),
      vuelve_vacaciones: texto(f.vuelve_vacaciones),
      dias_vacaciones: entero(f.dias_vacaciones),
      dias_anteriores: entero(f.dias_anteriores),
      valor_vacaciones: texto(f.valor_vacaciones) ?? '0',
      fk_egreso: entero(f.fk_egreso),
      egreso_estado: enteroONulo(f.egreso_estado),
      support: texto(f.support),
      u_rowid: entero(f.u_rowid),
      firstname: nombre,
      lastname: apellido,
      fullname: `${nombre} ${apellido}`,
      gender: texto(f.gender),
      cedula: texto(f.cedula),
      ref_egreso: texto(f.ref_egreso),
      id_egreso: enteroONulo(f.id_egreso),
      estado_pago: textoEstado(texto(f.estado_pago) ?? 'pendiente'),
      trabajadas: texto(f.trabajadas) ?? 'No',
      semana_habil: entero(f.semana_habil),
      dia_descanso: enteroONulo(f.dia_descanso),
      es_rotativo: entero(f.es_rotativo) !== 0,
    };
  }

  /** Vacaciones de un empleado, la más reciente primero (vacacionesUsuario). */
  async deEmpleado(
    idUsuario: number,
    entidad: number,
    textoEstado: (e: string) => string,
  ): Promise<RegistroVacacion[]> {
    const { egresos, pagos } = await this.tablasPago();
    const r = await this.filas(
      this.db,
      sql`${this.seleccionRegistro(egresos, sqlEstadoPago(egresos, pagos), await this.conSoporte())}
          ${this.desdeRegistros(egresos, entidad)} AND v.fk_user = ${idUsuario}
          ORDER BY v.rowid DESC`,
    );
    return r.map((f) => this.registro(f, textoEstado));
  }

  /** Campos de las grillas de registros según las tablas instaladas. */
  async camposRegistros(): Promise<CamposVacaciones> {
    const { egresos, pagos } = await this.tablasPago();
    return camposVacaciones(egresos, pagos);
  }

  /** Histórico de vacaciones (Historial). */
  async historial(
    campos: CamposVacaciones,
    c: ConsultaGrilla<CampoVacaciones>,
    entidad: number,
    textoEstado: (e: string) => string,
  ): Promise<{ filas: RegistroVacacion[]; total: number }> {
    const { egresos } = await this.tablasPago();
    const desde = sql`${this.desdeRegistros(egresos, entidad)} AND ${condicionesGrilla(campos, c.filtros)}`;
    const orden = ordenGrilla(campos, c.orden, sql`v.rowid DESC`, 'v.rowid DESC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde}`),
      this.filas(
        this.db,
        sql`${this.seleccionRegistro(egresos, campos.estado_pago.sql, await this.conSoporte())} ${desde}
            ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: entero(conteo[0]?.n), filas: datos.map((f) => this.registro(f, textoEstado)) };
  }

  /** Vacaciones pendientes de pago: ni anticipo validado ni pagadas por una nómina validada. */
  async pendientesPago(
    campos: CamposVacaciones,
    c: ConsultaGrilla<CampoVacaciones>,
    entidad: number,
  ): Promise<{ filas: PendientePagoFila[]; total: number }> {
    const { egresos } = await this.tablasPago();
    const desde = sql`${this.desdeRegistros(egresos, entidad)}
      AND ${sql.raw(campos.estado_pago.sql)} = 'pendiente'
      AND ${condicionesGrilla(campos, c.filtros)}`;
    const orden = ordenGrilla(campos, c.orden, sql`v.rowid DESC`, 'v.rowid DESC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde}`),
      this.filas(
        this.db,
        sql`SELECT v.rowid, v.fk_user, COALESCE(v.fk_egreso, 0) AS fk_egreso,
                   v.inicia_vacaciones, v.vuelve_vacaciones, v.dias_vacaciones, v.valor_vacaciones,
                   u.firstname, u.lastname, u.gender, COALESCE(ue.semana_habil, 1) AS semana_habil
            ${desde} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.n),
      filas: datos.map((f) => ({
        id: entero(f.rowid),
        idUsuario: entero(f.fk_user),
        nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
        genero: texto(f.gender),
        inicio: texto(f.inicia_vacaciones),
        fin: texto(f.vuelve_vacaciones),
        dias: entero(f.dias_vacaciones),
        valor: texto(f.valor_vacaciones) ?? '0',
        fkEgreso: entero(f.fk_egreso),
        semanaHabil: entero(f.semana_habil),
      })),
    };
  }

  /** Registros y pendientes de pago (tarjetas de estadísticas). */
  async totalesRegistros(
    entidad: number,
  ): Promise<{ registros: number; pendientes: number; valorPendiente: string }> {
    const { egresos, pagos } = await this.tablasPago();
    const estado = sql.raw(sqlEstadoPago(egresos, pagos));
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS registros,
                 SUM(CASE WHEN ${estado} = 'pendiente' THEN 1 ELSE 0 END) AS pendientes,
                 SUM(CASE WHEN ${estado} = 'pendiente' THEN v.valor_vacaciones ELSE 0 END) AS valor
          ${this.desdeRegistros(egresos, entidad)}`,
    );
    return {
      registros: entero(f?.registros),
      pendientes: entero(f?.pendientes),
      valorPendiente: texto(f?.valor) ?? '0',
    };
  }

  /** Festivos de cada año guardado (getHolidays: año → {fecha: nombre}). */
  async aniosFestivos(): Promise<number[]> {
    const r = await this.filas(this.db, sql`SELECT year FROM ${t('festivos_anios')} ORDER BY year`);
    return r.map((f) => entero(f.year));
  }

  // ── Anticipo ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Referencia de una nómina validada del empleado cuyo período cruza las fechas
   * (nominaValidadaSolapada); '' si no hay.
   */
  async nominaValidadaSolapada(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<string> {
    const [f] = await this.filas(
      ej,
      sql`SELECT lt.ref FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.fk_user = ${idUsuario} AND lt.status = 2 AND nl.status <> 3
            AND nl.periodo_inicio <= ${hasta} AND nl.periodo_fin >= ${desde}
          ORDER BY nl.periodo_inicio LIMIT 1`,
    );
    return texto(f?.ref) ?? '';
  }

  /** Datos del empleado para el anticipo (salario, contrato, pensionado, rol y entidades). */
  async empleadoAnticipo(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<EmpleadoAnticipoFila | null> {
    const ss = (alias: string) => sql.raw(alias);
    const [f] = await this.filas(
      ej,
      sql`SELECT u.salary, ue.tipo_contrato, ue.pensionado, ue.pensionado_descuenta_salud,
                 ue.rol_nomina, ue.eps, ue.afp, ue.caja, ue.fk_centro_costo,
                 LOWER(COALESCE(tc.descripcion, '')) AS tipo_contrato_d,
                 eps.descripcion AS eps_d, eps.valor AS eps_soc, afp.descripcion AS afp_d,
                 afp.valor AS afp_soc, caja.descripcion AS caja_d, caja.valor AS caja_soc
          FROM ${t('user')} u
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('tc')} ON tc.rowid = ue.tipo_contrato
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('eps')} ON eps.rowid = ue.eps
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('afp')} ON afp.rowid = ue.afp
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('caja')} ON caja.rowid = ue.caja
          WHERE u.rowid = ${idUsuario}`,
    );
    if (!f) return null;
    return {
      salario: texto(f.salary) ?? '0',
      tipoContrato: enteroONulo(f.tipo_contrato),
      tipoContratoTexto: texto(f.tipo_contrato_d) ?? '',
      pensionado: entero(f.pensionado) !== 0,
      pensionadoDescuentaSalud: entero(f.pensionado_descuenta_salud) !== 0,
      rol: enteroONulo(f.rol_nomina) || null,
      eps: { id: enteroONulo(f.eps) || null, nombre: texto(f.eps_d), soc: socDe(f.eps_soc) },
      afp: { id: enteroONulo(f.afp) || null, nombre: texto(f.afp_d), soc: socDe(f.afp_soc) },
      caja: { id: enteroONulo(f.caja) || null, nombre: texto(f.caja_d), soc: socDe(f.caja_soc) },
      centroCostos: enteroONulo(f.fk_centro_costo) || null,
    };
  }

  /** Cuentas de un concepto de nómina en la contabilidad del rol (c_nomina_config_contable). */
  async cuentasConcepto(
    ej: LegacyEjecutor,
    rol: number,
    codigo: string,
  ): Promise<CuentasContables | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT cc.cuenta_debito, cc.cuenta_credito FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.fk_rol = ${rol} AND c.codigo_concepto = ${codigo}
            AND cc.active = 1 AND c.active = 1 LIMIT 1`,
    );
    return f
      ? { debito: texto(f.cuenta_debito) || null, credito: texto(f.cuenta_credito) || null }
      : null;
  }

  /** Cuentas de una entidad de seguridad social en la contabilidad del rol. */
  async cuentasEntidad(
    ej: LegacyEjecutor,
    rol: number,
    idEntidad: number | null,
  ): Promise<CuentasContables | null> {
    if (!idEntidad) return null;
    const [f] = await this.filas(
      ej,
      sql`SELECT cuenta_debito, cuenta_credito FROM ${t('c_nomina_config_contable_ss')}
          WHERE fk_rol = ${rol} AND fk_entidad_ss = ${idEntidad} AND active = 1 LIMIT 1`,
    );
    return f
      ? { debito: texto(f.cuenta_debito) || null, credito: texto(f.cuenta_credito) || null }
      : null;
  }

  /** Nombre del rol de nómina. */
  async nombreRol(ej: LegacyEjecutor, rol: number): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT descripcion FROM ${t('c_nomina_roles')} WHERE rowid = ${rol}`,
    );
    return texto(f?.descripcion);
  }

  /**
   * Saldo de la provisión de vacaciones del empleado en una cuenta (créditos − débitos), sin notas
   * ni egresos anulados (estado 20). Sin la contabilidad de integros instalada, null.
   */
  async saldoProvision(
    ej: LegacyEjecutor,
    cuenta: string,
    idUsuario: number,
  ): Promise<string | null> {
    const hay = await this.base.tablasExistentes(
      [
        'integros_accounting_bookkeeping',
        'integros_notas_contables',
        'integros_comprobantes_egresos',
      ],
      ej,
    );
    if (hay.size < 3) return null;
    const [f] = await this.filas(
      ej,
      sql`SELECT COALESCE(SUM(b.credit) - SUM(b.debit), 0) AS total
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('integros_notas_contables')} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc
          WHERE b.numero_compte = ${cuenta} AND b.fk_tercero = ${idUsuario} AND b.tipo_tercero = 3
            AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> 20)
            AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> 20)`,
    );
    return texto(f?.total) ?? '0';
  }
}
