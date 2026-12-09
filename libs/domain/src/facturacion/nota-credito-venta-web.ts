import type { SesionLegado } from '@erp/database';
import { marcarStockTienda } from '@erp/domain/tienda-en-linea';
import { calcularTotalesLinea } from '@erp/dolibarr';
import { Decimal } from '@erp/shared';
import { generarAsientosContables } from './venta-pos-asientos.js';
import { DEC, dec, ent, txt, uno } from './venta-pos-json-dian.js';
import { recalcularTotales } from './venta-pos-nota-credito.js';
import { configNumeracion, tomarConsecutivo } from './venta-pos-numeracion.js';
import { candadoPagos, crearFacturaHeader } from './venta-pos-pasos.js';

/**
 * Nota crédito de venta hecha desde la ficha de la factura (custom/integros/facture/card.php:
 * «Crear nota crédito» con las líneas de la factura y su validación, confirm_valid).
 *
 * En integros la nota se crea en borrador con las líneas copiadas, se ajustan las cantidades y se
 * valida aparte. Aquí se hace en un paso, con las cantidades elegidas, dentro de una transacción:
 * cabecera con los datos de la factura, líneas (negadas; con la cantidad completa copian los
 * totales de la factura y con una parcial se recalculan con calcul_price_total y el descuento de
 * la línea), devolución a la bodega (INTEGROS_STOCK_DECREASE_ON_INVOICE), totales con los impuestos
 * especiales, consecutivo de la resolución de notas crédito de la factura, validación, asiento
 * credit_note_customer y el cruce contra la factura (Flujo B de confirm_valid).
 *
 * Corrige integros:
 *  - No deja devolver más de lo facturado por producto (integros aceptaba cualquier cantidad).
 *  - El consecutivo se toma con el candado del contador (el de integros podía repetirse).
 *  - Montos con decimal exacto (integros sumaba en float).
 */

export interface LineaNotaWeb {
  /** rowid de la línea de la factura (llx_facturedet). */
  idLinea: number;
  /** Cantidad a devolver (decimal en texto, > 0). */
  cantidad: string;
}

export interface EntradaNotaWeb {
  idFactura: number;
  lineas: LineaNotaWeb[];
  /** Bodega a la que vuelve la mercancía (0: sin movimiento de inventario). */
  bodega: number;
  motivo: string;
  usuario: number;
}

export interface NotaWebCreada {
  idNota: number;
  ref: string;
  total: string;
  /** Asiento: 1 registrado, 2 quedó sin contabilizar (motivo en mensajeAsiento). */
  estadoAsiento: number;
  mensajeAsiento: string | null;
  tipoFac: string;
  /** Cómo quedó frente a la factura. */
  cruce: 'cruzada' | 'saldo_a_favor' | 'reembolso_pendiente';
}

/** Error de negocio: la nota no se crea (409 en el controlador). */
export class RechazoNotaWeb extends Error {}

const D = (v: unknown): Decimal => (v instanceof Decimal ? v : Decimal.desdeValorPhp(v ?? '0'));
const negar = (v: unknown) => Decimal.CERO.restar(D(v).absoluto()).toString();

/** Línea de la factura con lo ya devuelto por producto en notas validadas. */
export interface LineaFacturaNota {
  id: number;
  idProducto: number | null;
  tipoProducto: number;
  ref: string | null;
  etiqueta: string | null;
  descripcion: string | null;
  cantidad: string;
  subprecio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  /** Ya devuelta (por producto o, en líneas libres, por descripción). */
  devuelta: string;
  /** Con lote o serie: integros pide las series al validar; aquí no se puede devolver. */
  conLote: boolean;
}

/** Lo que queda devolviéndose por producto (o por descripción en líneas libres). */
export async function lineasParaNota(
  s: SesionLegado,
  idFactura: number,
): Promise<LineaFacturaNota[]> {
  const filas = await s.filas(
    `SELECT fd.rowid, fd.fk_product, fd.product_type, p.ref, fd.label, fd.description,
            CAST(fd.qty AS ${DEC}) AS qty, CAST(fd.subprice AS ${DEC}) AS sub,
            CAST(IFNULL(fd.remise_percent, 0) AS ${DEC}) AS remise, CAST(fd.tva_tx AS ${DEC}) AS tva,
            CAST(fd.total_ht AS ${DEC}) AS ht, CAST(fd.total_tva AS ${DEC}) AS tva_t,
            CAST(fd.total_ttc AS ${DEC}) AS ttc, IFNULL(p.tobatch, 0) AS lote,
            CAST(IFNULL((SELECT SUM(nd.qty) FROM llx_facture n JOIN llx_facturedet nd ON nd.fk_facture = n.rowid
                          WHERE n.fk_facture_source = fd.fk_facture AND n.type = 2 AND n.fk_statut > 0
                            AND (nd.fk_product = fd.fk_product
                                 OR (fd.fk_product IS NULL AND nd.fk_product IS NULL
                                     AND IFNULL(nd.description, '') = IFNULL(fd.description, '')))), 0) AS ${DEC}) AS ya
       FROM llx_facturedet fd LEFT JOIN llx_product p ON p.rowid = fd.fk_product
      WHERE fd.fk_facture = ? ORDER BY fd.rang, fd.rowid`,
    [idFactura],
  );
  return filas.map((f) => ({
    id: ent(f.rowid) ?? 0,
    idProducto: ent(f.fk_product),
    tipoProducto: ent(f.product_type) ?? 0,
    ref: txt(f.ref),
    etiqueta: txt(f.label),
    descripcion: txt(f.description),
    cantidad: D(f.qty).toString(),
    subprecio: D(f.sub).toString(),
    descuento: D(f.remise).toString(),
    iva: D(f.tva).toString(),
    totalSinIva: D(f.ht).toString(),
    totalIva: D(f.tva_t).toString(),
    totalConIva: D(f.ttc).toString(),
    devuelta: D(f.ya).toString(),
    conLote: (ent(f.lote) ?? 0) > 0,
  }));
}

/** Totales de la línea de la nota (negativos) para la cantidad pedida. */
export function totalesLineaNota(
  l: Pick<
    LineaFacturaNota,
    'cantidad' | 'subprecio' | 'descuento' | 'iva' | 'totalSinIva' | 'totalIva' | 'totalConIva'
  >,
  cantidad: string,
): { ht: string; tva: string; ttc: string; proporcion: Decimal } {
  const q = D(l.cantidad);
  const c = D(cantidad);
  // Cantidad completa: la nota anula la línea tal como quedó en la factura (confirm_canceled).
  if (c.toString() === q.toString()) {
    return {
      ht: negar(l.totalSinIva),
      tva: negar(l.totalIva),
      ttc: negar(D(l.totalSinIva).sumar(D(l.totalIva))),
      proporcion: Decimal.desdeTexto('1'),
    };
  }
  // Parcial: updateline de Dolibarr (calcul_price_total con el descuento de la línea).
  const t = calcularTotalesLinea({
    cantidad: c,
    precio: D(l.subprecio).absoluto(),
    descuento: D(l.descuento),
    iva: D(l.iva),
    base: 'HT',
  });
  return {
    ht: negar(t.totalSinIva),
    tva: negar(t.totalIva),
    ttc: negar(t.totalConIva),
    proporcion: q.mayorQue(Decimal.CERO) ? c.dividir(q) : Decimal.desdeTexto('1'),
  };
}

/**
 * Crea y valida la nota. Corre en la sesión `s` (abre y confirma su transacción). El JSON de la
 * DIAN lo arma quien llama, después del commit (nada externo dentro de la transacción).
 */
export async function crearNotaCreditoWeb(
  s: SesionLegado,
  e: EntradaNotaWeb,
): Promise<NotaWebCreada> {
  const rechazar = (m: string): never => {
    throw new RechazoNotaWeb(m);
  };
  const candados = new Set<string>();
  await s.iniciar();
  try {
    // ── Factura origen, bloqueada mientras se crea la nota ─────────────────
    const o = await uno(
      s,
      `SELECT f.rowid, f.ref, f.type, f.fk_statut, f.paye, f.fk_soc, f.pos_source, f.fk_mode_reglement,
              f.fk_cond_reglement, f.fk_account, f.fk_projet, f.multicurrency_code,
              CAST(f.total_ttc AS ${DEC}) AS ttc,
              CAST(IFNULL(fe.retefuente, 0) AS ${DEC}) AS rtf, CAST(IFNULL(fe.reteiva, 0) AS ${DEC}) AS rti,
              CAST(IFNULL(fe.reteica, 0) AS ${DEC}) AS rtc, CAST(IFNULL(fe.tipo_fac, '3') AS CHAR(10)) AS tipo_fac
         FROM llx_facture f LEFT JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
        WHERE f.rowid = ? FOR UPDATE`,
      [e.idFactura],
    );
    if (!o) return rechazar('La factura no existe.');
    if (ent(o.type) !== 0) rechazar('Solo se hacen notas crédito de facturas estándar.');
    const estado = ent(o.fk_statut) ?? 0;
    if (estado !== 1 && estado !== 2) {
      rechazar('La factura debe estar validada o pagada para hacerle una nota crédito.');
    }
    if (!esCero(o.rtf) || !esCero(o.rti) || !esCero(o.rtc)) {
      // integros recalcula las retenciones de la nota (calcularRetencionesFactura); en ventas no
      // está portado: se hace en integros.
      rechazar('La factura tiene retenciones: haga la nota crédito en integros.');
    }
    const tipoFac = txt(o.tipo_fac) ?? '3';
    const refOrigen = txt(o.ref) ?? '';

    // ── Líneas pedidas ──────────────────────────────────────────────────────
    if (e.lineas.length === 0) rechazar('Elija al menos una línea para la nota crédito.');
    const disponibles = await lineasParaNota(s, e.idFactura);
    const porId = new Map(disponibles.map((l) => [l.id, l]));
    const pedidoPorProducto = new Map<string, Decimal>();
    const elegidas: Array<{ l: LineaFacturaNota; cantidad: string }> = [];
    for (const p of e.lineas) {
      const l = porId.get(p.idLinea);
      if (!l) return rechazar(`La línea ${p.idLinea} no es de la factura.`);
      const c = D(p.cantidad);
      if (!c.mayorQue(Decimal.CERO)) continue;
      if (l.conLote) {
        rechazar(
          `${l.ref ?? l.etiqueta ?? 'El producto'} maneja lote o serie: haga la nota crédito en integros.`,
        );
      }
      const clave = l.idProducto !== null ? `p${l.idProducto}` : `d${l.descripcion ?? ''}`;
      const acumulado = (pedidoPorProducto.get(clave) ?? Decimal.CERO).sumar(c);
      pedidoPorProducto.set(clave, acumulado);
      const facturado = disponibles
        .filter(
          (x) => (x.idProducto !== null ? `p${x.idProducto}` : `d${x.descripcion ?? ''}`) === clave,
        )
        .reduce((s2, x) => s2.sumar(D(x.cantidad)), Decimal.CERO);
      const restante = facturado.restar(D(l.devuelta));
      if (acumulado.mayorQue(restante)) {
        rechazar(
          `${l.ref ?? l.etiqueta ?? 'La línea'}: se facturaron ${facturado.toString()} y quedan ${restante.toString()} por devolver.`,
        );
      }
      elegidas.push({ l, cantidad: c.toString() });
    }
    if (elegidas.length === 0) rechazar('Elija al menos una cantidad mayor que cero.');

    // ── Cabecera (los datos y campos de la factura, como integros) ─────────
    const [idNota, , st, msg] = await crearFacturaHeader(s, {
      ref: null,
      socid: o.fk_soc,
      posSource: o.pos_source,
      modeReglement: o.fk_mode_reglement,
      condReglement: o.fk_cond_reglement,
      notePrivate: e.motivo,
      employeeId: e.usuario,
      fkStatut: 0,
      paye: 0,
      type: 2,
      notePublic: '',
      fecha: null,
    });
    if (st !== 1 || idNota === null) return rechazar(msg);
    const id = idNota;
    await s.ejecutar(
      'UPDATE llx_facture SET fk_facture_source = ?, fk_account = ?, fk_projet = ? WHERE rowid = ?',
      [e.idFactura, o.fk_account, o.fk_projet, id],
    );
    await s.ejecutar(
      `INSERT INTO llx_facture_extrafields (fk_object, ciiu_aplicado, fk_reteica_ciudad, orden_compra, tipo_fac,
         tipo_periodo, fk_centro_costos, fk_almacen_venta, contacto, nota_facturacion, fk_apertura)
       SELECT ?, ciiu_aplicado, fk_reteica_ciudad, orden_compra, IFNULL(tipo_fac, '3'), tipo_periodo,
              fk_centro_costos, fk_almacen_venta, contacto, nota_facturacion, fk_apertura
         FROM llx_facture_extrafields WHERE fk_object = ?`,
      [id, e.idFactura],
    );
    const hay = await uno(
      s,
      'SELECT COUNT(*) AS n FROM llx_facture_extrafields WHERE fk_object = ?',
      [id],
    );
    if (Number(hay?.n) === 0) {
      await s.ejecutar('INSERT INTO llx_facture_extrafields (fk_object, tipo_fac) VALUES (?, ?)', [
        id,
        tipoFac,
      ]);
    }

    // ── Líneas de la nota ───────────────────────────────────────────────────
    const conStock =
      e.bodega > 0 &&
      txt(
        (
          await uno(
            s,
            "SELECT value AS v FROM llx_const WHERE name = 'INTEGROS_STOCK_DECREASE_ON_INVOICE' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1",
          )
        )?.v,
      ) === '1';
    let rang = 0;
    for (const { l, cantidad } of elegidas) {
      rang++;
      const t = totalesLineaNota(l, cantidad);
      const orig = await uno(
        s,
        `SELECT fd.*, CAST(IFNULL(fee.ibua, 0) AS ${DEC}) AS x_ibua, CAST(IFNULL(fee.icl, 0) AS ${DEC}) AS x_icl,
                CAST(IFNULL(fee.adv, 0) AS ${DEC}) AS x_adv, CAST(IFNULL(fee.icui, 0) AS ${DEC}) AS x_icui,
                CAST(IFNULL(fee.impuesto_consumo, 0) AS ${DEC}) AS x_ic,
                CAST(IFNULL(fee.otros_impuestos, 0) AS ${DEC}) AS x_otros, fee.fk_plantilla_contable AS x_plantilla
           FROM llx_facturedet fd LEFT JOIN llx_facturedet_extrafields fee ON fee.fk_object = fd.rowid
          WHERE fd.rowid = ?`,
        [l.id],
      );
      const sub = negar(l.subprecio);
      const ins = await s.ejecutar(
        `INSERT INTO llx_facturedet (fk_facture, fk_product, label, description, qty, tva_tx, vat_src_code,
           localtax1_tx, localtax1_type, localtax2_tx, localtax2_type, remise_percent, subprice, price,
           total_ht, total_tva, total_localtax1, total_localtax2, total_ttc, product_type, date_start, date_end,
           info_bits, buy_price_ht, fk_product_fournisseur_price, fk_code_ventilation, special_code, rang,
           fk_unit, multicurrency_subprice, multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
         VALUES (?, ?, ?, ?, ${dec}, ?, ?, ?, ?, ?, ?, ?, ${dec}, ${dec}, ${dec}, ${dec}, 0, 0, ${dec}, ?, ?, ?, ?, ?, ?, 0, ?, ?,
                 ?, ${dec}, ${dec}, ${dec}, ${dec})`,
        [
          id,
          orig?.fk_product ?? null,
          orig?.label ?? null,
          orig?.description ?? null,
          cantidad,
          orig?.tva_tx ?? 0,
          orig?.vat_src_code ?? '',
          orig?.localtax1_tx ?? 0,
          orig?.localtax1_type ?? '0',
          orig?.localtax2_tx ?? 0,
          orig?.localtax2_type ?? '0',
          orig?.remise_percent ?? 0,
          sub,
          sub,
          t.ht,
          t.tva,
          t.ttc,
          orig?.product_type ?? 0,
          orig?.date_start ?? null,
          orig?.date_end ?? null,
          orig?.info_bits ?? 0,
          orig?.buy_price_ht ?? 0,
          orig?.fk_product_fournisseur_price ?? null,
          orig?.special_code ?? 0,
          rang,
          orig?.fk_unit ?? null,
          sub,
          t.ht,
          t.tva,
          t.ttc,
        ],
      );
      // Impuestos especiales de la línea, negados y en proporción a lo devuelto.
      const extras = ['x_ibua', 'x_icl', 'x_adv', 'x_icui', 'x_ic', 'x_otros'].map((k) =>
        Decimal.CERO.restar(
          D(orig?.[k]).absoluto().multiplicar(t.proporcion).redondear(2),
        ).toString(),
      );
      if (extras.some((x) => x !== '0') || orig?.x_plantilla) {
        await s.ejecutar(
          `INSERT INTO llx_facturedet_extrafields (fk_object, ibua, icl, adv, icui, impuesto_consumo, otros_impuestos,
             fk_plantilla_contable)
           VALUES (?, ${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ${dec}, ?)`,
          [ins.insertId, ...extras, orig?.x_plantilla ?? null],
        );
        // personalized_update_price: el total con IVA de la línea incluye sus impuestos especiales.
        const suma = extras.reduce((a, x) => a.sumar(D(x)), Decimal.CERO).toString();
        await s.ejecutar(
          `UPDATE llx_facturedet SET total_ttc = total_ttc + ${dec}, multicurrency_total_ttc = multicurrency_total_ttc + ${dec}
            WHERE rowid = ?`,
          [suma, suma, ins.insertId],
        );
      }
      // Devolución a la bodega (Facture::validate con la nota crédito: entra la mercancía).
      if (conStock && (ent(orig?.product_type) ?? 0) === 0 && (ent(orig?.fk_product) ?? 0) > 0) {
        await devolverStock(s, {
          producto: ent(orig?.fk_product) ?? 0,
          bodega: e.bodega,
          cantidad,
          precio: D(l.subprecio).absoluto().toString(),
          usuario: e.usuario,
          idNota: id,
          refNota: null,
        });
      }
    }

    // ── Totales (con los impuestos especiales de la cabecera) ──────────────
    await recalcularTotales(s, id);

    // ── Consecutivo de la resolución de notas crédito de la factura ───────
    const ref = await numerar(s, id, tipoFac, refOrigen, rechazar);
    await s.ejecutar(
      'UPDATE llx_facture SET ref = ?, fk_statut = 1, fk_user_valid = ?, date_valid = DATE(NOW()) WHERE rowid = ?',
      [ref, e.usuario, id],
    );
    await s.ejecutar(
      "UPDATE llx_stock_mouvement SET label = CONCAT('Nota crédito ', ?) WHERE fk_origin = ? AND origintype = 'facture'",
      [ref, id],
    );

    // ── Asiento (un error no frena la validación: queda en error_contable) ─
    const contabilizar =
      tipoFac === '1' ||
      tipoFac === '2' ||
      txt(
        (
          await uno(
            s,
            "SELECT value AS v FROM llx_const WHERE name = 'CONTABILIZAR_FACTURAS_BORRADOR' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1",
          )
        )?.v,
      ) === '1';
    let estadoAsiento = 1;
    let mensajeAsiento: string | null = null;
    if (contabilizar) {
      const [stA, msgA] = await generarAsientosContables(
        s,
        id,
        e.motivo || 'Nota crédito',
        e.usuario,
        1,
      );
      estadoAsiento = stA ?? 2;
      mensajeAsiento = estadoAsiento === 1 ? null : msgA;
    }

    // ── Cruce con la factura (Flujo B) ──────────────────────────────────────
    const total = D(
      (await uno(s, `SELECT CAST(total_ttc AS ${DEC}) AS t FROM llx_facture WHERE rowid = ?`, [id]))
        ?.t,
    )
      .absoluto()
      .redondear(2);
    const pend = await pendienteFactura(s, e.idFactura);
    let cruce: NotaWebCreada['cruce'] = 'saldo_a_favor';
    if (pend.mayorQue(Decimal.CERO) && pend.toString() === total.toString()) {
      await cruzarNotaConFactura(s, {
        idFactura: e.idFactura,
        idNota: id,
        refFactura: refOrigen,
        refNota: ref,
        monto: total.toString(),
        usuario: e.usuario,
        candados,
      });
      cruce = 'cruzada';
    } else if (!pend.mayorQue(Decimal.CERO) && total.mayorQue(Decimal.CERO)) {
      // integros reembolsa con dinero real si los pagos entraron por una sola cuenta; aquí queda
      // para reembolsar desde la nota (como integros cuando no puede decidir la cuenta).
      cruce = 'reembolso_pendiente';
    }
    await s.confirmar();
    for (const c of candados) await s.soltar(c);
    return {
      idNota: id,
      ref,
      total: Decimal.CERO.restar(total).toString(),
      estadoAsiento,
      mensajeAsiento,
      tipoFac,
      cruce,
    };
  } catch (error) {
    await s.deshacer();
    for (const c of candados) await s.soltar(c);
    throw error;
  }
}

const esCero = (v: unknown) => !D(v).absoluto().mayorQue(Decimal.CERO);

/** Total de la factura menos pagos, notas usadas y anticipos (getSommePaiement + créditos). */
export async function pendienteFactura(s: SesionLegado, idFactura: number): Promise<Decimal> {
  const f = await uno(
    s,
    `SELECT CAST(f.total_ttc AS ${DEC}) AS ttc,
            CAST(IFNULL((SELECT SUM(pf.amount) FROM llx_paiement_facture pf WHERE pf.fk_facture = f.rowid), 0) AS ${DEC}) AS pagado,
            CAST(IFNULL((SELECT SUM(re.amount_ttc) FROM llx_societe_remise_except re WHERE re.fk_facture = f.rowid), 0) AS ${DEC}) AS creditos
       FROM llx_facture f WHERE f.rowid = ?`,
    [idFactura],
  );
  return D(f?.ttc).restar(D(f?.pagado)).restar(D(f?.creditos)).redondear(2);
}

/** Entrada de stock de la línea devuelta (MouvementStock::reception de la nota crédito). */
async function devolverStock(
  s: SesionLegado,
  m: {
    producto: number;
    bodega: number;
    cantidad: string;
    precio: string;
    usuario: number;
    idNota: number;
    refNota: string | null;
  },
): Promise<void> {
  const ex = await uno(
    s,
    'SELECT rowid FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = ? FOR UPDATE',
    [m.producto, m.bodega],
  );
  if (ex) {
    await s.ejecutar(`UPDATE llx_product_stock SET reel = reel + ${dec} WHERE rowid = ?`, [
      m.cantidad,
      ex.rowid,
    ]);
  } else {
    await s.ejecutar(
      `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel) VALUES (?, ?, ${dec})`,
      [m.producto, m.bodega, m.cantidad],
    );
  }
  await s.ejecutar(
    `INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, price, label,
       fk_user_author, fk_origin, origintype)
     VALUES (NOW(), ?, ?, ${dec}, 0, ${dec}, ?, ?, ?, 'facture')`,
    [
      m.producto,
      m.bodega,
      m.cantidad,
      m.precio,
      `Nota crédito ${m.refNota ?? ''}`.trim(),
      m.usuario,
      m.idNota,
    ],
  );
  await s.ejecutar(
    `UPDATE llx_product SET stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = ?)
      WHERE rowid = ?`,
    [m.producto, m.producto],
  ); // La devolución queda pendiente para la tienda en línea (trigger STOCK_MOVEMENT).
  await marcarStockTienda(s, 'llx_', [m.producto]);
}

/**
 * Resolución de notas crédito de la factura (la del prefijo de su ref; si no, la por defecto) y
 * consecutivo con el contador por prefijo (como la nota crédito del POS, H1).
 */
async function numerar(
  s: SesionLegado,
  id: number,
  tipoFac: string,
  refOrigen: string,
  rechazar: (m: string) => never,
): Promise<string> {
  let tipoNumeracion = Number(tipoFac) || 3;
  const valor = async (sql: string, p: unknown[]) => (await uno(s, sql, p))?.v;
  let resolucionId: number | null = null;
  if (tipoNumeracion === 1) {
    const resOrigen =
      (await valor(
        "SELECT resolucion AS v FROM llx_facturacione_config_invoice WHERE estado = 1 AND tipo_factura = 2 AND ? LIKE CONCAT(prefijo, '%') ORDER BY CHAR_LENGTH(prefijo) DESC LIMIT 1",
        [refOrigen],
      )) ??
      (await valor(
        'SELECT resolucion AS v FROM llx_facturacione_config_invoice WHERE estado = 1 AND tipo_factura = 2 AND resolucion = 0 LIMIT 1',
        [],
      ));
    if (resOrigen !== undefined && resOrigen !== null) {
      resolucionId =
        ent(
          await valor(
            'SELECT rowid AS v FROM llx_facturacione_config_creditnote WHERE estado = 1 AND resolucion = ? LIMIT 1',
            [resOrigen],
          ),
        ) ??
        ent(
          await valor(
            'SELECT rowid AS v FROM llx_facturacione_config_creditnote WHERE estado = 1 AND tipo_factura = 2 AND resolucion = 0 LIMIT 1',
            [],
          ),
        );
      if (resolucionId === null) {
        resolucionId = ent(
          await valor(
            'SELECT rowid AS v FROM llx_facturacione_config_creditnote_pos WHERE estado = 1 AND resolucion = 0 LIMIT 1',
            [],
          ),
        );
        if (resolucionId !== null) tipoNumeracion = 2;
        else {
          rechazar(
            `No hay una resolución de nota crédito electrónica activa para la resolución ${txt(resOrigen) ?? ''} de la factura.`,
          );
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
    const resOrigen = await valor(
      `SELECT resolucion AS v FROM ${tablaInv} WHERE estado = 1 AND tipo_factura = 2 AND ? LIKE CONCAT(prefijo, '%') ORDER BY CHAR_LENGTH(prefijo) DESC LIMIT 1`,
      [refOrigen],
    );
    if (resOrigen !== undefined && resOrigen !== null) {
      resolucionId = ent(
        await valor(
          `SELECT rowid AS v FROM ${tablaNc} WHERE estado = 1 AND resolucion = ? LIMIT 1`,
          [resOrigen],
        ),
      );
      if (resolucionId === null) {
        rechazar(
          `No hay una resolución de nota crédito (${pos ? 'POS' : 'borrador'}) activa para la resolución ${txt(resOrigen) ?? ''} de la factura.`,
        );
      }
    }
  }
  const cfg = await configNumeracion(s, tipoNumeracion, 2, resolucionId);
  if (!cfg.ok) rechazar(cfg.mensaje ?? 'No hay numeración de notas crédito configurada.');
  const n = await tomarConsecutivo(s, cfg.cfg, id);
  if (!n.ok) rechazar(n.mensaje ?? 'No se pudo tomar el consecutivo de la nota crédito.');
  return (n as { ok: true; ref: string }).ref;
}

/**
 * cruzarNotaCreditoConFacturaDirecto (contabilidad_pagos.services.php, diferenciador 0): dos pagos
 * sin banco, uno que descarga la nota (−monto) y otro que aplica el monto a la factura, con su
 * vínculo en integros_paiement_rel. Paiement::create con closepaidinvoices deja pagadas las dos
 * cuando su saldo llega a cero (setPaid).
 */
async function cruzarNotaConFactura(
  s: SesionLegado,
  c: {
    idFactura: number;
    idNota: number;
    refFactura: string;
    refNota: string;
    monto: string;
    usuario: number;
    candados: Set<string>;
  },
): Promise<void> {
  const modo =
    ent(
      (
        await uno(
          s,
          "SELECT value AS v FROM llx_const WHERE name = 'PREDEFINED_PAYMENT_MODE' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1",
        )
      )?.v,
    ) ?? 0;
  const negativo = Decimal.CERO.restar(D(c.monto)).toString();
  const pagos: Array<{
    factura: number;
    tipo: string;
    monto: string;
    naturaleza: string;
    cruzado: number;
    tipoCruzado: string;
    num: string;
  }> = [
    {
      factura: c.idNota,
      tipo: 'credit_note_customer',
      monto: negativo,
      naturaleza: 'nc_descarga',
      cruzado: c.idFactura,
      tipoCruzado: 'customer_invoice',
      num: c.refFactura,
    },
    {
      factura: c.idFactura,
      tipo: 'customer_invoice',
      monto: c.monto,
      naturaleza: 'nc_aplicada',
      cruzado: c.idNota,
      tipoCruzado: 'credit_note_customer',
      num: c.refNota,
    },
  ];
  for (const p of pagos) {
    const ahora = await uno(s, "SELECT NOW() AS n, DATE_FORMAT(NOW(), '%y%m') AS aamm");
    const aamm = txt(ahora?.aamm) ?? '';
    const candado = candadoPagos(`PAY${aamm}-`);
    if (!c.candados.has(candado)) {
      await s.bloquear(candado, 15);
      c.candados.add(candado);
    }
    const m = await uno(
      s,
      "SELECT MAX(CAST(SUBSTRING(ref FROM 9) AS SIGNED)) AS m FROM llx_paiement WHERE ref LIKE 'PAY____-%' AND entity = 1",
    );
    const sig = (ent(m?.m) ?? 0) + 1;
    const ref = `PAY${aamm}-${sig >= 10000 ? String(sig) : String(sig).padStart(4, '0')}`;
    const ins = await s.ejecutar(
      `INSERT INTO llx_paiement (ref, ref_ext, entity, datec, datep, amount, multicurrency_amount, fk_paiement,
         num_paiement, note, fk_bank, fk_user_creat, statut, fk_export_compta, pos_change)
       VALUES (?, '', 1, NOW(), NOW(), ${dec}, ${dec}, ?, ?, ?, 0, ?, 0, 0, 0)`,
      [ref, p.monto, p.monto, modo, p.num, `CRUCE-${p.num}`, c.usuario],
    );
    await s.ejecutar(
      `INSERT INTO llx_paiement_facture (fk_paiement, fk_facture, amount, multicurrency_code, multicurrency_tx,
         multicurrency_amount)
       SELECT ?, ?, ${dec}, multicurrency_code, IFNULL(multicurrency_tx, 1), ${dec} FROM llx_facture WHERE rowid = ?`,
      [ins.insertId, p.factura, p.monto, p.monto, p.factura],
    );
    await s.ejecutar(
      `INSERT INTO llx_integros_paiement_rel (fk_documento, tipo_documento, fk_paiement, tipo_paiement, fk_factura,
         tipo_factura, monto, naturaleza, fk_documento_cruzado, tipo_documento_cruzado, fk_user_creation, date_creation)
       VALUES (0, 0, ?, 'customer', ?, ?, ${dec}, ?, ?, ?, ?, NOW())`,
      [ins.insertId, p.factura, p.tipo, p.monto, p.naturaleza, p.cruzado, p.tipoCruzado, c.usuario],
    );
    // closepaidinvoices: con el saldo en cero, setPaid.
    const pend = await pendienteFactura(s, p.factura);
    if (!pend.absoluto().mayorQue(Decimal.CERO)) {
      await s.ejecutar(
        `UPDATE llx_facture SET paye = 1, fk_statut = 2, close_code = NULL, close_note = NULL, date_closing = NOW(),
                fk_user_closing = ? WHERE rowid = ?`,
        [c.usuario, p.factura],
      );
    }
  }
}
