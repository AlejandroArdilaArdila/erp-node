import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import {
  type CondicionPagoPlazo,
  type DatosFotoFactura,
  type DefinicionExtra,
  type FilaExtra,
  opcionesSelectExtra,
} from '@erp/dolibarr';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const positivo = (v: number | null | undefined) => (v && v > 0 ? v : null);
const FECHA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d')`);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function insertar(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { insertId: number }).insertId;
}

/** Cabecera de la factura nueva (Facture::create con lo que deja la ficha de integros). */
export interface CabeceraFacturaNueva {
  entidad: number;
  idTercero: number;
  idUsuario: number;
  ahora: string;
  /** datef: AAAA-MM-DD. */
  fecha: string;
  vencimiento: string;
  /** null: retained_warranty_date_limit vacío (Facture::create sin la ficha). */
  vencimientoGarantia: string | null;
  notaPrivada: string;
  notaPublica: string;
  refCliente: string | null;
  cuenta: number | null;
  idProyecto: number | null;
  condicionPago: number;
  modoPago: number;
  /** null: sin modelo (FactureIntegros::create desde confirmProducts.php no lo pone). */
  modeloPdf: string | null;
  moneda: string;
  /** subtype: 0 desde la ficha de facturas; null desde Facture::create sin la ficha. */
  subtipo?: number | null;
}

/** Línea de la factura nueva (FactureLigne::insert), con los totales ya calculados. */
export interface LineaFacturaNueva {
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
  idUsuario: number;
}

/** Opciones del formulario de la factura (lo que la ficha de integros ofrece al crearla). */
export interface OpcionesFacturaRepo {
  condiciones: Array<{ id: number; etiqueta: string }>;
  cuentas: Array<{ id: number; etiqueta: string }>;
  contactos: Array<{ id: number; etiqueta: string }>;
  /** Cuenta bancaria por defecto del cliente (fk_account del tercero). */
  cuentaCliente: number | null;
  condicionCliente: number | null;
}

/**
 * Factura de cliente en borrador creada desde un presupuesto firmado (la ficha de facturas de
 * integros con origin=propal): cabecera, líneas, totales, ref provisional, vínculo, campos
 * adicionales y la foto de auditoría de la factura. Todo dentro de la transacción de quien llama.
 */
@Injectable()
export class FacturaDesdePresupuestoRepositorio {
  async opciones(tx: LegacyTx, idTercero: number, entidad: number): Promise<OpcionesFacturaRepo> {
    const condiciones = await filas(
      tx,
      sql`SELECT rowid, libelle FROM ${t('c_payment_term')}
          WHERE active = 1 AND entity IN (0, ${entidad}) ORDER BY sortorder, rowid`,
    );
    const cuentas = await filas(
      tx,
      sql`SELECT rowid, label FROM ${t('bank_account')}
          WHERE clos = 0 AND entity IN (0, ${entidad}) ORDER BY label`,
    );
    const contactos = await filas(
      tx,
      sql`SELECT rowid, firstname, lastname FROM ${t('socpeople')}
          WHERE fk_soc = ${idTercero} AND statut = 1 AND entity IN (0, ${entidad})
          ORDER BY lastname, firstname`,
    );
    const [s] = await filas(
      tx,
      sql`SELECT fk_account, cond_reglement FROM ${t('societe')} WHERE rowid = ${idTercero}`,
    );
    return {
      condiciones: condiciones.map((f) => ({ id: n(f.rowid), etiqueta: texto(f.libelle) ?? '' })),
      cuentas: cuentas.map((f) => ({ id: n(f.rowid), etiqueta: texto(f.label) ?? '' })),
      contactos: contactos.map((f) => ({
        id: n(f.rowid),
        etiqueta: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim() || 'Sin nombre',
      })),
      cuentaCliente: positivo(n(s?.fk_account)),
      condicionCliente: positivo(n(s?.cond_reglement)),
    };
  }

  /** Plazo de la condición de pago (calculate_date_lim_reglement); null si no existe. */
  async plazo(tx: LegacyTx, idCondicion: number): Promise<CondicionPagoPlazo | null> {
    const [f] = await filas(
      tx,
      sql`SELECT type_cdr, nbjour, decalage FROM ${t('c_payment_term')} WHERE rowid = ${idCondicion}`,
    );
    return f ? { tipo: n(f.type_cdr), dias: n(f.nbjour), desplazamiento: n(f.decalage) } : null;
  }

  async crearCabecera(tx: LegacyTx, c: CabeceraFacturaNueva): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('facture')} (ref, entity, ref_ext, type, subtype, fk_soc, datec, datef,
            date_pointoftax, note_private, note_public, ref_client, fk_account, module_source,
            pos_source, pos_print_counter, fk_fac_rec_source, fk_facture_source, fk_user_author,
            fk_projet, fk_cond_reglement, fk_mode_reglement, date_lim_reglement, model_pdf,
            fk_input_reason, situation_cycle_ref, situation_counter, situation_final, fk_incoterms,
            location_incoterms, fk_multicurrency, multicurrency_code, multicurrency_tx,
            retained_warranty, retained_warranty_date_limit, retained_warranty_fk_cond_reglement, ip)
          VALUES ('(PROV)', ${c.entidad}, NULL, 0, ${c.subtipo === undefined ? 0 : c.subtipo}, ${c.idTercero}, ${c.ahora}, ${c.fecha}, NULL,
            ${c.notaPrivada || null}, ${c.notaPublica || null}, ${c.refCliente || null},
            ${positivo(c.cuenta)}, NULL, NULL, 0, NULL, NULL, ${c.idUsuario}, ${positivo(c.idProyecto)},
            ${c.condicionPago}, ${c.modoPago}, ${c.vencimiento}, ${c.modeloPdf}, NULL, NULL, NULL, 0, 0,
            '', 0, ${c.moneda}, 1, 0, ${c.vencimientoGarantia}, 0, NULL)`,
    );
  }

  async crearLinea(tx: LegacyTx, idFactura: number, l: LineaFacturaNueva, moneda: string) {
    return insertar(
      tx,
      sql`INSERT INTO ${t('facturedet')} (fk_facture, fk_parent_line, label, description,
            vat_src_code, tva_tx, localtax1_tx, localtax2_tx, localtax1_type, localtax2_type, qty,
            remise_percent, subprice, fk_product, product_type, date_start, date_end, info_bits,
            fk_remise_except, special_code, rang, fk_product_fournisseur_price, buy_price_ht,
            fk_unit, fk_code_ventilation, situation_percent, fk_prev_id, batch, fk_warehouse,
            total_ht, total_tva,
            total_localtax1, total_localtax2, total_ttc, fk_user_author, fk_user_modif,
            fk_multicurrency, multicurrency_code, multicurrency_subprice, multicurrency_total_ht,
            multicurrency_total_tva, multicurrency_total_ttc, ref_ext)
          VALUES (${idFactura}, NULL, ${l.etiqueta || null}, ${l.descripcion}, ${l.codigoIva}, ${l.iva},
            ${l.localtax1}, ${l.localtax2}, '0', '0', ${l.cantidad}, ${l.descuento}, ${l.precio},
            ${positivo(l.idProducto)}, ${l.tipo}, ${l.inicio}, ${l.fin}, ${l.infoBits},
            ${positivo(l.idDescuentoCliente)}, ${l.codigoEspecial}, ${l.rang},
            ${positivo(l.idPrecioProveedor)}, ${l.precioCompra}, ${positivo(l.unidad)}, 0, 100, 0, '', 0,
            ${l.totalSinIva}, ${l.totalIva}, 0, 0, ${l.totalConIva}, ${l.idUsuario}, ${l.idUsuario}, 0,
            ${moneda},
            ${l.precio}, ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva}, '')`,
    );
  }

  /** update_price(1) de la factura (sin las líneas opción) y la ref provisional (PROV<id>). */
  async cerrarCabecera(tx: LegacyTx, id: number, idUsuario: number): Promise<string> {
    const ref = `(PROV${id})`;
    await tx.execute(
      sql`UPDATE ${t('facture')} f
          JOIN (SELECT COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_tva), 0) AS tva,
                       COALESCE(SUM(total_ttc), 0) AS ttc
                FROM ${t('facturedet')} WHERE fk_facture = ${id} AND special_code <> 3) s
          SET f.total_ht = s.ht, f.total_tva = s.tva, f.total_ttc = s.ttc, f.localtax1 = 0,
              f.localtax2 = 0, f.revenuestamp = 0, f.multicurrency_total_ht = s.ht,
              f.multicurrency_total_tva = s.tva, f.multicurrency_total_ttc = s.ttc, f.ref = ${ref},
              f.fk_user_modif = ${idUsuario}
          WHERE f.rowid = ${id}`,
    );
    return ref;
  }

  async vincular(tx: LegacyTx, idPresupuesto: number, idFactura: number): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('element_element')} (fk_source, sourcetype, fk_target, targettype)
          VALUES (${idPresupuesto}, 'propal', ${idFactura}, 'facture')`,
    );
  }

  /** insertExtraFields de la factura: las columnas dadas (las demás quedan con su valor por defecto). */
  async crearExtras(tx: LegacyTx, idFactura: number, valores: Record<string, string | null>) {
    const campos = Object.keys(valores).filter((c) => /^[a-z_0-9]+$/i.test(c));
    await tx.execute(
      sql`INSERT INTO ${t('facture_extrafields')} (${sql.raw(['fk_object', ...campos].join(', '))})
          VALUES (${sql.join(
            [sql`${idFactura}`, ...campos.map((c) => sql`${valores[c] ?? null}`)],
            sql`, `,
          )})`,
    );
  }

  /** add_contact(id, 'BILLING', 'external') de la factura. */
  async agregarContactoFacturacion(
    tx: LegacyTx,
    idFactura: number,
    idContacto: number,
    ahora: string,
  ) {
    const [tipo] = await filas(
      tx,
      sql`SELECT rowid FROM ${t('c_type_contact')}
          WHERE element = 'facture' AND source = 'external' AND code = 'BILLING' AND active = 1
          ORDER BY rowid LIMIT 1`,
    );
    if (!tipo) return;
    await tx.execute(
      sql`INSERT INTO ${t('element_contact')} (element_id, fk_socpeople, datecreate, statut,
            fk_c_type_contact)
          VALUES (${idFactura}, ${idContacto}, ${ahora}, 4, ${n(tipo.rowid)})`,
    );
  }

  /** Nombre del modo de pago (c_paiement). */
  async modoPago(tx: LegacyTx, id: number): Promise<string | null> {
    const [f] = await filas(tx, sql`SELECT libelle FROM ${t('c_paiement')} WHERE id = ${id}`);
    return texto(f?.libelle);
  }

  /** insertExtraFields de una línea de la factura (FactureIntegros::addline siempre crea la fila). */
  async crearExtrasLinea(tx: LegacyTx, idLinea: number, valores: Record<string, string | null>) {
    const campos = Object.keys(valores).filter((c) => /^[a-z_0-9]+$/i.test(c));
    await tx.execute(
      sql`INSERT INTO ${t('facturedet_extrafields')} (${sql.raw(['fk_object', ...campos].join(', '))})
          VALUES (${sql.join(
            [sql`${idLinea}`, ...campos.map((c) => sql`${valores[c] ?? null}`)],
            sql`, `,
          )})`,
    );
  }

  /** ExtraFields::fetch_name_optionals_label de facture y facturedet (orden por pos). */
  async definicionesExtras(
    tx: LegacyTx,
    entidad: number,
  ): Promise<{
    cabecera: Array<
      DefinicionExtra & { lista: string; porDefecto: string | null; habilitado: string }
    >;
    linea: DefinicionExtra[];
    listas: Map<string, string>;
  }> {
    const r = (
      await filas(
        tx,
        sql`SELECT name, label, type, elementtype, param, list, fieldcomputed, fielddefault, enabled, entity
            FROM ${t('extrafields')} WHERE elementtype IN ('facture', 'facturedet') ORDER BY pos, rowid`,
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
      cabecera: r
        .filter((f) => texto(f.elementtype) === 'facture')
        .map((f) => ({
          ...def(f),
          lista: (texto(f.list) ?? '').trim(),
          porDefecto: texto(f.fielddefault),
          habilitado: (texto(f.enabled) ?? '').trim(),
        })),
      linea: r.filter((f) => texto(f.elementtype) === 'facturedet').map(def),
      listas,
    };
  }

  private async filaExtra(
    tx: LegacyTx,
    tabla: 'facture_extrafields' | 'facturedet_extrafields',
    id: number,
    listas: Map<string, string>,
  ): Promise<FilaExtra | null> {
    const [f] = await filas(tx, sql`SELECT * FROM ${t(tabla)} WHERE fk_object = ${id}`);
    if (!f) return null;
    const valores: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) {
      valores[k] = v instanceof Date ? formatearFecha(v) : (texto(v) ?? (v === '' ? '' : null));
    }
    const etiquetas: Record<string, string> = {};
    const elemento = tabla === 'facture_extrafields' ? 'facture' : 'facturedet';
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

  /** Lo que integrosFacturaTabsFoto('cliente') mira de una factura recién creada. */
  async datosFoto(
    tx: LegacyTx,
    id: number,
    listas: Map<string, string>,
  ): Promise<DatosFotoFactura | null> {
    const [f] = await filas(
      tx,
      sql`SELECT f.*, ${FECHA('f.datef')} AS fecha, ${FECHA('f.date_lim_reglement')} AS vencimiento,
                 s.nom AS cliente, cpt.libelle AS condicion, cp.libelle AS modo, ba.label AS cuenta,
                 IF(pj.rowid IS NULL, NULL, CONCAT(pj.ref, ' - ', pj.title)) AS proyecto,
                 fo.ref AS fac_origen, ir.label AS origen_demanda, inc.code AS incoterm,
                 tm.label AS transporte
          FROM ${t('facture')} f
          LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          LEFT JOIN ${t('c_payment_term')} cpt ON cpt.rowid = f.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = f.fk_mode_reglement
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = f.fk_account
          LEFT JOIN ${t('projet')} pj ON pj.rowid = f.fk_projet
          LEFT JOIN ${t('facture')} fo ON fo.rowid = f.fk_facture_source
          LEFT JOIN ${t('c_input_reason')} ir ON ir.rowid = f.fk_input_reason
          LEFT JOIN ${t('c_incoterms')} inc ON inc.rowid = f.fk_incoterms
          LEFT JOIN ${t('c_transport_mode')} tm ON tm.rowid = f.fk_transport_mode
          WHERE f.rowid = ${id}`,
    );
    if (!f) return null;
    const lineas = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, d.description, d.qty, CAST(d.subprice AS DECIMAL(24,8)) AS subprice,
                 d.remise_percent, d.tva_tx, CAST(d.total_ht AS DECIMAL(24,8)) AS total_ht,
                 CAST(d.total_ttc AS DECIMAL(24,8)) AS total_ttc, d.fk_warehouse, e.ref AS bodega,
                 d.batch, p.ref AS prod_ref, p.label AS prod_label
          FROM ${t('facturedet')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          LEFT JOIN ${t('entrepot')} e ON e.rowid = d.fk_warehouse
          WHERE d.fk_facture = ${id} ORDER BY d.rang, d.rowid`,
    );
    const vinculos = await filas(
      tx,
      sql`SELECT rowid, fk_source, sourcetype, fk_target, targettype FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'facture')
             OR (fk_target = ${id} AND targettype = 'facture')`,
    );
    const extrasLineas = new Map<number, FilaExtra | null>();
    for (const l of lineas) {
      extrasLineas.set(
        n(l.rowid),
        await this.filaExtra(tx, 'facturedet_extrafields', n(l.rowid), listas),
      );
    }
    const dic = (idCol: unknown, nombre: unknown) => (n(idCol) > 0 ? (texto(nombre) ?? '') : '');
    return {
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_client),
      etiqueta: null,
      proveedor: texto(f.cliente) ?? '',
      tipo: n(f.type),
      estado: n(f.fk_statut),
      pagada: n(f.paye) === 1,
      codigoCierre: texto(f.close_code),
      notaCierre: texto(f.close_note),
      fecha: texto(f.fecha),
      vencimiento: texto(f.vencimiento),
      condicionPago: dic(f.fk_cond_reglement, f.condicion),
      modoPago: dic(f.fk_mode_reglement, f.modo),
      cuenta: dic(f.fk_account, f.cuenta),
      proyecto: dic(f.fk_projet, f.proyecto),
      facturaOrigen: dic(f.fk_facture_source, f.fac_origen),
      autoliquidacionIva: false,
      origen: dic(f.fk_input_reason, f.origen_demanda),
      incoterms: `${dic(f.fk_incoterms, f.incoterm)} ${texto(f.location_incoterms) ?? ''}`.trim(),
      modoTransporte: dic(f.fk_transport_mode, f.transporte),
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      modeloPdf: texto(f.model_pdf),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      totalSinIva: texto(f.total_ht),
      totalIva: texto(f.total_tva),
      totalConIva: texto(f.total_ttc),
      extras: await this.filaExtra(tx, 'facture_extrafields', id, listas),
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        rang: n(l.rang),
        refProducto: texto(l.prod_ref),
        nombreProducto: texto(l.prod_label),
        descripcion: texto(l.description),
        cantidad: texto(l.qty),
        precio: texto(l.subprice),
        descuento: texto(l.remise_percent),
        iva: texto(l.tva_tx),
        totalSinIva: texto(l.total_ht),
        totalConIva: texto(l.total_ttc),
        bodega: dic(l.fk_warehouse, l.bodega),
        lote: texto(l.batch),
        extras: extrasLineas.get(n(l.rowid)) ?? null,
      })),
      // Una factura nueva no tiene pagos, descuentos, stock, notas, correos ni enlaces.
      pagos: [],
      descuentos: [],
      movimientosStock: [],
      notasCredito: [],
      vinculos: vinculos.map((v) => {
        const esOrigen = n(v.fk_source) === id && texto(v.sourcetype) === 'facture';
        return {
          id: n(v.rowid),
          texto: esOrigen
            ? `${texto(v.targettype) ?? ''} #${n(v.fk_target)}`
            : `${texto(v.sourcetype) ?? ''} #${n(v.fk_source)}`,
        };
      }),
      correos: [],
      enlaces: [],
    };
  }

  /** Evento AC_BILL_MODIFY de la auditoría (integrosAuditoriaTabsEvento, sin tercero). */
  async registrarEvento(
    tx: LegacyTx,
    e: {
      idFactura: number;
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
          SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, 'AC_BILL_MODIFY', ${e.ahora},
            ${e.idUsuario}, ${e.idUsuario}, NULL, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
            ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idFactura}, 'invoice'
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

  /** integrosAuditoriaAgregar('facturas_cliente', 'invoice', …). */
  async registrarAuditoria(
    tx: LegacyTx,
    a: { idFactura: number; idEvento: number; idUsuario: number; ahora: string; cambios: string },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
            fk_actioncomm, fk_user, datec, cambios)
          VALUES ('facturas_cliente', '/compta/facture/card.php', 'invoice', ${a.idFactura},
            ${a.idEvento || null}, ${a.idUsuario}, ${a.ahora}, ${a.cambios})`,
    );
  }
}

const dos = (x: number) => String(x).padStart(2, '0');
function formatearFecha(d: Date): string {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
}
