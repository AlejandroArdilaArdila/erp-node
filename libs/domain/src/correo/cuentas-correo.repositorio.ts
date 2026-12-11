import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { ProveedorCorreo } from './tipos-correo.js';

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
  return s(v).slice(0, 19);
};

export const TABLAS_CORREO = ['erp_correo_cuenta', 'erp_correo_uso', 'erp_correo_envio'];

export interface CuentaCorreoFila {
  id: number;
  nombre: string;
  proveedor: ProveedorCorreo;
  remitente: string;
  nombreRemitente: string;
  responderA: string;
  /** JSON tal como está guardado (secretos cifrados). */
  config: string;
  porDefecto: boolean;
  activa: boolean;
  ultimaPrueba: string | null;
  pruebaOk: boolean | null;
  ultimoError: string;
}

export interface DatosCuenta {
  nombre: string;
  proveedor: ProveedorCorreo;
  remitente: string;
  nombreRemitente: string;
  responderA: string;
  config: string;
  activa: boolean;
}

/** Cuentas de correo y su uso por tipo de documento (llx_erp_correo_cuenta y _uso). */
@Injectable()
export class CuentasCorreoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Corrieron el script? (sin caché: lo corre el usuario). */
  async instalado(): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM information_schema.tables
          WHERE table_schema = DATABASE()
            AND table_name IN (${sql.join(
              TABLAS_CORREO.map((x) => sql`${PREFIJO_LEGADO + x}`),
              sql`, `,
            )})`,
    );
    return n(f?.n) === TABLAS_CORREO.length;
  }

  private aCuenta(f: Fila): CuentaCorreoFila {
    return {
      id: n(f.rowid),
      nombre: s(f.nombre),
      proveedor: s(f.proveedor) as ProveedorCorreo,
      remitente: s(f.remitente),
      nombreRemitente: s(f.nombre_remitente),
      responderA: s(f.responder_a),
      config: s(f.config),
      porDefecto: n(f.por_defecto) === 1,
      activa: n(f.activa) === 1,
      ultimaPrueba: fecha(f.ultima_prueba),
      pruebaOk: f.prueba_ok === null || f.prueba_ok === undefined ? null : n(f.prueba_ok) === 1,
      ultimoError: s(f.ultimo_error),
    };
  }

  async cuentas(entidad: number): Promise<CuentaCorreoFila[]> {
    const filas = await this.filas(
      sql`SELECT * FROM ${t('erp_correo_cuenta')} WHERE entity = ${entidad} ORDER BY nombre, rowid`,
    );
    return filas.map((f) => this.aCuenta(f));
  }

  async cuenta(
    id: number,
    entidad: number,
    ej: LegacyEjecutor = this.db,
    bloquear = false,
  ): Promise<CuentaCorreoFila | null> {
    const [f] = await this.filas(
      sql`SELECT * FROM ${t('erp_correo_cuenta')} WHERE rowid = ${id} AND entity = ${entidad}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
      ej,
    );
    return f ? this.aCuenta(f) : null;
  }

  async nombreUsado(entidad: number, nombre: string, exceptoId: number): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('erp_correo_cuenta')}
          WHERE entity = ${entidad} AND nombre = ${nombre} AND rowid <> ${exceptoId} LIMIT 1`,
    );
    return !!f;
  }

  async contar(entidad: number, ej: LegacyEjecutor = this.db): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('erp_correo_cuenta')} WHERE entity = ${entidad}`,
      ej,
    );
    return n(f?.n);
  }

  async crear(
    ej: LegacyEjecutor,
    entidad: number,
    d: DatosCuenta & { porDefecto: boolean; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('erp_correo_cuenta')}
            (entity, nombre, proveedor, remitente, nombre_remitente, responder_a, config,
             por_defecto, activa, date_creation, fk_user_creat)
          VALUES (${entidad}, ${d.nombre}, ${d.proveedor}, ${d.remitente},
                  ${d.nombreRemitente || null}, ${d.responderA || null}, ${d.config},
                  ${d.porDefecto ? 1 : 0}, ${d.activa ? 1 : 0}, ${d.ahora}, ${d.idUsuario})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editar(
    ej: LegacyEjecutor,
    id: number,
    d: DatosCuenta & { idUsuario: number; ahora: string },
  ): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('erp_correo_cuenta')}
          SET nombre = ${d.nombre}, proveedor = ${d.proveedor}, remitente = ${d.remitente},
              nombre_remitente = ${d.nombreRemitente || null}, responder_a = ${d.responderA || null},
              config = ${d.config}, activa = ${d.activa ? 1 : 0},
              prueba_ok = NULL, ultima_prueba = NULL, ultimo_error = NULL,
              tms = ${d.ahora}, fk_user_modif = ${d.idUsuario}
          WHERE rowid = ${id}`,
    );
  }

  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('erp_correo_cuenta')} WHERE rowid = ${id}`);
  }

  /** Deja una sola cuenta por defecto en la entidad (o ninguna con id 0). */
  async fijarPorDefecto(ej: LegacyEjecutor, entidad: number, id: number): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('erp_correo_cuenta')} SET por_defecto = IF(rowid = ${id}, 1, 0)
          WHERE entity = ${entidad} ORDER BY rowid`,
    );
  }

  async guardarPrueba(id: number, d: { ahora: string; ok: boolean; error: string }): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('erp_correo_cuenta')}
          SET ultima_prueba = ${d.ahora}, prueba_ok = ${d.ok ? 1 : 0},
              ultimo_error = ${d.ok ? null : d.error.slice(0, 500)}
          WHERE rowid = ${id}`,
    );
  }

  async usos(entidad: number): Promise<Array<{ tipo: string; idCuenta: number }>> {
    const filas = await this.filas(
      sql`SELECT tipo, fk_cuenta FROM ${t('erp_correo_uso')} WHERE entity = ${entidad}`,
    );
    return filas.map((f) => ({ tipo: s(f.tipo), idCuenta: n(f.fk_cuenta) }));
  }

  async fijarUso(entidad: number, tipo: string, idCuenta: number | null): Promise<void> {
    if (idCuenta === null) {
      await this.db.execute(
        sql`DELETE FROM ${t('erp_correo_uso')} WHERE entity = ${entidad} AND tipo = ${tipo}`,
      );
      return;
    }
    await this.db.execute(
      sql`INSERT INTO ${t('erp_correo_uso')} (entity, tipo, fk_cuenta)
          VALUES (${entidad}, ${tipo}, ${idCuenta})
          ON DUPLICATE KEY UPDATE fk_cuenta = VALUES(fk_cuenta)`,
    );
  }

  /** Cuenta activa para el tipo: la asignada o, si no hay, la por defecto. */
  async cuentaPara(entidad: number, tipo: string): Promise<CuentaCorreoFila | null> {
    const [f] = await this.filas(
      sql`SELECT c.* FROM ${t('erp_correo_cuenta')} c
          LEFT JOIN ${t('erp_correo_uso')} u
            ON u.fk_cuenta = c.rowid AND u.entity = c.entity AND u.tipo = ${tipo}
          WHERE c.entity = ${entidad} AND c.activa = 1 AND (u.rowid IS NOT NULL OR c.por_defecto = 1)
          ORDER BY u.rowid IS NULL, c.rowid
          LIMIT 1`,
    );
    return f ? this.aCuenta(f) : null;
  }
}
