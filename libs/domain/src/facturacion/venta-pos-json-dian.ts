import type { SesionLegado } from '@erp/database';
import { asignarResolucionFactura } from './venta-pos-pasos.js';

/**
 * JSON DIAN de una factura en TypeScript: port de sp_pos_dian_armar_json_factura_interna
 * (con sp_pos_dian_validar_documento y sp_pos_dian_calc_doc_tax_totals) y de
 * sp_pos_dian_sembrar_numeracion_local.
 *
 * Mismo método que las etapas de la venta nativa: la orquestación en TypeScript y cada cálculo
 * con la MISMA expresión SQL del procedimiento. Toda variable DECIMAL(24,8) del procedimiento pasa
 * por CAST(… AS DECIMAL(24,8)) al guardarse (si no, MySQL usaría DOUBLE y cambiarían redondeos,
 * FORMAT y el CUFE). Un SELECT … INTO sin filas conserva el valor anterior de la variable, como
 * en el procedimiento. Las funciones puras (getDVCompat, fn_dian_*, fn_pos_dian_line_ht_from_ttc,
 * fn_dolibarr_decrypt, fn_pos_tva_valida) se siguen llamando dentro del SQL en esta etapa.
 *
 * Corrige el procedimiento (S24): el registro de depuración (llx_facturacione_dian_debug_log)
 * guardaba en cada factura la clave técnica, el PIN del software y el código de seguridad; aquí
 * esos campos se guardan ocultos.
 *
 * Devuelve [status, message, cufe, qr] como los OUT del procedimiento.
 */

type Fila = Record<string, unknown>;
type Resultado = [number, string, string | null, string | null];

export const DEC = 'DECIMAL(24,8)';
export const dec = `CAST(? AS ${DEC})`;
const OCULTO = '*****';

export const txt = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
};
export const ent = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

export async function uno(
  s: SesionLegado,
  sql: string,
  p: unknown[] = [],
): Promise<Fila | undefined> {
  return (await s.filas(sql, p))[0];
}

/** Error SQL como lo deja el EXIT HANDLER del procedimiento. */
export function errorSql(error: unknown): string | null {
  const e = error as { sqlState?: string; sqlMessage?: string };
  if (e?.sqlState === undefined) return null;
  return `Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`.slice(0, 255);
}

/** sp_pos_dian_armar_json_factura_interna(p_id_factura, p_regenerar_cufe). */
export async function armarJsonFacturaDian(
  s: SesionLegado,
  idFactura: number,
  regenerarCufe: number,
): Promise<Resultado> {
  return conIntercalacionDeLaBase(s, async () => {
    try {
      return await armar(s, idFactura, regenerarCufe);
    } catch (error) {
      const m = errorSql(error);
      if (m === null) throw error;
      return [2, m, null, null];
    }
  });
}

/**
 * Corre el trabajo con la intercalación de la base (utf8mb4_general_ci): los valores que se pasan
 * hacen el papel de las variables del procedimiento, que la usan (las cadenas de la conexión
 * tienen otra y MySQL rechaza la mezcla, p. ej. en NULLIF). Al final restaura la de la sesión.
 */
export async function conIntercalacionDeLaBase<T>(
  s: SesionLegado,
  trabajo: () => Promise<T>,
): Promise<T> {
  const [c] = await s.filas(
    'SELECT @@character_set_connection AS cs, @@collation_connection AS co, @@collation_database AS db',
  );
  const db = txt(c?.db) ?? 'utf8mb4_general_ci';
  await s.ejecutar(
    `SET NAMES utf8mb4 COLLATE ${/^[a-z0-9_]+$/.test(db) ? db : 'utf8mb4_general_ci'}`,
  );
  try {
    return await trabajo();
  } finally {
    const cs = txt(c?.cs) ?? 'utf8mb4';
    const co = txt(c?.co) ?? 'utf8mb4_general_ci';
    if (/^[a-z0-9_]+$/.test(cs) && /^[a-z0-9_]+$/.test(co)) {
      await s.ejecutar(`SET NAMES ${cs} COLLATE ${co}`);
    }
  }
}

/** Constante en la entidad 1 (SELECT value INTO … WHERE name = ? AND entity = 1 LIMIT 1). */
/**
 * Varias constantes en una consulta (llx_const tiene clave única name + entity, así que es lo
 * mismo que leerlas una por una). Devuelve `constante(nombre)`: el valor, o null si no existe.
 */
async function constantesEnLote(s: SesionLegado, nombres: string[]) {
  const filas = await s.filas(
    `SELECT name, value FROM llx_const WHERE name IN (${nombres.map(() => '?').join(', ')}) AND entity = 1`,
    nombres,
  );
  const valores = new Map(filas.map((f) => [txt(f.name), txt(f.value)]));
  return (nombre: string): string | null => (valores.has(nombre) ? valores.get(nombre)! : null);
}

export async function constante(s: SesionLegado, nombre: string, previo: string | null = null) {
  const f = await uno(s, 'SELECT value FROM llx_const WHERE name = ? AND entity = 1 LIMIT 1', [
    nombre,
  ]);
  return f ? txt(f.value) : previo;
}

interface Resolucion {
  id: number | null;
  prefijo: string | null;
  resolucion: string | null;
  de: number | null;
  a: number | null;
  desde: string | null;
  hasta: string | null;
  clave: string | null;
}

async function armar(s: SesionLegado, id: number, regenerar: number): Promise<Resultado> {
  // ── Encabezado ──────────────────────────────────────────────────────────
  const f = await uno(
    s,
    `SELECT ref, fk_soc, fk_account, fk_cond_reglement, CAST(CAST(date_lim_reglement AS DATE) AS CHAR) AS dlr, type
       FROM llx_facture WHERE rowid = ?`,
    [id],
  );
  const ref = txt(f?.ref);
  if (ref === null) return [2, 'Factura no encontrada', null, null];
  if ((ent(f?.type) ?? 0) !== 0) {
    return [
      2,
      'El documento no es una factura estandar (type<>0), no se puede procesar en sp_pos_dian_armar_json_factura_interna',
      null,
      null,
    ];
  }
  const [prov] = await s.filas("SELECT ? LIKE '(PROV%' AS p", [ref]);
  if (Number(prov?.p)) {
    return [
      2,
      'La factura tiene una referencia provisional (PROV), no se puede enviar a la DIAN',
      null,
      null,
    ];
  }
  const fkSoc = f?.fk_soc ?? null;
  const fkAccount = f?.fk_account ?? null;
  const fkCond = f?.fk_cond_reglement ?? null;
  const dlr = txt(f?.dlr);

  const ex = await uno(s, 'SELECT tipo_fac FROM llx_facture_extrafields WHERE fk_object = ?', [id]);
  const tipoFac = ex ? txt(ex.tipo_fac) : null;
  if (tipoFac !== '1' && tipoFac !== '2') {
    return [2, 'tipo_fac debe ser 1 (Electronica) o 2 (POS) para enviar a la DIAN', null, null];
  }
  const electronica = tipoFac === '1';
  const campoCufe = electronica ? 'cufe' : 'cude';
  const documentType = electronica ? 'fv' : 'ds';
  const typeCode = electronica ? '01' : '20';
  const tablaTx = electronica
    ? 'llx_facturacione_config_factura_transaccion_dian'
    : 'llx_facturacione_config_factura_pos_transaccion_dian';
  const tablaRes = electronica
    ? 'llx_facturacione_config_invoice'
    : 'llx_facturacione_config_invoice_pos';
  const tablaResFac = electronica
    ? 'llx_facturacione_resolucion_factura_dian'
    : 'llx_facturacione_resolucion_factura_pos_dian';

  // Rendimiento: las 15 constantes del documento en una consulta (antes, una por una).
  const k = await constantesEnLote(s, [
    'CERTIFICADO_FILE',
    'CERTIFICADO_KEY',
    ...(electronica
      ? ['FACTURACIONE_MYPARAM1', 'FACTURACIONE_MYPARAM4', 'FACTURACIONE_MYPARAM3']
      : ['POS_IDSOFTWARE', 'POS_PIN']),
    electronica ? 'FACTURACIONE_MYPARAM5' : 'POS_ENTORNO',
    electronica ? 'FACTURACIONE_MYPARAM6' : 'POS_IDTEST',
    'MAIN_INFO_SOCIETE_NOM',
    'MAIN_INFO_SOCIETE_ZIP',
    'MAIN_INFO_SOCIETE_ADDRESS',
    'MAIN_INFO_SOCIETE_MAIL',
    'MAIN_INFO_SOCIETE_TEL',
    'MAIN_INFO_SIREN',
    'MAIN_INFO_CLAS_TRIBUTARIA',
  ]);
  const cert = k('CERTIFICADO_FILE');
  const passCertCifrada = k('CERTIFICADO_KEY');
  const passCert = txt((await uno(s, 'SELECT fn_dolibarr_decrypt(?) AS v', [passCertCifrada]))?.v);
  const softwareId = k(electronica ? 'FACTURACIONE_MYPARAM1' : 'POS_IDSOFTWARE');
  const pin = k(electronica ? 'FACTURACIONE_MYPARAM4' : 'POS_PIN');
  let technicalKey = electronica ? k('FACTURACIONE_MYPARAM3') : pin;
  const profileId = k(electronica ? 'FACTURACIONE_MYPARAM5' : 'POS_ENTORNO');
  const testSetId = k(electronica ? 'FACTURACIONE_MYPARAM6' : 'POS_IDTEST');

  // ── Resolución ──────────────────────────────────────────────────────────
  const res: Resolucion = {
    id: null,
    prefijo: null,
    resolucion: null,
    de: null,
    a: null,
    desde: null,
    hasta: null,
    clave: null,
  };
  /** SELECT … INTO de la resolución (sin filas: las variables quedan como estaban). */
  const leerResolucion = async () => {
    const e = await uno(s, 'SELECT idresolucion FROM llx_facture_extrafields WHERE fk_object = ?', [
      id,
    ]);
    const idRes = e ? e.idresolucion : null;
    const r = await uno(
      s,
      `SELECT rowid, prefijo, resolucion, de, a, CAST(fecha_desde AS CHAR) AS desde,
              CAST(fecha_hasta AS CHAR) AS hasta${electronica ? ', clave_tecnica' : ''}
         FROM ${tablaRes} WHERE rowid = ? AND estado = 1`,
      [idRes],
    );
    if (!r) return;
    res.id = ent(r.rowid);
    res.prefijo = txt(r.prefijo);
    res.resolucion = txt(r.resolucion);
    res.de = ent(r.de);
    res.a = ent(r.a);
    res.desde = txt(r.desde);
    res.hasta = txt(r.hasta);
    if (electronica) res.clave = txt(r.clave_tecnica);
  };
  await leerResolucion();
  let forzar = 0;
  const [coincide] = await s.filas("SELECT ? LIKE CONCAT(IFNULL(?, ''), '%') AS si", [
    ref,
    res.prefijo,
  ]);
  if (res.id === null || !Number(coincide?.si)) {
    await asignarResolucionFactura(s, id);
    await leerResolucion();
    forzar = 1;
  }
  if (electronica) {
    const k = await uno(s, "SELECT IFNULL(NULLIF(TRIM(?), ''), ?) AS k", [res.clave, technicalKey]);
    technicalKey = txt(k?.k);
  }

  // ── Transacción existente ───────────────────────────────────────────────
  const tx = await uno(
    s,
    `SELECT cufe, qr, CAST(remission_d AS CHAR) AS d, remission_h AS h, estado
       FROM ${tablaTx} WHERE fk_factura = ? LIMIT 1`,
    [id],
  );
  const existente = {
    cufe: tx ? txt(tx.cufe) : null,
    qr: tx ? txt(tx.qr) : null,
    fecha: tx ? txt(tx.d) : null,
    hora: tx ? txt(tx.h) : null,
    estado: tx ? txt(tx.estado) : null,
  };
  if (existente.estado === '1') {
    return [0, 'La factura ya fue validada por la DIAN, no se puede modificar', null, null];
  }
  const reusar =
    existente.cufe !== null && existente.cufe !== '' && !regenerar && forzar === 0 ? 1 : 0;

  const qrcodeUrl =
    profileId === '2'
      ? 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr'
      : 'https://catalogo-vpfe.dian.gov.co/document/searchqr';
  const idDian = txt(
    (
      await uno(
        s,
        "SELECT CONCAT(?, REGEXP_REPLACE(SUBSTRING(?, LENGTH(?) + 1), '[^0-9]', '')) AS v",
        [res.prefijo, ref, res.prefijo],
      )
    )?.v,
  );

  // ── Empresa y cliente ───────────────────────────────────────────────────
  const mysocName = k('MAIN_INFO_SOCIETE_NOM');
  const mysocZip = k('MAIN_INFO_SOCIETE_ZIP');
  // MAIN_INFO_SOCIETE_TOWN: el procedimiento la leía sin usarla.
  const mysocAddress = k('MAIN_INFO_SOCIETE_ADDRESS');
  const mysocEmail = k('MAIN_INFO_SOCIETE_MAIL');
  const mysocTel = k('MAIN_INFO_SOCIETE_TEL');
  const companyNit = k('MAIN_INFO_SIREN');
  const companyDv = txt((await uno(s, 'SELECT getDVCompat(?) AS v', [companyNit]))?.v);
  const geo = async (zip: string | null) =>
    uno(
      s,
      `SELECT code, depto, code_depto, ciudad FROM llx_c_ciudades_fe
        WHERE (code = ? OR zip = ?) AND active = 1 LIMIT 1`,
      [zip, zip],
    );
  const geoEmpresa = await geo(mysocZip);
  const clasifEmpresa = k('MAIN_INFO_CLAS_TRIBUTARIA');
  const cli = await uno(
    s,
    `SELECT siren, nom, email, phone, address, zip, town, siret, clasificacion_tributaria
       FROM llx_societe LEFT JOIN llx_societe_extrafields ON llx_societe_extrafields.fk_object = llx_societe.rowid
      WHERE llx_societe.rowid = ?`,
    [fkSoc],
  );
  const nitCli = await uno(s, "SELECT IFNULL(REGEXP_REPLACE(?, '[^0-9]', ''), '') AS nit", [
    cli ? txt(cli.siren) : null,
  ]);
  const customerNit = txt(nitCli?.nit) ?? '';
  const customerDv =
    customerNit !== '' ? txt((await uno(s, 'SELECT getDVCompat(?) AS v', [customerNit]))?.v) : '';
  const cliente = {
    name: cli ? txt(cli.nom) : null,
    email: cli ? txt(cli.email) : null,
    phone: cli ? txt(cli.phone) : null,
    address: cli ? txt(cli.address) : null,
    idprof2: cli ? txt(cli.siret) : null,
    clasif: cli ? txt(cli.clasificacion_tributaria) : null,
  };
  const geoCliente = await geo(cli ? txt(cli.zip) : null);

  // ── Fecha, totales y CUFE ───────────────────────────────────────────────
  const fh = await uno(
    s,
    "SELECT DATE_FORMAT(NOW(), '%Y-%m-%d') AS d, CONCAT(DATE_FORMAT(NOW(), '%H:%i:%s'), '-05:00') AS h",
  );
  const issueDate =
    reusar && existente.fecha !== null && existente.fecha !== '' ? existente.fecha : txt(fh?.d);
  const issueTime =
    reusar && existente.hora !== null && existente.hora !== '' ? existente.hora : txt(fh?.h);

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
  const totalExt = txt(tot?.ext);
  const totalIva = txt(tot?.iva);
  const totalOtras = txt(tot?.otras);
  const vals = await uno(
    s,
    `SELECT REPLACE(FORMAT(${dec}, 2), ',', '') AS fac,
            REPLACE(FORMAT(${dec} + ${dec} + ${dec}, 2), ',', '') AS tot`,
    [totalExt, totalExt, totalIva, totalOtras],
  );
  const valFac = txt(vals?.fac);
  const valTot = txt(vals?.tot);
  const valImp3 = '0.00';
  let valImp1: string | null = null;
  let valImp2: string | null = null;
  let cufe: string | null;
  let qr: string | null;
  if (reusar) {
    cufe = existente.cufe;
    qr = existente.qr;
  } else {
    valImp1 = txt((await uno(s, `SELECT REPLACE(FORMAT(${dec}, 2), ',', '') AS v`, [totalIva]))?.v);
    valImp2 = txt(
      (
        await uno(
          s,
          `SELECT REPLACE(FORMAT(IFNULL(SUM(ABS(fee.impuesto_consumo)), 0), 2), ',', '') AS v
             FROM llx_facturedet fd LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
            WHERE fd.fk_facture = ? AND IFNULL(fee.impuesto_consumo, 0) > 0`,
          [id],
        )
      )?.v,
    );
    const c = await uno(
      s,
      `SELECT SHA2(CONCAT(?, ?, ?, ?, '01', ?, '04', ?, '03', ?, ?, ?, ?, IFNULL(?, ''), IFNULL(?, '')), 384) AS v`,
      [
        idDian,
        issueDate,
        issueTime,
        valFac,
        valImp1,
        valImp2,
        valImp3,
        valTot,
        companyNit,
        customerNit,
        electronica ? technicalKey : pin,
        profileId,
      ],
    );
    cufe = txt(c?.v);
    qr = cufe === null ? null : `${qrcodeUrl}?documentkey=${cufe}`;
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

  // ── Validación previa ───────────────────────────────────────────────────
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
        `INSERT INTO ${tablaTx} (cufe, cude, qr, fk_factura, type_code, remission_h, remission_d,
           json_dian, id_dian, estado, estado_descripcion, estado_mensaje)
         VALUES (IFNULL(?, ''), NULL, IFNULL(?, ''), ?, ?, ?, ?, '{}', IFNULL(?, ''), '0', 'Validación previa', ?)`,
        [cufe, qr, id, documentType, issueTime, issueDate, idDian, validacion],
      );
    }
    return [2, validacion, null, null];
  }

  // ── Líneas ──────────────────────────────────────────────────────────────
  // Rendimiento (2026-11-30): las cuatro consultas encadenadas de cada línea y la suma del
  // descuento (5 sentencias por línea) van en UNA consulta para toda la factura. Cada nivel usa
  // la misma expresión y el mismo tipo que antes: los valores ya llegan con el CAST que les ponía
  // el parámetro (DECIMAL(24,8), DECIMAL(7,4), SIGNED), así que el resultado no cambia.
  const lineas = await s.filas(
    `SELECT CONCAT(
       '{"unit_code":"94","ref":', JSON_QUOTE(COALESCE(ref, '')),
       ',"qty":', JSON_QUOTE(COALESCE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR))), '0')),
       ',"qty_base":', JSON_QUOTE(COALESCE(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(qty AS CHAR))), '0')),
       ',"line_extension_amount":', COALESCE(CAST(a_ht AS CHAR) + 0, 0),
       ',"price_amount":', COALESCE(CAST(price AS CHAR) + 0, 0),
       ',"precio_total_base":', COALESCE(CAST(gross2 AS CHAR) + 0, 0),
       ',"precio_unitario_base":', JSON_QUOTE(COALESCE(REPLACE(FORMAT(sub2, 6), ',', ''), '0.00')),
       ',"discount_percent":', JSON_QUOTE(COALESCE(REPLACE(FORMAT(pct, 2), ',', ''), '0.00')),
       ',"discount_amount":', COALESCE(CAST(disc AS CHAR) + 0, 0),
       ',"description":', JSON_QUOTE(COALESCE(NULLIF(descr, ''), NULLIF(plabel, ''), ref, '')),
       ',"tax_totals":[', COALESCE(taxes, ''), ']',
       ',"barCode":', JSON_QUOTE(IFNULL((SELECT pb.barcode FROM llx_product_barcode pb
                                         LEFT JOIN llx_product p ON p.rowid = pb.fk_product
                                        WHERE p.ref = ref0 LIMIT 1), '')),
       ',"um":null}') AS json,
            CAST(SUM(IFNULL(disc, 0)) OVER () AS CHAR) AS total_desc
       FROM (SELECT b.*, CAST(ref AS CHAR(128)) AS ref0,
                    CONCAT_WS(',',
                      IF(tva_tx >= 0, fn_dian_tax_simple('01', 'IVA', REPLACE(FORMAT(ABS(tva_tx), 2), ',', ''), tva2, a_ht), NULL),
                      IF(inc > 0, fn_dian_tax_simple('04', 'INC', '8.00', inc, a_ht), NULL),
                      IF(lt2 > 0, fn_dian_tax_simple('22', 'INC Bolsas', REPLACE(FORMAT(ABS(lt2_tx), 2), ',', ''), lt2, a_ht), NULL),
                      IF(ibua > 0, fn_dian_tax_complex('34', 'IBUA', '20.00', ibua, a_ht), NULL),
                      IF(icui > 0, fn_dian_tax_simple('35', 'ICUI', '20.00', icui, a_ht), NULL),
                      IF(icl > 0, fn_dian_tax_complex('32', 'ICL', '1.00', icl, a_ht), NULL),
                      IF(adv > 0, fn_dian_tax_simple('36', 'ADV', '25.00', adv, a_ht), NULL),
                      IF(otros > 0, fn_dian_tax_simple('ZZ', 'OTROS', '1.00', otros, a_ht), NULL)) AS taxes
               FROM (SELECT a4.*,
                            CAST(IF(qty > 0, ROUND(gross2 / qty, 6), subprice) AS ${DEC}) AS sub2,
                            CAST(IF(qty > 0, ROUND(a_ht / qty, 6), 0) AS ${DEC}) AS price,
                            CAST(IF(disc <> 0 AND gross2 > 0, ROUND(disc / gross2 * 100, 2), 0) AS ${DEC}) AS pct
                       FROM (SELECT a3.*, CAST(IF(disc > 0, gross, a_ht) AS ${DEC}) AS gross2
                               FROM (SELECT a2.*,
                                            CAST(IF(tipo_desc = 1 OR remise > 0, GREATEST(ROUND(gross - a_ht, 2), 0), 0) AS ${DEC}) AS disc
                                       FROM (SELECT a1.*,
                                                    CAST(IF(tva_tx >= 0, ROUND(ttc - a_ht, 2), ROUND(tva, 2)) AS ${DEC}) AS tva2
                                               FROM (SELECT l.*, CAST(ROUND(subprice * qty, 2) AS ${DEC}) AS gross,
                                                            CAST(IF(tva_tx >= 0, fn_pos_dian_line_ht_from_ttc(ttc, tva_tx), ROUND(ht, 2)) AS ${DEC}) AS a_ht
                                                       FROM (SELECT IFNULL(p.ref, '') AS ref,
            fn_dian_detalle_linea(fd.description, fd.label, p.label,
              (SELECT f_ent.entity FROM llx_facture f_ent WHERE f_ent.rowid = fd.fk_facture)) AS descr,
            IFNULL(p.label, '') AS plabel,
            CAST(fd.qty AS ${DEC}) AS qty, CAST(ABS(fd.subprice) AS ${DEC}) AS subprice,
            CAST(ABS(fd.total_ht) AS ${DEC}) AS ht, CAST(ABS(fd.total_tva) AS ${DEC}) AS tva,
            CAST(ABS(fd.total_ttc) AS ${DEC}) AS ttc, CAST(fd.tva_tx AS DECIMAL(7,4)) AS tva_tx,
            CAST(IFNULL(fd.localtax2_tx, 0) AS DECIMAL(7,4)) AS lt2_tx,
            CAST(IFNULL(fd.total_localtax2, 0) AS ${DEC}) AS lt2,
            CAST(IFNULL(fee.ibua, 0) AS ${DEC}) AS ibua, CAST(IFNULL(fee.icl, 0) AS ${DEC}) AS icl,
            CAST(IFNULL(fee.adv, 0) AS ${DEC}) AS adv, CAST(IFNULL(fee.icui, 0) AS ${DEC}) AS icui,
            CAST(IFNULL(fee.impuesto_consumo, 0) AS ${DEC}) AS inc,
            CAST(IFNULL(fee.otros_impuestos, 0) AS ${DEC}) AS otros,
            CAST(IFNULL(fd.remise_percent, 0) AS DECIMAL(7,4)) AS remise,
            CAST(IFNULL(fee.tipo_descuento, 0) AS SIGNED) AS tipo_desc,
            CAST(IFNULL(fee.monto_descuento, 0) AS ${DEC}) AS monto_desc,
            fd.rang, fd.rowid
       FROM llx_facturedet fd
       LEFT JOIN llx_product p ON p.rowid = fd.fk_product
       LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
      WHERE fd.fk_facture = ? AND ROUND(fd.total_ttc, 2) <> 0) l) a1) a2) a3) a4) b) c
      ORDER BY rang, rowid`,
    [id],
  );
  // Suma secuencial "0 + d1 + d2…" del procedimiento: sin líneas queda '0'; con líneas, la suma
  // exacta en DECIMAL con 8 decimales (la de la ventana, con el mismo texto).
  const totalDescuentos = lineas.length === 0 ? '0' : (txt(lineas[0]?.total_desc) ?? '0');
  const partesLineas = lineas.map((l) => txt(l.json) ?? '');
  const allLines = partesLineas.join(',');
  const cantLines = partesLineas.length;

  // ── Pago, peso, contacto, turno ─────────────────────────────────────────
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
    `SELECT CONCAT('PESO MERCANCÍA <span style="color:red;">', REPLACE(FORMAT(g, 0), ',', '.'), ' (Gm)</span> más ',
                   '<span style="color:red;">', REPLACE(FORMAT(u, 0), ',', '.'), ' (Unidades)</span>') AS t
       FROM (SELECT
         CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'GRAMOS' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS g,
         CAST(IFNULL(SUM(CASE WHEN pe.unidad_peso = 'UNIDAD' AND pe.unidad_medida > 0 THEN pe.unidad_medida * fd.qty ELSE 0 END), 0) AS ${DEC}) AS u
         FROM llx_facturedet fd LEFT JOIN llx_product_extrafields pe ON pe.fk_object = fd.fk_product
        WHERE fd.fk_facture = ?) x`,
    [id],
  );
  const pesoTexto = txt(peso?.t);
  const ext = await uno(
    s,
    `SELECT CAST(NULLIF(contacto, '') AS UNSIGNED) AS contacto, metodoPago FROM llx_facture_extrafields WHERE fk_object = ?`,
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
  let turno: string | null = '';
  let caja: string | null = '';
  const tc = await uno(
    s,
    `SELECT COALESCE(CONCAT(t.hora_inicio, ' a ', t.hora_fin), '') AS turno, IFNULL(a.device_ape, '') AS caja
       FROM llx_integrospos_terminal_aperturacierre a
      INNER JOIN llx_facture_extrafields fe ON fe.fk_apertura = a.rowid
       LEFT JOIN llx_integrospos_turnos t ON t.rowid = a.fk_turno
      WHERE fe.fk_object = ? LIMIT 1`,
    [id],
  );
  if (tc) {
    turno = txt(tc.turno);
    caja = txt(tc.caja);
  }
  turno = turno ?? '';
  caja = caja ?? '';
  let bankRef: string | null = null;
  const br = await uno(s, 'SELECT ref FROM llx_bank_account WHERE rowid = ? LIMIT 1', [fkAccount]);
  if (br) bankRef = txt(br.ref);

  const columnas = await s.filas(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'llx_facture_extrafields' AND COLUMN_NAME IN ('orden_compra', 'retefuente', 'reteiva', 'reteica')`,
  );
  const hayCol = (c: string) => columnas.some((x) => txt(x.c)?.toLowerCase() === c);
  let ordenCompra: string | null = '';
  if (hayCol('orden_compra')) {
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

  // Nota de facturación: la del documento, la que dejó la venta en la sesión o la del datáfono.
  let notaFacturacion = txt(
    (
      await uno(
        s,
        "SELECT (SELECT NULLIF(TRIM(nota_facturacion), '') FROM llx_facture_extrafields WHERE fk_object = ? LIMIT 1) AS v",
        [id],
      )
    )?.v,
  );
  if (notaFacturacion === null) {
    const sesion = await uno(
      s,
      "SELECT NULLIF(TRIM(@pos_nota_facturacion), '') IS NOT NULL AS hay, TRIM(@pos_nota_facturacion) AS v",
    );
    if (Number(sesion?.hay)) {
      notaFacturacion = txt(sesion?.v);
      await s.ejecutar(
        'UPDATE llx_facture_extrafields SET nota_facturacion = ? WHERE fk_object = ?',
        [notaFacturacion, id],
      );
    }
  }
  if (notaFacturacion === null) {
    notaFacturacion = txt(
      (
        await uno(
          s,
          `SELECT NULLIF(GROUP_CONCAT(
                    CONCAT_WS(', ',
                      IF(t.franquicia <> '', CONCAT('Franquicia: ', t.franquicia), NULL),
                      IF(t.aprobacion <> '', CONCAT('Código de aprobación: ', t.aprobacion), NULL),
                      IF(t.tipo_cuenta <> '', CONCAT('Tipo de cuenta: ', t.tipo_cuenta), NULL),
                      CONCAT('Fecha de aprobación: ',
                        IF(t.fecha_trx REGEXP '^[0-9]{4}$',
                           CONCAT(YEAR(IFNULL(t.fecha_registro, NOW())), '-', LEFT(t.fecha_trx, 2), '-', RIGHT(t.fecha_trx, 2),
                                  IF(t.hora_trx REGEXP '^[0-9]{4}', CONCAT(' ', LEFT(t.hora_trx, 2), ':', SUBSTRING(t.hora_trx, 3, 2)), '')),
                           DATE_FORMAT(t.fecha_registro, '%Y-%m-%d %H:%i')))
                    ) ORDER BY t.rowid SEPARATOR ' | '), '') AS v
             FROM (
               SELECT d.rowid, d.fecha_registro,
                      TRIM(IFNULL(JSON_UNQUOTE(JSON_EXTRACT(d.response_datafono, '$.respuestaTransaccion.franquicia')), '')) AS franquicia,
                      TRIM(IFNULL(JSON_UNQUOTE(JSON_EXTRACT(d.response_datafono, '$.respuestaTransaccion.codigoDeAprobacion')), '')) AS aprobacion,
                      TRIM(IFNULL(JSON_UNQUOTE(JSON_EXTRACT(d.response_datafono, '$.respuestaTransaccion.tipoDeCuenta')), '')) AS tipo_cuenta,
                      TRIM(IFNULL(JSON_UNQUOTE(JSON_EXTRACT(d.response_datafono, '$.respuestaTransaccion.fechaTransaccion')), '')) AS fecha_trx,
                      TRIM(IFNULL(JSON_UNQUOTE(JSON_EXTRACT(d.response_datafono, '$.respuestaTransaccion.horaTransaccion')), '')) AS hora_trx
                 FROM llx_facture_transacciones_datafono d
                 JOIN llx_facture f ON f.rowid = ?
                 LEFT JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
                WHERE d.aprobado = 1 AND JSON_VALID(d.response_datafono)
                  AND (d.fk_facture = f.rowid OR (IFNULL(fe.ref_local, '') <> '' AND d.ref_local = fe.ref_local) OR d.ref_factura = f.ref)
             ) t`,
          [id],
        )
      )?.v,
    );
    if (notaFacturacion !== null) {
      await s.ejecutar(
        'UPDATE llx_facture_extrafields SET nota_facturacion = ? WHERE fk_object = ?',
        [notaFacturacion, id],
      );
    }
  }

  const paymentId = (plazo ?? 1) > 1 ? 2 : 1;
  // IF JSON_VALID(v_metodo_factura): el método principal y su código DIAN (el de mayor valor).
  let metodoPpal: unknown = null;
  let dianPos: string | null = null;
  const valido = await uno(s, 'SELECT JSON_VALID(?) AS v', [metodoFactura]);
  if (Number(valido?.v) === 1) {
    metodoPpal =
      (
        await uno(
          s,
          `SELECT (SELECT jt.id_metodo FROM JSON_TABLE(?, '$[*]' COLUMNS (
                     id_metodo INT PATH '$.idMetodo' NULL ON EMPTY NULL ON ERROR,
                     valor DECIMAL(24,8) PATH '$.valor' NULL ON EMPTY NULL ON ERROR)) jt
                   ORDER BY IFNULL(jt.valor, 0) DESC LIMIT 1) AS v`,
          [metodoFactura],
        )
      )?.v ?? null;
    dianPos = txt(
      (
        await uno(
          s,
          `SELECT CAST((SELECT UPPER(TRIM(jt.dian)) FROM JSON_TABLE(?, '$[*]' COLUMNS (
                     dian VARCHAR(10) PATH '$.dian' NULL ON EMPTY NULL ON ERROR,
                     valor DECIMAL(24,8) PATH '$.valor' NULL ON EMPTY NULL ON ERROR)) jt
                   ORDER BY IFNULL(jt.valor, 0) DESC LIMIT 1) AS CHAR(10)) AS v`,
          [metodoFactura],
        )
      )?.v,
    );
  }
  const pago = await uno(
    s,
    `SELECT CONCAT('[{"dian_code":', IF(c = 'ZZZ', '"ZZZ"', c), ',"dian_txt":',
              CASE c WHEN '1' THEN '"Instrumento no definido"' WHEN '10' THEN '"Efectivo"' WHEN '20' THEN '"Cheque"'
                     WHEN '42' THEN '"Consignación bancaria"' WHEN '45' THEN '"Transferencia Crédito Bancario"'
                     WHEN '46' THEN '"Transferencia Débito Interbancario"' WHEN '47' THEN '"Transferencia Débito Bancaria"'
                     WHEN '48' THEN '"Tarjeta Crédito"' WHEN '49' THEN '"Tarjeta Débito"' WHEN '71' THEN '"Bonos"'
                     WHEN '72' THEN '"Vales"' ELSE '"Otro"' END,
              ',"payment_id":', ?, ',"payment_due_date":', IF(? = 2, JSON_QUOTE(CAST(CAST(? AS DATE) AS CHAR)), 'null'),
              ',"duration_measure":0}]') AS t
       FROM (SELECT IF(c0 = 'ZZZ', 'ZZZ', CAST(CAST(c0 AS UNSIGNED) AS CHAR)) AS c
               FROM (SELECT IF(c1 = '0', 'ZZZ', c1) AS c0
                       FROM (SELECT CAST(CASE
                                WHEN pos REGEXP '^([0-9]{1,2}|ZZZ)$' THEN pos
                                WHEN cuenta REGEXP '^([0-9]{1,2}|ZZZ)$' THEN cuenta
                                ELSE CASE bref WHEN 'EFE' THEN '10' WHEN 'CB' THEN '48' WHEN 'TAR' THEN '49' WHEN 'VIR' THEN '47' ELSE 'ZZZ' END
                              END AS CHAR(10)) AS c1
                               FROM (SELECT CAST(? AS CHAR(10)) AS pos,
                                 CASE WHEN IFNULL(ppal, 0) > 0
                                        THEN (SELECT UPPER(TRIM(medio_pago_dian)) FROM llx_bank_account_extrafields WHERE fk_object = ppal LIMIT 1)
                                      WHEN IFNULL(cta, 0) > 0
                                        THEN (SELECT UPPER(TRIM(medio_pago_dian)) FROM llx_bank_account_extrafields WHERE fk_object = cta LIMIT 1)
                                 END AS cuenta,
                                 CASE WHEN IFNULL(ppal, 0) > 0 THEN (SELECT ref FROM llx_bank_account WHERE rowid = ppal LIMIT 1)
                                      ELSE bref0 END AS bref
                               FROM (SELECT CAST(? AS SIGNED) AS ppal, CAST(? AS SIGNED) AS cta, CAST(? AS CHAR(32)) AS bref0) b) a) z) y) x`,
    [paymentId, paymentId, dlr, dianPos, metodoPpal, fkAccount, bankRef],
  );
  const paymentForm = txt(pago?.t);

  const docTaxTotals = await calcDocTaxTotals(s, id, totalIva);

  await s.ejecutar(
    'INSERT INTO llx_facturacione_dian_debug_log (fk_factura, debug_data) VALUES (?, JSON_OBJECT(' +
      "'v_resolucion', ?, 'v_prefijo', ?, 'v_clave_tecnica', ?, 'v_technical_key', ?, 'v_profile_execution_id', ?, " +
      "'v_company_nit', ?, 'v_company_dv', ?, 'v_customer_nit', ?, 'v_cufe', ?, 'v_id_dian', ?, 'v_issue_date', ?, " +
      "'v_issue_time', ?, 'v_val_fac', ?, 'v_val_tot', ?, 'v_val_imp1', ?, 'v_val_imp2', ?, 'v_val_imp3', ?, " +
      `'v_cant_lines', ?, 'v_total_descuentos', ${dec}))`,
    [
      id,
      res.resolucion,
      res.prefijo,
      res.clave === null ? null : OCULTO,
      technicalKey === null ? null : OCULTO,
      profileId,
      companyNit,
      companyDv,
      customerNit,
      cufe,
      idDian,
      issueDate,
      issueTime,
      valFac,
      valTot,
      valImp1,
      valImp2,
      valImp3,
      cantLines,
      totalDescuentos,
    ],
  );

  // ── Observaciones y retenciones ─────────────────────────────────────────
  const obs = await uno(
    s,
    `SELECT CAST(ABS(IFNULL(f.total_ht, 0)) AS ${DEC}) AS base_ht, CAST(ABS(IFNULL(f.total_tva, 0)) AS ${DEC}) AS base_iva,
            CAST(ABS(IFNULL(f.total_ttc, 0)) AS ${DEC}) AS neto,
            CONCAT_WS('\n',
              IF(TRIM(IFNULL(f.ref_client, '')) <> '', CONCAT('Referencia cliente: ', TRIM(f.ref_client)), NULL),
              NULLIF(fn_dian_texto_plano(f.note_public), ''),
              NULLIF(fn_dian_texto_plano((SELECT c.value FROM llx_const c WHERE c.name = 'INVOICE_FREE_TEXT'
                                          AND c.entity IN (0, f.entity) ORDER BY c.entity DESC LIMIT 1)), '')) AS obs
       FROM llx_facture f WHERE f.rowid = ?`,
    [id],
  );
  let reteFte: string | null = '0';
  let reteIva: string | null = '0';
  let reteIca: string | null = '0';
  if (hayCol('retefuente') && hayCol('reteiva') && hayCol('reteica')) {
    const r = await uno(
      s,
      `SELECT CAST(ABS(IFNULL(retefuente, 0)) AS ${DEC}) AS f, CAST(ABS(IFNULL(reteiva, 0)) AS ${DEC}) AS i,
              CAST(ABS(IFNULL(reteica, 0)) AS ${DEC}) AS c
         FROM llx_facture_extrafields WHERE fk_object = ? LIMIT 1`,
      [id],
    );
    if (r) {
      reteFte = txt(r.f);
      reteIva = txt(r.i);
      reteIca = txt(r.c);
    }
  }
  const baseHt = obs ? txt(obs.base_ht) : '0';
  const baseIva = obs ? txt(obs.base_iva) : '0';
  const neto = obs ? txt(obs.neto) : '0';
  const observaciones = (obs ? txt(obs.obs) : null) ?? '';
  const ret = await uno(
    s,
    `SELECT CONCAT_WS(',',
       IF(fte > 0, JSON_OBJECT('tax_name', 'Retefuente',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(bht <> 0, ROUND(fte / bht * 100, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('false' AS JSON),
         'taxable_amount', CAST(CAST(ROUND(bht, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(fte, 2) AS DECIMAL(24,2)) AS CHAR)), NULL),
       IF(iva > 0, JSON_OBJECT('tax_name', 'ReteIVA',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(biva <> 0, ROUND(iva / biva * 100, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('false' AS JSON),
         'taxable_amount', CAST(CAST(ROUND(biva, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(iva, 2) AS DECIMAL(24,2)) AS CHAR)), NULL),
       IF(ica > 0, JSON_OBJECT('tax_name', 'ReteICA',
         'percent', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(IF(bht <> 0, ROUND(ica / bht * 1000, 2), 0) AS DECIMAL(24,2)) AS CHAR))),
         'per_mil', CAST('true' AS JSON),
         'taxable_amount', CAST(CAST(ROUND(bht, 2) AS DECIMAL(24,2)) AS CHAR),
         'tax_amount', CAST(CAST(ROUND(ica, 2) AS DECIMAL(24,2)) AS CHAR)), NULL)) AS t,
       CAST(CAST(ROUND(fte + iva + ica, 2) AS DECIMAL(24,2)) AS CHAR) AS total,
       CAST(CAST(ROUND(neto, 2) AS DECIMAL(24,2)) AS CHAR) AS neto
       FROM (SELECT ${dec} AS fte, ${dec} AS iva, ${dec} AS ica, ${dec} AS bht, ${dec} AS biva, ${dec} AS neto) v`,
    [reteFte ?? '0', reteIva ?? '0', reteIca ?? '0', baseHt, baseIva, neto ?? '0'],
  );
  const retencionesTxt = txt(ret?.t) ?? '';

  // ── JSON ────────────────────────────────────────────────────────────────
  const numero = txt(
    (
      await uno(s, "SELECT REGEXP_REPLACE(SUBSTRING(?, LENGTH(?) + 1), '[^0-9]', '') AS v", [
        ref,
        res.prefijo,
      ])
    )?.v,
  );
  const j = await uno(
    s,
    `SELECT
       COALESCE(CAST(? AS UNSIGNED), 0) AS nit_emp,
       COALESCE(CAST(? AS UNSIGNED), 0) AS dv_emp,
       CAST(IFNULL(?, 0) AS UNSIGNED) AS perfil,
       IFNULL(CAST(NULLIF(?, '') AS UNSIGNED), 'null') AS tel,
       COALESCE(CAST(? AS UNSIGNED), 0) AS nit_cli,
       CAST(IFNULL(?, 0) AS UNSIGNED) AS dv_cli,
       IF(JSON_VALID(?), IF(JSON_TYPE(?) = 'ARRAY', ?, '[]'), '[]') AS metodo,
       JSON_QUOTE(COALESCE(REPLACE(FORMAT(${dec}, 2), ',', ''), '0.00')) AS descuentos,
       CAST(? AS CHAR(10)) = 'CC' AS cc`,
    [
      companyNit,
      companyDv,
      profileId,
      mysocTel,
      customerNit,
      customerDv,
      metodoFactura,
      metodoFactura,
      metodoFactura,
      totalDescuentos,
      cliente.idprof2,
    ],
  );
  // v_customer_idprof2 = 'CC' en MySQL (sin distinguir mayúsculas ni espacios finales).
  const cc = Number(j?.cc) === 1;
  // Los textos se citan con JSON_QUOTE en SQL (como el procedimiento), no con JSON.stringify.
  const json = txt(
    (
      await uno(
        s,
        `SELECT CONCAT(
          '{"dataFactura":{',
            '"salesperson":', JSON_QUOTE(COALESCE(?, '')),
            ',"peso":', JSON_QUOTE(COALESCE(?, '')),
            ',"medioPago":', JSON_QUOTE(IFNULL(?, '')),
            ',"metodoFactura":', ?,
            ',"contacto_nombre":', JSON_QUOTE(COALESCE(?, '')),
            ',"contacto_direccion":', JSON_QUOTE(COALESCE(?, '')),
            ',"turno":', JSON_QUOTE(COALESCE(?, '')),
            ',"caja":', JSON_QUOTE(COALESCE(?, '')),
            ',"config":{',
              '"resolution":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"start_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"end_date":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"prefix":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"from":', IFNULL(CAST(? AS CHAR), 'null'),
              ',"to":', IFNULL(CAST(? AS CHAR), 'null'),
              ',"nit_empresa":', ?,
              ',"dv_empresa":', ?,
              ',"software_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"pin":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"security_code":', JSON_QUOTE(COALESCE(?, '')),
              ',"customizacion_id":10',
              ',"cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"pass_cert":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"profile_execution_id":', ?,
              ',"test_set_id":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"periodo_inicio":null,"periodo_fin":null}',
            ',"plazo":', ?,
            ',"fecha_vencimiento":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
            ',"qr":', JSON_QUOTE(CONCAT(?, '?documentkey=', COALESCE(?, ''))),
            ',"number":', JSON_QUOTE(COALESCE(?, '')),
            ',"factura":', JSON_QUOTE(COALESCE(?, '')),
            ',"', ?, '":', JSON_QUOTE(COALESCE(?, '')),
            ',"type_document":', JSON_QUOTE(?),
            ',"cant_lines":', ?,
            ',"date":', JSON_QUOTE(COALESCE(?, '')),
            ',"time":', JSON_QUOTE(COALESCE(?, '')),
            ',"company":{',
              '"tipo_persona":1,"name":', JSON_QUOTE(COALESCE(?, '')),
              ',"zip":', JSON_QUOTE(COALESCE(?, '')),
              ',"code_city":', JSON_QUOTE(COALESCE(?, '')),
              ',"code_depto":', JSON_QUOTE(COALESCE(?, '')),
              ',"city":', JSON_QUOTE(COALESCE(?, '')),
              ',"depto":', JSON_QUOTE(COALESCE(?, '')),
              ',"address":', JSON_QUOTE(COALESCE(?, '')),
              ',"tel":', ?,
              ',"email":', JSON_QUOTE(COALESCE(?, '')),
              ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
            '}',
            ',"customer":{',
              '"type_document":', ?,
              ',"type_document_code":', ?,
              ',"document":', ?,
              ',"dv":', ?,
              ',"name":', JSON_QUOTE(COALESCE(?, '')),
              ',"code_city":', JSON_QUOTE(IFNULL(?, '')),
              ',"code_depto":', JSON_QUOTE(IFNULL(?, '')),
              ',"city":', JSON_QUOTE(IFNULL(?, '')),
              ',"depto":', JSON_QUOTE(IFNULL(?, '')),
              ',"address":', JSON_QUOTE(IFNULL(?, '')),
              ',"clasificacion_tributaria":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
              ',"tel":', JSON_QUOTE(IFNULL(?, '')),
              ',"email":', JSON_QUOTE(IFNULL(?, '')),
            '}',
            ',"payment_form":', COALESCE(?, '[]'),
            ',"legal_monetary_totals":{',
              '"line_extension_amount":', JSON_QUOTE(COALESCE(?, '')),
              ',"tax_exclusive_amount":', JSON_QUOTE(COALESCE(?, '')),
              ',"tax_inclusive_amount":', JSON_QUOTE(COALESCE(?, '')),
              ',"allowance_total_amount":', ?,
              ',"charge_total_amount":"0.00"',
              ',"payable_amount":', JSON_QUOTE(COALESCE(?, '')),
            '}',
            ',"invoice_lines":[', ?, ']',
            ',"tax_totals":[', ?, ']',
            ',"note":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
            ',"notaFacturacion":', IF(? IS NULL, 'null', JSON_QUOTE(?)),
            ',"ordenCompra":', JSON_QUOTE(?),
            ',"observaciones":', JSON_QUOTE(?),
            ',"with_holding_tax_total":[', ?, ']',
            ',"total_retenciones":', JSON_QUOTE(?),
            ',"neto_a_pagar":', JSON_QUOTE(?),
          '}}') AS v`,
        [
          mysocName,
          pesoTexto,
          medioPago,
          txt(j?.metodo),
          contactoNombre,
          contactoDireccion,
          turno,
          caja,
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
          txt(j?.nit_emp),
          txt(j?.dv_emp),
          softwareId,
          softwareId,
          pin,
          pin,
          securityCode,
          cert,
          cert,
          passCert,
          passCert,
          txt(j?.perfil),
          testSetId,
          testSetId,
          plazo,
          dlr,
          dlr,
          qrcodeUrl,
          cufe,
          numero,
          idDian,
          campoCufe,
          cufe,
          typeCode,
          cantLines,
          issueDate,
          issueTime,
          mysocName,
          mysocZip,
          geoEmpresa ? txt(geoEmpresa.code) : null,
          geoEmpresa ? txt(geoEmpresa.code_depto) : null,
          geoEmpresa ? txt(geoEmpresa.ciudad) : null,
          geoEmpresa ? txt(geoEmpresa.depto) : null,
          mysocAddress,
          txt(j?.tel),
          mysocEmail,
          clasifEmpresa,
          clasifEmpresa,
          cc ? 2 : 1,
          cc ? 13 : 31,
          txt(j?.nit_cli),
          txt(j?.dv_cli),
          cliente.name,
          geoCliente ? txt(geoCliente.code) : null,
          geoCliente ? txt(geoCliente.code_depto) : null,
          geoCliente ? txt(geoCliente.ciudad) : null,
          geoCliente ? txt(geoCliente.depto) : null,
          cliente.address,
          cliente.clasif,
          cliente.clasif,
          cliente.phone,
          cliente.email,
          paymentForm,
          valFac,
          valFac,
          valTot,
          txt(j?.descuentos),
          valTot,
          allLines,
          docTaxTotals,
          notaFacturacion,
          notaFacturacion,
          notaFacturacion,
          notaFacturacion,
          ordenCompra,
          observaciones,
          retencionesTxt,
          txt(ret?.total),
          txt(ret?.neto),
        ],
      )
    )?.v,
  );

  await s.ejecutar(
    `INSERT INTO llx_facturacione_dian_debug_log (fk_factura, debug_data) VALUES (?, JSON_OBJECT(
       'origen', 'sp_pos_dian_armar_json_factura_interna: valores de json_dian (erp-node)',
       'json_dian_es_null', ? IS NULL,
       'v_cufe', ?, 'v_id_dian', ?, 'v_issue_date', ?, 'v_issue_time', ?, 'v_cant_lines', ?,
       'v_pin', ?, 'v_security_code', ?, 'v_pass_cert_es_null', ? IS NULL))`,
    [
      id,
      json,
      cufe,
      idDian,
      issueDate,
      issueTime,
      cantLines,
      pin === null ? null : OCULTO,
      securityCode === null ? null : OCULTO,
      passCert,
    ],
  );

  // ── Escrituras ──────────────────────────────────────────────────────────
  const hay = await uno(s, `SELECT 1 AS x FROM ${tablaTx} WHERE fk_factura = ?`, [id]);
  if (hay) {
    await s.ejecutar(
      `UPDATE ${tablaTx} SET cufe = ?, qr = ?, type_code = ?, remission_h = ?, remission_d = ?,
              json_dian = ?, id_dian = ?, estado = -1 WHERE fk_factura = ?`,
      [cufe, qr, documentType, issueTime, issueDate, json, idDian, id],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO ${tablaTx} (cufe, cude, qr, fk_factura, type_code, remission_h, remission_d,
         json_dian, id_dian, estado, estado_descripcion, estado_mensaje)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, -1, 'sin enviar', 'sin enviar')`,
      [cufe, qr, id, documentType, issueTime, issueDate, json, idDian],
    );
  }
  const hayRes = await uno(s, `SELECT 1 AS x FROM ${tablaResFac} WHERE fk_facture = ?`, [id]);
  if (hayRes) {
    await s.ejecutar(`UPDATE ${tablaResFac} SET estado = 1 WHERE fk_facture = ?`, [id]);
  } else {
    await s.ejecutar(
      `INSERT INTO ${tablaResFac} (fk_config_resolution, fk_facture, fk_user, consecutivo, estado)
       VALUES (?, ?, 0, CAST(REGEXP_REPLACE(SUBSTRING(?, LENGTH(?) + 1), '[^0-9]', '') AS UNSIGNED), 1)`,
      [res.id, id, ref, res.prefijo],
    );
  }
  return [1, 'Datos DIAN armados correctamente', cufe, qr];
}

/** sp_pos_dian_validar_documento: mensaje si el documento no se puede enviar; null si está bien. */
export async function validarDocumento(s: SesionLegado, id: number): Promise<string | null> {
  const a = await uno(
    s,
    `SELECT LEFT(CONCAT('Producto ', IFNULL(NULLIF(p.ref, ''), CONCAT('línea ', fd.rang)), ': IVA de ',
                        TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(CAST(fd.tva_tx AS DECIMAL(7,4)) AS CHAR))),
                        ' % no es una tarifa válida. No se envió a la DIAN'), 130) AS m
       FROM llx_facturedet fd LEFT JOIN llx_product p ON p.rowid = fd.fk_product
      WHERE fd.fk_facture = ? AND fn_pos_tva_valida(fd.tva_tx) = 0
      ORDER BY fd.rang, fd.rowid LIMIT 1`,
    [id],
  );
  if (a) return txt(a.m);
  const b = await uno(
    s,
    `SELECT LEFT(CONCAT('Producto ', r, ': IVA ', FORMAT(ltva, 2, 'es_ES'), ' no es el ',
                        TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(tx AS CHAR))), ' % de la base ',
                        FORMAT(lht, 2, 'es_ES'), '. No se envió a la DIAN'), 130) AS m
       FROM (SELECT IFNULL(NULLIF(p.ref, ''), CONCAT('línea ', fd.rang)) AS r, CAST(fd.tva_tx AS DECIMAL(7,4)) AS tx,
                    CAST(ABS(fd.total_ht) AS ${DEC}) AS lht, CAST(ABS(fd.total_tva) AS ${DEC}) AS ltva
               FROM llx_facturedet fd LEFT JOIN llx_product p ON p.rowid = fd.fk_product
              WHERE fd.fk_facture = ? AND fd.tva_tx >= 0
                AND ABS(ABS(fd.total_tva) - ABS(fd.total_ht) * fd.tva_tx / 100) > 1
              ORDER BY fd.rang, fd.rowid LIMIT 1) x`,
    [id],
  );
  if (b) return txt(b.m);
  const c = await uno(
    s,
    `SELECT IF(ABS(IFNULL(ht, 0) - lht) > 1 OR ABS(IFNULL(tva, 0) - ltva) > 1,
              LEFT(CONCAT('Totales (base ', FORMAT(IFNULL(ht, 0), 0, 'es_ES'), ', IVA ', FORMAT(IFNULL(tva, 0), 0, 'es_ES'),
                          ') distintos a las líneas (base ', FORMAT(lht, 0, 'es_ES'), ', IVA ', FORMAT(ltva, 0, 'es_ES'),
                          '). No se envió a la DIAN'), 130), NULL) AS m
       FROM (SELECT (SELECT CAST(ABS(IFNULL(f.total_ht, 0)) AS ${DEC}) FROM llx_facture f WHERE f.rowid = ?) AS ht,
                    (SELECT CAST(ABS(IFNULL(f.total_tva, 0)) AS ${DEC}) FROM llx_facture f WHERE f.rowid = ?) AS tva,
                    CAST((SELECT ABS(IFNULL(SUM(fd.total_ht), 0)) FROM llx_facturedet fd WHERE fd.fk_facture = ?) AS ${DEC}) AS lht,
                    CAST((SELECT ABS(IFNULL(SUM(fd.total_tva), 0)) FROM llx_facturedet fd WHERE fd.fk_facture = ?) AS ${DEC}) AS ltva) x`,
    [id, id, id, id],
  );
  return c ? txt(c.m) : null;
}

/** Impuestos que van por documento: suma por tipo y tarifa. */
const IMPUESTOS_DOC: Array<[string, string, string, string]> = [
  ['34', 'IBUA', '20.00', 'ibua'],
  ['35', 'ICUI', '20.00', 'icui'],
  ['32', 'ICL', '1.00', 'icl'],
  ['36', 'ADV', '25.00', 'adv'],
  ['ZZ', 'OTROS', '1.00', 'otros_impuestos'],
];

/** sp_pos_dian_calc_doc_tax_totals: tax_totals del documento (texto, sin corchetes). */
export async function calcDocTaxTotals(
  s: SesionLegado,
  id: number,
  totalIva: string | null,
): Promise<string> {
  const partes: string[] = [];
  const iva = await uno(
    s,
    `SELECT IF(taxes IS NULL, NULL,
              fn_dian_doc_tax_wrap('01', 'IVA', REPLACE(FORMAT(${dec}, 2), ',', ''), CAST(taxes AS CHAR))) AS t
       FROM (SELECT JSON_OBJECTAGG(pct, JSON_OBJECT('tax_id', '01', 'tax_name', 'IVA', 'percent', pct, 'tax_amount', amt, 'taxable_amount', base)) AS taxes
               FROM (SELECT REPLACE(FORMAT(ABS(fd.tva_tx), 2), ',', '') AS pct,
                            REPLACE(FORMAT(SUM(ROUND(ABS(fd.total_ttc) - fn_pos_dian_line_ht_from_ttc(fd.total_ttc, fd.tva_tx), 2)), 2), ',', '') AS amt,
                            REPLACE(FORMAT(SUM(fn_pos_dian_line_ht_from_ttc(fd.total_ttc, fd.tva_tx)), 2), ',', '') AS base
                       FROM llx_facturedet fd WHERE fd.fk_facture = ? AND fd.tva_tx >= 0
                      GROUP BY pct HAVING SUM(fn_pos_dian_line_ht_from_ttc(fd.total_ttc, fd.tva_tx)) <> 0) t) x`,
    [totalIva, id],
  );
  if (txt(iva?.t) !== null) partes.push(txt(iva?.t)!);
  const unico = async (code: string, nombre: string, pct: string, columna: string) => {
    const r = await uno(
      s,
      `SELECT IF(tot IS NULL, NULL, fn_dian_doc_tax_wrap(?, ?, tot, fn_dian_doc_tax_single_obj(?, ?, ?, tot, base))) AS t
         FROM (SELECT REPLACE(FORMAT(SUM(ABS(fee.${columna})), 2), ',', '') AS tot,
                      REPLACE(FORMAT(SUM(ABS(fd.total_ht)), 2), ',', '') AS base
                 FROM llx_facturedet fd LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
                WHERE fd.fk_facture = ? AND IFNULL(fee.${columna}, 0) > 0) x`,
      [code, nombre, code, nombre, pct, id],
    );
    if (txt(r?.t) !== null) partes.push(txt(r?.t)!);
  };
  await unico('04', 'INC', '8.00', 'impuesto_consumo');
  const bolsas = await uno(
    s,
    `SELECT IF(taxes IS NULL, NULL, fn_dian_doc_tax_wrap('22', 'INC Bolsas',
              (SELECT REPLACE(FORMAT(SUM(ABS(total_localtax2)), 2), ',', '') FROM llx_facturedet
                WHERE fk_facture = ? AND IFNULL(total_localtax2, 0) > 0), CAST(taxes AS CHAR))) AS t
       FROM (SELECT JSON_OBJECTAGG(pct, JSON_OBJECT('tax_id', '22', 'tax_name', 'INC Bolsas', 'percent', pct, 'tax_amount', amt, 'taxable_amount', base)) AS taxes
               FROM (SELECT REPLACE(FORMAT(ABS(localtax2_tx), 2), ',', '') AS pct,
                            REPLACE(FORMAT(SUM(ABS(total_localtax2)), 2), ',', '') AS amt,
                            REPLACE(FORMAT(SUM(ABS(total_ht)), 2), ',', '') AS base
                       FROM llx_facturedet WHERE fk_facture = ? AND IFNULL(total_localtax2, 0) > 0
                      GROUP BY pct) t) x`,
    [id, id],
  );
  if (txt(bolsas?.t) !== null) partes.push(txt(bolsas?.t)!);
  for (const [code, nombre, pct, columna] of IMPUESTOS_DOC) await unico(code, nombre, pct, columna);
  return partes.join(',');
}

/** sp_pos_dian_sembrar_numeracion_local: la transacción DIAN con el CUFE del POS (numeración local). */
export async function sembrarNumeracionLocal(
  s: SesionLegado,
  idFactura: number,
  tipoFac: unknown,
  local: unknown[],
): Promise<void> {
  await conIntercalacionDeLaBase(s, () => sembrar(s, idFactura, tipoFac, local));
}

async function sembrar(
  s: SesionLegado,
  idFactura: number,
  tipoFac: unknown,
  local: unknown[],
): Promise<void> {
  const [cufe, qr, fecha, num, consecutivo, resolucion, resolucionNumero, softwareId] = local;
  const tipo = txt(tipoFac);
  const v = await uno(
    s,
    `SELECT IFNULL(DATE(p), CURDATE()) AS d,
            IFNULL(CONCAT(DATE_FORMAT(p, '%H:%i:%s'), '-05:00'), CONCAT(DATE_FORMAT(NOW(), '%H:%i:%s'), '-05:00')) AS h
       FROM (SELECT CAST(STR_TO_DATE(REPLACE(IFNULL(?, ''), 'T', ' '), '%Y-%m-%d %H:%i:%s.%f') AS DATETIME(6)) AS p) x`,
    [fecha],
  );
  const typeCode = tipo === '1' ? 'fv' : 'ds';
  const tabla =
    tipo === '1'
      ? 'llx_facturacione_config_factura_transaccion_dian'
      : tipo === '2'
        ? 'llx_facturacione_config_factura_pos_transaccion_dian'
        : null;
  if (tabla) {
    const hay = await uno(s, `SELECT 1 AS x FROM ${tabla} WHERE fk_factura = ?`, [idFactura]);
    if (hay) {
      await s.ejecutar(
        `UPDATE ${tabla} SET cufe = ?, qr = ?, type_code = ?, remission_d = ?, remission_h = ?, json_dian = '{}',
                id_dian = ?, estado = -1 WHERE fk_factura = ?`,
        [cufe, qr, typeCode, v?.d, v?.h, num, idFactura],
      );
    } else {
      await s.ejecutar(
        `INSERT INTO ${tabla} (cufe, qr, fk_factura, type_code, remission_d, remission_h, json_dian, id_dian, estado,
           estado_descripcion, estado_mensaje)
         VALUES (?, ?, ?, ?, ?, ?, '{}', ?, -1, 'sin enviar (numeracion local)', 'sin enviar (numeracion local)')`,
        [cufe, qr, idFactura, typeCode, v?.d, v?.h, num],
      );
    }
  }
  await s.ejecutar(
    `INSERT INTO llx_facturacione_dian_debug_log (fk_factura, debug_data) VALUES (?, JSON_OBJECT(
       'origen', 'numeracion_local', 'numFacLocal', ?, 'consecutivoLocal', CAST(? AS SIGNED), 'resolucionLocal', ?,
       'resolucionNumeroLocal', ?, 'softwareIdLocal', ?, 'fechaFacturaLocal', ?))`,
    [idFactura, num, consecutivo, resolucion, resolucionNumero, softwareId, fecha],
  );
}
