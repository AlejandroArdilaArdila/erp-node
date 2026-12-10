import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { MarcaTiempo } from './calculo-tiempo.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const fechaTexto = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
  return texto(v);
};
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Período y filtros de la cabecera (los de registros_list.php). */
export interface PeriodoTiempo {
  desde: string;
  hasta: string;
  idUsuario: number | null;
  /** 1 = solo rotativos, 0 = solo no rotativos, null = todos. */
  rotativo: 0 | 1 | null;
}

export interface TipoMarcacion {
  id: number;
  codigo: string;
  descripcion: string;
  color: string;
}

export interface EmpleadoTiempo {
  id: number;
  nombre: string;
  login: string;
}

export interface RegistroTiempoFila {
  id: number;
  /** Tal como está guardada ('Y-m-d H:i:s'). */
  fechaHora: string;
  idUsuario: number;
  empleado: string;
  login: string | null;
  tipo: number;
  turnoCodigo: string | null;
  turnoDescripcion: string | null;
  turnoColor: string | null;
  alerta: boolean;
  motivoAlerta: string | null;
  origen: string | null;
  verificacion: string | null;
  ip: string | null;
  observaciones: string | null;
  /** Creada con la excepción "¿Emergencia?". */
  sinRestriccion: boolean;
  motivoExcepcion: string | null;
}

export interface IntentoTiempoFila {
  id: number;
  fechaHora: string;
  idUsuario: number;
  empleado: string;
  login: string | null;
  tipo: number | null;
  exitoso: boolean;
  motivoRechazo: string | null;
  origen: string | null;
  idRegistro: number | null;
  ip: string | null;
}

export interface TarjetasTiempo {
  registros: number;
  conAlerta: number;
  empleados: number;
  /** Intentos rechazados. */
  fallidos: number;
}

const EMPLEADO = "TRIM(CONCAT_WS(' ', u.firstname, u.lastname))";
const siNo = (col: string) => `(CASE WHEN ${col} = 1 THEN 'Sí' ELSE 'No' END)`;
const condicionTipo = (col: string) => (v: string) => sql`${sql.raw(col)} = ${Number(v)}`;

/** Columnas de la grilla de registros: el filtro de tipo usa los tipos de marcación vigentes. */
export function camposRegistroTiempo(tipos: readonly string[]) {
  return {
    id: { sql: 'r.rowid', tipo: 'numero' },
    fechaHora: { sql: 'r.fecha_hora', tipo: 'fecha' },
    empleado: { sql: EMPLEADO, tipo: 'texto' },
    login: { sql: 'u.login', tipo: 'texto' },
    tipo: { sql: 'r.tipo', tipo: 'lista', valores: tipos, condicion: condicionTipo('r.tipo') },
    turno: { sql: "CONCAT_WS(' - ', tt.codigo, tt.descripcion)", tipo: 'texto' },
    alerta: { sql: siNo('r.alerta'), tipo: 'lista', valores: ['Sí', 'No'] },
    motivoAlerta: { sql: 'r.motivo_alerta', tipo: 'texto' },
    origen: { sql: 'r.origen', tipo: 'texto' },
    verificacion: { sql: 'r.verify_mode', tipo: 'texto' },
    ip: { sql: 'r.ip', tipo: 'texto' },
    observaciones: { sql: 'r.observaciones', tipo: 'texto', ordenable: false },
  } satisfies Record<string, CampoGrilla>;
}
export type CampoRegistroTiempo = keyof ReturnType<typeof camposRegistroTiempo>;

export function camposIntentoTiempo(tipos: readonly string[]) {
  return {
    id: { sql: 'ri.rowid', tipo: 'numero' },
    fechaHora: { sql: 'ri.fecha_hora', tipo: 'fecha' },
    empleado: { sql: EMPLEADO, tipo: 'texto' },
    login: { sql: 'u.login', tipo: 'texto' },
    tipo: { sql: 'ri.tipo', tipo: 'lista', valores: tipos, condicion: condicionTipo('ri.tipo') },
    exitoso: { sql: siNo('ri.exitoso'), tipo: 'lista', valores: ['Sí', 'No'] },
    motivoRechazo: { sql: 'ri.motivo_rechazo', tipo: 'texto' },
    origen: { sql: 'ri.origen', tipo: 'texto' },
    idRegistro: { sql: 'ri.fk_registro', tipo: 'numero' },
    ip: { sql: 'ri.ip', tipo: 'texto' },
  } satisfies Record<string, CampoGrilla>;
}
export type CampoIntentoTiempo = keyof ReturnType<typeof camposIntentoTiempo>;

/**
 * Marcaciones de Control de tiempo (módulo integrostime): registros, intentos y tipos de
 * marcación. Las marcas reservadas por "¿Emergencia?" (fecha_hora NULL) no se listan.
 */
@Injectable()
export class RegistrosTiempoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async tablaExiste(nombre: string): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM information_schema.tables
          WHERE table_schema = DATABASE() AND table_name = ${P + nombre}`,
    );
    return n(f?.n) > 0;
  }

  async tipos(): Promise<TipoMarcacion[]> {
    const r = await this.filas(
      sql`SELECT rowid, codigo, descripcion, color FROM ${t('integrostime_tipo_marcacion')}
          WHERE status = 1 ORDER BY orden, rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      codigo: texto(f.codigo) ?? '',
      descripcion: texto(f.descripcion) ?? '',
      color: texto(f.color) ?? '#1565c0',
    }));
  }

  /** Para el selector: usuarios activos de la entidad (el del ERP actual). */
  async empleados(entity: number): Promise<EmpleadoTiempo[]> {
    const r = await this.filas(
      sql`SELECT rowid, ${sql.raw(EMPLEADO.replaceAll('u.', ''))} AS nombre, login
          FROM ${t('user')} WHERE statut = 1 AND entity IN (0, ${entity})
          ORDER BY lastname, firstname, rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nombre) ?? '',
      login: texto(f.login) ?? '',
    }));
  }

  /** Usuario y rotativo: lo común a registros, intentos y resúmenes. */
  private filtroUsuario(p: PeriodoTiempo, col: string, entity: number): SQL {
    const partes: SQL[] = [sql`u.entity IN (0, ${entity})`];
    if (p.idUsuario !== null) partes.push(sql`${sql.raw(col)} = ${p.idUsuario}`);
    if (p.rotativo !== null) partes.push(sql`IFNULL(ue.es_rotativo, 0) = ${p.rotativo}`);
    return sql.join(partes, sql` AND `);
  }

  private desdeRegistros(p: PeriodoTiempo, entity: number): SQL {
    return sql`FROM ${t('integrostime_registro')} r
      JOIN ${t('user')} u ON u.rowid = r.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = r.fk_user
      LEFT JOIN ${t('nomina_turnos_asignacion')} ta
        ON ta.fk_user = r.fk_user AND ta.fecha = DATE(r.fecha_hora) AND ta.active = 1
      LEFT JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = ta.fk_turno_tipo
      WHERE r.status = 1 AND r.fecha_hora IS NOT NULL
        AND r.fecha_hora >= ${p.desde} AND r.fecha_hora < ${p.hasta} + INTERVAL 1 DAY
        AND ${this.filtroUsuario(p, 'r.fk_user', entity)}`;
  }

  async registros(
    p: PeriodoTiempo,
    entity: number,
    tipos: readonly string[],
    c: ConsultaGrilla<CampoRegistroTiempo>,
  ): Promise<{ filas: RegistroTiempoFila[]; total: number }> {
    const campos = camposRegistroTiempo(tipos);
    const desde = this.desdeRegistros(p, entity);
    const where = condicionesGrilla(campos, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total ${desde} AND ${where}`),
      this.filas(
        sql`SELECT r.rowid, r.fecha_hora, r.fk_user, ${sql.raw(EMPLEADO)} AS empleado, u.login,
                   r.tipo, tt.codigo AS turno_codigo, tt.descripcion AS turno_descripcion,
                   tt.color AS turno_color, r.alerta, r.motivo_alerta, r.origen, r.verify_mode,
                   r.ip, r.observaciones, r.sin_restriccion, r.motivo_excepcion
            ${desde} AND ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql.raw('r.fecha_hora DESC, r.rowid DESC'), 'r.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((f) => ({
        id: n(f.rowid),
        fechaHora: fechaTexto(f.fecha_hora) ?? '',
        idUsuario: n(f.fk_user),
        empleado: texto(f.empleado) ?? '',
        login: texto(f.login),
        tipo: n(f.tipo),
        turnoCodigo: texto(f.turno_codigo),
        turnoDescripcion: texto(f.turno_descripcion),
        turnoColor: texto(f.turno_color),
        alerta: n(f.alerta) === 1,
        motivoAlerta: texto(f.motivo_alerta),
        origen: texto(f.origen),
        verificacion: texto(f.verify_mode),
        ip: texto(f.ip),
        observaciones: texto(f.observaciones),
        sinRestriccion: n(f.sin_restriccion) === 1,
        motivoExcepcion: texto(f.motivo_excepcion),
      })),
    };
  }

  async intentos(
    p: PeriodoTiempo,
    entity: number,
    tipos: readonly string[],
    c: ConsultaGrilla<CampoIntentoTiempo>,
  ): Promise<{ filas: IntentoTiempoFila[]; total: number }> {
    const campos = camposIntentoTiempo(tipos);
    const desde = sql`FROM ${t('integrostime_registro_intento')} ri
      JOIN ${t('user')} u ON u.rowid = ri.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = ri.fk_user
      WHERE ri.fecha_hora >= ${p.desde} AND ri.fecha_hora < ${p.hasta} + INTERVAL 1 DAY
        AND ${this.filtroUsuario(p, 'ri.fk_user', entity)}`;
    const where = condicionesGrilla(campos, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total ${desde} AND ${where}`),
      this.filas(
        sql`SELECT ri.rowid, ri.fecha_hora, ri.fk_user, ${sql.raw(EMPLEADO)} AS empleado, u.login,
                   ri.tipo, ri.exitoso, ri.motivo_rechazo, ri.origen, ri.fk_registro, ri.ip
            ${desde} AND ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql.raw('ri.fecha_hora DESC, ri.rowid DESC'), 'ri.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((f) => ({
        id: n(f.rowid),
        fechaHora: fechaTexto(f.fecha_hora) ?? '',
        idUsuario: n(f.fk_user),
        empleado: texto(f.empleado) ?? '',
        login: texto(f.login),
        tipo: f.tipo === null || f.tipo === undefined ? null : n(f.tipo),
        exitoso: n(f.exitoso) === 1,
        motivoRechazo: texto(f.motivo_rechazo),
        origen: texto(f.origen),
        idRegistro: f.fk_registro === null || f.fk_registro === undefined ? null : n(f.fk_registro),
        ip: texto(f.ip),
      })),
    };
  }

  /** Tarjetas: todo el período, sin el filtro de empleado (como en el ERP actual). */
  async tarjetas(desde: string, hasta: string): Promise<TarjetasTiempo> {
    const rango = sql`fecha_hora >= ${desde} AND fecha_hora < ${hasta} + INTERVAL 1 DAY`;
    const [[r], [i]] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, SUM(alerta) AS alertas, COUNT(DISTINCT fk_user) AS empleados
            FROM ${t('integrostime_registro')} WHERE status = 1 AND ${rango}`,
      ),
      this.filas(
        sql`SELECT COUNT(*) AS n FROM ${t('integrostime_registro_intento')}
            WHERE exitoso = 0 AND ${rango}`,
      ),
    ]);
    return {
      registros: n(r?.total),
      conAlerta: n(r?.alertas),
      empleados: n(r?.empleados),
      fallidos: n(i?.n),
    };
  }

  /** Marcas vigentes del período en orden, y los empleados que las tienen. */
  async marcas(
    p: PeriodoTiempo,
    entity: number,
  ): Promise<{ marcas: MarcaTiempo[]; empleados: EmpleadoTiempo[] }> {
    const r = await this.filas(
      sql`SELECT r.fk_user, r.tipo, r.fecha_hora, ${sql.raw(EMPLEADO)} AS empleado, u.login
          FROM ${t('integrostime_registro')} r
          JOIN ${t('user')} u ON u.rowid = r.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = r.fk_user
          WHERE r.status = 1 AND r.fecha_hora IS NOT NULL
            AND r.fecha_hora >= ${p.desde} AND r.fecha_hora < ${p.hasta} + INTERVAL 1 DAY
            AND ${this.filtroUsuario(p, 'r.fk_user', entity)}
          ORDER BY r.fecha_hora, r.rowid`,
    );
    const empleados = new Map<number, EmpleadoTiempo>();
    const marcas = r.map((f) => {
      const id = n(f.fk_user);
      if (!empleados.has(id)) {
        empleados.set(id, { id, nombre: texto(f.empleado) ?? '', login: texto(f.login) ?? '' });
      }
      return { idUsuario: id, tipo: n(f.tipo), fechaHora: fechaTexto(f.fecha_hora) ?? '' };
    });
    return { marcas, empleados: [...empleados.values()] };
  }

  /**
   * Horas pactadas por semana (getHorasSemanaEsperadas): suma de las franjas de la jornada
   * activa, propias o del perfil de horario de integrosac (si está instalado).
   */
  async horasSemana(ids: number[], conPerfiles: boolean): Promise<Map<number, number>> {
    const resultado = new Map<number, number>();
    if (ids.length === 0) return resultado;
    const duracion = `TIME_TO_SEC(TIMEDIFF(CASE WHEN s.time_end < s.time_start
      THEN ADDTIME(s.time_end, '24:00:00') ELSE s.time_end END, s.time_start))`;
    const perfil = conPerfiles
      ? sql`WHEN j.fk_iac_profile IS NOT NULL THEN (SELECT SUM(${sql.raw(duracion)})
              FROM ${t('iac_schedule_segment')} s WHERE s.fk_profile = j.fk_iac_profile)`
      : sql`WHEN j.fk_iac_profile IS NOT NULL THEN NULL`;
    const r = await this.filas(
      sql`SELECT j.fk_user, CASE ${perfil}
                 ELSE (SELECT SUM(${sql.raw(duracion)}) FROM ${t('nomina_jornada_segmento')} s
                        WHERE s.fk_jornada = j.rowid) END AS segundos
          FROM ${t('nomina_jornada')} j
          WHERE j.active = 1 AND j.fk_user IN (${lista(ids)})
            AND j.rowid = (SELECT MIN(j2.rowid) FROM ${t('nomina_jornada')} j2
                            WHERE j2.fk_user = j.fk_user AND j2.active = 1)`,
    );
    for (const f of r) {
      if (f.segundos !== null && f.segundos !== undefined) {
        resultado.set(n(f.fk_user), Math.round((n(f.segundos) / 3600) * 100) / 100);
      }
    }
    return resultado;
  }

  /** Anula una marcación vigente (status = 0). Devuelve si existía. */
  async anular(id: number): Promise<boolean> {
    const [r] = await this.db.execute(
      sql`UPDATE ${t('integrostime_registro')} SET status = 0
          WHERE rowid = ${id} AND status = 1 AND fecha_hora IS NOT NULL`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows > 0;
  }
}
