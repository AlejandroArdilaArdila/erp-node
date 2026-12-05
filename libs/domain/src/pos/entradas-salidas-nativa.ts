import type { SesionLegado } from '@erp/database';

/**
 * Entradas/salidas de caja en TypeScript (etapa 14): port de sp_pos_entrada_salida_crear
 * (_interna) y sp_pos_generar_documento_contable_entrada_salida (recibo de caja o comprobante de
 * egreso de las operaciones de corresponsal), con las mismas sentencias, tipos y mensajes.
 *
 * Se conserva tal cual (B10, ya documentado):
 *  - el movimiento se guarda en autocommit y el documento contable en su propia transacción: si
 *    el documento falla, el movimiento queda sin documento (status 0 con docContableStatus 2);
 *  - un error SQL del movimiento responde status 1 (el éxito es 0);
 *  - el documento contable se cancela también ante una ADVERTENCIA de MySQL (el procedimiento
 *    tiene EXIT HANDLER FOR SQLEXCEPTION, SQLWARNING): aquí se revisa @@warning_count después de
 *    cada sentencia;
 *  - numeración ES/RC/CE con MAX()+1, protegida por el candado de documentos de quien llama.
 *
 * Devuelve la misma fila que el SELECT de sp_pos_entrada_salida_crear.
 */

export interface RespuestaEntradaSalida {
  id: number;
  ref: string | null;
  status: number;
  message: string | null;
  docContableStatus: number | null;
  docContableMessage: string | null;
  docContableId: number | null;
  tipoDocContable: number | null;
}

type Fila = Record<string, unknown>;
const txt = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
};
const ent = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const uno = async (s: SesionLegado, sql: string, p: unknown[] = []): Promise<Fila | undefined> =>
  (await s.filas(sql, p))[0];

class ErrorSql extends Error {
  constructor(readonly mensaje: string) {
    super(mensaje);
  }
}

/** sp_pos_entrada_salida_crear(p_data). */
export async function crearEntradaSalida(
  s: SesionLegado,
  datosJson: string,
): Promise<RespuestaEntradaSalida> {
  const r: RespuestaEntradaSalida = {
    id: 0,
    ref: null,
    status: 0,
    message: '',
    docContableStatus: null,
    docContableMessage: null,
    docContableId: null,
    tipoDocContable: null,
  };
  // CALL sp(CAST(? AS JSON)): un JSON inválido falla antes de entrar al procedimiento (se lanza).
  await s.filas('SELECT CAST(? AS JSON) IS NULL AS n', [datosJson]);
  try {
    // SET v_x = JSON_EXTRACT(p_data, …): las variables del procedimiento son tipadas y corre en
    // modo estricto, así que un valor fuera de rango o muy largo es un error, no un recorte. Una
    // tabla temporal con columnas del mismo nombre y tipo da los mismos errores y mensajes.
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_es_parametros');
    await s.ejecutar(
      `CREATE TEMPORARY TABLE tmp_es_parametros (v_monto INT, v_tipo TINYINT, v_descripcion VARCHAR(255),
         v_fk_usuario INT, v_facturas_afectadas JSON, v_ref_local VARCHAR(255), v_fk_caja_local VARCHAR(30),
         v_fk_client INT, v_fk_product INT, v_metodos_pago JSON) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    );
    let d: Fila | undefined;
    try {
      await s.ejecutar(
        `INSERT INTO tmp_es_parametros
         SELECT JSON_EXTRACT(j, '$.monto') + 0, JSON_EXTRACT(j, '$.tipo') + 0,
                JSON_UNQUOTE(JSON_EXTRACT(j, '$.descripcion')), JSON_EXTRACT(j, '$.fk_usuario') + 0,
                JSON_EXTRACT(j, '$.facturas_afectadas'), JSON_UNQUOTE(JSON_EXTRACT(j, '$.refLocal')),
                JSON_UNQUOTE(JSON_EXTRACT(j, '$.fk_caja_local')), JSON_EXTRACT(j, '$.fk_client') + 0,
                JSON_EXTRACT(j, '$.fk_product') + 0, JSON_EXTRACT(j, '$.metodos_pago')
           FROM (SELECT CAST(? AS JSON) AS j) x`,
        [datosJson],
      );
      d = await uno(
        s,
        `SELECT v_monto AS monto, v_tipo AS tipo, v_descripcion AS descripcion, v_fk_usuario AS usuario,
                CAST(v_facturas_afectadas AS CHAR) AS facturas, v_ref_local AS ref_local, v_fk_caja_local AS caja,
                v_fk_client AS cliente, v_fk_product AS producto, CAST(v_metodos_pago AS CHAR) AS metodos
           FROM tmp_es_parametros`,
      );
    } finally {
      await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_es_parametros');
    }
    const monto = ent(d?.monto);
    const tipo = ent(d?.tipo);
    const usuario = ent(d?.usuario);
    const refLocal = txt(d?.ref_local);
    const caja = txt(d?.caja);
    const cliente = ent(d?.cliente);
    const producto = ent(d?.producto);

    const duplicado = async (excluir: number | null) =>
      uno(
        s,
        `SELECT id, ref FROM llx_pos_entrada_salidas WHERE ref_local = ?${excluir !== null ? ' AND id <> ?' : ''} LIMIT 1`,
        excluir !== null ? [refLocal, excluir] : [refLocal],
      );
    if (refLocal !== null && refLocal !== '') {
      const dup = await duplicado(null);
      if (dup && dup.id !== null) {
        return { ...r, message: 'Registro ya existe', id: Number(dup.id), ref: txt(dup.ref) };
      }
    }
    if ((monto ?? 0) <= 0) return { ...r, status: 1, message: 'El monto debe ser mayor a cero' };
    // v_tipo NOT IN (1,2) con NULL no es verdadero: el procedimiento sigue.
    if (tipo !== null && tipo !== 1 && tipo !== 2) {
      return { ...r, status: 1, message: 'Tipo inválido (1=Entrada, 2=Salida)' };
    }
    if ((usuario ?? 0) <= 0) {
      return { ...r, status: 1, message: 'fk_usuario inválido o no autenticado' };
    }
    let apertura: number | null = 0;
    const ap =
      caja !== null && caja !== ''
        ? await uno(
            s,
            'SELECT rowid FROM llx_integrospos_terminal_aperturacierre WHERE ref_local = ? ORDER BY rowid DESC LIMIT 1',
            [caja],
          )
        : await uno(
            s,
            'SELECT rowid FROM llx_integrospos_terminal_aperturacierre WHERE fk_user = ? AND estado = 1 ORDER BY rowid DESC LIMIT 1',
            [usuario],
          );
    if (ap) apertura = ent(ap.rowid);
    apertura = apertura ?? 0;
    const num = await uno(
      s,
      `SELECT CONCAT('ES', DATE_FORMAT(CURDATE(), '%m'), DATE_FORMAT(CURDATE(), '%y'), '-',
                     LPAD(IFNULL(MAX(CAST(SUBSTRING(ref, 8, 7) AS UNSIGNED)), 0) + 1, 7, '0')) AS ref
         FROM llx_pos_entrada_salidas WHERE ref LIKE 'ES____-_______' AND ref NOT LIKE '(PROV%'`,
    );
    r.ref = txt(num?.ref);
    const ins = await s.ejecutar(
      `INSERT INTO llx_pos_entrada_salidas (ref, monto, tipo, fecha, fk_usuario, descripcion, fk_cierre, facturas_afectadas,
         fk_client, ref_local, fk_apertura, fk_product, metodos_pago)
       VALUES (?, ?, ?, NOW(), ?, IFNULL(?, ''), 0, IFNULL(CAST(? AS JSON), JSON_ARRAY()), NULLIF(?, 0), IFNULL(?, ''),
               NULLIF(?, 0), NULLIF(?, 0), CAST(? AS JSON))`,
      [
        r.ref,
        monto,
        tipo,
        usuario,
        txt(d?.descripcion),
        txt(d?.facturas),
        cliente,
        refLocal,
        apertura,
        producto,
        txt(d?.metodos),
      ],
    );
    r.id = ins.insertId;
    if (refLocal !== null && refLocal !== '') {
      const dup = await duplicado(r.id);
      if (dup && dup.id !== null) {
        await s.ejecutar('DELETE FROM llx_pos_entrada_salidas WHERE id = ?', [r.id]);
        return { ...r, message: 'Registro ya existe', id: Number(dup.id), ref: txt(dup.ref) };
      }
    }
    r.status = 0;
    r.message = 'Registro creado correctamente';
    if ((producto ?? 0) > 0) {
      const doc = await documentoContable(s, producto, cliente, monto, r.ref, usuario);
      r.docContableStatus = doc.status;
      r.docContableMessage = doc.message;
      r.docContableId = doc.id;
      r.tipoDocContable = doc.tipo;
      if (doc.status === 1 && doc.id !== null) {
        await s.ejecutar(
          'UPDATE llx_pos_entrada_salidas SET fk_doc_contable = ?, tipo_doc_contable = ? WHERE id = ?',
          [doc.id, doc.tipo, r.id],
        );
      }
    }
    return r;
  } catch (error) {
    // EXIT HANDLER del movimiento: status 1 con el error (sin ROLLBACK: lo hecho queda).
    const e = error as { sqlState?: string; sqlMessage?: string };
    if (e?.sqlState === undefined) throw error;
    r.status = 1;
    r.message = `Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`.slice(0, 255);
    return r;
  }
}

/** sp_pos_generar_documento_contable_entrada_salida → recibo de caja (consignación) o egreso (retiro). */
async function documentoContable(
  s: SesionLegado,
  producto: number | null,
  cliente: number | null,
  monto: number | null,
  ref: string | null,
  usuario: number | null,
): Promise<{ status: number; message: string | null; id: number | null; tipo: number | null }> {
  let enTransaccion = false;
  /** EXIT HANDLER FOR SQLEXCEPTION, SQLWARNING: una advertencia también cancela. */
  const sinAvisos = async () => {
    // SHOW WARNINGS directo: un SELECT @@warning_count antes las borraría.
    const [m] = await s.filas('SHOW WARNINGS LIMIT 1');
    if (m) throw new ErrorSql(txt(m.Message) ?? '');
  };
  const ej = async (sql: string, p: unknown[] = []) => {
    const x = await s.ejecutar(sql, p);
    await sinAvisos();
    return x;
  };
  try {
    if ((producto ?? 0) <= 0) return { status: 1, message: '', id: null, tipo: null };
    let consignacion: number | null = 0;
    let retiro: number | null = 0;
    let plantilla: number | null = 0;
    const pe = await uno(
      s,
      `SELECT IFNULL(consignacion, 0) AS c, IFNULL(retiro, 0) AS r, CAST(NULLIF(fk_plantilla_contable, '') AS UNSIGNED) AS p
         FROM llx_product_extrafields WHERE fk_object = ?`,
      [producto],
    );
    await sinAvisos();
    if (pe) {
      consignacion = ent(pe.c);
      retiro = ent(pe.r);
      plantilla = ent(pe.p);
    }
    if (consignacion === 0 && retiro === 0) return { status: 1, message: '', id: null, tipo: null };
    if (consignacion === 1 && retiro === 1) {
      return {
        status: 2,
        message:
          'El producto tiene consignacion y retiro activos simultáneamente, verifique la configuración',
        id: null,
        tipo: null,
      };
    }
    if ((plantilla ?? 0) <= 0) {
      return {
        status: 2,
        message: 'El producto no tiene plantilla contable configurada',
        id: null,
        tipo: null,
      };
    }
    if ((cliente ?? 0) <= 0) {
      return {
        status: 2,
        message: 'fk_client es requerido para operaciones de corresponsal',
        id: null,
        tipo: null,
      };
    }
    if ((monto ?? 0) <= 0) {
      return { status: 2, message: 'El monto debe ser mayor a cero', id: null, tipo: null };
    }
    const esConsignacion = consignacion === 1;
    const filtro = esConsignacion ? 13 : 12;
    const observacion = `${esConsignacion ? 'Consignación' : 'Retiro'} - ${ref ?? ''}`;
    const tipoDoc = esConsignacion ? 1 : 2;
    const cuentas = await s.filas(
      `SELECT cuenta, naturaleza FROM llx_integros_plantillas_contables_cuentas
        WHERE fk_plantilla = ? AND tipo_doc = ? AND tipo_contribuyente = 2`,
      [plantilla, filtro],
    );
    if (cuentas.length === 0) {
      return {
        status: 2,
        message:
          'La plantilla no tiene líneas configuradas para este tipo de documento y contribuyente',
        id: null,
        tipo: tipoDoc,
      };
    }
    const [tabla, tablaMov, fkMov, docType, prefijo] = esConsignacion
      ? [
          'llx_integros_recibo_caja',
          'llx_integros_recibo_caja_movimientos',
          'fk_recibo_caja',
          'recibo_caja',
          'RC',
        ]
      : [
          'llx_integros_comprobantes_egresos',
          'llx_integros_comprobantes_egresos_movimientos',
          'fk_egreso',
          'certificado_egreso',
          'CE',
        ];
    await s.iniciar();
    enTransaccion = true;
    const ins = await ej(
      `INSERT INTO ${tabla} (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement, tipo, amount, fk_medio_pago, observacion, estado,
         fecha_recibido, cuenta_contable_ingreso, fk_user_creat, date_creation, fk_user_modif, date_modif)
       VALUES ('(PROV)', 1, NOW(), ?, 2, NULL, 3, 0, NULL, ?, 0, NOW(), NULL, ?, NOW(), ?, NOW())`,
      [cliente, observacion, usuario, usuario],
    );
    const idDoc = ins.insertId;
    await ej(`UPDATE ${tabla} SET ref = ? WHERE rowid = ?`, [`(PROV${idDoc})`, idDoc]);
    for (const c of cuentas) {
      await ej(
        `INSERT INTO ${tablaMov} (${fkMov}, entity, fk_cuenta_contable, detalle, fk_centro_costos, base, tipo_detalle, fk_doc,
           descripcion, debito, credito)
         VALUES (?, 1, ?, ?, NULL, 0, NULL, NULL, ?, CAST(IF(CAST(? AS CHAR(2)) COLLATE utf8mb4_general_ci = 'D', ?, 0) AS DECIMAL(24,2)),
                 CAST(IF(CAST(? AS CHAR(2)) COLLATE utf8mb4_general_ci = 'C', ?, 0) AS DECIMAL(24,2)))`,
        [idDoc, c.cuenta, observacion, observacion, c.naturaleza, monto, c.naturaleza, monto],
      );
    }
    const nf = await uno(
      s,
      `SELECT CONCAT(?, DATE_FORMAT(CURDATE(), '%m'), DATE_FORMAT(CURDATE(), '%y'), '-',
                     LPAD(IFNULL(MAX(CAST(SUBSTRING(ref, 8, 7) AS UNSIGNED)), 0) + 1, 7, '0')) AS ref
         FROM ${tabla} WHERE ref LIKE CONCAT(?, '____-_______') AND ref NOT LIKE '(PROV%' AND entity = 1`,
      [prefijo, prefijo],
    );
    await sinAvisos();
    const refFinal = txt(nf?.ref);
    await ej(
      `UPDATE ${tabla} SET ref = ?, estado = 10, fk_user_modif = ?, date_modif = NOW() WHERE rowid = ?`,
      [refFinal, usuario, idDoc],
    );
    await ej(
      'DELETE FROM llx_integros_accounting_bookkeeping WHERE doc_type = ? AND piece_num = ?',
      [docType, idDoc],
    );
    await ej(
      `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc, doc_amarre_ref,
         doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code, subledger_account,
         subledger_label, numero_compte, label_compte, label_operation, base, debit, credit, montant, sens, date_lim_reglement,
         fk_user_author, date_creation, tms, fk_user, code_journal, journal_label, fk_centro_costos)
       SELECT 1, ?, CURDATE(), ?, ?, ?, NULL, NULL, 0, NULL, NULL, 2, IFNULL(?, 0), '0', 'N/A', NULL, m.fk_cuenta_contable,
              IFNULL(cc.nombre, 'SIN CUENTA'), ?, 0, m.debito, m.credito, NULL, IF(m.credito > 0, 'C', 'D'), NOW(), ?, NOW(),
              NOW(), ?, 'AC', 'Diario de compras - compras y devoluciones', NULL
         FROM ${tablaMov} m LEFT JOIN llx_cuentas_contables cc ON cc.codigo = m.fk_cuenta_contable WHERE m.${fkMov} = ?`,
      [idDoc, docType, refFinal, idDoc, cliente, observacion, usuario, usuario, idDoc],
    );
    const sum = await uno(
      s,
      `SELECT d > 0 AND c > 0 AND ROUND(d) = ROUND(c) AS ok,
              CONCAT('Error. No hay partida doble en el registro del documento. [Debito: ', ROUND(d), '][Credito: ', ROUND(c), ']') AS m
         FROM (SELECT IFNULL(SUM(debit), 0) AS d, IFNULL(SUM(credit), 0) AS c FROM llx_integros_accounting_bookkeeping
                WHERE doc_type = ? AND piece_num = ?) x`,
      [docType, idDoc],
    );
    if (Number(sum?.ok) !== 1) {
      await s.deshacer();
      enTransaccion = false;
      return { status: 2, message: txt(sum?.m), id: null, tipo: tipoDoc };
    }
    await s.confirmar();
    enTransaccion = false;
    return {
      status: 1,
      message: esConsignacion
        ? 'Recibo de Caja generado y validado'
        : 'Comprobante de Egreso generado y validado',
      id: idDoc,
      tipo: tipoDoc,
    };
  } catch (error) {
    const e = error as { sqlState?: string; sqlMessage?: string };
    const mensaje =
      error instanceof ErrorSql
        ? error.mensaje
        : e?.sqlState !== undefined
          ? (e.sqlMessage ?? '')
          : null;
    if (mensaje === null) throw error;
    // EXIT HANDLER: ROLLBACK (aunque no haya transacción abierta) y status 2.
    if (enTransaccion) await s.deshacer();
    return { status: 2, message: `Error SQL: ${mensaje}`.slice(0, 255), id: null, tipo: null };
  }
}
