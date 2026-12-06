import type { SesionLegado } from '@erp/database';
import {
  conIntercalacionDeLaBase,
  DEC,
  dec,
  ent,
  errorSql,
  txt,
  uno,
} from './venta-pos-json-dian.js';

/**
 * JSON DIAN del documento soporte (cuenta de cobro, type 0) y de su nota de ajuste (type 2) en
 * TypeScript: port de sp_pos_dian_armar_json_cuenta_cobro_interna y de
 * sp_pos_dian_armar_json_nc_cuenta_cobro_interna (integros llama a la segunda para type 2).
 *
 * Mismo método que venta-pos-json-dian.ts: la orquestación en TypeScript y cada cálculo con la
 * MISMA expresión SQL del procedimiento, con el tipo de su variable (CAST … AS DECIMAL(24,8) o
 * DECIMAL(7,4): las columnas de llx_facture_fourn* son DOUBLE y el procedimiento las guardaba en
 * DECIMAL, lo que cambia FORMAT y el CUDS). Un SELECT … INTO sin filas conserva el valor anterior
 * de la variable, como en el procedimiento. Las funciones puras (getDVCompat, fn_dian_*,
 * fn_dolibarr_decrypt, fn_pais_nombre_es) se siguen llamando dentro del SQL.
 *
 * Corrige el procedimiento:
 * - La resolución: el procedimiento la buscaba por el prefijo de la ref (el más largo) o tomaba
 *   cualquiera activa; erp-node pasa la que eligió al numerar (`idResolucion`).
 * - La hora: NOW() del servidor MySQL (UTC) con "-05:00" pegado; erp-node pasa la hora de
 *   Bogotá (`ahora`), la misma del documento.
 * - El usuario del consecutivo (fk_user) quedaba en 0; erp-node guarda el que valida.
 * - El registro de depuración guardaba el PIN, el código de seguridad y la clave del
 *   certificado; aquí van ocultos.
 * Sin esas opciones se comporta como el procedimiento (así lo compara
 * sql/diagnostico/comparar-json-documento-soporte.mts).
 *
 * Devuelve [status, message, cude, qr] como los OUT del procedimiento.
 */

type Resultado = [number, string, string | null, string | null];
const OCULTO = '*****';
const D74 = 'DECIMAL(7,4)';

export interface OpcionesJsonDocumentoSoporte {
  /** 1: genera un CUDS nuevo (integros siempre); 0: reusa el que ya tenga. */
  regenerar: number;
  /** El procedimiento de nota de ajuste (solo type 2, resoluciones de nota). */
  nota: boolean;
  /** Resolución con que se numeró el documento (corrección); sin ella, la del procedimiento. */
  idResolucion?: number | null;
  /** Usuario que valida (corrección; el procedimiento guardaba 0). */
  idUsuario?: number;
  /** Fecha y hora de Bogotá 'AAAA-MM-DD HH:MM:SS' (corrección); sin ella, NOW() de MySQL. */
  ahora?: string | null;
}

export async function armarJsonDocumentoSoporte(
  s: SesionLegado,
  idFactura: number,
  opciones: OpcionesJsonDocumentoSoporte,
): Promise<Resultado> {
  return conIntercalacionDeLaBase(s, async () => {
    try {
      return await armar(s, idFactura, opciones);
    } catch (error) {
      const m = errorSql(error);
      if (m === null) throw error;
      return [2, m, null, null];
    }
  });
}

async function armar(
  s: SesionLegado,
  id: number,
  o: OpcionesJsonDocumentoSoporte,
): Promise<Resultado> {
  const ahora = o.ahora ?? null;
  // NOW() del procedimiento, o la hora de Bogotá que pasa erp-node.
  const NOW = 'COALESCE(CAST(? AS DATETIME), NOW())';

  // ── Encabezado ──────────────────────────────────────────────────────────
  const f = await uno(
    s,
    `SELECT ref, type, fk_soc, fk_account, fk_cond_reglement, fk_facture_source,
            CAST(CAST(date_lim_reglement AS DATE) AS CHAR) AS dlr
       FROM llx_facture_fourn WHERE rowid = ?`,
    [id],
  );
  const ref = txt(f?.ref);
  if (ref === null) return [2, 'Cuenta de cobro no encontrada', null, null];
  const type = ent(f?.type);
  const fkSoc = ent(f?.fk_soc);
  const fkAccount = ent(f?.fk_account);
  const fkCond = ent(f?.fk_cond_reglement);
  const fkSource = ent(f?.fk_facture_source);
  const dlr = txt(f?.dlr);

  const cc = await uno(
    s,
    'SELECT cuenta_cobro FROM llx_facture_fourn_extrafields WHERE fk_object = ?',
    [id],
  );
  if ((ent(cc?.cuenta_cobro) ?? 0) !== 1) {
    return [
      2,
      'El documento no esta marcado como cuenta de cobro (extrafield cuenta_cobro debe ser 1)',
      null,
      null,
    ];
  }
  if (o.nota ? type !== 2 : type !== 0 && type !== 2) {
    return [
      2,
      o.nota
        ? 'El documento debe ser type=2 (nota credito de cuenta de cobro); para type=0 usar sp_pos_dian_armar_json_cuenta_cobro_interna'
        : 'El documento debe ser type=0 (cuenta de cobro) o type=2 (nota credito de cuenta de cobro)',
      null,
      null,
    ];
  }
  if (ref.startsWith('(PROV')) {
    return [
      2,
      'El documento tiene una referencia provisional (PROV), no se puede enviar a la DIAN',
      null,
      null,
    ];
  }
  const documentType = type === 0 ? 'ds' : 'nas';
  const typeCode = type === 0 ? '05' : '95';

  const ex = await uno(
    s,
    `SELECT cufe, qr, CAST(remission_d AS CHAR) AS d, remission_h AS h, estado
       FROM llx_facturacione_config_cuenta_cobro_transaccion_dian WHERE fk_factura = ? LIMIT 1`,
    [id],
  );
  if (txt(ex?.estado) === '1') {
    return [0, 'La cuenta de cobro ya fue validada por la DIAN, no se puede modificar', null, null];
  }
  const exCufe = txt(ex?.cufe);
  const reusar = exCufe !== null && exCufe !== '' && o.regenerar === 0;

  // ── Constantes ──────────────────────────────────────────────────────────
  const nombres = [
    'CERTIFICADO_FILE',
    'CERTIFICADO_KEY',
    'FACTURACIONE_MYPARAM1',
    'FACTURACIONE_MYPARAM4',
    'FACTURACIONE_MYPARAM5',
    'FACTURACIONE_MYPARAM6',
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SOCIETE_ZIP',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_MAIL',
    'MAIN_INFO_SOCIETE_TEL',
    'MAIN_INFO_SIREN',
    'MAIN_INFO_CLAS_TRIBUTARIA',
  ];
  const filasConst = await s.filas(
    `SELECT name, value FROM llx_const WHERE name IN (${nombres.map(() => '?').join(', ')}) AND entity = 1`,
    nombres,
  );
  const valores = new Map(filasConst.map((x) => [txt(x.name), txt(x.value)]));
  const c = (n: string): string | null => valores.get(n) ?? null;
  const cert = c('CERTIFICADO_FILE');
  const passCert = txt(
    (await uno(s, 'SELECT fn_dolibarr_decrypt(?) AS v', [c('CERTIFICADO_KEY')]))?.v,
  );
  const softwareId = c('FACTURACIONE_MYPARAM1');
  const pin = c('FACTURACIONE_MYPARAM4');
  const profile = c('FACTURACIONE_MYPARAM5');
  const testSetId = c('FACTURACIONE_MYPARAM6');
  const qrUrl =
    profile === '2'
      ? 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr'
      : 'https://catalogo-vpfe.dian.gov.co/document/searchqr';

  // ── Resolución ──────────────────────────────────────────────────────────
  const tablaRes = o.nota
    ? 'llx_facturacione_config_creditnote_cuenta_cobro'
    : 'llx_facturacione_config_cuenta_cobro';
  const columnasRes = `rowid, prefijo, CAST(resolucion AS CHAR) AS resolucion, de, a,
    CAST(fecha_desde AS CHAR) AS desde, CAST(fecha_hasta AS CHAR) AS hasta`;
  let r =
    o.idResolucion !== undefined && o.idResolucion !== null
      ? await uno(s, `SELECT ${columnasRes} FROM ${tablaRes} WHERE rowid = ?`, [o.idResolucion])
      : undefined;
  r ??= await uno(
    s,
    `SELECT ${columnasRes} FROM ${tablaRes}
      WHERE estado = 1 AND ? LIKE CONCAT(prefijo, '%') ORDER BY CHAR_LENGTH(prefijo) DESC LIMIT 1`,
    [ref],
  );
  r ??= await uno(s, `SELECT ${columnasRes} FROM ${tablaRes} WHERE estado = 1 LIMIT 1`);
  if (r === undefined && o.nota) {
    return [
      2,
      'No hay resolucion activa de notas credito de documento soporte (llx_facturacione_config_creditnote_cuenta_cobro)',
      null,
      null,
    ];
  }
  const idRes = ent(r?.rowid);
  // v_prefijo DEFAULT '': sin resolución (o con prefijo NULL en la fila) queda como esté.
  const prefijo = r === undefined ? '' : txt(r.prefijo);
  const resolucion = txt(r?.resolucion);
  const de = ent(r?.de);
  const a = ent(r?.a);
  const fDesde = txt(r?.desde);
  const fHasta = txt(r?.hasta);
  const num = await uno(
    s,
    `SELECT REGEXP_REPLACE(SUBSTRING(?, LENGTH(?) + 1), '[^0-9]', '') AS n,
            CONCAT(?, REGEXP_REPLACE(SUBSTRING(?, LENGTH(?) + 1), '[^0-9]', '')) AS id_dian`,
    [ref, prefijo, prefijo, ref, prefijo],
  );
  const numero = txt(num?.n);
  const idDian = txt(num?.id_dian);

  // ── Documento de origen (nota de ajuste) ────────────────────────────────
  let origenFecha: string | null = '';
  let origenCufe: string | null = '';
  let origenIdDian: string | null = '0';
  let origenLineas: number | null = 0;
  let customizacion = 10;
  let periodoInicio: string | null = null;
  let periodoFin: string | null = null;
  if (type === 2) {
    if ((fkSource ?? 0) > 0) {
      const og = await uno(
        s,
        `SELECT CAST(fetd.remission_d AS CHAR) AS d, fetd.cufe, fetd.id_dian,
                (SELECT COUNT(*) FROM llx_facture_fourn_det WHERE fk_facture_fourn = ?) AS n
           FROM llx_facturacione_config_cuenta_cobro_transaccion_dian fetd
          WHERE fetd.fk_factura = ? LIMIT 1`,
        [fkSource, fkSource],
      );
      if (og) {
        origenFecha = txt(og.d);
        origenCufe = txt(og.cufe);
        origenIdDian = txt(og.id_dian);
        origenLineas = ent(og.n);
      }
    }
    if ((origenCufe ?? '') === '') {
      customizacion = 22;
      const p = await uno(
        s,
        `SELECT DATE_FORMAT(${NOW}, '%Y-%m-01') AS i, CAST(LAST_DAY(${NOW}) AS CHAR) AS f`,
        [ahora, ahora],
      );
      periodoInicio = txt(p?.i);
      periodoFin = txt(p?.f);
    }
  }

  // ── Empresa ─────────────────────────────────────────────────────────────
  const mysocName = c('MAIN_INFO_SOCIETE_NOM');
  const mysocZip = c('MAIN_INFO_SOCIETE_ZIP');
  const mysocAddress = c('MAIN_INFO_SOCIETE_ADDRESS');
  const mysocEmail = c('MAIN_INFO_SOCIETE_MAIL');
  const mysocTel = c('MAIN_INFO_SOCIETE_TEL');
  const companyNit = c('MAIN_INFO_SIREN');
  const companyDv = txt((await uno(s, 'SELECT getDVCompat(?) AS v', [companyNit]))?.v);
  const ciudad = (zip: string | null) =>
    uno(
      s,
      `SELECT code, depto, code_depto, ciudad FROM llx_c_ciudades_fe
        WHERE (code = ? OR zip = ?) AND active = 1 LIMIT 1`,
      [zip, zip],
    );
  const geoEmpresa = await ciudad(mysocZip);
  const clasifEmpresa = c('MAIN_INFO_CLAS_TRIBUTARIA');

  // ── Proveedor (customer del JSON) ───────────────────────────────────────
  const cl = await uno(
    s,
    `SELECT REGEXP_REPLACE(siren, '[^0-9]', '') AS nit, nom, email, phone, address, zip, siret,
            clasificacion_tributaria AS clasif, llx_societe.fk_pays, llx_societe.fk_departement,
            llx_societe_extrafields.ciudad_extranjera AS ciudad_ext
       FROM llx_societe
       LEFT JOIN llx_societe_extrafields ON llx_societe_extrafields.fk_object = llx_societe.rowid
      WHERE llx_societe.rowid = ?`,
    [fkSoc],
  );
  const customerNit = txt(cl?.nit) ?? '';
  const customerDv =
    customerNit !== '' ? txt((await uno(s, 'SELECT getDVCompat(?) AS v', [customerNit]))?.v) : '';
  const geoCliente = await ciudad(txt(cl?.zip));
  let customerCity = txt(geoCliente?.ciudad);
  let customerDepto = txt(geoCliente?.depto);
  const fkPays = ent(cl?.fk_pays);
  const pais = await uno(
    s,
    `SELECT x.code, IFNULL(fn_pais_nombre_es(x.code),
              (SELECT label FROM llx_c_country WHERE rowid = ? LIMIT 1)) AS pais
       FROM (SELECT (SELECT code FROM llx_c_country WHERE rowid = ? LIMIT 1) AS code) x`,
    [fkPays, fkPays],
  );
  let codePais = txt(pais?.code);
  let nombrePais = txt(pais?.pais);
  if (codePais === null) {
    codePais = 'CO';
    nombrePais = 'Colombia';
  }
  if (codePais !== 'CO') {
    customerCity = txt(cl?.ciudad_ext) ?? '';
    customerDepto =
      txt(
        (
          await uno(s, 'SELECT nom FROM llx_c_departements WHERE rowid = ? LIMIT 1', [
            ent(cl?.fk_departement),
          ])
        )?.nom,
      ) ?? '';
  }
  if (customizacion !== 22) customizacion = codePais !== 'CO' ? 11 : 10;

  // ── Fecha, totales, CUDS ────────────────────────────────────────────────
  const fh = await uno(
    s,
    `SELECT DATE_FORMAT(${NOW}, '%Y-%m-%d') AS d, CONCAT(DATE_FORMAT(${NOW}, '%H:%i:%s'), '-05:00') AS h`,
    [ahora, ahora],
  );
  const exFecha = txt(ex?.d);
  const exHora = txt(ex?.h);
  const issueDate = reusar && exFecha !== null && exFecha !== '' ? exFecha : txt(fh?.d);
  const issueTime = reusar && exHora !== null && exHora !== '' ? exHora : txt(fh?.h);

  const tot = await uno(
    s,
    `SELECT REPLACE(FORMAT(ABS(CAST(f.total_ht AS ${DEC})), 2), ',', '') AS fac,
            REPLACE(FORMAT(ABS(CAST(f.total_ttc AS ${DEC})) + IF(? = 0,
              IFNULL(CAST(IFNULL(e.retefuente, 0) AS ${DEC}), 0) + IFNULL(CAST(IFNULL(e.reteiva, 0) AS ${DEC}), 0)
                + IFNULL(CAST(IFNULL(e.reteica, 0) AS ${DEC}), 0), 0), 2), ',', '') AS tot,
            (SELECT CAST(IFNULL(SUM(ABS(fd.tva)), 0) AS ${DEC}) FROM llx_facture_fourn_det fd
              WHERE fd.fk_facture_fourn = f.rowid AND fd.tva_tx >= 0) AS iva
       FROM llx_facture_fourn f
       LEFT JOIN llx_facture_fourn_extrafields e ON e.fk_object = f.rowid
      WHERE f.rowid = ?`,
    [type, id],
  );
  const valFac = txt(tot?.fac);
  const valTot = txt(tot?.tot);
  const totalIva = txt(tot?.iva) ?? '0';
  const valImp1 = txt(
    (await uno(s, `SELECT REPLACE(FORMAT(${dec}, 2), ',', '') AS v`, [totalIva]))?.v,
  );

  let cude: string | null;
  let qr: string | null;
  if (reusar) {
    cude = exCufe;
    qr = txt(ex?.qr);
  } else {
    cude = txt(
      (
        await uno(
          s,
          `SELECT SHA2(CONCAT(?, ?, ?, ?, '01', ?, ?, ?, ?, IFNULL(?, ''), IFNULL(?, '')), 384) AS v`,
          [
            idDian,
            issueDate,
            issueTime,
            valFac,
            valImp1,
            valTot,
            customerNit,
            companyNit,
            pin,
            profile,
          ],
        )
      )?.v,
    );
    qr = cude === null ? null : `${qrUrl}?documentkey=${cude}`;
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

  // ── Líneas (el cursor, en una consulta; cada valor con el tipo de su variable) ──
  const lineas = await s.filas(
    `SELECT CONCAT(
       '{"unit_code":"94","ref":', JSON_QUOTE(ref),
       ',"qty":', JSON_QUOTE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR)))),
       ',"qty_base":', JSON_QUOTE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR)))),
       ',"line_extension_amount":', (CAST(ht AS CHAR) + 0),
       ',"price_amount":', (CAST((sub - d_unit) AS CHAR) + 0),
       ',"precio_total_base":', (REPLACE(FORMAT(sub, 2), ',', '') * qty),
       ',"precio_unitario_base":', JSON_QUOTE(REPLACE(FORMAT(sub, 2), ',', '')),
       ',"discount_percent":', JSON_QUOTE(REPLACE(FORMAT(d_pct, 2), ',', '')),
       ',"discount_amount":', (CAST(d_amt AS CHAR) + 0),
       ',"description":', JSON_QUOTE(IF(descr <> '', descr, plabel)),
       ',"tax_totals":[', CONCAT_WS(',',
          IF(tva_tx >= 0, fn_dian_tax_simple('01', 'IVA', REPLACE(FORMAT(ABS(tva_tx), 2), ',', ''), tva, ht), NULL),
          IF(inc > 0, fn_dian_tax_simple('04', 'INC', '8.00', inc, ht), NULL),
          IF(lt2 > 0, fn_dian_tax_simple('22', 'INC Bolsas', REPLACE(FORMAT(ABS(lt2_tx), 2), ',', ''), lt2, ht), NULL),
          IF(ibua > 0, fn_dian_tax_complex('34', 'IBUA', '20.00', ibua, ht), NULL),
          IF(icui > 0, fn_dian_tax_simple('35', 'ICUI', '20.00', icui, ht), NULL),
          IF(icl > 0, fn_dian_tax_complex('32', 'ICL', '1.00', icl, ht), NULL),
          IF(adv > 0, fn_dian_tax_simple('36', 'ADV', '25.00', adv, ht), NULL),
          IF(otros > 0, fn_dian_tax_simple('ZZ', 'OTROS', '1.00', otros, ht), NULL)), ']',
       ',"barCode":', JSON_QUOTE(IFNULL((SELECT pb.barcode FROM llx_product_barcode pb
                                         LEFT JOIN llx_product p ON p.rowid = pb.fk_product
                                        WHERE p.ref = l2.ref LIMIT 1), '')),
       ',"um":null}') AS json,
            d_amt
       FROM (SELECT l1.*,
                    CAST(CASE WHEN tipo_desc = 1 THEN IF(qty > 0, monto_desc / qty, 0)
                              WHEN remise > 0 THEN IF(qty > 0, ROUND(d_amt / qty, 0), 0)
                              ELSE 0 END AS ${DEC}) AS d_unit
               FROM (SELECT l.*,
                            CAST(CASE WHEN tipo_desc = 1 THEN monto_desc
                                      WHEN remise > 0 THEN ROUND(sub * qty * remise / 100, 2)
                                      ELSE 0 END AS ${DEC}) AS d_amt,
                            CAST(CASE WHEN tipo_desc = 1 THEN IF(sub * qty > 0, monto_desc / (sub * qty) * 100, 0)
                                      WHEN remise > 0 THEN remise
                                      ELSE 0 END AS ${DEC}) AS d_pct
                       FROM (SELECT CAST(IFNULL(p.ref, '') AS CHAR(128)) AS ref,
                                    IF(COALESCE(fd.label, '') = '', p.label, fd.label) AS descr,
                                    IFNULL(p.label, '') AS plabel,
                                    CAST(fd.qty AS ${DEC}) AS qty,
                                    CAST(ABS(fd.pu_ht) AS ${DEC}) AS sub,
                                    CAST(ABS(fd.total_ht) AS ${DEC}) AS ht,
                                    CAST(ABS(fd.tva) AS ${DEC}) AS tva,
                                    CAST(fd.tva_tx AS ${D74}) AS tva_tx,
                                    CAST(IFNULL(fd.localtax2_tx, 0) AS ${D74}) AS lt2_tx,
                                    CAST(IFNULL(fd.total_localtax2, 0) AS ${DEC}) AS lt2,
                                    CAST(IFNULL(fee.ibua, 0) AS ${DEC}) AS ibua,
                                    CAST(IFNULL(fee.icl, 0) AS ${DEC}) AS icl,
                                    CAST(IFNULL(fee.adv, 0) AS ${DEC}) AS adv,
                                    CAST(IFNULL(fee.icui, 0) AS ${DEC}) AS icui,
                                    CAST(IFNULL(fee.impuesto_consumo, 0) AS ${DEC}) AS inc,
                                    CAST(IFNULL(fee.otros_impuestos, 0) AS ${DEC}) AS otros,
                                    CAST(IFNULL(fd.remise_percent, 0) AS ${D74}) AS remise,
                                    CAST(IFNULL(fee.tipo_descuento, 0) AS SIGNED) AS tipo_desc,
                                    CAST(IFNULL(fee.monto_descuento, 0) AS ${DEC}) AS monto_desc,
                                    fd.rang, fd.rowid
                               FROM llx_facture_fourn_det fd
                               LEFT JOIN llx_product p ON p.rowid = fd.fk_product
                               LEFT JOIN llx_facture_fourn_det_extrafields fee ON fee.fk_object = fd.rowid
                              WHERE fd.fk_facture_fourn = ?) l) l1) l2
      ORDER BY rang, rowid`,
    [id],
  );
  const partes = lineas.map((l) => txt(l.json));
  // Un JSON_QUOTE(NULL) deja la línea en NULL, y con ella todo el texto (CONCAT del procedimiento).
  const allLines = partes.some((p) => p === null) ? null : partes.join(',');
  const cantLines = partes.length;
  const totalDesc = txt(
    (
      await uno(
        s,
        `SELECT CAST(${lineas.map(() => dec).join(' + ') || '0'} AS ${DEC}) AS v`,
        lineas.map((l) => txt(l.d_amt) ?? '0'),
      )
    )?.v,
  );

  // ── Pago, plazo, peso ───────────────────────────────────────────────────
  let medioPago: string | null = '';
  const mp = await uno(s, 'SELECT label, ref FROM llx_bank_account WHERE rowid = ? LIMIT 1', [
    fkAccount,
  ]);
  if (mp) medioPago = txt(mp.label);
  const bankRef = mp ? txt(mp.ref) : null;
  let plazo: number | null = 1;
  const pl = await uno(s, 'SELECT nbjour FROM llx_c_payment_term WHERE rowid = ? LIMIT 1', [
    fkCond,
  ]);
  if (pl) plazo = ent(pl.nbjour);
  plazo = plazo ?? 1;
  const paymentId = plazo > 1 ? 2 : 1;
  const peso = txt(
    (
      await uno(
        s,
        `SELECT CONCAT('PESO MERCANCÍA <span style="color:red;">', REPLACE(FORMAT(g, 0), ',', '.'), ' (Gm)</span> más ',
                       '<span style="color:red;">', REPLACE(FORMAT(u, 0), ',', '.'), ' (Unidades)</span>') AS t
           FROM (SELECT
                   CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'GRAMOS' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS g,
                   CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'UNIDAD' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS u
                   FROM llx_facture_fourn_det fd
                   LEFT JOIN llx_product_extrafields pe ON pe.fk_object = fd.fk_product
                  WHERE fd.fk_facture_fourn = ?) x`,
        [id],
      )
    )?.t,
  );
  const formaPago = txt(
    (
      await uno(
        s,
        `SELECT CONCAT('[{"dian_code":',
           CASE ? WHEN 'EFE' THEN '10' WHEN 'CB' THEN '48' WHEN 'TAR' THEN '49' WHEN 'VIR' THEN '47' ELSE '"ZZZ"' END,
           ',"dian_txt":',
           CASE ? WHEN 'EFE' THEN '"Efectivo"' WHEN 'CB' THEN '"Tarjeta Crédito"' WHEN 'TAR' THEN '"Tarjeta Débito"'
                  WHEN 'VIR' THEN '"Transferencia Débito Bancaria"' ELSE '"Otro"' END,
           ',"payment_id":', ?,
           ',"payment_due_date":', IF(? = 2, JSON_QUOTE(CAST(CAST(? AS DATE) AS CHAR)), 'null'),
           ',"duration_measure":0}]') AS v`,
        [bankRef, bankRef, paymentId, paymentId, dlr],
      )
    )?.v,
  );

  // ── Totales de impuestos del documento ──────────────────────────────────
  const unico = (campo: string, codigo: string, nombre: string, pct: string) =>
    `(SELECT IF(t IS NULL, NULL, fn_dian_doc_tax_wrap('${codigo}', '${nombre}', t,
              fn_dian_doc_tax_single_obj('${codigo}', '${nombre}', '${pct}', t, b)))
        FROM (SELECT REPLACE(FORMAT(SUM(ABS(fee.${campo})), 2), ',', '') AS t,
                     REPLACE(FORMAT(SUM(ABS(fd.total_ht)), 2), ',', '') AS b
                FROM llx_facture_fourn_det fd
                LEFT JOIN llx_facture_fourn_det_extrafields fee ON fee.fk_object = fd.rowid
               WHERE fd.fk_facture_fourn = ? AND IFNULL(fee.${campo}, 0) > 0) x)`;
  const impuestos = await uno(
    s,
    `SELECT CONCAT_WS(',',
       (SELECT IF(j IS NULL, NULL, fn_dian_doc_tax_wrap('01', 'IVA', REPLACE(FORMAT(${dec}, 2), ',', ''), CAST(j AS CHAR)))
          FROM (SELECT JSON_OBJECTAGG(pct, JSON_OBJECT('tax_id','01','tax_name','IVA','percent',pct,'tax_amount',amt,'taxable_amount',base)) AS j
                  FROM (SELECT REPLACE(FORMAT(ABS(tva_tx),2),',','') AS pct,
                               REPLACE(FORMAT(SUM(ABS(tva)),2),',','') AS amt,
                               REPLACE(FORMAT(SUM(ABS(total_ht)),2),',','') AS base
                          FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? AND tva_tx >= 0
                         GROUP BY tva_tx) t) x),
       ${unico('impuesto_consumo', '04', 'INC', '8.00')},
       (SELECT IF(j IS NULL, NULL, fn_dian_doc_tax_wrap('22', 'INC Bolsas',
                 (SELECT REPLACE(FORMAT(SUM(ABS(total_localtax2)),2),',','') FROM llx_facture_fourn_det
                   WHERE fk_facture_fourn = ? AND IFNULL(total_localtax2,0) > 0), CAST(j AS CHAR)))
          FROM (SELECT JSON_OBJECTAGG(pct, JSON_OBJECT('tax_id','22','tax_name','INC Bolsas','percent',pct,'tax_amount',amt,'taxable_amount',base)) AS j
                  FROM (SELECT REPLACE(FORMAT(ABS(localtax2_tx),2),',','') AS pct,
                               REPLACE(FORMAT(SUM(ABS(total_localtax2)),2),',','') AS amt,
                               REPLACE(FORMAT(SUM(ABS(total_ht)),2),',','') AS base
                          FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? AND IFNULL(total_localtax2,0) > 0
                         GROUP BY localtax2_tx) t) x),
       ${unico('ibua', '34', 'IBUA', '20.00')},
       ${unico('icui', '35', 'ICUI', '20.00')},
       ${unico('icl', '32', 'ICL', '1.00')},
       ${unico('adv', '36', 'ADV', '25.00')},
       ${unico('otros_impuestos', 'ZZ', 'OTROS', '1.00')}) AS v`,
    [totalIva, id, id, id, id, id, id, id, id, id],
  );
  const docTaxes = txt(impuestos?.v) ?? '';

  // ── Registro de depuración (sin secretos) ───────────────────────────────
  await s.ejecutar(
    'INSERT INTO llx_facturacione_dian_debug_log (fk_factura, debug_data) VALUES (?, CAST(? AS JSON))',
    [
      id,
      JSON.stringify({
        origen: 'sp_pos_dian_armar_json_cuenta_cobro_interna (erp-node)',
        v_document_type: documentType,
        v_type_code: typeCode,
        v_resolucion: resolucion,
        v_prefijo: prefijo,
        v_resolution_id: idRes,
        v_software_id: softwareId,
        v_pin: pin === null ? null : OCULTO,
        v_security_code: securityCode === null ? null : OCULTO,
        v_cert: cert,
        v_pass_cert: passCert === null ? null : OCULTO,
        v_profile_execution_id: profile,
        v_customizacion_id: customizacion,
        v_periodo_inicio: periodoInicio,
        v_periodo_fin: periodoFin,
        v_cude: cude,
        v_ref: ref,
        v_id_dian: idDian,
        v_cant_lines: cantLines,
        v_origen_cufe: origenCufe,
        v_origen_id_dian: origenIdDian,
        v_issue_date: issueDate,
        v_issue_time: issueTime,
        v_customer_nit: customerNit,
        v_val_fac: valFac,
        v_val_tot: valTot,
        v_total_descuentos: totalDesc,
      }),
    ],
  );

  // ── JSON (los textos se citan con JSON_QUOTE en SQL, como el procedimiento) ──
  const j = await uno(
    s,
    `SELECT CONCAT(
       '{"dataFactura":{',
         '"salesperson":', JSON_QUOTE(?),
         ',"peso":', JSON_QUOTE(?),
         ',"medioPago":', JSON_QUOTE(IFNULL(?, '')),
         ',"contacto_nombre":', JSON_QUOTE(''),
         ',"contacto_direccion":', JSON_QUOTE(''),
         ',"config":{',
           '"resolution":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"start_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"end_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"prefix":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"from":', IFNULL(CAST(? AS CHAR), 'null'),
           ',"to":', IFNULL(CAST(? AS CHAR), 'null'),
           ',"nit_empresa":', CAST(? AS UNSIGNED),
           ',"dv_empresa":', CAST(? AS UNSIGNED),
           ',"software_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"pin":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"security_code":', JSON_QUOTE(?),
           ',"customizacion_id":', ?,
           ',"cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"pass_cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"profile_execution_id":', CAST(IFNULL(?, 0) AS UNSIGNED),
           ',"test_set_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"periodo_inicio":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"periodo_fin":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
         '}',
         ',"plazo":', ?,
         ',"fecha_vencimiento":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
         ',"qr":', JSON_QUOTE(?),
         ',"number":', JSON_QUOTE(?),
         ',"factura":', JSON_QUOTE(?),
         ',"cude":', JSON_QUOTE(?),
         IF(? = 2, CONCAT(',"cufe":', JSON_QUOTE(IFNULL(?, ''))), ''),
         ',"type_document":', JSON_QUOTE(?),
         ',"cant_lines":', ?,
         IF(? = 2, CONCAT(
           ',"nota_total":', IF(? < IFNULL(?, 0), 1, 2),
           ',"id_factura_dian":', JSON_QUOTE(IFNULL(?, '0')),
           ',"original_date":', JSON_QUOTE(IFNULL(NULLIF(?, ''), ?))
         ), ''),
         ',"date":', JSON_QUOTE(?),
         ',"time":', JSON_QUOTE(?),
         ',"company":{',
           '"tipo_persona":1,"name":', JSON_QUOTE(?),
           ',"zip":', JSON_QUOTE(?),
           ',"code_city":', JSON_QUOTE(?),
           ',"code_depto":', JSON_QUOTE(?),
           ',"city":', JSON_QUOTE(?),
           ',"depto":', JSON_QUOTE(?),
           ',"address":', JSON_QUOTE(?),
           ',"tel":', IFNULL(CAST(NULLIF(?, '') AS UNSIGNED), 'null'),
           ',"email":', JSON_QUOTE(?),
           ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
         '}',
         ',"customer":{',
           '"type_document":', IF(? = 'CC', 2, 1),
           ',"type_document_code":', IF(? <> 'CO', 50, IF(? = 'CC', 13, 31)),
           ',"document":', CAST(? AS UNSIGNED),
           ',"dv":', CAST(IFNULL(?, 0) AS UNSIGNED),
           ',"name":', JSON_QUOTE(?),
           ',"code_city":', JSON_QUOTE(IFNULL(?, '')),
           ',"code_depto":', JSON_QUOTE(IFNULL(?, '')),
           ',"city":', JSON_QUOTE(IFNULL(?, '')),
           ',"depto":', JSON_QUOTE(IFNULL(?, '')),
           ',"code_pais":', JSON_QUOTE(IFNULL(?, '')),
           ',"pais":', JSON_QUOTE(IFNULL(?, '')),
           ',"address":', JSON_QUOTE(IFNULL(?, '')),
           ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
           ',"tel":', JSON_QUOTE(IFNULL(?, '')),
           ',"email":', JSON_QUOTE(IFNULL(?, '')),
         '}',
         ',"payment_form":', ?,
         ',"legal_monetary_totals":{',
           '"line_extension_amount":', JSON_QUOTE(?),
           ',"tax_exclusive_amount":', JSON_QUOTE(?),
           ',"tax_inclusive_amount":', JSON_QUOTE(?),
           ',"allowance_total_amount":', JSON_QUOTE(REPLACE(FORMAT(${dec}, 2), ',', '')),
           ',"charge_total_amount":', IF(? = 2, JSON_QUOTE(REPLACE(FORMAT(${dec}, 2), ',', '')), '"0.00"'),
           ',"payable_amount":', JSON_QUOTE(?),
         '}',
         ',"invoice_lines":[', ?, ']',
         ',"tax_totals":[', ?, ']',
         ',"note":null',
       '}}') AS v`,
    [
      mysocName,
      peso,
      medioPago,
      resolucion,
      resolucion,
      fDesde,
      fDesde,
      fHasta,
      fHasta,
      prefijo,
      prefijo,
      de,
      a,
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
      profile,
      testSetId,
      testSetId,
      periodoInicio,
      periodoInicio,
      periodoFin,
      periodoFin,
      plazo,
      dlr,
      dlr,
      qr,
      numero,
      idDian,
      cude,
      type,
      origenCufe,
      typeCode,
      cantLines,
      type,
      cantLines,
      origenLineas,
      origenIdDian,
      origenFecha,
      issueDate,
      issueDate,
      issueTime,
      mysocName,
      mysocZip,
      txt(geoEmpresa?.code),
      txt(geoEmpresa?.code_depto),
      txt(geoEmpresa?.ciudad),
      txt(geoEmpresa?.depto),
      mysocAddress,
      mysocTel,
      mysocEmail,
      clasifEmpresa,
      clasifEmpresa,
      txt(cl?.siret),
      codePais,
      txt(cl?.siret),
      customerNit,
      customerDv,
      txt(cl?.nom),
      txt(geoCliente?.code),
      txt(geoCliente?.code_depto),
      customerCity,
      customerDepto,
      codePais,
      nombrePais,
      txt(cl?.address),
      txt(cl?.clasif),
      txt(cl?.clasif),
      txt(cl?.phone),
      txt(cl?.email),
      formaPago,
      valFac,
      valFac,
      valTot,
      totalDesc,
      type,
      totalDesc,
      valTot,
      allLines,
      docTaxes,
    ],
  );
  const json = txt(j?.v);

  // ── Transacción DIAN y consecutivo de la resolución ─────────────────────
  if (ex) {
    await s.ejecutar(
      `UPDATE llx_facturacione_config_cuenta_cobro_transaccion_dian
          SET cufe = ?, qr = ?, type_code = ?, remission_h = ?, remission_d = ?, json_dian = ?,
              id_dian = ?, estado = -1
        WHERE fk_factura = ?`,
      [cude, qr, documentType, issueTime, issueDate, json, idDian, id],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO llx_facturacione_config_cuenta_cobro_transaccion_dian
         (cufe, cude, zipkey, qr, fk_factura, type_code, remission_h, remission_d,
          json_dian, id_dian, estado, estado_descripcion, estado_mensaje)
       VALUES (?, NULL, '', ?, ?, ?, ?, ?, ?, ?, -1, 'sin enviar', 'sin enviar')`,
      [cude, qr, id, documentType, issueTime, issueDate, json, idDian],
    );
  }
  const vinculo = await uno(
    s,
    'SELECT 1 AS x FROM llx_facturacione_resolucion_cuenta_cobro_dian WHERE fk_facture = ? LIMIT 1',
    [id],
  );
  if (vinculo) {
    await s.ejecutar(
      'UPDATE llx_facturacione_resolucion_cuenta_cobro_dian SET estado = 1 WHERE fk_facture = ?',
      [id],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO llx_facturacione_resolucion_cuenta_cobro_dian
         (fk_config_resolution, fk_facture, fk_user, consecutivo, estado)
       VALUES (?, ?, ?, CAST(? AS UNSIGNED), 1)`,
      [idRes, id, o.idUsuario ?? 0, numero],
    );
  }

  return [
    1,
    o.nota
      ? 'Datos DIAN (nota credito de cuenta de cobro) armados correctamente'
      : 'Datos DIAN (cuenta de cobro) armados correctamente',
    cude,
    qr,
  ];
}
