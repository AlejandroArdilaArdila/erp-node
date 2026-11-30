import type { SesionLegado } from '@erp/database';

/**
 * Pasos de la venta POS portados desde sus procedimientos (etapa 2 de
 * docs/venta-pos-nativa.md). Cada función reproduce el procedimiento del mismo
 * nombre sentencia por sentencia; los valores entran con el mismo `CAST` que les
 * daría el parámetro del procedimiento (INT, DECIMAL(24,8), DATETIME…) y la
 * aritmética decimal la hace MySQL en las mismas expresiones. Devuelven los
 * parámetros OUT en el orden del procedimiento.
 */

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

/** sp_pos_crear_factura_header → [id_factura, ref_final, status, message]. */
export async function crearFacturaHeader(
  s: SesionLegado,
  p: {
    ref: string | null;
    socid: unknown;
    posSource: unknown;
    modeReglement: unknown;
    condReglement: unknown;
    notePrivate: unknown;
    employeeId: unknown;
    fkStatut: number;
    paye: number;
    type: number;
    notePublic: unknown;
    fecha: unknown;
  },
): Promise<[number | null, string | null, number, string]> {
  const [c] = await s.filas(
    `SELECT NOW() AS ahora, IFNULL(CAST(? AS DATETIME), NOW()) AS fecha, DATE(IFNULL(CAST(? AS DATETIME), NOW())) AS datef,
            IFNULL((SELECT value FROM llx_const WHERE name = 'MAIN_MONNAIE' AND entity = 1 LIMIT 1), 'EUR') AS moneda,
            IFNULL((SELECT nbjour FROM llx_c_payment_term WHERE rowid = IFNULL(CAST(? AS SIGNED), 1) LIMIT 1), 0) AS nbjour,
            (SELECT COUNT(*) FROM llx_societe WHERE rowid = CAST(? AS SIGNED)) AS existe`,
    [p.fecha, p.fecha, p.condReglement, p.socid],
  );
  if (num(c.existe) === 0) {
    const [m] = await s.filas('SELECT CAST(? AS SIGNED) AS id', [p.socid]);
    return [null, null, 2, `Tercero (cliente) con id [${txt(m.id)}] no existe.`];
  }
  const fecha = c.fecha;
  const r = await s.ejecutar(
    `INSERT INTO llx_facture (ref, entity, type, fk_soc, datec, datef, date_valid, paye, fk_statut, fk_user_author, fk_user_valid,
       date_closing, fk_user_closing, pos_source, fk_mode_reglement, fk_cond_reglement, date_lim_reglement, note_private, note_public,
       total_ht, total_tva, total_ttc, multicurrency_code, multicurrency_tx, multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
     VALUES (IFNULL(?, CONCAT('(PROVTMP', CONNECTION_ID(), UNIX_TIMESTAMP(?), ')')), 1, IFNULL(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       IFNULL(?, 1), DATE_ADD(?, INTERVAL ? DAY), ?, NULLIF(?, ''), 0, 0, 0, ?, 1, 0, 0, 0)`,
    [
      p.ref,
      c.ahora,
      p.type,
      p.socid,
      fecha,
      c.datef,
      p.fkStatut >= 1 ? c.datef : null,
      p.paye,
      p.fkStatut,
      p.employeeId,
      p.fkStatut >= 1 ? p.employeeId : null,
      p.paye === 1 ? fecha : null,
      p.paye === 1 ? p.employeeId : null,
      p.posSource,
      p.modeReglement,
      p.condReglement,
      c.datef,
      c.nbjour,
      p.notePrivate,
      p.notePublic,
      c.moneda,
    ],
  );
  const id = r.insertId;
  if (p.ref === null) {
    const ref = `(PROV${id})`;
    await s.ejecutar('UPDATE llx_facture SET ref = ? WHERE rowid = ?', [ref, id]);
    return [id, ref, 1, ''];
  }
  return [id, p.ref, 1, ''];
}

/** sp_pos_validar_apertura_caja → [apertura, status, message]. */
export async function validarAperturaCaja(
  s: SesionLegado,
  fromApp: unknown,
  refLocalApertura: unknown,
  cashId: unknown,
): Promise<[number, number, string]> {
  const [e] = await s.filas(
    "SELECT CAST(? AS SIGNED) = 1 AS app, (? IS NOT NULL AND ? <> '') AS con_ref, CAST(? AS CHAR(30)) AS ref",
    [fromApp, refLocalApertura, refLocalApertura, refLocalApertura],
  );
  if (num(e.app)) return [0, 1, ''];
  if (num(e.con_ref)) {
    const [a] = await s.filas(
      'SELECT rowid FROM llx_integrospos_terminal_aperturacierre WHERE ref_local = ? ORDER BY rowid DESC LIMIT 1',
      [e.ref],
    );
    if (!a) {
      return [
        0,
        2,
        `Error: No se ha sincronizado la apertura de caja con referencia local [${txt(e.ref)}]`,
      ];
    }
    return [num(a.rowid), 1, ''];
  }
  const [a] = await s.filas(
    'SELECT rowid, estado FROM llx_integrospos_terminal_aperturacierre WHERE fk_user = CAST(? AS SIGNED) ORDER BY rowid DESC LIMIT 1',
    [cashId],
  );
  if (a && num(a.estado) === 1) return [num(a.rowid), 1, ''];
  if (a && num(a.estado) === 2) {
    return [
      0,
      2,
      'Error: No existe una apertura de caja activa para este terminal. Por favor, abra la caja antes de emitir facturas',
    ];
  }
  return [0, 1, ''];
}

/** sp_pos_recalcular_totales_factura → [total_ht, total_tva, total_ttc, status]. */
export async function recalcularTotalesFactura(
  s: SesionLegado,
  idFactura: number,
  redondearEntero: boolean,
): Promise<[unknown, unknown, unknown, number]> {
  if (redondearEntero) {
    await s.ejecutar(
      `UPDATE llx_facturedet SET total_ttc = ROUND(total_ttc, 0), total_ht = ROUND(total_ttc / (1 + (tva_tx / 100)), 0),
              total_tva = total_ttc - total_ht WHERE fk_facture = ?`,
      [idFactura],
    );
  }
  const [t] = await s.filas(
    `SELECT CAST(IFNULL(SUM(total_ht), 0) AS DECIMAL(24,8)) AS ht, CAST(IFNULL(SUM(total_tva), 0) AS DECIMAL(24,8)) AS tva,
            CAST(CAST(IFNULL(SUM(total_ttc), 0) AS DECIMAL(24,8)) + CAST((SELECT IFNULL(SUM(IFNULL(fe.ibua, 0) + IFNULL(fe.icl, 0)
              + IFNULL(fe.adv, 0) + IFNULL(fe.icui, 0) + IFNULL(fe.impuesto_consumo, 0) + IFNULL(fe.otros_impuestos, 0)), 0)
              FROM llx_facturedet fd INNER JOIN llx_facturedet_extrafields fe ON fe.fk_object = fd.rowid
             WHERE fd.fk_facture = ?) AS DECIMAL(24,8)) AS DECIMAL(24,8)) AS ttc
       FROM llx_facturedet WHERE fk_facture = ?`,
    [idFactura, idFactura],
  );
  await s.ejecutar(
    `UPDATE llx_facture SET total_ht = ?, total_tva = ?, total_ttc = ?, multicurrency_total_ht = ?,
            multicurrency_total_tva = ?, multicurrency_total_ttc = ? WHERE rowid = ?`,
    [t.ht, t.tva, t.ttc, t.ht, t.tva, t.ttc, idFactura],
  );
  return [t.ht, t.tva, t.ttc, 1];
}

/** Candado del consecutivo de pagos de un mes (lo suelta quien confirma la transacción). */
export const candadoPagos = (prefijo: string) => `pagos-pos:${prefijo}`;

/**
 * sp_pos_registrar_pago → [id_pago, status, message].
 *
 * Corrige el procedimiento (B33): el consecutivo PAYaamm-N se toma con orden
 * numérico (el procedimiento ordenaba el texto: después de PAYaamm-9 repetía
 * PAYaamm-10 para siempre; en mercaboy, 48 pagos con la misma referencia) y
 * bajo un candado por mes que se suelta al confirmar la venta, para que dos
 * ventas simultáneas no tomen el mismo número. Devuelve el prefijo usado.
 */
export async function registrarPago(
  s: SesionLegado,
  p: {
    idFactura: number;
    metodo: unknown;
    monto: unknown;
    empleado: unknown;
    override: unknown;
    statut: unknown;
    fecha: unknown;
  },
): Promise<[number | null, number, string, string | null]> {
  const [c] = await s.filas(
    `SELECT CAST(? AS DECIMAL(24,8)) AS monto, IFNULL(CAST(? AS DATETIME), NOW()) AS fecha,
            CONCAT('PAY', DATE_FORMAT(IFNULL(CAST(? AS DATETIME), NOW()), '%y%m'), '-') AS prefijo,
            IFNULL(CAST(? AS SIGNED), CAST(? AS SIGNED)) AS fk_paiement`,
    [p.monto, p.fecha, p.fecha, p.override, p.metodo],
  );
  if (c.monto === null || Number(c.monto) === 0) {
    return [null, 2, 'Monto de pago invalido (cero o nulo)', null];
  }
  const prefijo = txt(c.prefijo);
  await s.bloquear(candadoPagos(prefijo), 30);
  const [u] = await s.filas(
    `SELECT MAX(CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED)) AS ultimo FROM llx_paiement
      WHERE ref LIKE CONCAT(?, '%')`,
    [prefijo, prefijo],
  );
  const ultimo = u ? num(u.ultimo) : 0;
  const r = await s.ejecutar(
    `INSERT INTO llx_paiement (entity, ref, ref_ext, datec, datep, amount, multicurrency_amount, fk_paiement, num_paiement, note,
       fk_bank, fk_user_creat, statut, fk_export_compta, pos_change)
     VALUES (1, ?, '', ?, ?, ?, ?, ?, '', '', 0, ?, IFNULL(?, 1), 0, 0)`,
    [
      `${prefijo}${ultimo + 1}`,
      c.fecha,
      c.fecha,
      c.monto,
      c.monto,
      c.fk_paiement,
      p.empleado,
      p.statut,
    ],
  );
  await s.ejecutar(
    `INSERT INTO llx_paiement_facture (fk_paiement, fk_facture, amount, multicurrency_tx, multicurrency_amount)
     VALUES (?, ?, ?, 1, ?)`,
    [r.insertId, p.idFactura, c.monto, c.monto],
  );
  return [r.insertId, 1, '', prefijo];
}

/** sp_pos_upsert_extrafields_factura → [status]. */
export async function upsertExtrafieldsFactura(
  s: SesionLegado,
  p: {
    idFactura: number;
    tipoFac: unknown;
    metodoPagoJson: unknown;
    efectivo: unknown;
    regreso: unknown;
    fkApertura: unknown;
    refLocal: unknown;
    fecha: unknown;
  },
): Promise<[number]> {
  const [v] = await s.filas(
    `SELECT CAST(? AS CHAR(10)) AS tipo, CAST(? AS CHAR(1000)) AS metodo, CAST(? AS SIGNED) AS efectivo, CAST(? AS SIGNED) AS regreso,
            CAST(? AS CHAR(50)) AS ref_local, IFNULL(CAST(? AS DATETIME), NOW()) AS fecha,
            (SELECT COUNT(*) FROM llx_facture_extrafields WHERE fk_object = ?) AS existe`,
    [p.tipoFac, p.metodoPagoJson, p.efectivo, p.regreso, p.refLocal, p.fecha, p.idFactura],
  );
  if (num(v.existe) > 0) {
    await s.ejecutar(
      `UPDATE llx_facture_extrafields SET tipo_fac = ?, metodoPago = ?, efectivo = ?, regreso = ?, fecha_confirmada_factura = ?,
              fk_apertura = ?, ref_local = ? WHERE fk_object = ?`,
      [v.tipo, v.metodo, v.efectivo, v.regreso, v.fecha, p.fkApertura, v.ref_local, p.idFactura],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO llx_facture_extrafields (fk_object, tipo_fac, metodoPago, efectivo, regreso, fecha_confirmada_factura, fk_apertura, ref_local)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.idFactura, v.tipo, v.metodo, v.efectivo, v.regreso, v.fecha, p.fkApertura, v.ref_local],
    );
  }
  return [1];
}

/** sp_pos_insertar_domicilio → [status]. */
export async function insertarDomicilio(
  s: SesionLegado,
  p: {
    idFactura: number;
    direccion: unknown;
    telefono: unknown;
    detalle: unknown;
    numeroBolsas: unknown;
    fkTipoDomicilio: unknown;
  },
): Promise<[number]> {
  const [v] = await s.filas(
    `SELECT CAST(? AS CHAR(250)) AS direccion, CAST(? AS CHAR(40)) AS telefono, CAST(? AS SIGNED) AS bolsas,
            CAST(? AS SIGNED) AS tipo,
            (IFNULL(CAST(? AS CHAR(250)), '') <> '' AND IFNULL(CAST(? AS CHAR(40)), '') <> ''
              AND IFNULL(CAST(? AS SIGNED), 0) > 0) AS inserta`,
    [
      p.direccion,
      p.telefono,
      p.numeroBolsas,
      p.fkTipoDomicilio,
      p.direccion,
      p.telefono,
      p.numeroBolsas,
    ],
  );
  if (num(v.inserta)) {
    await s.ejecutar(
      `INSERT INTO llx_domicilios (fk_facture, direccion_entrega, telefono_entrega, detalle_entrega, numero_bolsas, fk_tipo_domicilio)
       VALUES (?, ?, ?, IFNULL(?, ''), ?, NULLIF(?, 0))`,
      [p.idFactura, v.direccion, v.telefono, p.detalle, v.bolsas, v.tipo],
    );
  }
  return [1];
}

/** sp_pos_insertar_coordenadas → [status]. */
export async function insertarCoordenadas(
  s: SesionLegado,
  p: { idFactura: number; employeeId: unknown; fromApp: unknown; lat: unknown; lng: unknown },
): Promise<[number]> {
  const [v] = await s.filas(
    'SELECT CAST(? AS SIGNED) = 1 AS app, CAST(? AS DOUBLE) AS lat, CAST(? AS DOUBLE) AS lng',
    [p.fromApp, p.lat, p.lng],
  );
  if (num(v.app) && v.lat !== null && v.lng !== null) {
    const [c] = await s.filas(
      'SELECT COUNT(*) AS n FROM llx_coordenadas_usuario WHERE fk_facture = ?',
      [p.idFactura],
    );
    if (num(c.n) === 0) {
      await s.ejecutar(
        'INSERT INTO llx_coordenadas_usuario (fk_user, latitud, longitud, fk_facture, fecha) VALUES (?, ?, ?, ?, NOW())',
        [p.employeeId, v.lat, v.lng, p.idFactura],
      );
    }
  }
  return [1];
}

/** sp_pos_cerrar_factura → [status]. */
export async function cerrarFactura(
  s: SesionLegado,
  idFactura: number,
  empleado: unknown,
  fecha: unknown,
): Promise<[number]> {
  await s.ejecutar(
    `UPDATE llx_facture SET fk_statut = 2, paye = 1, fk_user_valid = ?, date_valid = DATE(IFNULL(CAST(? AS DATETIME), NOW()))
      WHERE rowid = ?`,
    [empleado, fecha, idFactura],
  );
  return [1];
}

/** sp_pos_cerrar_factura_credito → [status]. */
export async function cerrarFacturaCredito(
  s: SesionLegado,
  idFactura: number,
  fkCash: unknown,
): Promise<[number]> {
  await s.ejecutar(
    'INSERT INTO llx_pos_facture (fk_cash, fk_place, fk_facture, customer_pay) VALUES (?, NULL, ?, 0)',
    [fkCash, idFactura],
  );
  return [1];
}

/** sp_pos_acumular_puntos_fidelizacion → [status, message]. */
export async function acumularPuntosFidelizacion(
  s: SesionLegado,
  idFactura: number,
  socid: unknown,
  totalPagado: unknown,
): Promise<[number, string]> {
  const [c] = await s.filas(
    `SELECT CAST(? AS SIGNED) AS socid, CAST(? AS DECIMAL(24,8)) AS total,
            (SELECT CAST(value AS UNSIGNED) FROM llx_const WHERE name = 'CLIENTE_PREDETERMINADO' AND entity = 1 LIMIT 1) AS predeterminado,
            (SELECT siren FROM llx_societe WHERE rowid = CAST(? AS SIGNED)) AS siren,
            (SELECT aplica_puntos FROM llx_societe_extrafields WHERE fk_object = CAST(? AS SIGNED) LIMIT 1) AS aplica,
            (SELECT value FROM llx_const WHERE name = 'FIDELIZACION' AND entity = 1 LIMIT 1) AS fidelizacion,
            (SELECT CAST(value AS DECIMAL(24,8)) FROM llx_const WHERE name = 'MINIMO_COMPRA' AND entity = 1 LIMIT 1) AS minimo,
            (SELECT CAST(value AS DECIMAL(24,8)) FROM llx_const WHERE name = 'PARIEDAD' AND entity = 1 LIMIT 1) AS pariedad`,
    [socid, totalPagado, socid, socid],
  );
  if (num(c.predeterminado) > 0 && num(c.socid) === num(c.predeterminado)) return [1, ''];
  if (!(txt(c.siren) !== '222222222222' && num(c.aplica) !== 0)) return [1, ''];
  if (c.fidelizacion === null || c.fidelizacion === undefined) return [1, ''];
  const [cmp] = await s.filas(
    'SELECT IFNULL(CAST(? AS DECIMAL(24,8)), 0) > CAST(? AS DECIMAL(24,8)) AS bajo, IFNULL(CAST(? AS DECIMAL(24,8)), 0) = 0 AS sin_pariedad',
    [c.minimo, c.total, c.pariedad],
  );
  if (num(cmp.bajo)) return [1, ''];
  if (num(cmp.sin_pariedad)) {
    return [2, 'la pariedad no puede ser 0, valida la configuración y vuelte a intentarlo.'];
  }
  const [v] = await s.filas(
    `SELECT CAST(TRUNCATE(CAST(? AS DECIMAL(24,8)) / CAST(? AS DECIMAL(24,8)), 0) AS SIGNED) AS puntos,
            CURDATE() AS hoy, CURDATE() + INTERVAL 1 YEAR AS vence`,
    [c.total, c.pariedad],
  );
  await s.ejecutar(
    `INSERT INTO llx_pos_puntos_fidelizacion_detalle (fk_facture, fk_client, fecha, fecha_vencimiento, cantidad_puntos, puntos_restante,
       total_compra, estado) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [idFactura, c.socid, v.hoy, v.vence, v.puntos, v.puntos, c.total],
  );
  const [h] = await s.filas(
    `SELECT id, fecha_vencimiento = CAST(? AS DATE) AS misma_fecha, historico_puntos, puntos_acomulados, proximos_vencer
       FROM llx_pos_puntos_fidelizacion WHERE fk_client = ? LIMIT 1`,
    [v.vence, c.socid],
  );
  if (!h) {
    await s.ejecutar(
      `INSERT INTO llx_pos_puntos_fidelizacion (fk_client, historico_puntos, puntos_acomulados, puntos_vencidos, proximos_vencer,
         fecha_vencimiento) VALUES (?, ?, ?, 0, ?, ?)`,
      [c.socid, v.puntos, v.puntos, v.puntos, v.vence],
    );
  } else {
    // INT + INT con NULL queda NULL, como en el procedimiento.
    const sumar = (a: unknown) => (a === null || a === undefined ? null : num(a) + num(v.puntos));
    const proximos = num(h.misma_fecha) ? sumar(h.proximos_vencer) : h.proximos_vencer;
    await s.ejecutar(
      `UPDATE llx_pos_puntos_fidelizacion SET historico_puntos = ?, puntos_acomulados = ?, proximos_vencer = ? WHERE id = ?`,
      [sumar(h.historico_puntos), sumar(h.puntos_acomulados), proximos ?? null, h.id],
    );
  }
  await actualizarPuntosCliente(s, c.socid);
  return [1, ''];
}

/** sp_pos_registrar_evento_factura (sin parámetros OUT). */
export async function registrarEventoFactura(
  s: SesionLegado,
  p: {
    idFactura: unknown;
    socid: unknown;
    usuario: unknown;
    typeCode: string;
    code: string;
    label: string;
    note: unknown;
  },
): Promise<void> {
  const [c] = await s.filas(
    `SELECT IFNULL(CAST(? AS SIGNED), 0) > 0 AS valida,
            (SELECT id FROM llx_c_actioncomm WHERE code = ? LIMIT 1) AS tipo,
            COALESCE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', 'America/Bogota'), UTC_TIMESTAMP() - INTERVAL 5 HOUR) AS ahora,
            LEFT(CONCAT(CAST(? AS CHAR(255)), ' desde el POS.'), 255) AS label,
            CONCAT(IFNULL(?, CAST(? AS CHAR(255))), ' (registrado por sp_pos_registrar_evento_factura, origen: POS).') AS note,
            NULLIF(CAST(? AS SIGNED), 0) AS soc, NULLIF(CAST(? AS SIGNED), 0) AS usuario`,
    [p.idFactura, p.typeCode, p.label, p.note, p.label, p.socid, p.usuario],
  );
  if (!num(c.valida) || c.tipo === null || c.tipo === undefined) return;
  const r = await s.ejecutar(
    `INSERT INTO llx_actioncomm (ref, datec, datep, datep2, durationp, fk_action, code, fk_soc, note, fk_user_author, fk_user_action,
       label, percent, priority, fulldayevent, location, transparency, fk_element, elementtype, entity, status)
     VALUES ('(PROV)', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, -1, 0, 0, '', 0, ?, 'invoice', 1, 0)`,
    [
      c.ahora,
      c.ahora,
      c.ahora,
      c.tipo,
      p.code,
      c.soc,
      c.note,
      c.usuario,
      c.usuario,
      c.label,
      p.idFactura,
    ],
  );
  await s.ejecutar('UPDATE llx_actioncomm SET ref = CAST(? AS CHAR) WHERE id = ?', [
    r.insertId,
    r.insertId,
  ]);
  if (num(c.usuario) > 0) {
    await s.ejecutar(
      `INSERT INTO llx_actioncomm_resources (fk_actioncomm, element_type, fk_element, mandatory, transparency, answer_status)
       VALUES (?, 'user', ?, 0, 0, 0)`,
      [r.insertId, c.usuario],
    );
  }
}

/**
 * sp_pos_aplicar_cupon → [id_coupon_final, status, message].
 *
 * Corrige el procedimiento (B34): al dividir el cupón (total negativo), los dos
 * cupones nuevos quedan a nombre del cliente del cupón original. El
 * procedimiento los insertaba con `fk_soc = 0`, que viola la llave foránea
 * hacia llx_societe: esa venta siempre fallaba.
 */
export async function aplicarCupon(
  s: SesionLegado,
  idCupon: unknown,
  totalField: unknown,
  idFactura: number,
): Promise<[unknown, number, string]> {
  const [e] = await s.filas(
    'SELECT CAST(? AS SIGNED) AS id, CAST(? AS DECIMAL(24,8)) < 0 AS dividir',
    [idCupon, totalField],
  );
  if (e.id === null || num(e.id) === 0) return [e.id, 1, ''];
  // Cada valor con el tipo de su variable en el procedimiento (DECIMAL(24,8), DECIMAL(7,4)).
  const [c] = await s.filas(
    `WITH c AS (
       SELECT CAST(amount_ttc AS DECIMAL(24,8)) AS ttc, CAST(tva_tx AS DECIMAL(7,4)) AS tva,
              CAST(multicurrency_amount_ttc AS DECIMAL(24,8)) AS mc_ttc, CAST(multicurrency_tx AS DECIMAL(24,8)) AS mc_tx,
              vat_src_code, fk_user, fk_soc, discount_type, datec, description, multicurrency_code
         FROM llx_societe_remise_except WHERE rowid = ?),
     a AS (SELECT c.*, CAST(ROUND(ABS(ttc), 2) AS DECIMAL(24,8)) AS t1 FROM c),
     b AS (SELECT a.*, CAST(ROUND(ttc - t1, 2) AS DECIMAL(24,8)) AS t2,
                  CAST(IF(IFNULL(ttc, 0) <> 0, t1 * (mc_ttc / ttc), 0) AS DECIMAL(24,8)) AS mc1 FROM a),
     d AS (SELECT b.*, CAST(ROUND(t1 / (1 + tva / 100), 2) AS DECIMAL(24,8)) AS h1,
                  CAST(ROUND(t2 / (1 + tva / 100), 2) AS DECIMAL(24,8)) AS h2,
                  CAST(ROUND(mc_ttc - mc1, 2) AS DECIMAL(24,8)) AS mc2 FROM b),
     f AS (SELECT d.*, CAST(ROUND(mc1 / (1 + tva / 100), 2) AS DECIMAL(24,8)) AS mch1,
                  CAST(ROUND(mc2 / (1 + tva / 100), 2) AS DECIMAL(24,8)) AS mch2 FROM d)
     SELECT f.*, CAST(ROUND(t1 - h1, 2) AS DECIMAL(24,8)) AS v1, CAST(ROUND(t2 - h2, 2) AS DECIMAL(24,8)) AS v2,
            CAST(ROUND(mc1 - mch1, 2) AS DECIMAL(24,8)) AS mcv1, CAST(ROUND(mc2 - mch2, 2) AS DECIMAL(24,8)) AS mcv2,
            IFNULL(datec, NOW()) AS fecha,
            description IN ('(CREDIT_NOTE)', '(DEPOSIT)', '(EXCESS RECEIVED)') AS especial
       FROM f`,
    [e.id],
  );
  if (!c || c.ttc === null) {
    return [e.id, 2, `Cupon con id [${txt(e.id)}] no existe.`];
  }
  let final: unknown = e.id;
  if (num(e.dividir)) {
    // CONCAT con NULL es NULL (y `NULL IN (…)` no es verdadero).
    const sinDesc = c.description === null || c.description === undefined;
    const desc1 = num(c.especial) ? c.description : sinDesc ? null : `${txt(c.description)} (1)`;
    const desc2 = num(c.especial)
      ? '(EXCESS RECEIVED)'
      : sinDesc
        ? null
        : `${txt(c.description)} (2)`;
    await s.ejecutar('DELETE FROM llx_societe_remise_except WHERE rowid = ?', [e.id]);
    const insertar = (
      desc: unknown,
      ht: unknown,
      tva: unknown,
      ttc: unknown,
      mch: unknown,
      mcv: unknown,
      mct: unknown,
      origen: unknown,
    ) =>
      s.ejecutar(
        `INSERT INTO llx_societe_remise_except (entity, datec, fk_soc, discount_type, fk_user, description, amount_ht, amount_tva,
           amount_ttc, tva_tx, vat_src_code, multicurrency_amount_ht, multicurrency_amount_tva, multicurrency_amount_ttc,
           fk_facture_source, multicurrency_code, multicurrency_tx)
         VALUES (1, ?, ?, IFNULL(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.fecha,
          c.fk_soc,
          c.discount_type,
          c.fk_user,
          desc,
          ht,
          tva,
          ttc,
          c.tva,
          c.vat_src_code,
          mch,
          mcv,
          mct,
          origen,
          c.multicurrency_code,
          c.mc_tx,
        ],
      );
    const r1 = await insertar(desc1, c.h1, c.v1, c.t1, c.mch1, c.mcv1, c.mc1, null);
    await insertar(desc2, c.h2, c.v2, c.t2, c.mch2, c.mcv2, c.mc2, idFactura);
    final = r1.insertId;
  }
  await s.ejecutar('UPDATE llx_societe_remise_except SET fk_facture = ? WHERE rowid = ?', [
    idFactura,
    final,
  ]);
  return [final, 1, ''];
}

/**
 * sp_pos_actualizar_puntos_fidelizacion(p_socid): vence los lotes de puntos caducados y recalcula
 * el resumen. La venta lo llama con su cliente (p_socid > 0); con 0 el procedimiento toma los
 * clientes con algo por vencer y con negativo o NULL todos los que tienen resumen (la lista se
 * toma ANTES de vencer, con la misma fecha). Sin tablas temporales (el procedimiento creaba dos
 * ENGINE=MEMORY en cada venta); las sumas son de columnas INT, así que no hay redondeo que
 * replicar. Mismo SQL que PuntosRepositorio.recalcular (terceros, etapa 16).
 */
export async function actualizarPuntosCliente(s: SesionLegado, socid: unknown): Promise<void> {
  const [c] = await s.filas('SELECT CAST(? AS SIGNED) AS id, CAST(CURDATE() AS CHAR) AS hoy', [
    socid,
  ]);
  const hoy = String(c?.hoy);
  const id = c?.id === null || c?.id === undefined ? null : num(c.id);
  let clientes: number[];
  if (id !== null && id > 0) {
    clientes = [id];
  } else {
    const filas =
      id === 0
        ? await s.filas(
            `SELECT DISTINCT fk_client AS id FROM llx_pos_puntos_fidelizacion_detalle
              WHERE estado IN (1, 4) AND puntos_restante > 0 AND fecha_vencimiento < CAST(? AS DATE)
             UNION
             SELECT fk_client FROM llx_pos_puntos_fidelizacion WHERE fecha_vencimiento < CAST(? AS DATE)`,
            [hoy, hoy],
          )
        : await s.filas('SELECT DISTINCT fk_client AS id FROM llx_pos_puntos_fidelizacion');
    clientes = filas.map((f) => num(f.id));
  }
  if (clientes.length === 0) return;
  const lista = clientes.map(() => '?').join(', ');
  await s.ejecutar(
    `UPDATE llx_pos_puntos_fidelizacion_detalle
        SET puntos_vencido = puntos_vencido + puntos_restante, puntos_restante = 0, estado = 2
      WHERE estado IN (1, 4) AND puntos_restante > 0 AND fecha_vencimiento < CAST(? AS DATE)
        AND fk_client IN (${lista})`,
    [hoy, ...clientes],
  );
  await s.ejecutar(
    `UPDATE llx_pos_puntos_fidelizacion h
       LEFT JOIN (
         SELECT d.fk_client,
                IFNULL(SUM(CASE WHEN d.estado IN (1, 4) THEN d.puntos_restante ELSE 0 END), 0) AS disponibles,
                IFNULL(SUM(d.puntos_vencido), 0) AS vencidos,
                MIN(CASE WHEN d.estado IN (1, 4) AND d.puntos_restante > 0 THEN d.fecha_vencimiento END) AS fecha_prox
           FROM llx_pos_puntos_fidelizacion_detalle d
          WHERE d.fk_client IN (${lista})
          GROUP BY d.fk_client
       ) a ON a.fk_client = h.fk_client
        SET h.puntos_acomulados = IFNULL(a.disponibles, 0),
            h.puntos_vencidos = IFNULL(a.vencidos, 0),
            h.proximos_vencer = IF(a.fecha_prox IS NULL, 0, IFNULL((
                SELECT SUM(d2.puntos_restante) FROM llx_pos_puntos_fidelizacion_detalle d2
                 WHERE d2.fk_client = h.fk_client AND d2.estado IN (1, 4) AND d2.puntos_restante > 0
                   AND DATE(d2.fecha_vencimiento) = DATE(a.fecha_prox)), 0)),
            h.fecha_vencimiento = a.fecha_prox
      WHERE h.fk_client IN (${lista})`,
    [...clientes, ...clientes],
  );
}

/** Tabla de resoluciones según el tipo de documento y tipo_fac (sp_pos_asignar_idresolucion_factura). */
const TABLAS_RESOLUCION = {
  '0-1': 'llx_facturacione_config_invoice',
  '0-2': 'llx_facturacione_config_invoice_pos',
  '2-1': 'llx_facturacione_config_creditnote',
  '2-2': 'llx_facturacione_config_creditnote_pos',
} as const;

/**
 * sp_pos_asignar_idresolucion_factura: la resolución activa cuyo prefijo (el más largo) coincide
 * con la referencia, o la primera activa; se guarda en extrafields.idresolucion (aunque sea NULL).
 */
export async function asignarResolucionFactura(s: SesionLegado, idFactura: unknown): Promise<void> {
  const [f] = await s.filas(
    `SELECT f.ref IS NOT NULL AS hay_ref, f.type = 0 AS t0, f.type = 2 AS t2,
            e.tipo_fac = '1' AS e1, e.tipo_fac = '2' AS e2, e.fk_object IS NOT NULL AS hay_extra
       FROM llx_facture f LEFT JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
      WHERE f.rowid = ?`,
    [idFactura],
  );
  if (!f || !num(f.hay_ref)) return;
  const clave = `${num(f.t0) ? '0' : num(f.t2) ? '2' : 'x'}-${num(f.e1) ? '1' : num(f.e2) ? '2' : 'x'}`;
  const tabla = (TABLAS_RESOLUCION as Record<string, string>)[clave];
  if (!tabla) return;
  // El LIKE corre contra la columna ref (no contra un parámetro): misma intercalación que el procedimiento.
  const [porPrefijo] = await s.filas(
    `SELECT c.rowid FROM ${tabla} c JOIN llx_facture f ON f.rowid = ?
      WHERE c.estado = 1 AND f.ref LIKE CONCAT(c.prefijo, '%')
      ORDER BY CHAR_LENGTH(c.prefijo) DESC LIMIT 1`,
    [idFactura],
  );
  const [primera] = porPrefijo
    ? [porPrefijo]
    : await s.filas(`SELECT rowid FROM ${tabla} WHERE estado = 1 ORDER BY rowid LIMIT 1`);
  if (!num(f.hay_extra)) return;
  await s.ejecutar('UPDATE llx_facture_extrafields SET idresolucion = ? WHERE fk_object = ?', [
    primera?.rowid ?? null,
    idFactura,
  ]);
}

/** Saldo de las facturas abiertas del cliente (base de sp_pos_facturas_vencidas y del cupo). */
const SALDOS_CLIENTE = `
  SELECT f.rowid, f.ref, f.total_ttc, f.date_lim_reglement,
         f.total_ttc - (IFNULL(pg.total_pagos, 0) + IFNULL(dc.total_notas_credito, 0)) AS saldo_pendiente
    FROM llx_facture f
    LEFT JOIN (SELECT fk_facture, SUM(amount) AS total_pagos FROM llx_paiement_facture GROUP BY fk_facture) pg
      ON pg.fk_facture = f.rowid
    LEFT JOIN (SELECT fk_facture, SUM(amount_ttc) AS total_notas_credito FROM llx_societe_remise_except GROUP BY fk_facture) dc
      ON dc.fk_facture = f.rowid
   WHERE f.fk_soc = ? AND f.paye = 0 AND f.fk_statut NOT IN (0, 3)
     AND NOT (f.fk_statut = 2 AND f.close_code = 'replaced')`;

/** sp_pos_facturas_vencidas: JSON de las facturas vencidas con saldo (texto JSON). */
export async function facturasVencidasJson(s: SesionLegado, socid: unknown): Promise<string> {
  const [r] = await s.filas(
    `SELECT IF(IFNULL(CAST(? AS SIGNED), 0) <= 0, JSON_ARRAY(), IFNULL((
       SELECT JSON_ARRAYAGG(JSON_OBJECT(
                'ref', ref,
                'total_factura', CAST(total_ttc AS DOUBLE),
                'saldo_pendiente', ROUND(saldo_pendiente, 2),
                'fecha_vencimiento', DATE_FORMAT(date_lim_reglement, '%Y-%m-%d')))
         FROM (${SALDOS_CLIENTE} AND f.date_lim_reglement IS NOT NULL AND f.date_lim_reglement < CURDATE()) x
        WHERE saldo_pendiente > 1), JSON_ARRAY())) AS j`,
    [socid, socid],
  );
  return jsonTexto(r?.j);
}

/** sp_pos_estado_cupo_credito: cupo autorizado, utilizado y disponible (texto JSON). */
export async function estadoCupoCreditoJson(s: SesionLegado, socid: unknown): Promise<string> {
  // Las variables DECIMAL(24,8) del procedimiento: el cupo y la suma pasan por ese tipo.
  const [r] = await s.filas(
    `SELECT JSON_OBJECT(
              'cupo_autorizado', ROUND(a, 2),
              'cupo_utilizado', ROUND(u, 2),
              'cupo_disponible', ROUND(GREATEST(a - u, 0), 2)) AS j
       FROM (SELECT
               CAST(IF(c > 0, IFNULL((SELECT IFNULL(cupo_actual, 0) FROM llx_societe_extrafields
                                      WHERE fk_object = c LIMIT 1), 0), 0) AS DECIMAL(24,8)) AS a,
               CAST(IF(c > 0, (SELECT IFNULL(SUM(GREATEST(saldo_pendiente, 0)), 0)
                                 FROM (${SALDOS_CLIENTE}) x WHERE saldo_pendiente > 1), 0) AS DECIMAL(24,8)) AS u
             FROM (SELECT IFNULL(CAST(? AS SIGNED), 0) AS c) p) v`,
    [socid, socid],
  );
  return jsonTexto(r?.j);
}

function jsonTexto(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  return JSON.stringify(v ?? null);
}

/**
 * sp_pos_ticket_liberar_numero_interna: si la venta falló después de confirmar su encabezado
 * (numeración local), borra el encabezado sin líneas y libera el número. Corre en su propia
 * transacción (la de la venta ya se deshizo) y, como el procedimiento, nunca lanza.
 */
export async function liberarNumero(s: SesionLegado, idFactura: unknown): Promise<void> {
  try {
    const [n] = await s.filas(
      'SELECT IFNULL(CAST(? AS SIGNED), 0) <= 0 AS invalido, (SELECT COUNT(*) FROM llx_facturedet WHERE fk_facture = ?) AS lineas',
      [idFactura, idFactura],
    );
    if (num(n?.invalido) || num(n?.lineas) > 0) return;
    await s.iniciar();
    await s.ejecutar('DELETE FROM llx_facture_extrafields WHERE fk_object = ?', [idFactura]);
    await s.ejecutar('DELETE FROM llx_facture WHERE rowid = ?', [idFactura]);
    await s.confirmar();
  } catch {
    await s.deshacer().catch(() => undefined);
  }
}
