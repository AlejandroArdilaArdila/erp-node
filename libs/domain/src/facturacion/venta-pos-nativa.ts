import { Injectable, Logger } from '@nestjs/common';
import { ConsultasPdoLegado, type SesionLegado } from '@erp/database';
import { marcarStockTienda } from '@erp/domain/tienda-en-linea';
import {
  acumularPuntosFidelizacion,
  aplicarCupon,
  asignarResolucionFactura,
  candadoPagos,
  cerrarFactura,
  cerrarFacturaCredito,
  crearFacturaHeader,
  estadoCupoCreditoJson,
  facturasVencidasJson,
  insertarCoordenadas,
  insertarDomicilio,
  liberarNumero,
  recalcularTotalesFactura,
  registrarEventoFactura,
  registrarPago,
  upsertExtrafieldsFactura,
  validarAperturaCaja,
} from './venta-pos-pasos.js';
import { crearLineasFactura } from './venta-pos-lineas.js';
import {
  avanzarConNumeroLocal,
  type ConfigNumeracion,
  configNumeracion,
  tomarConsecutivo,
} from './venta-pos-numeracion.js';
import {
  candadoTareaFactura,
  encolarTarea,
  mensajeErrorSql,
  procesarAsientos,
  procesarJsonDian,
} from './venta-pos-tareas.js';
import { candadoDeVenta, type ResultadoVentaPos } from './venta-pos.repositorio.js';

/** Nombres de los 50 parámetros de `sp_pos_validar_factura_pos`, en orden. */
export const PARAMETROS_VALIDAR_FACTURA_POS = [
  'fk_facture',
  'fecha',
  'socid',
  'employee_id',
  'pos_source',
  'note_private',
  'nivel_precio_global',
  'cash_id',
  'lineas',
  'metodos_pago',
  'tipo_fac',
  'ref_local',
  'efectivo',
  'regreso',
  'modo',
  'tipo_numeracion',
  'from_app',
  'ref_local_apertura',
  'direccion_entrega',
  'telefono_entrega',
  'detalle_entrega',
  'numero_bolsas',
  'fk_tipo_domicilio',
  'lat',
  'lng',
  'id_coupon',
  'total_field',
  'eliminar_item',
  'es_cotizacion',
  'autorizacion',
  'app',
  'fecha_pos',
  'tuvo_error',
  'detalle_error',
  'numeracion_local',
  'num_fac_local',
  'consecutivo_local',
  'cufe_local',
  'qr_local',
  'resolucion_local',
  'resolucion_numero_local',
  'software_id_local',
  'fecha_factura_local',
  'note_public',
  'desbloquear',
  'lineas_calculadas',
  'retefuente',
  'reteica',
  'reteiva',
  'nota_facturacion',
] as const;

type Nombre = (typeof PARAMETROS_VALIDAR_FACTURA_POS)[number];
type Parametros = Record<Nombre, unknown>;

/** Resultado del cuerpo de la venta (tmp_resultado_crear_ticket_v1 del procedimiento). */
interface ResultadoTicket {
  idFactura: number | null;
  ref: string | null;
  totalHt: unknown;
  totalTva: unknown;
  status: number;
  message: string;
  statusAsientos: unknown;
  messageAsientos: unknown;
  /** H1: el número se toma al final; si la venta falla no se consumió ninguno (ref null). */
  numeroAlFinal?: boolean;
}

/** Venta fallida con numeración al final: no hay número que devolver (el procedimiento devolvía el liberado). */
function sinNumeroSiFallo(r: ResultadoTicket): ResultadoTicket {
  if (r.status !== 1 && r.numeroAlFinal) r.ref = null;
  return r;
}

/** Candado de una cotización existente mientras se actualiza o factura (B36). */
const candadoCotizacion = (idFactura: number) => `cotizacion-pos:${idFactura}`;

/**
 * Líneas a guardar al actualizar una cotización (las que no traen accion
 * "eliminar"), con las mismas columnas y tipos que sp_pos_crear_ticket_v1.
 */
const LINEAS_A_GUARDAR = `SELECT CAST(IFNULL((
  SELECT JSON_ARRAYAGG(JSON_OBJECT(
      'idProduct', idProduct, 'cant', cant, 'precio', precio, 'tva_tx', tva_tx,
      'nivelPrecio', nivelPrecio, 'descuento', descuento, 'discount', discount,
      'lote', lote, 'fk_plantilla', fk_plantilla, 'observaciones', observaciones, 'note', note,
      'localtax1_tx', localtax1_tx, 'localtax1_type', localtax1_type,
      'localtax2_tx', localtax2_tx, 'localtax2_type', localtax2_type,
      'descuentoPorcentaje', descuentoPorcentaje, 'precioUnitario', precioUnitario,
      'precioUnitarioConIva', precioUnitarioConIva, 'totalSinIva', totalSinIva,
      'totalIva', totalIva, 'totalConIva', totalConIva,
      'totalImpuestoLocal1', totalImpuestoLocal1, 'totalImpuestoLocal2', totalImpuestoLocal2,
      'costoUnitario', costoUnitario, 'ibua', ibua, 'icl', icl, 'adv', adv, 'icui', icui,
      'impuestoConsumo', impuestoConsumo, 'otrosImpuestos', otrosImpuestos,
      'retefuente', retefuente, 'reteica', reteica, 'reteiva', reteiva,
      'ventilation_retefuente', ventilation_retefuente, 'ventilation_reteica', ventilation_reteica, 'ventilation_reteiva', ventilation_reteiva,
      'tarifa_retencion_aplicada', tarifa_retencion_aplicada, 'base_retencion_aplicada', base_retencion_aplicada
  ))
  FROM JSON_TABLE(?, '$[*]' COLUMNS (
      idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant', precio DECIMAL(24,8) PATH '$.precio',
      tva_tx DECIMAL(7,4) PATH '$.tva_tx', nivelPrecio INT PATH '$.nivelPrecio', descuento DECIMAL(24,8) PATH '$.descuento',
      discount DOUBLE PATH '$.discount', lote VARCHAR(128) PATH '$.lote', fk_plantilla INT PATH '$.fk_plantilla',
      observaciones VARCHAR(255) PATH '$.observaciones', note VARCHAR(255) PATH '$.note', accion VARCHAR(20) PATH '$.accion',
      localtax1_tx DECIMAL(7,4) PATH '$.localtax1_tx', localtax1_type VARCHAR(10) PATH '$.localtax1_type',
      localtax2_tx DECIMAL(7,4) PATH '$.localtax2_tx', localtax2_type VARCHAR(10) PATH '$.localtax2_type',
      descuentoPorcentaje DOUBLE PATH '$.descuentoPorcentaje', precioUnitario DECIMAL(24,8) PATH '$.precioUnitario',
      precioUnitarioConIva DECIMAL(24,8) PATH '$.precioUnitarioConIva', totalSinIva DECIMAL(24,8) PATH '$.totalSinIva',
      totalIva DECIMAL(24,8) PATH '$.totalIva', totalConIva DECIMAL(24,8) PATH '$.totalConIva',
      totalImpuestoLocal1 DECIMAL(24,8) PATH '$.totalImpuestoLocal1', totalImpuestoLocal2 DECIMAL(24,8) PATH '$.totalImpuestoLocal2',
      costoUnitario DECIMAL(24,8) PATH '$.costoUnitario', ibua DECIMAL(24,8) PATH '$.ibua', icl DECIMAL(24,8) PATH '$.icl',
      adv DECIMAL(24,8) PATH '$.adv', icui DECIMAL(24,8) PATH '$.icui',
      impuestoConsumo DECIMAL(24,8) PATH '$.impuestoConsumo', otrosImpuestos DECIMAL(24,8) PATH '$.otrosImpuestos',
      retefuente DECIMAL(24,8) PATH '$.retefuente', reteica DECIMAL(24,8) PATH '$.reteica', reteiva DECIMAL(24,8) PATH '$.reteiva',
      ventilation_retefuente INT PATH '$.ventilation_retefuente', ventilation_reteica INT PATH '$.ventilation_reteica', ventilation_reteiva INT PATH '$.ventilation_reteiva',
      tarifa_retencion_aplicada DECIMAL(24,8) PATH '$.tarifa_retencion_aplicada', base_retencion_aplicada DECIMAL(24,8) PATH '$.base_retencion_aplicada'
  )) jtg
  WHERE LOWER(IFNULL(accion, 'guardar')) <> 'eliminar'
), JSON_ARRAY()) AS CHAR) AS j`;

/** eliminarItems: borra las líneas de productos que ya no vienen (sentencias del procedimiento). */
const ELIMINAR_ITEMS = [
  `DELETE FROM llx_facturedet_extrafields WHERE fk_object IN ( SELECT rowid FROM llx_facturedet WHERE fk_facture = ? AND fk_product > 0 AND fk_product NOT IN ( SELECT IFNULL(idProduct,0) FROM JSON_TABLE(?, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR )) jtx ) )`,
  `DELETE FROM llx_facturedet WHERE fk_facture = ? AND fk_product > 0 AND fk_product NOT IN ( SELECT IFNULL(idProduct,0) FROM JSON_TABLE(?, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR )) jtx )`,
];

/** Error de SQL dentro del cuerpo: el EXIT HANDLER de sp_pos_crear_ticket_v1. */
class ErrorSqlVenta extends Error {}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
/** Texto de un valor escalar de MySQL (NULL → ''). */
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

/**
 * Venta POS orquestada desde TypeScript: port de `sp_pos_validar_factura_pos`
 * y de `sp_pos_crear_ticket_v1` (venta nueva y actualización de una cotización
 * existente), con las mismas sentencias de sus subprocedimientos (ver
 * docs/venta-pos-nativa.md: qué sigue siendo procedimiento).
 *
 * Diferencias con el procedimiento (docs/analisis-venta-pos.md):
 * - H1: el número se toma con un candado por resolución (GET_LOCK) alrededor del
 *   cálculo y del encabezado: no hay choques 1062 ni la cascada de hasta 30
 *   reintentos con SLEEP (se conserva un reintento por si apipos numera a la vez);
 * - H7: el upsert de stock usa `AS nuevo … reel + nuevo.reel` en vez de
 *   `VALUES(reel)` (obsoleto en MySQL 9: ocultaba el error real);
 * - H8: un deadlock en el cuerpo lanza la excepción (el servicio reintenta la
 *   venta completa) en vez de devolverse como AUTH_ERROR.
 */
@Injectable()
export class VentaPosNativa {
  private readonly logger = new Logger(VentaPosNativa.name);

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async validar(valores: unknown[], refLocal: string): Promise<ResultadoVentaPos> {
    const p = Object.fromEntries(
      PARAMETROS_VALIDAR_FACTURA_POS.map((n, i) => [n, valores[i] ?? null]),
    ) as Parametros;
    return this.consultas.sesion(async (s) => {
      await s.bloquear(candadoDeVenta(refLocal));
      try {
        return await this.validarFacturaPos(s, p);
      } finally {
        await s.soltar(candadoDeVenta(refLocal));
      }
    });
  }

  /** Port de sp_pos_validar_factura_pos. */
  private async validarFacturaPos(s: SesionLegado, p: Parametros): Promise<ResultadoVentaPos> {
    const responder = async (reason: string, json: string, args: unknown[]) => {
      const [f] = await s.filas(`SELECT ${json} AS j`, args);
      return { reason, responseJson: txt(f?.j) };
    };
    const requerido = (mensaje: string) =>
      responder('REQUIRED_FIELD', "JSON_OBJECT('error', ?)", [mensaje]);

    // Validaciones con las mismas conversiones de tipo que el procedimiento.
    const [chk] = await s.filas(
      `SELECT IFNULL(CAST(? AS SIGNED), 0) <= 0 AS sin_cliente, IFNULL(CAST(? AS SIGNED), 0) <= 0 AS sin_empleado,
              CAST(IFNULL(?, '0') AS UNSIGNED) NOT IN (1, 2, 3) AS tipo_invalido,
              (? IS NULL OR JSON_LENGTH(?) = 0) AS sin_lineas,
              TRIM(IFNULL(?, '')) AS ref_local, IFNULL(CAST(? AS SIGNED), 0) AS fk_facture,
              LOWER(IFNULL(?, '')) AS modo`,
      [p.socid, p.employee_id, p.tipo_fac, p.lineas, p.lineas, p.ref_local, p.fk_facture, p.modo],
    );
    if (num(chk.sin_cliente)) return requerido("El campo 'customerId' es obligatorio.");
    if (num(chk.sin_empleado)) return requerido("El campo 'employeeId' es obligatorio.");
    if (num(chk.tipo_invalido)) return requerido("El campo 'tipo_fac' debe ser 1, 2 o 3.");
    if (num(chk.sin_lineas)) {
      return requerido(
        "El campo 'lines' es obligatorio y debe ser un arreglo con al menos un elemento.",
      );
    }
    let refLocal = txt(chk.ref_local);
    const fkOriginal = num(chk.fk_facture);
    const modo = txt(chk.modo);
    let fkFacture: number | null = p.fk_facture === null ? null : fkOriginal;

    /** ref_local y en_pedido de la factura existente (v_extra_* del procedimiento). */
    let extraRefLocal: unknown = null;
    let extraEnPedido: unknown = null;
    let extraPorRefLocal = false;
    if (refLocal !== '') {
      const [e] = await s.filas(
        'SELECT fk_object, ref_local, en_pedido FROM llx_facture_extrafields WHERE ref_local = ? LIMIT 1',
        [refLocal],
      );
      if (e) {
        extraPorRefLocal = true;
        extraRefLocal = e.ref_local;
        extraEnPedido = e.en_pedido;
        const extraFk = num(e.fk_object);
        if (fkOriginal <= 0 && modo !== 'provisional') {
          const [f] = await s.filas('SELECT ref FROM llx_facture WHERE rowid = ?', [extraFk]);
          const ref = typeof f?.ref === 'string' ? f.ref : null;
          if (ref !== null && !ref.startsWith('(PROV')) {
            return responder(
              'OK',
              "JSON_OBJECT('error', 1, 'message', 'Factura ya validada previamente.', 'idFactura', ?, 'referencia', ?)",
              [extraFk, ref],
            );
          }
        }
        fkFacture = extraFk;
      }
    }
    const existente = fkFacture !== null && fkFacture > 0;
    if (existente && !extraPorRefLocal) {
      const [e] = await s.filas(
        'SELECT ref_local, en_pedido FROM llx_facture_extrafields WHERE fk_object = ? LIMIT 1',
        [fkFacture],
      );
      if (e) {
        extraRefLocal = e.ref_local;
        extraEnPedido = e.en_pedido;
      }
    }
    if (!existente) {
      extraRefLocal = null;
      extraEnPedido = null;
    }

    if (refLocal === '' && modo === 'provisional') {
      const [g] = await s.filas(
        "SELECT IFNULL(NULLIF(?, ''), CONCAT(?, '-COT-', DATE_FORMAT(NOW(3), '%Y%m%d%H%i%s%f'), '-ERP')) AS r",
        [extraRefLocal, p.employee_id],
      );
      refLocal = txt(g.r);
    }
    if (modo === 'provisional' && existente) {
      // Comparación con la intercalación de la base, como el procedimiento.
      const [d] = await s.filas(
        "SELECT CONVERT(IFNULL(?, '') USING utf8mb4) COLLATE utf8mb4_general_ci <> CONVERT(? USING utf8mb4) COLLATE utf8mb4_general_ci AS distinto",
        [extraRefLocal, refLocal],
      );
      if (num(d.distinto)) {
        await s.ejecutar(
          `INSERT INTO llx_facture_extrafields (fk_object, ref_local) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE ref_local = VALUES(ref_local)`,
          [fkFacture, refLocal],
        );
      }
    }
    if (refLocal === '') return requerido("El campo 'refLocal' es obligatorio.");
    if (modo !== 'provisional' && existente && extraEnPedido !== null) {
      await s.ejecutar('UPDATE llx_facture_extrafields SET en_pedido = NULL WHERE fk_object = ?', [
        fkFacture,
      ]);
    }

    await s.ejecutar("SET @pos_nota_facturacion = NULLIF(TRIM(?), '')", [p.nota_facturacion]);
    let r: ResultadoTicket;
    try {
      r =
        existente && fkFacture !== null
          ? await this.actualizarCotizacion(s, p, refLocal, fkFacture)
          : await this.crearTicket(s, p, refLocal);
    } finally {
      await s.ejecutar('SET @pos_nota_facturacion = NULL');
    }

    await s.ejecutar(
      'UPDATE llx_societe_extrafields SET autorizacion_credito = 0 WHERE fk_object = ?',
      [p.socid],
    );
    if (r.status !== 1 || r.idFactura === null) {
      // La cotización que no se pudo facturar queda "en pedido" (como el procedimiento).
      if (existente && !num(p.es_cotizacion)) {
        await s.ejecutar('UPDATE llx_facture_extrafields SET en_pedido = 1 WHERE fk_object = ?', [
          fkFacture,
        ]);
      }
      const mensaje = r.message;
      const [aut] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 0 AS sin', [
        p.autorizacion,
      ]);
      if (num(aut.sin) && mensaje.includes('Facturas vencidas')) {
        const json = await facturasVencidasJson(s, p.socid);
        return responder(
          'FACTURAS_VENCIDAS',
          "JSON_OBJECT('error', 'El cliente tiene facturas vencidas, no se puede confirmar el pedido.', 'facturas_vencidas', CAST(IFNULL(?, JSON_ARRAY()) AS JSON))",
          [json],
        );
      }
      if (num(aut.sin) && mensaje.includes('supera el cupo disponible')) {
        const json = await estadoCupoCreditoJson(s, p.socid);
        return responder(
          'CUPO_EXCEDIDO',
          "JSON_MERGE_PATCH(JSON_OBJECT('error', ?), CAST(IFNULL(?, JSON_OBJECT()) AS JSON))",
          [mensaje, json],
        );
      }
      const args = [r.idFactura, r.ref, r.status, r.message];
      const cuerpo = "JSON_OBJECT('idFactura', ?, 'ref', ?, 'status', ?, 'message', ?)";
      if (mensaje.includes('Duplicate entry') && mensaje.includes('idx_facture_uk_facnumber')) {
        return responder('DUPLICATE_NUMBERING', cuerpo, args);
      }
      return responder(r.status === 0 ? 'REJECTED' : 'AUTH_ERROR', cuerpo, args);
    }

    if (modo !== 'provisional') await asignarResolucionFactura(s, r.idFactura);
    const [ret] = await s.filas(
      `SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS desbloquear, NULLIF(TRIM(?), '') IS NOT NULL AS nota`,
      [p.desbloquear, p.nota_facturacion],
    );
    if (
      num(ret.desbloquear) ||
      p.retefuente !== null ||
      p.reteica !== null ||
      p.reteiva !== null ||
      num(ret.nota)
    ) {
      await s.ejecutar(
        `UPDATE llx_facture_extrafields
            SET bloqueo_usuario = IF(IFNULL(?, 0) = 1, 0, bloqueo_usuario),
                retefuente = IFNULL(?, retefuente), reteica = IFNULL(?, reteica), reteiva = IFNULL(?, reteiva),
                nota_facturacion = IFNULL(NULLIF(TRIM(?), ''), nota_facturacion)
          WHERE fk_object = ?`,
        [p.desbloquear, p.retefuente, p.reteica, p.reteiva, p.nota_facturacion, r.idFactura],
      );
    }
    if (modo === 'provisional') {
      return responder(
        'OK',
        "JSON_OBJECT('status', 1, 'message', 'OK', 'idFactura', ?, 'refLocal', ?)",
        [r.idFactura, refLocal],
      );
    }
    const [loc] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS local', [
      p.numeracion_local,
    ]);
    if (num(loc.local)) {
      return responder(
        'OK',
        "JSON_OBJECT('success', CAST(TRUE AS JSON), 'idFactura', ?, 'num_referencia', ?, 'statusAsientos', ?, 'messageAsientos', ?)",
        [r.idFactura, r.ref, r.statusAsientos, r.messageAsientos],
      );
    }
    return responder(
      'OK',
      "JSON_OBJECT('error', 1, 'message', IFNULL(?, 'OK'), 'idFactura', ?, 'referencia', ?, 'statusAsientos', ?, 'messageAsientos', ?)",
      [r.message, r.idFactura, r.ref, r.statusAsientos, r.messageAsientos],
    );
  }

  /** Port de la rama "venta nueva" (p_fk_facture vacío) de sp_pos_crear_ticket_v1. */
  private async crearTicket(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
  ): Promise<ResultadoTicket> {
    const r: ResultadoTicket = {
      idFactura: null,
      ref: null,
      totalHt: null,
      totalTva: null,
      status: 1,
      message: '',
      statusAsientos: null,
      messageAsientos: null,
    };
    const fallar = (mensaje: string) => {
      r.status = 2;
      r.message = mensaje;
      r.idFactura = null;
      return r;
    };
    let headerSeparado = false;
    const liberar = async () => {
      if (headerSeparado && r.idFactura !== null) {
        await liberarNumero(s, r.idFactura);
      }
    };
    /** Corre un paso del cuerpo; un error de SQL hace lo del EXIT HANDLER del procedimiento. */
    const paso = async <T>(trabajo: () => Promise<T>): Promise<T> => {
      try {
        return await trabajo();
      } catch (error) {
        const e = error as { code?: string; sqlState?: string; sqlMessage?: string };
        if (e.sqlState === undefined) throw error;
        // H8: un deadlock o un lock wait timeout se reintenta completo desde el servicio.
        if (e.code === 'ER_LOCK_DEADLOCK' || e.code === 'ER_LOCK_WAIT_TIMEOUT') {
          await s.deshacer();
          await liberar();
          throw error;
        }
        await s.deshacer();
        await liberar();
        throw new ErrorSqlVenta(`Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`);
      }
    };

    try {
      return sinNumeroSiFallo(
        await this.cuerpoTicket(s, p, refLocal, r, fallar, liberar, paso, (v) => {
          headerSeparado = v;
        }),
      );
    } catch (error) {
      if (error instanceof ErrorSqlVenta) return sinNumeroSiFallo(fallar(error.message));
      throw error;
    }
  }

  private async cuerpoTicket(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
    r: ResultadoTicket,
    fallar: (m: string) => ResultadoTicket,
    liberar: () => Promise<void>,
    paso: <T>(t: () => Promise<T>) => Promise<T>,
    marcarHeaderSeparado: (v: boolean) => void,
  ): Promise<ResultadoTicket> {
    // Idempotencia (venta tipo 0 con ese ref_local; el candado de la venta la protege).
    const [existente] = await paso(() =>
      s.filas(
        `SELECT f.rowid, f.ref, f.total_ht, f.total_tva FROM llx_facture_extrafields fe
           JOIN llx_facture f ON f.rowid = fe.fk_object AND f.type = 0
          WHERE fe.ref_local = ? LIMIT 1`,
        [refLocal],
      ),
    );
    if (existente) {
      r.idFactura = num(existente.rowid);
      r.ref = txt(existente.ref);
      r.totalHt = existente.total_ht;
      r.totalTva = existente.total_tva;
      r.message = 'ref_local duplicada, retornando ticket existente';
      return r;
    }
    // LOWER(IFNULL(p_modo, 'normal')): NULL es normal, '' es inválido.
    const [mt] = await s.filas("SELECT LOWER(IFNULL(?, 'normal')) AS m, ? AS crudo", [
      p.modo,
      p.modo,
    ]);
    const modoFinal = txt(mt.m);
    if (!['normal', 'borrador', 'provisional'].includes(modoFinal)) {
      return fallar(
        `p_modo invalido [${txt(mt.crudo)}]. Valores validos: normal, borrador, provisional`,
      );
    }

    const { metodos, esCredito, categoriasPagos } = await paso(() => this.metodosDePago(s, p));
    if (esCredito && modoFinal !== 'normal') {
      return fallar('Venta a credito solo soportada en modo normal');
    }
    let condReglement = 0;
    if (esCredito) {
      const [c] = await paso(() =>
        s.filas(
          `SELECT IFNULL(NULLIF(IFNULL((SELECT cond_reglement FROM llx_societe WHERE rowid = ?), 0), 0),
                         (SELECT CAST(value AS UNSIGNED) FROM llx_const WHERE name = 'POS_TERMINOS_PAGO_DEFAULT' AND entity = 1 LIMIT 1)) AS c`,
          [p.socid],
        ),
      );
      condReglement = num(c.c);
      if (condReglement === 0) {
        return fallar(
          'Venta a credito requiere terminos de pago. Configure los terminos en la ficha del cliente o en la configuracion del modulo POS.',
        );
      }
    }

    // Stock (si no se permiten ventas sin stock).
    const [sinStock] = await paso(() =>
      s.filas(
        "SELECT (SELECT value FROM llx_const WHERE name = 'VENTAS_SIN_STOCK' AND entity = 1 LIMIT 1) IS NULL AS revisar",
      ),
    );
    if (num(sinStock.revisar)) {
      const lineas = await paso(() =>
        s.filas(
          `SELECT jt.idProduct, jt.cant,
                  (SELECT IFNULL(fk_product_type, 0) FROM llx_product WHERE rowid = jt.idProduct) AS tipo,
                  (SELECT CAST(IFNULL(lps.reel, 0) AS SIGNED) FROM llx_product_stock lps
                     LEFT JOIN llx_pos_cash lpc ON lpc.fk_warehouse = lps.fk_entrepot
                    WHERE lps.fk_product = jt.idProduct AND lpc.rowid = ? LIMIT 1) AS disponible,
                  EXISTS (SELECT 1 FROM llx_product_stock lps LEFT JOIN llx_pos_cash lpc ON lpc.fk_warehouse = lps.fk_entrepot
                           WHERE lps.fk_product = jt.idProduct AND lpc.rowid = ?) AS hay
             FROM JSON_TABLE(?, '$[*]' COLUMNS (idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant')) jt`,
          [p.cash_id, p.cash_id, p.lineas],
        ),
      );
      let disponible: number | null = null;
      const faltantes: string[] = [];
      for (const l of lineas) {
        // `(SELECT tipo) = 0`: un producto inexistente (NULL) no se revisa.
        if (l.tipo === null || num(l.tipo) !== 0) continue;
        if (num(l.hay)) disponible = num(l.disponible);
        const cant = txt(l.cant);
        if ((disponible ?? 0) < Number(cant)) {
          faltantes.push(
            `producto id ${txt(l.idProduct)} (disponible ${disponible ?? 0}, solicitado ${cant})`,
          );
        }
      }
      if (faltantes.length > 0) return fallar(`Stock insuficiente: ${faltantes.join(', ')}`);
    }

    const [apertura, stApertura, msgApertura] = await paso(() =>
      validarAperturaCaja(s, p.from_app ?? 0, p.ref_local_apertura, p.cash_id),
    );
    if (num(stApertura) !== 1) return fallar(txt(msgApertura));
    const idApertura = num(apertura);

    const modoReglement = metodos[0]?.idMetodo ?? null;
    const [statut, paye] = modoFinal === 'normal' ? (esCredito ? [1, 0] : [2, 1]) : [0, 0];
    const condHeader = esCredito ? condReglement : 1;
    const header = (ref: string | null) =>
      crearFacturaHeader(s, {
        ref,
        socid: p.socid,
        posSource: p.pos_source,
        modeReglement: modoReglement,
        condReglement: condHeader,
        notePrivate: p.note_private,
        employeeId: p.employee_id,
        fkStatut: statut,
        paye,
        type: 0,
        notePublic: p.note_public ?? '',
        fecha: p.fecha,
      });
    const [loc] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS local', [
      p.numeracion_local,
    ]);

    let refHeader: string | null = null;
    /** Resolución con la que se numera al final (venta normal sin numeración local). */
    let numeracion: ConfigNumeracion | null = null;
    if (modoFinal === 'provisional') {
      await s.iniciar();
      const [id, ref, st, msg] = await paso(() => header(null));
      if (num(st) !== 1) {
        await s.deshacer();
        return fallar(txt(msg));
      }
      r.idFactura = num(id);
      r.ref = txt(ref);
    } else if (num(loc.local)) {
      refHeader = p.num_fac_local === null ? null : txt(p.num_fac_local);
      await s.iniciar();
      const [id, ref, st, msg] = await paso(() => header(refHeader));
      if (num(st) !== 1) {
        await s.deshacer();
        return fallar(txt(msg));
      }
      r.idFactura = num(id);
      r.ref = txt(ref);
      await paso(() => avanzarConNumeroLocal(s, r.ref));
      await s.confirmar();
      marcarHeaderSeparado(true);
      await s.iniciar();
    } else {
      // H1: la resolución se revisa aquí (donde el procedimiento numeraba, para fallar
      // en el mismo punto) y el número se toma al final de la transacción.
      const [res] = await paso(() =>
        s.filas(
          `SELECT CASE IFNULL(?, 2) WHEN 1 THEN fk_resolucion_factura WHEN 3 THEN fk_resolucion_borrador
                  ELSE fk_resolucion_pos END AS id FROM llx_pos_cash WHERE rowid = ?`,
          [p.tipo_numeracion, p.cash_id],
        ),
      );
      const idResolucion = res?.id ?? null;
      const config = await paso(() => configNumeracion(s, p.tipo_numeracion ?? 2, 0, idResolucion));
      if (!config.ok) return fallar(config.mensaje);
      numeracion = config.cfg;
      r.numeroAlFinal = true;
      // El encabezado entra con referencia provisional en la misma transacción que el cuerpo.
      await s.iniciar();
      const [id, ref, st, msg] = await paso(() => header(null));
      if (num(st) !== 1) {
        await s.deshacer();
        return fallar(txt(msg));
      }
      r.idFactura = num(id);
      r.ref = txt(ref);
      await paso(async () => {
        const [ex] = await s.filas(
          'SELECT EXISTS (SELECT 1 FROM llx_facture_extrafields WHERE fk_object = ?) AS hay',
          [r.idFactura],
        );
        await (num(ex.hay)
          ? s.ejecutar('UPDATE llx_facture_extrafields SET idresolucion = ? WHERE fk_object = ?', [
              idResolucion,
              r.idFactura,
            ])
          : s.ejecutar(
              'INSERT INTO llx_facture_extrafields (fk_object, idresolucion) VALUES (?, ?)',
              [r.idFactura, idResolucion],
            ));
      });
    }
    const idFactura = r.idFactura;

    // Cuerpo de la venta (una transacción).
    const [stL, msgL] = await paso(() => crearLineasFactura(s, idFactura, p.lineas));
    if (num(stL) !== 1) {
      await s.deshacer();
      await liberar();
      return fallar(txt(msgL));
    }
    const [totalHt, totalTva, totalTtc] = await paso(() =>
      recalcularTotalesFactura(s, idFactura, modoFinal === 'normal'),
    );
    r.totalHt = totalHt;
    r.totalTva = totalTva;
    if (modoFinal === 'normal' && num(p.id_coupon) > 0) {
      const [, stC, msgC] = await paso(() =>
        aplicarCupon(s, p.id_coupon, p.total_field, idFactura),
      );
      if (num(stC) !== 1) {
        await s.deshacer();
        await liberar();
        return fallar(txt(msgC));
      }
    }

    /** Texto final de metodoPago para extrafields (null = el JSON de entrada normalizado). */
    let metodosTexto: unknown = null;
    /** Candados de consecutivo de pagos tomados (B33): se sueltan al confirmar. */
    const prefijosPago = new Set<string>();
    if (modoFinal === 'normal') {
      const pagos = await this.registrarPagos(s, p, paso, {
        idFactura,
        metodos,
        categoriasPagos,
        totalTtc,
        prefijosPago,
      });
      if (pagos.error !== null) {
        await s.deshacer();
        await liberar();
        return fallar(pagos.error);
      }
      metodosTexto = pagos.metodosTexto;

      // Con numeración al final, la etiqueta lleva la referencia provisional y se corrige al numerar.
      await paso(() =>
        this.descontarStock(s, p, idFactura, idApertura, numeracion ? r.ref : refHeader),
      );
    }

    // CAST(IFNULL(final, p_metodos_pago) AS CHAR): fuera del modo normal, el JSON de entrada normalizado.
    if (metodosTexto === null) {
      const [mj] = await paso(() =>
        s.filas('SELECT CAST(CAST(? AS JSON) AS CHAR) AS j', [p.metodos_pago]),
      );
      metodosTexto = mj?.j ?? null;
    }
    await paso(() =>
      upsertExtrafieldsFactura(s, {
        idFactura,
        tipoFac: p.tipo_fac,
        metodoPagoJson: metodosTexto,
        efectivo: p.efectivo,
        regreso: p.regreso,
        fkApertura: idApertura,
        refLocal,
        fecha: p.fecha,
      }),
    );
    await paso(() =>
      insertarDomicilio(s, {
        idFactura,
        direccion: p.direccion_entrega,
        telefono: p.telefono_entrega,
        detalle: p.detalle_entrega,
        numeroBolsas: p.numero_bolsas,
        fkTipoDomicilio: p.fk_tipo_domicilio,
      }),
    );
    await paso(() =>
      insertarCoordenadas(s, {
        idFactura,
        employeeId: p.employee_id,
        fromApp: p.from_app ?? 0,
        lat: p.lat,
        lng: p.lng,
      }),
    );
    if (modoFinal === 'normal' && !esCredito) {
      await paso(() => cerrarFactura(s, idFactura, p.employee_id, p.fecha));
    } else if (modoFinal === 'normal') {
      await paso(() => cerrarFacturaCredito(s, idFactura, p.cash_id));
    }
    if (modoFinal === 'normal') {
      const [stF, msgF] = await paso(() =>
        acumularPuntosFidelizacion(
          s,
          idFactura,
          p.socid,
          totalHt === null || totalTva === null
            ? null
            : aTexto8(decimal8(totalHt) + decimal8(totalTva)),
        ),
      );
      if (num(stF) !== 1) {
        await s.deshacer();
        await liberar();
        return fallar(txt(msgF));
      }
    }
    const tipoFac = txt(p.tipo_fac);
    const conAsientos = modoFinal === 'normal' && ['1', '2', '3'].includes(tipoFac);
    const conJsonDian = tipoFac === '1' || tipoFac === '2';
    const local = num(loc.local)
      ? [
          p.cufe_local,
          p.qr_local,
          p.fecha_factura_local,
          p.num_fac_local,
          p.consecutivo_local,
          p.resolucion_local,
          p.resolucion_numero_local,
          p.software_id_local,
        ]
      : null;
    await paso(() =>
      modoFinal === 'normal'
        ? s.ejecutar(
            'UPDATE llx_facture_extrafields SET en_pedido = NULL, bloqueo_usuario = 0 WHERE fk_object = ?',
            [idFactura],
          )
        : s.ejecutar('UPDATE llx_facture_extrafields SET bloqueo_usuario = ? WHERE fk_object = ?', [
            p.employee_id,
            idFactura,
          ]),
    );
    if (numeracion) {
      const n = await paso(() => this.numerarAlFinal(s, numeracion, idFactura));
      if (!n.ok) {
        await s.deshacer();
        return fallar(n.mensaje);
      }
      r.ref = n.ref;
    }
    await this.confirmarYTerminar(s, r, paso, prefijosPago, {
      idFactura,
      socid: p.socid,
      usuario: p.employee_id,
      tipoFac: p.tipo_fac,
      local,
      normal: modoFinal === 'normal',
      conAsientos,
      conJsonDian,
      mensajeOk: `OK (modo=${modoFinal}${esCredito ? ',credito' : ''})`,
    });
    return r;
  }

  /**
   * Port de la rama "actualizar cotización existente" (p_fk_facture > 0) de
   * sp_pos_crear_ticket_v1: reemplaza las líneas y, en modo normal, factura la
   * cotización (número, pagos, stock, cierre, puntos, asientos y JSON DIAN).
   *
   * Corrige el procedimiento:
   * - B36: la cotización se bloquea (candado por factura) antes de leer su estado:
   *   dos cajas validando la misma cotización ya no la facturan dos veces;
   * - H1: el número se toma con el candado de numeración de la resolución, que se
   *   mantiene hasta el COMMIT (el procedimiento numeraba sin candado y podía
   *   chocar con una venta nueva);
   * - H3/B35, H7, H8 y B32, como la venta nueva.
   */
  private async actualizarCotizacion(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
    fk: number,
  ): Promise<ResultadoTicket> {
    const r: ResultadoTicket = {
      idFactura: fk,
      ref: null,
      totalHt: null,
      totalTva: null,
      status: 1,
      message: '',
      statusAsientos: null,
      messageAsientos: null,
    };
    /** EXIT HANDLER de la rama: ROLLBACK y "Error SQL" (sin tocar idFactura). */
    const paso = async <T>(trabajo: () => Promise<T>): Promise<T> => {
      try {
        return await trabajo();
      } catch (error) {
        const e = error as { code?: string; sqlState?: string; sqlMessage?: string };
        if (e.sqlState === undefined) throw error;
        await s.deshacer();
        if (e.code === 'ER_LOCK_DEADLOCK' || e.code === 'ER_LOCK_WAIT_TIMEOUT') throw error;
        throw new ErrorSqlVenta(`Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`);
      }
    };
    await s.bloquear(candadoCotizacion(fk));
    try {
      return sinNumeroSiFallo(await this.cuerpoCotizacion(s, p, refLocal, fk, r, paso));
    } catch (error) {
      if (!(error instanceof ErrorSqlVenta)) throw error;
      r.status = 2;
      r.message = error.message;
      return sinNumeroSiFallo(r);
    } finally {
      await s.soltar(candadoCotizacion(fk));
    }
  }

  private async cuerpoCotizacion(
    s: SesionLegado,
    p: Parametros,
    refLocal: string,
    fk: number,
    r: ResultadoTicket,
    paso: <T>(t: () => Promise<T>) => Promise<T>,
  ): Promise<ResultadoTicket> {
    /** Error de la rama: ROLLBACK, status y (casi siempre) idFactura NULL. */
    const fallar = async (status: number, mensaje: string, conId = false) => {
      await s.deshacer();
      r.status = status;
      r.message = mensaje;
      if (!conId) r.idFactura = null;
      return r;
    };

    const [fac] = await paso(() =>
      s.filas('SELECT fk_statut, ref FROM llx_facture WHERE rowid = ?', [fk]),
    );
    if (!fac || fac.fk_statut === null) return fallar(2, 'Factura no encontrada');
    r.ref = fac.ref === null ? null : txt(fac.ref);
    if (num(fac.fk_statut) !== 0) {
      return fallar(0, 'La factura ya está validada. No se puede modificar.', true);
    }
    const [ex] = await paso(() =>
      s.filas(
        'SELECT IFNULL(en_pedido, 0) AS en_pedido FROM llx_facture_extrafields WHERE fk_object = ?',
        [fk],
      ),
    );
    if (ex && num(ex.en_pedido) === 1) {
      return fallar(0, 'No se puede editar una cotización que está en proceso de pedido');
    }

    await s.iniciar();
    if (p.fecha !== null) {
      await paso(() =>
        s.ejecutar('UPDATE llx_facture SET datef = DATE(?) WHERE rowid = ?', [p.fecha, fk]),
      );
    }
    if (num(p.socid) > 0) {
      await paso(() =>
        s.ejecutar('UPDATE llx_facture SET fk_soc = ? WHERE rowid = ?', [p.socid, fk]),
      );
    }
    await paso(() =>
      s.ejecutar(
        `UPDATE llx_facture SET note_private = IFNULL(NULLIF(TRIM(?), ''), ''), note_public = IFNULL(NULLIF(TRIM(?), ''), ''),
                fk_user_modif = ? WHERE rowid = ?`,
        [p.note_private, p.note_public, p.employee_id, fk],
      ),
    );
    let idApertura = 0;
    const [ap] = await s.filas("SELECT IFNULL(?, '') <> '' AS con", [p.ref_local_apertura]);
    if (num(ap.con)) {
      const [apertura, st] = await paso(() =>
        validarAperturaCaja(s, p.from_app ?? 0, p.ref_local_apertura, p.cash_id),
      );
      idApertura = apertura;
      if (st === 1 && apertura > 0) {
        await paso(() =>
          s.ejecutar('UPDATE llx_facture_extrafields SET fk_apertura = ? WHERE fk_object = ?', [
            apertura,
            fk,
          ]),
        );
      }
    }
    // Líneas: se borran las de los productos que llegan y se insertan las que no
    // vienen con accion "eliminar" (mismas sentencias que el procedimiento).
    await paso(() =>
      s.ejecutar(
        `DELETE fde FROM llx_facturedet_extrafields fde
           JOIN llx_facturedet fd ON fd.rowid = fde.fk_object
          WHERE fd.fk_facture = ?
            AND fd.fk_product IN (SELECT idProduct FROM JSON_TABLE(?, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' )) jtd)`,
        [fk, p.lineas],
      ),
    );
    await paso(() =>
      s.ejecutar(
        `DELETE FROM llx_facturedet
          WHERE fk_facture = ?
            AND fk_product IN (SELECT idProduct FROM JSON_TABLE(?, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' )) jtd)`,
        [fk, p.lineas],
      ),
    );
    const [lg] = await paso(() => s.filas(LINEAS_A_GUARDAR, [p.lineas]));
    const [stL, msgL] = await paso(() => crearLineasFactura(s, fk, lg?.j ?? '[]'));
    if (num(stL) !== 1) return fallar(2, txt(msgL), true);
    if (num(p.eliminar_item) === 1) {
      for (const sql of ELIMINAR_ITEMS) await paso(() => s.ejecutar(sql, [fk, p.lineas]));
    }
    const [mt] = await s.filas("SELECT LOWER(IFNULL(?, 'normal')) AS m, ? AS crudo", [
      p.modo,
      p.modo,
    ]);
    const modo = txt(mt.m);
    if (!['normal', 'borrador', 'provisional'].includes(modo)) {
      return fallar(
        2,
        `p_modo invalido [${txt(mt.crudo)}]. Valores validos: normal, borrador, provisional`,
        true,
      );
    }

    if (modo !== 'normal') {
      await paso(() => recalcularTotalesFactura(s, fk, false));
      await paso(() =>
        s.ejecutar('UPDATE llx_facture_extrafields SET bloqueo_usuario = ? WHERE fk_object = ?', [
          p.employee_id,
          fk,
        ]),
      );
      await this.confirmarYTerminar(s, r, paso, new Set(), {
        idFactura: fk,
        socid: null,
        usuario: p.employee_id,
        tipoFac: p.tipo_fac,
        local: null,
        normal: false,
        conAsientos: false,
        conJsonDian: false,
        mensajeOk: 'OK (actualizacion)',
        eventoActualizacion: async () => {
          const [e] = await s.filas(
            'SELECT (SELECT fk_soc FROM llx_facture WHERE rowid = ?) AS socid, JSON_LENGTH(?) AS n',
            [fk, p.lineas],
          );
          return {
            socid: e?.socid ?? null,
            label: `Se actualizaron ${txt(e?.n)} línea(s) en factura ${r.ref ?? ''}`,
          };
        },
      });
      return r;
    }

    // Modo normal: facturar la cotización.
    const [soc] = await paso(() => s.filas('SELECT fk_soc FROM llx_facture WHERE rowid = ?', [fk]));
    const socid = soc?.fk_soc ?? null;
    const { metodos, esCredito, categoriasPagos } = await paso(() => this.metodosDePago(s, p));
    let condReglement = 0;
    if (esCredito) {
      const [c] = await paso(() =>
        s.filas(
          `SELECT IFNULL(NULLIF(IFNULL((SELECT IFNULL(cond_reglement, 0) FROM llx_societe WHERE rowid = ?), 0), 0),
                         (SELECT CAST(value AS UNSIGNED) FROM llx_const WHERE name = 'POS_TERMINOS_PAGO_DEFAULT' AND entity = 1 LIMIT 1)) AS c`,
          [socid],
        ),
      );
      condReglement = num(c.c);
      if (condReglement === 0) {
        return fallar(
          2,
          'Venta a credito requiere terminos de pago. Configure los terminos en la ficha del cliente o en la configuracion del modulo POS.',
        );
      }
    }
    const [cnt] = await paso(() =>
      s.filas('SELECT COUNT(*) AS n FROM llx_facturedet WHERE fk_facture = ?', [fk]),
    );
    if (num(cnt.n) === 0) return fallar(2, 'No se puede facturar: la factura no tiene líneas');

    const [loc] = await s.filas('SELECT IFNULL(CAST(? AS SIGNED), 0) = 1 AS local', [
      p.numeracion_local,
    ]);
    let numeracion: ConfigNumeracion | null = null;
    if (num(loc.local)) {
      // El servidor local ya entregó este consecutivo al cliente: se usa tal cual.
      r.ref = p.num_fac_local === null ? null : txt(p.num_fac_local);
      await paso(() => avanzarConNumeroLocal(s, r.ref));
    } else {
      const [res] = await paso(() =>
        s.filas(
          `SELECT CASE IFNULL(?, 2) WHEN 1 THEN fk_resolucion_factura WHEN 3 THEN fk_resolucion_borrador
                  ELSE fk_resolucion_pos END AS id FROM llx_pos_cash WHERE rowid = ?`,
          [p.tipo_numeracion, p.cash_id],
        ),
      );
      const idResolucion = res?.id ?? null;
      // H1: aquí solo se revisa la resolución (mismo punto de falla que el procedimiento);
      // el número se toma al final de la transacción, con el contador del prefijo.
      const config = await paso(() => configNumeracion(s, p.tipo_numeracion ?? 2, 0, idResolucion));
      if (!config.ok) {
        r.ref = null; // parámetro OUT del procedimiento: NULL si la numeración falla
        return fallar(2, config.mensaje);
      }
      numeracion = config.cfg;
      r.numeroAlFinal = true;
      await paso(async () => {
        const [e] = await s.filas(
          'SELECT EXISTS (SELECT 1 FROM llx_facture_extrafields WHERE fk_object = ?) AS hay',
          [fk],
        );
        await (num(e.hay)
          ? s.ejecutar('UPDATE llx_facture_extrafields SET idresolucion = ? WHERE fk_object = ?', [
              idResolucion,
              fk,
            ])
          : s.ejecutar(
              'INSERT INTO llx_facture_extrafields (fk_object, idresolucion) VALUES (?, ?)',
              [fk, idResolucion],
            ));
      });
    }
    const refHeader = r.ref;
    const [statut, paye] = esCredito ? [1, 0] : [2, 1];
    const [mr] = await paso(() =>
      s.filas(
        "SELECT (SELECT idMetodo FROM JSON_TABLE(?, '$[0]' COLUMNS (idMetodo INT PATH '$.idMetodo')) jt) AS id",
        [p.metodos_pago],
      ),
    );
    await paso(() =>
      s.ejecutar(
        'UPDATE llx_facture SET ref = ?, fk_statut = ?, paye = ?, fk_mode_reglement = ?, fk_cond_reglement = ? WHERE rowid = ?',
        [refHeader, statut, paye, mr?.id ?? null, esCredito ? condReglement : 1, fk],
      ),
    );
    const [totalHt, totalTva, totalTtc] = await paso(() => recalcularTotalesFactura(s, fk, true));
    r.totalHt = totalHt;
    r.totalTva = totalTva;
    if (num(p.id_coupon) > 0) {
      const [, stC, msgC] = await paso(() => aplicarCupon(s, p.id_coupon, p.total_field, fk));
      if (num(stC) !== 1) return fallar(2, txt(msgC));
    }
    await paso(() =>
      insertarDomicilio(s, {
        idFactura: fk,
        direccion: p.direccion_entrega,
        telefono: p.telefono_entrega,
        detalle: p.detalle_entrega,
        numeroBolsas: p.numero_bolsas,
        fkTipoDomicilio: p.fk_tipo_domicilio,
      }),
    );
    await paso(() =>
      insertarCoordenadas(s, {
        idFactura: fk,
        employeeId: p.employee_id,
        fromApp: p.from_app ?? 0,
        lat: p.lat,
        lng: p.lng,
      }),
    );
    await paso(() =>
      esCredito
        ? cerrarFacturaCredito(s, fk, p.cash_id)
        : cerrarFactura(s, fk, p.employee_id, p.fecha),
    );
    const [stF, msgF] = await paso(() =>
      acumularPuntosFidelizacion(
        s,
        fk,
        socid,
        totalHt === null || totalTva === null
          ? null
          : aTexto8(decimal8(totalHt) + decimal8(totalTva)),
      ),
    );
    if (num(stF) !== 1) return fallar(2, txt(msgF));
    // Stock también al final (ADR 0004): bloquea las filas de los productos (en orden de id) hasta
    // el COMMIT, así que las ventas que comparten productos se serializan desde aquí. Ningún paso
    // anterior lo lee; la numeración corrige después la etiqueta de sus movimientos.
    await paso(() => this.descontarStock(s, p, fk, idApertura, refHeader, true));
    // Pagos al final, justo antes del número (ADR 0004, regla 4): su consecutivo PAY… se toma con
    // un candado global por mes que se suelta después del COMMIT. Antes se tomaba antes del stock
    // y serializaba entre todas las ventas el cierre, los puntos y el domicilio. Ningún paso
    // intermedio lee los pagos ni los extrafields.
    const prefijosPago = new Set<string>();
    const pagos = await this.registrarPagos(s, p, paso, {
      idFactura: fk,
      metodos,
      categoriasPagos,
      totalTtc,
      prefijosPago,
    });
    if (pagos.error !== null) return fallar(2, pagos.error);
    await paso(() =>
      upsertExtrafieldsFactura(s, {
        idFactura: fk,
        tipoFac: p.tipo_fac,
        metodoPagoJson: pagos.metodosTexto,
        efectivo: p.efectivo,
        regreso: p.regreso,
        fkApertura: idApertura,
        refLocal,
        fecha: p.fecha,
      }),
    );
    await paso(() =>
      s.ejecutar(
        'UPDATE llx_facture_extrafields SET en_pedido = NULL, bloqueo_usuario = 0 WHERE fk_object = ?',
        [fk],
      ),
    );
    if (numeracion) {
      const n = await paso(() => this.numerarAlFinal(s, numeracion, fk));
      if (!n.ok) return fallar(2, n.mensaje);
      r.ref = n.ref;
    }
    const tipoFac = txt(p.tipo_fac);
    await this.confirmarYTerminar(s, r, paso, prefijosPago, {
      idFactura: fk,
      socid,
      usuario: p.employee_id,
      tipoFac: p.tipo_fac,
      local: num(loc.local)
        ? [
            p.cufe_local,
            p.qr_local,
            p.fecha_factura_local,
            p.num_fac_local,
            p.consecutivo_local,
            p.resolucion_local,
            p.resolucion_numero_local,
            p.software_id_local,
          ]
        : null,
      normal: true,
      conAsientos: ['1', '2', '3'].includes(tipoFac),
      conJsonDian: tipoFac === '1' || tipoFac === '2',
      mensajeOk: `OK (actualizacion, facturada${esCredito ? ',credito' : ''})`,
    });
    return r;
  }

  /**
   * H1: toma el consecutivo al final de la transacción (contador por prefijo) y
   * corrige la etiqueta de los movimientos de stock, que se escribieron con la
   * referencia provisional ("Factura POS <ref>", como el procedimiento).
   */
  private async numerarAlFinal(s: SesionLegado, cfg: ConfigNumeracion, idFactura: number) {
    const n = await tomarConsecutivo(s, cfg, idFactura);
    if (n.ok) {
      await s.ejecutar(
        `UPDATE llx_stock_mouvement SET label = CONCAT('Factura POS ', ?)
          WHERE fk_origin = ? AND origintype = 'facture'`,
        [n.ref, idFactura],
      );
    }
    return n;
  }

  /**
   * Métodos de pago con la categoría de su cuenta (UPPER(label) de la primera
   * categoría). Como en el procedimiento, si la cuenta no existe la categoría
   * queda con el valor anterior (SELECT … INTO sin filas no cambia la variable);
   * el ciclo de pagos reutiliza la misma variable y arranca con la última.
   */
  private async metodosDePago(s: SesionLegado, p: Parametros) {
    const metodos = await s.filas(
      `SELECT jt.idMetodo, jt.valor, jt.metodo_json,
              (SELECT UPPER(IFNULL(c.label, '')) FROM llx_bank_account ba
                 LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid
                 LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie
                WHERE ba.rowid = jt.idMetodo LIMIT 1) AS categoria,
              EXISTS (SELECT 1 FROM llx_bank_account ba WHERE ba.rowid = jt.idMetodo) AS existe
         FROM JSON_TABLE(?, '$[*]' COLUMNS (idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor',
              metodo_json JSON PATH '$')) jt`,
      [p.metodos_pago],
    );
    let categoria: string | null = null;
    const categorias = metodos.map((m) => {
      if (num(m.existe)) categoria = txt(m.categoria);
      return categoria;
    });
    const categoriasPagos = metodos.map((m) => {
      if (num(m.existe)) categoria = txt(m.categoria);
      return categoria;
    });
    return { metodos, esCredito: categorias.includes('CREDITO'), categoriasPagos };
  }

  /**
   * Pagos de la venta (los que no son efectivo ni crédito, y el efectivo por lo
   * que falte) y el JSON final de métodos para extrafields. B32: se procesan
   * todos los métodos. Devuelve el error del primer pago que falle.
   */
  private async registrarPagos(
    s: SesionLegado,
    p: Parametros,
    paso: <T>(t: () => Promise<T>) => Promise<T>,
    o: {
      idFactura: number;
      metodos: Array<Record<string, unknown>>;
      categoriasPagos: Array<string | null>;
      totalTtc: unknown;
      prefijosPago: Set<string>;
    },
  ): Promise<{ error: string | null; metodosTexto: unknown }> {
    let efectivoId: unknown = null;
    // DECIMAL de MySQL: una suma con NULL queda NULL.
    let pagado: bigint | null = 0n;
    let credito: bigint | null = 0n;
    const sumar = (a: bigint | null, v: unknown) =>
      a === null || v === null || v === undefined ? null : a + decimal8(v);
    const pagar = async (metodo: unknown, monto: unknown) => {
      const [, stP, msgP, prefijoP] = await paso(() =>
        registrarPago(s, {
          idFactura: o.idFactura,
          metodo,
          monto,
          empleado: p.employee_id,
          override: null,
          statut: 1,
          fecha: p.fecha,
        }),
      );
      if (prefijoP !== null) o.prefijosPago.add(prefijoP);
      return num(stP) === 1 ? null : txt(msgP);
    };
    for (const [i, m] of o.metodos.entries()) {
      const cat = o.categoriasPagos[i];
      if (cat === 'EFECTIVO') efectivoId = m.idMetodo;
      else if (cat === 'CREDITO') credito = sumar(credito, m.valor);
      else {
        const error = await pagar(m.idMetodo, m.valor);
        if (error !== null) return { error, metodosTexto: null };
        pagado = sumar(pagado, m.valor);
      }
    }
    const restante =
      o.totalTtc === null || pagado === null || credito === null
        ? null
        : decimal8(o.totalTtc) - pagado - credito;
    if (efectivoId !== null && restante !== null && restante > 0n) {
      const error = await pagar(efectivoId, aTexto8(restante));
      if (error !== null) return { error, metodosTexto: null };
    }
    // JSON_ARRAYAGG y CAST … AS CHAR en la misma consulta: así los valores
    // conservan su tipo DECIMAL (8350.00000000), como en el procedimiento.
    const [mf] = await paso(() =>
      s.filas(
        `SELECT CAST(IFNULL((SELECT JSON_ARRAYAGG(JSON_SET(metodo_json, '$.valor', IF(idMetodo = 3, CAST(? AS DECIMAL(24,8)), valor)))
                               FROM JSON_TABLE(?, '$[*]' COLUMNS (metodo_json JSON PATH '$', idMetodo INT PATH '$.idMetodo',
                                    valor DECIMAL(24,8) PATH '$.valor')) jt
                              WHERE NOT (idMetodo = 3 AND CAST(? AS DECIMAL(24,8)) <= 0)), CAST(? AS JSON)) AS CHAR) AS j`,
        [
          restante === null ? null : aTexto8(restante),
          p.metodos_pago,
          restante === null ? null : aTexto8(restante),
          p.metodos_pago,
        ],
      ),
    );
    return { error: null, metodosTexto: mf?.j ?? null };
  }

  /**
   * Final común de las dos ramas: encola contabilidad y JSON DIAN dentro de la
   * transacción (H3), confirma y, después del COMMIT, ejecuta asientos, eventos y
   * JSON DIAN. Ningún error posterior al COMMIT deshace la venta ni se le
   * devuelve al POS como venta fallida (B35).
   */
  private async confirmarYTerminar(
    s: SesionLegado,
    r: ResultadoTicket,
    paso: <T>(t: () => Promise<T>) => Promise<T>,
    prefijosPago: Set<string>,
    o: {
      idFactura: number;
      socid: unknown;
      usuario: unknown;
      tipoFac: unknown;
      local: unknown[] | null;
      normal: boolean;
      conAsientos: boolean;
      conJsonDian: boolean;
      mensajeOk: string;
      /** Evento de la agenda fuera del modo normal (actualizar cotización). */
      eventoActualizacion?: () => Promise<{ socid: unknown; label: string }>;
    },
  ): Promise<void> {
    const { idFactura } = o;
    if (o.conAsientos) {
      await paso(() => encolarTarea(s, idFactura, 'asientos', { usuario: o.usuario }));
    }
    // Un borrador o una cotización (PROV) no va a la DIAN: se arma en línea como en el
    // procedimiento (responde "referencia provisional"), pero no se reintenta.
    if (o.conJsonDian && o.normal) {
      await paso(() =>
        encolarTarea(s, idFactura, 'json_dian', { tipoFac: o.tipoFac, local: o.local }),
      );
    }
    await paso(() => s.confirmar());
    for (const prefijo of prefijosPago) await s.soltar(candadoPagos(prefijo));

    // Diagnóstico (debug): cuánto tarda lo que corre en línea después del COMMIT.
    const tiempos = { asientosMs: 0, eventosMs: 0, jsonDianMs: 0 };
    let marca = performance.now();
    const medir = (fase: keyof typeof tiempos) => {
      const ahora = performance.now();
      tiempos[fase] += Math.round(ahora - marca);
      marca = ahora;
    };
    let enLinea = true;
    try {
      await s.bloquear(candadoTareaFactura(idFactura));
    } catch {
      // La cola la está procesando (casi imposible: espera 2 minutos); que termine ella.
      enLinea = false;
      this.logger.warn({ idFactura }, 'Tareas de la venta ocupadas: quedan en la cola');
    }
    try {
      if (o.conAsientos && !enLinea) {
        r.statusAsientos = 2;
        r.messageAsientos = 'Contabilización pendiente (en cola).';
      } else if (o.conAsientos) {
        // H3: los asientos salen de la transacción de la venta (los candados de stock,
        // pagos y numeración ya se soltaron) pero se ejecutan antes de responder, para
        // devolver statusAsientos/messageAsientos como el procedimiento.
        const a = await procesarAsientos(s, idFactura, o.usuario);
        if (a.errorSql !== null) {
          this.logger.warn({ idFactura, error: a.errorSql }, 'Asientos de la venta en la cola');
        }
        r.statusAsientos = a.status;
        r.messageAsientos = a.mensaje;
      }
      medir('asientosMs');
      if (o.normal) {
        await this.despuesDelCommit(s, idFactura, () =>
          registrarEventoFactura(s, {
            idFactura,
            socid: o.socid,
            usuario: o.usuario,
            typeCode: 'AC_OTH_AUTO',
            code: 'AC_BILL_VALIDATE',
            label: `Factura ${r.ref ?? ''} validada`,
            note: null,
          }),
        );
        if (r.statusAsientos !== null && num(r.statusAsientos) !== 1) {
          await this.despuesDelCommit(s, idFactura, () =>
            registrarEventoFactura(s, {
              idFactura,
              socid: o.socid,
              usuario: o.usuario,
              typeCode: 'AC_OTH',
              code: 'AC_OTH',
              label: `Factura ${r.ref ?? ''} guardada sin contabilizar`,
              note: r.messageAsientos,
            }),
          );
        }
      } else if (o.eventoActualizacion) {
        const evento = o.eventoActualizacion;
        await this.despuesDelCommit(s, idFactura, async () => {
          const { socid, label } = await evento();
          await registrarEventoFactura(s, {
            idFactura,
            socid,
            usuario: o.usuario,
            typeCode: 'AC_OTH',
            code: 'AC_OTH',
            label,
            note: null,
          });
        });
      }
      medir('eventosMs');
      r.status = 1;
      r.message = o.mensajeOk;
      if (o.conJsonDian && enLinea) {
        const d = await procesarJsonDian(s, idFactura, o.tipoFac, o.local);
        if (d.errorSql !== null) {
          this.logger.warn({ idFactura, error: d.errorSql }, 'JSON DIAN de la venta en la cola');
        }
      }
      medir('jsonDianMs');
      this.logger.debug(tiempos, 'Venta: tiempos después del COMMIT');
    } finally {
      await s.soltar(candadoTareaFactura(idFactura));
    }
  }

  /**
   * Un paso posterior al COMMIT: si falla por SQL se registra y se sigue (la
   * venta ya está guardada; el procedimiento devolvía error al POS, B35).
   */
  private async despuesDelCommit(
    s: SesionLegado,
    idFactura: number,
    trabajo: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await trabajo();
    } catch (error) {
      const mensaje = mensajeErrorSql(error);
      if (mensaje === null) throw error;
      this.logger.warn({ idFactura, error: mensaje }, 'Paso posterior a la venta falló');
    }
  }

  /** Stock de la venta: mismas sentencias que el procedimiento (con el bloqueo ordenado). */
  private async descontarStock(
    s: SesionLegado,
    p: Parametros,
    idFactura: number,
    idApertura: number,
    ref: string | null,
    desdeFactura = false,
  ): Promise<void> {
    let almacen = 0;
    if (idApertura > 0) {
      const [a] = await s.filas(
        'SELECT fk_warehouse FROM llx_integrospos_terminal_aperturacierre WHERE rowid = ?',
        [idApertura],
      );
      almacen = num(a?.fk_warehouse);
    }
    if (almacen <= 0) {
      const [c] = await s.filas('SELECT fk_warehouse FROM llx_pos_cash WHERE rowid = ?', [
        p.cash_id,
      ]);
      almacen = num(c?.fk_warehouse);
    }
    if (almacen <= 0) return;
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas');
    await s.ejecutar('CREATE TEMPORARY TABLE tmp_stock_lineas (idProduct INT, cant DECIMAL(24,8))');
    if (desdeFactura) {
      // Actualizar cotización: las líneas guardadas de la factura.
      await s.ejecutar(
        `INSERT INTO tmp_stock_lineas SELECT fd.fk_product, fn_pos_stock_cant(fd.qty)
           FROM llx_facturedet fd WHERE fd.fk_facture = ? AND fd.qty > 0`,
        [idFactura],
      );
    } else {
      await s.ejecutar(
        `INSERT INTO tmp_stock_lineas SELECT jt.idProduct, fn_pos_stock_cant(jt.cant)
           FROM JSON_TABLE(?, '$[*]' COLUMNS (idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant')) jt
          WHERE jt.idProduct IS NOT NULL AND jt.cant > 0`,
        [p.lineas],
      );
    }
    await s.ejecutar(
      `INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, fk_user_author, label, price, fk_origin, origintype, fk_projet)
       SELECT NOW(), idProduct, ?, -cant, 2, ?, CONCAT('Factura POS ', ?), 0, ?, 'facture', 0 FROM tmp_stock_lineas`,
      [almacen, p.employee_id, ref, idFactura],
    );
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado');
    await s.ejecutar(
      'CREATE TEMPORARY TABLE tmp_stock_agregado (idProduct INT PRIMARY KEY, total_cant DECIMAL(24,8))',
    );
    await s.ejecutar(
      'INSERT INTO tmp_stock_agregado SELECT idProduct, SUM(cant) FROM tmp_stock_lineas GROUP BY idProduct ORDER BY idProduct',
    );
    // Productos bloqueados en orden de id antes del upsert (ADR 0004, regla 3).
    await s.filas(
      `SELECT p.rowid FROM llx_product p WHERE p.rowid IN (SELECT idProduct FROM tmp_stock_agregado)
        ORDER BY p.rowid FOR UPDATE`,
    );
    // H7: alias de fila en vez de VALUES(reel) (obsoleto en MySQL 9).
    await s.ejecutar(
      `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel)
       SELECT * FROM (SELECT idProduct, ? AS almacen, -total_cant AS delta FROM tmp_stock_agregado) AS dt
       ON DUPLICATE KEY UPDATE reel = reel + dt.delta`,
      [almacen],
    );
    await s.ejecutar(
      `UPDATE llx_product p JOIN tmp_stock_agregado t ON t.idProduct = p.rowid
          SET p.stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = p.rowid)`,
    );
    // Corrige apipos: el stock vendido queda pendiente para la tienda en línea (trigger
    // STOCK_MOVEMENT de integrosecommerce, que estas ventas nunca disparaban).
    await marcarStockTienda(s, 'llx_', { subconsulta: 'SELECT idProduct FROM tmp_stock_agregado' });
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado');
    await s.ejecutar('DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas');
  }
}

/** DECIMAL(24,8) como entero de 1e-8 (sin flotantes). */
export function decimal8(v: unknown): bigint {
  const t = txt(v).trim() || '0';
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m) return BigInt(Math.round(Number(t) * 1e8));
  const frac = (m[3] ?? '').padEnd(8, '0').slice(0, 8);
  const valor = BigInt(m[2] === '' ? '0' : m[2]) * 100000000n + BigInt(frac === '' ? '0' : frac);
  return m[1] === '-' ? -valor : valor;
}

export function aTexto8(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const entero = a / 100000000n;
  const frac = (a % 100000000n).toString().padStart(8, '0');
  return `${neg ? '-' : ''}${entero}.${frac}`;
}
