import type { SesionLegado } from '@erp/database';

/*
 * Rama de "líneas estáticas" de sp_pos_crear_lineas_factura_bulk (la única que
 * usa la venta: el POS manda cada línea ya calculada). Las tres sentencias son las
 * del procedimiento, copiadas tal cual (JSON_TABLE con sus DEFAULT … ON ERROR),
 * para que cada campo del JSON se convierta igual. La otra rama del procedimiento
 * (recalcular precios desde el producto, ~600 líneas) no la usa la venta.
 */

/** Inserta las líneas en llx_facturedet, en el orden del JSON. */
const INSERTAR_LINEAS = `
  INSERT INTO llx_facturedet
  (
  fk_facture, fk_product, label, description, qty,
  tva_tx, localtax1_tx, localtax1_type, localtax2_tx, localtax2_type,
  remise_percent, subprice, subprice_ttc, price,
  total_ht, total_tva, total_ttc, total_localtax1, total_localtax2,
  product_type, batch, rang, fk_code_ventilation, buy_price_ht,
  multicurrency_subprice, multicurrency_subprice_ttc,
  multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc
  )
  SELECT
  ?, jt.idProduct, p.label,
  CONCAT(IFNULL(p.description, ''), ' ', IFNULL(jt.note, '')),
  jt.cant,
  jt.tva_tx, jt.localtax1_tx, jt.localtax1_type, jt.localtax2_tx, jt.localtax2_type,
  jt.descuentoPorcentaje, jt.precioUnitario, jt.precioUnitarioConIva, jt.precioUnitario,
  jt.totalSinIva, jt.totalIva, jt.totalConIva, jt.totalImpuestoLocal1, jt.totalImpuestoLocal2,
  IFNULL(p.fk_product_type, 0), jt.lote, ? + jt.idx, 0,
  IFNULL(jt.costoUnitario, IF(IFNULL(p.cost_price, 0) > 0, p.cost_price, IFNULL(p.pmp, 0))),
  jt.precioUnitario, jt.precioUnitarioConIva,
  jt.totalSinIva, jt.totalIva, jt.totalConIva
  FROM JSON_TABLE(
  ?, '$[*]'
  COLUMNS (
  idx FOR ORDINALITY,
  idProduct INT PATH '$.idProduct',
  cant DECIMAL(24,8) PATH '$.cant',
  note VARCHAR(255) PATH '$.note',
  tva_tx DECIMAL(7,4) PATH '$.tva_tx' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  localtax1_tx DECIMAL(7,4) PATH '$.localtax1_tx' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  localtax1_type VARCHAR(10) PATH '$.localtax1_type' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  localtax2_tx DECIMAL(7,4) PATH '$.localtax2_tx' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  localtax2_type VARCHAR(10) PATH '$.localtax2_type' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  descuentoPorcentaje DOUBLE PATH '$.descuentoPorcentaje' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  precioUnitario DECIMAL(24,8) PATH '$.precioUnitario' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  precioUnitarioConIva DECIMAL(24,8) PATH '$.precioUnitarioConIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  totalSinIva DECIMAL(24,8) PATH '$.totalSinIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  totalIva DECIMAL(24,8) PATH '$.totalIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  totalConIva DECIMAL(24,8) PATH '$.totalConIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  totalImpuestoLocal1 DECIMAL(24,8) PATH '$.totalImpuestoLocal1' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  totalImpuestoLocal2 DECIMAL(24,8) PATH '$.totalImpuestoLocal2' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  costoUnitario DECIMAL(24,8) PATH '$.costoUnitario' NULL ON EMPTY NULL ON ERROR,
  lote VARCHAR(128) PATH '$.lote',
  fk_plantilla INT PATH '$.fk_plantilla',
  observaciones VARCHAR(255) PATH '$.observaciones'
  )
  ) jt
  JOIN llx_product p ON p.rowid = jt.idProduct
  ORDER BY jt.idx`;

/** Impuestos extra, retenciones, plantilla y observaciones de cada línea. */
const INSERTAR_EXTRAFIELDS = `
  INSERT INTO llx_facturedet_extrafields
  (
  fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos,
  retefuente, ica, reteiva,
  ventilation_retefuente, ventilation_reteica, ventilation_reteiva,
  tarifa_retencion_aplicada, base_retencion_aplicada,
  fk_plantilla_contable, observaciones
  )
  SELECT
  fd.rowid,
  IFNULL(jt.ibua, 0), IFNULL(jt.icl, 0), IFNULL(jt.adv, 0), IFNULL(jt.icui, 0),
  IFNULL(jt.impuestoConsumo, 0), IFNULL(jt.otrosImpuestos, 0),
  IFNULL(jt.retefuente, 0), IFNULL(jt.reteica, 0), IFNULL(jt.reteiva, 0),
  NULLIF(jt.ventilation_retefuente, 0), NULLIF(jt.ventilation_reteica, 0), NULLIF(jt.ventilation_reteiva, 0),
  jt.tarifa_retencion_aplicada, jt.base_retencion_aplicada,
  NULLIF(jt.fk_plantilla, 0), NULLIF(jt.observaciones, '')
  FROM JSON_TABLE(
  ?, '$[*]'
  COLUMNS (
  idx FOR ORDINALITY,
  ibua DECIMAL(24,8) PATH '$.ibua' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  icl DECIMAL(24,8) PATH '$.icl' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  adv DECIMAL(24,8) PATH '$.adv' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  icui DECIMAL(24,8) PATH '$.icui' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  impuestoConsumo DECIMAL(24,8) PATH '$.impuestoConsumo' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  otrosImpuestos DECIMAL(24,8) PATH '$.otrosImpuestos' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  retefuente DECIMAL(24,8) PATH '$.retefuente' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  reteica DECIMAL(24,8) PATH '$.reteica' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  reteiva DECIMAL(24,8) PATH '$.reteiva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  ventilation_retefuente INT PATH '$.ventilation_retefuente' NULL ON EMPTY NULL ON ERROR,
  ventilation_reteica INT PATH '$.ventilation_reteica' NULL ON EMPTY NULL ON ERROR,
  ventilation_reteiva INT PATH '$.ventilation_reteiva' NULL ON EMPTY NULL ON ERROR,
  tarifa_retencion_aplicada DECIMAL(24,8) PATH '$.tarifa_retencion_aplicada' NULL ON EMPTY NULL ON ERROR,
  base_retencion_aplicada DECIMAL(24,8) PATH '$.base_retencion_aplicada' NULL ON EMPTY NULL ON ERROR,
  fk_plantilla INT PATH '$.fk_plantilla',
  observaciones VARCHAR(255) PATH '$.observaciones'
  )
  ) jt
  JOIN llx_facturedet fd ON fd.fk_facture = ? AND fd.rang = ? + jt.idx
  WHERE jt.ibua <> 0 OR jt.icl <> 0 OR jt.adv <> 0 OR jt.icui <> 0
  OR jt.impuestoConsumo <> 0 OR jt.otrosImpuestos <> 0
  OR jt.retefuente <> 0 OR jt.reteica <> 0 OR jt.reteiva <> 0
  OR jt.tarifa_retencion_aplicada IS NOT NULL
  OR IFNULL(jt.fk_plantilla, 0) > 0
  OR (jt.observaciones IS NOT NULL AND jt.observaciones <> '')`;

/** Líneas con un IVA no válido para la DIAN: se usa el del producto y se recalculan. */
const CORREGIR_IVA = `
  UPDATE llx_facturedet fd
  SET fd.tva_tx = (SELECT p.tva_tx FROM llx_product p WHERE p.rowid = fd.fk_product),
  fd.total_ht = ROUND(fd.total_ttc / (1 + fd.tva_tx / 100), 2),
  fd.total_tva = fd.total_ttc - fd.total_ht,
  fd.subprice = IF(fd.qty <> 0 AND IFNULL(fd.remise_percent, 0) < 100,
  ROUND(fd.total_ht / (fd.qty * (1 - IFNULL(fd.remise_percent, 0) / 100)), 8),
  fd.subprice),
  fd.price = fd.subprice,
  fd.subprice_ttc = ROUND(fd.subprice * (1 + fd.tva_tx / 100), 8),
  fd.multicurrency_subprice = fd.subprice,
  fd.multicurrency_subprice_ttc = fd.subprice_ttc,
  fd.multicurrency_total_ht = fd.total_ht,
  fd.multicurrency_total_tva = fd.total_tva,
  fd.multicurrency_total_ttc = fd.total_ttc
  WHERE fd.fk_facture = ?
  AND fd.rang > ?
  AND fn_pos_tva_valida(fd.tva_tx) = 0
  AND fn_pos_tva_valida((SELECT p2.tva_tx FROM llx_product p2 WHERE p2.rowid = fd.fk_product)) = 1`;

/**
 * sp_pos_crear_lineas_factura_bulk con p_lineas_estaticas = 1 → [status, message].
 * Un producto inexistente detiene todo antes de insertar.
 */
export async function crearLineasFactura(
  s: SesionLegado,
  idFactura: number,
  lineas: unknown,
): Promise<[number, string]> {
  // Un idProduct NULL no cuenta como faltante (la línea se omite al insertar), igual que el procedimiento.
  const [faltante] = await s.filas(
    `SELECT jt.idProduct FROM JSON_TABLE(?, '$[*]' COLUMNS (idx FOR ORDINALITY, idProduct INT PATH '$.idProduct')) jt
       LEFT JOIN llx_product p ON p.rowid = jt.idProduct
      WHERE p.rowid IS NULL ORDER BY jt.idx LIMIT 1`,
    [lineas],
  );
  if (faltante && faltante.idProduct !== null && faltante.idProduct !== undefined) {
    return [2, `El producto con id [${Number(faltante.idProduct)}] no existe.`];
  }
  const [r] = await s.filas(
    'SELECT CAST(IFNULL(MAX(rang), 0) AS SIGNED) AS rang FROM llx_facturedet WHERE fk_facture = ?',
    [idFactura],
  );
  const rangInicial = Number(r?.rang ?? 0);
  await s.ejecutar(INSERTAR_LINEAS, [idFactura, rangInicial, lineas]);
  await s.ejecutar(INSERTAR_EXTRAFIELDS, [lineas, idFactura, rangInicial]);
  await s.ejecutar(CORREGIR_IVA, [idFactura, rangInicial]);
  return [1, 'OK'];
}
