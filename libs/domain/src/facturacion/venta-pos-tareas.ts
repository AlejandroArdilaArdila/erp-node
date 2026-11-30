import type { SesionLegado } from '@erp/database';
import { generarAsientosContables } from './venta-pos-asientos.js';
import { armarJsonFacturaDian, sembrarNumeracionLocal } from './venta-pos-json-dian.js';

/**
 * Cola de trabajo posterior a la venta (outbox, H3): contabilidad y JSON DIAN.
 *
 * La venta deja sus tareas en `llx_erp_tareas_factura` dentro de su propia
 * transacción (o se guardan las dos cosas o ninguna) y, después del COMMIT, las
 * ejecuta en línea para responder al POS lo mismo que el procedimiento
 * (`statusAsientos`, y el CUFE/QR listo para imprimir). Si una tarea falla o el
 * proceso se cae a mitad, queda pendiente y `ColaFacturasService` la reintenta.
 *
 * Tabla: sql/2026-11-30_cola-facturas.sql.
 */
export type TipoTareaFactura = 'asientos' | 'json_dian';

/** Datos de una tarea (los parámetros de la venta que necesita para repetirse). */
export interface DatosTareaFactura {
  /** asientos: usuario que valida (p_employee_id). */
  usuario?: unknown;
  /** json_dian: tipo de factura (1 o 2). */
  tipoFac?: unknown;
  /** json_dian: numeración local del POS (`null` si la venta no la trae). */
  local?: unknown[] | null;
}

/** Intentos antes de dejar la tarea como fallida (estado 2) para revisión. */
export const MAX_INTENTOS_TAREA = 15;

/**
 * Gracia antes de que el proceso de la cola tome una tarea recién encolada: la
 * venta la está ejecutando en línea (además las dos usan el mismo candado).
 */
const GRACIA_MINUTOS = 2;

export const candadoTareaFactura = (idFactura: number) => `tarea-factura:${idFactura}`;

/** Encola (o reactiva) una tarea. Va dentro de la transacción de la venta. */
export async function encolarTarea(
  s: SesionLegado,
  idFactura: number,
  tipo: TipoTareaFactura,
  datos: DatosTareaFactura,
): Promise<void> {
  await s.ejecutar(
    `INSERT INTO llx_erp_tareas_factura (fk_facture, tipo, estado, intentos, datos, proximo_intento, datec)
     VALUES (?, ?, 0, 0, ?, NOW() + INTERVAL ${GRACIA_MINUTOS} MINUTE, NOW())
     ON DUPLICATE KEY UPDATE estado = 0, intentos = 0, ultimo_error = NULL,
       datos = VALUES(datos), proximo_intento = VALUES(proximo_intento)`,
    [idFactura, tipo, JSON.stringify(datos)],
  );
}

/** La tarea terminó bien. */
export async function terminarTarea(
  s: SesionLegado,
  idFactura: number,
  tipo: TipoTareaFactura,
): Promise<void> {
  await s.ejecutar(
    `UPDATE llx_erp_tareas_factura SET estado = 1, intentos = intentos + 1, ultimo_error = NULL
      WHERE fk_facture = ? AND tipo = ?`,
    [idFactura, tipo],
  );
}

/**
 * La tarea falló: se reintenta con espera creciente (5 min, 10, 20… hasta 24 h)
 * y, pasados MAX_INTENTOS_TAREA, queda fallida (estado 2) para revisión.
 */
export async function posponerTarea(
  s: SesionLegado,
  idFactura: number,
  tipo: TipoTareaFactura,
  error: string,
): Promise<void> {
  await s.ejecutar(
    `UPDATE llx_erp_tareas_factura
        SET intentos = intentos + 1,
            estado = IF(intentos >= ?, 2, 0),
            proximo_intento = NOW() + INTERVAL LEAST(5 * POW(2, intentos - 1), 1440) MINUTE,
            ultimo_error = LEFT(?, 1000)
      WHERE fk_facture = ? AND tipo = ?`,
    [MAX_INTENTOS_TAREA, error, idFactura, tipo],
  );
}

/**
 * Asientos de la venta (etapa 10, en TypeScript: venta-pos-asientos.ts) con los mismos
 * argumentos con los que `sp_pos_crear_ticket_v1` llamaba a `sp_pos_generar_asientos_contables`. Se llama dentro de una transacción
 * (el procedimiento usa un SAVEPOINT): si falla por configuración deshace solo lo
 * contable y deja `error_contable`. Devuelve [status, mensaje].
 */
export function generarAsientos(
  s: SesionLegado,
  idFactura: number,
  usuario: unknown,
): Promise<unknown[]> {
  return generarAsientosContables(s, idFactura, 'Validación de factura de cliente', usuario, 0);
}

/**
 * JSON DIAN de la venta (CUFE/CUDE y QR que imprime el POS): primero siembra la
 * numeración local, si la venta la trae, y luego arma el JSON completo, como
 * `sp_pos_crear_ticket_v1`. Devuelve [status, mensaje] del armado.
 */
export async function generarJsonDian(
  s: SesionLegado,
  idFactura: number,
  tipoFac: unknown,
  local: unknown[] | null | undefined,
): Promise<unknown[]> {
  if (local) await sembrarNumeracionLocal(s, idFactura, tipoFac, local);
  return armarJsonFacturaDian(s, idFactura, 0);
}

/** Texto de un error de SQL como lo devuelven los procedimientos. */
export function mensajeErrorSql(error: unknown): string | null {
  const e = error as { sqlState?: string; sqlMessage?: string };
  if (e?.sqlState === undefined) return null;
  return `Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`;
}

/** Resultado de ejecutar una tarea. `errorSql`: falló por SQL y quedó pendiente. */
export interface ResultadoTarea {
  status: unknown;
  mensaje: unknown;
  errorSql: string | null;
}

/**
 * Ejecuta los asientos en su propia transacción (el procedimiento usa un
 * SAVEPOINT, igual que dentro de la venta) y marca la tarea. Un error de SQL
 * deja la tarea pendiente; cualquier otro error se lanza.
 */
export async function procesarAsientos(
  s: SesionLegado,
  idFactura: number,
  usuario: unknown,
): Promise<ResultadoTarea> {
  try {
    await s.iniciar();
    const [status, mensaje] = await generarAsientos(s, idFactura, usuario);
    if (Number(status) === 1) await terminarTarea(s, idFactura, 'asientos');
    else await posponerTarea(s, idFactura, 'asientos', aTexto(mensaje));
    await s.confirmar();
    return { status, mensaje, errorSql: null };
  } catch (error) {
    const errorSql = mensajeErrorSql(error);
    if (errorSql === null) throw error;
    await s.deshacer();
    await posponerSinFallar(s, idFactura, 'asientos', errorSql);
    return { status: 2, mensaje: errorSql, errorSql };
  }
}

/**
 * Ejecuta el JSON DIAN en autocommit, como el procedimiento, y marca la tarea:
 * status 2 del armado (validación previa) o un error de SQL la dejan pendiente.
 */
export async function procesarJsonDian(
  s: SesionLegado,
  idFactura: number,
  tipoFac: unknown,
  local: unknown[] | null | undefined,
): Promise<ResultadoTarea> {
  try {
    const [status, mensaje] = await generarJsonDian(s, idFactura, tipoFac, local);
    if (Number(status) === 2) await posponerTarea(s, idFactura, 'json_dian', aTexto(mensaje));
    else await terminarTarea(s, idFactura, 'json_dian');
    return { status, mensaje, errorSql: null };
  } catch (error) {
    const errorSql = mensajeErrorSql(error);
    if (errorSql === null) throw error;
    await posponerSinFallar(s, idFactura, 'json_dian', errorSql);
    return { status: 2, mensaje: errorSql, errorSql };
  }
}

/** Posponer sin lanzar: si ni eso se puede, la tarea sigue pendiente (vence su espera). */
async function posponerSinFallar(
  s: SesionLegado,
  idFactura: number,
  tipo: TipoTareaFactura,
  error: string,
): Promise<void> {
  try {
    await posponerTarea(s, idFactura, tipo, error);
  } catch (e) {
    if (mensajeErrorSql(e) === null) throw e;
  }
}

/** Mensaje OUT de un procedimiento (texto o NULL) como texto. */
function aTexto(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}
