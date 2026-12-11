import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql as dia, listaIds as lista } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import {
  type AccionSolicitud,
  type CruceCentro,
  ESTADOS_ABIERTOS,
  ESTADOS_SOLICITUD,
  etiquetaEstado,
} from './libro-vacaciones.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
/** Fila cruda de MySQL: cada consulta declara sus columnas (todas llegan sin tipo). */
type Crudo<K extends string> = Record<K, unknown>;

const SOLICITUD = 'nomina_vacaciones_solicitud';
const LOG = 'nomina_vacaciones_solicitud_log';

/** Estados abiertos como parámetros (nunca concatenados en el texto de la consulta). */
const abiertas = sql.join(
  ESTADOS_ABIERTOS.map((e) => sql`${e}`),
  sql`, `,
);
/** Inicio, fin y días vigentes (los sugeridos mientras está "sugerida"). */
const INI = sql`CASE WHEN s.estado = 'sugerida' THEN COALESCE(s.sugerida_inicio, s.fecha_inicio) ELSE s.fecha_inicio END`;
const FIN = sql`CASE WHEN s.estado = 'sugerida' THEN COALESCE(s.sugerida_fin, s.fecha_fin) ELSE s.fecha_fin END`;
const DIAS = sql`CASE WHEN s.estado = 'sugerida' THEN COALESCE(s.sugerida_dias, s.dias) ELSE s.dias END`;

/** Solicitud aprobada sin liquidar (precarga Crear vacaciones). */
export interface SolicitudAprobada {
  id: number;
  inicio: string;
  dias: number;
  fin: string;
  regreso: string | null;
}

/** Empleado de nómina que puede pedir vacaciones (grupo de nómina, activo, con ingreso). */
export interface EmpleadoLibro {
  id: number;
  nombre: string;
  genero: string | null;
  fechaIngreso: string;
  cedula: string;
  idCentroCosto: number;
  centroCosto: string;
  semanaHabil: number | null;
  diaDescanso: number | null;
}

/** Solicitud con los nombres del empleado, quien decidió y quien la registró (sqlBase). */
export interface FilaSolicitud {
  id: number;
  idUsuario: number;
  empleado: string;
  cedula: string;
  centroCosto: string;
  idCentroCosto: number;
  fechaInicio: string;
  dias: number;
  fechaFin: string;
  fechaRegreso: string | null;
  comentario: string;
  estado: string;
  sugeridaInicio: string | null;
  sugeridaDias: number | null;
  sugeridaFin: string | null;
  sugeridaRegreso: string | null;
  aprobador: string;
  fechaDecision: string | null;
  comentarioAprobador: string;
  creador: string;
  idCreador: number;
  fechaCreacion: string | null;
  idVacacion: number | null;
}

/** Paso del historial. */
export interface PasoSolicitud {
  fecha: string;
  usuario: string;
  accion: string;
  fecha_inicio: string | null;
  dias: number | null;
  comentario: string;
}

/** Evento del calendario del equipo. */
export interface EventoCalendario {
  id: string;
  fk_user: number;
  tipo: string;
  titulo: string;
  inicio: string;
  fin: string;
}

type FilaEmpleadoSql = Crudo<
  | 'rowid'
  | 'nombre'
  | 'gender'
  | 'fechaingreso'
  | 'cedula'
  | 'fk_centro_costo'
  | 'centro_costo'
  | 'semana_habil'
  | 'dia_descanso'
>;
type FilaSolicitudSql = Crudo<
  | 'rowid'
  | 'fk_user'
  | 'fk_user_creat'
  | 'estado'
  | 'dias'
  | 'sugerida_dias'
  | 'comentario'
  | 'comentario_aprobador'
  | 'fk_vacacion'
  | 'fecha_inicio'
  | 'fecha_fin'
  | 'fecha_regreso'
  | 'sugerida_inicio'
  | 'sugerida_fin'
  | 'sugerida_regreso'
  | 'date_decision'
  | 'date_creation'
  | 'empleado'
  | 'cedula'
  | 'centro_costo'
  | 'fk_centro_costo'
  | 'aprobador'
  | 'creador'
>;
type FilaRangoSql = Crudo<'nombre' | 'estado' | 'ini' | 'fin'>;
type FilaEventoSql = Crudo<'rowid' | 'fk_user' | 'estado' | 'ini' | 'fin' | 'dias'>;
type FilaAprobadaSql = Crudo<'rowid' | 'fk_user' | 'dias' | 'ini' | 'fin' | 'regreso'>;
type FilaPasoSql = Crudo<'fecha' | 'accion' | 'dias' | 'comentario' | 'fecha_inicio' | 'usuario'>;
type FilaConteoSql = Crudo<'estado' | 'n'>;
type FilaIdSql = Crudo<'rowid'>;
type Escritura = { insertId?: number; affectedRows?: number };

/**
 * SQL del Libro de vacaciones (llx_nomina_vacaciones_solicitud y su _log). Lo usan el Libro y
 * Crear vacaciones (precarga de lo aprobado, marcar liquidada al registrar y liberar al borrar).
 * Nunca cambia el esquema: las tablas las crea el ERP clásico al actualizar el módulo.
 */
@Injectable()
export class SolicitudesVacacionesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas<F>(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<F[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as F[];
  }

  /** ¿Están las dos tablas del libro? (módulo de nómina del ERP clásico actualizado). */
  async disponible(ej: LegacyEjecutor = this.db): Promise<boolean> {
    return (await this.base.tablasExistentes([SOLICITUD, LOG], ej)).size === 2;
  }

  // ── Empleados ───────────────────────────────────────────────────────────────────────────────

  private static readonly EMPLEADO = sql`u.rowid, CONCAT(u.firstname, ' ', u.lastname) AS nombre,
    u.gender, ${dia(sql`ue.fechaingreso`)} AS fechaingreso, ue.cedula, ue.fk_centro_costo,
    cc.titulo AS centro_costo, ue.semana_habil, ue.dia_descanso`;

  private empleadoDe(o: FilaEmpleadoSql): EmpleadoLibro {
    return {
      id: entero(o.rowid),
      nombre: (texto(o.nombre) ?? '').trim(),
      genero: texto(o.gender),
      fechaIngreso: texto(o.fechaingreso) ?? '',
      cedula: texto(o.cedula) ?? '',
      idCentroCosto: entero(o.fk_centro_costo),
      centroCosto: texto(o.centro_costo) ?? '',
      semanaHabil: enteroONulo(o.semana_habil),
      diaDescanso: enteroONulo(o.dia_descanso),
    };
  }

  /** Empleado de nómina (grupo de nómina, activo, con fecha de ingreso) o null. */
  async empleado(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    idGrupo: number,
  ): Promise<EmpleadoLibro | null> {
    const [o] = await this.filas<FilaEmpleadoSql>(
      sql`SELECT ${SolicitudesVacacionesRepositorio.EMPLEADO}
          FROM ${t('user')} u
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = ue.fk_centro_costo
          WHERE u.rowid = ${id} AND u.statut = 1 AND u.entity IN (0, ${entidad})
            AND ue.fechaingreso IS NOT NULL
          LIMIT 1`,
      ej,
    );
    return o ? this.empleadoDe(o) : null;
  }

  /** Empleados de nómina activos, por nombre (y de un centro de costo si se pide). */
  async empleados(entidad: number, idGrupo: number, idCentroCosto = 0): Promise<EmpleadoLibro[]> {
    const r = await this.filas<FilaEmpleadoSql>(
      sql`SELECT DISTINCT ${SolicitudesVacacionesRepositorio.EMPLEADO}
          FROM ${t('user')} u
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = ue.fk_centro_costo
          WHERE u.statut = 1 AND u.entity IN (0, ${entidad}) AND ue.fechaingreso IS NOT NULL
            ${idCentroCosto ? sql`AND ue.fk_centro_costo = ${idCentroCosto}` : sql``}
          ORDER BY nombre`,
    );
    return r.map((o) => this.empleadoDe(o));
  }

  /** Bloquea al empleado: serializa sus solicitudes y Crear vacaciones (que también lo bloquea). */
  async bloquearEmpleado(tx: LegacyEjecutor, id: number): Promise<void> {
    await this.filas<FilaIdSql>(
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} FOR UPDATE`,
      tx,
    );
  }

  // ── Saldo y cruces ──────────────────────────────────────────────────────────────────────────

  /** Días comprometidos en solicitudes abiertas (las sugeridas cuentan los días sugeridos). */
  async comprometidos(ej: LegacyEjecutor, idUsuario: number, excluir = 0): Promise<number> {
    const [o] = await this.filas<Crudo<'n'>>(
      sql`SELECT COALESCE(SUM(${DIAS}), 0) AS n FROM ${t(SOLICITUD)} s
          WHERE s.fk_user = ${idUsuario} AND s.estado IN (${abiertas})
            ${excluir ? sql`AND s.rowid <> ${excluir}` : sql``}`,
      ej,
    );
    return entero(o?.n);
  }

  /** Vacación registrada del empleado que se cruza con el rango (o null). */
  async vacacionCruzada(
    ej: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<{ inicio: string; fin: string } | null> {
    const [o] = await this.filas<Crudo<'ini' | 'fin'>>(
      sql`SELECT ${dia(sql`inicia_vacaciones`)} AS ini, ${dia(sql`vuelve_vacaciones`)} AS fin
          FROM ${t('vacaciones')}
          WHERE fk_user = ${idUsuario} AND inicia_vacaciones <= ${fin} AND vuelve_vacaciones >= ${inicio}
          LIMIT 1`,
      ej,
    );
    return o ? { inicio: texto(o.ini) ?? '', fin: texto(o.fin) ?? '' } : null;
  }

  /** Solicitudes abiertas del empleado con sus fechas vigentes. */
  async abiertasDe(
    ej: LegacyEjecutor,
    idUsuario: number,
    excluir = 0,
  ): Promise<Array<{ estado: string; inicio: string; fin: string }>> {
    const r = await this.filas<FilaRangoSql>(
      sql`SELECT s.estado, ${dia(INI)} AS ini, ${dia(FIN)} AS fin FROM ${t(SOLICITUD)} s
          WHERE s.fk_user = ${idUsuario} AND s.estado IN (${abiertas})
            ${excluir ? sql`AND s.rowid <> ${excluir}` : sql``}
          ORDER BY s.rowid`,
      ej,
    );
    return r.map((o) => ({
      estado: texto(o.estado) ?? '',
      inicio: texto(o.ini) ?? '',
      fin: texto(o.fin) ?? '',
    }));
  }

  /** Compañeros del mismo centro de costo con solicitudes abiertas o vacaciones en el rango. */
  async crucesCentro(
    ej: LegacyEjecutor,
    idCentroCosto: number,
    idUsuario: number,
    inicio: string,
    fin: string,
    excluir = 0,
  ): Promise<CruceCentro[]> {
    const sol = await this.filas<FilaRangoSql>(
      sql`SELECT CONCAT(u.firstname, ' ', u.lastname) AS nombre, s.estado,
                 ${dia(INI)} AS ini, ${dia(FIN)} AS fin
          FROM ${t(SOLICITUD)} s
          INNER JOIN ${t('user')} u ON u.rowid = s.fk_user
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = s.fk_user AND ue.fk_centro_costo = ${idCentroCosto}
          WHERE s.fk_user <> ${idUsuario} AND s.estado IN (${abiertas})
            ${excluir ? sql`AND s.rowid <> ${excluir}` : sql``}
          HAVING ini <= ${fin} AND fin >= ${inicio}`,
      ej,
    );
    const vac = await this.filas<FilaRangoSql>(
      sql`SELECT CONCAT(u.firstname, ' ', u.lastname) AS nombre,
                 ${dia(sql`v.inicia_vacaciones`)} AS ini, ${dia(sql`v.vuelve_vacaciones`)} AS fin
          FROM ${t('vacaciones')} v
          INNER JOIN ${t('user')} u ON u.rowid = v.fk_user
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = v.fk_user AND ue.fk_centro_costo = ${idCentroCosto}
          WHERE v.fk_user <> ${idUsuario} AND v.inicia_vacaciones <= ${fin} AND v.vuelve_vacaciones >= ${inicio}`,
      ej,
    );
    return [
      ...sol.map((o) => ({
        nombre: (texto(o.nombre) ?? '').trim(),
        inicio: texto(o.ini) ?? '',
        fin: texto(o.fin) ?? '',
        estado: etiquetaEstado(texto(o.estado) ?? ''),
      })),
      ...vac.map((o) => ({
        nombre: (texto(o.nombre) ?? '').trim(),
        inicio: texto(o.ini) ?? '',
        fin: texto(o.fin) ?? '',
        estado: 'Registradas',
      })),
    ];
  }

  // ── Consultas ───────────────────────────────────────────────────────────────────────────────

  /** Corrige Dolibarr: solo solicitudes de usuarios de la entidad (el PHP no filtraba). */
  private consultaBase(entidad: number): SQL {
    return sql`SELECT s.rowid, s.fk_user, s.fk_user_creat, s.estado, s.dias, s.sugerida_dias,
        s.comentario, s.comentario_aprobador, s.fk_vacacion,
        ${dia(sql`s.fecha_inicio`)} AS fecha_inicio, ${dia(sql`s.fecha_fin`)} AS fecha_fin,
        ${dia(sql`s.fecha_regreso`)} AS fecha_regreso, ${dia(sql`s.sugerida_inicio`)} AS sugerida_inicio,
        ${dia(sql`s.sugerida_fin`)} AS sugerida_fin, ${dia(sql`s.sugerida_regreso`)} AS sugerida_regreso,
        DATE_FORMAT(s.date_decision, '%Y-%m-%d %H:%i:%s') AS date_decision,
        DATE_FORMAT(s.date_creation, '%Y-%m-%d %H:%i:%s') AS date_creation,
        CONCAT(u.firstname, ' ', u.lastname) AS empleado, ue.cedula, cc.titulo AS centro_costo,
        ue.fk_centro_costo,
        CONCAT(a.firstname, ' ', a.lastname) AS aprobador,
        CONCAT(c.firstname, ' ', c.lastname) AS creador
      FROM ${t(SOLICITUD)} s
      INNER JOIN ${t('user')} u ON u.rowid = s.fk_user AND u.entity IN (0, ${entidad})
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = s.fk_user
      LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = ue.fk_centro_costo
      LEFT JOIN ${t('user')} a ON a.rowid = s.fk_user_aprobador
      LEFT JOIN ${t('user')} c ON c.rowid = s.fk_user_creat`;
  }

  private solicitudDe(o: FilaSolicitudSql): FilaSolicitud {
    return {
      id: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      empleado: (texto(o.empleado) ?? '').trim(),
      cedula: texto(o.cedula) ?? '',
      centroCosto: texto(o.centro_costo) ?? '',
      idCentroCosto: entero(o.fk_centro_costo),
      fechaInicio: texto(o.fecha_inicio) ?? '',
      dias: entero(o.dias),
      fechaFin: texto(o.fecha_fin) ?? '',
      fechaRegreso: texto(o.fecha_regreso),
      comentario: texto(o.comentario) ?? '',
      estado: texto(o.estado) ?? '',
      sugeridaInicio: texto(o.sugerida_inicio),
      sugeridaDias: enteroONulo(o.sugerida_dias),
      sugeridaFin: texto(o.sugerida_fin),
      sugeridaRegreso: texto(o.sugerida_regreso),
      aprobador: (texto(o.aprobador) ?? '').trim(),
      fechaDecision: texto(o.date_decision),
      comentarioAprobador: texto(o.comentario_aprobador) ?? '',
      creador: (texto(o.creador) ?? '').trim(),
      idCreador: entero(o.fk_user_creat),
      fechaCreacion: texto(o.date_creation),
      idVacacion: enteroONulo(o.fk_vacacion) || null,
    };
  }

  /** Una solicitud (FOR UPDATE si se va a cambiar). */
  async solicitud(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<FilaSolicitud | null> {
    const [o] = await this.filas<FilaSolicitudSql>(
      sql`${this.consultaBase(entidad)} WHERE s.rowid = ${id} ${bloquear ? sql`FOR UPDATE OF s` : sql``}`,
      ej,
    );
    return o ? this.solicitudDe(o) : null;
  }

  /** Solicitudes de un empleado (Mis vacaciones), la más reciente primero. */
  async delEmpleado(idUsuario: number, entidad: number): Promise<FilaSolicitud[]> {
    const r = await this.filas<FilaSolicitudSql>(
      sql`${this.consultaBase(entidad)} WHERE s.fk_user = ${idUsuario}
          ORDER BY s.fecha_inicio DESC, s.rowid DESC`,
    );
    return r.map((o) => this.solicitudDe(o));
  }

  /** Bandeja: abiertas (pendiente, sugerida, aprobada) o el resto (historial). */
  async listar(abiertasSolo: boolean, entidad: number): Promise<FilaSolicitud[]> {
    const r = await this.filas<FilaSolicitudSql>(
      abiertasSolo
        ? sql`${this.consultaBase(entidad)} WHERE s.estado IN (${abiertas})
              ORDER BY FIELD(s.estado, 'pendiente', 'sugerida', 'aprobada'), s.fecha_inicio`
        : sql`${this.consultaBase(entidad)} WHERE s.estado NOT IN (${abiertas}) ORDER BY s.tms DESC`,
    );
    return r.map((o) => this.solicitudDe(o));
  }

  /** Conteo por estado y aprobadas sin liquidar. */
  async contarPorEstado(entidad: number): Promise<Record<string, number>> {
    const out: Record<string, number> = Object.fromEntries(ESTADOS_SOLICITUD.map((e) => [e, 0]));
    const r = await this.filas<FilaConteoSql>(
      sql`SELECT s.estado, COUNT(*) AS n FROM ${t(SOLICITUD)} s
          INNER JOIN ${t('user')} u ON u.rowid = s.fk_user AND u.entity IN (0, ${entidad})
          GROUP BY s.estado`,
    );
    for (const o of r) out[texto(o.estado) ?? ''] = entero(o.n);
    const [p] = await this.filas<Crudo<'n'>>(
      sql`SELECT COUNT(*) AS n FROM ${t(SOLICITUD)} s
          INNER JOIN ${t('user')} u ON u.rowid = s.fk_user AND u.entity IN (0, ${entidad})
          WHERE s.estado = 'aprobada' AND s.fk_vacacion IS NULL`,
    );
    out.por_liquidar = entero(p?.n);
    return out;
  }

  /**
   * Aprobadas sin liquidar por empleado, la de fecha más próxima (aprobadasPorLiquidar). Vacío si
   * el libro no está instalado.
   */
  async aprobadasPorLiquidar(ids: readonly number[]): Promise<Map<number, SolicitudAprobada>> {
    const out = new Map<number, SolicitudAprobada>();
    if (ids.length === 0 || !(await this.disponible())) return out;
    const r = await this.filas<FilaAprobadaSql>(
      sql`SELECT s.rowid, s.fk_user, s.dias, ${dia(sql`s.fecha_inicio`)} AS ini,
                 ${dia(sql`s.fecha_fin`)} AS fin, ${dia(sql`s.fecha_regreso`)} AS regreso
          FROM ${t(SOLICITUD)} s
          WHERE s.estado = 'aprobada' AND s.fk_vacacion IS NULL AND s.fk_user IN (${lista(ids)})
          ORDER BY s.fecha_inicio DESC`,
    );
    // ORDER DESC + sobrescribir: queda la de fecha más próxima.
    for (const o of r) {
      out.set(entero(o.fk_user), {
        id: entero(o.rowid),
        inicio: texto(o.ini) ?? '',
        dias: entero(o.dias),
        fin: texto(o.fin) ?? '',
        regreso: texto(o.regreso),
      });
    }
    return out;
  }

  /** Solicitudes abiertas y vacaciones registradas de esos empleados en el rango. */
  async eventosCalendario(
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<EventoCalendario[]> {
    if (ids.length === 0) return [];
    const sol = await this.filas<FilaEventoSql>(
      sql`SELECT s.rowid, s.fk_user, s.estado, ${dia(INI)} AS ini, ${dia(FIN)} AS fin, ${DIAS} AS dias
          FROM ${t(SOLICITUD)} s
          WHERE s.fk_user IN (${lista(ids)}) AND s.estado IN (${abiertas})
          HAVING ini <= ${hasta} AND fin >= ${desde}`,
    );
    const vac = await this.filas<FilaEventoSql>(
      sql`SELECT v.rowid, v.fk_user, ${dia(sql`v.inicia_vacaciones`)} AS ini,
                 ${dia(sql`v.vuelve_vacaciones`)} AS fin, v.dias_vacaciones AS dias
          FROM ${t('vacaciones')} v
          WHERE v.fk_user IN (${lista(ids)}) AND v.inicia_vacaciones <= ${hasta}
            AND v.vuelve_vacaciones >= ${desde}`,
    );
    return [
      ...sol.map((o) => ({
        id: `s${entero(o.rowid)}`,
        fk_user: entero(o.fk_user),
        tipo: texto(o.estado) ?? '',
        titulo: `${etiquetaEstado(texto(o.estado) ?? '')} · ${entero(o.dias)} días`,
        inicio: texto(o.ini) ?? '',
        fin: texto(o.fin) ?? '',
      })),
      ...vac.map((o) => ({
        id: `v${entero(o.rowid)}`,
        fk_user: entero(o.fk_user),
        tipo: 'registrada',
        titulo: `Registradas · ${entero(o.dias)} días`,
        inicio: texto(o.ini) ?? '',
        fin: texto(o.fin) ?? '',
      })),
    ];
  }

  /** Pasos de una solicitud en orden. */
  async historial(id: number): Promise<PasoSolicitud[]> {
    const r = await this.filas<FilaPasoSql>(
      sql`SELECT DATE_FORMAT(l.fecha, '%Y-%m-%d %H:%i:%s') AS fecha, l.accion, l.dias, l.comentario,
                 ${dia(sql`l.fecha_inicio`)} AS fecha_inicio,
                 CONCAT(u.firstname, ' ', u.lastname) AS usuario
          FROM ${t(LOG)} l
          LEFT JOIN ${t('user')} u ON u.rowid = l.fk_user
          WHERE l.fk_solicitud = ${id}
          ORDER BY l.fecha, l.rowid`,
    );
    return r.map((o) => ({
      fecha: texto(o.fecha) ?? '',
      usuario: (texto(o.usuario) ?? '').trim(),
      accion: texto(o.accion) ?? '',
      fecha_inicio: texto(o.fecha_inicio),
      dias: enteroONulo(o.dias),
      comentario: texto(o.comentario) ?? '',
    }));
  }

  // ── Escrituras (siempre dentro de una transacción) ──────────────────────────────────────────

  async insertar(
    tx: LegacyEjecutor,
    s: {
      entidad: number;
      ahora: string;
      idCreador: number;
      idUsuario: number;
      inicio: string;
      dias: number;
      fin: string;
      regreso: string;
      comentario: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t(SOLICITUD)}
            (entity, date_creation, fk_user_creat, fk_user, fecha_inicio, dias, fecha_fin,
             fecha_regreso, comentario, estado)
          VALUES (${s.entidad}, ${s.ahora}, ${s.idCreador}, ${s.idUsuario}, ${s.inicio}, ${s.dias},
                  ${s.fin}, ${s.regreso}, ${s.comentario === '' ? null : s.comentario}, 'pendiente')`,
    );
    return entero((r as unknown as Escritura).insertId);
  }

  /**
   * Cambia la solicitud solo si sigue en uno de `desde` (la fila ya está bloqueada; la condición
   * es la misma del PHP). Devuelve las filas cambiadas.
   */
  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    set: SQL,
    desde: readonly string[],
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`UPDATE ${t(SOLICITUD)} SET ${set}
          WHERE rowid = ${id} AND estado IN (${sql.join(
            desde.map((e) => sql`${e}`),
            sql`, `,
          )})`,
    );
    return entero((r as unknown as Escritura).affectedRows);
  }

  /** Paso del historial. */
  async registrarPaso(
    tx: LegacyEjecutor,
    p: {
      idSolicitud: number;
      ahora: string;
      idUsuario: number;
      accion: AccionSolicitud;
      inicio?: string | null;
      dias?: number | null;
      comentario?: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t(LOG)} (fk_solicitud, fecha, fk_user, accion, fecha_inicio, dias, comentario)
          VALUES (${p.idSolicitud}, ${p.ahora}, ${p.idUsuario}, ${p.accion}, ${p.inicio || null},
                  ${p.dias ?? null}, ${p.comentario ? p.comentario : null})`,
    );
  }

  /**
   * La solicitud aprobada que precargó Crear vacaciones queda liquidada con su registro de
   * llx_vacaciones (marcarLiquidada), en la transacción de quien registra. Sin cambio (ya
   * liquidada, de otro empleado o no aprobada) no deja paso en el historial.
   */
  async marcarLiquidada(
    tx: LegacyEjecutor,
    m: {
      idSolicitud: number;
      idVacacion: number;
      idUsuario: number;
      idActor: number;
      ahora: string;
      inicio: string;
      dias: number;
    },
  ): Promise<void> {
    if (!(await this.disponible(tx))) return;
    const [r] = await tx.execute(
      sql`UPDATE ${t(SOLICITUD)} SET estado = 'liquidada', fk_vacacion = ${m.idVacacion}
          WHERE rowid = ${m.idSolicitud} AND fk_user = ${m.idUsuario} AND estado = 'aprobada'
            AND fk_vacacion IS NULL`,
    );
    if (entero((r as unknown as Escritura).affectedRows) > 0) {
      await this.registrarPaso(tx, {
        idSolicitud: m.idSolicitud,
        ahora: m.ahora,
        idUsuario: m.idActor,
        accion: 'liquidada',
        inicio: m.inicio,
        dias: m.dias,
      });
    }
  }

  /** Al borrar el registro de vacaciones, su solicitud vuelve a quedar aprobada por liquidar. */
  async liberarLiquidacion(
    tx: LegacyEjecutor,
    idVacacion: number,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    if (!(await this.disponible(tx))) return;
    const r = await this.filas<FilaIdSql>(
      sql`SELECT rowid FROM ${t(SOLICITUD)} WHERE fk_vacacion = ${idVacacion} ORDER BY rowid FOR UPDATE`,
      tx,
    );
    for (const o of r) {
      const id = entero(o.rowid);
      await tx.execute(
        sql`UPDATE ${t(SOLICITUD)} SET estado = 'aprobada', fk_vacacion = NULL WHERE rowid = ${id}`,
      );
      await this.registrarPaso(tx, {
        idSolicitud: id,
        ahora,
        idUsuario: idActor,
        accion: 'liquidacion_eliminada',
      });
    }
  }
}
