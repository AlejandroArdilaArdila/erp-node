import { PREFIJO_LEGADO } from './schema/tabla-legado.js';

/**
 * Subconsulta SQL con los códigos de barras de un producto
 * (llx_product_barcode admite varios), separados por ", " y en orden de alta.
 * Devuelve NULL si el producto no tiene ninguno.
 * `alias` es el alias de llx_product en la consulta que la usa.
 */
export function sqlCodigosBarras(alias = 'p'): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`Alias de producto inválido: ${alias}`);
  return `(SELECT GROUP_CONCAT(cb.barcode ORDER BY cb.rowid SEPARATOR ', ')
  FROM ${PREFIJO_LEGADO}product_barcode cb WHERE cb.fk_product = ${alias}.rowid)`;
}
