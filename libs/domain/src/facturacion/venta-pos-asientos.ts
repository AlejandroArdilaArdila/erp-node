import type { SesionLegado } from '@erp/database';
import { conIntercalacionDeLaBase } from './venta-pos-json-dian.js';

/**
 * Asientos contables de una factura o nota crédito de cliente en TypeScript: port de
 * sp_pos_generar_asientos_contables (rama con SAVEPOINT, p_manage_transaction = 0, la que usa la
 * venta) y de sp_pos_asiento_retencion_cliente.
 *
 * Mismo método que el JSON DIAN (etapa 9): la orquestación en TypeScript y cada cálculo con la
 * misma expresión SQL y los mismos tipos (DECIMAL(24,8)); las tablas temporales del procedimiento
 * (tmp_asiento, tmp_lineas_plantilla, tmp_ret_lineas) se conservan porque sus acumulados con
 * ON DUPLICATE KEY / GROUP BY dan exactamente lo mismo. Un SELECT … INTO sin filas conserva el
 * valor anterior de la variable, como en el procedimiento.
 *
 * Debe llamarse dentro de una transacción abierta: si la configuración contable falla, deshace
 * solo lo contable (ROLLBACK TO SAVEPOINT), borra los asientos del documento y deja el motivo en
 * llx_facture_extrafields.error_contable. Devuelve [status, mensaje] como los OUT.
 *
 * Se conserva tal cual (decisión del equipo, B45): los asientos de venta usan como subcuenta el
 * código de PROVEEDOR del cliente (o '-1') y el diario "AC — Diario de compras".
 */

type Fila = Record<string, unknown>;
type Resultado = [number, string | null];

const DEC = 'DECIMAL(24,8)';
const dec = `CAST(? AS ${DEC})`;
const DIARIO = ['AC', 'Diario de compras - compras y devoluciones'] as const;

const txt = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
};
const ent = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** Igualdad de MySQL con PAD SPACE (los espacios finales no cuentan). */
const igualSql = (a: string | null, b: string) => a !== null && a.replace(/ +$/, '') === b;

async function uno(s: SesionLegado, sql: string, p: unknown[] = []): Promise<Fila | undefined> {
  return (await s.filas(sql, p))[0];
}

/** CONCAT de MySQL: NULL si alguna parte es NULL. */
function concat(...partes: Array<string | number | null>): string | null {
  return partes.some((p) => p === null) ? null : partes.map(String).join('');
}

/** Valor de una constante en la entidad 1 (sin fila: el valor anterior). */
async function constante(s: SesionLegado, expr: string, nombre: string, previo: unknown = null) {
  const f = await uno(
    s,
    `SELECT ${expr} AS v FROM llx_const WHERE name = ? AND entity = 1 LIMIT 1`,
    [nombre],
  );
  return f ? f.v : previo;
}

/** Fin anticipado: lo que hace el procedimiento antes de cada LEAVE proc_body. */
class FalloContable extends Error {
  constructor(readonly mensaje: string | null) {
    super(mensaje ?? 'fallo contable');
  }
}

/**
 * sp_pos_generar_asientos_contables(p_id_factura, p_descripcion, p_fk_user, p_es_nota_credito, 0).
 */
export async function generarAsientosContables(
  s: SesionLegado,
  idFactura: number,
  descripcion: string,
  usuario: unknown,
  esNotaCredito: number,
): Promise<Resultado> {
  return conIntercalacionDeLaBase(s, async () => {
    const docType = esNotaCredito === 1 ? 'credit_note_customer' : 'customer_invoice';
    await s.ejecutar('SAVEPOINT sp_asientos');
    try {
      await asientos(s, idFactura, descripcion, usuario, esNotaCredito === 1);
      await s.ejecutar('RELEASE SAVEPOINT sp_asientos');
      return [1, 'OK'];
    } catch (error) {
      let mensaje: string | null;
      if (error instanceof FalloContable) {
        mensaje = error.mensaje;
      } else {
        const e = error as { sqlState?: string; sqlMessage?: string };
        if (e?.sqlState === undefined) throw error;
        mensaje = `Error SQL: ${e.sqlMessage ?? ''}`;
      }
      if (mensaje !== null) mensaje = Array.from(mensaje).slice(0, 500).join('');
      await s.ejecutar('ROLLBACK TO SAVEPOINT sp_asientos');
      await s.ejecutar(
        'DELETE FROM llx_integros_accounting_bookkeeping WHERE doc_type = ? AND piece_num = ?',
        [docType, idFactura],
      );
      await s.ejecutar(
        `INSERT INTO llx_facture_extrafields (fk_object, error_contable) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE error_contable = VALUES(error_contable)`,
        [idFactura, mensaje],
      );
      return [2, mensaje];
    }
  });
}

async function asientos(
  s: SesionLegado,
  id: number,
  descripcion: string,
  usuario: unknown,
  esNc: boolean,
): Promise<void> {
  const fallar = (m: string | null) => {
    throw new FalloContable(m);
  };
  // ── Datos del documento ─────────────────────────────────────────────────
  const f = await uno(
    s,
    `SELECT f.ref, f.fk_soc, CAST(f.total_ttc AS ${DEC}) AS ttc, CAST(f.total_ht AS ${DEC}) AS ht,
            CAST(f.datef AS CHAR) AS datef, IFNULL(f.fk_account, 0) AS cta, IFNULL(f.fk_cond_reglement, 0) AS cond,
            CAST(fex.tipo_fac AS CHAR(10)) AS tipo_fac, fex.metodoPago AS metodo
       FROM llx_facture f LEFT JOIN llx_facture_extrafields fex ON fex.fk_object = f.rowid WHERE f.rowid = ?`,
    [id],
  );
  const ref = f ? txt(f.ref) : null;
  const fkSoc = f ? ent(f.fk_soc) : null;
  const ttc = f ? txt(f.ttc) : null;
  const ht = f ? txt(f.ht) : null;
  const datef = f ? txt(f.datef) : null;
  const fkAccount = f ? ent(f.cta) : null;
  const fkCond = f ? ent(f.cond) : null;
  const tipoFac = f ? txt(f.tipo_fac) : null;
  const metodo = f ? txt(f.metodo) : null;

  const soc = await uno(
    s,
    'SELECT code_client, code_fournisseur FROM llx_societe WHERE rowid = ?',
    [fkSoc],
  );
  const codeClient = soc ? txt(soc.code_client) : null;
  const codeFournisseur = soc ? txt(soc.code_fournisseur) : null;
  let tipoContrib: number | null = null;
  const tc = await uno(
    s,
    `SELECT CAST(NULLIF(NULLIF(clasificacion_tributaria, ''), '0') AS SIGNED) AS v
       FROM llx_societe_extrafields WHERE fk_object = ? LIMIT 1`,
    [fkSoc],
  );
  if (tc) tipoContrib = ent(tc.v);
  let nbjour: number | null = null;
  const nb = await uno(s, 'SELECT nbjour FROM llx_c_payment_term WHERE rowid = ?', [fkCond]);
  if (nb) nbjour = ent(nb.nbjour);
  const contadoBancoAuto = txt(
    await constante(s, 'CAST(value AS CHAR(50))', 'INTEGROS_CONTADO_BANCO_AUTO'),
  );
  const contabilizarBorrador = txt(
    await constante(s, 'CAST(value AS CHAR(50))', 'CONTABILIZAR_FACTURAS_BORRADOR'),
  );
  let centroCostos: number | null = null;
  const cc = await uno(
    s,
    `SELECT NULLIF(ee.fk_centro_costos, '') AS v FROM llx_stock_mouvement sm
      INNER JOIN llx_entrepot_extrafields ee ON ee.fk_object = sm.fk_entrepot
      WHERE sm.fk_origin = ? AND sm.origintype = 'facture' ORDER BY sm.rowid DESC LIMIT 1`,
    [id],
  );
  if (cc) centroCostos = ent(cc.v);
  const caja = await uno(
    s,
    `SELECT IF(IFNULL(CAST(? AS CHAR(50)), '0') = '1' AND ? > 0 AND ? IS NOT NULL AND ? <= 1, 1, 0) AS caja,
            CAST(? AS CHAR(10)) IN ('1', '2') OR (CAST(? AS CHAR(10)) = '3' AND IFNULL(CAST(? AS CHAR(50)), '0') = '1') AS contabiliza,
            IFNULL(?, '') <> '' AS hay_metodo`,
    [contadoBancoAuto, fkAccount, nbjour, nbjour, tipoFac, tipoFac, contabilizarBorrador, metodo],
  );
  const esCaja = Number(caja?.caja) === 1;
  const contabilizaTipo = Number(caja?.contabiliza) === 1;
  const hayMetodo = Number(caja?.hay_metodo) === 1;
  const tipoDoc = esNc ? 4 : 2;
  const docType = esNc ? 'credit_note_customer' : 'customer_invoice';

  if (tipoContrib === null) {
    fallar(
      concat(
        'El cliente de la factura [',
        ref,
        '] no cuenta con clasificación tributaria registrada.',
      ),
    );
  }

  // ── Autorretenciones ────────────────────────────────────────────────────
  let baseUvt = txt(
    await constante(s, `CAST(value AS ${DEC})`, 'MAIN_INFO_AUTORETENCION_BASE_UVT'),
  );
  baseUvt = baseUvt ?? '10';
  let aplicaBase = 1;
  const cond = await uno(
    s,
    `SELECT ${dec} > 0 AND IFNULL(CAST(? AS DATE), CURDATE()) >= '2026-10-01' AS si`,
    [baseUvt, datef],
  );
  if (Number(cond?.si) === 1) {
    const src = await uno(s, 'SELECT fk_facture_source FROM llx_facture WHERE rowid = ?', [id]);
    const fuente = src ? ent(src.fk_facture_source) : null;
    if (esNc && (fuente ?? 0) > 0) {
      const a = await uno(
        s,
        'SELECT IF(IFNULL(autorretencion, 0) > 0, 1, 0) AS v FROM llx_facture_extrafields WHERE fk_object = ?',
        [fuente],
      );
      if (a) aplicaBase = Number(a.v);
    } else {
      const u = await uno(
        s,
        `SELECT CAST(valor AS ${DEC}) AS v FROM llx_c_uvt WHERE active = 1 ORDER BY anio DESC LIMIT 1`,
      );
      const valorUvt = u ? txt(u.v) : null;
      if (valorUvt !== null) {
        const r = await uno(s, `SELECT IF(ABS(IFNULL(${dec}, 0)) >= ${dec} * ${dec}, 1, 0) AS v`, [
          ht,
          baseUvt,
          valorUvt,
        ]);
        aplicaBase = Number(r?.v);
      }
    }
  }
  let autorretencion = '0';
  let autorretefuente = '0';
  let autorreteica = '0';
  const pct = async (tabla: string, idTarifa: unknown) => {
    const p = await uno(s, `SELECT CAST(porcentaje AS ${DEC}) AS v FROM ${tabla} WHERE rowid = ?`, [
      idTarifa,
    ]);
    return p ? txt(p.v) : null;
  };
  const calc = async (expr: string, p: unknown[]) =>
    txt((await uno(s, `SELECT CAST(${expr} AS ${DEC}) AS v`, p))?.v) ?? '0';
  const idAutoret = ent(await constante(s, 'CAST(value AS SIGNED)', 'MAIN_INFO_AUTORETENCION'));
  if ((idAutoret ?? 0) > 0 && aplicaBase === 1) {
    const p = await pct('llx_c_tarifas_autoretencion', idAutoret);
    if (p !== null) autorretencion = await calc(`(IFNULL(${dec}, 0) * ${dec}) / 100`, [ht, p]);
  }
  const idAutorf = ent(await constante(s, 'CAST(value AS SIGNED)', 'MAIN_INFO_AUTORETEFUENTE'));
  if ((idAutorf ?? 0) > 0) {
    const p = await pct('llx_c_tarifas_autoretencion', idAutorf);
    if (p !== null) autorretefuente = await calc(`(IFNULL(${dec}, 0) * ${dec}) / 100`, [ht, p]);
  }
  const idAutoica = ent(await constante(s, 'CAST(value AS SIGNED)', 'MAIN_INFO_AUTORETEICA'));
  if ((idAutoica ?? 0) > 0) {
    const p = await pct('llx_c_tarifas_autoretencion_ica', idAutoica);
    if (p !== null) autorreteica = await calc(`IFNULL(${dec}, 0) * ${dec}`, [ht, p]);
  }
  await s.ejecutar(
    `UPDATE llx_facture_extrafields SET autorretencion = ${dec}, autorretefuente = ${dec}, autorreteica = ${dec}
      WHERE fk_object = ?`,
    [autorretencion, autorretefuente, autorreteica, id],
  );
  await s.ejecutar(
    'DELETE FROM llx_integros_accounting_bookkeeping WHERE doc_type = ? AND piece_num = ?',
    [docType, id],
  );

  // ── Tablas de trabajo (las mismas del procedimiento) ────────────────────
  await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_asiento');
  await s.ejecutar(
    `CREATE TEMPORARY TABLE tmp_asiento (cuenta VARCHAR(32), naturaleza CHAR(1), nombre VARCHAR(255),
       valor DECIMAL(24,8) DEFAULT 0, base DECIMAL(24,8) DEFAULT 0, fk_centro_costos INT DEFAULT NULL,
       PRIMARY KEY (cuenta, naturaleza))`,
  );
  await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_lineas_plantilla');
  await s.ejecutar(
    `CREATE TEMPORARY TABLE tmp_lineas_plantilla (total_ht DECIMAL(24,8), total_tva DECIMAL(24,8),
       qty DECIMAL(24,8), buy_price_ht DECIMAL(24,8), fk_plantilla_efectiva INT, ibua DECIMAL(24,8),
       icl DECIMAL(24,8), adv DECIMAL(24,8), icui DECIMAL(24,8), impuesto_consumo DECIMAL(24,8),
       otros_impuestos DECIMAL(24,8), product_label VARCHAR(255), fd_rowid INT, retefuente DECIMAL(24,8),
       ica DECIMAL(24,8), reteiva DECIMAL(24,8))`,
  );
  await s.ejecutar(
    `INSERT INTO tmp_lineas_plantilla
     SELECT fd.total_ht, fd.total_tva, fd.qty, IFNULL(fd.buy_price_ht, 0),
            IF(? = 1, CAST(NULLIF(pe.fk_plantilla_contable, '') AS UNSIGNED),
               COALESCE(NULLIF(fde.fk_plantilla_contable, 0), CAST(NULLIF(pe.fk_plantilla_contable, '') AS UNSIGNED))),
            IFNULL(fee.ibua, 0), IFNULL(fee.icl, 0), IFNULL(fee.adv, 0), IFNULL(fee.icui, 0),
            IFNULL(fee.impuesto_consumo, 0), IFNULL(fee.otros_impuestos, 0), IFNULL(p.label, ''), fd.rowid,
            IFNULL(fee.retefuente, 0), IFNULL(fee.ica, 0), IFNULL(fee.reteiva, 0)
       FROM llx_facturedet fd
       LEFT JOIN llx_product p ON p.rowid = fd.fk_product
       LEFT JOIN llx_product_extrafields pe ON pe.fk_object = p.rowid
       LEFT JOIN llx_facturedet_extrafields fde ON fde.fk_object = fd.rowid
       LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
      WHERE fd.fk_facture = ?`,
    [esNc ? 1 : 0, id],
  );
  let productLabel: string | null = null;
  if (!esNc) {
    const pl = await uno(
      s,
      'SELECT product_label FROM tmp_lineas_plantilla WHERE IFNULL(fk_plantilla_efectiva, 0) = 0 LIMIT 1',
    );
    if (pl) productLabel = txt(pl.product_label);
    if (productLabel !== null) {
      fallar(
        concat('El producto [', productLabel, '], no cuenta con plantilla contable asociada.'),
      );
    }
  }
  await s.ejecutar(
    `INSERT INTO tmp_asiento (cuenta, naturaleza, nombre, valor, base, fk_centro_costos)
     SELECT pc.cuenta, pc.naturaleza, cc.nombre,
            SUM(CASE cc.fk_grupo_cuenta WHEN 4 THEN ABS(t.total_tva) WHEN 5 THEN ABS(t.total_ht) WHEN 22 THEN t.qty * t.buy_price_ht
                WHEN 17 THEN ABS(t.ibua) WHEN 18 THEN ABS(t.icl) WHEN 19 THEN ABS(t.adv) WHEN 16 THEN ABS(t.icui)
                WHEN 6 THEN ABS(t.impuesto_consumo) WHEN 20 THEN ABS(t.otros_impuestos) ELSE 0 END) AS valor,
            SUM(CASE cc.fk_grupo_cuenta WHEN 4 THEN ABS(t.total_ht) WHEN 17 THEN ABS(t.total_ht) WHEN 18 THEN ABS(t.total_ht)
                WHEN 19 THEN ABS(t.total_ht) WHEN 16 THEN ABS(t.total_ht) WHEN 6 THEN ABS(t.total_ht) WHEN 20 THEN ABS(t.total_ht)
                ELSE 0 END) AS base,
            IF(cc.fk_grupo_cuenta = 22, CAST(? AS SIGNED), NULL) AS fk_centro_costos
       FROM tmp_lineas_plantilla t
       JOIN llx_integros_plantillas_contables_cuentas pc ON pc.fk_plantilla = t.fk_plantilla_efectiva
        AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ?
       LEFT JOIN llx_cuentas_contables cc ON pc.cuenta = cc.codigo
      WHERE IFNULL(t.fk_plantilla_efectiva, 0) <> 0 AND cc.fk_grupo_cuenta IN (4, 5, 6, 16, 17, 18, 19, 20, 22)
      GROUP BY pc.cuenta, pc.naturaleza, cc.nombre, cc.fk_grupo_cuenta
     ON DUPLICATE KEY UPDATE valor = valor + VALUES(valor), base = base + VALUES(base),
        fk_centro_costos = COALESCE(VALUES(fk_centro_costos), fk_centro_costos)`,
    [centroCostos, tipoDoc, tipoContrib],
  );

  // ── Plantilla incompleta ────────────────────────────────────────────────
  const mot = await uno(
    s,
    `SELECT t.product_label AS pl, IFNULL(pl.ref, CONCAT('id ', t.fk_plantilla_efectiva)) AS ref,
            CASE
              WHEN NOT EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas pc WHERE pc.fk_plantilla = t.fk_plantilla_efectiva
                               AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ?) THEN 1
              WHEN ABS(IFNULL(t.total_ht, 0)) > 0
                AND NOT EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas pc JOIN llx_cuentas_contables cc ON cc.codigo = pc.cuenta
                                WHERE pc.fk_plantilla = t.fk_plantilla_efectiva AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ? AND cc.fk_grupo_cuenta = 5)
                AND EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas pc JOIN llx_cuentas_contables cc ON cc.codigo = pc.cuenta
                            WHERE pc.fk_plantilla = t.fk_plantilla_efectiva AND pc.tipo_doc = ? AND cc.fk_grupo_cuenta = 5) THEN 2
              WHEN ABS(IFNULL(t.total_tva, 0)) > 0
                AND NOT EXISTS (SELECT 1 FROM llx_integros_plantillas_contables_cuentas pc JOIN llx_cuentas_contables cc ON cc.codigo = pc.cuenta
                                WHERE pc.fk_plantilla = t.fk_plantilla_efectiva AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ? AND cc.fk_grupo_cuenta = 4) THEN 3
              ELSE 0
            END AS motivo
       FROM tmp_lineas_plantilla t LEFT JOIN llx_integros_plantillas_contables pl ON pl.rowid = t.fk_plantilla_efectiva
      WHERE IFNULL(t.fk_plantilla_efectiva, 0) <> 0 AND (ABS(IFNULL(t.total_ht, 0)) > 0 OR ABS(IFNULL(t.total_tva, 0)) > 0)
     HAVING motivo > 0 ORDER BY motivo LIMIT 1`,
    [tipoDoc, tipoContrib, tipoDoc, tipoContrib, tipoDoc, tipoDoc, tipoContrib],
  );
  if (mot && (ent(mot.motivo) ?? 0) > 0) {
    const m = ent(mot.motivo);
    fallar(
      concat(
        'La plantilla contable [',
        txt(mot.ref),
        '] del producto [',
        txt(mot.pl),
        '] no tiene ',
        m === 1 ? 'cuentas' : m === 2 ? 'cuenta de ingreso' : 'cuenta de IVA',
        ' para la clasificación tributaria [',
        tipoContrib,
        '] del cliente en ',
        esNc ? 'nota crédito' : 'factura de venta',
        '.',
      ),
    );
  }
  const sinCuentas = await uno(
    s,
    `SELECT EXISTS (SELECT 1 FROM tmp_lineas_plantilla WHERE IFNULL(fk_plantilla_efectiva, 0) <> 0
                      AND (ABS(IFNULL(total_ht, 0)) > 0 OR ABS(IFNULL(total_tva, 0)) > 0))
            AND NOT EXISTS (SELECT 1 FROM tmp_asiento WHERE valor > 0) AS si`,
  );
  if (Number(sinCuentas?.si) === 1) {
    fallar(
      concat(
        'La plantilla contable no tiene cuentas para la clasificación tributaria [',
        tipoContrib,
        '] del cliente (tipo_doc ',
        tipoDoc,
        ').',
      ),
    );
  }

  // ── Retenciones del cliente ─────────────────────────────────────────────
  let rf = '0';
  let ica = '0';
  let iva = '0';
  const ret = await uno(
    s,
    `SELECT CAST(ABS(IFNULL(retefuente, 0)) AS ${DEC}) AS rf, CAST(ABS(IFNULL(reteica, 0)) AS ${DEC}) AS ica,
            CAST(ABS(IFNULL(reteiva, 0)) AS ${DEC}) AS iva FROM llx_facture_extrafields WHERE fk_object = ?`,
    [id],
  );
  if (ret) {
    rf = txt(ret.rf) ?? '0';
    ica = txt(ret.ica) ?? '0';
    iva = txt(ret.iva) ?? '0';
  }
  const lin = await uno(
    s,
    `SELECT CAST(IFNULL(SUM(ABS(retefuente)), 0) AS ${DEC}) AS rf, CAST(IFNULL(SUM(ABS(ica)), 0) AS ${DEC}) AS ica,
            CAST(IFNULL(SUM(ABS(reteiva)), 0) AS ${DEC}) AS iva
       FROM tmp_lineas_plantilla WHERE IFNULL(fk_plantilla_efectiva, 0) <> 0`,
  );
  const cero = async (v: string) => Number((await uno(s, `SELECT ${dec} = 0 AS z`, [v]))?.z) === 1;
  if (await cero(rf)) rf = txt(lin?.rf) ?? '0';
  if (await cero(ica)) ica = txt(lin?.ica) ?? '0';
  if (await cero(iva)) iva = txt(lin?.iva) ?? '0';
  const tot = await uno(
    s,
    `SELECT ret, neto, ret > 0 AND neto <= 0 AS mayor,
            CONCAT('Las retenciones de [', ?, '] (', ROUND(ret), ') son iguales o mayores al total (',
                   ROUND(ABS(IFNULL(ttc, 0))), ').') AS msg
       FROM (SELECT ret, CAST(ABS(IFNULL(ttc, 0)) - ret AS ${DEC}) AS neto, ttc
               FROM (SELECT CAST(${dec} + ${dec} + ${dec} AS ${DEC}) AS ret, ${dec} AS ttc) a) b`,
    [ref, rf, ica, iva, ttc],
  );
  const retTotal = txt(tot?.ret) ?? '0';
  const neto = txt(tot?.neto) ?? '0';
  if (Number(tot?.mayor) === 1) fallar(txt(tot?.msg));
  let cuentaIca: string | null = null;
  let nombreIca: string | null = null;
  const ci = await uno(
    s,
    `SELECT NULLIF(TRIM(rc.cuenta_contable), '') AS c, cc.nombre AS n
       FROM llx_facture_extrafields fex JOIN llx_c_reteica_ciudad rc ON rc.rowid = fex.fk_reteica_ciudad
       LEFT JOIN llx_cuentas_contables cc ON cc.codigo = rc.cuenta_contable
      WHERE fex.fk_object = ? LIMIT 1`,
    [id],
  );
  if (ci) {
    cuentaIca = txt(ci.c);
    nombreIca = txt(ci.n);
  }
  let grupoSinCuenta = 0;
  if (await asientoRetencion(s, 11, tipoDoc, tipoContrib, rf, null, null)) grupoSinCuenta = 11;
  if (
    (await asientoRetencion(s, 9, tipoDoc, tipoContrib, ica, cuentaIca, nombreIca)) &&
    !grupoSinCuenta
  )
    grupoSinCuenta = 9;
  if ((await asientoRetencion(s, 10, tipoDoc, tipoContrib, iva, null, null)) && !grupoSinCuenta)
    grupoSinCuenta = 10;
  if (grupoSinCuenta > 0) {
    fallar(
      concat(
        'La plantilla contable no tiene cuenta de ',
        grupoSinCuenta === 11 ? 'Retefuente' : grupoSinCuenta === 9 ? 'ReteICA' : 'ReteIVA',
        ' para la clasificación tributaria [',
        tipoContrib,
        '] del cliente en ',
        esNc ? 'nota crédito' : 'factura de venta',
        ' y [',
        ref,
        '] tiene esa retención.',
      ),
    );
  }

  // ── Cartera, autorretenciones y registro ────────────────────────────────
  if (!esCaja) {
    await s.ejecutar(
      `INSERT INTO tmp_asiento (cuenta, naturaleza, nombre, valor)
       SELECT DISTINCT pc.cuenta, pc.naturaleza, cc.nombre, ${dec}
         FROM tmp_lineas_plantilla t
         JOIN llx_integros_plantillas_contables_cuentas pc ON pc.fk_plantilla = t.fk_plantilla_efectiva
          AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ?
         LEFT JOIN llx_cuentas_contables cc ON pc.cuenta = cc.codigo
        WHERE IFNULL(t.fk_plantilla_efectiva, 0) <> 0 AND cc.fk_grupo_cuenta = 12
       ON DUPLICATE KEY UPDATE valor = ${dec}`,
      [neto, tipoDoc, tipoContrib, neto],
    );
  }
  const ba = await uno(
    s,
    `SELECT CAST(ABS(IFNULL(SUM(total_ht), 0)) AS ${DEC}) AS v FROM llx_facturedet WHERE fk_facture = ?`,
    [id],
  );
  const baseAutorret = ba ? txt(ba.v) : '0';
  await s.ejecutar(
    `INSERT INTO tmp_asiento (cuenta, naturaleza, nombre, valor, base)
     SELECT pc.cuenta, pc.naturaleza, cc.nombre,
            CASE cc.concepto_autorretencion WHEN 1 THEN ABS(${dec}) WHEN 2 THEN ABS(${dec}) WHEN 3 THEN ABS(${dec}) ELSE 0 END AS valor,
            ${dec} AS base
       FROM tmp_lineas_plantilla t
       JOIN llx_integros_plantillas_contables_cuentas pc ON pc.fk_plantilla = t.fk_plantilla_efectiva
        AND pc.tipo_doc = ? AND pc.tipo_contribuyente = ?
       LEFT JOIN llx_cuentas_contables cc ON pc.cuenta = cc.codigo
      WHERE IFNULL(t.fk_plantilla_efectiva, 0) <> 0 AND cc.fk_grupo_cuenta IN (13, 14)
      GROUP BY pc.cuenta, pc.naturaleza, cc.nombre, cc.concepto_autorretencion
     ON DUPLICATE KEY UPDATE valor = VALUES(valor), base = VALUES(base)`,
    [autorretefuente, autorreteica, autorretencion, baseAutorret, tipoDoc, tipoContrib],
  );
  await s.ejecutar(
    `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc, fk_docdet,
       tipo_tercero, fk_tercero, thirdparty_code, subledger_account, numero_compte, label_compte, label_operation, base,
       debit, credit, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user, code_journal, journal_label,
       fk_centro_costos)
     SELECT 1, ?, IFNULL(CAST(? AS DATE), CURDATE()), ?, ?, ?, 0, 2, ?, '0', IFNULL(?, '-1'), IFNULL(cuenta, '000000'),
            IFNULL(nombre, 'SIN CUENTA'), ?, base, IF(naturaleza = 'D', valor, 0), IF(naturaleza = 'C', valor, 0), naturaleza,
            NOW(), CAST(? AS SIGNED), NOW(), NOW(), CAST(? AS SIGNED), ?, ?, fk_centro_costos
       FROM tmp_asiento WHERE valor > 0`,
    [id, datef, docType, ref, id, fkSoc, codeFournisseur, descripcion, usuario, usuario, ...DIARIO],
  );

  /** Fila de pago o cartera en el libro (los VALUES del procedimiento). */
  const registrar = async (
    tipo: string,
    cuenta: string | null,
    nombre: string | null,
    debito: string,
    credito: string,
    sens: 'D' | 'C',
    amarre: boolean,
  ) => {
    await s.ejecutar(
      `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
         ${amarre ? 'doc_amarre_ref, doc_amarre_type, ' : ''}fk_docdet, tipo_tercero, fk_tercero, thirdparty_code,
         subledger_account, numero_compte, label_compte, label_operation, base, debit, credit, sens, date_lim_reglement,
         fk_user_author, date_creation, tms, fk_user, code_journal, journal_label)
       VALUES (1, ?, IFNULL(CAST(? AS DATE), CURDATE()), ?, ?, ?, ${amarre ? '?, ?, ' : ''}0, 2, ?, '0', IFNULL(?, ''),
               ?, ?, ?, 0, ${dec}, ${dec}, ?, NOW(), CAST(? AS SIGNED), NOW(), NOW(), CAST(? AS SIGNED), ?, ?)`,
      [
        id,
        datef,
        tipo,
        ref,
        id,
        ...(amarre ? [ref, tipo] : []),
        fkSoc,
        codeClient,
        cuenta,
        nombre,
        descripcion,
        debito,
        credito,
        sens,
        usuario,
        usuario,
        ...DIARIO,
      ],
    );
  };
  const sumar = async (a: string, b: string) =>
    txt((await uno(s, `SELECT CAST(${dec} + ${dec} AS ${DEC}) AS v`, [a, b]))?.v) ?? '0';
  const mayorQueCero = async (v: string) =>
    Number((await uno(s, `SELECT ${dec} > 0 AS si`, [v]))?.si) === 1;
  /** Con retenciones, el pago se limita a lo que falta del neto. */
  const recortar = async (valor: string, restante: string) => {
    const r = await uno(
      s,
      `SELECT v, CAST(${dec} - v AS ${DEC}) AS resto, v <= 0 AS nada
         FROM (SELECT CAST(LEAST(${dec}, GREATEST(${dec}, 0)) AS ${DEC}) AS v) x`,
      [restante, valor, restante],
    );
    return { valor: txt(r?.v) ?? '0', restante: txt(r?.resto) ?? '0', nada: Number(r?.nada) === 1 };
  };
  const metodos = async () =>
    s.filas(
      `SELECT idMetodo AS id, CAST(valor AS ${DEC}) AS valor FROM JSON_TABLE(?, '$[*]' COLUMNS (
         idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor')) jt`,
      [metodo],
    );
  const totalMetodos = async () =>
    txt(
      (
        await uno(
          s,
          `SELECT CAST(IFNULL(SUM(jt.valor), 0) AS ${DEC}) AS v
             FROM JSON_TABLE(?, '$[*]' COLUMNS (valor DECIMAL(24,8) PATH '$.valor')) jt`,
          [metodo],
        )
      )?.v,
    ) ?? '0';
  const hayRetenciones = await mayorQueCero(retTotal);

  if (!esNc && contabilizaTipo && hayMetodo) {
    let cuentaCartera: string | null = null;
    let nombreCartera: string | null = null;
    const cart = await uno(
      s,
      `SELECT bk.numero_compte AS c, bk.label_compte AS n FROM llx_integros_accounting_bookkeeping bk
        INNER JOIN llx_cuentas_contables cc ON cc.codigo = bk.numero_compte
        WHERE bk.doc_type = 'customer_invoice' AND bk.piece_num = ? AND bk.debit > 0 AND cc.fk_tipo_cuenta = 13
        ORDER BY bk.debit DESC LIMIT 1`,
      [id],
    );
    if (cart) {
      cuentaCartera = txt(cart.c);
      nombreCartera = txt(cart.n);
    }
    const totalJson = await totalMetodos();
    const ttcPos =
      Number((await uno(s, `SELECT ABS(IFNULL(${dec}, 0)) > 0 AS si`, [ttc]))?.si) === 1;
    if (!esCaja && cuentaCartera === null && (ttcPos || (await mayorQueCero(totalJson)))) {
      fallar(
        concat(
          'El pago de la factura [',
          ref,
          '] no se contabilizó porque la deuda del cliente no quedó registrada en la cuenta de cartera. Revisa la plantilla contable y la clasificación tributaria del cliente.',
        ),
      );
    }
    if (!esCaja) {
      let total = '0';
      let restante = neto;
      let cuenta: string | null = null;
      let etiqueta: string | null = null;
      let nombreCuenta: string | null = null;
      let categoria: string | null = null;
      for (const m of await metodos()) {
        let valor = txt(m.valor);
        if (!(valor !== null && (await mayorQueCero(valor)))) continue;
        if (hayRetenciones) {
          const r = await recortar(valor, restante);
          valor = r.valor;
          restante = r.restante;
          if (r.nada) continue;
        }
        const b = await uno(
          s,
          `SELECT ba.account_number AS c, ba.label AS l, cc.nombre AS n, UPPER(IFNULL(cat.label, '')) AS cat
             FROM llx_bank_account ba LEFT JOIN llx_cuentas_contables cc ON cc.codigo = ba.account_number
             LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid
             LEFT JOIN llx_categorie cat ON cat.rowid = ca.fk_categorie
            WHERE ba.rowid = ? LIMIT 1`,
          [m.id],
        );
        if (b) {
          cuenta = txt(b.c);
          etiqueta = txt(b.l);
          nombreCuenta = txt(b.n);
          categoria = txt(b.cat);
        }
        if (cuenta === null) {
          fallar(
            concat('No se encontró bank_account id [', ent(m.id), '] para la factura [', ref, '].'),
          );
        }
        if (igualSql(cuenta, '')) {
          fallar(
            concat('El método de pago id [', ent(m.id), '] no tiene account_number configurado.'),
          );
        }
        if (igualSql(categoria, 'CREDITO')) continue;
        await registrar(
          'customer_invoice',
          cuenta,
          nombreCuenta ?? etiqueta ?? 'SIN CUENTA',
          valor,
          '0',
          'D',
          false,
        );
        total = await sumar(total, valor);
      }
      if (await mayorQueCero(total)) {
        await registrar(
          'customer_invoice',
          cuentaCartera,
          nombreCartera ?? 'SIN CUENTA',
          '0',
          total,
          'C',
          true,
        );
      }
    }
    if (esCaja) {
      const b = await uno(
        s,
        `SELECT ba.account_number AS c, ba.label AS l, cc.nombre AS n FROM llx_bank_account ba
           LEFT JOIN llx_cuentas_contables cc ON cc.codigo = ba.account_number WHERE ba.rowid = ? LIMIT 1`,
        [fkAccount],
      );
      const cuenta = b ? txt(b.c) : null;
      if (cuenta !== null && !igualSql(cuenta, '')) {
        await registrar(
          'customer_invoice',
          cuenta,
          (b ? (txt(b.n) ?? txt(b.l)) : null) ?? 'SIN CUENTA',
          neto,
          '0',
          'D',
          false,
        );
      }
    }
  }

  if (esNc && !esCaja && contabilizaTipo && hayMetodo) {
    const valido = Number((await uno(s, 'SELECT JSON_VALID(?) AS v', [metodo]))?.v) === 1;
    if (valido) await reembolsoNotaCredito();
  }

  async function reembolsoNotaCredito() {
    let cuentaCartera: string | null = null;
    let nombreCartera: string | null = null;
    const cart = await uno(
      s,
      `SELECT bk.numero_compte AS c, bk.label_compte AS n FROM llx_integros_accounting_bookkeeping bk
        INNER JOIN llx_cuentas_contables cc ON cc.codigo = bk.numero_compte
        WHERE bk.doc_type = 'credit_note_customer' AND bk.piece_num = ? AND bk.credit > 0 AND cc.fk_tipo_cuenta = 13
        ORDER BY bk.credit DESC LIMIT 1`,
      [id],
    );
    if (cart) {
      cuentaCartera = txt(cart.c);
      nombreCartera = txt(cart.n);
    }
    if (cuentaCartera === null && (await mayorQueCero(await totalMetodos()))) {
      fallar(
        concat(
          'El reembolso de la nota crédito [',
          ref,
          '] no se contabilizó porque la nota no quedó registrada en la cuenta de cartera. Revisa la plantilla contable y la clasificación tributaria del cliente.',
        ),
      );
    }
    let total = '0';
    let restante = neto;
    let cajaNc: number | null = null;
    for (const m of await metodos()) {
      let valor = txt(m.valor);
      let idMetodo = ent(m.id);
      if (!(valor !== null && (await mayorQueCero(valor)))) continue;
      if (hayRetenciones) {
        const r = await recortar(valor, restante);
        valor = r.valor;
        restante = r.restante;
        if (r.nada) continue;
      }
      if ((idMetodo ?? 0) <= 0) {
        if (cajaNc === null) cajaNc = await cajaDeLaNota();
        if (cajaNc === null) {
          fallar(
            concat(
              'El reembolso de la nota crédito [',
              ref,
              '] no se contabilizó porque no se pudo determinar la caja de la que salió el dinero (sin método de pago ni ventas en efectivo en la misma apertura).',
            ),
          );
        }
        idMetodo = cajaNc;
      }
      const b = await uno(
        s,
        `SELECT ba.account_number AS c, ba.label AS l, cc.nombre AS n, UPPER(IFNULL(cat.label, '')) AS cat
           FROM llx_bank_account ba LEFT JOIN llx_cuentas_contables cc ON cc.codigo = ba.account_number
           LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid
           LEFT JOIN llx_categorie cat ON cat.rowid = ca.fk_categorie
          WHERE ba.rowid = ? ORDER BY (UPPER(IFNULL(cat.label, '')) IN ('CREDITO', 'EFECTIVO')) DESC LIMIT 1`,
        [idMetodo],
      );
      const cuenta = b ? txt(b.c) : null;
      if (cuenta === null || igualSql(cuenta, '')) {
        fallar(
          concat(
            'El método de pago id [',
            idMetodo,
            '] del reembolso de la nota crédito [',
            ref,
            '] no existe o no tiene cuenta contable configurada.',
          ),
        );
      }
      if (igualSql(b ? txt(b.cat) : null, 'CREDITO')) continue;
      await registrar(
        'credit_note_customer',
        cuenta,
        (b ? (txt(b.n) ?? txt(b.l)) : null) ?? 'SIN CUENTA',
        '0',
        valor,
        'C',
        false,
      );
      total = await sumar(total, valor);
    }
    if (await mayorQueCero(total)) {
      await registrar(
        'credit_note_customer',
        cuentaCartera,
        nombreCartera ?? 'SIN CUENTA',
        total,
        '0',
        'D',
        true,
      );
    }
  }

  /** Caja en efectivo de la apertura (o de la factura origen) de la que salió el reembolso. */
  async function cajaDeLaNota(): Promise<number | null> {
    let caja: number | null = null;
    const o = await uno(
      s,
      `SELECT fex.fk_apertura AS a, f.fk_facture_source AS src FROM llx_facture f
         LEFT JOIN llx_facture_extrafields fex ON fex.fk_object = f.rowid WHERE f.rowid = ?`,
      [id],
    );
    const apertura = o ? ent(o.a) : null;
    const fuente = o ? ent(o.src) : null;
    if ((apertura ?? 0) > 0) {
      const c = await uno(
        s,
        `SELECT jt.idMetodo AS v FROM llx_facture f2
          INNER JOIN llx_facture_extrafields fe2 ON fe2.fk_object = f2.rowid
          CROSS JOIN JSON_TABLE(IF(JSON_VALID(fe2.metodoPago), fe2.metodoPago, '[]'), '$[*]' COLUMNS (idMetodo INT PATH '$.idMetodo')) jt
          INNER JOIN llx_categorie_account ca ON ca.fk_account = jt.idMetodo
          INNER JOIN llx_categorie cat ON cat.rowid = ca.fk_categorie
          WHERE fe2.fk_apertura = ? AND f2.type = 0 AND UPPER(cat.label) = 'EFECTIVO'
          GROUP BY jt.idMetodo ORDER BY COUNT(*) DESC LIMIT 1`,
        [apertura],
      );
      if (c) caja = ent(c.v);
    }
    if (caja === null && (fuente ?? 0) > 0) {
      const c = await uno(
        s,
        `SELECT jt.idMetodo AS v FROM llx_facture_extrafields fe2
          CROSS JOIN JSON_TABLE(IF(JSON_VALID(fe2.metodoPago), fe2.metodoPago, '[]'), '$[*]' COLUMNS (idMetodo INT PATH '$.idMetodo')) jt
          INNER JOIN llx_categorie_account ca ON ca.fk_account = jt.idMetodo
          INNER JOIN llx_categorie cat ON cat.rowid = ca.fk_categorie
          WHERE fe2.fk_object = ? AND UPPER(cat.label) = 'EFECTIVO' LIMIT 1`,
        [fuente],
      );
      if (c) caja = ent(c.v);
    }
    return caja;
  }

  // ── Partida doble ───────────────────────────────────────────────────────
  const pd = await uno(
    s,
    `SELECT ROUND(d) <> ROUND(c) AS descuadre,
            CONCAT('No hay partida doble en el registro del documento (revise la plantilla contable). [Debito: ',
                   ROUND(d), '][Credito: ', ROUND(c), ']') AS msg
       FROM (SELECT CAST(IFNULL(SUM(debit), 0) AS ${DEC}) AS d, CAST(IFNULL(SUM(credit), 0) AS ${DEC}) AS c
               FROM llx_integros_accounting_bookkeeping WHERE doc_type = ? AND piece_num = ?) x`,
    [docType, id],
  );
  if (Number(pd?.descuadre) === 1) fallar(txt(pd?.msg));
  await s.ejecutar(
    'UPDATE llx_facture_extrafields SET error_contable = NULL WHERE fk_object = ? AND error_contable IS NOT NULL',
    [id],
  );
}

/**
 * sp_pos_asiento_retencion_cliente: agrega a tmp_asiento la retención del grupo (11 Retefuente,
 * 9 ReteICA, 10 ReteIVA) por las cuentas de las plantillas de las líneas. Devuelve true si hay
 * retención y la plantilla no tiene cuenta (p_sin_cuenta).
 */
async function asientoRetencion(
  s: SesionLegado,
  grupo: number,
  tipoDoc: number,
  tipoContrib: number | null,
  total: string,
  cuentaOverride: string | null,
  nombreOverride: string | null,
): Promise<boolean> {
  const hay = await uno(s, `SELECT IFNULL(${dec}, 0) <= 0 AS no`, [total]);
  if (Number(hay?.no) === 1) return false;
  await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_ret_lineas');
  await s.ejecutar(
    `CREATE TEMPORARY TABLE tmp_ret_lineas AS
     SELECT t.fd_rowid, ABS(IFNULL(t.total_ht, 0)) AS total_ht,
            ABS(IFNULL(CASE ? WHEN 9 THEN t.ica WHEN 10 THEN t.reteiva ELSE t.retefuente END, 0)) AS valor,
            pc.cuenta, pc.naturaleza, cc.nombre
       FROM tmp_lineas_plantilla t
       LEFT JOIN (SELECT pc0.fk_plantilla, MAX(pc0.rowid) AS rid
                    FROM llx_integros_plantillas_contables_cuentas pc0
                    JOIN llx_cuentas_contables cc0 ON cc0.codigo = pc0.cuenta
                   WHERE pc0.tipo_doc = ? AND pc0.tipo_contribuyente = ?
                     AND COALESCE(pc0.fk_grupo_cuenta_override, cc0.fk_grupo_cuenta) = ?
                   GROUP BY pc0.fk_plantilla) x ON x.fk_plantilla = t.fk_plantilla_efectiva
       LEFT JOIN llx_integros_plantillas_contables_cuentas pc ON pc.rowid = x.rid
       LEFT JOIN llx_cuentas_contables cc ON cc.codigo = pc.cuenta
      WHERE IFNULL(t.fk_plantilla_efectiva, 0) <> 0`,
    [grupo, tipoDoc, tipoContrib, grupo],
  );
  if (cuentaOverride !== null) {
    await s.ejecutar(
      'UPDATE tmp_ret_lineas SET cuenta = ?, nombre = COALESCE(?, nombre) WHERE cuenta IS NOT NULL',
      [cuentaOverride, nombreOverride],
    );
  }
  let sinCuenta = false;
  const cuadra = await uno(
    s,
    `SELECT ABS(CAST(IFNULL(SUM(valor), 0) AS ${DEC}) - ${dec}) < 1 AS si FROM tmp_ret_lineas`,
    [total],
  );
  if (Number(cuadra?.si) === 1) {
    const falta = await uno(
      s,
      'SELECT EXISTS (SELECT 1 FROM tmp_ret_lineas WHERE valor > 0 AND cuenta IS NULL) AS si',
    );
    if (Number(falta?.si) === 1) {
      sinCuenta = true;
    } else {
      await s.ejecutar(
        `INSERT INTO tmp_asiento (cuenta, naturaleza, nombre, valor, base)
         SELECT cuenta, naturaleza, nombre, SUM(valor), SUM(total_ht) FROM tmp_ret_lineas WHERE valor > 0
          GROUP BY cuenta, naturaleza, nombre
         ON DUPLICATE KEY UPDATE valor = valor + VALUES(valor), base = base + VALUES(base)`,
      );
    }
  } else {
    const c = await uno(
      s,
      `SELECT cuenta, naturaleza, nombre FROM tmp_ret_lineas WHERE cuenta IS NOT NULL
        ORDER BY (valor > 0) DESC, fd_rowid LIMIT 1`,
    );
    const cuenta = c ? txt(c.cuenta) : null;
    if (cuenta === null) {
      sinCuenta = true;
    } else {
      await s.ejecutar(
        `INSERT INTO tmp_asiento (cuenta, naturaleza, nombre, valor, base)
         SELECT ?, ?, ?, ${dec}, CAST(IFNULL(SUM(total_ht), 0) AS ${DEC}) FROM tmp_ret_lineas WHERE cuenta = ?
         ON DUPLICATE KEY UPDATE valor = valor + VALUES(valor), base = base + VALUES(base)`,
        [cuenta, txt(c?.naturaleza), txt(c?.nombre), total, cuenta],
      );
    }
  }
  await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_ret_lineas');
  return sinCuenta;
}
