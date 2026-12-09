import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';
import type { CambioAuditoriaCuadre, CuadreNuevo, EstadoCuadre } from './cuadre-caja.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Sesión de caja con su cuadre. */
export interface SesionCuadre extends EstadoCuadre {
  id: number;
  /** estado de la apertura: 1 abierta. */
  estado: number;
}

/** Una fila del historial del cuadre (integrospos_cuadre_log). */
export interface FilaHistorialCuadre {
  id: number;
  accion: string;
  fecha: string;
  idUsuario: number | null;
  anteriores: string | null;
  nuevos: string | null;
}

/** El card de la auditoría es la pantalla de integros, para que su grilla enlace la caja. */
const CARD = '/custom/integrospos/backend/cierres/cierres.php';

/**
 * Escrituras y lecturas del cuadre de caja (guardarCuadre, cerrarCuadre, abrirCuadre y
 * getLogCuadre de CierresApi): integrospos_terminal_aperturacierre (cuadre,
 * monto_contado_cajero, efectivo_entregado, cuadre_estado), integrospos_cuadre_log y la auditoría
 * global de integros (módulo pos_sesiones, sin evento de agenda).
 */
@Injectable()
export class CuadreCajaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private static sesion(o: Fila): SesionCuadre {
    return {
      id: Number(o.rowid),
      estado: Number(o.estado ?? 0),
      cuadreJson: texto(o.cuadre),
      contado: texto(o.monto_contado_cajero),
      efectivo: texto(o.efectivo_entregado),
      cerrado: Number(o.cuadre_estado ?? 0) === 1,
    };
  }

  private async una(ejecutor: LegacyEjecutor, id: number, bloquear: boolean) {
    const [f] = await ejecutor.execute(sql`
      SELECT rowid, estado, CAST(cuadre AS CHAR) AS cuadre, monto_contado_cajero,
             efectivo_entregado, cuadre_estado
        FROM ${t('integrospos_terminal_aperturacierre')}
       WHERE rowid = ${id}${bloquear ? sql` FOR UPDATE` : sql``}`);
    const o = (f as unknown as Fila[])[0];
    return o ? CuadreCajaRepositorio.sesion(o) : null;
  }

  /** La sesión, bloqueada hasta el final de la transacción. */
  paraActualizar(tx: LegacyEjecutor, id: number): Promise<SesionCuadre | null> {
    return this.una(tx, id, true);
  }

  /** La sesión, sin bloquear (lecturas de la pantalla). */
  sesion(id: number): Promise<SesionCuadre | null> {
    return this.una(this.db, id, false);
  }

  /** Vuelve a leer la sesión dentro de la transacción (lo que quedó guardado). */
  releer(tx: LegacyEjecutor, id: number): Promise<SesionCuadre | null> {
    return this.una(tx, id, false);
  }

  async guardar(tx: LegacyEjecutor, id: number, c: CuadreNuevo): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integrospos_terminal_aperturacierre')}
         SET cuadre = ${c.cuadreJson === null ? null : sql`CAST(${c.cuadreJson} AS JSON)`},
             monto_contado_cajero = ${c.total},
             efectivo_entregado = ${c.efectivo}
       WHERE rowid = ${id}`);
  }

  async cambiarEstado(tx: LegacyEjecutor, id: number, cerrado: boolean): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integrospos_terminal_aperturacierre')}
         SET cuadre_estado = ${cerrado ? 1 : 0}
       WHERE rowid = ${id}`);
  }

  async registrarHistorial(
    tx: LegacyEjecutor,
    h: {
      id: number;
      accion: 'editar' | 'cerrar' | 'abrir';
      anteriores: string;
      nuevos: string;
      idUsuario: number;
      fecha: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integrospos_cuadre_log')}
        (fk_apertura, accion, datos_anteriores, datos_nuevos, fk_user, fecha)
      VALUES (${h.id}, ${h.accion}, CAST(${h.anteriores} AS JSON), CAST(${h.nuevos} AS JSON),
              ${h.idUsuario}, ${h.fecha})`);
  }

  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: { id: number; idUsuario: number; fecha: string; cambios: CambioAuditoriaCuadre[] },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('pos_sesiones', ${CARD}, 'pos_aperturacierre', ${a.id}, NULL, ${a.idUsuario},
              ${a.fecha}, ${JSON.stringify(a.cambios)})`);
  }

  /** Historial del cuadre, lo más reciente primero (getLogCuadre). */
  async historial(id: number): Promise<FilaHistorialCuadre[]> {
    const [f] = await this.db.execute(sql`
      SELECT rowid, accion, fecha, fk_user,
             CAST(datos_anteriores AS CHAR) AS anteriores, CAST(datos_nuevos AS CHAR) AS nuevos
        FROM ${t('integrospos_cuadre_log')}
       WHERE fk_apertura = ${id}
       ORDER BY fecha DESC, rowid DESC`);
    return (f as unknown as Fila[]).map((o) => ({
      id: Number(o.rowid),
      accion: texto(o.accion) ?? '',
      fecha: (texto(o.fecha) ?? '').slice(0, 19),
      idUsuario: o.fk_user === null || o.fk_user === undefined ? null : Number(o.fk_user),
      anteriores: texto(o.anteriores),
      nuevos: texto(o.nuevos),
    }));
  }

  /**
   * Fecha de referencia de «facturas después del cuadre» (getFacturasPostCuadre): el último cierre
   * del cuadre si está cerrado; si no, el último registro del historial.
   */
  async referencia(id: number, soloCierres: boolean): Promise<string | null> {
    const [f] = await this.db.execute(sql`
      SELECT MAX(fecha) AS fecha FROM ${t('integrospos_cuadre_log')}
       WHERE fk_apertura = ${id}${soloCierres ? sql` AND accion = 'cerrar'` : sql``}`);
    const v = texto((f as unknown as Fila[])[0]?.fecha);
    return v ? v.slice(0, 19) : null;
  }
}
