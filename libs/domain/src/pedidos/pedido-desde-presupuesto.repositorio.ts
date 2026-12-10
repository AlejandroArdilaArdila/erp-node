import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type DefinicionExtra, type FilaExtra, opcionesSelectExtra } from '@erp/dolibarr';
import { type SQL, sql } from 'drizzle-orm';
import type { DatosFotoPedido } from './pedido-auditoria.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const positivo = (v: number | null | undefined) => (v && v > 0 ? v : null);
const FECHA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d')`);
const FECHA_HORA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`);

/** integrosVentasTabsNombreVinculo: tabla y nombre del documento del otro lado del vínculo. */
const NOMBRE_VINCULO: Record<string, [string, string]> = {
  commande: ['commande', 'Pedido'],
  propal: ['propal', 'Cotización'],
  facture: ['facture', 'Factura'],
  shipping: ['expedition', 'Despacho'],
  remision: ['integros_remision', 'Remisión'],
  order_supplier: ['commande_fournisseur', 'Orden de compra'],
  invoice_supplier: ['facture_fourn', 'Factura de proveedor'],
  supplier_proposal: ['supplier_proposal', 'Cotización de proveedor'],
  fichinter: ['fichinter', 'Intervención'],
  contrat: ['contrat', 'Contrato'],
  reception: ['reception', 'Recepción'],
};

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function insertar(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { insertId: number }).insertId;
}

/** Cabecera del pedido nuevo (Commande::create con los datos de createFromProposal). */
export interface CabeceraPedidoNuevo {
  entidad: number;
  idTercero: number;
  idUsuario: number;
  ahora: string;
  idProyecto: number | null;
  refCliente: string | null;
  notaPrivada: string | null;
  notaPublica: string | null;
  condicionPago: number | null;
  anticipo: string | null;
  modoPago: number | null;
  cuenta: number | null;
  disponibilidad: number | null;
  origen: number | null;
  entrega: string | null;
  direccionEntrega: number | null;
  metodoEnvio: number | null;
  almacen: number | null;
  incoterms: number;
  lugarIncoterms: string | null;
  moneda: string;
  /** Fecha del pedido (AAAA-MM-DD); sin ella, la de hoy (createFromProposal). */
  fecha?: string;
  /** Modelo de documento (la ficha manda COMMANDE_ADDON_PDF); sin él, vacío. */
  modeloPdf?: string;
}

/** Línea del pedido nuevo (OrderLine::insert), con los totales ya calculados. */
export interface LineaPedidoNuevo {
  idProducto: number | null;
  etiqueta: string | null;
  descripcion: string;
  codigoIva: string;
  iva: string;
  localtax1: string;
  localtax2: string;
  cantidad: string;
  descuento: string;
  idDescuentoCliente: number | null;
  precio: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  tipo: number;
  inicio: string | null;
  fin: string | null;
  infoBits: number;
  precioCompra: string;
  idPrecioProveedor: number | null;
  codigoEspecial: number;
  rang: number;
  unidad: number | null;
}

/**
 * Pedido de venta creado desde un presupuesto firmado (Commande::createFromProposal de
 * Dolibarr 24): cabecera, líneas, totales, ref provisional, vínculo, campos adicionales, la foto
 * de auditoría y su evento. Todo dentro de la transacción de quien llama.
 */
@Injectable()
export class PedidoDesdePresupuestoRepositorio {
  /** Pedido ya creado desde el presupuesto (el trigger de integros no crea otro). */
  async pedidoDelPresupuesto(tx: LegacyTx, idPresupuesto: number): Promise<number | null> {
    const [f] = await filas(
      tx,
      sql`SELECT fk_target FROM ${t('element_element')}
          WHERE fk_source = ${idPresupuesto} AND sourcetype = 'propal' AND targettype = 'commande'
          ORDER BY rowid LIMIT 1`,
    );
    return f ? n(f.fk_target) : null;
  }

  async crearCabecera(tx: LegacyTx, c: CabeceraPedidoNuevo): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('commande')} (ref, fk_soc, date_creation, fk_user_author, fk_projet,
            date_commande, source, note_private, note_public, ref_ext, ref_client, model_pdf,
            fk_cond_reglement, deposit_percent, fk_mode_reglement, fk_account, fk_availability,
            fk_input_reason, date_livraison, fk_delivery_address, fk_shipping_method, fk_warehouse,
            fk_incoterms, location_incoterms, entity, module_source, pos_source, fk_multicurrency,
            multicurrency_code, multicurrency_tx, import_key)
          VALUES ('(PROV)', ${c.idTercero}, ${c.ahora}, ${c.idUsuario}, ${positivo(c.idProyecto)},
            ${c.fecha ?? c.ahora.slice(0, 10)}, 0, ${c.notaPrivada ?? ''}, ${c.notaPublica ?? ''}, NULL, ${c.refCliente}, ${c.modeloPdf ?? ''},
            ${positivo(c.condicionPago)}, ${c.anticipo && Number(c.anticipo) !== 0 ? c.anticipo : null},
            ${positivo(c.modoPago)}, ${positivo(c.cuenta)}, ${positivo(c.disponibilidad)},
            ${positivo(c.origen)}, ${c.entrega}, ${positivo(c.direccionEntrega)},
            ${positivo(c.metodoEnvio)}, ${positivo(c.almacen)}, ${c.incoterms},
            ${c.lugarIncoterms ?? ''}, ${c.entidad}, NULL, NULL, 0, ${c.moneda}, 1, '')`,
    );
  }

  async crearLinea(tx: LegacyTx, idPedido: number, l: LineaPedidoNuevo, moneda: string) {
    await tx.execute(
      sql`INSERT INTO ${t('commandedet')} (fk_commande, fk_parent_line, label, description,
            vat_src_code, tva_tx, localtax1_tx, localtax2_tx, localtax1_type, localtax2_type, qty,
            fk_product, product_type, remise_percent, subprice, fk_remise_except, special_code,
            rang, fk_product_fournisseur_price, buy_price_ht, info_bits, total_ht, total_tva,
            total_localtax1, total_localtax2, total_ttc, date_start, date_end, fk_unit, ref_ext,
            fk_multicurrency, multicurrency_code, multicurrency_subprice, multicurrency_total_ht,
            multicurrency_total_tva, multicurrency_total_ttc)
          VALUES (${idPedido}, NULL, ${l.etiqueta || null}, ${l.descripcion}, ${l.codigoIva}, ${l.iva},
            ${l.localtax1}, ${l.localtax2}, '0', '0', ${l.cantidad}, ${positivo(l.idProducto)}, ${l.tipo},
            ${l.descuento}, ${l.precio}, ${positivo(l.idDescuentoCliente)}, ${l.codigoEspecial},
            ${l.rang}, ${positivo(l.idPrecioProveedor)}, ${l.precioCompra}, ${l.infoBits},
            ${l.totalSinIva}, ${l.totalIva}, 0, 0, ${l.totalConIva}, ${l.inicio}, ${l.fin},
            ${positivo(l.unidad)}, '', NULL, ${moneda}, ${l.precio}, ${l.totalSinIva}, ${l.totalIva},
            ${l.totalConIva})`,
    );
  }

  /** update_price(1) del pedido (sin las líneas opción) y la ref provisional (PROV<id>). */
  async cerrarCabecera(tx: LegacyTx, id: number, idUsuario: number): Promise<string> {
    const ref = `(PROV${id})`;
    await tx.execute(
      sql`UPDATE ${t('commande')} c
          JOIN (SELECT COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_tva), 0) AS tva,
                       COALESCE(SUM(total_ttc), 0) AS ttc
                FROM ${t('commandedet')} WHERE fk_commande = ${id} AND special_code <> 3) s
          SET c.total_ht = s.ht, c.total_tva = s.tva, c.total_ttc = s.ttc, c.localtax1 = 0,
              c.localtax2 = 0, c.multicurrency_total_ht = s.ht, c.multicurrency_total_tva = s.tva,
              c.multicurrency_total_ttc = s.ttc, c.fk_user_modif = ${idUsuario}, c.ref = ${ref}
          WHERE c.rowid = ${id}`,
    );
    return ref;
  }

  async vincular(tx: LegacyTx, idPresupuesto: number, idPedido: number): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('element_element')} (fk_source, sourcetype, fk_target, targettype)
          VALUES (${idPresupuesto}, 'propal', ${idPedido}, 'commande')`,
    );
  }

  /** insertExtraFields: solo los campos que el pedido comparte con el presupuesto. */
  async crearExtras(tx: LegacyTx, idPedido: number, valores: Record<string, string | null>) {
    const campos = Object.keys(valores).filter((c) => /^[a-z_0-9]+$/.test(c));
    await tx.execute(
      sql`INSERT INTO ${t('commande_extrafields')} (${sql.raw(['fk_object', ...campos].join(', '))})
          VALUES (${sql.join(
            [sql`${idPedido}`, ...campos.map((c) => sql`${valores[c] ?? null}`)],
            sql`, `,
          )})`,
    );
  }

  /** ExtraFields::fetch_name_optionals_label de commande y commandedet (orden por pos). */
  async definicionesExtras(
    tx: LegacyTx,
    entidad: number,
  ): Promise<{
    cabecera: DefinicionExtra[];
    linea: DefinicionExtra[];
    listas: Map<string, string>;
  }> {
    const r = (
      await filas(
        tx,
        sql`SELECT name, label, type, elementtype, param, list, fieldcomputed, entity
            FROM ${t('extrafields')} WHERE elementtype IN ('commande', 'commandedet') ORDER BY pos`,
      )
    ).filter((f) => ['0', String(entidad)].includes(String(texto(f.entity) ?? '')));
    const def = (f: Fila): DefinicionExtra => ({
      nombre: texto(f.name) ?? '',
      etiqueta: texto(f.label) ?? '',
      tipo: texto(f.type) ?? '',
      visible: !['', '0'].includes((texto(f.list) ?? '').trim()),
      calculado: !!texto(f.fieldcomputed),
      opciones: opcionesSelectExtra(texto(f.param)),
    });
    const listas = new Map<string, string>();
    for (const f of r) {
      if (texto(f.type) !== 'sellist') continue;
      const m = /s:\d+:"([a-z_0-9]+:[^"]*)"/.exec(texto(f.param) ?? '');
      if (m) listas.set(`${texto(f.elementtype)}.${texto(f.name)}`, m[1]);
    }
    return {
      cabecera: r.filter((f) => texto(f.elementtype) === 'commande').map(def),
      linea: r.filter((f) => texto(f.elementtype) === 'commandedet').map(def),
      listas,
    };
  }

  private async filaExtra(
    tx: LegacyTx,
    tabla: 'commande_extrafields' | 'commandedet_extrafields',
    id: number,
    listas: Map<string, string>,
  ): Promise<FilaExtra | null> {
    const [f] = await filas(tx, sql`SELECT * FROM ${t(tabla)} WHERE fk_object = ${id}`);
    if (!f) return null;
    const valores: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) valores[k] = texto(v) ?? (v === '' ? '' : null);
    const etiquetas: Record<string, string> = {};
    const elemento = tabla === 'commande_extrafields' ? 'commande' : 'commandedet';
    for (const [clave, lista] of listas) {
      const [el, campo = ''] = clave.split('.');
      if (el !== elemento || !(n(valores[campo]) > 0)) continue;
      const [tablaLista = '', etiqueta = '', llave = 'rowid'] = lista.split(':');
      const simple = /^[a-z_0-9]+$/;
      const columnas = etiqueta.split('|').map((c) => c.replace(/^.*\./, ''));
      if (
        !simple.test(tablaLista) ||
        !simple.test(llave || 'rowid') ||
        !columnas.every((c) => simple.test(c))
      )
        continue;
      const [o] = await filas(
        tx,
        sql`SELECT ${sql.raw(columnas.join(', '))} FROM ${t(tablaLista)}
            WHERE ${sql.raw(llave || 'rowid')} = ${valores[campo]} LIMIT 1`,
      );
      if (o)
        etiquetas[campo] = columnas
          .map((c) => texto(o[c]) ?? '')
          .filter((x) => x)
          .join(' ');
    }
    return { valores, etiquetas };
  }

  /** Lo que integrosVentasTabsFoto('pedido') mira de un pedido recién creado. */
  async datosFoto(
    tx: LegacyTx,
    id: number,
    listas: Map<string, string>,
  ): Promise<DatosFotoPedido | null> {
    const [f] = await filas(
      tx,
      sql`SELECT c.ref, c.ref_client, c.fk_statut, c.facture, s.nom AS cliente,
                 ${FECHA('c.date_commande')} AS date_commande, ${FECHA('c.date_livraison')} AS date_livraison,
                 c.fk_cond_reglement, cr.libelle AS condicion, c.fk_mode_reglement, cp.libelle AS modo,
                 c.fk_account, ba.label AS cuenta, c.deposit_percent, c.fk_availability, av.label AS disponibilidad,
                 c.fk_shipping_method, sm.libelle AS envio, c.fk_warehouse, en.ref AS almacen,
                 c.fk_input_reason, ir.label AS origen, c.fk_projet, CONCAT(pj.ref, ' - ', pj.title) AS proyecto,
                 c.fk_incoterms, inc.code AS incoterm, c.location_incoterms, c.multicurrency_code,
                 c.multicurrency_tx, c.remise_percent, c.model_pdf, c.note_public, c.note_private,
                 CAST(c.total_ht AS DECIMAL(24,8)) AS total_ht, CAST(c.total_tva AS DECIMAL(24,8)) AS total_tva,
                 CAST(c.total_ttc AS DECIMAL(24,8)) AS total_ttc,
                 CAST(c.multicurrency_total_ttc AS DECIMAL(24,8)) AS multicurrency_total_ttc
          FROM ${t('commande')} c
          LEFT JOIN ${t('societe')} s ON s.rowid = c.fk_soc
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = c.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = c.fk_mode_reglement
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = c.fk_account
          LEFT JOIN ${t('c_availability')} av ON av.rowid = c.fk_availability
          LEFT JOIN ${t('c_shipment_mode')} sm ON sm.rowid = c.fk_shipping_method
          LEFT JOIN ${t('entrepot')} en ON en.rowid = c.fk_warehouse
          LEFT JOIN ${t('c_input_reason')} ir ON ir.rowid = c.fk_input_reason
          LEFT JOIN ${t('projet')} pj ON pj.rowid = c.fk_projet
          LEFT JOIN ${t('c_incoterms')} inc ON inc.rowid = c.fk_incoterms
          WHERE c.rowid = ${id}`,
    );
    if (!f) return null;
    const lineas = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, p.ref AS prod_ref, p.label AS prod_label, d.description, d.qty,
                 CAST(d.subprice AS DECIMAL(24,8)) AS subprice,
                 CAST(d.multicurrency_subprice AS DECIMAL(24,8)) AS multicurrency_subprice,
                 d.remise_percent, d.tva_tx, CAST(d.total_ht AS DECIMAL(24,8)) AS total_ht,
                 CAST(d.total_ttc AS DECIMAL(24,8)) AS total_ttc
          FROM ${t('commandedet')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
    );
    const contactos = await filas(
      tx,
      sql`SELECT ec.rowid, tc.code, tc.libelle,
                 CASE WHEN tc.source = 'internal'
                   THEN (SELECT TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''), ' (', u.login, ')'))
                         FROM ${t('user')} u WHERE u.rowid = ec.fk_socpeople)
                   ELSE (SELECT TRIM(CONCAT(COALESCE(sp.firstname, ''), ' ', COALESCE(sp.lastname, '')))
                         FROM ${t('socpeople')} sp WHERE sp.rowid = ec.fk_socpeople)
                 END AS persona
          FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'commande'`,
    );
    const stock = await filas(
      tx,
      sql`SELECT m.rowid, m.value, m.batch, p.ref AS prod, e.ref AS bodega
          FROM ${t('stock_mouvement')} m
          LEFT JOIN ${t('product')} p ON p.rowid = m.fk_product
          LEFT JOIN ${t('entrepot')} e ON e.rowid = m.fk_entrepot
          WHERE m.fk_origin = ${id} AND m.origintype = 'commande'`,
    );
    const vinculos = await filas(
      tx,
      sql`SELECT rowid, fk_source, sourcetype, fk_target, targettype FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'commande')
             OR (fk_target = ${id} AND targettype = 'commande')`,
    );
    const textosVinculo: Array<{ id: number; texto: string }> = [];
    for (const v of vinculos) {
      const esOrigen = n(v.fk_source) === id && texto(v.sourcetype) === 'commande';
      const tipo = (esOrigen ? texto(v.targettype) : texto(v.sourcetype)) ?? '';
      const idOtro = esOrigen ? n(v.fk_target) : n(v.fk_source);
      textosVinculo.push({ id: n(v.rowid), texto: await this.nombreVinculo(tx, tipo, idOtro) });
    }
    const correos = await filas(
      tx,
      sql`SELECT id, ${FECHA_HORA('datep')} AS fecha, email_to, email_tocc, email_subject
          FROM ${t('actioncomm')}
          WHERE fk_element = ${id} AND elementtype = 'order' AND code = 'AC_ORDER_SENTBYMAIL'`,
    );
    const enlaces = await filas(
      tx,
      sql`SELECT rowid, url, label FROM ${t('links')} WHERE objecttype = 'commande' AND objectid = ${id}`,
    );
    const extrasLineas = new Map<number, FilaExtra | null>();
    for (const l of lineas) {
      extrasLineas.set(
        n(l.rowid),
        await this.filaExtra(tx, 'commandedet_extrafields', n(l.rowid), listas),
      );
    }
    const dic = (idCol: unknown, nombre: unknown) => (n(idCol) > 0 ? (texto(nombre) ?? '') : '');
    return {
      ref: texto(f.ref) ?? '',
      refCliente: texto(f.ref_client),
      cliente: texto(f.cliente) ?? '',
      estado: n(f.fk_statut),
      facturado: n(f.facture) !== 0,
      fecha: texto(f.date_commande),
      entrega: texto(f.date_livraison),
      condicionPago: dic(f.fk_cond_reglement, f.condicion),
      modoPago: dic(f.fk_mode_reglement, f.modo),
      cuenta: dic(f.fk_account, f.cuenta),
      anticipo: texto(f.deposit_percent),
      disponibilidad: dic(f.fk_availability, f.disponibilidad),
      metodoEnvio: dic(f.fk_shipping_method, f.envio),
      almacen: dic(f.fk_warehouse, f.almacen),
      origen: dic(f.fk_input_reason, f.origen),
      proyecto: dic(f.fk_projet, f.proyecto),
      incoterms: `${dic(f.fk_incoterms, f.incoterm)} ${texto(f.location_incoterms) ?? ''}`.trim(),
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      descuentoGlobal: texto(f.remise_percent),
      modeloPdf: texto(f.model_pdf),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      totalSinIva: texto(f.total_ht),
      totalIva: texto(f.total_tva),
      totalConIva: texto(f.total_ttc),
      totalDivisa: texto(f.multicurrency_total_ttc),
      extras: await this.filaExtra(tx, 'commande_extrafields', id, listas),
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        rang: n(l.rang),
        refProducto: texto(l.prod_ref),
        nombreProducto: texto(l.prod_label),
        descripcion: texto(l.description),
        cantidad: texto(l.qty),
        precio: texto(l.subprice),
        precioDivisa: texto(l.multicurrency_subprice),
        descuento: texto(l.remise_percent),
        iva: texto(l.tva_tx),
        totalSinIva: texto(l.total_ht),
        totalConIva: texto(l.total_ttc),
        extras: extrasLineas.get(n(l.rowid)) ?? null,
      })),
      contactos: contactos.map((c) => ({
        id: n(c.rowid),
        codigo: texto(c.code) ?? '',
        rol: texto(c.libelle) ?? '',
        persona: texto(c.persona) ?? '',
      })),
      stock: stock.map((m) => ({
        id: n(m.rowid),
        valor: texto(m.value),
        lote: texto(m.batch),
        producto: texto(m.prod) ?? '',
        bodega: texto(m.bodega) ?? '',
      })),
      vinculos: textosVinculo,
      correos: correos.map((c) => ({
        id: n(c.id),
        fecha: texto(c.fecha),
        para: texto(c.email_to),
        copia: texto(c.email_tocc),
        asunto: texto(c.email_subject),
      })),
      enlaces: enlaces.map((e) => ({
        id: n(e.rowid),
        url: texto(e.url) ?? '',
        etiqueta: texto(e.label) ?? '',
      })),
    };
  }

  private async nombreVinculo(tx: LegacyTx, tipo: string, id: number): Promise<string> {
    const def = NOMBRE_VINCULO[tipo];
    if (!def) return `${tipo} #${id}`;
    const [o] = await filas(tx, sql`SELECT ref FROM ${t(def[0])} WHERE rowid = ${id}`);
    return `${def[1]} ${o ? (texto(o.ref) ?? '') : `#${id}`}`;
  }

  /** Evento AC_ORDER_MODIFY de la auditoría (ActionComm::create, sin tercero, como integros). */
  async registrarEvento(
    tx: LegacyTx,
    e: {
      idPedido: number;
      etiqueta: string;
      nota: string;
      idUsuario: number;
      entidad: number;
      ahora: string;
    },
  ): Promise<number> {
    const idEvento = await insertar(
      tx,
      sql`INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec,
            fk_user_author, fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority,
            visibility, fulldayevent, percent, location, durationp, label, note, event_paid, status,
            fk_element, elementtype)
          SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, 'AC_ORDER_MODIFY', ${e.ahora},
            ${e.idUsuario}, ${e.idUsuario}, NULL, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
            ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idPedido}, 'order'
          FROM ${t('c_actioncomm')} ca WHERE ca.code = 'AC_OTH_AUTO'`,
    );
    if (!idEvento) return 0;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element,
            answer_status, mandatory, transparency)
          VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`,
    );
    return idEvento;
  }

  /** integrosAuditoriaAgregar('pedidos_venta', 'order', …). */
  async registrarAuditoria(
    tx: LegacyTx,
    a: {
      idPedido: number;
      idEvento: number;
      idUsuario: number;
      ahora: string;
      cambios: string;
      /** La página de integros que hizo el cambio (por defecto, la ficha del pedido). */
      pagina?: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
            fk_actioncomm, fk_user, datec, cambios)
          VALUES ('pedidos_venta', ${a.pagina ?? '/commande/card.php'}, 'order', ${a.idPedido}, ${a.idEvento || null},
            ${a.idUsuario}, ${a.ahora}, ${a.cambios})`,
    );
  }
}
