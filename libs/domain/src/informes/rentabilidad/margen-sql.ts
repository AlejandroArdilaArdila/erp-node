import {
  type ColumnasCosto,
  conParticipacionAlmacen,
  type CostoSql,
  type FuenteCosto,
  joinsCostoSql,
  margenPctSql,
  type TipoMargen,
} from '../costos/costos-sql.js';

/**
 * Piezas de SQL de los informes de rentabilidad que no están en costos-sql.ts (que se reutiliza
 * sin cambios). Como allí, solo arman expresiones con nombres de columnas fijos e ids enteros.
 */

/** Cómo se muestra el margen: en pesos ('valor') o en % con la fórmula de la empresa ('pct'). */
export type FormaMargen = 'valor' | 'pct';

/** informesTipoMargenNormalizado: 'valor' queda; cualquier otro valor (viejo o vacío) es 'pct'. */
export const formaMargen = (valor: string | undefined, porDefecto: FormaMargen): FormaMargen =>
  (valor ?? porDefecto) === 'valor' ? 'valor' : 'pct';

/** informesMargenSql: venta − costo, o el % de la fórmula de la empresa (NULL si no aplica). */
export function margenSql(
  venta: string,
  costo: string,
  forma: FormaMargen,
  tipo: TipoMargen,
): string {
  return forma === 'valor' ? `((${venta}) - (${costo}))` : margenPctSql(venta, costo, tipo);
}

/** `IN (…)` con ids enteros positivos (o `IN (0)` si no hay ninguno: no calcula nada). */
export function listaIds(ids: readonly number[]): string {
  const validos = [...new Set(ids)].filter((i) => Number.isSafeInteger(i) && i > 0);
  return `IN (${validos.length ? validos.join(',') : '0'})`;
}

/**
 * Costo unitario de la fuente elegida, calculado solo para los productos de `productos` (una
 * lista de listaIds): informesCostoUnitarioSql($fuente, $p, 0, 'IN (…)'). Mismo resultado que
 * costoUnitarioSql para esos productos; el costo de uno no depende de los demás.
 */
export function costoRestringidoSql(
  fuente: FuenteCosto,
  cols: ColumnasCosto,
  p: string,
  productos: string,
): CostoSql {
  const expr =
    fuente === 'venta'
      ? 'COALESCE(NULLIF(fd.buy_price_ht, 0), cprod.costo, 0)'
      : 'COALESCE(cprod.costo, 0)';
  return conParticipacionAlmacen(
    { expr, join: joinsCostoSql(p, fuente, cols, productos) },
    cols,
    p,
  );
}

/** Opciones del costo y el margen de un informe de rentabilidad (constantes de Dolibarr). */
export interface OpcionesMargen {
  fuente: FuenteCosto;
  forma: FormaMargen;
  /** Fórmula del % (PRECIOS_TIPO_MARGEN). */
  tipoMargen: TipoMargen;
  columnas: ColumnasCosto;
}
