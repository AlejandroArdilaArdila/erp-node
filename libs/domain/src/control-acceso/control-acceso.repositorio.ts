import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const fecha = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const d = (x: number) => String(x).padStart(2, '0');
    return `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())} ${d(v.getHours())}:${d(v.getMinutes())}:${d(v.getSeconds())}`;
  }
  return s(v);
};

/** Tablas que crea sql/2026-12-11_control-acceso.sql. */
export const TABLAS_CONTROL_ACCESO = [
  'iac_whitelist',
  'iac_log',
  'iac_session',
  'iac_schedule_profile',
  'iac_schedule_segment',
  'iac_schedule_marcacion',
  'iac_user_schedule',
  'iac_user_segment',
];

export interface IpAutorizadaFila {
  id: number;
  ip: string;
  etiqueta: string;
  activa: boolean;
  creada: string | null;
  creadaPor: string;
  modificada: string | null;
}

export interface UsuarioAccesoFila {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  cualquierIp: boolean;
}

export interface RegistroAccesoFila {
  id: number;
  fecha: string | null;
  ip: string;
  login: string;
  resultado: string;
  motivo: string;
  navegador: string;
}

export interface IntentoAcceso {
  fecha: string;
  ip: string;
  login: string;
  resultado: 'ALLOWED' | 'BLOCKED' | 'BYPASS' | 'WARNING' | 'FORCED_LOGOUT';
  motivo: string | null;
  navegador: string;
}

/**
 * Tablas del control de acceso (llx_iac_*, custom/integrosac) y la columna `llx_user.ip_bypass`
 * que el mismo módulo agrega. Fechas en hora local (las pasa el servicio).
 */
@Injectable()
export class ControlAccesoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Están creadas las tablas y la columna del script? (sin caché: lo corre el usuario). */
  async instalado(): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT
            (SELECT COUNT(*) FROM information_schema.tables
              WHERE table_schema = DATABASE()
                AND table_name IN (${sql.join(
                  TABLAS_CONTROL_ACCESO.map((x) => sql`${PREFIJO_LEGADO + x}`),
                  sql`, `,
                )})) AS tablas,
            (SELECT COUNT(*) FROM information_schema.columns
              WHERE table_schema = DATABASE() AND table_name = ${`${PREFIJO_LEGADO}user`}
                AND column_name = 'ip_bypass') AS columna`,
    );
    return n(f?.tablas) === TABLAS_CONTROL_ACCESO.length && n(f?.columna) === 1;
  }

  async ips(): Promise<IpAutorizadaFila[]> {
    const r = await this.filas(
      sql`SELECT w.rowid, w.ip_address, w.label, w.active, w.date_created, w.date_modified,
                 TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre,
                 u.login
          FROM ${t('iac_whitelist')} w
          LEFT JOIN ${t('user')} u ON u.rowid = w.fk_user_create
          ORDER BY w.active DESC, w.ip_address`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ip: s(f.ip_address),
      etiqueta: s(f.label),
      activa: n(f.active) === 1,
      creada: fecha(f.date_created),
      creadaPor: s(f.nombre) || s(f.login),
      modificada: fecha(f.date_modified),
    }));
  }

  async ip(id: number, ej: LegacyEjecutor = this.db): Promise<IpAutorizadaFila | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, ip_address, label, active, date_created, date_modified
          FROM ${t('iac_whitelist')} WHERE rowid = ${id} FOR UPDATE`,
      ej,
    );
    return f
      ? {
          id: n(f.rowid),
          ip: s(f.ip_address),
          etiqueta: s(f.label),
          activa: n(f.active) === 1,
          creada: fecha(f.date_created),
          creadaPor: '',
          modificada: fecha(f.date_modified),
        }
      : null;
  }

  /** Reglas activas (isIPWhitelisted). */
  async reglasActivas(ej: LegacyEjecutor = this.db): Promise<string[]> {
    const r = await this.filas(
      sql`SELECT ip_address FROM ${t('iac_whitelist')} WHERE active = 1`,
      ej,
    );
    return r.map((f) => s(f.ip_address).trim());
  }

  /** Reglas activas bloqueando la tabla: para no dejar el control encendido sin ninguna IP. */
  async contarActivasBloqueando(ej: LegacyEjecutor): Promise<number> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('iac_whitelist')} WHERE active = 1 ORDER BY rowid FOR UPDATE`,
      ej,
    );
    return r.length;
  }

  async existeRegla(regla: string, ej: LegacyEjecutor): Promise<boolean> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('iac_whitelist')} WHERE ip_address = ${regla}`,
      ej,
    );
    return r.length > 0;
  }

  async crearIp(
    ej: LegacyEjecutor,
    d: { regla: string; etiqueta: string; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('iac_whitelist')}
            (ip_address, label, active, date_created, fk_user_create)
          VALUES (${d.regla}, ${d.etiqueta || null}, 1, ${d.ahora}, ${d.idUsuario})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editarIp(
    ej: LegacyEjecutor,
    id: number,
    d: { etiqueta: string; activa: boolean; idUsuario: number; ahora: string },
  ): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('iac_whitelist')}
          SET label = ${d.etiqueta || null}, active = ${d.activa ? 1 : 0},
              date_modified = ${d.ahora}, fk_user_modify = ${d.idUsuario}
          WHERE rowid = ${id}`,
    );
  }

  async eliminarIp(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('iac_whitelist')} WHERE rowid = ${id}`);
  }

  /** Usuarios activos de la entidad con su permiso de entrar desde cualquier IP. */
  async usuarios(entidad: number): Promise<UsuarioAccesoFila[]> {
    const r = await this.filas(
      sql`SELECT rowid, login, firstname, lastname, admin, ip_bypass
          FROM ${t('user')}
          WHERE statut = 1 AND entity IN (0, ${entidad})
          ORDER BY admin DESC, lastname, firstname, login`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      login: s(f.login),
      nombre: [s(f.firstname), s(f.lastname)].filter(Boolean).join(' ') || s(f.login),
      admin: n(f.admin) === 1,
      cualquierIp: n(f.ip_bypass) === 1,
    }));
  }

  async usuarioExiste(id: number, entidad: number): Promise<boolean> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entidad})`,
    );
    return r.length > 0;
  }

  async fijarCualquierIp(id: number, valor: boolean): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('user')} SET ip_bypass = ${valor ? 1 : 0} WHERE rowid = ${id}`,
    );
  }

  /** userHasBypass: activo y con ip_bypass. */
  async tieneCualquierIp(idUsuario: number): Promise<boolean> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('user')}
          WHERE rowid = ${idUsuario} AND statut = 1 AND ip_bypass = 1`,
    );
    return r.length > 0;
  }

  async registrar(i: IntentoAcceso): Promise<void> {
    await this.db.execute(
      sql`INSERT INTO ${t('iac_log')}
            (date_attempt, ip_address, login, result, block_reason, user_agent)
          VALUES (${i.fecha}, ${i.ip.slice(0, 45)}, ${i.login.slice(0, 255)}, ${i.resultado},
                  ${i.motivo}, ${i.navegador.slice(0, 500)})`,
    );
  }

  async registros(
    desde: string,
    hasta: string,
    limite: number,
  ): Promise<{ filas: RegistroAccesoFila[]; total: number; conteos: Record<string, number> }> {
    const [filas, conteos] = await Promise.all([
      this.filas(
        sql`SELECT rowid, date_attempt, ip_address, login, result, block_reason,
                   SUBSTRING(user_agent, 1, 250) AS user_agent
            FROM ${t('iac_log')}
            WHERE date_attempt >= ${desde} AND date_attempt < ${hasta}
            ORDER BY date_attempt DESC, rowid DESC
            LIMIT ${limite}`,
      ),
      this.filas(
        sql`SELECT result, COUNT(*) AS cantidad FROM ${t('iac_log')}
            WHERE date_attempt >= ${desde} AND date_attempt < ${hasta}
            GROUP BY result`,
      ),
    ]);
    const c: Record<string, number> = {};
    for (const f of conteos) c[s(f.result)] = n(f.cantidad);
    return {
      filas: filas.map((f) => ({
        id: n(f.rowid),
        fecha: fecha(f.date_attempt),
        ip: s(f.ip_address),
        login: s(f.login),
        resultado: s(f.result),
        motivo: s(f.block_reason),
        navegador: s(f.user_agent),
      })),
      total: Object.values(c).reduce((a, b) => a + b, 0),
      conteos: c,
    };
  }

  /** Borra los registros anteriores a esa fecha; devuelve cuántos. */
  async borrarRegistros(antesDe: string): Promise<number> {
    const [r] = await this.db.execute(
      sql`DELETE FROM ${t('iac_log')} WHERE date_attempt < ${antesDe}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }
}
