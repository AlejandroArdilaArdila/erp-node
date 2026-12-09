/**
 * Cola de la tienda en línea (integrosecommerce) para el stock: lo que hace el trigger
 * STOCK_MOVEMENT del módulo en Dolibarr (integrosecommerce_mark_product(..., 'stock')), que no se
 * ejecuta cuando el movimiento lo registra erp-node (ni lo hacía apipos con las ventas POS). La
 * tarea programada del módulo envía después el stock de los productos marcados.
 *
 * Solo aplica si el módulo está activo (MAIN_MODULE_INTEGROSECOMMERCE) y el stock está entre los
 * campos que se envían (INTEGROSECOMMERCE_CAMPOS); sin eso la tabla puede no existir y no se toca.
 * A diferencia del trigger, solo marca los productos que van a la tienda (extrafield ecommerce = 1)
 * o que ya se enviaron (external_id): no llena la cola con todo lo que se vende.
 *
 * Sin dependencias de otros dominios: lo usan inventario, facturación (ventas POS y notas crédito)
 * y compras con su propio ejecutor SQL. Los ids van en el texto (enteros validados).
 */

/** Constantes que deciden si se marca (nombres para la consulta de llx_const). */
export const CONSTANTES_STOCK_TIENDA = [
  'MAIN_MODULE_INTEGROSECOMMERCE',
  'INTEGROSECOMMERCE_CAMPOS',
] as const;

/** Consulta de las constantes (name, value) para `marcaStockTienda`. */
export function sqlConstantesStockTienda(prefijo: string): string {
  return `SELECT name, value FROM ${prefijo}const
           WHERE name IN ('MAIN_MODULE_INTEGROSECOMMERCE', 'INTEGROSECOMMERCE_CAMPOS')
             AND entity IN (0, 1)`;
}

/** ¿Hay que marcar el stock? Módulo activo y "stock" entre los campos que se envían. */
export function marcaStockTienda(constantes: Array<{ name: unknown; value: unknown }>): boolean {
  const valor = (n: string) => {
    const v = constantes.find((c) => c.name === n)?.value;
    return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  };
  if (!['1', 'true'].includes(valor('MAIN_MODULE_INTEGROSECOMMERCE'))) return false;
  return valor('INTEGROSECOMMERCE_CAMPOS')
    .split(',')
    .map((c) => c.trim())
    .includes('stock');
}

/**
 * INSERT … ON DUPLICATE KEY que deja el stock pendiente de los productos: una lista de ids o una
 * subconsulta que los devuelve (p. ej. la tabla temporal de una venta POS). null si no hay ids.
 */
export function sqlStockPendienteTienda(
  prefijo: string,
  productos: number[] | { subconsulta: string },
): string | null {
  let filtro: string;
  if (Array.isArray(productos)) {
    const ids = [...new Set(productos)].filter((x) => Number.isInteger(x) && x > 0);
    if (ids.length === 0) return null;
    filtro = ids.sort((a, b) => a - b).join(', ');
  } else {
    filtro = productos.subconsulta;
  }
  // Filas en orden de id (ADR 0004): las bloquean igual todas las transacciones.
  return `INSERT INTO ${prefijo}integrosecommerce_product
            (fk_product, ref, stock_pending, date_stock, data_pending, price_pending, image_pending,
             attempts, no_sync)
          SELECT p.rowid, p.ref, 1, UTC_TIMESTAMP(), 0, 0, 0, 0, 0
            FROM ${prefijo}product p
            LEFT JOIN ${prefijo}product_extrafields pe ON pe.fk_object = p.rowid
           WHERE p.rowid IN (${filtro})
             AND (pe.ecommerce = 1 OR EXISTS (
                   SELECT 1 FROM ${prefijo}integrosecommerce_product ip
                    WHERE ip.fk_product = p.rowid AND ip.external_id IS NOT NULL
                      AND ip.external_id <> ''))
           ORDER BY p.rowid
          ON DUPLICATE KEY UPDATE stock_pending = 1, date_stock = UTC_TIMESTAMP(),
            error_type = NULL, attempts = 0`;
}

/**
 * Marca el stock con un ejecutor de texto SQL cualquiera (sesión PDO del POS o una transacción):
 * lee las constantes y, si corresponde, encola los productos.
 */
export async function marcarStockTienda(
  ejecutor: {
    filas: (texto: string) => Promise<Array<Record<string, unknown>>>;
    ejecutar: (texto: string) => Promise<unknown>;
  },
  prefijo: string,
  productos: number[] | { subconsulta: string },
): Promise<void> {
  const texto = sqlStockPendienteTienda(prefijo, productos);
  if (!texto) return;
  const constantes = await ejecutor.filas(sqlConstantesStockTienda(prefijo));
  if (!marcaStockTienda(constantes as Array<{ name: unknown; value: unknown }>)) return;
  await ejecutor.ejecutar(texto);
}
