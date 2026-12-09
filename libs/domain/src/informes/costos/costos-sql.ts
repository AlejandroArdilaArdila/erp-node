import { PREFIJO_LEGADO } from '@erp/database';

/**
 * Costo unitario y margen de los informes (ventas de productos, por mes, por cliente, margen por
 * producto). Traducción de custom/informes/lib/costo_fuentes.lib.php y
 * libsIntegros/php/margen.lib.php: una sola copia del SQL para todos los informes.
 *
 * Todo lo que se arma aquí son expresiones con nombres de columnas FIJOS (los que existan en la
 * base, ver ColumnasCosto); nunca llevan datos del usuario, que van como parámetros en cada
 * repositorio.
 *
 * Todos los costos son unitarios, SIN IVA y netos (con descuento), e incluyen los impuestos
 * especiales (ICUI, IBUA, ICL, ADV, consumo, otros) y el flete, que son costo del inventario.
 */

const P = PREFIJO_LEGADO;

/** Fuentes comunes del costo, en el orden de la cadena de respaldo (informesFuentesCosto). */
export const FUENTES_COSTO = [
  'pmp',
  'ultima_factura',
  'ultimo_proveedor',
  'mejor_proveedor',
  'costo',
  'venta',
] as const;
export type FuenteCosto = (typeof FUENTES_COSTO)[number];

export const ETIQUETAS_FUENTE_COSTO: Record<FuenteCosto, string> = {
  pmp: 'Costo promedio (PMP)',
  ultima_factura: 'Última factura de compra',
  ultimo_proveedor: 'Último precio de proveedor',
  mejor_proveedor: 'Mejor precio de proveedor',
  costo: 'Precio de costo de la ficha',
  venta: 'Costo registrado en la venta',
};

/**
 * Columnas de extrafields que existen en esta base: los campos de impuestos y la participación
 * los crean módulos (precios, integros) que pueden no estar instalados o actualizados, y el SQL
 * debe seguir funcionando sin ellos (informesColumnasTabla).
 */
export interface ColumnasCosto {
  /** llx_product_extrafields */
  producto: ReadonlySet<string>;
  /** llx_facture_fourn_det_extrafields */
  lineaCompra: ReadonlySet<string>;
  /** llx_product_fournisseur_price_extrafields */
  precioProveedor: ReadonlySet<string>;
}

export interface CostoSql {
  /** Expresión del costo unitario sin IVA (alias del producto y `fd` de la línea de venta). */
  expr: string;
  /** JOINs que necesita la expresión. */
  join: string;
}

const especiales = (campoConsumo: string) => [
  'icui',
  'ibua',
  'icl',
  'adv',
  campoConsumo,
  'otros_impuestos',
];

/**
 * Suma de los impuestos especiales de una fila de extrafields (alias `e`), solo con las columnas
 * que existan (sin ninguna: 0). En las líneas de factura el consumo se llama impuesto_consumo; en
 * precio de proveedor y ficha, al_consumo (informesImpuestosEspecialesSql).
 */
export function impuestosEspecialesSql(
  e: string,
  existentes: ReadonlySet<string>,
  campoConsumo = 'al_consumo',
): string {
  const campos = especiales(campoConsumo).filter((c) => existentes.has(c));
  return campos.length ? `(${campos.map((c) => `COALESCE(ABS(${e}.${c}), 0)`).join(' + ')})` : '0';
}

/** Impuestos especiales activos de la ficha: cada uno solo si su `_estado` es 1 (informesImpuestosFichaSql). */
export function impuestosFichaSql(pe: string, existentes: ReadonlySet<string>): string {
  const campos = especiales('al_consumo').filter(
    (c) => existentes.has(c) && existentes.has(`${c}_estado`),
  );
  return campos.length
    ? `(${campos.map((c) => `IF(COALESCE(${pe}.${c}_estado, 0) = 1, COALESCE(ABS(${pe}.${c}), 0), 0)`).join(' + ')})`
    : '0';
}

/** Flete de la línea de compra (alias `e`), si existe la columna. */
export function fleteLineaSql(e: string, cols: ColumnasCosto): string {
  return cols.lineaCompra.has('flete_linea') ? `COALESCE(ABS(${e}.flete_linea), 0)` : '0';
}

/**
 * Tabla derivada `cprod` (fk_product, costo) con la cadena de respaldo: la fuente elegida primero
 * y luego las demás en orden, sin 'venta'; NULL si ninguna tiene valor (informesJoinsCostoSql).
 * Cada subconsulta va agrupada por producto para que MySQL la materialice una sola vez.
 *
 * `productos` (opcional) limita el cálculo a esos productos: una condición `IN (...)` armada solo
 * con ids enteros ya validados (o una subconsulta fija sobre ellos), nunca con texto del usuario.
 * Evita calcular el costo de todo el catálogo cuando el informe está filtrado.
 */
export function joinsCostoSql(
  p: string,
  fuente: FuenteCosto,
  cols: ColumnasCosto,
  productos = '',
): string {
  const solo = (col: string) => (productos ? ` AND ${col} ${productos}` : '');
  const impLinea = impuestosEspecialesSql('fde', cols.lineaCompra, 'impuesto_consumo');
  const impPfp = impuestosEspecialesSql('pfe', cols.precioProveedor);
  const flete = fleteLineaSql('fde', cols);
  const columnas: Record<Exclude<FuenteCosto, 'venta'>, string> = {
    pmp: 'pc.pmp',
    ultima_factura: 'cuf.precio',
    ultimo_proveedor: 'cpl.precio',
    mejor_proveedor: 'cpm.precio',
    costo: `(NULLIF(pc.cost_price, 0) + ${impuestosFichaSql('cfe', cols.producto)})`,
  };
  const claves = Object.keys(columnas) as Array<keyof typeof columnas>;
  const orden = fuente !== 'venta' ? [fuente, ...claves.filter((k) => k !== fuente)] : claves;
  const cadena = `COALESCE(${orden.map((k) => `NULLIF(${columnas[k]}, 0)`).join(', ')})`;

  return `
    LEFT JOIN (
      SELECT pc.rowid AS fk_product, MAX(${cadena}) AS costo
      FROM ${P}product pc
      LEFT JOIN (
        SELECT fd.fk_product, MAX((fd.total_ht + ${impLinea} + ${flete}) / fd.qty) AS precio
        FROM (
          SELECT fd2.fk_product, MAX(fd2.rowid) AS ultimo
          FROM ${P}facture_fourn_det fd2
          INNER JOIN ${P}facture_fourn f2 ON f2.rowid = fd2.fk_facture_fourn
          WHERE f2.fk_statut > 0 AND f2.type = 0 AND fd2.qty > 0 AND fd2.total_ht > 0 AND fd2.fk_product > 0${solo('fd2.fk_product')}
          GROUP BY fd2.fk_product
        ) ufu
        INNER JOIN ${P}facture_fourn_det fd ON fd.rowid = ufu.ultimo
        LEFT JOIN ${P}facture_fourn_det_extrafields fde ON fde.fk_object = fd.rowid
        GROUP BY fd.fk_product
      ) AS cuf ON cuf.fk_product = pc.rowid
      LEFT JOIN (
        SELECT pfp_r.fk_product, MAX(pfp_r.unitprice * (1 - COALESCE(pfp_r.remise_percent, 0) / 100) + ${impPfp}) AS precio
        FROM ${P}product_fournisseur_price pfp_r
        LEFT JOIN ${P}product_fournisseur_price_extrafields pfe ON pfe.fk_object = pfp_r.rowid
        INNER JOIN (
          SELECT fk_product, MAX(datec) AS last_datec
          FROM ${P}product_fournisseur_price
          WHERE unitprice > 0${solo('fk_product')}
          GROUP BY fk_product
        ) lts ON pfp_r.fk_product = lts.fk_product AND pfp_r.datec = lts.last_datec
        WHERE pfp_r.unitprice > 0
        GROUP BY pfp_r.fk_product
      ) AS cpl ON cpl.fk_product = pc.rowid
      LEFT JOIN (
        SELECT pfp_m.fk_product, MIN(pfp_m.unitprice * (1 - COALESCE(pfp_m.remise_percent, 0) / 100) + ${impPfp}) AS precio
        FROM ${P}product_fournisseur_price pfp_m
        LEFT JOIN ${P}product_fournisseur_price_extrafields pfe ON pfe.fk_object = pfp_m.rowid
        WHERE pfp_m.unitprice > 0${solo('pfp_m.fk_product')}
        GROUP BY pfp_m.fk_product
      ) AS cpm ON cpm.fk_product = pc.rowid
      LEFT JOIN ${P}product_extrafields cfe ON cfe.fk_object = pc.rowid
      ${productos ? `WHERE pc.rowid ${productos}` : ''}
      GROUP BY pc.rowid
    ) AS cprod ON cprod.fk_product = ${p}.rowid`;
}

/**
 * Descripción de cada fuente del costo, como la de informesFuentesCosto: dice que incluye los
 * impuestos especiales (y el flete) solo si esta base tiene esas columnas. El PMP no lo dice: en
 * Dolibarr depende de la versión instalada de Integros, que erp-node no lee.
 */
export function descripcionesFuenteCosto(cols: ColumnasCosto): Record<FuenteCosto, string> {
  const linea = impuestosEspecialesSql('x', cols.lineaCompra, 'impuesto_consumo') !== '0';
  const pfp = impuestosEspecialesSql('x', cols.precioProveedor) !== '0';
  const ficha = impuestosFichaSql('x', cols.producto) !== '0';
  const sinPfp =
    ' Esta instalación no guarda impuestos especiales en los precios de proveedor, así que no los incluye.';
  return {
    pmp: 'Costo promedio ponderado del producto (campo PMP de la ficha). El sistema lo recalcula con cada entrada de inventario por compra. Es el costo actual: el mismo para todas las fechas del informe.',
    ultima_factura: `Precio unitario de la línea más reciente del producto en una factura de compra validada (total de la línea, ya con descuento, ${linea ? 'más sus impuestos especiales y flete, ' : ''}dividido por la cantidad). Es lo último que realmente se pagó.`,
    ultimo_proveedor: `El precio de compra registrado más recientemente en la pestaña "Precios de proveedor" del producto, de cualquier proveedor, con su descuento aplicado${pfp ? ', más el flete y los impuestos especiales por unidad guardados en ese precio.' : `.${sinPfp}`}`,
    mejor_proveedor: `El precio unitario más bajo (con su descuento aplicado) entre todos los proveedores registrados en "Precios de proveedor" del producto${pfp ? ', más el flete y los impuestos especiales por unidad de ese precio.' : `.${sinPfp}`}`,
    costo: `El campo "Precio de costo" de la ficha del producto${ficha ? ', más los impuestos especiales activos de la ficha.' : '.'}`,
    venta:
      'El costo que quedó guardado en cada línea de la factura al momento de vender (el campo "Costo" de la línea: PMP, precio de costo o el que se escribió). Es el costo de ese día, así que cambia mes a mes.',
  };
}

/**
 * Productos vendidos por cuenta de terceros (pct_participacion > 0 en la ficha): su costo es la
 * venta neta de la línea menos ese %, sin importar la fuente (informesConParticipacionAlmacen).
 */
export function conParticipacionAlmacen(costo: CostoSql, cols: ColumnasCosto, p = 'p'): CostoSql {
  if (!cols.producto.has('pct_participacion')) return costo;
  return {
    expr: `(CASE WHEN ppart.pct_participacion > 0
        THEN COALESCE(ABS(fd.total_ht / NULLIF(fd.qty, 0)), 0) * (1 - LEAST(ppart.pct_participacion, 100) / 100)
        ELSE ${costo.expr} END)`,
    join: `${costo.join}
    LEFT JOIN ${P}product_extrafields ppart ON ppart.fk_object = ${p}.rowid`,
  };
}

/**
 * Costo unitario según una fuente común, con la cadena de respaldo (informesCostoUnitarioSql).
 * 'venta' (el costo guardado en la línea al vender) va primero si es la elegida, pero nunca es
 * respaldo de otra: el POS guarda ahí el precio de venta sin IVA.
 */
export function costoUnitarioSql(
  fuente: FuenteCosto,
  cols: ColumnasCosto,
  p = 'p',
  productos = '',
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

/** Costo para mostrar: con IVA multiplica por (1 + tasa/100); sin IVA queda igual (informesCostoVistaSql). */
export function costoVistaSql(costo: string, conIva: boolean, tasaSql: string): string {
  return conIva ? `((${costo}) * (1 + COALESCE(${tasaSql}, 0) / 100))` : costo;
}

/**
 * Fórmula del margen % de la empresa (PRECIOS_TIPO_MARGEN):
 *  - rentabilidad: (Venta − Costo) ÷ Venta × 100
 *  - utilidad (por defecto): (Venta − Costo) ÷ Costo × 100
 */
export type TipoMargen = 'rentabilidad' | 'utilidad';
export const tipoMargen = (valor: string | undefined): TipoMargen =>
  valor === 'rentabilidad' ? 'rentabilidad' : 'utilidad';

/** Margen % redondeado a 2 decimales; divisor 0 o NULL → NULL ("no aplica") (margenPctSql). */
export function margenPctSql(venta: string, costo: string, tipo: TipoMargen): string {
  const divisor = tipo === 'rentabilidad' ? venta : costo;
  return `ROUND(((${venta}) - (${costo})) / NULLIF(${divisor}, 0) * 100, 2)`;
}

/** Condición (sin AND) que excluye las notas crédito de facturas abandonadas (informesNoNCAbandonadas). */
export const NO_NC_ABANDONADAS = (alias = 'f') =>
  `NOT (${alias}.type = 2 AND COALESCE(${alias}.fk_facture_source, 0) IN (SELECT nc_ab.rowid FROM ${P}facture nc_ab WHERE nc_ab.fk_statut = 3))`;
