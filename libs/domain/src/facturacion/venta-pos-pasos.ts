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
  await s.llamar('sp_pos_actualizar_puntos_fidelizacion', [c.socid]);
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

/** Tabla de configuración de numeración por tipo (1 factura, 2 POS, 3 borrador) y si es nota crédito. */
const TABLA_NUMERACION: Record<number, [string, string]> = {
  1: ['llx_facturacione_config_invoice', 'llx_facturacione_config_creditnote'],
  2: ['llx_facturacione_config_invoice_pos', 'llx_facturacione_config_creditnote_pos'],
  3: ['llx_facturacione_config_invoice_borrador', 'llx_facturacione_config_creditnote_borrador'],
};

/**
 * sp_pos_numerar_factura → [ref, status, message]: el siguiente número de la
 * resolución (rellena huecos del rango como el procedimiento). Quien llama
 * debe tener el candado de la resolución (ver VentaPosNativa).
 */
export async function numerarFactura(
  s: SesionLegado,
  tipo: unknown,
  facturaTipo: unknown,
  resolucionId: unknown,
): Promise<[string | null, number, string]> {
  const [t] = await s.filas(
    'SELECT CAST(? AS SIGNED) AS tipo, IFNULL(CAST(? AS SIGNED), 0) = 2 AS nc, IFNULL(CAST(? AS SIGNED), 0) <= 0 AS cualquiera, CAST(? AS SIGNED) AS id',
    [tipo, facturaTipo, resolucionId, resolucionId],
  );
  const tablas = TABLA_NUMERACION[num(t.tipo)];
  if (!tablas) return [null, 2, 'Tipo de numeracion invalido'];
  const tabla = tablas[num(t.nc) ? 1 : 0];
  const [cfg] = await s.filas(
    `SELECT CAST(prefijo AS CHAR(10)) AS prefijo, \`de\` FROM ${tabla}
      WHERE estado = 1 AND (? OR rowid = ?) LIMIT 1`,
    [num(t.cualquiera), t.id],
  );
  if (!cfg || cfg.prefijo === null) {
    return [
      null,
      2,
      'No hay configuracion de numeracion activa (estado=1) para el tipo solicitado',
    ];
  }
  const prefijo = txt(cfg.prefijo);
  const de = num(cfg.de);
  const filtro = `ref LIKE CONCAT(?, '%') AND ref NOT LIKE '%PROV%' AND SUBSTRING(ref, CHAR_LENGTH(?) + 1, 1) REGEXP '^[0-9]$'`;
  const [u] = await s.filas(
    `SELECT CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) AS ultimo FROM llx_facture
      WHERE ${filtro} ORDER BY CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) DESC LIMIT 1`,
    [prefijo, prefijo, prefijo, prefijo],
  );
  let ultimo = u && u.ultimo !== null ? num(u.ultimo) : 0;
  if (ultimo < de) ultimo = de - 1;
  const [c] = await s.filas(
    `SELECT COUNT(*) AS n FROM llx_facture
      WHERE ${filtro} AND CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) BETWEEN ? AND ?`,
    [prefijo, prefijo, prefijo, de, ultimo],
  );
  let numero: unknown;
  if (num(c.n) === ultimo - de + 1) {
    numero = ultimo + 1;
  } else {
    // Hay huecos en el rango: el menor número libre (igual que el procedimiento).
    const [h] = await s.filas(
      `SELECT MIN(candidatos.num) AS numero FROM (
         SELECT ? AS num
         UNION ALL
         SELECT CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) + 1 FROM llx_facture
          WHERE ${filtro} AND CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) BETWEEN ? AND ?
       ) candidatos
       WHERE candidatos.num NOT IN (
         SELECT CAST(SUBSTRING(ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) FROM llx_facture WHERE ${filtro})`,
      [de, prefijo, prefijo, prefijo, prefijo, de, ultimo, prefijo, prefijo, prefijo],
    );
    numero = h?.numero ?? null;
  }
  // CONCAT con un número NULL es NULL, como en el procedimiento.
  return [numero === null ? null : `${prefijo}${txt(numero)}`, 1, ''];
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
