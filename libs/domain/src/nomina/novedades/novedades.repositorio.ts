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
import type { Festivos } from '../comun/calendario.js';
import type { JornadaEmpleado } from '../comun/jornada-laboral.js';
import { entero, texto } from '../comun/valores.js';
import {
  CONFIG_NOVEDAD,
  type IncapacidadPeriodo,
  type InasistenciaPeriodo,
  type LicenciaPeriodo,
  type LiquidacionAjustable,
  type Periodo,
  type TipoNovedad,
  type VacacionRango,
} from './novedades.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
const col = (nombre: string) => sql.raw(nombre);
type Fila = Record<string, unknown>;

/** AAAA-MM-DD de una columna DATE/DATETIME. */
const dia = (c: string) => sql.raw(`DATE_FORMAT(${c}, '%Y-%m-%d')`);
/** AAAA-MM-DD HH:MM:SS de una columna DATETIME/TIMESTAMP (como la entrega mysqli). */
const fh = (c: string) => sql.raw(`DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`);

/** Lista de nombres de archivo de una columna JSON de soportes (["Sin archivo"] = ninguno). */
export function listaSoportes(v: unknown): string[] {
  let x: unknown = v;
  if (typeof x === 'string' || Buffer.isBuffer(x)) {
    try {
      x = JSON.parse(String(x));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(x)) return [];
  return x.filter((n): n is string => typeof n === 'string' && n !== '' && n !== 'Sin archivo');
}

/** Valor JSON de la columna tal cual lo devolvía json_decode (null si no es JSON). */
function jsonCrudo(v: unknown): unknown {
  if (typeof v === 'string' || Buffer.isBuffer(v)) {
    try {
      return JSON.parse(String(v)) as unknown;
    } catch {
      return null;
    }
  }
  return v ?? null;
}

/** Novedad guardada (cualquiera de los tres tipos). */
export interface NovedadFila {
  id: number;
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  remunerada: boolean;
  suspendida: boolean;
  soportes: string[];
}

/** Datos a guardar de una novedad; los que no son del tipo se ignoran. */
export interface DatosNovedad {
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  /** JSON de soportes (["Sin archivo"] si no hay); undefined = no cambiar (solo al editar). */
  soporte: string | undefined;
  origen: number;
  pagoCompleto: boolean;
  tipoLicencia: number;
  concepto: string;
  remunerada: boolean;
  suspendida: boolean;
}

export const CAMPOS_USUARIOS = {
  rowid: { sql: 'u.rowid', tipo: 'numero' },
  firstname: { sql: 'u.firstname', tipo: 'texto' },
  lastname: { sql: 'u.lastname', tipo: 'texto' },
  login: { sql: 'u.login', tipo: 'texto' },
  email: { sql: 'u.email', tipo: 'texto' },
  statut: { sql: 'u.statut', tipo: 'numero' },
  cedula: { sql: 'ue.cedula', tipo: 'texto' },
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoUsuarios = keyof typeof CAMPOS_USUARIOS;

export const CAMPOS_LISTADO = {
  tipo_novedad: {
    sql: 't.tipo_novedad',
    tipo: 'lista',
    valores: ['Incapacidad', 'Licencia', 'Inasistencia'],
  },
  nombre: { sql: 't.nombre', tipo: 'texto' },
  cedula: { sql: 't.cedula', tipo: 'texto' },
  fecha_inicio: { sql: 't.fecha_inicio', tipo: 'fecha' },
  fecha_fin: { sql: 't.fecha_fin', tipo: 'fecha' },
  dias: { sql: 't.dias', tipo: 'numero' },
  detalle_tipo: { sql: 't.detalle_tipo', tipo: 'texto' },
  remunerado_texto: { sql: 't.remunerado_texto', tipo: 'texto' },
  suspendido_texto: { sql: 't.suspendido_texto', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoListado = keyof typeof CAMPOS_LISTADO;

export interface UsuarioGrillaFila {
  rowid: number;
  firstname: string;
  lastname: string;
  login: string;
  email: string | null;
  statut: number;
  gender: string | null;
  cedula: string | null;
}

/** Fila del listado de novedades (inasistencias_list). */
export interface NovedadListadoFila {
  tipo_id: number;
  tipo_novedad: string;
  rowid: number;
  fk_user: number;
  nombre: string | null;
  cedula: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  dias: number;
  detalle_tipo: string;
  remunerado_texto: string;
  suspendido_texto: string;
  soportes: string[];
}

/** Novedades de un empleado para su ficha de novedades (getTotalesNovedades). */
export interface NovedadesEmpleadoFilas {
  incapacidades: Array<{
    rowid: number;
    fechaInicio: string | null;
    fechaFin: string | null;
    dias: number;
    origen: number;
    pago_completo: number;
    soporte: string[];
  }>;
  licencias: Array<{
    rowid: number;
    fecha_ida: string | null;
    fecha_vuelta: string | null;
    dias_tomados: number;
    fk_object: number;
    soporte: string[];
  }>;
  inasistencias: Array<{
    rowid: number;
    fecha_inicio: string | null;
    fecha_fin: string | null;
    dias: number;
    concepto: string | null;
    remunerado: number;
    suspendido: number;
    soporte: string[];
  }>;
}

/**
 * Incapacidades (llx_incapacidades), licencias (llx_licencias) e inasistencias (llx_inasistencias)
 * de los empleados, y lo que tocan al guardarse: las liquidaciones de nómina en borrador y, con una
 * licencia, las vacaciones que suspende.
 */
@Injectable()
export class NovedadesRepositorio {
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

  /** Todos los festivos guardados (las novedades pueden ir más allá del año del período). */
  festivos(ej: LegacyEjecutor): Promise<Festivos> {
    return this.base.festivos(undefined, ej);
  }

  /** Jornada del empleado; null si no tiene fila de campos extra. */
  async jornada(ej: LegacyEjecutor, idUsuario: number): Promise<JornadaEmpleado | null> {
    return (await this.base.jornadas([idUsuario], ej)).get(idUsuario) ?? null;
  }

  /**
   * Días laborables o no según el turno asignado en Turnos (getEsLaborableEnRango con
   * $ignorarNovedades): los días pintados por una novedad no cuentan.
   */
  async turnosLaborables(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<Map<string, boolean>> {
    const m = await this.base.laborablesTurnos([idUsuario], desde, hasta, true, ej);
    return m.get(idUsuario) ?? new Map<string, boolean>();
  }

  /** El empleado de la empresa (bloqueado si se pide) con su fecha de ingreso; null si no está. */
  async usuario(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<{ id: number; fechaIngreso: string | null } | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT u.rowid, ${dia('ue.fechaingreso')} AS fechaingreso
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return f ? { id: entero(f.rowid), fechaIngreso: texto(f.fechaingreso) } : null;
  }

  /** Períodos de las nóminas ya liquidadas (status 2) del empleado. */
  async periodosLiquidados(ej: LegacyEjecutor, idUsuario: number): Promise<Periodo[]> {
    return (await this.periodosLiquidadosDe(ej, [idUsuario])).get(idUsuario) ?? [];
  }

  private async periodosLiquidadosDe(
    ej: LegacyEjecutor,
    ids: number[],
  ): Promise<Map<number, Periodo[]>> {
    const m = new Map<number, Periodo[]>();
    if (ids.length === 0) return m;
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, ${dia('periodo_inicio')} AS ini, ${dia('periodo_fin')} AS fin
          FROM ${t('nomina_liquidador')}
          WHERE status = 2 AND fk_user IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    for (const f of r) {
      const id = entero(f.fk_user);
      const lista = m.get(id) ?? [];
      lista.push({ inicio: texto(f.ini) ?? '', fin: texto(f.fin) ?? '' });
      m.set(id, lista);
    }
    return m;
  }

  /**
   * Nombre de la primera novedad del empleado que se cruza con [inicio, regreso) (la novedad
   * `excluir` no cuenta: es la que se está editando); null si ninguna.
   */
  async cruce(
    ej: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    regreso: string,
    excluir: { tipo: TipoNovedad; id: number } | null,
  ): Promise<string | null> {
    const partes = (Object.keys(CONFIG_NOVEDAD) as TipoNovedad[]).map((tipo) => {
      const c = CONFIG_NOVEDAD[tipo];
      const sin = excluir?.tipo === tipo ? excluir.id : 0;
      return sql`(SELECT ${c.nombre} AS t FROM ${t(c.tabla)}
                  WHERE fk_user = ${idUsuario} AND rowid <> ${sin}
                    AND DATE(${col(c.inicio)}) < ${regreso} AND DATE(${col(c.fin)}) > ${inicio}
                  LIMIT 1)`;
    });
    const [f] = await this.filas(ej, sql`${sql.join(partes, sql` UNION ALL `)} LIMIT 1`);
    return f ? texto(f.t) : null;
  }

  async existeTipoLicencia(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(ej, sql`SELECT rowid FROM ${t('c_licencias')} WHERE rowid = ${id}`);
    return r.length > 0;
  }

  async insertar(
    tx: LegacyEjecutor,
    tipo: TipoNovedad,
    d: DatosNovedad,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const soporte = d.soporte ?? '["Sin archivo"]';
    const consulta =
      tipo === 'incapacitar'
        ? sql`INSERT INTO ${t('incapacidades')}
                (tms, fk_user_creat, fk_user, fechaCreacion, dias, fechaInicio, fechaFin, origen,
                 pago_completo, soporte)
              VALUES (${ahora}, ${idAutor}, ${d.idUsuario}, ${ahora}, ${d.dias}, ${d.inicio},
                      ${d.regreso}, ${d.origen}, ${d.pagoCompleto ? 1 : 0}, ${soporte})`
        : tipo === 'licencia'
          ? sql`INSERT INTO ${t('licencias')}
                  (tms, fk_user_creat, fk_user, fecha_ida, dias_tomados, fecha_vuelta, fk_object,
                   soporte)
                VALUES (${ahora}, ${idAutor}, ${d.idUsuario}, ${d.inicio}, ${d.dias}, ${d.regreso},
                        ${d.tipoLicencia}, ${soporte})`
          : sql`INSERT INTO ${t('inasistencias')}
                  (fecha, fk_user_creat, fk_user, fecha_inicio, fecha_fin, dias, concepto,
                   remunerado, suspendido, soportes)
                VALUES (${ahora}, ${idAutor}, ${d.idUsuario}, ${d.inicio}, ${d.regreso}, ${d.dias},
                        ${d.concepto}, ${d.remunerada ? 1 : 0}, ${d.suspendida ? 1 : 0},
                        ${soporte})`;
    const [r] = await tx.execute(consulta);
    return entero((r as unknown as { insertId: number }).insertId);
  }

  /** La novedad (bloqueada si se pide); null si no existe. */
  async novedad(
    ej: LegacyEjecutor,
    tipo: TipoNovedad,
    id: number,
    bloquear = false,
  ): Promise<NovedadFila | null> {
    const c = CONFIG_NOVEDAD[tipo];
    const ina = tipo === 'inasistencia';
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, fk_user, ${dia(c.inicio)} AS ini, ${dia(c.fin)} AS fin,
                 ${col(c.dias)} AS dias, ${col(c.soporte)} AS soporte,
                 ${ina ? sql`remunerado, suspendido` : sql`0 AS remunerado, 0 AS suspendido`}
          FROM ${t(c.tabla)} WHERE rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      regreso: texto(f.fin) ?? '',
      dias: entero(f.dias),
      remunerada: entero(f.remunerado) === 1,
      suspendida: entero(f.suspendido) === 1,
      soportes: listaSoportes(f.soporte),
    };
  }

  async actualizar(tx: LegacyEjecutor, tipo: TipoNovedad, id: number, d: DatosNovedad) {
    const c = CONFIG_NOVEDAD[tipo];
    const soporte = d.soporte === undefined ? sql`` : sql`, ${col(c.soporte)} = ${d.soporte}`;
    const consulta =
      tipo === 'incapacitar'
        ? sql`UPDATE ${t('incapacidades')}
              SET dias = ${d.dias}, fechaInicio = ${d.inicio}, fechaFin = ${d.regreso},
                  origen = ${d.origen}, pago_completo = ${d.pagoCompleto ? 1 : 0}${soporte}
              WHERE rowid = ${id}`
        : tipo === 'licencia'
          ? sql`UPDATE ${t('licencias')}
                SET dias_tomados = ${d.dias}, fecha_ida = ${d.inicio}, fecha_vuelta = ${d.regreso},
                    fk_object = ${d.tipoLicencia}${soporte}
                WHERE rowid = ${id}`
          : sql`UPDATE ${t('inasistencias')}
                SET dias = ${d.dias}, fecha_inicio = ${d.inicio}, fecha_fin = ${d.regreso},
                    concepto = ${d.concepto}, remunerado = ${d.remunerada ? 1 : 0},
                    suspendido = ${d.suspendida ? 1 : 0}${soporte}
                WHERE rowid = ${id}`;
    await tx.execute(consulta);
  }

  async eliminar(tx: LegacyEjecutor, tipo: TipoNovedad, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t(CONFIG_NOVEDAD[tipo].tabla)} WHERE rowid = ${id}`);
  }

  /** SMMLV y auxilio de transporte del año más reciente (como el PHP; por defecto 2025). */
  async valoresVigentes(ej: LegacyEjecutor): Promise<{ smmlv: string; auxilioTransporte: string }> {
    const [f] = await this.filas(
      ej,
      sql`SELECT CAST(smmlv AS CHAR) AS smmlv, CAST(auxilio_transportes AS CHAR) AS aux
          FROM ${t('c_salario_minimo_legal_vigente')} ORDER BY anio DESC LIMIT 1`,
    );
    return {
      smmlv: texto(f?.smmlv) ?? '1423500',
      auxilioTransporte: texto(f?.aux) ?? '200000',
    };
  }

  /** Liquidaciones en borrador (status 1) del empleado que tocan [inicio, regreso], bloqueadas. */
  async liquidacionesAjustables(
    tx: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    regreso: string,
  ): Promise<LiquidacionAjustable[]> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid, dias_trabajados, CAST(auxilio_transporte AS CHAR) AS aux,
                 CAST(basico AS CHAR) AS basico,
                 ${dia('periodo_inicio')} AS ini, ${dia('periodo_fin')} AS fin
          FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${idUsuario} AND status = 1
            AND periodo_inicio <= ${regreso} AND periodo_fin >= ${inicio}
          FOR UPDATE`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      periodo: { inicio: texto(f.ini) ?? '', fin: texto(f.fin) ?? '' },
      diasTrabajados: entero(f.dias_trabajados),
      auxilioTransporte: texto(f.aux) ?? '0',
      basico: texto(f.basico) ?? '0',
    }));
  }

  async ajustarLiquidacion(
    tx: LegacyEjecutor,
    a: { id: number; diasTrabajados: number; auxilioTransporte: string | null },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_liquidador')}
          SET dias_trabajados = ${a.diasTrabajados}
          ${a.auxilioTransporte === null ? sql`` : sql`, auxilio_transporte = ${a.auxilioTransporte}`}
          WHERE rowid = ${a.id}`,
    );
  }

  /** Vacaciones no trabajadas del empleado que se cruzan con [desde, hasta], bloqueadas. */
  async vacacionesCruzadas(
    tx: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<VacacionRango[]> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid, ${dia('inicia_vacaciones')} AS ini, ${dia('vuelve_vacaciones')} AS fin
          FROM ${t('vacaciones')}
          WHERE fk_user = ${idUsuario} AND COALESCE(vacaciones_trabajadas, 0) = 0
            AND DATE(inicia_vacaciones) <= ${hasta} AND DATE(vuelve_vacaciones) >= ${desde}
          FOR UPDATE`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      inicio: texto(f.ini) ?? '',
      fin: texto(f.fin) ?? '',
    }));
  }

  /** Nueva fecha de fin de unas vacaciones, y la de su anticipo registrado (si existe la tabla). */
  async moverFinVacacion(tx: LegacyEjecutor, id: number, fin: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('vacaciones')} SET vuelve_vacaciones = ${fin} WHERE rowid = ${id}`,
    );
    if (await this.base.tablaExiste('nomina_vacaciones_pagos', tx)) {
      await tx.execute(
        sql`UPDATE ${t('nomina_vacaciones_pagos')} SET hasta = ${fin}
            WHERE fk_vacacion = ${id} AND estado = 1 AND origen = 'anticipo'`,
      );
    }
  }

  // ── Listados ──────────────────────────────────────────────────────────────────────────────

  /** Grilla de empleados de la pantalla de novedades (usuarios). */
  async usuarios(
    c: ConsultaGrilla<CampoUsuarios>,
    entidad: number,
  ): Promise<{ filas: UsuarioGrillaFila[]; total: number }> {
    const where = sql`u.entity IN (0, ${entidad}) AND ${condicionesGrilla(CAMPOS_USUARIOS, c.filtros)}`;
    const orden = ordenGrilla(CAMPOS_USUARIOS, c.orden, sql`u.rowid ASC`, 'u.rowid ASC');
    const desde = sql`FROM ${t('user')} u INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid`;
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT u.rowid, u.firstname, u.lastname, u.login, u.email, u.statut, u.gender, ue.cedula
            ${desde} WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.total),
      filas: datos.map((f) => ({
        rowid: entero(f.rowid),
        firstname: texto(f.firstname) ?? '',
        lastname: texto(f.lastname) ?? '',
        login: texto(f.login) ?? '',
        email: texto(f.email),
        statut: entero(f.statut),
        gender: texto(f.gender),
        cedula: texto(f.cedula),
      })),
    };
  }

  /** Novedades de varios empleados, con si caen en una nómina liquidada (getTotalesNovedades). */
  async novedadesDe(
    ids: number[],
  ): Promise<Map<number, NovedadesEmpleadoFilas & { liquidados: Periodo[] }>> {
    const m = new Map<number, NovedadesEmpleadoFilas & { liquidados: Periodo[] }>();
    if (ids.length === 0) return m;
    const en = sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    );
    const [inc, lic, ina, liq] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT rowid, fk_user, ${fh('fechaInicio')} AS fechaInicio, ${fh('fechaFin')} AS fechaFin,
                   dias, origen, COALESCE(pago_completo, 0) AS pago_completo, soporte
            FROM ${t('incapacidades')} WHERE fk_user IN (${en}) ORDER BY fechaInicio DESC`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid, fk_user, ${fh('fecha_ida')} AS fecha_ida, ${fh('fecha_vuelta')} AS fecha_vuelta,
                   dias_tomados, fk_object, soporte
            FROM ${t('licencias')} WHERE fk_user IN (${en}) ORDER BY fecha_ida DESC`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid, fk_user, ${fh('fecha_inicio')} AS fecha_inicio, ${fh('fecha_fin')} AS fecha_fin,
                   dias, concepto, remunerado, suspendido, soportes
            FROM ${t('inasistencias')} WHERE fk_user IN (${en}) ORDER BY fecha_inicio DESC`,
      ),
      this.periodosLiquidadosDe(this.db, ids),
    ]);
    const de = (id: number) => {
      let e = m.get(id);
      if (!e) {
        e = { incapacidades: [], licencias: [], inasistencias: [], liquidados: liq.get(id) ?? [] };
        m.set(id, e);
      }
      return e;
    };
    for (const id of ids) de(id);
    for (const f of inc) {
      de(entero(f.fk_user)).incapacidades.push({
        rowid: entero(f.rowid),
        fechaInicio: texto(f.fechaInicio),
        fechaFin: texto(f.fechaFin),
        dias: entero(f.dias),
        origen: entero(f.origen),
        pago_completo: entero(f.pago_completo),
        soporte: listaSoportes(f.soporte),
      });
    }
    for (const f of lic) {
      de(entero(f.fk_user)).licencias.push({
        rowid: entero(f.rowid),
        fecha_ida: texto(f.fecha_ida),
        fecha_vuelta: texto(f.fecha_vuelta),
        dias_tomados: entero(f.dias_tomados),
        fk_object: entero(f.fk_object),
        soporte: listaSoportes(f.soporte),
      });
    }
    for (const f of ina) {
      de(entero(f.fk_user)).inasistencias.push({
        rowid: entero(f.rowid),
        fecha_inicio: texto(f.fecha_inicio),
        fecha_fin: texto(f.fecha_fin),
        dias: entero(f.dias),
        concepto: texto(f.concepto),
        remunerado: entero(f.remunerado),
        suspendido: entero(f.suspendido),
        soporte: listaSoportes(f.soportes),
      });
    }
    return m;
  }

  /** Listado de todas las novedades (inasistencias_list). */
  async listado(
    c: ConsultaGrilla<CampoListado>,
    entidad: number,
  ): Promise<{ filas: NovedadListadoFila[]; total: number }> {
    const usuario = (alias: string) =>
      sql`LEFT JOIN ${t('user')} u ON u.rowid = ${col(alias)}.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = ${col(alias)}.fk_user
          WHERE u.entity IN (0, ${entidad})`;
    const union = sql`
      SELECT 1 AS tipo_id, 'Incapacidad' AS tipo_novedad, li.rowid, li.fk_user,
             CONCAT(u.firstname, ' ', u.lastname) AS nombre, ue.cedula,
             li.fechaInicio AS fecha_inicio, li.fechaFin AS fecha_fin,
             DATEDIFF(li.fechaFin, li.fechaInicio) AS dias,
             IF(li.origen = 1, IF(COALESCE(li.pago_completo, 0) = 1,
                'Origen Común (empresa paga el 100 %)', 'Origen Común'), 'Origen Laboral') AS detalle_tipo,
             '' AS remunerado_texto, '' AS suspendido_texto, li.soporte AS soportes_json
      FROM ${t('incapacidades')} li ${usuario('li')}
      UNION ALL
      SELECT 3, 'Licencia', li.rowid, li.fk_user, CONCAT(u.firstname, ' ', u.lastname), ue.cedula,
             li.fecha_ida, li.fecha_vuelta, li.dias_tomados, COALESCE(lic.label, ''), '', '',
             li.soporte
      FROM ${t('licencias')} li
      LEFT JOIN ${t('c_licencias')} lic ON lic.rowid = li.fk_object ${usuario('li')}
      UNION ALL
      SELECT 4, 'Inasistencia', li.rowid, li.fk_user, CONCAT(u.firstname, ' ', u.lastname), ue.cedula,
             li.fecha_inicio, li.fecha_fin, li.dias, COALESCE(li.concepto, ''),
             IF(li.remunerado = 1, 'Si', 'No'), IF(li.suspendido = 1, 'Si', 'No'), li.soportes
      FROM ${t('inasistencias')} li ${usuario('li')}`;
    const where = condicionesGrilla(CAMPOS_LISTADO, c.filtros);
    const orden = ordenGrilla(
      CAMPOS_LISTADO,
      c.orden,
      sql`t.fecha_inicio DESC, t.rowid DESC`,
      't.rowid DESC',
    );
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(1) AS total FROM (${union}) AS t WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT t.tipo_id, t.tipo_novedad, t.rowid, t.fk_user, t.nombre, t.cedula,
                   ${fh('t.fecha_inicio')} AS fecha_inicio, ${fh('t.fecha_fin')} AS fecha_fin,
                   t.dias, t.detalle_tipo, t.remunerado_texto, t.suspendido_texto, t.soportes_json
            FROM (${union}) AS t WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.total),
      filas: datos.map((f) => ({
        tipo_id: entero(f.tipo_id),
        tipo_novedad: texto(f.tipo_novedad) ?? '',
        rowid: entero(f.rowid),
        fk_user: entero(f.fk_user),
        nombre: texto(f.nombre),
        cedula: texto(f.cedula),
        fecha_inicio: texto(f.fecha_inicio),
        fecha_fin: texto(f.fecha_fin),
        dias: entero(f.dias),
        detalle_tipo: texto(f.detalle_tipo) ?? '',
        remunerado_texto: texto(f.remunerado_texto) ?? '',
        suspendido_texto: texto(f.suspendido_texto) ?? '',
        soportes: listaSoportes(f.soportes_json),
      })),
    };
  }

  /** Tipos de licencia (llx_c_licencias): los activos, o todos con su estado. */
  async tiposLicencia(
    todas: boolean,
  ): Promise<Array<{ rowid: number; label: string; code: number; active: number | null }>> {
    const r = await this.filas(
      this.db,
      sql`SELECT rowid, label, code, active FROM ${t('c_licencias')}
          ${todas ? sql`` : sql`WHERE active = 1`} ORDER BY rowid`,
    );
    return r.map((f) => ({
      rowid: entero(f.rowid),
      label: texto(f.label) ?? '',
      code: entero(f.code),
      active: f.active === null ? null : entero(f.active),
    }));
  }

  /** Licencias de un empleado de la empresa con el nombre del tipo. */
  async licenciasDe(idUsuario: number, entidad: number): Promise<Fila[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT lt.label, lc.rowid, ${fh('lc.tms')} AS tms, lc.fk_user_creat, lc.fk_object,
                 lc.fk_user, lc.dias_tomados, ${fh('lc.fecha_ida')} AS fecha_ida,
                 ${fh('lc.fecha_vuelta')} AS fecha_vuelta, lc.soporte
          FROM ${t('licencias')} lc
          JOIN ${t('c_licencias')} lt ON lt.rowid = lc.fk_object
          JOIN ${t('user')} u ON u.rowid = lc.fk_user AND u.entity IN (0, ${entidad})
          WHERE lc.fk_user = ${idUsuario} ORDER BY lc.fecha_ida DESC`,
    );
    return r.map((f) => ({ ...f, soporte: jsonCrudo(f.soporte) }));
  }

  /** Incapacidades de un empleado de la empresa. */
  async incapacidadesDe(idUsuario: number, entidad: number): Promise<Fila[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT li.rowid, ${fh('li.tms')} AS tms, li.fk_user_creat, li.fk_user,
                 ${fh('li.fechaCreacion')} AS fechaCreacion, li.dias,
                 ${fh('li.fechaInicio')} AS fechaInicio, ${fh('li.fechaFin')} AS fechaFin,
                 li.origen, COALESCE(li.pago_completo, 0) AS pago_completo, li.soporte
          FROM ${t('incapacidades')} li
          JOIN ${t('user')} u ON u.rowid = li.fk_user AND u.entity IN (0, ${entidad})
          WHERE li.fk_user = ${idUsuario} ORDER BY li.fechaInicio DESC`,
    );
    return r.map((f) => ({ ...f, soporte: jsonCrudo(f.soporte) }));
  }

  /** Inasistencias de un empleado de la empresa. */
  async inasistenciasDe(idUsuario: number, entidad: number): Promise<Fila[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT i.rowid, ${fh('i.tms')} AS tms, i.fk_user_creat, i.fk_user,
                 ${fh('i.fecha')} AS fecha, i.dias, ${fh('i.fecha_inicio')} AS fecha_inicio,
                 ${fh('i.fecha_fin')} AS fecha_fin, i.concepto, i.suspendido, i.remunerado,
                 i.soportes
          FROM ${t('inasistencias')} i
          JOIN ${t('user')} u ON u.rowid = i.fk_user AND u.entity IN (0, ${entidad})
          WHERE i.fk_user = ${idUsuario} ORDER BY i.fecha_inicio DESC`,
    );
    return r.map((f) => ({ ...f, soportes: jsonCrudo(f.soportes) }));
  }

  /** Inasistencias de los empleados de la empresa que tocan [inicio, fin]. */
  async inasistenciasEnRango(
    inicio: string,
    fin: string,
    entidad: number,
  ): Promise<InasistenciaPeriodo[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT i.fk_user, ${dia('i.fecha_inicio')} AS ini, ${dia('i.fecha_fin')} AS fin,
                 i.dias, i.remunerado, i.suspendido
          FROM ${t('inasistencias')} i
          JOIN ${t('user')} u ON u.rowid = i.fk_user AND u.entity IN (0, ${entidad})
          WHERE DATE(i.fecha_inicio) <= ${fin} AND DATE(i.fecha_fin) >= ${inicio}
          ORDER BY i.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      regreso: texto(f.fin) ?? '',
      dias: entero(f.dias),
      remunerada: entero(f.remunerado) === 1,
      suspendida: entero(f.suspendido) === 1,
    }));
  }

  /** Incapacidades de los empleados de la empresa que tocan [inicio, fin]. */
  async incapacidadesEnRango(
    inicio: string,
    fin: string,
    entidad: number,
  ): Promise<IncapacidadPeriodo[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT i.fk_user, ${dia('i.fechaInicio')} AS ini, ${dia('i.fechaFin')} AS fin, i.dias,
                 i.origen, COALESCE(i.pago_completo, 0) AS pago_completo
          FROM ${t('incapacidades')} i
          JOIN ${t('user')} u ON u.rowid = i.fk_user AND u.entity IN (0, ${entidad})
          WHERE DATE(i.fechaInicio) <= ${fin} AND DATE(i.fechaFin) >= ${inicio}
          ORDER BY i.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      regreso: texto(f.fin) ?? '',
      dias: entero(f.dias),
      origen: entero(f.origen),
      pagoCompleto: entero(f.pago_completo) === 1,
    }));
  }

  /** Licencias de la empresa (o de un empleado) que tocan [inicio, fin]. */
  async licenciasEnRango(
    inicio: string,
    fin: string,
    idUsuario: number | null,
    entidad: number,
  ): Promise<LicenciaPeriodo[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT l.fk_user, ${dia('l.fecha_ida')} AS ini, ${dia('l.fecha_vuelta')} AS fin,
                 l.dias_tomados, l.fk_object
          FROM ${t('licencias')} l
          JOIN ${t('user')} u ON u.rowid = l.fk_user AND u.entity IN (0, ${entidad})
          WHERE DATE(l.fecha_ida) <= ${fin} AND DATE(l.fecha_vuelta) >= ${inicio}
            ${idUsuario ? sql`AND l.fk_user = ${idUsuario}` : sql``}
          ORDER BY l.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      regreso: texto(f.fin) ?? '',
      dias: entero(f.dias_tomados),
      tipo: entero(f.fk_object),
    }));
  }
}
