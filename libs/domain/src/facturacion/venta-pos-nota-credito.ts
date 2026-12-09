import type { SesionLegado } from '@erp/database';
import { marcarStockTienda } from '@erp/domain/tienda-en-linea';
import { generarAsientosContables } from './venta-pos-asientos.js';
import { armarJsonNotaCreditoDian } from './venta-pos-json-dian-nc.js';
import {
  conIntercalacionDeLaBase,
  DEC,
  dec,
  ent,
  sembrarNumeracionLocal,
  txt,
  uno,
} from './venta-pos-json-dian.js';
import {
  avanzarConNumeroLocal,
  configNumeracion,
  tomarConsecutivo,
} from './venta-pos-numeracion.js';
import {
  actualizarPuntosCliente,
  asignarResolucionFactura,
  candadoPagos,
  crearFacturaHeader,
  registrarEventoFactura,
  registrarPago,
} from './venta-pos-pasos.js';

/**
 * Nota crédito del POS en TypeScript: port de sp_pos_nota_credito_crear (etapa 12).
 *
 * Mismo método que la venta nativa: la orquestación en TypeScript y cada cálculo con la misma
 * expresión SQL y los mismos tipos (DECIMAL(24,8)), en la intercalación de la base; un
 * SELECT … INTO sin filas conserva el valor anterior de la variable. Ya no llama a ningún
 * procedimiento: encabezado, pagos, eventos, puntos, resolución, asientos, siembra local y JSON
 * DIAN de la nota están portados; las funciones puras (fn_pos_resolver_bodega,
 * fn_pos_stock_cant…) se siguen llamando dentro del SQL.
 *
 * Diferencia a propósito (H1, decisión del equipo para la venta): el número sale del contador por
 * prefijo (siempre crece, no rellena huecos) en vez de sp_pos_numerar_factura; una nota con
 * numeración local adelanta el contador.
 *
 * Devuelve la misma fila que el SELECT final del procedimiento.
 */

/** Los 21 parámetros de sp_pos_nota_credito_crear, en orden. */
export const PARAMETROS_NOTA_CREDITO = [
  'fk_soc',
  'id_factura_origen',
  'ref_factura_origen',
  'lineas',
  'tipo_fac',
  'ref_local',
  'ref_local_apertura',
  'metodos_pago',
  'fk_bank_terminal',
  'idwarehouse',
  'nota_privada',
  'fk_user',
  'numeracion_local',
  'num_nc_local',
  'consecutivo_local',
  'cufe_local',
  'qr_local',
  'resolucion_local',
  'resolucion_numero_local',
  'software_id_local',
  'fecha_nc_local',
] as const;

type P = Record<(typeof PARAMETROS_NOTA_CREDITO)[number], unknown>;

export interface RespuestaNotaCredito {
  idFactura: number | null;
  ref: string | null;
  status: number;
  message: string | null;
  statusAsientos: number | null;
  messageAsientos: string | null;
  statusDian: number | null;
  messageDian: string | null;
  cudeDian: string | null;
  qrDian: string | null;
}

/** Fin anticipado del procedimiento (LEAVE proc_body). */
class Fin extends Error {}

/** JSON_TABLE de las líneas estáticas (mismas columnas y defaults del procedimiento). */
const COLUMNAS_ESTATICAS = `idx FOR ORDINALITY,
  idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
  cant DECIMAL(24,8) PATH '$.cant' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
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
  lote VARCHAR(128) PATH '$.lote',
  fk_plantilla INT PATH '$.fk_plantilla' NULL ON EMPTY NULL ON ERROR,
  observaciones VARCHAR(255) PATH '$.observaciones'`;

/** sp_pos_nota_credito_crear. Abre y cierra su propia transacción, como el procedimiento. */
export async function crearNotaCredito(s: SesionLegado, p: P): Promise<RespuestaNotaCredito> {
  return conIntercalacionDeLaBase(s, () => crear(s, p));
}

async function crear(s: SesionLegado, p: P): Promise<RespuestaNotaCredito> {
  const r: RespuestaNotaCredito = {
    idFactura: null,
    ref: null,
    status: 1,
    message: '',
    statusAsientos: null,
    messageAsientos: null,
    statusDian: null,
    messageDian: null,
    cudeDian: null,
    qrDian: null,
  };
  const prefijosPago = new Set<string>();
  let enTransaccion = false;
  /** ROLLBACK + error (lo que hace el procedimiento antes de cada LEAVE con error). */
  const fallar = async (mensaje: string | null): Promise<never> => {
    if (enTransaccion) await s.deshacer();
    enTransaccion = false;
    r.idFactura = null;
    r.status = 2;
    r.message = mensaje;
    throw new Fin();
  };
  // Parámetros con los tipos del procedimiento (IN p_x INT / VARCHAR / JSON …).
  const [a] = await s.filas(
    `SELECT CAST(? AS SIGNED) AS fk_soc, CAST(? AS SIGNED) AS origen, CAST(? AS CHAR(30)) AS ref_origen,
            CAST(CAST(? AS JSON) AS CHAR) AS lineas, CAST(? AS CHAR(10)) AS tipo_fac, CAST(? AS CHAR(50)) AS ref_local,
            CAST(? AS CHAR(30)) AS ref_apertura, CAST(CAST(? AS JSON) AS CHAR) AS metodos, CAST(? AS SIGNED) AS terminal,
            CAST(? AS SIGNED) AS bodega, ? AS nota, CAST(? AS SIGNED) AS usuario, CAST(? AS SIGNED) AS local,
            CAST(? AS CHAR(30)) AS num_local`,
    [
      p.fk_soc,
      p.id_factura_origen,
      p.ref_factura_origen,
      p.lineas,
      p.tipo_fac,
      p.ref_local,
      p.ref_local_apertura,
      p.metodos_pago,
      p.fk_bank_terminal,
      p.idwarehouse,
      p.nota_privada,
      p.fk_user,
      p.numeracion_local,
      p.num_nc_local,
    ],
  );
  const lineas = txt(a?.lineas);
  const metodos = txt(a?.metodos);
  const usuario = ent(a?.usuario);
  const local = (ent(a?.local) ?? 0) === 1;
  const numLocal = txt(a?.num_local);
  const refLocal = txt(a?.ref_local);
  try {
    // ── Origen o tercero ──────────────────────────────────────────────────
    const conOrigen = (ent(a?.origen) ?? 0) > 0 || (txt(a?.ref_origen) ?? '') !== '';
    let idOrigen: number | null = null;
    let refOrigen: string | null = null;
    let socid: unknown = null;
    let posSource: unknown = null;
    let tipoFac: string | null = null;
    if (conOrigen) {
      const o =
        (ent(a?.origen) ?? 0) > 0
          ? await uno(s, 'SELECT rowid, ref, fk_soc, pos_source FROM llx_facture WHERE rowid = ?', [
              a?.origen,
            ])
          : await uno(
              s,
              "SELECT rowid, ref, fk_soc, pos_source FROM llx_facture WHERE ref LIKE CONCAT('%', ?, '%') LIMIT 1",
              [a?.ref_origen],
            );
      if (o) {
        idOrigen = ent(o.rowid);
        refOrigen = txt(o.ref);
        socid = o.fk_soc;
        posSource = o.pos_source;
      }
      if ((idOrigen ?? 0) === 0) await fallar('Factura origen no encontrada');
      const t = await uno(
        s,
        "SELECT IFNULL(tipo_fac, '3') AS t FROM llx_facture_extrafields WHERE fk_object = ?",
        [idOrigen],
      );
      tipoFac = (t ? txt(t.t) : null) ?? '3';
    } else {
      if ((ent(a?.fk_soc) ?? 0) === 0)
        await fallar('El parámetro fk_soc (idTercero) es obligatorio');
      const v = await uno(
        s,
        `SELECT JSON_LENGTH(IFNULL(CAST(? AS JSON), JSON_ARRAY())) = 0 AS vacio, CAST(? AS CHAR(10)) NOT IN ('1', '2', '3') AS tipo_mal`,
        [lineas, a?.tipo_fac],
      );
      if (Number(v?.vacio) === 1)
        await fallar('Se requiere al menos una línea de producto (lineas)');
      if (Number(v?.tipo_mal) === 1) {
        await fallar('El parámetro tipo_fac es obligatorio (valores válidos: 1, 2, 3)');
      }
      socid = a?.fk_soc;
      tipoFac = txt(a?.tipo_fac);
    }

    // ── Idempotencia por ref_local ────────────────────────────────────────
    if ((refLocal ?? '') !== '') {
      const e = await uno(
        s,
        `SELECT fe.fk_object FROM llx_facture_extrafields fe JOIN llx_facture f ON f.rowid = fe.fk_object AND f.type = 2
          WHERE fe.ref_local = ? LIMIT 1`,
        [refLocal],
      );
      if (e) {
        const f = await uno(s, 'SELECT ref FROM llx_facture WHERE rowid = ?', [e.fk_object]);
        if (f) r.ref = txt(f.ref);
        r.idFactura = ent(e.fk_object);
        r.message = 'ref_local duplicada, retornando nota crédito existente';
        return r;
      }
    }

    // ── Apertura y bodega ─────────────────────────────────────────────────
    let apertura = 0;
    const ap = await resolverApertura(s, a?.ref_apertura, usuario);
    if (ap.status !== 1) {
      if (!conOrigen) await fallar(ap.message);
      apertura = 0;
    } else {
      apertura = ap.apertura ?? 0;
    }
    if (!conOrigen) posSource = apertura;
    const b = await uno(s, 'SELECT fn_pos_resolver_bodega(?, ?, ?, ?) AS b', [
      usuario,
      a?.bodega,
      apertura,
      conOrigen ? idOrigen : 0,
    ]);
    const bodega = ent(b?.b);
    const est = await uno(
      s,
      `SELECT IF(l IS NOT NULL AND JSON_LENGTH(l) > 0
                 AND JSON_TYPE(JSON_EXTRACT(l, '$[0].precioUnitario')) IN ('INTEGER','DOUBLE','DECIMAL','STRING')
                 AND JSON_TYPE(JSON_EXTRACT(l, '$[0].totalSinIva')) IN ('INTEGER','DOUBLE','DECIMAL','STRING')
                 AND JSON_TYPE(JSON_EXTRACT(l, '$[0].totalIva')) IN ('INTEGER','DOUBLE','DECIMAL','STRING')
                 AND JSON_TYPE(JSON_EXTRACT(l, '$[0].totalConIva')) IN ('INTEGER','DOUBLE','DECIMAL','STRING'), 1, 0) AS e
         FROM (SELECT CAST(? AS JSON) AS l) x`,
      [lineas],
    );
    const estatica = Number(est?.e) === 1;

    // ── Transacción ───────────────────────────────────────────────────────
    await s.iniciar();
    enTransaccion = true;
    const [idNota, , stH, msgH] = await crearFacturaHeader(s, {
      ref: null,
      socid,
      posSource,
      modeReglement: 0,
      condReglement: 0,
      notePrivate: conOrigen ? null : p.nota_privada,
      employeeId: usuario,
      fkStatut: 0,
      paye: 0,
      type: 2,
      notePublic: '',
      fecha: null,
    });
    if (stH !== 1 || idNota === null) await fallar(msgH);
    const id = idNota as number;
    r.idFactura = id;
    if (conOrigen) {
      await s.ejecutar('UPDATE llx_facture SET fk_facture_source = ? WHERE rowid = ?', [
        idOrigen,
        id,
      ]);
    }
    await s.ejecutar(
      'INSERT INTO llx_facture_extrafields (fk_object, tipo_fac, ref_local, fk_apertura) VALUES (?, ?, ?, ?)',
      [id, tipoFac, refLocal, apertura],
    );

    /** Stock de una línea devuelta (entra a la bodega). */
    const sumarStock = async (producto: unknown, cant: unknown, precio: unknown) => {
      const ex = await uno(
        s,
        'SELECT 1 AS x FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = ? LIMIT 1',
        [producto, bodega],
      );
      if (ex) {
        await s.ejecutar(
          `UPDATE llx_product_stock SET reel = reel + fn_pos_stock_cant(${dec}) WHERE fk_product = ? AND fk_entrepot = ?`,
          [cant, producto, bodega],
        );
      } else {
        await s.ejecutar(
          `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel) VALUES (?, ?, fn_pos_stock_cant(${dec}))`,
          [producto, bodega, cant],
        );
      }
      await s.ejecutar(
        `INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, price, label,
           fk_user_author, fk_origin, origintype)
         VALUES (NOW(), ?, ?, fn_pos_stock_cant(${dec}), 3, ${dec}, 'Nota crédito', ?, ?, 'facture')`,
        [producto, bodega, cant, precio, usuario, id],
      );
      await s.ejecutar(
        'UPDATE llx_product SET stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = ?) WHERE rowid = ?',
        [producto, producto],
      );
      // Corrige apipos: la devolución queda pendiente para la tienda en línea.
      await marcarStockTienda(s, 'llx_', [Number(producto)]);
    };

    if (!conOrigen) {
      const m = await uno(
        s,
        "SELECT CAST(value AS DECIMAL(10,4)) AS v FROM llx_const WHERE name = 'PRECIOS_REDONDEO_TTC_MARGEN' AND entity = 1 LIMIT 1",
      );
      const margen = (m ? txt(m.v) : null) ?? '0';
      if (estatica) await lineasEstaticas(s, id, lineas, bodega, usuario, fallar);
      else await lineasDinamicas(s, id, lineas, margen, bodega, sumarStock, fallar);
    } else {
      await lineasConOrigen(
        s,
        id,
        idOrigen as number,
        refOrigen,
        lineas,
        estatica,
        bodega,
        sumarStock,
        fallar,
      );
    }

    // ── Redondeo, totales e impuestos ─────────────────────────────────────
    if (!estatica) {
      const det = await s.filas(
        `SELECT rowid, CAST(total_ht AS ${DEC}) AS ht, CAST(total_ttc AS ${DEC}) AS ttc FROM llx_facturedet WHERE fk_facture = ?`,
        [id],
      );
      for (const d of det) {
        const x = await uno(
          s,
          `SELECT ABS(ht - hi) >= 0.001 OR ABS(ttc - ti) >= 0.001 AS cambia, hi, ti, ti - hi AS tva
             FROM (SELECT ${dec} AS ht, ${dec} AS ttc, CAST(ROUND(${dec}) AS SIGNED) AS hi, CAST(ROUND(${dec}) AS SIGNED) AS ti) v`,
          [d.ht, d.ttc, d.ht, d.ttc],
        );
        if (Number(x?.cambia) === 1) {
          await s.ejecutar(
            'UPDATE llx_facturedet SET total_ht = ?, total_tva = ?, total_ttc = ? WHERE rowid = ?',
            [x?.hi, x?.tva, x?.ti, d.rowid],
          );
        }
      }
    }
    await recalcularTotales(s, id);
    const ie = await uno(
      s,
      `SELECT CAST(IFNULL(icui,0)+IFNULL(ibua,0)+IFNULL(icl,0)+IFNULL(adv,0)+IFNULL(impuesto_consumo,0)+IFNULL(otros_impuestos,0) AS ${DEC}) AS v
         FROM llx_facture_extrafields WHERE fk_object = ?`,
      [id],
    );
    if (ie && Number(ie.v ?? 0) !== 0) {
      await s.ejecutar(`UPDATE llx_facture SET total_ttc = total_ttc + ${dec} WHERE rowid = ?`, [
        ie.v,
        id,
      ]);
    }

    // ── Numeración ────────────────────────────────────────────────────────
    const tn = await uno(s, 'SELECT CAST(CAST(? AS CHAR(10)) AS UNSIGNED) AS t', [tipoFac]);
    let tipoNumeracion = ent(tn?.t);
    let resolucionId: number | null = null;
    if (!local) {
      const sel = async (sql: string, prm: unknown[]) => {
        const f = await uno(s, sql, prm);
        return f ? f.v : undefined;
      };
      let resOrigen: unknown = null;
      const asignar = (v: unknown) => {
        if (v !== undefined) resOrigen = v;
      };
      if (tipoNumeracion === 1) {
        if (conOrigen) {
          asignar(
            await sel(
              "SELECT resolucion AS v FROM llx_facturacione_config_invoice WHERE estado = 1 AND tipo_factura = 2 AND ? LIKE CONCAT(prefijo, '%') ORDER BY CHAR_LENGTH(prefijo) DESC LIMIT 1",
              [refOrigen],
            ),
          );
          if (resOrigen === null) {
            asignar(
              await sel(
                'SELECT resolucion AS v FROM llx_facturacione_config_invoice WHERE estado = 1 AND tipo_factura = 2 AND resolucion = 0 LIMIT 1',
                [],
              ),
            );
          }
        } else {
          asignar(
            await sel(
              `SELECT fci.resolucion AS v FROM llx_pos_cash pc INNER JOIN llx_facturacione_config_invoice fci
                  ON fci.rowid = pc.fk_resolucion_factura AND fci.estado = 1 AND fci.tipo_factura = 2 WHERE pc.fk_soc = ? LIMIT 1`,
              [usuario],
            ),
          );
        }
        if (resOrigen !== null) {
          const v1 = await sel(
            'SELECT rowid AS v FROM llx_facturacione_config_creditnote WHERE estado = 1 AND resolucion = ? LIMIT 1',
            [resOrigen],
          );
          if (v1 !== undefined) resolucionId = ent(v1);
          if (resolucionId === null) {
            const v2 = await sel(
              'SELECT rowid AS v FROM llx_facturacione_config_creditnote WHERE estado = 1 AND tipo_factura = 2 AND resolucion = 0 LIMIT 1',
              [],
            );
            if (v2 !== undefined) resolucionId = ent(v2);
            if (resolucionId === null) {
              const v3 = await sel(
                'SELECT rowid AS v FROM llx_facturacione_config_creditnote_pos WHERE estado = 1 AND resolucion = 0 LIMIT 1',
                [],
              );
              if (v3 !== undefined) resolucionId = ent(v3);
              if (resolucionId !== null) tipoNumeracion = 2;
              else {
                await fallar(
                  `No existe una resolucion de nota credito (electronica) activa con el Numero de Resolucion [${txt(resOrigen) ?? ''}] de la factura, ni un default electronico o POS (resolucion=0) configurado`,
                );
              }
            }
          }
        }
      } else {
        const pos = tipoNumeracion === 2;
        const tablaInv = pos
          ? 'llx_facturacione_config_invoice_pos'
          : 'llx_facturacione_config_invoice_borrador';
        const tablaNc = pos
          ? 'llx_facturacione_config_creditnote_pos'
          : 'llx_facturacione_config_creditnote_borrador';
        const campoCaja = pos ? 'fk_resolucion_pos' : 'fk_resolucion_borrador';
        if (conOrigen) {
          asignar(
            await sel(
              `SELECT resolucion AS v FROM ${tablaInv} WHERE estado = 1 AND tipo_factura = 2 AND ? LIKE CONCAT(prefijo, '%') ORDER BY CHAR_LENGTH(prefijo) DESC LIMIT 1`,
              [refOrigen],
            ),
          );
        } else {
          asignar(
            await sel(
              `SELECT fci.resolucion AS v FROM llx_pos_cash pc INNER JOIN ${tablaInv} fci
                  ON fci.rowid = pc.${campoCaja} AND fci.estado = 1 AND fci.tipo_factura = 2 WHERE pc.fk_soc = ? LIMIT 1`,
              [usuario],
            ),
          );
        }
        if (resOrigen !== null) {
          const v1 = await sel(
            `SELECT rowid AS v FROM ${tablaNc} WHERE estado = 1 AND resolucion = ? LIMIT 1`,
            [resOrigen],
          );
          if (v1 !== undefined) resolucionId = ent(v1);
          if (resolucionId === null) {
            await fallar(
              `No existe una resolucion de nota credito (${pos ? 'POS' : 'borrador'}) activa con el Numero de Resolucion [${txt(resOrigen) ?? ''}] de la factura`,
            );
          }
        }
      }
    }
    let numref: string | null;
    if (local) {
      numref = numLocal;
      await avanzarConNumeroLocal(s, numref);
    } else {
      // H1: contador por prefijo (no sp_pos_numerar_factura).
      const cfg = await configNumeracion(s, tipoNumeracion, 2, resolucionId);
      if (!cfg.ok) await fallar(cfg.mensaje);
      const n = await tomarConsecutivo(
        s,
        (cfg as { ok: true; cfg: Parameters<typeof tomarConsecutivo>[1] }).cfg,
        id,
      );
      if (!n.ok) await fallar(n.mensaje);
      numref = (n as { ok: true; ref: string }).ref;
    }
    await s.ejecutar(
      'UPDATE llx_facture SET ref = ?, fk_statut = 1, fk_user_valid = ?, date_valid = DATE(NOW()) WHERE rowid = ?',
      [numref, usuario, id],
    );
    r.ref = numref;
    if (local) await asignarResolucionFactura(s, id);
    if (metodos !== null) {
      await s.ejecutar('UPDATE llx_facture_extrafields SET metodoPago = ? WHERE fk_object = ?', [
        metodos,
        id,
      ]);
    }

    // ── Asientos, factura origen, puntos ──────────────────────────────────
    const [stA, msgA] = await generarAsientosContables(s, id, 'Nota crédito', usuario, 1);
    r.statusAsientos = stA;
    r.messageAsientos = msgA;
    if (conOrigen) {
      await s.ejecutar(
        `UPDATE llx_facture SET fk_statut = 3, close_code = 'replaced', close_note = 'Factura anulada con nota crédito []',
                fk_user_closing = ?, date_closing = NOW() WHERE rowid = ?`,
        [usuario, idOrigen],
      );
      await s.ejecutar(
        'UPDATE llx_societe_remise_except SET fk_facture = NULL WHERE fk_facture = ?',
        [idOrigen],
      );
      const fide = await uno(
        s,
        "SELECT IFNULL((SELECT value FROM llx_const WHERE name = 'FIDELIZACION' AND entity = 1 LIMIT 1), '0') >= '1' AS si",
      );
      if (Number(fide?.si) === 1) {
        const d = await uno(
          s,
          'SELECT id, cantidad_puntos FROM llx_pos_puntos_fidelizacion_detalle WHERE fk_facture = ? LIMIT 1',
          [idOrigen],
        );
        if (d && d.id !== null) {
          await s.ejecutar(
            'UPDATE llx_pos_puntos_fidelizacion_detalle SET estado = 0, puntos_restante = 0 WHERE id = ?',
            [d.id],
          );
          const c = await uno(
            s,
            'SELECT id, puntos_acomulados, historico_puntos FROM llx_pos_puntos_fidelizacion WHERE fk_client = ? LIMIT 1',
            [socid],
          );
          if (c && c.id !== null) {
            await s.ejecutar(
              `UPDATE llx_pos_puntos_fidelizacion SET puntos_acomulados = CAST(? AS SIGNED) - IFNULL(CAST(? AS SIGNED), 0),
                      historico_puntos = CAST(? AS SIGNED) - IFNULL(CAST(? AS SIGNED), 0) WHERE id = ?`,
              [c.puntos_acomulados, d.cantidad_puntos, c.historico_puntos, d.cantidad_puntos, c.id],
            );
          }
          await actualizarPuntosCliente(s, socid);
        }
      }
    }

    // ── Reembolso (pagos negativos) ───────────────────────────────────────
    if (metodos !== null && (stA ?? 0) === 1) {
      let suma = '0';
      const ms = await s.filas(
        `SELECT idMetodo AS id, CAST(valor AS ${DEC}) AS valor FROM JSON_TABLE(CAST(? AS CHAR(2000)), '$[*]' COLUMNS (
           idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor')) jt`,
        [metodos],
      );
      for (const m of ms) {
        if (!(Number(m.valor ?? 0) > 0)) continue;
        const neg = txt((await uno(s, `SELECT CAST(-${dec} AS ${DEC}) AS v`, [m.valor]))?.v);
        // CALL sp_pos_registrar_pago(nota, p_fk_bank_terminal, -valor, usuario, v_id_metodo, 0, NULL).
        const [, stP, msgP, prefijo] = await registrarPago(s, {
          idFactura: id,
          metodo: a?.terminal,
          monto: neg,
          empleado: usuario,
          override: m.id,
          statut: 0,
          fecha: null,
        });
        if (prefijo) prefijosPago.add(prefijo);
        if (stP !== 1) await fallar(`Error al registrar pago: ${msgP}`);
        suma =
          txt((await uno(s, `SELECT CAST(${dec} + ${dec} AS ${DEC}) AS v`, [suma, m.valor]))?.v) ??
          '0';
      }
      const t = await uno(
        s,
        `SELECT ${dec} >= CAST(ABS(total_ttc) AS ${DEC}) AS pagada FROM llx_facture WHERE rowid = ?`,
        [suma, id],
      );
      if (Number(t?.pagada) === 1) {
        await s.ejecutar(
          'UPDATE llx_facture SET fk_statut = 2, paye = 1, fk_user_closing = ?, date_closing = NOW() WHERE rowid = ?',
          [usuario, id],
        );
      }
    }
    await s.confirmar();
    enTransaccion = false;
    for (const pr of prefijosPago) await s.soltar(candadoPagos(pr));
    r.status = 1;
    r.message = 'Nota crédito registrada correctamente';

    // ── Después del COMMIT: evento y DIAN ─────────────────────────────────
    if ((r.statusAsientos ?? 1) !== 1) {
      await registrarEventoFactura(s, {
        idFactura: id,
        socid,
        usuario,
        typeCode: 'AC_OTH',
        code: 'AC_OTH',
        label: `Nota crédito ${r.ref ?? ''} guardada sin contabilizar`,
        note: r.messageAsientos,
      });
    }
    if (tipoFac === '1' || tipoFac === '2') {
      if (local) {
        await sembrarNumeracionLocal(s, id, tipoFac, [
          p.cufe_local,
          p.qr_local,
          p.fecha_nc_local,
          p.num_nc_local,
          p.consecutivo_local,
          p.resolucion_local,
          p.resolucion_numero_local,
          p.software_id_local,
        ]);
      }
      const [stD, msgD, cude, qr] = await armarJsonNotaCreditoDian(s, id, 0);
      r.statusDian = stD;
      r.messageDian = msgD;
      r.cudeDian = cude;
      r.qrDian = qr;
    }
    return r;
  } catch (error) {
    if (error instanceof Fin) return r;
    const e = error as { sqlState?: string; sqlMessage?: string };
    if (e?.sqlState === undefined) throw error;
    // EXIT HANDLER del procedimiento: ROLLBACK, status 2 y sin idFactura.
    if (enTransaccion) await s.deshacer();
    r.status = 2;
    r.message = `Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`.slice(0, 500);
    r.idFactura = null;
    return r;
  } finally {
    for (const pr of prefijosPago) await s.soltar(candadoPagos(pr)).catch(() => undefined);
  }
}

/** sp_pos_cotizacion_resolver_apertura → {apertura, status, message}. */
async function resolverApertura(s: SesionLegado, refApertura: unknown, usuario: number | null) {
  const ref = txt(refApertura) ?? '';
  if (ref !== '') {
    const f = await uno(
      s,
      'SELECT rowid FROM llx_integrospos_terminal_aperturacierre WHERE ref_local = ? ORDER BY rowid DESC LIMIT 1',
      [ref],
    );
    if (!f) {
      return {
        apertura: null,
        status: 2,
        message: `Error: No se ha sincronizado la apertura de caja con referencia local [${ref}]`,
      };
    }
    return { apertura: ent(f.rowid), status: 1, message: '' };
  }
  const f = await uno(
    s,
    'SELECT rowid FROM llx_integrospos_terminal_aperturacierre WHERE fk_user = ? AND estado = 1 ORDER BY rowid DESC LIMIT 1',
    [usuario],
  );
  if (!f) {
    return {
      apertura: null,
      status: 2,
      message:
        'Error: No existe una apertura de caja activa para este terminal. Por favor, abra la caja antes de emitir facturas',
    };
  }
  return { apertura: ent(f.rowid), status: 1, message: '' };
}

/** sp_pos_cotizacion_recalcular_totales. */
export async function recalcularTotales(s: SesionLegado, id: number): Promise<void> {
  const t = await uno(
    s,
    `SELECT CAST(IFNULL(SUM(total_ht), 0) AS ${DEC}) AS ht, CAST(IFNULL(SUM(total_tva), 0) AS ${DEC}) AS tva,
            CAST(IFNULL(SUM(total_ttc), 0) AS ${DEC}) AS ttc FROM llx_facturedet WHERE fk_facture = ?`,
    [id],
  );
  const e = await uno(
    s,
    `SELECT CAST(IFNULL(SUM(fe.icui), 0) AS ${DEC}) AS icui, CAST(IFNULL(SUM(fe.ibua), 0) AS ${DEC}) AS ibua,
            CAST(IFNULL(SUM(fe.icl), 0) AS ${DEC}) AS icl, CAST(IFNULL(SUM(fe.adv), 0) AS ${DEC}) AS adv,
            CAST(IFNULL(SUM(fe.impuesto_consumo), 0) AS ${DEC}) AS ic, CAST(IFNULL(SUM(fe.otros_impuestos), 0) AS ${DEC}) AS otros
       FROM llx_facturedet fd INNER JOIN llx_facturedet_extrafields fe ON fe.fk_object = fd.rowid WHERE fd.fk_facture = ?`,
    [id],
  );
  await s.ejecutar(
    `UPDATE llx_facture SET total_ht = ${dec}, total_tva = ${dec}, total_ttc = ${dec}, multicurrency_total_ht = ${dec},
            multicurrency_total_tva = ${dec}, multicurrency_total_ttc = ${dec} WHERE rowid = ?`,
    [t?.ht, t?.tva, t?.ttc, t?.ht, t?.tva, t?.ttc, id],
  );
  const hay = await uno(
    s,
    'SELECT COUNT(*) AS n FROM llx_facture_extrafields WHERE fk_object = ?',
    [id],
  );
  const v = [e?.icui, e?.ibua, e?.icl, e?.adv, e?.ic, e?.otros];
  if (Number(hay?.n) > 0) {
    await s.ejecutar(
      `UPDATE llx_facture_extrafields SET icui = ${dec}, ibua = ${dec}, icl = ${dec}, adv = ${dec}, impuesto_consumo = ${dec},
              otros_impuestos = ${dec} WHERE fk_object = ?`,
      [...v, id],
    );
  } else {
    await s.ejecutar(
      `INSERT INTO llx_facture_extrafields (fk_object, icui, ibua, icl, adv, impuesto_consumo, otros_impuestos)
       VALUES (?, ${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ${dec})`,
      [id, ...v],
    );
  }
}

type Fallar = (m: string | null) => Promise<never>;
type SumarStock = (producto: unknown, cant: unknown, precio: unknown) => Promise<void>;

/** Sin origen, líneas estáticas (los totales vienen del POS): las mismas tres sentencias. */
async function lineasEstaticas(
  s: SesionLegado,
  id: number,
  lineas: string | null,
  bodega: number | null,
  usuario: number | null,
  fallar: Fallar,
) {
  const inv = await uno(
    s,
    `SELECT jt.idProduct AS v FROM JSON_TABLE(?, '$[*]' COLUMNS (
       idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
       cant DECIMAL(24,8) PATH '$.cant' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR)) jt
       LEFT JOIN llx_product p ON p.rowid = jt.idProduct WHERE p.rowid IS NULL OR jt.cant <= 0 LIMIT 1`,
    [lineas],
  );
  if (inv && inv.v !== null) {
    await fallar(`Línea inválida: producto [${txt(inv.v)}] no existe o cant <= 0`);
  }
  await s.ejecutar(
    `INSERT INTO llx_facturedet (fk_facture, fk_product, label, description, qty, tva_tx, localtax1_tx, localtax1_type,
       localtax2_tx, localtax2_type, remise_percent, subprice, subprice_ttc, price, total_ht, total_tva, total_localtax1,
       total_localtax2, total_ttc, product_type, batch, rang, fk_code_ventilation, buy_price_ht, multicurrency_subprice,
       multicurrency_subprice_ttc, multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
     SELECT ?, jt.idProduct, p.label, TRIM(CONCAT(IFNULL(p.description, ''), ' ', IFNULL(jt.note, ''))), ABS(jt.cant), jt.tva_tx,
            jt.localtax1_tx, jt.localtax1_type, jt.localtax2_tx, jt.localtax2_type, jt.descuentoPorcentaje, -ABS(jt.precioUnitario),
            -ABS(jt.precioUnitarioConIva), -ABS(jt.precioUnitario), -ABS(jt.totalSinIva), -ABS(jt.totalIva),
            -ABS(jt.totalImpuestoLocal1), -ABS(jt.totalImpuestoLocal2), -ABS(jt.totalConIva), IFNULL(p.fk_product_type, 0),
            NULLIF(jt.lote, ''), jt.idx, 0, IFNULL(jt.costoUnitario, IF(IFNULL(p.cost_price, 0) > 0, p.cost_price, IFNULL(p.pmp, 0))),
            -ABS(jt.precioUnitario), -ABS(jt.precioUnitarioConIva), -ABS(jt.totalSinIva), -ABS(jt.totalIva), -ABS(jt.totalConIva)
       FROM JSON_TABLE(?, '$[*]' COLUMNS (${COLUMNAS_ESTATICAS})) jt
       JOIN llx_product p ON p.rowid = jt.idProduct ORDER BY jt.idx`,
    [id, lineas],
  );
  await s.ejecutar(
    `INSERT INTO llx_facturedet_extrafields (fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos, retefuente, ica,
       reteiva, ventilation_retefuente, ventilation_reteica, ventilation_reteiva, tarifa_retencion_aplicada,
       base_retencion_aplicada, fk_plantilla_contable, observaciones)
     SELECT fd.rowid, -ABS(jt.ibua), -ABS(jt.icl), -ABS(jt.adv), -ABS(jt.icui), -ABS(jt.impuestoConsumo), -ABS(jt.otrosImpuestos),
            -ABS(jt.retefuente), -ABS(jt.reteica), -ABS(jt.reteiva), NULLIF(jt.ventilation_retefuente, 0),
            NULLIF(jt.ventilation_reteica, 0), NULLIF(jt.ventilation_reteiva, 0), jt.tarifa_retencion_aplicada,
            jt.base_retencion_aplicada, NULLIF(jt.fk_plantilla, 0), NULLIF(jt.observaciones, '')
       FROM JSON_TABLE(?, '$[*]' COLUMNS (${COLUMNAS_ESTATICAS})) jt
       JOIN llx_facturedet fd ON fd.fk_facture = ? AND fd.rang = jt.idx
      WHERE jt.ibua <> 0 OR jt.icl <> 0 OR jt.adv <> 0 OR jt.icui <> 0 OR jt.impuestoConsumo <> 0 OR jt.otrosImpuestos <> 0
         OR jt.retefuente <> 0 OR jt.reteica <> 0 OR jt.reteiva <> 0 OR jt.tarifa_retencion_aplicada IS NOT NULL
         OR IFNULL(jt.fk_plantilla, 0) > 0 OR (jt.observaciones IS NOT NULL AND jt.observaciones <> '')`,
    [lineas, id],
  );
  if ((bodega ?? 0) > 0) {
    await s.ejecutar(
      `INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, price, label, fk_user_author,
         fk_origin, origintype)
       SELECT NOW(), fd.fk_product, ?, fn_pos_stock_cant(fd.qty), 3, ABS(fd.subprice), 'Nota crédito', ?, ?, 'facture'
         FROM llx_facturedet fd WHERE fd.fk_facture = ? AND fd.fk_product > 0 AND fd.qty > 0`,
      [bodega, usuario, id, id],
    );
    await s.ejecutar(
      `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel)
       SELECT fd.fk_product, ?, SUM(fn_pos_stock_cant(fd.qty)) FROM llx_facturedet fd
        WHERE fd.fk_facture = ? AND fd.fk_product > 0 AND fd.qty > 0 GROUP BY fd.fk_product
       ON DUPLICATE KEY UPDATE reel = reel + VALUES(reel)`,
      [bodega, id],
    );
    await s.ejecutar(
      `UPDATE llx_product p JOIN (SELECT DISTINCT fk_product FROM llx_facturedet WHERE fk_facture = ? AND fk_product > 0) t
          ON t.fk_product = p.rowid
         SET p.stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = p.rowid)`,
      [id],
    );
    // Corrige apipos: lo devuelto queda pendiente para la tienda en línea.
    await marcarStockTienda(s, 'llx_', {
      subconsulta: `SELECT fk_product FROM llx_facturedet WHERE fk_facture = ${Number(id)} AND fk_product > 0 AND qty > 0`,
    });
  }
}

/** Sin origen, líneas dinámicas (el procedimiento calcula precios y totales). */
async function lineasDinamicas(
  s: SesionLegado,
  id: number,
  lineas: string | null,
  margen: string,
  bodega: number | null,
  sumarStock: SumarStock,
  fallar: Fallar,
) {
  const filas = await s.filas(
    `SELECT idProduct, CAST(cant AS ${DEC}) AS cant, CAST(precio AS ${DEC}) AS precio, CAST(tva_tx AS DECIMAL(7,4)) AS tva,
            CAST(nivelPrecioConIva AS ${DEC}) AS con, CAST(nivelPrecioSinIva AS ${DEC}) AS sin, CAST(ibua AS ${DEC}) AS ibua,
            CAST(icl AS ${DEC}) AS icl, CAST(adv AS ${DEC}) AS adv, CAST(icui AS ${DEC}) AS icui,
            CAST(impuestoConsumo AS ${DEC}) AS ic, CAST(otrosImpuestos AS ${DEC}) AS otros
       FROM JSON_TABLE(?, '$[*]' COLUMNS (
         idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         cant DECIMAL(24,8) PATH '$.cant' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         precio DECIMAL(24,8) PATH '$.precio' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         tva_tx DECIMAL(7,4) PATH '$.tva_tx' NULL ON EMPTY NULL ON ERROR,
         nivelPrecioConIva DECIMAL(24,8) PATH '$.nivelPrecioConIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         nivelPrecioSinIva DECIMAL(24,8) PATH '$.nivelPrecioSinIva' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         ibua DECIMAL(24,8) PATH '$.ibua' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         icl DECIMAL(24,8) PATH '$.icl' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         adv DECIMAL(24,8) PATH '$.adv' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         icui DECIMAL(24,8) PATH '$.icui' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         impuestoConsumo DECIMAL(24,8) PATH '$.impuestoConsumo' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR,
         otrosImpuestos DECIMAL(24,8) PATH '$.otrosImpuestos' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR)) jt`,
    [lineas],
  );
  for (const l of filas) {
    const chk = await uno(
      s,
      `SELECT IFNULL(?, 0) = 0 OR IFNULL(${dec}, 0) = 0 OR (IFNULL(${dec}, 0) <= 0 AND IFNULL(${dec}, 0) <= 0) AS mal`,
      [l.idProduct, l.cant, l.precio, l.con],
    );
    if (Number(chk?.mal) === 1) {
      await fallar(
        'Cada línea debe contener idProduct, cant y un precio (o nivelPrecioConIva/SinIva) mayor a cero',
      );
    }
    const pr = await uno(
      s,
      `SELECT CAST(tva_tx AS DECIMAL(7,4)) AS tva, CAST(IFNULL(localtax1_tx, 0) AS DECIMAL(7,4)) AS lt1,
              CAST(IFNULL(localtax2_tx, 0) AS DECIMAL(7,4)) AS lt2, IFNULL(fk_product_type, 0) AS tipo, label, description,
              CAST(IFNULL(cost_price, 0) AS ${DEC}) AS costo, CAST(IFNULL(pmp, 0) AS ${DEC}) AS pmp
         FROM llx_product WHERE rowid = ?`,
      [l.idProduct],
    );
    if (!pr) await fallar(`Producto no encontrado [${txt(l.idProduct)}]`);
    // Precios: los mismos SET del procedimiento, cada uno con el tipo de su variable.
    const c = await uno(
      s,
      `SELECT tva, ok, sub, ttc,
              CAST(-sub * cant AS ${DEC}) AS ht_t,
              CAST(-((ttc - sub) * cant) AS ${DEC}) AS tva_t,
              CAST(-((lt1 / 100) * sub * cant) AS ${DEC}) AS lt1_t,
              CAST(-((lt2 / 100) * sub * cant) AS ${DEC}) AS lt2_t,
              CAST(IF(costo > 0, costo, pmp) AS ${DEC}) AS buy
         FROM (
           SELECT tva, cant, lt1, lt2, costo, pmp, ok,
                  CAST(IF(con > 0 AND tva > 0, con2 / (1 + (tva / 100)), precio2) AS ${DEC}) AS sub,
                  CAST(IF(con > 0 AND tva > 0, con2, ROUND(precio2 * (1 + (tva / 100)))) AS ${DEC}) AS ttc
             FROM (
               SELECT tva, cant, con, sin, lt1, lt2, costo, pmp, ok,
                      CAST(IF(margen > 0 AND ABS(con - ent) <= margen, ent, con) AS ${DEC}) AS con2,
                      CAST(IF(margen > 0 AND tva > 0 AND ABS(aprox - CAST(ROUND(aprox) AS SIGNED)) < margen,
                              CAST(ROUND(aprox) AS SIGNED) / (1 + (tva / 100)), precio1) AS ${DEC}) AS precio2
                 FROM (
                   SELECT tva, cant, con, sin, lt1, lt2, costo, pmp, precio1, margen,
                          NOT (IFNULL(con, 0) <= 0 AND precio1 <= 0) AS ok,
                          CAST(ROUND(con, 0) AS SIGNED) AS ent,
                          CAST(precio1 * (1 + (tva / 100)) AS ${DEC}) AS aprox
                     FROM (
                       SELECT CAST(IFNULL(CAST(? AS DECIMAL(7,4)), CAST(? AS DECIMAL(7,4))) AS DECIMAL(7,4)) AS tva,
                              ${dec} AS cant, ${dec} AS con, ${dec} AS sin, CAST(? AS DECIMAL(7,4)) AS lt1,
                              CAST(? AS DECIMAL(7,4)) AS lt2, ${dec} AS costo, ${dec} AS pmp, CAST(? AS DECIMAL(10,4)) AS margen,
                              CAST(IF(IFNULL(${dec}, 0) > 0 AND IFNULL(${dec}, 0) > 0, ${dec}, ${dec}) AS ${DEC}) AS precio1
                   ) v1) v2) v3) v4`,
      [
        l.tva,
        pr?.tva,
        l.cant,
        l.con,
        l.sin,
        pr?.lt1,
        pr?.lt2,
        pr?.costo,
        pr?.pmp,
        margen,
        l.con,
        l.sin,
        l.sin,
        l.precio,
      ],
    );
    if (Number(c?.ok) !== 1) {
      await fallar(
        `Producto [${txt(pr?.label) ?? ''}]: se requiere precio o nivelPrecioConIva+nivelPrecioSinIva`,
      );
    }
    const ttcLinea = await uno(s, `SELECT CAST(${dec} + ${dec} + ${dec} + ${dec} AS ${DEC}) AS v`, [
      c?.ht_t,
      c?.tva_t,
      c?.lt1_t,
      c?.lt2_t,
    ]);
    const ins = await s.ejecutar(
      `INSERT INTO llx_facturedet (fk_facture, fk_product, label, description, qty, tva_tx, localtax1_tx, localtax2_tx,
         remise_percent, subprice, subprice_ttc, price, total_ht, total_tva, total_localtax1, total_localtax2, total_ttc,
         product_type, rang, fk_code_ventilation, buy_price_ht, multicurrency_subprice, multicurrency_total_ht,
         multicurrency_total_tva, multicurrency_total_ttc)
       VALUES (?, ?, ?, ?, ${dec}, CAST(? AS DECIMAL(7,4)), CAST(? AS DECIMAL(7,4)), CAST(? AS DECIMAL(7,4)), 0, -${dec}, -${dec},
               -${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ?, 0, 0, ${dec}, -${dec}, ${dec}, ${dec}, ${dec})`,
      [
        id,
        l.idProduct,
        pr?.label,
        pr?.description,
        l.cant,
        c?.tva,
        pr?.lt1,
        pr?.lt2,
        c?.sub,
        c?.ttc,
        c?.sub,
        c?.ht_t,
        c?.tva_t,
        c?.lt1_t,
        c?.lt2_t,
        ttcLinea?.v,
        pr?.tipo,
        c?.buy,
        c?.sub,
        c?.ht_t,
        c?.tva_t,
        ttcLinea?.v,
      ],
    );
    const imp = await uno(
      s,
      `SELECT (ABS(IFNULL(${dec},0))+ABS(IFNULL(${dec},0))+ABS(IFNULL(${dec},0))+ABS(IFNULL(${dec},0))+ABS(IFNULL(${dec},0))+ABS(IFNULL(${dec},0))) > 0 AS si`,
      [l.ibua, l.icl, l.adv, l.icui, l.ic, l.otros],
    );
    if (Number(imp?.si) === 1) {
      await s.ejecutar(
        `INSERT INTO llx_facturedet_extrafields (fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos)
         VALUES (?, -ABS(IFNULL(${dec},0)), -ABS(IFNULL(${dec},0)), -ABS(IFNULL(${dec},0)), -ABS(IFNULL(${dec},0)),
                 -ABS(IFNULL(${dec},0)), -ABS(IFNULL(${dec},0)))`,
        [ins.insertId, l.ibua, l.icl, l.adv, l.icui, l.ic, l.otros],
      );
    }
    if ((bodega ?? 0) > 0) await sumarStock(l.idProduct, l.cant, c?.sub);
  }
}

/** Con factura origen: devolución total o de los productos pedidos (con cantidades restantes). */
async function lineasConOrigen(
  s: SesionLegado,
  id: number,
  idOrigen: number,
  refOrigen: string | null,
  lineas: string | null,
  estatica: boolean,
  bodega: number | null,
  sumarStock: SumarStock,
  fallar: Fallar,
) {
  const filtro = lineas !== null;
  const det = await s.filas(
    `SELECT fd.rowid, fd.fk_product AS prod, CAST(fd.subprice AS ${DEC}) AS sub, CAST(fd.tva_tx AS DECIMAL(7,4)) AS tva,
            CAST(IFNULL(fd.localtax1_tx, 0) AS DECIMAL(7,4)) AS lt1, CAST(IFNULL(fd.localtax2_tx, 0) AS DECIMAL(7,4)) AS lt2,
            CAST(fd.qty AS ${DEC}) AS qty, CAST(IFNULL(fd.buy_price_ht, 0) AS ${DEC}) AS buy, fd.rang,
            CAST(fd.label AS CHAR(255)) AS label, fd.description, fd.product_type, CAST(IFNULL(p.ref, '') AS CHAR(128)) AS ref,
            CAST(IFNULL(fee.ibua, 0) AS ${DEC}) AS ibua, CAST(IFNULL(fee.icl, 0) AS ${DEC}) AS icl,
            CAST(IFNULL(fee.adv, 0) AS ${DEC}) AS adv, CAST(IFNULL(fee.icui, 0) AS ${DEC}) AS icui,
            CAST(IFNULL(fee.impuesto_consumo, 0) AS ${DEC}) AS ic, CAST(IFNULL(fee.otros_impuestos, 0) AS ${DEC}) AS otros
       FROM llx_facturedet fd LEFT JOIN llx_product p ON p.rowid = fd.fk_product
       LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid WHERE fd.fk_facture = ?`,
    [idOrigen],
  );
  let alguna = false;
  // Variables que el procedimiento no reinicia entre líneas.
  let lt1Type: string | null = null;
  let lt2Type: string | null = null;
  let e: Record<string, unknown> = {};
  for (const d of det) {
    let cant: unknown;
    let proporcion: unknown = '1';
    let sub: unknown = d.sub;
    let tva: unknown = d.tva;
    let lt1: unknown = d.lt1;
    let lt2: unknown = d.lt2;
    let buy: unknown = d.buy;
    let description: unknown = d.description;
    let remise: unknown = 0;
    let lote: unknown = null;
    let tot: Record<string, unknown> | undefined;
    if (filtro) {
      const q = await uno(
        s,
        `SELECT CAST(jt.cant AS ${DEC}) AS cant FROM JSON_TABLE(?, '$[*]' COLUMNS (
           idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant')) jt WHERE jt.idProduct = ? LIMIT 1`,
        [lineas, d.prod],
      );
      if (!q || q.cant === null) continue;
      cant = q.cant;
      const y = await uno(
        s,
        `SELECT ya, ya >= total AS completo, ${dec} > total - ya AS excede,
                CONCAT('El producto [', ?, '] ya fue devuelto completamente. [Facturado: ', total, ', Ya devuelto: ', ya, ']') AS m1,
                CONCAT('El producto [', ?, '] excede la cantidad disponible. [Facturado: ', total, ', Ya devuelto: ', ya,
                       ', Intento: ', ${dec}, ']') AS m2
           FROM (SELECT CAST(IFNULL((SELECT SUM(fd.qty) FROM llx_facture fc JOIN llx_facturedet fd ON fc.rowid = fd.fk_facture
                                      WHERE fc.fk_facture_source = ? AND fd.fk_product = ?), 0) AS ${DEC}) AS ya,
                        ${dec} AS total) v`,
        [cant, d.ref, d.ref, cant, idOrigen, d.prod, d.qty],
      );
      if (Number(y?.completo) === 1) await fallar(txt(y?.m1));
      if (Number(y?.excede) === 1) await fallar(txt(y?.m2));
      tot = await uno(
        s,
        `SELECT CAST(IF(q > 0, c / q, 1) AS ${DEC}) AS prop, tu,
                CAST(-ROUND(sub * c) AS ${DEC}) AS ht, CAST(-tu AS ${DEC}) AS tva_t, CAST(0 AS ${DEC}) AS lt1_t,
                CAST(0 AS ${DEC}) AS lt2_t, CAST(-ROUND(sub * c + tu) AS ${DEC}) AS ttc,
                CAST(ABS(sub) * (1 + tva / 100) AS ${DEC}) AS sttc
           FROM (SELECT q, c, sub, tva, CAST(ROUND((tva * sub / 100) * c) AS ${DEC}) AS tu
                   FROM (SELECT ${dec} AS q, ${dec} AS c, ${dec} AS sub, CAST(? AS DECIMAL(7,4)) AS tva) a) b`,
        [d.qty, cant, d.sub, d.tva],
      );
      proporcion = tot?.prop;
      if (estatica) {
        const f = await uno(
          s,
          `SELECT jt.tva_tx, jt.localtax1_tx, jt.localtax1_type, jt.localtax2_tx, jt.localtax2_type, jt.descuentoPorcentaje,
                  jt.precioUnitario, jt.precioUnitarioConIva, jt.totalSinIva, jt.totalIva, jt.totalConIva, jt.totalImpuestoLocal1,
                  jt.totalImpuestoLocal2, jt.costoUnitario, jt.ibua, jt.icl, jt.adv, jt.icui, jt.impuestoConsumo, jt.otrosImpuestos,
                  jt.retefuente, jt.reteica, jt.reteiva, jt.ventilation_retefuente, jt.ventilation_reteica, jt.ventilation_reteiva,
                  jt.tarifa_retencion_aplicada, jt.base_retencion_aplicada, jt.fk_plantilla, jt.observaciones, jt.lote, jt.note
             FROM JSON_TABLE(?, '$[*]' COLUMNS (${COLUMNAS_ESTATICAS})) jt WHERE jt.idProduct = ? ORDER BY jt.idx LIMIT 1`,
          [lineas, d.prod],
        );
        if (f) e = f;
        const v = await uno(
          s,
          `SELECT CAST(ABS(${dec}) AS ${DEC}) AS sub, CAST(ABS(${dec}) AS ${DEC}) AS sttc, CAST(-ABS(${dec}) AS ${DEC}) AS ht,
                  CAST(-ABS(${dec}) AS ${DEC}) AS tva_t, CAST(-ABS(${dec}) AS ${DEC}) AS lt1_t, CAST(-ABS(${dec}) AS ${DEC}) AS lt2_t,
                  CAST(-ABS(${dec}) AS ${DEC}) AS ttc, CAST(IFNULL(${dec}, ${dec}) AS ${DEC}) AS buy,
                  NULLIF(CAST(? AS CHAR(128)), '') AS lote,
                  IF(IFNULL(CAST(? AS CHAR(255)), '') <> '', TRIM(CONCAT(IFNULL(?, ''), ' ', CAST(? AS CHAR(255)))), ?) AS descr`,
          [
            e.precioUnitario,
            e.precioUnitarioConIva,
            e.totalSinIva,
            e.totalIva,
            e.totalImpuestoLocal1,
            e.totalImpuestoLocal2,
            e.totalConIva,
            e.costoUnitario,
            buy,
            e.lote,
            e.note,
            description,
            e.note,
            description,
          ],
        );
        sub = v?.sub;
        tot = {
          ...tot,
          sttc: v?.sttc,
          ht: v?.ht,
          tva_t: v?.tva_t,
          lt1_t: v?.lt1_t,
          lt2_t: v?.lt2_t,
          ttc: v?.ttc,
        };
        tva = e.tva_tx;
        lt1 = e.localtax1_tx;
        lt2 = e.localtax2_tx;
        lt1Type = txt(e.localtax1_type);
        lt2Type = txt(e.localtax2_type);
        remise = e.descuentoPorcentaje;
        lote = v?.lote;
        buy = v?.buy;
        description = v?.descr;
      }
    } else {
      cant = d.qty;
      tot = await uno(
        s,
        `SELECT ht, tva_t, lt1_t, lt2_t, CAST(ht + tva_t + lt1_t + lt2_t AS ${DEC}) AS ttc, sttc
           FROM (SELECT CAST(-sub * c AS ${DEC}) AS ht, CAST(-(((sub * (1 + tva / 100)) - sub) * c) AS ${DEC}) AS tva_t,
                        CAST(-((lt1 / 100) * sub * c) AS ${DEC}) AS lt1_t, CAST(-((lt2 / 100) * sub * c) AS ${DEC}) AS lt2_t,
                        CAST(ABS(sub) * (1 + tva / 100) AS ${DEC}) AS sttc
                   FROM (SELECT ${dec} AS sub, ${dec} AS c, CAST(? AS DECIMAL(7,4)) AS tva, CAST(? AS DECIMAL(7,4)) AS lt1,
                                CAST(? AS DECIMAL(7,4)) AS lt2) a) b`,
        [d.sub, cant, d.tva, d.lt1, d.lt2],
      );
    }
    alguna = true;
    const ins = await s.ejecutar(
      `INSERT INTO llx_facturedet (fk_facture, fk_product, label, description, qty, tva_tx, localtax1_tx, localtax1_type,
         localtax2_tx, localtax2_type, remise_percent, subprice, subprice_ttc, price, total_ht, total_tva, total_localtax1,
         total_localtax2, total_ttc, product_type, batch, rang, fk_code_ventilation, buy_price_ht, multicurrency_subprice,
         multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
       VALUES (?, ?, ?, ?, ${dec}, CAST(? AS DECIMAL(7,4)), CAST(? AS DECIMAL(7,4)), ?, CAST(? AS DECIMAL(7,4)), ?, CAST(? AS DOUBLE),
               -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), ${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ?, ?, ?, 0, ${dec},
               -ABS(${dec}), ${dec}, ${dec}, ${dec})`,
      [
        id,
        d.prod,
        d.label,
        description,
        cant,
        tva,
        lt1,
        lt1Type,
        lt2,
        lt2Type,
        remise,
        sub,
        tot?.sttc,
        sub,
        tot?.ht,
        tot?.tva_t,
        tot?.lt1_t,
        tot?.lt2_t,
        tot?.ttc,
        d.product_type,
        lote,
        d.rang,
        buy,
        sub,
        tot?.ht,
        tot?.tva_t,
        tot?.ttc,
      ],
    );
    if (filtro && estatica) {
      const x = await uno(
        s,
        `SELECT (ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(${dec})+ABS(IFNULL(${dec},0))) <> 0
                OR ? IS NOT NULL OR IFNULL(?, 0) > 0 OR IFNULL(?, '') <> '' AS si`,
        [
          e.ibua,
          e.icl,
          e.adv,
          e.icui,
          e.impuestoConsumo,
          e.otrosImpuestos,
          e.retefuente,
          e.reteica,
          e.reteiva,
          e.tarifa_retencion_aplicada,
          e.fk_plantilla,
          e.observaciones,
        ],
      );
      if (Number(x?.si) === 1) {
        await s.ejecutar(
          `INSERT INTO llx_facturedet_extrafields (fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos, retefuente,
             ica, reteiva, ventilation_retefuente, ventilation_reteica, ventilation_reteiva, tarifa_retencion_aplicada,
             base_retencion_aplicada, fk_plantilla_contable, observaciones)
           VALUES (?, -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), -ABS(${dec}), -ABS(${dec}),
                   -ABS(IFNULL(${dec}, 0)), NULLIF(?, 0), NULLIF(?, 0), NULLIF(?, 0), ${dec}, ${dec}, NULLIF(?, 0), NULLIF(?, ''))`,
          [
            ins.insertId,
            e.ibua,
            e.icl,
            e.adv,
            e.icui,
            e.impuestoConsumo,
            e.otrosImpuestos,
            e.retefuente,
            e.reteica,
            e.reteiva,
            e.ventilation_retefuente,
            e.ventilation_reteica,
            e.ventilation_reteiva,
            e.tarifa_retencion_aplicada,
            e.base_retencion_aplicada,
            e.fk_plantilla,
            e.observaciones,
          ],
        );
      }
    } else {
      const x = await uno(s, `SELECT (${dec}+${dec}+${dec}+${dec}+${dec}+${dec}) <> 0 AS si`, [
        d.ibua,
        d.icl,
        d.adv,
        d.icui,
        d.ic,
        d.otros,
      ]);
      if (Number(x?.si) === 1) {
        await s.ejecutar(
          `INSERT INTO llx_facturedet_extrafields (fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos)
           SELECT ?, -ABS(ibua * pr), -ABS(icl * pr), -ABS(adv * pr), -ABS(icui * pr), -ABS(ic * pr), -ABS(otros * pr)
             FROM (SELECT ${dec} AS ibua, ${dec} AS icl, ${dec} AS adv, ${dec} AS icui, ${dec} AS ic, ${dec} AS otros, ${dec} AS pr) v`,
          [ins.insertId, d.ibua, d.icl, d.adv, d.icui, d.ic, d.otros, proporcion],
        );
      }
    }
    if ((bodega ?? 0) > 0) await sumarStock(d.prod, cant, sub);
  }
  if (!alguna) {
    await fallar(
      refOrigen === null
        ? null
        : `Ninguno de los productos enviados pertenece a la factura [${refOrigen}]. Verifique los IDs de producto.`,
    );
  }
  const dom = await uno(
    s,
    `SELECT EXISTS (SELECT 1 FROM llx_facturedet fd JOIN llx_pos_tipo_domicilio ptd ON ptd.fk_product = fd.fk_product AND ptd.active = 1
                     WHERE fd.fk_facture = ?) AS si`,
    [id],
  );
  if (Number(dom?.si) === 1) {
    await s.ejecutar('UPDATE llx_domicilios SET estado = 3 WHERE fk_facture = ? AND estado = 0', [
      idOrigen,
    ]);
  }
}
