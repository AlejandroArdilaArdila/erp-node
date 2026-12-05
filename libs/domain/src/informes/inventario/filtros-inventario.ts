import { literalLike, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

/** Constantes de Dolibarr que usan los informes de inventario. */
export const CONSTANTES_INVENTARIO = ['STOCK_SUPPORTS_SERVICES', 'INFORMES_OCULTAR_DESCODIFICADOS'];

export interface OpcionesInventario {
  /** STOCK_SUPPORTS_SERVICES: Dolibarr también lleva stock de servicios. */
  stockDeServicios: boolean;
  /** INFORMES_OCULTAR_DESCODIFICADOS: ocultar productos que no son de venta ni de compra. */
  ocultarDescodificados: boolean;
}

/** Valor activo de una constante como lo lee getDolGlobalInt/String (vacío o 0 = apagada). */
export const constanteActiva = (v: string | undefined) => !!v && v !== '0';

/** 'Sí' / 'No' de un indicador 0/1 del producto (informesSiNoSql). */
export const siNo = (columna: string) => `(CASE WHEN ${columna} = 1 THEN 'Sí' ELSE 'No' END)`;

/**
 * Productos que cuentan en los informes de inventario (alias `p`): solo productos (los servicios
 * si Dolibarr lleva su stock), sin los excluidos de los informes (Informes › Configuración) y, si
 * así está configurado, sin los descodificados (ni venta ni compra).
 */
export function condicionProductosInventario(o: OpcionesInventario, p = 'p'): SQL {
  const a = sql.raw(p);
  return sql`${o.stockDeServicios ? sql`` : sql`AND ${a}.fk_product_type = 0`}
    AND NOT EXISTS (SELECT 1 FROM ${sql.raw(`${PREFIJO_LEGADO}informes_productos_servicios_excluidos`)} pex
                    WHERE pex.fk_product = ${a}.rowid)
    ${o.ocultarDescodificados ? sql`AND NOT (${a}.tosell = 0 AND ${a}.tobuy = 0)` : sql``}`;
}

/** Separadores de búsqueda configurados (Integros › Configuración); '' = apagado. */
export interface SeparadoresBusqueda {
  /** SEPARADOR_BUSQUEDA, por defecto "/": deben estar todas las partes. */
  y: string;
  /** SEPARADOR_BUSQUEDA_O, por defecto ";": cualquiera de las opciones. */
  o: string;
}

/** Valor de los separadores como los lee Dolibarr (`$conf->global->X ?? defecto`). */
export const separadoresBusqueda = (v: Map<string, string>): SeparadoresBusqueda => ({
  y: v.get('SEPARADOR_BUSQUEDA') ?? '/',
  o: v.get('SEPARADOR_BUSQUEDA_O') ?? ';',
});

/** Parte el texto por el separador (sin vacías); sin separador o sin partes, el texto entero. */
function partir(valor: string, sep: string): string[] {
  if (sep === '' || !valor.includes(sep)) return [valor];
  const partes = valor
    .split(sep)
    .map((x) => x.trim())
    .filter((x) => x !== '');
  return partes.length ? partes : [valor];
}

/**
 * "Contiene" con los separadores O e Y (syncfusionCondicionContiene): primero se parte por O y
 * cada opción por Y. "arroz ; pasta/500" → (col LIKE %arroz% OR (col LIKE %pasta% AND col LIKE %500%)).
 * `%`, `_` y `\` del usuario son literales (el original los dejaba como comodines).
 */
export function condicionContiene(columna: string, valor: string, s: SeparadoresBusqueda): SQL {
  const col = sql.raw(columna);
  const like = (x: string) => sql`${col} LIKE ${`%${literalLike(x)}%`}`;
  const opciones = partir(valor, s.o).map(
    (opcion) => sql`(${sql.join(partir(opcion, s.y).map(like), sql` AND `)})`,
  );
  return sql`(${sql.join(opciones, sql` OR `)})`;
}
