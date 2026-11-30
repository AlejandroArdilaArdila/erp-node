import type { SesionLegado } from '@erp/database';

/**
 * Numeración de la venta POS con contador por prefijo (H1), en vez de
 * sp_pos_numerar_factura (que recorre llx_facture en cada venta y rellena huecos).
 *
 * Decisiones del equipo (2026-11-30):
 * - El número **siempre crece**: no se reutilizan números ni se rellenan huecos
 *   (el procedimiento le daba a una venta de hoy un número menor que el de ayer).
 * - El número se toma **al final de la transacción** de la venta (ADR 0004,
 *   regla 4): una venta que falla no consume ni libera números.
 * - Se rechaza la venta si el número pasa el tope de la resolución (`a`) o si la
 *   resolución está vencida (`fecha_hasta`).
 *
 * Convive con quien todavía numera recorriendo llx_facture (apipos, notas
 * crédito, Dolibarr): si el número siguiente ya existe, se salta.
 */

/** Tablas de configuración de numeración: [factura, nota crédito] por tipo (1 factura, 2 POS, 3 borrador). */
const TABLA_NUMERACION: Record<number, [string, string]> = {
  1: ['llx_facturacione_config_invoice', 'llx_facturacione_config_creditnote'],
  2: ['llx_facturacione_config_invoice_pos', 'llx_facturacione_config_creditnote_pos'],
  3: ['llx_facturacione_config_invoice_borrador', 'llx_facturacione_config_creditnote_borrador'],
};

/** Resolución con la que se numerará la venta. */
export interface ConfigNumeracion {
  prefijo: string;
  de: number;
  /** Tope del rango (`a`); 0 = sin tope. */
  a: number;
}

export type ResultadoConfig = { ok: true; cfg: ConfigNumeracion } | { ok: false; mensaje: string };
export type ResultadoNumero =
  { ok: true; ref: string; numero: number } | { ok: false; mensaje: string };

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

const agotada = (cfg: ConfigNumeracion) =>
  `Se agotó el rango de numeración de la resolución ${cfg.prefijo} (hasta ${cfg.a}).`;

/**
 * Resolución activa para la venta (misma búsqueda que sp_pos_numerar_factura y
 * sus mismos mensajes), más la vigencia y el tope. No toma número: se llama donde
 * el procedimiento numeraba, para fallar en el mismo punto.
 */
export async function configNumeracion(
  s: SesionLegado,
  tipo: unknown,
  facturaTipo: unknown,
  resolucionId: unknown,
): Promise<ResultadoConfig> {
  const [t] = await s.filas(
    'SELECT CAST(? AS SIGNED) AS tipo, IFNULL(CAST(? AS SIGNED), 0) = 2 AS nc, IFNULL(CAST(? AS SIGNED), 0) <= 0 AS cualquiera, CAST(? AS SIGNED) AS id',
    [tipo, facturaTipo, resolucionId, resolucionId],
  );
  const tablas = TABLA_NUMERACION[num(t.tipo)];
  if (!tablas) return { ok: false, mensaje: 'Tipo de numeracion invalido' };
  const tabla = tablas[num(t.nc) ? 1 : 0];
  // Algunas tablas de resolución (p. ej. la de notas crédito borrador) no tienen fecha_hasta.
  const vigencia = (await tieneFechaHasta(s, tabla))
    ? `fecha_hasta IS NOT NULL AND fecha_hasta < CURDATE() AS vencida, DATE_FORMAT(fecha_hasta, '%Y-%m-%d') AS hasta`
    : '0 AS vencida, NULL AS hasta';
  const [c] = await s.filas(
    `SELECT CAST(prefijo AS CHAR(10)) AS prefijo, \`de\`, \`a\`, ${vigencia}
       FROM ${tabla} WHERE estado = 1 AND (? OR rowid = ?) LIMIT 1`,
    [num(t.cualquiera), t.id],
  );
  if (!c || c.prefijo === null) {
    return {
      ok: false,
      mensaje: 'No hay configuracion de numeracion activa (estado=1) para el tipo solicitado',
    };
  }
  const cfg: ConfigNumeracion = { prefijo: txt(c.prefijo), de: num(c.de), a: num(c.a) };
  if (num(c.vencida)) {
    return {
      ok: false,
      mensaje: `La resolución de numeración ${cfg.prefijo} venció el ${txt(c.hasta)}.`,
    };
  }
  // Aviso temprano de rango agotado (sin bloquear); la revisión definitiva es al tomar el número.
  const [u] = await s.filas('SELECT ultimo FROM llx_erp_consecutivos WHERE prefijo = ?', [
    cfg.prefijo,
  ]);
  if (u && cfg.a > 0 && Math.max(num(u.ultimo), cfg.de - 1) + 1 > cfg.a) {
    return { ok: false, mensaje: agotada(cfg) };
  }
  return { ok: true, cfg };
}

/** ¿La tabla de resolución tiene columna fecha_hasta? */
async function tieneFechaHasta(s: SesionLegado, tabla: string): Promise<boolean> {
  const [f] = await s.filas(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'fecha_hasta'`,
    [tabla],
  );
  return num(f?.n) > 0;
}

/** Mayor número emitido con el prefijo (el mismo filtro de sp_pos_numerar_factura). */
async function mayorEmitido(s: SesionLegado, prefijo: string): Promise<number> {
  const [u] = await s.filas(
    `SELECT CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) AS ultimo FROM llx_facture
      WHERE ref LIKE CONCAT(?, '%') AND ref NOT LIKE '%PROV%' AND SUBSTRING(ref, CHAR_LENGTH(?) + 1, 1) REGEXP '^[0-9]$'
      ORDER BY CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) DESC LIMIT 1`,
    [prefijo, prefijo, prefijo, prefijo],
  );
  return num(u?.ultimo);
}

/**
 * Toma el siguiente número del prefijo y se lo pone a la factura. Va al final de
 * la transacción de la venta: la fila del contador queda bloqueada hasta el
 * COMMIT (las ventas del mismo prefijo esperan solo este último tramo).
 */
export async function tomarConsecutivo(
  s: SesionLegado,
  cfg: ConfigNumeracion,
  idFactura: number,
): Promise<ResultadoNumero> {
  let [fila] = await s.filas(
    'SELECT ultimo FROM llx_erp_consecutivos WHERE prefijo = ? FOR UPDATE',
    [cfg.prefijo],
  );
  if (!fila) {
    // Primera venta con este prefijo: el contador arranca en el mayor número emitido.
    await s.ejecutar(
      `INSERT INTO llx_erp_consecutivos (prefijo, ultimo) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE ultimo = GREATEST(ultimo, VALUES(ultimo))`,
      [cfg.prefijo, await mayorEmitido(s, cfg.prefijo)],
    );
    [fila] = await s.filas('SELECT ultimo FROM llx_erp_consecutivos WHERE prefijo = ? FOR UPDATE', [
      cfg.prefijo,
    ]);
  }
  let numero = Math.max(num(fila?.ultimo), cfg.de - 1) + 1;
  let resincronizado = false;
  for (let intento = 0; intento < 20; intento++) {
    if (cfg.a > 0 && numero > cfg.a) return { ok: false, mensaje: agotada(cfg) };
    const ref = `${cfg.prefijo}${numero}`;
    const [existe] = await s.filas('SELECT 1 AS x FROM llx_facture WHERE ref = ? LIMIT 1', [ref]);
    if (existe) {
      // Otro sistema numeró por fuera del contador (apipos, Dolibarr): se alcanza su mayor número.
      numero = resincronizado
        ? numero + 1
        : Math.max(numero, (await mayorEmitido(s, cfg.prefijo)) + 1);
      resincronizado = true;
      continue;
    }
    try {
      await s.ejecutar('UPDATE llx_facture SET ref = ? WHERE rowid = ?', [ref, idFactura]);
    } catch (error) {
      // Lo tomó otro justo ahora (fuera del contador): el siguiente.
      if ((error as { errno?: number }).errno !== 1062) throw error;
      numero++;
      continue;
    }
    await s.ejecutar('UPDATE llx_erp_consecutivos SET ultimo = ? WHERE prefijo = ?', [
      numero,
      cfg.prefijo,
    ]);
    return { ok: true, ref, numero };
  }
  return {
    ok: false,
    mensaje:
      'No se pudo asignar un número de factura tras varios intentos (alta concurrencia) - intente de nuevo',
  };
}

/**
 * Una venta con numeración local (el servidor local del POS ya asignó el número)
 * adelanta el contador de su prefijo si ese número es mayor: el siguiente número
 * del contador nunca queda por debajo de uno ya emitido.
 */
export async function avanzarConNumeroLocal(s: SesionLegado, ref: unknown): Promise<void> {
  if (typeof ref !== 'string' || ref === '') return;
  await s.ejecutar(
    `UPDATE llx_erp_consecutivos
        SET ultimo = GREATEST(ultimo, CAST(SUBSTRING(?, CHAR_LENGTH(prefijo) + 1) AS UNSIGNED))
      WHERE ? LIKE CONCAT(prefijo, '%') AND SUBSTRING(?, CHAR_LENGTH(prefijo) + 1) REGEXP '^[0-9]+$'`,
    [ref, ref, ref],
  );
}
