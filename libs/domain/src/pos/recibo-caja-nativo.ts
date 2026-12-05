import type { SesionLegado } from '@erp/database';
import { crearEntradaSalida } from './entradas-salidas-nativa.js';
import { mensajeErrorSql, ProcedimientoEmulado, texto } from './procedimiento-emulado.js';

/**
 * Recibo de caja del POS en TypeScript (etapa 15): port de sp_pos_recibo_caja_crear con
 * sp_pos_recibo_caja_registrar_pago_factura y la entrada de caja (sp_pos_entrada_salida_crear_interna,
 * ya portada en la etapa 14). Sentencia por sentencia sobre las variables del procedimiento
 * (ver ProcedimientoEmulado): mismos tipos, mismos errores y la misma regla de su
 * EXIT HANDLER FOR SQLEXCEPTION, SQLWARNING (cualquier advertencia o nota cancela el recibo).
 *
 * Corrige (docs/pendientes-equipo.md): B52 (el abono a facturas siempre fallaba por ONLY_FULL_GROUP_BY;
 * y un amount menor que las facturas se rechaza antes) y B51 (un null numérico del JSON es NULL, no un
 * error SQL).
 *
 * Se conserva tal cual (pendientes del equipo, ver docs/pendientes-equipo.md B10, B48 y B49):
 *  - numeración RC/PAY con MAX()+1 (la protege el candado de documentos de quien llama);
 *  - el recibo no se deduplica por refLocal (B49);
 *  - el metodoId es a la vez cuenta bancaria y forma de pago de llx_paiement (B48);
 *  - fuera de validar_block, un SELECT … INTO sin filas cancela el recibo con "No data …"
 *    (el EXIT HANDLER FOR SQLWARNING atrapa la condición 02000).
 */

export interface RespuestaReciboCaja {
  idRecibo: number | null;
  ref: string | null;
  status: number | null;
  message: string | null;
  idEntradaCaja: number | null;
  refEntradaCaja: string | null;
  docContableStatus: number | null;
  docContableMessage: string | null;
  docContableId: number | null;
  tipoDocContable: number | null;
}

const T = 'tmp_rc_variables';

/**
 * `JSON_EXTRACT(…) + 0` del procedimiento, pero un null de JSON da NULL.
 * Corrige B51: el procedimiento fallaba con "Invalid JSON value for CAST to DOUBLE" ante
 * cualquier null numérico (tipo_fk_soc, fk_doc de una línea libre, metodoId…).
 */
const numero = (e: string) => `IF(JSON_TYPE(${e}) = 'NULL', NULL, ${e} + 0)`;

/** DECLARE del procedimiento (bloque principal y validar_block). */
const VARIABLES = `p_data JSON, p_id_recibo INT,
  v_tercero_existe INT DEFAULT 0, v_suma_metodos DECIMAL(24,2) DEFAULT 0, v_metodos_sin_cuenta TEXT DEFAULT NULL,
  v_n_metodos INT DEFAULT 0, v_n_lineas INT DEFAULT 0, v_i INT DEFAULT 0, v_fk_soc INT, v_tipo_fk_soc INT, v_tipo INT,
  v_amount DECIMAL(24,2), v_observacion VARCHAR(255), v_metodos_pago JSON, v_lineas_libres JSON, v_facturas JSON,
  v_fk_user INT, v_ref_local VARCHAR(255), v_fk_caja_local VARCHAR(30), v_fk_client INT, v_metodo_id INT,
  v_metodo_valor DECIMAL(24,2), v_metodo_label VARCHAR(50), v_metodo_cuenta VARCHAR(32), v_detalle VARCHAR(128),
  v_tipo_detalle VARCHAR(30), v_descripcion VARCHAR(128), v_base_gravable DECIMAL(24,2), v_cuenta_contable VARCHAR(32),
  v_fk_centro_costos INT, v_fk_doc INT, v_debito DECIMAL(24,2), v_credito DECIMAL(24,2), v_fac_type INT,
  v_ref_prov VARCHAR(128), v_n_facturas INT DEFAULT 0, v_fac_id INT, v_fac_monto DECIMAL(24,2), v_fac_fk_soc INT,
  v_fac_paye INT, v_fac_fk_statut INT, v_fac_ref VARCHAR(30), v_fac_saldo DECIMAL(24,2),
  v_suma_facturas DECIMAL(24,2) DEFAULT 0, v_amount_final DECIMAL(24,2),
  v_ref VARCHAR(128), v_recibo_tipo INT, v_val_amount DECIMAL(24,2), v_code_client VARCHAR(32), v_fecha_asiento DATE,
  v_subledger VARCHAR(32), v_val_observacion VARCHAR(255), v_cupo_actual DECIMAL(24,2), v_cupo_base DECIMAL(24,2),
  v_tiene_cupo INT DEFAULT 0, v_counter BIGINT, v_mm CHAR(2), v_yy CHAR(2), v_codigo VARCHAR(32), v_nombre VARCHAR(255),
  v_valor_metodo DECIMAL(24,8), v_fk_cuenta_contable INT, v_cc_codigo VARCHAR(32), v_cc_nombre VARCHAR(255),
  v_val_debito DECIMAL(24,8), v_val_credito DECIMAL(24,8), v_base DECIMAL(24,8), v_val_detalle VARCHAR(128),
  v_descripcion_linea VARCHAR(128), v_val_tipo_detalle VARCHAR(30), v_val_fk_doc INT, v_val_fk_centro_costos INT,
  v_naturaleza CHAR(1), v_valor DECIMAL(24,8), v_fk_doc_final INT, v_doc_amarre_ref VARCHAR(128),
  v_doc_amarre_type VARCHAR(30), v_label_operation VARCHAR(255), v_cantidad INT, v_detalle_final VARCHAR(128),
  v_val_fac_id INT, v_val_fac_monto DECIMAL(24,2), v_val_fac_type INT, v_val_fac_ref VARCHAR(30),
  v_fac_cc_codigo VARCHAR(32), v_fac_cc_nombre VARCHAR(255), v_fac_fk_centro_costos INT, v_fac_naturaleza CHAR(1),
  v_metodo_rowid INT, v_metodo_fk_pago INT, v_metodo_restante DECIMAL(24,2), v_factura_restante DECIMAL(24,2),
  v_aplicar DECIMAL(24,2), v_refs_facturas_abono TEXT DEFAULT NULL, v_facturas_afectadas JSON,
  v_descripcion_entrada VARCHAR(255), v_data_entrada JSON`;

const ASIENTO = `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
  doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code,
  subledger_account, subledger_label, numero_compte, label_compte, label_operation, base, debit, credit, montant, sens,
  date_lim_reglement, fk_user_author, date_creation, tms, fk_user, code_journal, journal_label, fk_centro_costos)`;
const DIARIO = `'AC', 'Diario de compras - compras y devoluciones'`;

/** sp_pos_recibo_caja_crear(p_data) → la fila de su SELECT final. */
export async function crearReciboCaja(
  s: SesionLegado,
  datosJson: string,
): Promise<RespuestaReciboCaja> {
  // CALL sp(CAST(? AS JSON)): un JSON inválido falla antes de entrar al procedimiento (se lanza).
  await s.filas('SELECT CAST(? AS JSON) IS NULL AS n', [datosJson]);
  const r: RespuestaReciboCaja = {
    idRecibo: 0,
    ref: null,
    status: 1,
    message: '',
    idEntradaCaja: null,
    refEntradaCaja: null,
    docContableStatus: null,
    docContableMessage: null,
    docContableId: null,
    tipoDocContable: null,
  };
  const sp = new ProcedimientoEmulado(s, T);
  const pago = new ProcedimientoEmulado(s, 'tmp_rc_pago');
  try {
    await sp.declarar(VARIABLES);
    await sp.asignar('p_data = CAST(? AS JSON)', [datosJson]);
    await pago.declarar(`p_id_recibo INT, p_fk_factura INT, p_monto DECIMAL(24,2), p_fk_metodo_pago INT,
      p_ref_recibo VARCHAR(128), p_fecha DATETIME, p_fk_user INT, v_ref_pago VARCHAR(30), v_ultimo INT DEFAULT 0,
      v_paiement_id INT, v_bank_id INT, v_fk_type VARCHAR(6), v_saldo DECIMAL(24,2)`);
    try {
      return await cuerpo(sp, pago, r);
    } catch (error) {
      // EXIT HANDLER FOR SQLEXCEPTION, SQLWARNING: ROLLBACK y status 2.
      const mensaje = mensajeErrorSql(error);
      if (mensaje === null) throw error;
      await s.deshacer();
      r.status = 2;
      r.idRecibo = 0;
      r.ref = null;
      r.message = `Error SQL: ${mensaje}`.slice(0, 500);
      return r;
    }
  } finally {
    await sp.limpiar();
    await pago.limpiar();
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_rc_facturas_pendientes');
  }
}

async function cuerpo(
  sp: ProcedimientoEmulado,
  pago: ProcedimientoEmulado,
  r: RespuestaReciboCaja,
): Promise<RespuestaReciboCaja> {
  const s = sp.s;
  const fin = (status: number, message: string | null) => {
    r.status = status;
    r.message = message;
    return r;
  };
  /** ROLLBACK; SET p_status = 2 …; LEAVE proc_body (p_id_recibo queda con el id). */
  const revertir = async (message: string | null) => {
    await s.deshacer();
    return fin(2, message);
  };

  for (const [v, ruta, num] of [
    ['v_fk_soc', 'fk_soc', true],
    ['v_tipo_fk_soc', 'tipo_fk_soc', true],
    ['v_tipo', 'tipo', true],
    ['v_amount', 'amount', true],
    ['v_observacion', 'observacion', false],
    ['v_metodos_pago', 'metodos_pago', null],
    ['v_lineas_libres', 'lineas_libres', null],
    ['v_facturas', 'facturas', null],
    ['v_fk_user', 'fk_user', true],
    ['v_ref_local', 'refLocal', false],
    ['v_fk_caja_local', 'fk_caja_local', false],
    ['v_fk_client', 'fk_client', true],
  ] as const) {
    const ex = `JSON_EXTRACT(p_data, '$.${ruta}')`;
    await sp.asignar(
      `${v} = ${num === true ? numero(ex) : num === false ? `JSON_UNQUOTE(${ex})` : ex}`,
    );
  }
  await sp.asignar('v_amount_final = v_amount');
  if (await sp.si('IFNULL(v_fk_soc, 0) <= 0')) {
    return fin(2, 'El parámetro fk_soc es requerido y debe ser mayor a 0');
  }
  if (await sp.si('IFNULL(v_amount, 0) <= 0')) {
    return fin(2, 'El parámetro amount es requerido y debe ser mayor a 0');
  }
  for (const v of ['v_metodos_pago', 'v_lineas_libres', 'v_facturas']) {
    if (await sp.si(`JSON_TYPE(${v}) <> 'ARRAY'`)) await sp.asignar(`${v} = NULL`);
  }
  await sp.asignar('v_n_metodos = IFNULL(JSON_LENGTH(v_metodos_pago), 0)');
  if (await sp.si('v_n_metodos = 0')) return fin(2, 'El parámetro metodos_pago es requerido');
  await sp.ejecutar(
    `UPDATE ${T} t SET t.v_tercero_existe = (SELECT COUNT(*) FROM llx_societe WHERE rowid = t.v_fk_soc)`,
  );
  if (await sp.si('v_tercero_existe = 0')) {
    return fin(2, await sp.texto(`CONCAT('El tercero con ID ', v_fk_soc, ' no existe')`));
  }
  if (await sp.si('IFNULL(v_tipo, 0) NOT IN (1, 2, 3)')) {
    return fin(2, 'p_tipo inválido: debe ser 1 (Abono), 2 (Anticipo) o 3 (Libre).');
  }
  if (await sp.si('v_tipo = 1')) {
    await sp.asignar('v_n_facturas = IFNULL(JSON_LENGTH(v_facturas), 0)');
    if (await sp.si('v_n_facturas = 0')) {
      return fin(2, 'Para tipo=1 (Pago), el parámetro facturas es requerido');
    }
    await sp.asignar('v_i = 0');
    while (await sp.si('v_i < v_n_facturas')) {
      await sp.asignar(
        `v_fac_id = IF(JSON_TYPE(JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].idFactura'))) = 'NULL', NULL, JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].idFactura')) + 0)`,
      );
      await sp.asignar(
        `v_fac_monto = IF(JSON_TYPE(JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].monto'))) = 'NULL', NULL, JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].monto')) + 0)`,
      );
      await sp.seleccionarEn(
        `UPDATE ${T} t JOIN llx_facture f ON f.rowid = t.v_fac_id
            SET t.v_fac_fk_soc = f.fk_soc, t.v_fac_paye = f.paye, t.v_fac_fk_statut = f.fk_statut, t.v_fac_ref = f.ref,
                t.v_fac_saldo = (f.total_ttc - COALESCE((SELECT SUM(pf.amount) FROM llx_paiement_facture pf
                                                          WHERE pf.fk_facture = f.rowid), 0))`,
        `SELECT 1 FROM llx_facture f, ${T} t WHERE f.rowid = t.v_fac_id`,
        true,
      );
      if (await sp.si('v_fac_ref IS NULL')) {
        return fin(2, await sp.texto(`CONCAT('La factura con ID ', v_fac_id, ' no existe')`));
      }
      if (await sp.si('v_fac_fk_soc <> v_fk_soc')) {
        return fin(
          2,
          await sp.texto(
            `CONCAT('La factura ', v_fac_ref, ' (ID: ', v_fac_id, ') no pertenece al tercero indicado')`,
          ),
        );
      }
      if (await sp.si('v_fac_paye = 1 OR v_fac_fk_statut <> 1')) {
        return fin(
          2,
          await sp.texto(
            `CONCAT('La factura ', v_fac_ref, ' (ID: ', v_fac_id, ') no está pendiente de pago')`,
          ),
        );
      }
      if (await sp.si('v_fac_monto > v_fac_saldo + 1')) {
        return fin(
          2,
          await sp.texto(
            `CONCAT('El monto a pagar ($', v_fac_monto, ') superó el monto pendiente de la factura ', v_fac_ref, ' ($', v_fac_saldo, ')')`,
          ),
        );
      }
      await sp.asignar('v_suma_facturas = v_suma_facturas + v_fac_monto');
      await sp.asignar('v_i = v_i + 1');
    }
    if (await sp.si('v_amount > v_suma_facturas + 0.01')) {
      return fin(
        2,
        await sp.texto(
          `CONCAT('El monto a pagar ($', v_amount, ') superó el monto pendiente de las facturas ($', v_suma_facturas, ')')`,
        ),
      );
    }
    // Corrige B52: con amount menor, el recibo se guardaba por la suma de las facturas, los métodos
    // no alcanzaban y siempre fallaba la partida doble (después de numerar y revertir).
    if (await sp.si('v_amount < v_suma_facturas - 0.01')) {
      return fin(
        2,
        await sp.texto(
          `CONCAT('El monto a pagar ($', v_amount, ') es menor que el monto de las facturas ($', v_suma_facturas, ')')`,
        ),
      );
    }
    await sp.asignar('v_amount_final = v_suma_facturas');
  }
  await sp.asignar('v_n_lineas = IFNULL(JSON_LENGTH(v_lineas_libres), 0)');
  if (await sp.si('v_tipo = 3 AND v_n_lineas = 0')) {
    return fin(2, 'Para tipo=3 (Libre), el parámetro lineas_libres es requerido');
  }
  await sp.asignar('v_i = 0');
  while (await sp.si('v_i < v_n_metodos')) {
    await sp.asignar(
      `v_metodo_id = IF(JSON_TYPE(JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].metodoId'))) = 'NULL', NULL, JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].metodoId')) + 0)`,
    );
    await sp.asignar(
      `v_metodo_valor = IF(JSON_TYPE(JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].valor'))) = 'NULL', NULL, JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].valor')) + 0)`,
    );
    await sp.asignar('v_suma_metodos = v_suma_metodos + IFNULL(v_metodo_valor, 0)');
    if (await sp.si('v_metodo_id > 0')) {
      await sp.seleccionarEn(
        `UPDATE ${T} t JOIN llx_bank_account ba ON ba.rowid = t.v_metodo_id
            SET t.v_metodo_label = ba.label, t.v_metodo_cuenta = ba.account_number`,
        `SELECT 1 FROM llx_bank_account ba, ${T} t WHERE ba.rowid = t.v_metodo_id`,
        true,
      );
      if (await sp.si('v_metodo_label IS NULL')) {
        return fin(
          2,
          await sp.texto(`CONCAT('El método de pago con ID ', v_metodo_id, ' no existe')`),
        );
      }
      if (await sp.si(`v_metodo_cuenta IS NULL OR v_metodo_cuenta = ''`)) {
        await sp.asignar(
          `v_metodos_sin_cuenta = CONCAT(IFNULL(v_metodos_sin_cuenta,''), IF(v_metodos_sin_cuenta IS NULL,'',', '), v_metodo_label, ' (ID: ', v_metodo_id, ')')`,
        );
      }
    }
    await sp.asignar('v_i = v_i + 1');
  }
  if (await sp.si('v_metodos_sin_cuenta IS NOT NULL')) {
    return fin(
      2,
      await sp.texto(
        `CONCAT('Los siguientes métodos de pago no tienen cuenta contable configurada: ', v_metodos_sin_cuenta, '. Configure un Número de cuenta contable en cada método de pago.')`,
      ),
    );
  }
  if (await sp.si('ABS(v_suma_metodos - v_amount) > 0.01')) {
    return fin(
      2,
      await sp.texto(
        `CONCAT('La suma de los métodos de pago (', v_suma_metodos, ') no coincide con el amount (', v_amount, ')')`,
      ),
    );
  }

  await s.iniciar();
  await sp.ejecutar(
    `INSERT INTO llx_integros_recibo_caja (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement, tipo, amount, fk_medio_pago,
       observacion, estado, fecha_recibido, cuenta_contable_ingreso, fk_user_creat, date_creation, fk_user_modif, date_modif)
     SELECT '(PROV)', 1, NOW(), v_fk_soc, v_tipo_fk_soc, NULL, v_tipo, v_amount_final, NULL, IFNULL(v_observacion,''), 0,
            NOW(), NULL, v_fk_user, NOW(), v_fk_user, NOW() FROM ${T}`,
  );
  await sp.asignar('p_id_recibo = LAST_INSERT_ID()');
  const id = await sp.entero('p_id_recibo');
  r.idRecibo = id;
  await sp.asignar(`v_ref_prov = CONCAT('(PROV', p_id_recibo, ')')`);
  await sp.ejecutar(
    `UPDATE llx_integros_recibo_caja rc, ${T} t SET rc.ref = t.v_ref_prov WHERE rc.rowid = t.p_id_recibo`,
  );
  await sp.asignar('v_i = 0');
  while (await sp.si('v_i < v_n_metodos')) {
    await sp.asignar(
      `v_metodo_id = IF(JSON_TYPE(JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].metodoId'))) = 'NULL', NULL, JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].metodoId')) + 0)`,
    );
    await sp.asignar(
      `v_metodo_valor = IF(JSON_TYPE(JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].valor'))) = 'NULL', NULL, JSON_EXTRACT(v_metodos_pago, CONCAT('$[', v_i, '].valor')) + 0)`,
    );
    if (await sp.si('v_metodo_id > 0 AND v_metodo_valor > 0')) {
      await sp.asignar('v_metodo_cuenta = NULL');
      await sp.seleccionarEn(
        `UPDATE ${T} t JOIN llx_bank_account ba ON ba.rowid = t.v_metodo_id SET t.v_metodo_cuenta = ba.account_number`,
        `SELECT 1 FROM llx_bank_account ba, ${T} t WHERE ba.rowid = t.v_metodo_id`,
        true,
      );
      await sp.ejecutar(
        `INSERT INTO llx_integros_recibo_caja_metodos_pago (fk_recibo_caja, entity, amount, fk_metodo_pago, cuenta_contable_ingreso)
         SELECT p_id_recibo, 1, v_metodo_valor, v_metodo_id, v_metodo_cuenta FROM ${T}`,
      );
    }
    await sp.asignar('v_i = v_i + 1');
  }
  await sp.asignar('v_i = 0');
  while (await sp.si('v_i < v_n_lineas')) {
    const campo = (c: string) => `JSON_EXTRACT(v_lineas_libres, CONCAT('$[', v_i, '].${c}'))`;
    await sp.asignar(`v_detalle = JSON_UNQUOTE(${campo('detalle')})`);
    if (await sp.si(`v_detalle IS NULL OR v_detalle = ''`)) {
      return revertir('El campo "detalle" no puede estar vacío en una línea libre.');
    }
    await sp.asignar(`v_tipo_detalle = JSON_UNQUOTE(${campo('tipo_detalle')})`);
    await sp.asignar(`v_descripcion = JSON_UNQUOTE(${campo('descripcion')})`);
    await sp.asignar(`v_base_gravable = ${numero(campo('baseGravable'))}`);
    await sp.asignar(`v_cuenta_contable = JSON_UNQUOTE(${campo('cuentaContable')})`);
    await sp.asignar(`v_fk_centro_costos = ${numero(campo('fk_centro_costos'))}`);
    await sp.asignar(`v_fk_doc = ${numero(campo('fk_doc'))}`);
    await sp.asignar(`v_debito = IFNULL(${numero(campo('debito'))}, 0)`);
    await sp.asignar(`v_credito = IFNULL(${numero(campo('credito'))}, 0)`);
    if (
      await sp.si(
        `IFNULL(v_fk_doc,0) > 0 AND v_tipo_detalle IN ('supplier_invoice','customer_invoice')`,
      )
    ) {
      await sp.asignar('v_fac_type = NULL');
      const tabla = (await sp.si(`v_tipo_detalle = 'supplier_invoice'`))
        ? 'llx_facture_fourn'
        : 'llx_facture';
      await sp.seleccionarEn(
        `UPDATE ${T} t JOIN ${tabla} f ON f.rowid = t.v_fk_doc SET t.v_fac_type = f.type`,
        `SELECT 1 FROM ${tabla} f, ${T} t WHERE f.rowid = t.v_fk_doc`,
        true,
      );
      if (await sp.si('v_fac_type = 2')) {
        await sp.asignar(
          `v_tipo_detalle = IF(v_tipo_detalle = 'supplier_invoice', 'credit_note_supplier', 'credit_note_customer')`,
        );
      }
    }
    await sp.ejecutar(
      `INSERT INTO llx_integros_recibo_caja_movimientos (fk_recibo_caja, entity, fk_cuenta_contable, detalle, fk_centro_costos,
         base, tipo_detalle, fk_doc, descripcion, debito, credito)
       SELECT p_id_recibo, 1, IFNULL(v_cuenta_contable,''), v_detalle, NULLIF(v_fk_centro_costos,0), IFNULL(v_base_gravable,0),
              NULLIF(v_tipo_detalle,''), NULLIF(v_fk_doc,0), v_descripcion, v_debito, v_credito FROM ${T}`,
    );
    await sp.asignar('v_i = v_i + 1');
  }
  if (await sp.si('v_tipo = 1')) {
    await sp.asignar('v_i = 0');
    while (await sp.si('v_i < v_n_facturas')) {
      await sp.asignar(
        `v_fac_id = IF(JSON_TYPE(JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].idFactura'))) = 'NULL', NULL, JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].idFactura')) + 0)`,
      );
      await sp.asignar(
        `v_fac_monto = IF(JSON_TYPE(JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].monto'))) = 'NULL', NULL, JSON_EXTRACT(v_facturas, CONCAT('$[', v_i, '].monto')) + 0)`,
      );
      await sp.ejecutar(
        `INSERT INTO llx_integros_recibo_caja_detail (fk_recibo_caja, fk_facture, fk_nota_contable, fk_cuenta_contable,
           fk_ncm_mov, fk_nomina_liquidador, amount, fk_metodo_pago)
         SELECT p_id_recibo, v_fac_id, 0, NULL, NULL, NULL, v_fac_monto, NULL FROM ${T}`,
      );
      await sp.asignar('v_i = v_i + 1');
    }
  }

  // ---- validar_block ----
  await sp.ejecutar(
    `UPDATE ${T} t JOIN llx_integros_recibo_caja rc ON rc.rowid = t.p_id_recibo LEFT JOIN llx_societe s ON s.rowid = rc.fk_soc
        SET t.v_ref = rc.ref, t.v_recibo_tipo = rc.tipo, t.v_val_amount = rc.amount, t.v_val_observacion = rc.observacion,
            t.v_code_client = s.code_client, t.v_fecha_asiento = DATE(IFNULL(rc.fecha_recibido, CURDATE()))`,
  );
  if (await sp.si('v_ref IS NULL')) return revertir('No se encontró el registro a validar.');
  await sp.asignar(`v_subledger = IFNULL(NULLIF(v_code_client,''), 'N/A')`);
  await sp.ejecutar(
    `UPDATE ${T} t SET t.v_tiene_cupo = (SELECT COUNT(*) FROM llx_societe_extrafields WHERE fk_object = t.v_fk_soc)`,
  );
  if (await sp.si('v_tiene_cupo > 0')) {
    await sp.ejecutar(
      `UPDATE ${T} t JOIN llx_societe_extrafields se ON se.fk_object = t.v_fk_soc
          SET t.v_cupo_actual = se.cupo_actual, t.v_cupo_base = se.cupo_base`,
    );
    await sp.asignar('v_cupo_actual = IFNULL(v_cupo_actual,0) + v_val_amount');
    if (await sp.si('v_cupo_actual > IFNULL(v_cupo_base,0)')) {
      await sp.asignar('v_cupo_actual = v_cupo_base');
    }
    await sp.ejecutar(
      `UPDATE llx_societe_extrafields se, ${T} t SET se.cupo_actual = t.v_cupo_actual WHERE se.fk_object = t.v_fk_soc`,
    );
  }
  // Mismo literal que el procedimiento ('^\\(?PROV': paréntesis opcional).
  if (await sp.si(String.raw`v_ref = '' OR v_ref REGEXP '^\\(?PROV'`)) {
    await sp.asignar(`v_mm = DATE_FORMAT(CURDATE(), '%m')`);
    await sp.asignar(`v_yy = DATE_FORMAT(CURDATE(), '%y')`);
    await sp.ejecutar(
      `UPDATE ${T} t SET t.v_counter = (SELECT MAX(CAST(SUBSTRING(ref, 8, 7) AS UNSIGNED)) FROM llx_integros_recibo_caja
                                         WHERE ref LIKE 'RC____-_______' AND ref NOT LIKE '(PROV%' AND entity = 1)`,
    );
    await sp.asignar('v_counter = IFNULL(v_counter, 0) + 1');
    await sp.asignar(`v_ref = CONCAT('RC', v_mm, v_yy, '-', LPAD(v_counter, 7, '0'))`);
  }
  await sp.ejecutar(
    `UPDATE llx_integros_recibo_caja rc, ${T} t SET rc.ref = t.v_ref, rc.estado = 10, rc.fk_user_modif = t.v_fk_user,
            rc.date_modif = NOW() WHERE rc.rowid = t.p_id_recibo`,
  );
  await sp.ejecutar(
    `DELETE FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'recibo_caja' AND piece_num = ?`,
    [id],
  );

  // cur_metodos
  const nMetodos = await sp.abrirCursor(
    'tmp_rc_cur_metodos',
    `SELECT cc.codigo AS c1, cc.nombre AS c2, rcm.amount AS c3 FROM llx_integros_recibo_caja_metodos_pago rcm
       LEFT JOIN llx_bank_account ba ON ba.rowid = rcm.fk_metodo_pago LEFT JOIN llx_cuentas_contables cc ON cc.codigo = ba.account_number
      WHERE rcm.fk_recibo_caja = ?`,
    [id],
  );
  for (let n = 1; n <= nMetodos; n++) {
    await sp.leerFila(
      'tmp_rc_cur_metodos',
      n,
      't.v_codigo = c.c1, t.v_nombre = c.c2, t.v_valor_metodo = c.c3',
    );
    if (await sp.si('v_codigo IS NOT NULL AND v_valor_metodo > 0')) {
      await sp.ejecutar(
        `${ASIENTO} SELECT 1, p_id_recibo, v_fecha_asiento, 'recibo_caja', v_ref, p_id_recibo, NULL, NULL, 0, NULL, NULL, 2,
           IFNULL(v_fk_soc,0), '0', v_subledger, NULL, v_codigo, IFNULL(v_nombre,'SIN CUENTA'),
           IFNULL(NULLIF(v_val_observacion,''),''), 0, v_valor_metodo, 0, NULL, 'D', NOW(), v_fk_user, NOW(), NOW(), v_fk_user,
           ${DIARIO}, NULL FROM ${T}`,
      );
    }
  }
  if (await sp.si('v_recibo_tipo = 2')) {
    await sp.ejecutar(
      `${ASIENTO} SELECT 1, p_id_recibo, v_fecha_asiento, 'recibo_caja', v_ref, p_id_recibo, NULL, NULL, 0, NULL, NULL, 2,
         IFNULL(v_fk_soc,0), '0', v_subledger, NULL, '28050501', 'ABONOS DE CLIENTES', IFNULL(NULLIF(v_val_observacion,''),''),
         0, 0, v_val_amount, NULL, 'C', NOW(), v_fk_user, NOW(), NOW(), v_fk_user, ${DIARIO}, NULL FROM ${T}`,
    );
  }
  if (await sp.si('v_recibo_tipo = 1')) {
    // cur_facturas_abono (mismo SELECT, mismo GROUP BY).
    const nFacturas = await sp.abrirCursor(
      'tmp_rc_cur_facturas',
      // Corrige B52: con ONLY_FULL_GROUP_BY (modo del procedimiento y de la base) este SELECT fallaba
      // siempre. ANY_VALUE da lo que MySQL hace sin ese modo (verificado igual al procedimiento).
      `SELECT f.rowid AS c1, ANY_VALUE(rcd.amount) AS c2, ANY_VALUE(f.type) AS c3, ANY_VALUE(f.ref) AS c4, cc.codigo AS c5,
              ANY_VALUE(cc.nombre) AS c6, ANY_VALUE(fe.fk_centro_costos) AS c7
         FROM llx_integros_recibo_caja_detail rcd INNER JOIN llx_facture f ON f.rowid = rcd.fk_facture
        INNER JOIN llx_facture_extrafields fe ON f.rowid = fe.fk_object
        INNER JOIN llx_societe_extrafields se ON f.fk_soc = se.fk_object
         LEFT JOIN llx_facturedet ffd ON ffd.fk_facture = f.rowid
         LEFT JOIN llx_product_extrafields pe ON ffd.fk_product = pe.fk_object
         LEFT JOIN llx_integros_plantillas_contables pc ON pc.rowid = pe.fk_plantilla_contable
         LEFT JOIN llx_integros_plantillas_contables_cuentas pcc ON pc.rowid = pcc.fk_plantilla
               AND pcc.tipo_doc = CASE f.type WHEN 2 THEN 4 ELSE 2 END AND pcc.tipo_contribuyente = se.clasificacion_tributaria
         JOIN llx_cuentas_contables cc ON cc.codigo = pcc.cuenta AND cc.fk_grupo_cuenta = 12
        WHERE rcd.fk_recibo_caja = ? GROUP BY f.rowid, cc.codigo`,
      [id],
    );
    for (let n = 1; n <= nFacturas; n++) {
      await sp.leerFila(
        'tmp_rc_cur_facturas',
        n,
        `t.v_val_fac_id = c.c1, t.v_val_fac_monto = c.c2, t.v_val_fac_type = c.c3, t.v_val_fac_ref = c.c4,
         t.v_fac_cc_codigo = c.c5, t.v_fac_cc_nombre = c.c6, t.v_fac_fk_centro_costos = c.c7`,
      );
      await sp.asignar(`v_fac_naturaleza = IF(v_val_fac_type = 2, 'D', 'C')`);
      await sp.ejecutar(
        `${ASIENTO} SELECT 1, p_id_recibo, v_fecha_asiento, 'recibo_caja', v_ref, v_val_fac_id, v_val_fac_ref,
           IF(v_val_fac_type = 2, 'credit_note_customer', 'customer_invoice'), 0, NULL, NULL, 2, IFNULL(v_fk_soc,0), '0',
           v_subledger, NULL, v_fac_cc_codigo, v_fac_cc_nombre, IFNULL(NULLIF(v_val_observacion,''),''), 0,
           IF(v_fac_naturaleza='D', v_val_fac_monto, 0), IF(v_fac_naturaleza='C', v_val_fac_monto, 0), NULL, v_fac_naturaleza,
           NOW(), v_fk_user, NOW(), NOW(), v_fk_user, ${DIARIO}, v_fac_fk_centro_costos FROM ${T}`,
      );
    }
  }
  // cur_libres
  const nLibres = await sp.abrirCursor(
    'tmp_rc_cur_libres',
    `SELECT rcm.fk_cuenta_contable AS c1, cc.codigo AS c2, cc.nombre AS c3, IFNULL(rcm.debito,0) AS c4,
            IFNULL(rcm.credito,0) AS c5, IFNULL(rcm.base,0) AS c6, rcm.detalle AS c7, rcm.descripcion AS c8,
            rcm.tipo_detalle AS c9, rcm.fk_doc AS c10, rcm.fk_centro_costos AS c11
       FROM llx_integros_recibo_caja_movimientos rcm LEFT JOIN llx_cuentas_contables cc ON cc.codigo = rcm.fk_cuenta_contable
      WHERE rcm.fk_recibo_caja = ?`,
    [id],
  );
  for (let n = 1; n <= nLibres; n++) {
    await sp.leerFila(
      'tmp_rc_cur_libres',
      n,
      `t.v_fk_cuenta_contable = c.c1, t.v_cc_codigo = c.c2, t.v_cc_nombre = c.c3, t.v_val_debito = c.c4,
       t.v_val_credito = c.c5, t.v_base = c.c6, t.v_val_detalle = c.c7, t.v_descripcion_linea = c.c8,
       t.v_val_tipo_detalle = c.c9, t.v_val_fk_doc = c.c10, t.v_val_fk_centro_costos = c.c11`,
    );
    if (await sp.si('v_cc_codigo IS NULL')) {
      return revertir(
        'Error: El recibo de caja tiene una línea libre sin cuenta contable asignada.',
      );
    }
    if (await sp.si('v_val_credito <= 0 AND v_val_debito <= 0')) continue;
    if (await sp.si('v_val_credito > 0'))
      await sp.asignar(`v_naturaleza = 'C', v_valor = v_val_credito`);
    else await sp.asignar(`v_naturaleza = 'D', v_valor = v_val_debito`);
    if (
      await sp.si(
        `v_val_tipo_detalle IS NOT NULL AND v_val_tipo_detalle <> '' AND v_val_fk_doc IS NOT NULL`,
      )
    ) {
      await sp.asignar(
        'v_doc_amarre_ref = v_val_detalle, v_doc_amarre_type = v_val_tipo_detalle, v_fk_doc_final = v_val_fk_doc',
      );
    } else {
      await sp.asignar(
        'v_doc_amarre_ref = NULL, v_doc_amarre_type = NULL, v_fk_doc_final = p_id_recibo',
      );
    }
    await sp.asignar(
      `v_label_operation = IFNULL(NULLIF(v_descripcion_linea,''), v_val_observacion)`,
    );
    if (
      await sp.si(String.raw`v_val_detalle IS NOT NULL AND v_val_detalle REGEXP '^.*\\([0-9]+\\)$'`)
    ) {
      await sp.asignar(
        String.raw`v_cantidad = CAST(REGEXP_SUBSTR(v_val_detalle, '[0-9]+(?=\\)$)') AS UNSIGNED)`,
      );
      await sp.asignar(
        String.raw`v_detalle_final = TRIM(REGEXP_REPLACE(v_val_detalle, '\\([0-9]+\\)$', ''))`,
      );
    } else {
      await sp.asignar('v_cantidad = NULL, v_detalle_final = v_val_detalle');
    }
    await sp.ejecutar(
      `${ASIENTO} SELECT 1, p_id_recibo, v_fecha_asiento, 'recibo_caja', v_ref, v_fk_doc_final, v_doc_amarre_ref,
         v_doc_amarre_type, 0, v_detalle_final, v_cantidad, 2, IFNULL(v_fk_soc,0), '0', v_subledger, NULL, v_cc_codigo,
         IFNULL(v_cc_nombre,'SIN CUENTA'), v_label_operation, v_base, IF(v_naturaleza='D', v_valor, 0),
         IF(v_naturaleza='C', v_valor, 0), NULL, v_naturaleza, NOW(), v_fk_user, NOW(), NOW(), v_fk_user, ${DIARIO},
         v_val_fk_centro_costos FROM ${T}`,
    );
  }
  const [sumas] = await s.filas(
    `SELECT d > 0 AND c > 0 AND ROUND(d) = ROUND(c) AS ok,
            CONCAT('Error. No hay partida doble en el registro del documento. [Debito: ', ROUND(d), '][Credito: ', ROUND(c), ']') AS m
       FROM (SELECT IFNULL(SUM(debit), 0) AS d, IFNULL(SUM(credit), 0) AS c FROM llx_integros_accounting_bookkeeping
              WHERE doc_type = 'recibo_caja' AND piece_num = ?) x`,
    [id],
  );
  await sp.revisarAvisos();
  if (Number(sumas?.ok) !== 1) return revertir(texto(sumas?.m));

  if (await sp.si('v_recibo_tipo = 1')) {
    // La nota "Unknown table" de DROP … IF EXISTS no dispara el handler del procedimiento.
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_rc_facturas_pendientes');
    await sp.ejecutar(
      'CREATE TEMPORARY TABLE tmp_rc_facturas_pendientes ( fk_facture INT PRIMARY KEY, restante DECIMAL(24,2), datef DATE )',
    );
    await sp.ejecutar(
      `INSERT INTO tmp_rc_facturas_pendientes (fk_facture, restante, datef)
       SELECT rcd.fk_facture, rcd.amount, f.datef FROM llx_integros_recibo_caja_detail rcd
        INNER JOIN llx_facture f ON f.rowid = rcd.fk_facture WHERE rcd.fk_recibo_caja = ?`,
      [id],
    );
    const nPagos = await sp.abrirCursor(
      'tmp_rc_cur_pagos',
      `SELECT rcm.rowid AS c1, rcm.fk_metodo_pago AS c2, rcm.amount AS c3 FROM llx_integros_recibo_caja_metodos_pago rcm
        WHERE rcm.fk_recibo_caja = ? ORDER BY rcm.rowid ASC`,
      [id],
    );
    for (let n = 1; n <= nPagos; n++) {
      await sp.leerFila(
        'tmp_rc_cur_pagos',
        n,
        't.v_metodo_rowid = c.c1, t.v_metodo_fk_pago = c.c2, t.v_metodo_restante = c.c3',
      );
      const nPend = await sp.abrirCursor(
        'tmp_rc_cur_pendientes',
        `SELECT fk_facture AS c1, restante AS c2 FROM tmp_rc_facturas_pendientes WHERE restante > 0.001
          ORDER BY datef ASC, fk_facture ASC`,
      );
      for (let k = 1; ; k++) {
        if (await sp.si('v_metodo_restante <= 0.001')) break;
        if (k > nPend) break;
        await sp.leerFila(
          'tmp_rc_cur_pendientes',
          k,
          't.v_val_fac_id = c.c1, t.v_factura_restante = c.c2',
        );
        await sp.asignar('v_aplicar = LEAST(v_metodo_restante, v_factura_restante)');
        if (await sp.si('v_aplicar > 0.001')) {
          const pagado = await registrarPagoFactura(sp, pago);
          if (pagado.status !== 1) {
            await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_rc_facturas_pendientes');
            return revertir(
              pagado.message === null
                ? null
                : `Error registrando pago de factura: ${pagado.message}`,
            );
          }
          await sp.ejecutar(
            `UPDATE tmp_rc_facturas_pendientes p, ${T} t SET p.restante = p.restante - t.v_aplicar
              WHERE p.fk_facture = t.v_val_fac_id`,
          );
          await sp.asignar('v_metodo_restante = v_metodo_restante - v_aplicar');
        }
      }
    }
    // La nota "Unknown table" de DROP … IF EXISTS no dispara el handler del procedimiento.
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_rc_facturas_pendientes');
  }
  if (await sp.si('v_recibo_tipo = 1')) {
    await sp.ejecutar(
      `UPDATE ${T} t JOIN (SELECT GROUP_CONCAT(f.ref SEPARATOR ', ') AS a,
                                 JSON_ARRAYAGG(JSON_OBJECT('fk_factura', rcd.fk_facture, 'Valor', ROUND(rcd.amount))) AS b
                            FROM llx_integros_recibo_caja_detail rcd JOIN llx_facture f ON f.rowid = rcd.fk_facture
                           WHERE rcd.fk_recibo_caja = ?) x
          SET t.v_refs_facturas_abono = x.a, t.v_facturas_afectadas = x.b`,
      [id],
    );
  } else {
    await sp.asignar('v_facturas_afectadas = JSON_ARRAY()');
  }
  await sp.asignar(`v_descripcion_entrada = CONCAT('Recibo de caja: ', v_ref)`);
  if (await sp.si('v_refs_facturas_abono IS NOT NULL')) {
    await sp.asignar(
      `v_descripcion_entrada = CONCAT(v_descripcion_entrada, ' | Abono facturas: ', v_refs_facturas_abono)`,
    );
  }
  await sp.asignar(
    `v_data_entrada = JSON_OBJECT( 'monto', ROUND(v_val_amount), 'tipo', 1, 'descripcion', v_descripcion_entrada,
       'fk_usuario', v_fk_user, 'facturas_afectadas', v_facturas_afectadas, 'refLocal', IFNULL(v_ref_local, ''),
       'fk_caja_local', IFNULL(v_fk_caja_local, ''), 'fk_client', IFNULL(v_fk_client, 0), 'metodos_pago', v_metodos_pago )`,
  );
  const ref = await sp.texto('v_ref');
  // CALL sp_pos_entrada_salida_crear_interna dentro de la misma transacción.
  const es = await crearEntradaSalida(
    s,
    (await sp.texto('CAST(v_data_entrada AS CHAR)')) ?? 'null',
  );
  if (es.status !== 0) {
    return revertir(
      es.message === null
        ? null
        : `Recibo de caja creado y validado pero la entrada de caja falló - se revirtió todo: ${es.message}`,
    );
  }
  r.idEntradaCaja = es.id;
  r.refEntradaCaja = es.ref;
  r.docContableStatus = es.docContableStatus;
  r.docContableMessage = es.docContableMessage;
  r.docContableId = es.docContableId;
  r.tipoDocContable = es.tipoDocContable;
  r.ref = ref;
  await s.confirmar();
  return fin(1, 'Recibo de caja creado, validado y con entrada de caja registrada correctamente.');
}

/**
 * sp_pos_recibo_caja_registrar_pago_factura con los valores de la llamada (v_val_fac_id,
 * v_aplicar, v_metodo_fk_pago, v_ref, v_fecha_asiento, v_fk_user). Su EXIT HANDLER no hace
 * ROLLBACK: devuelve status 2 y el recibo revierte.
 */
async function registrarPagoFactura(
  sp: ProcedimientoEmulado,
  p: ProcedimientoEmulado,
): Promise<{ status: number; message: string | null }> {
  const P = p.tabla;
  // Paso de parámetros (un error aquí es del CALL: lo atrapa el recibo). DECLARE reinicia las variables.
  await sp.ejecutar(
    `UPDATE ${P} p, ${T} t SET p.p_id_recibo = t.p_id_recibo, p.p_fk_factura = t.v_val_fac_id, p.p_monto = t.v_aplicar,
            p.p_fk_metodo_pago = t.v_metodo_fk_pago, p.p_ref_recibo = t.v_ref, p.p_fecha = t.v_fecha_asiento,
            p.p_fk_user = t.v_fk_user, p.v_ref_pago = NULL, p.v_ultimo = 0, p.v_paiement_id = NULL, p.v_bank_id = NULL,
            p.v_fk_type = NULL, p.v_saldo = NULL`,
  );
  try {
    // SELECT … ORDER BY ref DESC LIMIT 1 INTO v_ultimo: sin filas queda 0, y la siguiente sentencia
    // es IFNULL(v_ultimo, 0), así que asignar NULL da lo mismo.
    await p.ejecutar(
      `UPDATE ${P} p SET p.v_ultimo = (SELECT CAST(SUBSTRING(ref, 9) AS UNSIGNED) FROM llx_paiement
                                        WHERE ref LIKE CONCAT('PAY', DATE_FORMAT(p.p_fecha, '%y%m'), '-%')
                                        ORDER BY ref DESC LIMIT 1)`,
    );
    await p.asignar('v_ultimo = IFNULL(v_ultimo, 0)');
    await p.asignar(
      `v_ref_pago = CONCAT('PAY', DATE_FORMAT(p_fecha, '%y%m'), '-', LPAD(v_ultimo + 1, 4, '0'))`,
    );
    await p.ejecutar(
      `INSERT INTO llx_paiement (entity, ref, ref_ext, datec, datep, amount, multicurrency_amount, fk_paiement, num_paiement,
         note, fk_bank, fk_user_creat, statut, fk_export_compta, pos_change)
       SELECT 1, v_ref_pago, '', NOW(), p_fecha, p_monto, p_monto, p_fk_metodo_pago, p_ref_recibo, p_ref_recibo, 0,
              p_fk_user, 1, 0, 0 FROM ${P}`,
    );
    await p.asignar('v_paiement_id = LAST_INSERT_ID()');
    await p.ejecutar(
      `INSERT INTO llx_paiement_facture (fk_paiement, fk_facture, amount, multicurrency_tx, multicurrency_amount)
       SELECT v_paiement_id, p_fk_factura, p_monto, 1, p_monto FROM ${P}`,
    );
    // Sin filas, su CONTINUE HANDLER FOR NOT FOUND deja v_fk_type en NULL.
    await p.ejecutar(
      `UPDATE ${P} p SET p.v_fk_type = (SELECT code FROM llx_c_paiement WHERE id = p.p_fk_metodo_pago AND entity = 1 LIMIT 1)`,
    );
    if (await p.si('v_fk_type IS NOT NULL')) {
      await p.ejecutar(
        `INSERT INTO llx_bank (datec, tms, datev, dateo, amount, label, fk_account, fk_user_author, fk_type, num_chq, rappro)
         SELECT NOW(), NOW(), DATE(p_fecha), DATE(p_fecha), p_monto, '(CustomerInvoicePayment)', p_fk_metodo_pago,
                p_fk_user, v_fk_type, p_ref_recibo, 0 FROM ${P}`,
      );
      await p.asignar('v_bank_id = LAST_INSERT_ID()');
      await p.ejecutar(
        `UPDATE llx_paiement pa, ${P} p SET pa.fk_bank = p.v_bank_id WHERE pa.rowid = p.v_paiement_id`,
      );
    }
    await p.ejecutar(
      `INSERT INTO llx_integros_paiement_rel (fk_documento, tipo_documento, fk_paiement, tipo_paiement, fk_factura,
         tipo_factura, monto, naturaleza, fk_documento_cruzado, tipo_documento_cruzado, fk_user_creation, date_creation)
       SELECT p_id_recibo, 0, v_paiement_id, 'customer', p_fk_factura, 'customer_invoice', p_monto, 'normal', NULL, NULL,
              p_fk_user, NOW() FROM ${P}`,
    );
    // Sin filas, v_saldo sigue NULL (igual que asignar NULL).
    await p.ejecutar(
      `UPDATE ${P} p SET p.v_saldo = (SELECT ROUND(f.total_ttc - IFNULL((SELECT SUM(pf.amount) FROM llx_paiement_facture pf
                                                                         WHERE pf.fk_facture = f.rowid), 0), 2)
                                        FROM llx_facture f WHERE f.rowid = p.p_fk_factura)`,
    );
    if (await p.si('v_saldo <= 0')) {
      await p.ejecutar(
        `UPDATE llx_facture f, ${P} p SET f.fk_statut = 2, f.paye = 1, f.fk_user_closing = p.p_fk_user, f.date_closing = NOW()
          WHERE f.rowid = p.p_fk_factura`,
      );
    }
    return { status: 1, message: 'OK' };
  } catch (error) {
    const mensaje = mensajeErrorSql(error);
    if (mensaje === null) throw error;
    return { status: 2, message: `Error SQL: ${mensaje}`.slice(0, 500) };
  }
}
