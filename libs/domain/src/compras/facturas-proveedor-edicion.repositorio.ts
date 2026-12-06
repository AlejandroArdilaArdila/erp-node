import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type {
  DatosFotoFactura,
  DefinicionExtra,
  FilaExtra,
} from './factura-proveedor-auditoria.js';
import type { AlcanceFacturasProveedor } from './facturas-proveedor.repositorio.js';
import type { IvaPlantilla } from './lineas-factura-proveedor.js';
import type { CondicionPagoPlazo } from './vencimiento-pago.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
/** DATE o DATETIME como AAAA-MM-DD (el pool entrega fechas como texto). */
const FECHA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d')`);
const FECHA_HORA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function afectadas(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { affectedRows: number }).affectedRows;
}

/** Orden de compra de origen, bloqueada mientras se crea su factura. */
export interface OrdenParaFacturar {
  id: number;
  ref: string;
  estado: number;
  facturada: boolean;
  idProveedor: number;
  refProveedor: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  cuenta: number | null;
  proyecto: number | null;
  moneda: string | null;
  tasaMoneda: string | null;
  almacen: string | null;
  centroCostos: string | null;
}

export interface LineaOrdenFacturar {
  id: number;
  rang: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  descripcion: string | null;
  refProveedor: string | null;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  tipo: number;
  infoBits: number;
  codigoEspecial: number;
  unidad: number | null;
  fechaInicio: string | null;
  fechaFin: string | null;
}

export interface ProveedorFactura {
  id: number;
  nombre: string;
  condicionPago: number | null;
  modoPago: number | null;
  /** societe.ape (idprof3): el CIIU principal cuando no tiene los de llx_societe_ciiu. */
  ciiuPrincipal: string | null;
  /** societe.fk_account: la cuenta bancaria que propone el formulario sin orden. */
  cuenta: number | null;
}

/** Factura bloqueada (FOR UPDATE) para cambiarla. */
export interface FacturaBloqueada {
  id: number;
  ref: string;
  refProveedor: string | null;
  estado: number;
  /** 0 estándar, 1 reemplazo, 2 nota crédito, 3 anticipo. */
  tipo: number;
  /** fk_facture_source (nota crédito). */
  idOrigen: number | null;
  idProveedor: number;
  fecha: string | null;
  vencimiento: string | null;
  condicionPago: number | null;
}

export interface LineaFacturaGuardar {
  descripcion: string;
  refProveedor: string | null;
  cantidad: string;
  iva: string;
  idProducto: number | null;
  tipo: number;
  descuento: string;
  precio: string;
  precioConIva: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  rang: number;
  codigoEspecial: number;
  infoBits: number;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  unidad: number | null;
  moneda: string;
  /** label (la nota crédito copia el nombre del producto, como SupplierInvoiceLine::insert). */
  etiqueta?: string | null;
}

export interface CabeceraFacturaNueva {
  idProveedor: number;
  refProveedor: string;
  etiqueta: string;
  fecha: string;
  vencimiento: string | null;
  proyecto: number | null;
  condicionPago: number | null;
  modoPago: number | null;
  cuenta: number | null;
  notaPublica: string;
  notaPrivada: string;
  moneda: string;
  tasaMoneda: string;
  entidad: number;
  idUsuario: number;
  ahora: string;
  /** 2: nota crédito (por omisión 0, estándar). */
  tipo?: 0 | 2;
  /** fk_facture_source: la factura que corrige la nota crédito. */
  idOrigen?: number | null;
  /** subtype (0 por omisión; la nota de anulación de integros lo deja en NULL). */
  subtipo?: number | null;
}

/** Factura de origen de una nota crédito (bloqueada). */
export interface FacturaOrigenNota {
  id: number;
  ref: string;
  refProveedor: string;
  tipo: number;
  estado: number;
  idProveedor: number;
  condicionPago: number | null;
  modoPago: number | null;
  cuenta: number | null;
  proyecto: number | null;
  totalSinIva: string;
  cuentaCobro: boolean;
  ciiu: string;
  almacen: string | null;
  centroCostos: string | null;
  /** close_code (la factura anulada lo conserva). */
  codigoCierre: string | null;
}

/** Línea de la factura de origen con lo que la nota crédito copia. */
export interface LineaOrigenNota {
  id: number;
  idProducto: number | null;
  etiqueta: string | null;
  descripcion: string;
  refProveedor: string | null;
  cantidad: string;
  iva: string;
  tipo: number;
  descuento: string;
  precio: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  codigoEspecial: number;
  infoBits: number;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  unidad: number | null;
}

/** Lo que cambia la cabecera (solo las columnas presentes). */
export interface CambiosCabecera {
  refProveedor?: string;
  etiqueta?: string;
  fecha?: string;
  vencimiento?: string | null;
  condicionPago?: number | null;
  modoPago?: number | null;
  cuenta?: number | null;
  notaPublica?: string;
  notaPrivada?: string;
}

export interface EventoFactura {
  codigo: string;
  etiqueta: string;
  nota: string;
  idFactura: number;
  idTercero: number | null;
  idUsuario: number;
  entidad: number;
  ahora: string;
  /** Envío por correo (AC_BILL_SUPPLIER_SENTBYMAIL): remitente, destinatarios y asunto. */
  correo?: { de: string; para: string; asunto: string };
}

/**
 * Escrituras de la factura de proveedor en borrador (etapa 2a): crearla desde una orden de compra,
 * cambiar su cabecera y eliminarla, como FactureFournisseur de Dolibarr con la ficha de integros
 * (custom/integros/fourn/card.php). Lee la orden de origen (llx_commande_fournisseur*), lo
 * recibido (llx_receptiondet_batch) y los nombres que la auditoría muestra.
 */
@Injectable()
export class FacturasProveedorEdicionRepositorio {
  // ── Orden de origen ─────────────────────────────────────────────────────────────────────

  async bloquearOrden(
    tx: LegacyTx,
    id: number,
    entidad: number,
  ): Promise<OrdenParaFacturar | null> {
    const [f] = await filas(
      tx,
      sql`SELECT c.rowid, c.ref, c.fk_statut, c.billed, c.fk_soc, c.ref_supplier, c.fk_cond_reglement,
                 c.fk_mode_reglement, c.fk_account, c.fk_projet, c.multicurrency_code, c.multicurrency_tx
          FROM ${t('commande_fournisseur')} c
          WHERE c.rowid = ${id} AND c.entity = ${entidad} FOR UPDATE`,
    );
    if (!f) return null;
    const [ef] = await filas(
      tx,
      sql`SELECT fk_almacen_compra, fk_centro_costos FROM ${t('commande_fournisseur_extrafields')}
          WHERE fk_object = ${id}`,
    );
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: n(f.fk_statut),
      facturada: n(f.billed) === 1,
      idProveedor: n(f.fk_soc),
      refProveedor: texto(f.ref_supplier),
      condicionPago: n(f.fk_cond_reglement) || null,
      modoPago: n(f.fk_mode_reglement) || null,
      cuenta: n(f.fk_account) || null,
      proyecto: n(f.fk_projet) || null,
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      almacen: ef && n(ef.fk_almacen_compra) > 0 ? String(n(ef.fk_almacen_compra)) : null,
      centroCostos: ef && n(ef.fk_centro_costos) > 0 ? String(n(ef.fk_centro_costos)) : null,
    };
  }

  async lineasOrden(tx: LegacyTx, idOrden: number): Promise<LineaOrdenFacturar[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, d.fk_product, p.ref AS ref_producto, p.label AS nombre_producto,
                 d.description, d.ref AS ref_proveedor, d.qty, d.subprice, d.remise_percent, d.tva_tx,
                 d.product_type, d.info_bits, d.special_code, d.fk_unit,
                 ${FECHA_HORA('d.date_start')} AS inicio, ${FECHA_HORA('d.date_end')} AS fin
          FROM ${t('commande_fournisseurdet')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${idOrden}
          ORDER BY d.rang, d.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      rang: n(f.rang),
      idProducto: n(f.fk_product) || null,
      refProducto: texto(f.ref_producto),
      nombreProducto: texto(f.nombre_producto),
      descripcion: texto(f.description),
      refProveedor: texto(f.ref_proveedor),
      cantidad: texto(f.qty) ?? '0',
      precio: texto(f.subprice) ?? '0',
      descuento: texto(f.remise_percent) ?? '0',
      iva: texto(f.tva_tx) ?? '0',
      tipo: n(f.product_type),
      infoBits: n(f.info_bits),
      codigoEspecial: n(f.special_code),
      unidad: n(f.fk_unit) || null,
      fechaInicio: texto(f.inicio),
      fechaFin: texto(f.fin),
    }));
  }

  /** Lo recibido por línea de la orden (recepciones de la ficha de la orden). */
  async recibidoPorLinea(tx: LegacyTx, idOrden: number): Promise<Map<number, string>> {
    const r = await filas(
      tx,
      sql`SELECT fk_elementdet AS linea, SUM(qty) AS cantidad FROM ${t('receptiondet_batch')}
          WHERE fk_element = ${idOrden} AND element_type = 'supplier_order' AND fk_elementdet IS NOT NULL
          GROUP BY fk_elementdet`,
    );
    return new Map(r.map((f) => [n(f.linea), texto(f.cantidad) ?? '0']));
  }

  /**
   * Lo ya facturado de la orden: cantidades de las facturas vinculadas a ella (no abandonadas),
   * por producto (o por descripción en las líneas libres). Dolibarr no guarda de qué línea de la
   * orden viene cada línea de la factura.
   */
  async facturadoDeOrden(tx: LegacyTx, idOrden: number): Promise<Map<string, string>> {
    const r = await filas(
      tx,
      sql`SELECT IF(d.fk_product IS NULL, CONCAT('d:', COALESCE(d.description, '')), CONCAT('p:', d.fk_product)) AS clave,
                 SUM(d.qty) AS cantidad
          FROM ${t('element_element')} ee
          JOIN ${t('facture_fourn')} f ON f.rowid = ee.fk_target AND f.fk_statut <> 3
          JOIN ${t('facture_fourn_det')} d ON d.fk_facture_fourn = f.rowid
          WHERE ee.sourcetype = 'order_supplier' AND ee.fk_source = ${idOrden}
            AND ee.targettype = 'invoice_supplier'
          GROUP BY clave`,
    );
    return new Map(r.map((f) => [texto(f.clave) ?? '', texto(f.cantidad) ?? '0']));
  }

  // ── Proveedor y opciones ────────────────────────────────────────────────────────────────

  async proveedor(tx: LegacyTx, id: number): Promise<ProveedorFactura | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, nom, cond_reglement_supplier, mode_reglement_supplier, ape, fk_account
          FROM ${t('societe')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      condicionPago: n(f.cond_reglement_supplier) || null,
      modoPago: n(f.mode_reglement_supplier) || null,
      ciiuPrincipal: texto(f.ape),
      cuenta: n(f.fk_account) || null,
    };
  }

  /**
   * El proveedor se puede elegir en una factura nueva: proveedor activo de la entidad y, sin
   * `societe.client.voir`, uno del que el usuario es comercial (el selector de integros).
   */
  async proveedorElegible(tx: LegacyTx, id: number, alcance: AlcanceFacturasProveedor) {
    const comercial =
      alcance.comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${alcance.comercial})`;
    const [f] = await filas(
      tx,
      sql`SELECT s.rowid FROM ${t('societe')} s
          WHERE s.rowid = ${id} AND s.fournisseur = 1 AND s.status = 1
            AND s.entity IN (0, ${alcance.entidad}) ${comercial}`,
    );
    return f !== undefined;
  }

  /** getSocieteCiiu: los CIIU del proveedor, en el orden en que se asignaron. */
  async ciiuProveedor(tx: LegacyTx, idTercero: number): Promise<string[]> {
    const r = await filas(
      tx,
      sql`SELECT codigo FROM ${t('societe_ciiu')} WHERE fk_soc = ${idTercero} ORDER BY rowid`,
    );
    return r.map((f) => texto(f.codigo) ?? '').filter((c) => c !== '');
  }

  async condicionPago(tx: LegacyTx, id: number): Promise<CondicionPagoPlazo | null> {
    const [f] = await filas(
      tx,
      sql`SELECT type_cdr, nbjour, decalage FROM ${t('c_payment_term')} WHERE rowid = ${id} AND active = 1`,
    );
    return f ? { tipo: n(f.type_cdr), dias: n(f.nbjour), desplazamiento: n(f.decalage) } : null;
  }

  async modoPagoExiste(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS si FROM ${t('c_paiement')} WHERE id = ${id} AND active = 1`,
    );
    return !!f;
  }

  async cuentaExiste(tx: LegacyTx, id: number, entidad: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS si FROM ${t('bank_account')} WHERE rowid = ${id} AND entity = ${entidad} AND clos = 0`,
    );
    return !!f;
  }

  /** El índice uk_facture_fourn_ref_supplier (ref_supplier, fk_soc, entity) no admite repetidas. */
  async refProveedorUsada(
    tx: LegacyTx,
    ref: string,
    idProveedor: number,
    entidad: number,
    salvo: number | null,
  ): Promise<string | null> {
    const [f] = await filas(
      tx,
      sql`SELECT ref FROM ${t('facture_fourn')}
          WHERE ref_supplier = ${ref} AND fk_soc = ${idProveedor} AND entity = ${entidad}
            AND rowid <> ${salvo ?? 0} LIMIT 1`,
    );
    return f ? (texto(f.ref) ?? '') : null;
  }

  /** Condiciones y formas de pago activas y cuentas bancarias abiertas (formularios). */
  async opcionesPago(tx: LegacyTx, entidad: number) {
    const [condiciones, modos, cuentas] = await Promise.all([
      filas(
        tx,
        sql`SELECT rowid, libelle_facture AS nombre FROM ${t('c_payment_term')} WHERE active = 1 ORDER BY sortorder, rowid`,
      ),
      filas(
        tx,
        sql`SELECT id, libelle AS nombre FROM ${t('c_paiement')} WHERE active = 1 ORDER BY libelle`,
      ),
      filas(
        tx,
        sql`SELECT rowid, label AS nombre FROM ${t('bank_account')} WHERE entity = ${entidad} AND clos = 0 ORDER BY label`,
      ),
    ]);
    const lista = (r: Fila[], k: string) =>
      r.map((f) => ({ id: n(f[k]), nombre: texto(f.nombre) ?? '' }));
    return {
      condiciones: lista(condiciones, 'rowid'),
      modos: lista(modos, 'id'),
      cuentas: lista(cuentas, 'rowid'),
    };
  }

  /** Los valores editables de la cabecera (ids, no nombres). */
  async cabeceraEditable(tx: LegacyTx, id: number) {
    const [f] = await filas(
      tx,
      sql`SELECT f.fk_soc, f.ref_supplier, f.libelle, ${FECHA('f.datef')} AS fecha,
                 ${FECHA('f.date_lim_reglement')} AS vencimiento, f.fk_cond_reglement, f.fk_mode_reglement,
                 f.fk_account, f.note_public, f.note_private, ef.ciiu_aplicado
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} ef ON ef.fk_object = f.rowid
          WHERE f.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      idProveedor: n(f.fk_soc),
      refProveedor: texto(f.ref_supplier) ?? '',
      etiqueta: texto(f.libelle) ?? '',
      fecha: texto(f.fecha),
      vencimiento: texto(f.vencimiento),
      condicionPago: n(f.fk_cond_reglement) || null,
      modoPago: n(f.fk_mode_reglement) || null,
      cuenta: n(f.fk_account) || null,
      notaPublica: texto(f.note_public) ?? '',
      notaPrivada: texto(f.note_private) ?? '',
      /** Extrafield ciiu_aplicado ('' = sin elegir: el principal del proveedor). */
      ciiu: (texto(f.ciiu_aplicado) ?? '').trim(),
    };
  }

  /**
   * update_extras con attribute=ciiu_aplicado (insertExtraFields): '' queda en NULL. Si la factura
   * no tiene fila de extrafields, se crea.
   */
  async cambiarCiiu(tx: LegacyTx, id: number, ciiu: string): Promise<void> {
    const valor = ciiu === '' ? null : ciiu;
    const existe = await filas(
      tx,
      sql`SELECT 1 FROM ${t('facture_fourn_extrafields')} WHERE fk_object = ${id} LIMIT 1`,
    );
    if (existe.length > 0) {
      await tx.execute(
        sql`UPDATE ${t('facture_fourn_extrafields')} SET ciiu_aplicado = ${valor} WHERE fk_object = ${id}`,
      );
    } else {
      await tx.execute(
        sql`INSERT INTO ${t('facture_fourn_extrafields')} (fk_object, ciiu_aplicado) VALUES (${id}, ${valor})`,
      );
    }
  }

  // ── Crear ───────────────────────────────────────────────────────────────────────────────

  /** FactureFournisseur::create: la cabecera con ref provisional (PROV<id>). */
  async crear(tx: LegacyTx, c: CabeceraFacturaNueva): Promise<{ id: number; ref: string }> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('facture_fourn')} (ref, ref_supplier, ref_ext, entity, type, subtype, libelle, fk_soc,
        datec, datef, date_pointoftax, vat_reverse_charge, fk_projet, fk_cond_reglement, fk_mode_reglement,
        fk_account, note_private, note_public, fk_user_author, date_lim_reglement, fk_incoterms,
        location_incoterms, fk_multicurrency, multicurrency_code, multicurrency_tx, fk_facture_source,
        fk_fac_rec_source)
      VALUES ('(PROV)', ${c.refProveedor}, '', ${c.entidad}, ${String(c.tipo ?? 0)}, ${c.subtipo === undefined ? 0 : c.subtipo}, ${c.etiqueta}, ${c.idProveedor},
        ${c.ahora}, ${c.fecha}, NULL, 0, ${c.proyecto}, ${c.condicionPago}, ${c.modoPago},
        ${c.cuenta}, ${c.notaPrivada}, ${c.notaPublica}, ${c.idUsuario}, ${c.vencimiento}, 0,
        '', 0, ${c.moneda}, ${c.tasaMoneda}, ${c.idOrigen ?? null}, NULL)`);
    const id = (r as unknown as { insertId: number }).insertId;
    const ref = `(PROV${id})`;
    await tx.execute(sql`UPDATE ${t('facture_fourn')} SET ref = ${ref} WHERE rowid = ${id}`);
    return { id, ref };
  }

  // ── Notas crédito ───────────────────────────────────────────────────────────────────────

  /** La factura que corrige una nota crédito, bloqueada (con su CIIU, almacén y centro de costos). */
  async facturaOrigenNota(
    tx: LegacyTx,
    id: number,
    entidad: number,
  ): Promise<FacturaOrigenNota | null> {
    const [f] = await filas(
      tx,
      sql`SELECT f.rowid, f.ref, f.ref_supplier, f.type, f.fk_statut, f.fk_soc, f.fk_cond_reglement,
                 f.fk_mode_reglement, f.fk_account, f.fk_projet, f.close_code,
                 CAST(f.total_ht AS DECIMAL(24,8)) AS total_ht,
                 fe.cuenta_cobro, fe.ciiu_aplicado, fe.fk_almacen_compra, fe.fk_centro_costos
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} fe ON fe.fk_object = f.rowid
          WHERE f.rowid = ${id} AND f.entity = ${entidad} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier) ?? '',
      tipo: n(f.type),
      estado: n(f.fk_statut),
      idProveedor: n(f.fk_soc),
      condicionPago: n(f.fk_cond_reglement) || null,
      modoPago: n(f.fk_mode_reglement) || null,
      cuenta: n(f.fk_account) || null,
      proyecto: n(f.fk_projet) || null,
      totalSinIva: texto(f.total_ht) ?? '0',
      cuentaCobro: n(f.cuenta_cobro) === 1,
      ciiu: (texto(f.ciiu_aplicado) ?? '').trim(),
      almacen: texto(f.fk_almacen_compra),
      centroCostos: texto(f.fk_centro_costos),
      codigoCierre: texto(f.close_code),
    };
  }

  /** Líneas de la factura de origen (fetch_lines), en su orden. */
  async lineasOrigenNota(tx: LegacyTx, id: number): Promise<LineaOrigenNota[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, COALESCE(p.label, d.label) AS etiqueta, d.description, d.ref,
                 d.qty, d.tva_tx, d.product_type, d.remise_percent, d.pu_ht,
                 ${FECHA('d.date_start')} AS fecha_inicio, ${FECHA('d.date_end')} AS fecha_fin,
                 d.special_code, d.info_bits, d.total_ht, d.tva, d.total_ttc, d.fk_unit
          FROM ${t('facture_fourn_det')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_facture_fourn = ${id} ORDER BY d.rang, d.rowid`,
    );
    return r.map((l) => ({
      id: n(l.rowid),
      idProducto: n(l.fk_product) || null,
      etiqueta: texto(l.etiqueta),
      descripcion: texto(l.description) ?? '',
      refProveedor: texto(l.ref),
      cantidad: texto(l.qty) ?? '0',
      iva: texto(l.tva_tx) ?? '0',
      tipo: n(l.product_type),
      descuento: texto(l.remise_percent) ?? '0',
      precio: texto(l.pu_ht) ?? '0',
      fechaInicio: texto(l.fecha_inicio),
      fechaFin: texto(l.fecha_fin),
      codigoEspecial: n(l.special_code),
      infoBits: n(l.info_bits),
      totalSinIva: texto(l.total_ht) ?? '0',
      totalIva: texto(l.tva) ?? '0',
      totalConIva: texto(l.total_ttc) ?? '0',
      unidad: n(l.fk_unit) || null,
    }));
  }

  /**
   * Líneas de las notas crédito de una factura que no están abandonadas (borrador, validadas o
   * pagadas; o solo validadas y pagadas), sin la nota \`excluir\`.
   */
  async lineasDeNotas(
    tx: LegacyTx,
    idOrigen: number,
    excluir: number | null,
    soloValidadas = false,
  ) {
    const r = await filas(
      tx,
      sql`SELECT d.fk_product, d.description, d.pu_ht, d.qty, d.total_ht
          FROM ${t('facture_fourn_det')} d
          INNER JOIN ${t('facture_fourn')} nc ON nc.rowid = d.fk_facture_fourn
          WHERE nc.fk_facture_source = ${idOrigen} AND nc.type = 2
            AND nc.fk_statut IN ${soloValidadas ? sql`(1, 2)` : sql`(0, 1, 2)`}
            ${excluir === null ? sql`` : sql`AND nc.rowid <> ${excluir}`}`,
    );
    return r.map((l) => ({
      idProducto: n(l.fk_product) || null,
      descripcion: texto(l.description) ?? '',
      precio: texto(l.pu_ht) ?? '0',
      cantidad: texto(l.qty) ?? '0',
      totalSinIva: texto(l.total_ht) ?? '0',
    }));
  }

  // ── Anular una nota crédito (confirm_canceled) ──────────────────────────────────────────

  /** Egresos que tienen el documento en su detalle (todos, o solo los no anulados). */
  async egresosDelDocumento(tx: LegacyTx, id: number, soloActivos: boolean) {
    const r = await filas(
      tx,
      sql`SELECT ce.rowid, ce.ref FROM ${t('integros_comprobantes_egresos_detail')} ced
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = ced.fk_egreso
          WHERE ced.fk_facture = ${id} ${soloActivos ? sql`AND ce.estado != 20` : sql``}
          GROUP BY ce.rowid, ce.ref ORDER BY ce.rowid`,
    );
    return r.map((f) => ({ id: n(f.rowid), ref: texto(f.ref) ?? '' }));
  }

  /** Pagos de Dolibarr del documento (los cruces que hizo integros). */
  async pagosDolibarr(tx: LegacyTx, id: number) {
    const r = await filas(
      tx,
      sql`SELECT p.rowid, p.ref, ${FECHA('p.datep')} AS fecha, pff.amount
          FROM ${t('paiementfourn_facturefourn')} pff
          INNER JOIN ${t('paiementfourn')} p ON p.rowid = pff.fk_paiementfourn
          WHERE pff.fk_facturefourn = ${id} ORDER BY pff.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      monto: texto(f.amount) ?? '0',
    }));
  }

  /** Desvincula los pagos de Dolibarr del documento (el pago queda) y lo deja sin pagar. */
  async desvincularPagos(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('paiementfourn_facturefourn')} WHERE fk_facturefourn = ${id}`,
    );
    await tx.execute(sql`UPDATE ${t('facture_fourn')} SET paye = 0 WHERE rowid = ${id}`);
  }

  /** Fechas del asiento del documento (como factura y como nota crédito). */
  async fechasAsientoDocumento(tx: LegacyTx, id: number): Promise<string[]> {
    const r = await filas(
      tx,
      sql`SELECT DISTINCT ${FECHA('doc_date')} AS fecha FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type IN ('supplier_invoice', 'credit_note_supplier') AND piece_num = ${id}`,
    );
    return r.map((f) => texto(f.fecha) ?? '').filter((f) => f !== '');
  }

  /**
   * registrarAsientoContrario: el asiento del documento otra vez con débito y crédito cruzados,
   * fecha de hoy y "Anulación: " delante de la descripción.
   */
  async asientoContrario(
    tx: LegacyTx,
    docType: 'supplier_invoice' | 'credit_note_supplier',
    id: number,
    c: { hoy: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      SELECT entity, piece_num, ${c.hoy}, doc_type, doc_ref, fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet,
        detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, subledger_label,
        numero_compte, label_compte, LEFT(CONCAT('Anulación: ', COALESCE(label_operation, '')), 255), base,
        credit, debit, montant, CASE sens WHEN 'D' THEN 'C' WHEN 'C' THEN 'D' ELSE sens END,
        date_lim_reglement, ${c.idUsuario}, ${c.ahora}, ${c.ahora}, ${c.idUsuario}, code_journal, journal_label,
        fk_centro_costos, ${c.hoy}
      FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = ${docType} AND piece_num = ${id} ORDER BY rowid`);
  }

  /** FactureFournisseur::setDraft (sin stock): la factura vuelve a borrador. */
  async pasarABorrador(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('facture_fourn')} SET fk_statut = 0 WHERE rowid = ${id}`);
  }

  /** Reabrir: sin motivo de cierre y sin pagar. */
  async limpiarCierre(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn')} SET close_code = NULL, close_note = NULL, paye = 0
      WHERE rowid = ${id}`);
  }

  /** Todas las notas crédito que apuntan a la factura (fk_facture_source). */
  async notasDeFactura(tx: LegacyTx, id: number) {
    const r = await filas(
      tx,
      sql`SELECT rowid, ref, fk_statut, fk_soc FROM ${t('facture_fourn')}
          WHERE fk_facture_source = ${id} AND type = 2 ORDER BY rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: n(f.fk_statut),
      idProveedor: n(f.fk_soc),
    }));
  }

  /** La factura de reemplazo (type 1) que apunta a la factura, si hay. */
  async reemplazoDe(tx: LegacyTx, id: number): Promise<string | null> {
    const [f] = await filas(
      tx,
      sql`SELECT ref FROM ${t('facture_fourn')} WHERE fk_facture_source = ${id} AND type = 1 LIMIT 1`,
    );
    return f ? texto(f.ref) : null;
  }

  /** Estado de cierre y extrafield cuenta_cobro de la factura. */
  async cierreFactura(tx: LegacyTx, id: number) {
    const [f] = await filas(
      tx,
      sql`SELECT f.close_code, f.paye, fe.cuenta_cobro FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} fe ON fe.fk_object = f.rowid WHERE f.rowid = ${id}`,
    );
    return {
      codigoCierre: texto(f?.close_code),
      pagada: n(f?.paye) === 1,
      cuentaCobro: n(f?.cuenta_cobro) === 1,
    };
  }

  /** Fechas del asiento de la factura (solo supplier_invoice). */
  async fechasAsientoFactura(tx: LegacyTx, id: number): Promise<string[]> {
    const r = await filas(
      tx,
      sql`SELECT DISTINCT ${FECHA('doc_date')} AS fecha FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = 'supplier_invoice' AND piece_num = ${id}`,
    );
    return r.map((f) => texto(f.fecha) ?? '').filter((f) => f !== '');
  }

  /** eliminarMovimientoAnterior('supplier_invoice'). */
  async borrarAsientoFactura(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`
      DELETE FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = 'supplier_invoice' AND piece_num = ${id}`);
  }

  /** FactureFournisseur::setCanceled: abandonada con su motivo; suelta los descuentos ligados. */
  async cancelar(tx: LegacyTx, id: number, motivo: string, comentario: string): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn')} SET fk_statut = 3, close_code = ${motivo}
        ${comentario !== '' ? sql`, close_note = ${comentario}` : sql``}
      WHERE rowid = ${id}`);
    await tx.execute(sql`
      UPDATE ${t('societe_remise_except')} SET fk_invoice_supplier = NULL
      WHERE fk_invoice_supplier = ${id}`);
  }

  /** Notas crédito creadas con "Anular" para la factura (integrosAnulacionNCsDeFactura). */
  async notasDeAnulacion(tx: LegacyTx, idFactura: number) {
    const r = await filas(
      tx,
      sql`SELECT f.rowid, f.ref, f.fk_statut FROM ${t('element_element')} ee
          INNER JOIN ${t('facture_fourn')} f ON f.rowid = ee.fk_target
          WHERE ee.sourcetype = 'integros_anulacion' AND ee.fk_source = ${idFactura}
            AND ee.targettype = 'invoice_supplier'`,
    );
    return r.map((f) => ({ id: n(f.rowid), ref: texto(f.ref) ?? '', estado: n(f.fk_statut) }));
  }

  /** add_object_linked('integros_anulacion', factura) desde la nota. */
  async vincularAnulacion(tx: LegacyTx, idFactura: number, idNota: number): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('element_element')} (fk_source, sourcetype, fk_target, targettype)
      VALUES (${idFactura}, 'integros_anulacion', ${idNota}, 'invoice_supplier')`);
  }

  /** Antepone un texto a la nota privada de la factura. */
  async anteponerNotaPrivada(tx: LegacyTx, id: number, texto: string): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn')} SET note_private = CONCAT(${texto}, COALESCE(note_private, ''))
      WHERE rowid = ${id}`);
  }

  /** Líneas de una nota crédito (para su tope). */
  async lineasDeNota(tx: LegacyTx, id: number) {
    const r = await filas(
      tx,
      sql`SELECT fk_product, description, pu_ht, qty, total_ht FROM ${t('facture_fourn_det')}
          WHERE fk_facture_fourn = ${id} AND product_type <> 9`,
    );
    return r.map((l) => ({
      idProducto: n(l.fk_product) || null,
      descripcion: texto(l.description) ?? '',
      precio: texto(l.pu_ht) ?? '0',
      cantidad: texto(l.qty) ?? '0',
      totalSinIva: texto(l.total_ht) ?? '0',
    }));
  }

  /** Extrafields de una línea copiados a la nota con los impuestos adicionales negados y prorrateados. */
  async copiarExtrasLineaNota(
    tx: LegacyTx,
    idOrigen: number,
    idNueva: number,
    factor: string,
  ): Promise<void> {
    const [e] = await filas(
      tx,
      sql`SELECT * FROM ${t('facture_fourn_det_extrafields')} WHERE fk_object = ${idOrigen}`,
    );
    const impuestos = new Set([
      'icui',
      'ibua',
      'icl',
      'adv',
      'impuesto_consumo',
      'otros_impuestos',
    ]);
    // Las retenciones de la línea las recalcula la nota.
    const fuera = new Set([
      'rowid',
      'tms',
      'fk_object',
      'import_key',
      'retefuente',
      'ica',
      'reteiva',
      'ventilation_retefuente',
      'ventilation_reteica',
      'ventilation_reteiva',
    ]);
    const valores = new Map<string, SQL>();
    for (const [c, v] of Object.entries(e ?? {})) {
      if (fuera.has(c) || !/^[a-z0-9_]+$/.test(c)) continue;
      valores.set(
        c,
        impuestos.has(c)
          ? sql`ROUND(-1 * ${texto(v) ?? '0'} * ${factor}, 2)`
          : sql`${v as string | number | null}`,
      );
    }
    for (const c of impuestos) if (!valores.has(c)) valores.set(c, sql`0`);
    const columnas = [...valores.keys()];
    await tx.execute(sql`
      INSERT INTO ${t('facture_fourn_det_extrafields')} (fk_object, ${sql.join(
        columnas.map((c) => sql.identifier(c)),
        sql`, `,
      )})
      VALUES (${idNueva}, ${sql.join(
        columnas.map((c) => valores.get(c)!),
        sql`, `,
      )})`);
  }

  /** add_object_linked('order_supplier', id): el vínculo orden → factura. */
  async vincularOrden(tx: LegacyTx, idOrden: number, idFactura: number): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('element_element')} (fk_source, sourcetype, fk_target, targettype)
      VALUES (${idOrden}, 'order_supplier', ${idFactura}, 'invoice_supplier')`);
  }

  /** SupplierInvoiceLine::insert (desde FactureFournisseur::addline). */
  async insertarLinea(tx: LegacyTx, idFactura: number, l: LineaFacturaGuardar): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('facture_fourn_det')} (fk_facture_fourn, fk_parent_line, label, description, ref, qty,
        vat_src_code, tva_tx, localtax1_tx, localtax2_tx, localtax1_type, localtax2_type,
        fk_product, product_type, remise_percent, fk_remise_except, pu_ht, pu_ttc,
        date_start, date_end, fk_code_ventilation, rang, special_code,
        info_bits, total_ht, tva, total_ttc, total_localtax1, total_localtax2, fk_unit,
        fk_multicurrency, multicurrency_code, multicurrency_subprice, multicurrency_total_ht,
        multicurrency_total_tva, multicurrency_total_ttc)
      VALUES (${idFactura}, NULL, ${l.etiqueta ?? null}, ${l.descripcion}, ${l.refProveedor ?? ''}, ${l.cantidad},
        '', ${l.iva}, 0, 0, '0', '0',
        ${l.idProducto}, ${l.tipo}, ${l.descuento}, NULL, ${l.precio}, ${l.precioConIva},
        ${l.fechaInicio}, ${l.fechaFin}, 0, ${l.rang}, ${l.codigoEspecial},
        ${l.infoBits}, ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva}, 0, 0, ${l.unidad},
        0, ${l.moneda}, ${l.precio}, ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /**
   * update_price: los totales de la cabecera son la suma de las líneas. Con usuario (al crear),
   * también fk_user_modif; las líneas no lo tocan.
   */
  async recalcularTotales(tx: LegacyTx, id: number, idUsuario: number | null): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn')} f
      LEFT JOIN (SELECT fk_facture_fourn, SUM(total_ht) AS ht, SUM(tva) AS tva, SUM(total_ttc) AS ttc,
                   SUM(total_localtax1) AS l1, SUM(total_localtax2) AS l2,
                   SUM(multicurrency_total_ht) AS mht, SUM(multicurrency_total_tva) AS mtva,
                   SUM(multicurrency_total_ttc) AS mttc
                 FROM ${t('facture_fourn_det')} WHERE fk_facture_fourn = ${id}
                 GROUP BY fk_facture_fourn) s ON s.fk_facture_fourn = f.rowid
      SET f.total_ht = COALESCE(s.ht, 0), f.total_tva = COALESCE(s.tva, 0), f.total_ttc = COALESCE(s.ttc, 0),
          f.localtax1 = COALESCE(s.l1, 0), f.localtax2 = COALESCE(s.l2, 0),
          f.multicurrency_total_ht = COALESCE(s.mht, 0), f.multicurrency_total_tva = COALESCE(s.mtva, 0),
          f.multicurrency_total_ttc = COALESCE(s.mttc, 0)
          ${idUsuario === null ? sql`` : sql`, f.fk_user_modif = ${idUsuario}`}
      WHERE f.rowid = ${id}`);
  }

  /**
   * personalized_update_price de integros (al cambiar o quitar una línea): la cabecera guarda la
   * suma de los impuestos adicionales de las líneas (ICUI, IBUA, ICL, ADV, consumo y otros).
   */
  async sumarImpuestosAdicionales(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn_extrafields')} fe
      CROSS JOIN (SELECT COALESCE(SUM(e.icui), 0) AS icui, COALESCE(SUM(e.ibua), 0) AS ibua,
                    COALESCE(SUM(e.icl), 0) AS icl, COALESCE(SUM(e.adv), 0) AS adv,
                    COALESCE(SUM(e.impuesto_consumo), 0) AS consumo,
                    COALESCE(SUM(e.otros_impuestos), 0) AS otros
                  FROM ${t('facture_fourn_det')} d
                  LEFT JOIN ${t('facture_fourn_det_extrafields')} e ON e.fk_object = d.rowid
                  WHERE d.fk_facture_fourn = ${id}) s
      SET fe.icui = s.icui, fe.ibua = s.ibua, fe.icl = s.icl, fe.adv = s.adv,
          fe.impuesto_consumo = s.consumo, fe.otros_impuestos = s.otros
      WHERE fe.fk_object = ${id}`);
  }

  /**
   * insertExtraFields de la ficha de integros al crear: almacén de compra, centro de costos y
   * CIIU aplicado; los demás campos con lo que deja setOptionalsFromPost sin nada enviado.
   */
  async insertarExtras(
    tx: LegacyTx,
    id: number,
    e: {
      almacen: string | null;
      /** undefined: no se escribe (queda el DEFAULT de la columna). */
      centroCostos: string | null | undefined;
      ciiu: string;
      /** Extrafields del formulario de creación: los que no se fijan aquí van en NULL. */
      enFormulario: string[];
      /** Nota de ajuste de un documento soporte: extrafield cuenta_cobro = 1. */
      cuentaCobro?: boolean;
    },
  ): Promise<void> {
    const valores = new Map<string, unknown>([
      ['impuesto_consumo', 0],
      ['retefuente', 0],
      ['flete', 0],
      ['fk_centro_costos', e.centroCostos],
      ['ciiu_aplicado', e.ciiu],
    ]);
    if (e.centroCostos === undefined) valores.delete('fk_centro_costos');
    if (e.almacen !== null) valores.set('fk_almacen_compra', e.almacen);
    if (e.cuentaCobro) valores.set('cuenta_cobro', 1);
    for (const nombre of e.enFormulario) {
      if (/^[a-z0-9_]+$/.test(nombre) && !valores.has(nombre)) valores.set(nombre, null);
    }
    const columnas = [...valores.keys()];
    await tx.execute(sql`
      INSERT INTO ${t('facture_fourn_extrafields')}
        (fk_object, ${sql.join(
          columnas.map((c) => sql.identifier(c)),
          sql`, `,
        )})
      VALUES (${id}, ${sql.join(
        columnas.map((c) => sql`${valores.get(c)}`),
        sql`, `,
      )})`);
  }

  // ── Líneas (etapa 2b) ───────────────────────────────────────────────────────────────────

  async lineaFactura(tx: LegacyTx, idFactura: number, idLinea: number) {
    const [l] = await filas(
      tx,
      sql`SELECT rowid, fk_product, description, ref, qty, pu_ht, remise_percent, tva_tx, product_type,
                 fk_unit, info_bits, rang
          FROM ${t('facture_fourn_det')} WHERE rowid = ${idLinea} AND fk_facture_fourn = ${idFactura}`,
    );
    if (!l) return null;
    return {
      id: n(l.rowid),
      idProducto: n(l.fk_product) || null,
      descripcion: texto(l.description) ?? '',
      refProveedor: texto(l.ref),
      cantidad: texto(l.qty) ?? '0',
      precio: texto(l.pu_ht) ?? '0',
      descuento: texto(l.remise_percent) ?? '0',
      iva: texto(l.tva_tx) ?? '0',
      tipo: n(l.product_type),
      unidad: n(l.fk_unit) || null,
      infoBits: n(l.info_bits),
      rang: n(l.rang),
    };
  }

  async contarLineas(
    tx: LegacyTx,
    idFactura: number,
  ): Promise<{ cantidad: number; rangMax: number }> {
    const [r] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c, COALESCE(MAX(rang), 0) AS m FROM ${t('facture_fourn_det')}
          WHERE fk_facture_fourn = ${idFactura}`,
    );
    return { cantidad: n(r?.c), rangMax: n(r?.m) };
  }

  /**
   * Producto para una línea: su descripción y tipo, la ref. del proveedor (get_buyprice con
   * cantidad -1: la tarifa de mayor cantidad mínima) y el último precio de compra con IVA
   * (precio_unitario_anterior).
   */
  async productoFactura(tx: LegacyTx, idProducto: number, idProveedor: number, entidad: number) {
    const [p] = await filas(
      tx,
      sql`SELECT rowid, ref, label, description, fk_product_type, fk_unit, CAST(tva_tx AS CHAR) AS tva_tx
          FROM ${t('product')} WHERE rowid = ${idProducto} AND entity IN (0, ${entidad})`,
    );
    if (!p) return null;
    const [tarifa] = await filas(
      tx,
      sql`SELECT ref_fourn FROM ${t('product_fournisseur_price')}
          WHERE fk_product = ${idProducto} AND fk_soc = ${idProveedor} AND quantity > 0
          ORDER BY quantity DESC LIMIT 1`,
    );
    const [anterior] = await filas(
      tx,
      sql`SELECT unitprice, tva_tx FROM ${t('product_fournisseur_price')}
          WHERE fk_product = ${idProducto} AND fk_soc = ${idProveedor}
          ORDER BY datec DESC, rowid DESC LIMIT 1`,
    );
    return {
      id: n(p.rowid),
      ref: texto(p.ref) ?? '',
      nombre: texto(p.label) ?? '',
      descripcion: texto(p.description) ?? '',
      tipo: n(p.fk_product_type),
      unidad: n(p.fk_unit) || null,
      refProveedor: texto(tarifa?.ref_fourn),
      precioAnterior: anterior
        ? { precio: texto(anterior.unitprice) ?? '0', iva: texto(anterior.tva_tx) ?? '0' }
        : null,
    };
  }

  /** Lo que mira validarIvaProductoPlantilla (null si el producto no existe). */
  async ivaPlantilla(
    tx: LegacyTx,
    idProducto: number,
    tipoDoc: number,
    clasificacion: number,
  ): Promise<IvaPlantilla | null> {
    const [p] = await filas(
      tx,
      sql`SELECT p.ref, CAST(p.tva_tx AS CHAR) AS tva_tx, cc.porcentaje
          FROM ${t('product')} p
          LEFT JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
          LEFT JOIN ${t('integros_plantillas_contables_cuentas')} pcc ON pcc.fk_plantilla = pe.fk_plantilla_contable
            AND pcc.tipo_doc = ${String(tipoDoc)} AND pcc.tipo_contribuyente = ${clasificacion}
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
            AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 4
          WHERE p.rowid = ${idProducto}
          ORDER BY (cc.porcentaje IS NULL) ASC LIMIT 1`,
    );
    if (!p) return null;
    const [g] = await filas(
      tx,
      sql`SELECT MAX(cc.porcentaje) AS porcentaje FROM ${t('product_extrafields')} pe
          INNER JOIN ${t('integros_plantillas_contables_cuentas')} pcc ON pcc.fk_plantilla = pe.fk_plantilla_contable
          INNER JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
            AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 4
          WHERE pe.fk_object = ${idProducto} AND cc.porcentaje > 0`,
    );
    const [c] = await filas(
      tx,
      sql`SELECT label FROM ${t('c_clasificacion_tributaria')} WHERE rowid = ${clasificacion}`,
    );
    return {
      ref: texto(p.ref) ?? '',
      ivaProducto: texto(p.tva_tx) ?? '0',
      ivaCuenta: texto(p.porcentaje),
      ivaGravada: texto(g?.porcentaje),
      clasificacion: texto(c?.label) ?? `clasificación tributaria ${clasificacion}`,
    };
  }

  /**
   * Fila de extrafields de una línea nueva: los impuestos adicionales y el flete en 0; regalo y tipo
   * de descuento en NULL, como los deja insertExtraFields de Dolibarr (no el valor por defecto 0).
   */
  async insertarExtrasLinea(tx: LegacyTx, idLinea: number): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('facture_fourn_det_extrafields')} (fk_object, icui, ibua, icl, adv,
        impuesto_consumo, otros_impuestos, flete_linea, es_regalo, tipo_descuento)
      VALUES (${idLinea}, 0, 0, 0, 0, 0, 0, 0, NULL, NULL)`);
  }

  /** precio_unitario_anterior de la línea (último precio de compra con IVA). */
  async precioAnterior(tx: LegacyTx, idLinea: number, valor: string): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('facture_fourn_det_extrafields')} (fk_object, precio_unitario_anterior)
      VALUES (${idLinea}, ${valor})
      ON DUPLICATE KEY UPDATE precio_unitario_anterior = ${valor}`);
  }

  /** El ajuste de addline: precio sin IVA con precisión completa y, si se indica, los totales. */
  async ajustarPrecioLinea(
    tx: LegacyTx,
    idLinea: number,
    precio: string,
    totales: { totalSinIva: string; totalIva: string; totalConIva: string } | null,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn_det')} SET pu_ht = ${precio}
        ${
          totales
            ? sql`, total_ht = ${totales.totalSinIva}, tva = ${totales.totalIva},
                  total_ttc = ${totales.totalConIva}, multicurrency_total_ht = ${totales.totalSinIva},
                  multicurrency_total_tva = ${totales.totalIva},
                  multicurrency_total_ttc = ${totales.totalConIva}`
            : sql``
        }
      WHERE rowid = ${idLinea}`);
  }

  /** SupplierInvoiceLine::update (desde updatePersonalizedline2). */
  async actualizarLinea(
    tx: LegacyTx,
    idLinea: number,
    l: {
      descripcion: string;
      cantidad: string;
      precio: string;
      precioConIva: string;
      descuento: string;
      iva: string;
      totalSinIva: string;
      totalIva: string;
      totalConIva: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn_det')} SET description = ${l.descripcion}, pu_ht = ${l.precio},
        pu_ttc = ${l.precioConIva}, qty = ${l.cantidad}, remise_percent = ${l.descuento},
        tva_tx = ${l.iva}, total_ht = ${l.totalSinIva}, tva = ${l.totalIva}, total_ttc = ${l.totalConIva},
        multicurrency_subprice = ${l.precio}, multicurrency_total_ht = ${l.totalSinIva},
        multicurrency_total_tva = ${l.totalIva}, multicurrency_total_ttc = ${l.totalConIva}
      WHERE rowid = ${idLinea}`);
  }

  /**
   * deleteLine + line_order(true): suelta el descuento ligado, borra los extrafields y la línea, y
   * renumera las posiciones 1..n.
   */
  async borrarLinea(tx: LegacyTx, idFactura: number, idLinea: number): Promise<boolean> {
    await tx.execute(sql`
      UPDATE ${t('societe_remise_except')} SET fk_invoice_supplier_line = NULL
      WHERE fk_invoice_supplier_line = ${idLinea}`);
    await tx.execute(
      sql`DELETE FROM ${t('facture_fourn_det_extrafields')} WHERE fk_object = ${idLinea}`,
    );
    const borradas = await afectadas(
      tx,
      sql`DELETE FROM ${t('facture_fourn_det')} WHERE rowid = ${idLinea} AND fk_facture_fourn = ${idFactura}`,
    );
    if (borradas === 0) return false;
    const resto = await filas(
      tx,
      sql`SELECT rowid FROM ${t('facture_fourn_det')}
          WHERE fk_facture_fourn = ${idFactura} AND fk_parent_line IS NULL ORDER BY rang ASC, rowid ASC`,
    );
    let rang = 1;
    for (const f of resto) {
      await tx.execute(
        sql`UPDATE ${t('facture_fourn_det')} SET rang = ${rang++} WHERE rowid = ${n(f.rowid)}`,
      );
    }
    return true;
  }

  /**
   * Líneas de producto de la factura para la grilla por línea: la primera de cada producto que no
   * sea obsequio (los obsequios y las líneas repetidas se cambian en la tabla de la ficha), con su
   * precio neto (con el descuento) a 2 decimales para mostrar.
   */
  async lineasDeProductos(tx: LegacyTx, idFactura: number) {
    const r = await filas(
      tx,
      sql`SELECT fd.rowid, fd.fk_product, CAST(fd.qty AS CHAR) AS qty, CAST(fd.pu_ht AS CHAR) AS pu_ht,
                 CAST(fd.remise_percent AS CHAR) AS remise_percent, CAST(fd.tva_tx AS CHAR) AS tva_tx,
                 fd.description,
                 CAST(ROUND(fd.pu_ht * (1 - COALESCE(fd.remise_percent, 0) / 100), 2) AS CHAR) AS neto
          FROM ${t('facture_fourn_det')} fd
          LEFT JOIN ${t('facture_fourn_det_extrafields')} fde ON fde.fk_object = fd.rowid
          WHERE fd.fk_facture_fourn = ${idFactura} AND fd.fk_product > 0
            AND COALESCE(fde.es_regalo, 0) = 0
          ORDER BY fd.rang, fd.rowid`,
    );
    const vistos = new Set<number>();
    const salida: Array<{
      id: number;
      idProducto: number;
      cantidad: string;
      precio: string;
      descuento: string;
      iva: string;
      descripcion: string;
      precioNeto: string;
    }> = [];
    for (const f of r) {
      const idProducto = n(f.fk_product);
      if (vistos.has(idProducto)) continue;
      vistos.add(idProducto);
      salida.push({
        id: n(f.rowid),
        idProducto,
        cantidad: texto(f.qty) ?? '0',
        precio: texto(f.pu_ht) ?? '0',
        descuento: texto(f.remise_percent) ?? '0',
        iva: texto(f.tva_tx) ?? '0',
        descripcion: texto(f.description) ?? '',
        precioNeto: texto(f.neto) ?? '0',
      });
    }
    return salida;
  }

  /** Línea (categoría de proveedor) con que se creó la factura: columna propia del ERP. */
  async lineaDeFactura(
    tx: LegacyTx,
    idFactura: number,
  ): Promise<{ id: number; nombre: string; codigo: string | null } | null> {
    const [f] = await filas(
      tx,
      sql`SELECT c.rowid, c.label, c.codigo
          FROM ${t('facture_fourn')} f JOIN ${t('categorie')} c ON c.rowid = f.erp_fk_linea
          WHERE f.rowid = ${idFactura}`,
    );
    return f ? { id: n(f.rowid), nombre: texto(f.label) ?? '', codigo: texto(f.codigo) } : null;
  }

  async guardarLineaFactura(tx: LegacyTx, idFactura: number, idLinea: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('facture_fourn')} SET erp_fk_linea = ${idLinea} WHERE rowid = ${idFactura}`,
    );
  }

  /** La línea existe (categoría de proveedor de la empresa) y el proveedor está en ella. */
  async proveedorEnLinea(
    tx: LegacyTx,
    idLinea: number,
    idProveedor: number,
    entidad: number,
  ): Promise<{ existe: boolean; contiene: boolean; nombre: string | null }> {
    const [c] = await filas(
      tx,
      sql`SELECT c.label,
                 EXISTS (SELECT 1 FROM ${t('categorie_fournisseur')} cf
                         WHERE cf.fk_categorie = c.rowid AND cf.fk_soc = ${idProveedor}) AS contiene
          FROM ${t('categorie')} c
          WHERE c.rowid = ${idLinea} AND c.type = 1 AND c.entity IN (0, ${entidad})`,
    );
    return { existe: !!c, contiene: n(c?.contiene) === 1, nombre: texto(c?.label) };
  }

  // ── Cabecera y eliminar ─────────────────────────────────────────────────────────────────

  async bloquear(tx: LegacyTx, id: number, entidad: number): Promise<FacturaBloqueada | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, ref, ref_supplier, fk_statut, type, fk_facture_source, fk_soc, ${FECHA('datef')} AS fecha,
                 ${FECHA('date_lim_reglement')} AS vencimiento, fk_cond_reglement
          FROM ${t('facture_fourn')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier),
      estado: n(f.fk_statut),
      tipo: n(f.type),
      idOrigen: n(f.fk_facture_source) || null,
      idProveedor: n(f.fk_soc),
      fecha: texto(f.fecha),
      vencimiento: texto(f.vencimiento),
      condicionPago: n(f.fk_cond_reglement) || null,
    };
  }

  /** FactureFournisseur::update / setPaymentTerms / setPaymentMethods / setBankAccount / update_note. */
  async actualizarCabecera(
    tx: LegacyTx,
    id: number,
    c: CambiosCabecera,
    idUsuario: number,
  ): Promise<void> {
    const sets: SQL[] = [];
    if (c.refProveedor !== undefined) sets.push(sql`ref_supplier = ${c.refProveedor}`);
    if (c.etiqueta !== undefined) sets.push(sql`libelle = ${c.etiqueta}`);
    if (c.fecha !== undefined) sets.push(sql`datef = ${c.fecha}`);
    if (c.vencimiento !== undefined) sets.push(sql`date_lim_reglement = ${c.vencimiento}`);
    if (c.condicionPago !== undefined) sets.push(sql`fk_cond_reglement = ${c.condicionPago}`);
    if (c.modoPago !== undefined) sets.push(sql`fk_mode_reglement = ${c.modoPago}`);
    if (c.cuenta !== undefined) sets.push(sql`fk_account = ${c.cuenta}`);
    // update_note: la nota vacía queda en NULL.
    if (c.notaPublica !== undefined) sets.push(sql`note_public = ${c.notaPublica || null}`);
    if (c.notaPrivada !== undefined) sets.push(sql`note_private = ${c.notaPrivada || null}`);
    if (sets.length === 0) return;
    sets.push(sql`fk_user_modif = ${idUsuario}`);
    await tx.execute(
      sql`UPDATE ${t('facture_fourn')} SET ${sql.join(sets, sql`, `)} WHERE rowid = ${id}`,
    );
  }

  /**
   * confirm_delete de la ficha de integros: libera la remisión de entrada, borra el asiento
   * (un borrador no debería tenerlo) y FactureFournisseur::delete (categorías, descuentos, líneas,
   * campos adicionales, vínculos y la factura). Todo en la misma transacción.
   */
  async borrar(tx: LegacyTx, id: number): Promise<boolean> {
    await tx.execute(sql`
      UPDATE ${t('integros_remision_fourn')} SET fk_statut = 1, fk_facture_fourn = NULL
      WHERE fk_facture_fourn = ${id}`);
    await tx.execute(sql`
      DELETE FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = 'supplier_invoice' AND piece_num = ${id}`);
    await tx.execute(
      sql`DELETE FROM ${t('categorie_supplier_invoice')} WHERE fk_supplier_invoice = ${id}`,
    );
    await tx.execute(sql`
      DELETE FROM ${t('societe_remise_except')}
      WHERE fk_invoice_supplier_source = ${id} AND fk_invoice_supplier_line IS NULL`);
    await tx.execute(sql`
      UPDATE ${t('societe_remise_except')} SET fk_invoice_supplier = NULL, fk_invoice_supplier_line = NULL
      WHERE fk_invoice_supplier_line IN (SELECT rowid FROM ${t('facture_fourn_det')} WHERE fk_facture_fourn = ${id})`);
    await tx.execute(sql`
      DELETE FROM ${t('facture_fourn_det_extrafields')}
      WHERE fk_object IN (SELECT rowid FROM ${t('facture_fourn_det')} WHERE fk_facture_fourn = ${id})`);
    await tx.execute(sql`DELETE FROM ${t('facture_fourn_det')} WHERE fk_facture_fourn = ${id}`);
    const borradas = await afectadas(
      tx,
      sql`DELETE FROM ${t('facture_fourn')} WHERE rowid = ${id}`,
    );
    await tx.execute(sql`
      DELETE FROM ${t('element_element')}
      WHERE (sourcetype = 'invoice_supplier' AND fk_source = ${id})
         OR (targettype = 'invoice_supplier' AND fk_target = ${id})`);
    await tx.execute(sql`DELETE FROM ${t('facture_fourn_extrafields')} WHERE fk_object = ${id}`);
    return borradas > 0;
  }

  // ── Agenda y auditoría ──────────────────────────────────────────────────────────────────

  /** ActionComm::create de un evento automático (AC_OTH_AUTO) asignado a quien lo hizo. */
  async registrarEvento(tx: LegacyTx, e: EventoFactura): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec, fk_user_author,
        fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority, visibility, fulldayevent,
        percent, location, durationp, label, note, event_paid, status, fk_element, elementtype)
      SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora}, ${e.idUsuario},
        ${e.idUsuario}, ${e.idTercero}, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
        ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idFactura}, 'invoice_supplier'
      FROM ${t('c_actioncomm')} ca WHERE ca.code = 'AC_OTH_AUTO'`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    if (!idEvento) return 0;
    if (e.correo) {
      await tx.execute(
        sql`UPDATE ${t('actioncomm')} SET email_from = ${e.correo.de}, email_to = ${e.correo.para},
              email_subject = ${e.correo.asunto.slice(0, 255)} WHERE id = ${idEvento}`,
      );
    }
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, answer_status,
        mandatory, transparency)
      VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`);
    return idEvento;
  }

  /** integrosAuditoriaAgregar('facturas_proveedor', 'invoice_supplier', …) desde la pestaña Factura. */
  async registrarAuditoria(
    tx: LegacyTx,
    a: { idFactura: number; idEvento: number; idUsuario: number; ahora: string; cambios: string },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('facturas_proveedor', '/fourn/facture/card.php', 'invoice_supplier', ${a.idFactura},
        ${a.idEvento || null}, ${a.idUsuario}, ${a.ahora}, ${a.cambios})`);
  }

  // ── Foto de la factura (auditoría) ──────────────────────────────────────────────────────

  /** Campos adicionales de la factura y de sus líneas (ExtraFields, por posición). */
  async definicionesExtras(
    tx: LegacyTx,
    entidad: number,
  ): Promise<{
    cabecera: DefinicionExtra[];
    linea: DefinicionExtra[];
    listas: Map<string, string>;
  }> {
    // La consulta de ExtraFields::fetch_name_optionals_label tal cual (columnas, filtro y ORDER BY
    // pos sin desempate): los campos con la misma posición salen en el orden en que MySQL los
    // devuelve, que es el de la auditoría de integros.
    const consulta = (elemento: string) =>
      filas(
        tx,
        sql`SELECT rowid, name, label, type, size, elementtype, fieldunique, fieldrequired, param, pos,
              alwayseditable, emptyonclone, perms, langs, list, printable, showintooltip, totalizable,
              fielddefault, fieldcomputed, entity, enabled, help, aiprompt, css, cssview, csslist,
              personal_data
            FROM ${t('extrafields')} WHERE elementtype = ${elemento} ORDER BY pos`,
      );
    const entidades = ['0', String(entidad)];
    const r = [
      ...(await consulta('facture_fourn')),
      ...(await consulta('facture_fourn_det')),
    ].filter((f) => entidades.includes(String(texto(f.entity) ?? '')));
    const def = (f: Fila): DefinicionExtra => ({
      nombre: texto(f.name) ?? '',
      etiqueta: texto(f.label) ?? '',
      tipo: texto(f.type) ?? '',
      visible: !['', '0'].includes((texto(f.list) ?? '').trim()),
      calculado: !!texto(f.fieldcomputed),
    });
    // Listas sellist: el primer "tabla:etiqueta:clave" de su param (serializado por PHP).
    const listas = new Map<string, string>();
    for (const f of r) {
      if (texto(f.type) !== 'sellist') continue;
      const m = /s:\d+:"([a-z_0-9]+:[^"]*)"/.exec(texto(f.param) ?? '');
      if (m) listas.set(`${texto(f.elementtype)}.${texto(f.name)}`, m[1]);
    }
    return {
      cabecera: r.filter((f) => texto(f.elementtype) === 'facture_fourn').map(def),
      linea: r.filter((f) => texto(f.elementtype) === 'facture_fourn_det').map(def),
      listas,
    };
  }

  private async filaExtra(
    tx: LegacyTx,
    tabla: 'facture_fourn_extrafields' | 'facture_fourn_det_extrafields',
    id: number,
    listas: Map<string, string>,
  ): Promise<FilaExtra | null> {
    const [f] = await filas(tx, sql`SELECT * FROM ${t(tabla)} WHERE fk_object = ${id}`);
    if (!f) return null;
    const valores: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) valores[k] = texto(v) ?? (v === '' ? '' : null);
    const etiquetas: Record<string, string> = {};
    const elemento = tabla === 'facture_fourn_extrafields' ? 'facture_fourn' : 'facture_fourn_det';
    for (const [clave, lista] of listas) {
      const [el, campo = ''] = clave.split('.');
      if (el !== elemento || !(n(valores[campo]) > 0)) continue;
      const [tablaLista = '', etiqueta = '', llave = 'rowid'] = lista.split(':');
      // Solo nombres de tabla y columna simples (vienen de la configuración de Dolibarr).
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

  /** Todo lo que integrosFacturaTabsFoto('proveedor') mira (null si la factura no existe). */
  async datosFoto(
    tx: LegacyTx,
    id: number,
    listas: Map<string, string>,
  ): Promise<DatosFotoFactura | null> {
    const [f] = await filas(
      tx,
      sql`SELECT f.*, ${FECHA('f.datef')} AS fecha, ${FECHA('f.date_lim_reglement')} AS vencimiento,
                 s.nom AS proveedor, cpt.libelle AS condicion, cp.libelle AS modo, ba.label AS cuenta,
                 IF(pj.rowid IS NULL, NULL, CONCAT(pj.ref, ' - ', pj.title)) AS proyecto,
                 fo.ref AS origen, inc.code AS incoterm, tm.label AS transporte
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          LEFT JOIN ${t('c_payment_term')} cpt ON cpt.rowid = f.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = f.fk_mode_reglement
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = f.fk_account
          LEFT JOIN ${t('projet')} pj ON pj.rowid = f.fk_projet
          LEFT JOIN ${t('facture_fourn')} fo ON fo.rowid = f.fk_facture_source
          LEFT JOIN ${t('c_incoterms')} inc ON inc.rowid = f.fk_incoterms
          LEFT JOIN ${t('c_transport_mode')} tm ON tm.rowid = f.fk_transport_mode
          WHERE f.rowid = ${id}`,
    );
    if (!f) return null;
    const lineas = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, d.description, d.qty, d.pu_ht, d.remise_percent, d.tva_tx, d.total_ht,
                 d.total_ttc, p.ref AS prod_ref, p.label AS prod_label
          FROM ${t('facture_fourn_det')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_facture_fourn = ${id} ORDER BY d.rang, d.rowid`,
    );
    const pagos = await filas(
      tx,
      sql`SELECT p.rowid, p.ref, ${FECHA('p.datep')} AS fecha, pf.amount, c.libelle AS modo
          FROM ${t('paiementfourn_facturefourn')} pf
          JOIN ${t('paiementfourn')} p ON p.rowid = pf.fk_paiementfourn
          LEFT JOIN ${t('c_paiement')} c ON c.id = p.fk_paiement
          WHERE pf.fk_facturefourn = ${id}`,
    );
    const descuentos = await filas(
      tx,
      sql`SELECT rowid, amount_ttc, description, fk_invoice_supplier AS aplicado
          FROM ${t('societe_remise_except')}
          WHERE fk_invoice_supplier = ${id} OR fk_invoice_supplier_source = ${id}`,
    );
    const stock = await filas(
      tx,
      sql`SELECT m.rowid, m.value, m.batch, p.ref AS prod, e.ref AS bodega
          FROM ${t('stock_mouvement')} m
          LEFT JOIN ${t('product')} p ON p.rowid = m.fk_product
          LEFT JOIN ${t('entrepot')} e ON e.rowid = m.fk_entrepot
          WHERE m.fk_origin = ${id} AND m.origintype = 'invoice_supplier'`,
    );
    const notas = await filas(
      tx,
      sql`SELECT rowid, ref, total_ttc FROM ${t('facture_fourn')} WHERE fk_facture_source = ${id} AND type = 2`,
    );
    const vinculos = await filas(
      tx,
      sql`SELECT rowid, fk_source, sourcetype, fk_target, targettype FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'invoice_supplier')
             OR (fk_target = ${id} AND targettype = 'invoice_supplier')`,
    );
    const correos = await filas(
      tx,
      sql`SELECT id, ${FECHA_HORA('datep')} AS fecha, email_to, email_tocc, email_subject
          FROM ${t('actioncomm')}
          WHERE fk_element = ${id} AND elementtype = 'invoice_supplier' AND code = 'AC_BILL_SUPPLIER_SENTBYMAIL'`,
    );
    const enlaces = await filas(
      tx,
      sql`SELECT rowid, url, label FROM ${t('links')} WHERE objecttype = 'invoice_supplier' AND objectid = ${id}`,
    );
    const extrasLineas = new Map<number, FilaExtra | null>();
    for (const l of lineas) {
      extrasLineas.set(
        n(l.rowid),
        await this.filaExtra(tx, 'facture_fourn_det_extrafields', n(l.rowid), listas),
      );
    }
    return {
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier),
      etiqueta: texto(f.libelle),
      proveedor: texto(f.proveedor) ?? '',
      tipo: n(f.type),
      estado: n(f.fk_statut),
      pagada: n(f.paye) === 1,
      codigoCierre: texto(f.close_code),
      notaCierre: texto(f.close_note),
      fecha: texto(f.fecha),
      vencimiento: texto(f.vencimiento),
      condicionPago: n(f.fk_cond_reglement) > 0 ? (texto(f.condicion) ?? '') : '',
      modoPago: n(f.fk_mode_reglement) > 0 ? (texto(f.modo) ?? '') : '',
      cuenta: n(f.fk_account) > 0 ? (texto(f.cuenta) ?? '') : '',
      proyecto: n(f.fk_projet) > 0 ? (texto(f.proyecto) ?? '') : '',
      facturaOrigen: n(f.fk_facture_source) > 0 ? (texto(f.origen) ?? '') : '',
      autoliquidacionIva: n(f.vat_reverse_charge) === 1,
      incoterms:
        `${n(f.fk_incoterms) > 0 ? (texto(f.incoterm) ?? '') : ''} ${texto(f.location_incoterms) ?? ''}`.trim(),
      modoTransporte: n(f.fk_transport_mode) > 0 ? (texto(f.transporte) ?? '') : '',
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      modeloPdf: texto(f.model_pdf),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      totalSinIva: texto(f.total_ht),
      totalIva: texto(f.total_tva),
      totalConIva: texto(f.total_ttc),
      extras: await this.filaExtra(tx, 'facture_fourn_extrafields', id, listas),
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        rang: n(l.rang),
        refProducto: texto(l.prod_ref),
        nombreProducto: texto(l.prod_label),
        descripcion: texto(l.description),
        cantidad: texto(l.qty),
        precio: texto(l.pu_ht),
        descuento: texto(l.remise_percent),
        iva: texto(l.tva_tx),
        totalSinIva: texto(l.total_ht),
        totalConIva: texto(l.total_ttc),
        extras: extrasLineas.get(n(l.rowid)) ?? null,
      })),
      pagos: pagos.map((p) => ({
        id: n(p.rowid),
        ref: texto(p.ref) ?? '',
        fecha: texto(p.fecha),
        monto: texto(p.amount) ?? '0',
        modo: texto(p.modo),
      })),
      descuentos: descuentos.map((d) => ({
        id: n(d.rowid),
        monto: texto(d.amount_ttc) ?? '0',
        descripcion: texto(d.description),
        aplicado: n(d.aplicado) === id,
      })),
      movimientosStock: stock.map((m) => ({
        id: n(m.rowid),
        producto: texto(m.prod),
        bodega: texto(m.bodega),
        valor: texto(m.value) ?? '0',
        lote: texto(m.batch),
      })),
      notasCredito: notas.map((o) => ({
        id: n(o.rowid),
        ref: texto(o.ref) ?? '',
        total: texto(o.total_ttc) ?? '0',
      })),
      vinculos: vinculos.map((v) => {
        const esOrigen = n(v.fk_source) === id && texto(v.sourcetype) === 'invoice_supplier';
        return {
          id: n(v.rowid),
          texto: esOrigen
            ? `${texto(v.targettype) ?? ''} #${n(v.fk_target)}`
            : `${texto(v.sourcetype) ?? ''} #${n(v.fk_source)}`,
        };
      }),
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
}
