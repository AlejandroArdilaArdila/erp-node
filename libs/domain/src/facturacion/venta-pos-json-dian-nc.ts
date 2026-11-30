import type { SesionLegado } from '@erp/database';
import {
  calcDocTaxTotals,
  conIntercalacionDeLaBase,
  constante,
  DEC,
  dec,
  ent,
  errorSql,
  txt,
  uno,
  validarDocumento,
} from './venta-pos-json-dian.js';
import { asignarResolucionFactura } from './venta-pos-pasos.js';

/**
 * JSON DIAN de una nota crédito en TypeScript: port de sp_pos_dian_armar_json_nc_interna (con
 * sp_pos_dian_validar_documento y sp_pos_dian_calc_doc_tax_totals, ya portados para la factura).
 * Mismo método que la factura (etapa 9): cada cálculo con la misma expresión SQL y los mismos
 * tipos, en la intercalación de la base.
 *
 * Diferencias del procedimiento con el de la factura, conservadas tal cual:
 *  - no impide regenerar una nota que la DIAN ya validó;
 *  - referencia de la factura origen (CUFE, número DIAN, fecha, "nota total" o parcial);
 *  - el CUDE sembrado por la numeración local (json_dian = '{}') se regenera;
 *  - sin origen, el periodo es el mes actual (customizacion_id 22);
 *  - el medio de pago sale solo de la cuenta bancaria del documento;
 *  - varios textos del JSON van sin COALESCE: un NULL (p. ej. sin NIT de la empresa) deja todo el
 *    JSON en NULL, como en el procedimiento.
 *
 * Devuelve [status, message, cude, qr] como los OUT del procedimiento.
 */

type Resultado = [number, string, string | null, string | null];

/** sp_pos_dian_armar_json_nc_interna(p_id_factura, p_regenerar_cufe). */
export async function armarJsonNotaCreditoDian(
  s: SesionLegado,
  idNota: number,
  regenerarCufe: number,
): Promise<Resultado> {
  return conIntercalacionDeLaBase(s, async () => {
    try {
      return await armar(s, idNota, regenerarCufe);
    } catch (error) {
      const m = errorSql(error);
      if (m === null) throw error;
      return [2, m, null, null];
    }
  });
}

async function armar(s: SesionLegado, id: number, regenerar: number): Promise<Resultado> {
  const f = await uno(
    s,
    `SELECT ref, fk_soc, fk_account, fk_cond_reglement, CAST(CAST(date_lim_reglement AS DATE) AS CHAR) AS dlr,
            type, fk_facture_source FROM llx_facture WHERE rowid = ?`,
    [id],
  );
  const ref = f ? txt(f.ref) : null;
  if (ref === null) return [2, 'Nota credito no encontrada', null, null];
  if (ent(f?.type) !== 2) {
    return [2, 'La factura indicada no es una nota credito (type debe ser 2)', null, null];
  }
  const fkSoc = f?.fk_soc ?? null;
  const fkAccount = f?.fk_account ?? null;
  const fkCond = f?.fk_cond_reglement ?? null;
  const dlr = txt(f?.dlr);
  const fuente = ent(f?.fk_facture_source);

  const ex = await uno(s, 'SELECT tipo_fac FROM llx_facture_extrafields WHERE fk_object = ?', [id]);
  const tipoFac = ex ? txt(ex.tipo_fac) : null;
  if (tipoFac !== '1' && tipoFac !== '2') {
    return [2, 'tipo_fac debe ser 1 (Electronica) o 2 (POS) para enviar a la DIAN', null, null];
  }
  const electronica = tipoFac === '1';
  const documentType = electronica ? 'nc' : 'ncs';
  const typeCode = electronica ? '91' : '94';
  const tablaTx = electronica
    ? 'llx_facturacione_config_factura_transaccion_dian'
    : 'llx_facturacione_config_factura_pos_transaccion_dian';
  const tablaRes = electronica
    ? 'llx_facturacione_config_creditnote'
    : 'llx_facturacione_config_creditnote_pos';
  const tablaResFac = electronica
    ? 'llx_facturacione_resolucion_factura_dian'
    : 'llx_facturacione_resolucion_factura_pos_dian';

  const cert = await constante(s, 'CERTIFICADO_FILE');
  const passCertCifrada = await constante(s, 'CERTIFICADO_KEY');
  const passCert = txt((await uno(s, 'SELECT fn_dolibarr_decrypt(?) AS v', [passCertCifrada]))?.v);
  const pin = await constante(s, electronica ? 'FACTURACIONE_MYPARAM4' : 'POS_PIN');
  const softwareId = await constante(s, electronica ? 'FACTURACIONE_MYPARAM1' : 'POS_IDSOFTWARE');
  const profileId = await constante(s, electronica ? 'FACTURACIONE_MYPARAM5' : 'POS_ENTORNO');
  const testSetId = await constante(s, electronica ? 'FACTURACIONE_MYPARAM6' : 'POS_IDTEST');

  const res = {
    id: null as number | null,
    prefijo: '' as string | null,
    resolucion: null as string | null,
    de: null as number | null,
    a: null as number | null,
    desde: null as string | null,
    hasta: null as string | null,
  };
  const leerResolucion = async () => {
    const e = await uno(s, 'SELECT idresolucion FROM llx_facture_extrafields WHERE fk_object = ?', [
      id,
    ]);
    const r = await uno(
      s,
      `SELECT rowid, prefijo, resolucion, de, a, CAST(fecha_desde AS CHAR) AS desde, CAST(fecha_hasta AS CHAR) AS hasta
         FROM ${tablaRes} WHERE rowid = ? AND estado = 1`,
      [e ? e.idresolucion : null],
    );
    if (!r) return;
    res.id = ent(r.rowid);
    res.prefijo = txt(r.prefijo);
    res.resolucion = txt(r.resolucion);
    res.de = ent(r.de);
    res.a = ent(r.a);
    res.desde = txt(r.desde);
    res.hasta = txt(r.hasta);
  };
  await leerResolucion();
  let forzar = 0;
  if (res.id === null) {
    await asignarResolucionFactura(s, id);
    await leerResolucion();
    forzar = 1;
  }
  const tx = await uno(
    s,
    `SELECT COALESCE(NULLIF(cude, ''), cufe) AS cufe, qr, CAST(remission_d AS CHAR) AS d, remission_h AS h,
            CAST(json_dian AS CHAR) = '{}' AS vacio
       FROM ${tablaTx} WHERE fk_factura = ? LIMIT 1`,
    [id],
  );
  const existente = {
    cufe: tx ? txt(tx.cufe) : null,
    qr: tx ? txt(tx.qr) : null,
    fecha: tx ? txt(tx.d) : null,
    hora: tx ? txt(tx.h) : null,
    jsonVacio: tx ? Number(tx.vacio) === 1 : false,
  };

  // ── Factura origen ──────────────────────────────────────────────────────
  const origen = {
    fecha: '' as string | null,
    hora: '' as string | null,
    cufe: '' as string | null,
  };
  let origenIdDian: string | null = '0';
  let origenLineas: number | null = 0;
  if ((fuente ?? 0) > 0) {
    const leer = async (tabla: string) => {
      const o = await uno(
        s,
        `SELECT CAST(remission_d AS CHAR) AS d, remission_h AS h, cufe, id_dian FROM ${tabla}
          WHERE fk_factura = ? AND IFNULL(cufe, '') <> '' LIMIT 1`,
        [fuente],
      );
      if (!o) return;
      origen.fecha = txt(o.d);
      origen.hora = txt(o.h);
      origen.cufe = txt(o.cufe);
      origenIdDian = txt(o.id_dian);
    };
    await leer('llx_facturacione_config_factura_pos_transaccion_dian');
    if ((origen.cufe ?? '') === '') await leer('llx_facturacione_config_factura_transaccion_dian');
    const n = await uno(s, 'SELECT COUNT(*) AS n FROM llx_facturedet WHERE fk_facture = ?', [
      fuente,
    ]);
    origenLineas = ent(n?.n);
  }
  const qrcodeUrl =
    profileId === '2'
      ? 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr'
      : 'https://catalogo-vpfe.dian.gov.co/document/searchqr';
  const cons = await uno(
    s,
    "SELECT IFNULL(REGEXP_SUBSTR(?, '[0-9]+$'), '') AS c, CONCAT(?, IFNULL(REGEXP_SUBSTR(?, '[0-9]+$'), '')) AS id",
    [ref, res.prefijo, ref],
  );
  const consecutivo = txt(cons?.c) ?? '';
  const idDian = txt(cons?.id);
  const periodo = await uno(
    s,
    "SELECT DATE_FORMAT(NOW(), '%Y-%m-01') AS ini, CAST(LAST_DAY(NOW()) AS CHAR) AS fin",
  );
  const conOrigen = (fuente ?? 0) > 0;
  const customizacion = conOrigen ? 20 : 22;
  const periodoIni = conOrigen ? null : txt(periodo?.ini);
  const periodoFin = conOrigen ? null : txt(periodo?.fin);

  // ── Empresa y cliente ───────────────────────────────────────────────────
  let mysocName = await constante(s, 'MAIN_INFO_SOCIETE_NOM');
  let mysocZip = await constante(s, 'MAIN_INFO_SOCIETE_ZIP');
  let mysocAddress = await constante(s, 'MAIN_INFO_SOCIETE_ADDRESS');
  let mysocEmail = await constante(s, 'MAIN_INFO_SOCIETE_MAIL');
  const mysocTel = await constante(s, 'MAIN_INFO_SOCIETE_TEL');
  const companyNit = await constante(s, 'MAIN_INFO_SIREN');
  if (mysocName === null) {
    const so = await uno(s, 'SELECT nom, zip, address, email FROM llx_societe WHERE rowid = 1');
    if (so) {
      mysocName = txt(so.nom);
      mysocZip = txt(so.zip);
      mysocAddress = txt(so.address);
      mysocEmail = txt(so.email);
    }
  }
  const companyDv = txt((await uno(s, 'SELECT getDVCompat(?) AS v', [companyNit]))?.v);
  const geo = (zip: string | null) =>
    uno(
      s,
      `SELECT code, depto, code_depto, ciudad FROM llx_c_ciudades_fe
        WHERE (code = ? OR zip = ?) AND active = 1 LIMIT 1`,
      [zip, zip],
    );
  const geoEmpresa = await geo(mysocZip);
  const clasifEmpresa = await constante(s, 'MAIN_INFO_CLAS_TRIBUTARIA');
  const cli = await uno(
    s,
    `SELECT siren, nom, email, phone, address, zip, siret, clasificacion_tributaria
       FROM llx_societe LEFT JOIN llx_societe_extrafields ON llx_societe_extrafields.fk_object = llx_societe.rowid
      WHERE llx_societe.rowid = ?`,
    [fkSoc],
  );
  const customerNit =
    txt(
      (
        await uno(s, "SELECT IFNULL(REGEXP_REPLACE(?, '[^0-9]', ''), '') AS v", [
          cli ? txt(cli.siren) : null,
        ])
      )?.v,
    ) ?? '';
  const customerDv =
    customerNit !== '' ? txt((await uno(s, 'SELECT getDVCompat(?) AS v', [customerNit]))?.v) : '';
  const geoCliente = await geo(cli ? txt(cli.zip) : null);

  // ── CUDE ────────────────────────────────────────────────────────────────
  const sembrado = existente.jsonVacio && (existente.cufe ?? '') !== '';
  if (sembrado) forzar = 1;
  const reusar = (existente.cufe ?? '') !== '' && !regenerar && forzar === 0;
  const conservarFecha = reusar || (sembrado && !regenerar);
  const fh = await uno(
    s,
    "SELECT DATE_FORMAT(NOW(), '%Y-%m-%d') AS d, CONCAT(DATE_FORMAT(NOW(), '%H:%i:%s'), '-05:00') AS h",
  );
  const issueDate = conservarFecha && (existente.fecha ?? '') !== '' ? existente.fecha : txt(fh?.d);
  const issueTime = conservarFecha && (existente.hora ?? '') !== '' ? existente.hora : txt(fh?.h);
  const tot = await uno(
    s,
    `SELECT
       CAST((SELECT IFNULL(SUM(IF(fd.tva_tx >= 0, fn_pos_dian_line_ht_from_ttc(fd.total_ttc, fd.tva_tx), ABS(fd.total_ht))), 0)
               FROM llx_facturedet fd WHERE fd.fk_facture = ?) AS ${DEC}) AS ext,
       CAST((SELECT IFNULL(SUM(IF(fd.tva_tx >= 0, ROUND(ABS(fd.total_ttc) - fn_pos_dian_line_ht_from_ttc(fd.total_ttc, fd.tva_tx), 2), 0)), 0)
               FROM llx_facturedet fd WHERE fd.fk_facture = ?) AS ${DEC}) AS iva,
       CAST((SELECT IFNULL(SUM(IFNULL(fee.impuesto_consumo, 0) + IFNULL(fd.total_localtax2, 0) + IFNULL(fee.ibua, 0)
                 + IFNULL(fee.icui, 0) + IFNULL(fee.icl, 0) + IFNULL(fee.adv, 0) + IFNULL(fee.otros_impuestos, 0)), 0)
               FROM llx_facturedet fd LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
              WHERE fd.fk_facture = ?) AS ${DEC}) AS otras`,
    [id, id, id],
  );
  const totalIva = txt(tot?.iva);
  const vals = await uno(
    s,
    `SELECT REPLACE(FORMAT(${dec}, 2), ',', '') AS fac, REPLACE(FORMAT(${dec} + ${dec} + ${dec}, 2), ',', '') AS tot,
            REPLACE(FORMAT(${dec}, 2), ',', '') AS imp1`,
    [tot?.ext, tot?.ext, totalIva, tot?.otras, totalIva],
  );
  const valFac = txt(vals?.fac);
  const valTot = txt(vals?.tot);
  let cude: string | null;
  let qr: string | null;
  if (reusar) {
    cude = existente.cufe;
    qr = existente.qr;
  } else {
    const imp2 = await uno(
      s,
      `SELECT REPLACE(FORMAT(IFNULL(SUM(ABS(fee.impuesto_consumo)), 0), 2), ',', '') AS v
         FROM llx_facturedet fd LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
        WHERE fd.fk_facture = ? AND IFNULL(fee.impuesto_consumo, 0) > 0`,
      [id],
    );
    const c = await uno(
      s,
      `SELECT SHA2(CONCAT(?, ?, ?, ?, '01', ?, '04', ?, '03', '0.00', ?, ?, ?, IFNULL(?, ''), IFNULL(?, '')), 384) AS v`,
      [
        idDian,
        issueDate,
        issueTime,
        valFac,
        txt(vals?.imp1),
        txt(imp2?.v),
        valTot,
        companyNit,
        customerNit,
        pin,
        profileId,
      ],
    );
    cude = txt(c?.v);
    qr = cude === null ? null : `${qrcodeUrl}?documentkey=${cude}`;
  }
  const securityCode = txt(
    (
      await uno(s, "SELECT SHA2(CONCAT(IFNULL(?, ''), IFNULL(?, ''), ?), 384) AS v", [
        softwareId,
        pin,
        idDian,
      ])
    )?.v,
  );

  const validacion = await validarDocumento(s, id);
  if (validacion !== null) {
    const hay = await uno(s, `SELECT 1 AS x FROM ${tablaTx} WHERE fk_factura = ?`, [id]);
    if (hay) {
      await s.ejecutar(
        `UPDATE ${tablaTx} SET estado = '0', estado_descripcion = 'Validación previa', estado_mensaje = ? WHERE fk_factura = ?`,
        [validacion, id],
      );
    } else {
      await s.ejecutar(
        `INSERT INTO ${tablaTx} (cufe, cude, qr, fk_factura, type_code, remission_h, remission_d, json_dian, id_dian,
           estado, estado_descripcion, estado_mensaje)
         VALUES (IFNULL(?, ''), ?, IFNULL(?, ''), ?, ?, ?, ?, '{}', IFNULL(?, ''), '0', 'Validación previa', ?)`,
        [cude, cude, qr, id, documentType, issueTime, issueDate, idDian, validacion],
      );
    }
    return [2, validacion, null, null];
  }

  // ── Líneas ──────────────────────────────────────────────────────────────
  const lineas = await s.filas(
    `SELECT IFNULL(p.ref, '') AS ref,
            COALESCE(NULLIF(fn_dian_detalle_linea(fd.description, fd.label, p.label,
              (SELECT f_ent.entity FROM llx_facture f_ent WHERE f_ent.rowid = fd.fk_facture)), ''), IFNULL(p.ref, '')) AS descr,
            CAST(fd.qty AS ${DEC}) AS qty, CAST(ABS(fd.subprice) AS ${DEC}) AS subprice,
            CAST(ABS(fd.total_ht) AS ${DEC}) AS ht, CAST(ABS(fd.total_tva) AS ${DEC}) AS tva,
            CAST(ABS(fd.total_ttc) AS ${DEC}) AS ttc, CAST(fd.tva_tx AS DECIMAL(7,4)) AS tva_tx,
            CAST(IFNULL(fd.localtax2_tx, 0) AS DECIMAL(7,4)) AS lt2_tx, CAST(IFNULL(fd.total_localtax2, 0) AS ${DEC}) AS lt2,
            CAST(IFNULL(fee.ibua, 0) AS ${DEC}) AS ibua, CAST(IFNULL(fee.icl, 0) AS ${DEC}) AS icl,
            CAST(IFNULL(fee.adv, 0) AS ${DEC}) AS adv, CAST(IFNULL(fee.icui, 0) AS ${DEC}) AS icui,
            CAST(IFNULL(fee.impuesto_consumo, 0) AS ${DEC}) AS inc, CAST(IFNULL(fee.otros_impuestos, 0) AS ${DEC}) AS otros,
            CAST(pex.unidad_embalaje AS CHAR(255)) AS um
       FROM llx_facturedet fd
       LEFT JOIN llx_product p ON p.rowid = fd.fk_product
       LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
       LEFT JOIN llx_product_extrafields pex ON pex.fk_object = fd.fk_product
      WHERE fd.fk_facture = ? AND ROUND(fd.total_ttc, 2) <> 0
      ORDER BY fd.rang, fd.rowid`,
    [id],
  );
  const partes: Array<string | null> = [];
  for (const l of lineas) partes.push(await jsonLinea(s, l));
  // IF(v_all_lines_txt = '', …): una línea NULL deja NULL toda la lista.
  const allLines = partes.some((p) => p === null) ? null : partes.join(',');
  const cantLines = partes.length;

  // ── Pago, peso, contacto ────────────────────────────────────────────────
  let medioPago: string | null = '';
  const mp = await uno(s, 'SELECT label FROM llx_bank_account WHERE rowid = ? LIMIT 1', [
    fkAccount,
  ]);
  if (mp) medioPago = txt(mp.label);
  let plazo: number | null = 1;
  const pl = await uno(s, 'SELECT nbjour FROM llx_c_payment_term WHERE rowid = ? LIMIT 1', [
    fkCond,
  ]);
  if (pl) plazo = ent(pl.nbjour);
  plazo = plazo ?? 1;
  const peso = await uno(
    s,
    `SELECT CONCAT('PESO MERCANCÍA <span style="color:red;">', REPLACE(FORMAT(g, 0), ',', '.'),
                   ' (Gm)</span> más <span style="color:red;">', REPLACE(FORMAT(u, 0), ',', '.'), ' (Unidades)</span>') AS t
       FROM (SELECT
         CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'GRAMOS' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS g,
         CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'UNIDAD' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS u
         FROM llx_facturedet fd LEFT JOIN llx_product_extrafields pe ON pe.fk_object = fd.fk_product
        WHERE fd.fk_facture = ?) x`,
    [id],
  );
  const ext = await uno(
    s,
    "SELECT CAST(NULLIF(contacto, '') AS UNSIGNED) AS contacto, metodoPago FROM llx_facture_extrafields WHERE fk_object = ?",
    [id],
  );
  const contactoId = ext ? ent(ext.contacto) : null;
  const metodoFactura = ext ? txt(ext.metodoPago) : null;
  let contactoNombre: string | null = '';
  let contactoDireccion: string | null = '';
  if ((contactoId ?? 0) > 0) {
    const c = await uno(
      s,
      "SELECT TRIM(CONCAT(IFNULL(firstname, ''), ' ', IFNULL(lastname, ''))) AS n, IFNULL(address, '') AS d FROM llx_socpeople WHERE rowid = ?",
      [contactoId],
    );
    if (c) {
      contactoNombre = txt(c.n);
      contactoDireccion = txt(c.d);
    }
  }
  contactoNombre = contactoNombre ?? '';
  contactoDireccion = contactoDireccion ?? '';
  let bankRef: string | null = null;
  const br = await uno(s, 'SELECT ref FROM llx_bank_account WHERE rowid = ? LIMIT 1', [fkAccount]);
  if (br) bankRef = txt(br.ref);
  const paymentId = plazo > 1 ? 2 : 1;
  const pago = await uno(
    s,
    `SELECT CONCAT('[{"dian_code":', CASE b WHEN 'EFE' THEN '10' WHEN 'CB' THEN '48' WHEN 'TAR' THEN '49' WHEN 'VIR' THEN '47' ELSE '"ZZZ"' END,
                   ',"dian_txt":', CASE b WHEN 'EFE' THEN '"Efectivo"' WHEN 'CB' THEN '"Tarjeta Crédito"' WHEN 'TAR' THEN '"Tarjeta Débito"'
                                         WHEN 'VIR' THEN '"Transferencia Débito Bancaria"' ELSE '"Otro"' END,
                   ',"payment_id":', ?, ',"payment_due_date":', IF(? = 2, JSON_QUOTE(CAST(CAST(? AS DATE) AS CHAR)), 'null'),
                   ',"duration_measure":0}]') AS t
       FROM (SELECT CAST(? AS CHAR(32)) AS b) x`,
    [paymentId, paymentId, dlr, bankRef],
  );
  const docTaxTotals = await calcDocTaxTotals(s, id, totalIva);
  const col = await uno(
    s,
    `SELECT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'llx_facture_extrafields' AND COLUMN_NAME = 'orden_compra') AS oc,
            (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'llx_facture_extrafields' AND COLUMN_NAME IN ('retefuente', 'reteiva', 'reteica')) AS rets`,
  );
  let ordenCompra: string | null = '';
  if (Number(col?.oc) === 1) {
    ordenCompra = txt(
      (
        await uno(
          s,
          'SELECT (SELECT TRIM(orden_compra) FROM llx_facture_extrafields WHERE fk_object = ? LIMIT 1) AS v',
          [id],
        )
      )?.v,
    );
  }
  ordenCompra = ordenCompra ?? '';
  const obs = await uno(
    s,
    `SELECT CAST(ABS(IFNULL(f.total_ht, 0)) AS ${DEC}) AS base_ht, CAST(ABS(IFNULL(f.total_tva, 0)) AS ${DEC}) AS base_iva,
            CAST(ABS(IFNULL(f.total_ttc, 0)) AS ${DEC}) AS neto,
            CONCAT_WS('\n', IF(TRIM(IFNULL(f.ref_client, '')) <> '', CONCAT('Referencia cliente: ', TRIM(f.ref_client)), NULL),
                      NULLIF(fn_dian_texto_plano(f.note_public), ''), NULL) AS obs
       FROM llx_facture f WHERE f.rowid = ?`,
    [id],
  );
  let rete = ['0', '0', '0'] as Array<string | null>;
  if (Number(col?.rets) === 3) {
    const r = await uno(
      s,
      `SELECT CAST(ABS(IFNULL(retefuente, 0)) AS ${DEC}) AS f, CAST(ABS(IFNULL(reteiva, 0)) AS ${DEC}) AS i,
              CAST(ABS(IFNULL(reteica, 0)) AS ${DEC}) AS c FROM llx_facture_extrafields WHERE fk_object = ? LIMIT 1`,
      [id],
    );
    if (r) rete = [txt(r.f), txt(r.i), txt(r.c)];
  }
  const ret = await uno(
    s,
    `SELECT CONCAT_WS(',',
       IF(fte > 0, JSON_OBJECT('tax_name', 'Retefuente',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(bht <> 0, ROUND(fte / bht * 100, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('false' AS JSON), 'taxable_amount', CAST(CAST(ROUND(bht, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(fte, 2) AS DECIMAL(24,2)) AS CHAR)), NULL),
       IF(iva > 0, JSON_OBJECT('tax_name', 'ReteIVA',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(biva <> 0, ROUND(iva / biva * 100, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('false' AS JSON), 'taxable_amount', CAST(CAST(ROUND(biva, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(iva, 2) AS DECIMAL(24,2)) AS CHAR)), NULL),
       IF(ica > 0, JSON_OBJECT('tax_name', 'ReteICA',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(bht <> 0, ROUND(ica / bht * 1000, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('true' AS JSON), 'taxable_amount', CAST(CAST(ROUND(bht, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(ica, 2) AS DECIMAL(24,2)) AS CHAR)), NULL)) AS t,
       CAST(CAST(ROUND(fte + iva + ica, 2) AS DECIMAL(24,2)) AS CHAR) AS total,
       CAST(CAST(ROUND(neto, 2) AS DECIMAL(24,2)) AS CHAR) AS neto
       FROM (SELECT IFNULL(${dec}, 0) AS fte, IFNULL(${dec}, 0) AS iva, IFNULL(${dec}, 0) AS ica,
                    ${dec} AS bht, ${dec} AS biva, IFNULL(${dec}, 0) AS neto) v`,
    [
      rete[0],
      rete[1],
      rete[2],
      obs ? txt(obs.base_ht) : '0',
      obs ? txt(obs.base_iva) : '0',
      obs ? txt(obs.neto) : '0',
    ],
  );

  // ── JSON (mismas expresiones: sin COALESCE donde el procedimiento no lo tiene) ─────
  const json = txt(
    (
      await uno(
        s,
        `SELECT CONCAT('{"dataFactura":{', '"salesperson":', JSON_QUOTE(IFNULL(?, '')), ',"peso":', JSON_QUOTE(?),
          ',"medioPago":', JSON_QUOTE(IFNULL(?, '')),
          ',"metodoFactura":', IF(JSON_VALID(?), IF(JSON_TYPE(?) = 'ARRAY', ?, '[]'), '[]'),
          ',"contacto_nombre":', JSON_QUOTE(?), ',"contacto_direccion":', JSON_QUOTE(?),
          ',"config":{', '"resolution":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"start_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)), ',"end_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"prefix":', IF(? IS NULL, 'null', JSON_QUOTE(?)), ',"from":', IFNULL(CAST(? AS CHAR), 'null'),
          ',"to":', IFNULL(CAST(? AS CHAR), 'null'), ',"nit_empresa":', CAST(? AS UNSIGNED),
          ',"dv_empresa":', CAST(? AS UNSIGNED), ',"software_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"pin":', IF(? IS NULL, 'null', JSON_QUOTE(?)), ',"security_code":', JSON_QUOTE(?),
          ',"customizacion_id":', ?, ',"cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"pass_cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"profile_execution_id":', CAST(IFNULL(CAST(? AS CHAR(5)), 0) AS UNSIGNED),
          ',"test_set_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"periodo_inicio":', IF(? IS NULL, 'null', JSON_QUOTE(?)), ',"periodo_fin":', IF(? IS NULL, 'null', JSON_QUOTE(?)), '}',
          ',"plazo":', ?, ',"fecha_vencimiento":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"qr":', JSON_QUOTE(?), ',"number":', JSON_QUOTE(?), ',"factura":', JSON_QUOTE(?),
          ',"cude":', JSON_QUOTE(?), ',"cufe":', JSON_QUOTE(IFNULL(?, '')), ',"type_document":', JSON_QUOTE(?),
          ',"cant_lines":', ?, ',"nota_total":', IF(? < IFNULL(?, 0), 1, 2),
          ',"date":', JSON_QUOTE(?), ',"time":', JSON_QUOTE(?),
          ',"id_factura_dian":', JSON_QUOTE(IFNULL(?, '0')), ',"original_date":', JSON_QUOTE(IFNULL(NULLIF(?, ''), ?)),
          ',"company":{', '"tipo_persona":1,"name":', JSON_QUOTE(IFNULL(?, '')), ',"zip":', JSON_QUOTE(IFNULL(?, '')),
          ',"code_city":', JSON_QUOTE(IFNULL(?, '')), ',"code_depto":', JSON_QUOTE(IFNULL(?, '')),
          ',"city":', JSON_QUOTE(IFNULL(?, '')), ',"depto":', JSON_QUOTE(IFNULL(?, '')),
          ',"address":', JSON_QUOTE(IFNULL(?, '')), ',"tel":', IFNULL(CAST(NULLIF(?, '') AS UNSIGNED), 'null'),
          ',"email":', JSON_QUOTE(IFNULL(?, '')), ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)), '}',
          ',"customer":{', '"type_document":', IF(CAST(? AS CHAR(10)) = 'CC', 2, 1),
          ',"type_document_code":', IF(CAST(? AS CHAR(10)) = 'CC', 13, 31),
          ',"document":', CAST(? AS UNSIGNED), ',"dv":', CAST(IFNULL(?, 0) AS UNSIGNED),
          ',"name":', JSON_QUOTE(IFNULL(?, '')), ',"code_city":', JSON_QUOTE(IFNULL(?, '')),
          ',"code_depto":', JSON_QUOTE(IFNULL(?, '')), ',"city":', JSON_QUOTE(IFNULL(?, '')),
          ',"depto":', JSON_QUOTE(IFNULL(?, '')), ',"address":', JSON_QUOTE(IFNULL(?, '')),
          ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
          ',"tel":', JSON_QUOTE(IFNULL(?, '')), ',"email":', JSON_QUOTE(IFNULL(?, '')), '}',
          ',"payment_form":', ?,
          ',"legal_monetary_totals":{', '"line_extension_amount":', JSON_QUOTE(?), ',"tax_exclusive_amount":', JSON_QUOTE(?),
          ',"tax_inclusive_amount":', JSON_QUOTE(?), ',"allowance_total_amount":"0.00","charge_total_amount":"0.00","payable_amount":',
          JSON_QUOTE(?), '}',
          ',"invoice_lines":[', ?, ']', ',"tax_totals":[', ?, ']', ',"note":null',
          ',"ordenCompra":', JSON_QUOTE(IFNULL(?, '')), ',"observaciones":', JSON_QUOTE(IFNULL(?, '')),
          ',"with_holding_tax_total":[', IFNULL(?, ''), ']',
          ',"total_retenciones":', JSON_QUOTE(?), ',"neto_a_pagar":', JSON_QUOTE(?), '}}') AS v`,
        [
          mysocName,
          txt(peso?.t),
          medioPago,
          metodoFactura,
          metodoFactura,
          metodoFactura,
          contactoNombre,
          contactoDireccion,
          res.resolucion,
          res.resolucion,
          res.desde,
          res.desde,
          res.hasta,
          res.hasta,
          res.prefijo,
          res.prefijo,
          res.de,
          res.a,
          companyNit,
          companyDv,
          softwareId,
          softwareId,
          pin,
          pin,
          securityCode,
          customizacion,
          cert,
          cert,
          passCert,
          passCert,
          profileId,
          testSetId,
          testSetId,
          periodoIni,
          periodoIni,
          periodoFin,
          periodoFin,
          plazo,
          dlr,
          dlr,
          qr,
          consecutivo,
          idDian,
          cude,
          origen.cufe,
          typeCode,
          cantLines,
          cantLines,
          origenLineas,
          issueDate,
          issueTime,
          origenIdDian,
          origen.fecha,
          issueDate,
          mysocName,
          mysocZip,
          geoEmpresa ? txt(geoEmpresa.code) : null,
          geoEmpresa ? txt(geoEmpresa.code_depto) : null,
          geoEmpresa ? txt(geoEmpresa.ciudad) : null,
          geoEmpresa ? txt(geoEmpresa.depto) : null,
          mysocAddress,
          mysocTel,
          mysocEmail,
          clasifEmpresa,
          clasifEmpresa,
          cli ? txt(cli.siret) : null,
          cli ? txt(cli.siret) : null,
          customerNit,
          customerDv,
          cli ? txt(cli.nom) : null,
          geoCliente ? txt(geoCliente.code) : null,
          geoCliente ? txt(geoCliente.code_depto) : null,
          geoCliente ? txt(geoCliente.ciudad) : null,
          geoCliente ? txt(geoCliente.depto) : null,
          cli ? txt(cli.address) : null,
          cli ? txt(cli.clasificacion_tributaria) : null,
          cli ? txt(cli.clasificacion_tributaria) : null,
          cli ? txt(cli.phone) : null,
          cli ? txt(cli.email) : null,
          txt(pago?.t),
          valFac,
          valFac,
          valTot,
          valTot,
          allLines,
          docTaxTotals,
          ordenCompra,
          (obs ? txt(obs.obs) : null) ?? '',
          txt(ret?.t) ?? '',
          txt(ret?.total),
          txt(ret?.neto),
        ],
      )
    )?.v,
  );

  // ── Escrituras ──────────────────────────────────────────────────────────
  const hay = await uno(s, `SELECT 1 AS x FROM ${tablaTx} WHERE fk_factura = ?`, [id]);
  if (hay) {
    await s.ejecutar(
      `UPDATE ${tablaTx} SET cufe = ?, cude = ?, qr = ?, type_code = ?, remission_h = ?, remission_d = ?, json_dian = ?,
              id_dian = ?, estado = -1 WHERE fk_factura = ?`,
      [cude, cude, qr, documentType, issueTime, issueDate, json, idDian, id],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO ${tablaTx} (cufe, cude, qr, fk_factura, type_code, remission_h, remission_d, json_dian, id_dian, estado,
         estado_descripcion, estado_mensaje)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, -1, 'sin enviar', 'sin enviar')`,
      [cude, cude, qr, id, documentType, issueTime, issueDate, json, idDian],
    );
  }
  const hayRes = await uno(s, `SELECT 1 AS x FROM ${tablaResFac} WHERE fk_facture = ?`, [id]);
  if (hayRes) {
    await s.ejecutar(`UPDATE ${tablaResFac} SET estado = 1 WHERE fk_facture = ?`, [id]);
  } else {
    await s.ejecutar(
      `INSERT INTO ${tablaResFac} (fk_config_resolution, fk_facture, fk_user, consecutivo, estado)
       VALUES (?, ?, 0, CAST(? AS UNSIGNED), 1)`,
      [res.id, id, consecutivo],
    );
  }
  return [1, 'Datos DIAN (nota credito) armados correctamente', cude, qr];
}

/** Una línea de la nota: valores recalculados (mismas expresiones y tipos) y su JSON. */
async function jsonLinea(s: SesionLegado, l: Record<string, unknown>): Promise<string | null> {
  const a = await uno(
    s,
    `SELECT ht, tva2, CAST(IF(qty > 0, ROUND(ht / qty, 6), 0) AS ${DEC}) AS price
       FROM (SELECT ht, qty, CAST(IF(tx >= 0, ROUND(ttc - ht, 2), ROUND(tva, 2)) AS ${DEC}) AS tva2
               FROM (SELECT CAST(IF(tx >= 0, fn_pos_dian_line_ht_from_ttc(ttc, tx), ROUND(ht0, 2)) AS ${DEC}) AS ht,
                            tx, ttc, tva, qty
                       FROM (SELECT ${dec} AS ht0, ${dec} AS tva, ${dec} AS ttc, CAST(? AS DECIMAL(7,4)) AS tx, ${dec} AS qty) v) w) x`,
    [l.ht, l.tva, l.ttc, l.tva_tx, l.qty],
  );
  const t = await uno(
    s,
    `SELECT CONCAT_WS(',',
       IF(tx >= 0, fn_dian_tax_simple('01', 'IVA', REPLACE(FORMAT(ABS(tx), 2), ',', ''), tva2, ht), NULL),
       IF(inc > 0, fn_dian_tax_simple('04', 'INC', '8.00', inc, ht), NULL),
       IF(lt2 > 0, fn_dian_tax_simple('22', 'INC Bolsas', REPLACE(FORMAT(ABS(lt2tx), 2), ',', ''), lt2, ht), NULL),
       IF(ibua > 0, fn_dian_tax_complex('34', 'IBUA', '20.00', ibua, ht), NULL),
       IF(icui > 0, fn_dian_tax_simple('35', 'ICUI', '20.00', icui, ht), NULL),
       IF(icl > 0, fn_dian_tax_complex('32', 'ICL', '1.00', icl, ht), NULL),
       IF(adv > 0, fn_dian_tax_simple('36', 'ADV', '25.00', adv, ht), NULL),
       IF(otros > 0, fn_dian_tax_simple('ZZ', 'OTROS', '1.00', otros, ht), NULL)) AS t
       FROM (SELECT CAST(? AS DECIMAL(7,4)) AS tx, ${dec} AS tva2, ${dec} AS ht, ${dec} AS inc, ${dec} AS lt2,
                    CAST(? AS DECIMAL(7,4)) AS lt2tx, ${dec} AS ibua, ${dec} AS icui, ${dec} AS icl, ${dec} AS adv,
                    ${dec} AS otros) v`,
    [l.tva_tx, a?.tva2, a?.ht, l.inc, l.lt2, l.lt2_tx, l.ibua, l.icui, l.icl, l.adv, l.otros],
  );
  const j = await uno(
    s,
    `SELECT CONCAT('{"unit_code":"94","ref":', JSON_QUOTE(ref),
       ',"qty":', JSON_QUOTE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR)))),
       ',"qty_base":', JSON_QUOTE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR)))),
       ',"line_extension_amount":', (CAST(ht AS CHAR) + 0), ',"price_amount":', (CAST(price AS CHAR) + 0),
       ',"discount_percent":"0.00","discount_amount":0,"description":', JSON_QUOTE(descr),
       ',"tax_totals":[', taxes, ']',
       ',"barCode":', JSON_QUOTE(IFNULL((SELECT pb.barcode FROM llx_product_barcode pb
                                         LEFT JOIN llx_product p ON p.rowid = pb.fk_product WHERE p.ref = ref0 LIMIT 1), '')),
       ',"um":', IF(um IS NULL OR um = '', 'null', JSON_QUOTE(um)), '}') AS v
       FROM (SELECT CAST(? AS CHAR(128)) AS ref, CAST(? AS CHAR(128)) AS ref0, ${dec} AS qty, ${dec} AS ht, ${dec} AS price, CAST(? AS CHAR) AS descr,
                    CAST(? AS CHAR) AS taxes, CAST(? AS CHAR(255)) AS um) v`,
    [l.ref, l.ref, l.qty, a?.ht, a?.price, txt(l.descr), txt(t?.t) ?? '', txt(l.um)],
  );
  return txt(j?.v);
}
