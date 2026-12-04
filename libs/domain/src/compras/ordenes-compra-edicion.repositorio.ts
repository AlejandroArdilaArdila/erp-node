import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function afectadas(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { affectedRows: number }).affectedRows;
}

/** Orden bloqueada para cambiarla (FOR UPDATE). */
export interface OrdenBloqueada {
  id: number;
  ref: string;
  estado: number;
  idTercero: number;
  totalSinIva: string;
  idAprobo: number | null;
  idAprobo2: number | null;
}

export interface ProveedorOrden {
  id: number;
  nombre: string;
  /** Condición y modo de pago del proveedor (para proponerlos al crear). */
  condicionPago: number | null;
  modoPago: number | null;
}

/** Producto para una línea, con la tarifa del proveedor que aplica a la cantidad (si hay). */
export interface ProductoLinea {
  id: number;
  ref: string;
  nombre: string;
  tipo: number;
  seCompra: boolean;
  unidad: number | null;
  ivaProducto: string;
  tarifa: {
    precio: string;
    descuento: string;
    iva: string | null;
    refProveedor: string | null;
  } | null;
}

export interface DatosCabecera {
  refProveedor: string | null;
  entrega: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string | null;
  notaPrivada: string | null;
}

export interface LineaGuardar {
  idProducto: number;
  tipo: number;
  refProveedor: string | null;
  descripcion: string;
  cantidad: string;
  descuento: string;
  iva: string;
  precioSinIva: string;
  precioConIva: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  unidad: number | null;
  moneda: string;
}

/** Línea guardada, para recalcular los totales y para el historial. */
export interface LineaOrden {
  id: number;
  idProducto: number | null;
  ref: string | null;
  cantidad: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  seCompra: boolean;
}

export interface EventoAgenda {
  codigo: string;
  etiqueta: string;
  nota: string;
  idOrden: number;
  /** null: sin tercero (el evento de auditoría de integros no lo lleva). */
  idTercero: number | null;
  idUsuario: number;
  entidad: number;
  ahora: string;
  /** Detalle para el historial de cambios de integros (llx_integros_auditoria_cambios). */
  cambios?: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
}

/**
 * Escritura de órdenes de compra (llx_commande_fournisseur y su detalle), como
 * CommandeFournisseur de Dolibarr 24: create, addline/updateline/deleteLine con update_price,
 * valid, approve, refuse, setStatus y delete. Todo dentro de la transacción de quien llama.
 */
@Injectable()
export class OrdenesCompraEdicionRepositorio {
  async bloquear(tx: LegacyTx, id: number, entidad: number): Promise<OrdenBloqueada | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, ref, fk_statut, fk_soc, CAST(total_ht AS DECIMAL(24,8)) AS total_ht,
                 fk_user_approve, fk_user_approve2
          FROM ${t('commande_fournisseur')} WHERE rowid = ${id} AND entity IN (0, ${entidad}) FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: n(f.fk_statut),
      idTercero: n(f.fk_soc),
      totalSinIva: texto(f.total_ht) ?? '0',
      idAprobo: n(f.fk_user_approve) || null,
      idAprobo2: n(f.fk_user_approve2) || null,
    };
  }

  /**
   * El tercero si es un proveedor activo de la empresa y, sin societe.client.voir (`comercial`),
   * si el usuario es su comercial.
   */
  async proveedor(
    tx: LegacyTx,
    id: number,
    entidad: number,
    comercial: number | null,
  ): Promise<ProveedorOrden | null> {
    const delComercial =
      comercial === null
        ? sql`1 = 1`
        : sql`EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${comercial})`;
    const [f] = await filas(
      tx,
      sql`SELECT s.rowid, s.nom, s.cond_reglement_supplier, s.mode_reglement_supplier
          FROM ${t('societe')} s
          WHERE s.rowid = ${id} AND s.fournisseur = 1 AND s.status = 1 AND s.entity IN (0, ${entidad})
            AND ${delComercial}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      condicionPago: n(f.cond_reglement_supplier) || null,
      modoPago: n(f.mode_reglement_supplier) || null,
    };
  }

  async condicionPagoExiste(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (
        await filas(
          tx,
          sql`SELECT 1 FROM ${t('c_payment_term')} WHERE rowid = ${id} AND active = 1`,
        )
      ).length > 0
    );
  }

  async modoPagoExiste(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (await filas(tx, sql`SELECT 1 FROM ${t('c_paiement')} WHERE id = ${id} AND active = 1`))
        .length > 0
    );
  }

  /**
   * Producto y la tarifa del proveedor para la cantidad (Product::get_buyprice): la de mayor
   * cantidad mínima que no pase de lo pedido; a igual cantidad, la más barata.
   */
  async productoParaLinea(
    tx: LegacyTx,
    idProducto: number,
    idProveedor: number,
    cantidad: string,
    entidad: number,
  ): Promise<ProductoLinea | null> {
    const [p] = await filas(
      tx,
      sql`SELECT rowid, ref, label, fk_product_type, tobuy, fk_unit, CAST(tva_tx AS CHAR) AS tva_tx
          FROM ${t('product')} WHERE rowid = ${idProducto} AND entity IN (0, ${entidad})`,
    );
    if (!p) return null;
    const [tarifa] = await filas(
      tx,
      sql`SELECT CAST(unitprice AS DECIMAL(24,8)) AS precio, CAST(COALESCE(remise_percent, 0) AS CHAR) AS descuento,
                 CAST(tva_tx AS CHAR) AS iva, ref_fourn
          FROM ${t('product_fournisseur_price')}
          WHERE fk_product = ${idProducto} AND fk_soc = ${idProveedor} AND entity IN (0, ${entidad})
            AND COALESCE(status, 1) = 1 AND quantity <= CAST(${cantidad} AS DECIMAL(24,8))
          ORDER BY quantity DESC, unitprice ASC, rowid DESC LIMIT 1`,
    );
    return {
      id: n(p.rowid),
      ref: texto(p.ref) ?? '',
      nombre: texto(p.label) ?? '',
      tipo: n(p.fk_product_type),
      seCompra: n(p.tobuy) === 1,
      unidad: n(p.fk_unit) || null,
      ivaProducto: texto(p.tva_tx) ?? '0',
      tarifa: tarifa
        ? {
            precio: texto(tarifa.precio) ?? '0',
            descuento: texto(tarifa.descuento) ?? '0',
            iva: texto(tarifa.iva),
            refProveedor: texto(tarifa.ref_fourn),
          }
        : null,
    };
  }

  /** CommandeFournisseur::create: la orden en borrador con ref provisional (PROV<id>). */
  async crear(
    tx: LegacyTx,
    a: DatosCabecera & {
      idProveedor: number;
      entidad: number;
      idUsuario: number;
      ahora: string;
      modeloPdf: string;
      moneda: string;
    },
  ): Promise<{ id: number; ref: string }> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('commande_fournisseur')} (ref, ref_supplier, note_private, note_public, entity,
        fk_soc, fk_projet, date_creation, date_livraison, fk_user_author, fk_statut, source, model_pdf,
        fk_mode_reglement, fk_cond_reglement, fk_incoterms, location_incoterms, fk_multicurrency,
        multicurrency_code, multicurrency_tx)
      VALUES ('(PROV)', ${a.refProveedor}, ${a.notaPrivada ?? ''}, ${a.notaPublica ?? ''}, ${a.entidad},
        ${a.idProveedor}, NULL, ${a.ahora}, ${a.entrega}, ${a.idUsuario}, 0, 0, ${a.modeloPdf},
        ${a.modoPago}, ${a.condicionPago}, 0, '', 0, ${a.moneda}, 1)`);
    const id = (r as unknown as { insertId: number }).insertId;
    const ref = `(PROV${id})`;
    await tx.execute(sql`UPDATE ${t('commande_fournisseur')} SET ref = ${ref} WHERE rowid = ${id}`);
    return { id, ref };
  }

  /** Extrafields de integros: almacén de compra, almacén destino y centro de costos. */
  async guardarAlmacen(tx: LegacyTx, id: number, almacen: number | null): Promise<void> {
    const valor = almacen ? String(almacen) : '0';
    await tx.execute(sql`
      INSERT INTO ${t('commande_fournisseur_extrafields')} (fk_object, fk_almacen_compra, fk_almacen_destino)
      VALUES (${id}, ${valor}, ${valor})
      ON DUPLICATE KEY UPDATE fk_almacen_compra = VALUES(fk_almacen_compra),
        fk_almacen_destino = VALUES(fk_almacen_destino)`);
  }

  async almacenDe(tx: LegacyTx, id: number): Promise<number | null> {
    const [f] = await filas(
      tx,
      sql`SELECT fk_almacen_compra FROM ${t('commande_fournisseur_extrafields')} WHERE fk_object = ${id}`,
    );
    return n(f?.fk_almacen_compra) || null;
  }

  /** Cabecera actual, para el historial de cambios. */
  async cabecera(tx: LegacyTx, id: number): Promise<DatosCabecera> {
    const [f] = await filas(
      tx,
      sql`SELECT ref_supplier, DATE_FORMAT(date_livraison, '%Y-%m-%d') AS entrega, fk_cond_reglement,
                 fk_mode_reglement, note_public, note_private
          FROM ${t('commande_fournisseur')} WHERE rowid = ${id}`,
    );
    return {
      refProveedor: texto(f?.ref_supplier),
      entrega: texto(f?.entrega),
      condicionPago: n(f?.fk_cond_reglement) || null,
      modoPago: n(f?.fk_mode_reglement) || null,
      notaPublica: texto(f?.note_public),
      notaPrivada: texto(f?.note_private),
    };
  }

  async actualizarCabecera(
    tx: LegacyTx,
    id: number,
    c: Partial<DatosCabecera>,
    idUsuario: number,
  ): Promise<void> {
    const partes: SQL[] = [sql`fk_user_modif = ${idUsuario}`];
    if ('refProveedor' in c) partes.push(sql`ref_supplier = ${c.refProveedor ?? null}`);
    if ('entrega' in c) partes.push(sql`date_livraison = ${c.entrega ?? null}`);
    if ('condicionPago' in c) partes.push(sql`fk_cond_reglement = ${c.condicionPago ?? null}`);
    if ('modoPago' in c) partes.push(sql`fk_mode_reglement = ${c.modoPago ?? null}`);
    if ('notaPublica' in c) partes.push(sql`note_public = ${c.notaPublica ?? ''}`);
    if ('notaPrivada' in c) partes.push(sql`note_private = ${c.notaPrivada ?? ''}`);
    await tx.execute(
      sql`UPDATE ${t('commande_fournisseur')} SET ${sql.join(partes, sql`, `)} WHERE rowid = ${id}`,
    );
  }

  async lineas(tx: LegacyTx, id: number): Promise<LineaOrden[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, p.ref, CAST(d.qty AS CHAR) AS qty,
                 CAST(d.total_ht AS DECIMAL(24,8)) AS total_ht, CAST(d.total_tva AS DECIMAL(24,8)) AS total_tva,
                 CAST(d.total_ttc AS DECIMAL(24,8)) AS total_ttc, COALESCE(p.tobuy, 1) AS tobuy
          FROM ${t('commande_fournisseurdet')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ORDER BY d.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      ref: texto(f.ref),
      cantidad: texto(f.qty) ?? '0',
      totalSinIva: texto(f.total_ht) ?? '0',
      totalIva: texto(f.total_tva) ?? '0',
      totalConIva: texto(f.total_ttc) ?? '0',
      seCompra: n(f.fk_product) === 0 || n(f.tobuy) === 1,
    }));
  }

  /** CommandeFournisseurLigne::insert, al final de la orden (rang = máximo + 1). */
  async insertarLinea(tx: LegacyTx, idOrden: number, l: LineaGuardar): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('commande_fournisseurdet')} (fk_commande, fk_parent_line, fk_product, ref, label,
        description, vat_src_code, tva_tx, localtax1_tx, localtax1_type, localtax2_tx, localtax2_type,
        qty, remise_percent, subprice, subprice_ttc, total_ht, total_tva, total_localtax1,
        total_localtax2, total_ttc, product_type, info_bits, special_code, rang, fk_unit,
        fk_multicurrency, multicurrency_code, multicurrency_subprice, multicurrency_subprice_ttc,
        multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
      SELECT ${idOrden}, NULL, ${l.idProducto}, ${l.refProveedor ?? ''}, '', ${l.descripcion}, '',
        ${l.iva}, 0, '0', 0, '0', ${l.cantidad}, ${l.descuento}, ${l.precioSinIva}, ${l.precioConIva},
        ${l.totalSinIva}, ${l.totalIva}, 0, 0, ${l.totalConIva}, ${l.tipo}, 0, 0,
        COALESCE(MAX(d.rang), 0) + 1, ${l.unidad}, NULL, ${l.moneda}, ${l.precioSinIva}, ${l.precioConIva},
        ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva}
      FROM ${t('commande_fournisseurdet')} d WHERE d.fk_commande = ${idOrden}`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** CommandeFournisseurLigne::update (el producto de la línea no cambia, como en Dolibarr). */
  async actualizarLinea(
    tx: LegacyTx,
    idOrden: number,
    idLinea: number,
    l: Omit<LineaGuardar, 'idProducto' | 'tipo' | 'unidad' | 'moneda'>,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseurdet')} SET ref = ${l.refProveedor ?? ''},
              localtax1_type = '', localtax2_type = '',
              description = ${l.descripcion}, tva_tx = ${l.iva}, qty = ${l.cantidad},
              remise_percent = ${l.descuento}, subprice = ${l.precioSinIva}, subprice_ttc = ${l.precioConIva},
              total_ht = ${l.totalSinIva}, total_tva = ${l.totalIva}, total_ttc = ${l.totalConIva},
              multicurrency_subprice = ${l.precioSinIva}, multicurrency_subprice_ttc = ${l.precioConIva},
              multicurrency_total_ht = ${l.totalSinIva}, multicurrency_total_tva = ${l.totalIva},
              multicurrency_total_ttc = ${l.totalConIva}
            WHERE rowid = ${idLinea} AND fk_commande = ${idOrden}`,
      )) > 0
    );
  }

  /** Línea de la orden con lo que hace falta para editarla. */
  async linea(tx: LegacyTx, idOrden: number, idLinea: number) {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, fk_product, ref, description, CAST(qty AS CHAR) AS qty,
                 CAST(subprice AS DECIMAL(24,8)) AS subprice, CAST(remise_percent AS CHAR) AS descuento,
                 CAST(tva_tx AS CHAR) AS iva
          FROM ${t('commande_fournisseurdet')} WHERE rowid = ${idLinea} AND fk_commande = ${idOrden}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      refProveedor: texto(f.ref),
      descripcion: texto(f.description) ?? '',
      cantidad: texto(f.qty) ?? '0',
      precioSinIva: texto(f.subprice) ?? '0',
      descuento: texto(f.descuento) ?? '0',
      iva: texto(f.iva) ?? '0',
    };
  }

  /** CommandeFournisseurLigne::delete (con sus extrafields y el vínculo de la orden de venta). */
  async borrarLinea(tx: LegacyTx, idOrden: number, idLinea: number): Promise<boolean> {
    await tx.execute(
      sql`UPDATE ${t('commandedet')} SET fk_commandefourndet = NULL WHERE fk_commandefourndet = ${idLinea}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('commande_fournisseurdet_extrafields')} WHERE fk_object = ${idLinea}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('integros_precommande_compra_link')} WHERE fk_commande_fournisseurdet = ${idLinea}`,
    );
    return (
      (await afectadas(
        tx,
        sql`DELETE FROM ${t('commande_fournisseurdet')} WHERE rowid = ${idLinea} AND fk_commande = ${idOrden}`,
      )) > 0
    );
  }

  /** Línea (categoría de proveedor) y descuento global informativo: columnas propias del ERP. */
  async datosErp(
    tx: LegacyTx,
    id: number,
  ): Promise<{ idLinea: number | null; descuentoGlobal: string | null }> {
    const [f] = await filas(
      tx,
      sql`SELECT erp_fk_linea, CAST(erp_descuento_global AS CHAR) AS descuento
          FROM ${t('commande_fournisseur')} WHERE rowid = ${id}`,
    );
    return { idLinea: n(f?.erp_fk_linea) || null, descuentoGlobal: texto(f?.descuento) };
  }

  async guardarDatosErp(
    tx: LegacyTx,
    id: number,
    d: { idLinea?: number | null; descuentoGlobal?: string | null },
  ): Promise<void> {
    const partes: SQL[] = [];
    if ('idLinea' in d) partes.push(sql`erp_fk_linea = ${d.idLinea ?? null}`);
    if ('descuentoGlobal' in d)
      partes.push(sql`erp_descuento_global = ${d.descuentoGlobal ?? null}`);
    if (!partes.length) return;
    await tx.execute(
      sql`UPDATE ${t('commande_fournisseur')} SET ${sql.join(partes, sql`, `)} WHERE rowid = ${id}`,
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

  /** Recepciones de la línea (no se borra una línea ya recibida). */
  async recibidoDeLinea(tx: LegacyTx, idLinea: number): Promise<boolean> {
    return (
      (
        await filas(
          tx,
          sql`SELECT 1 FROM ${t('receptiondet_batch')} WHERE fk_elementdet = ${idLinea}
                AND (element_type IS NULL OR element_type IN ('', 'supplier_order', 'order_supplier')) LIMIT 1`,
        )
      ).length > 0
    );
  }

  /** Renumera rang 1..n en el orden actual (line_order de Dolibarr). */
  async renumerarLineas(tx: LegacyTx, idOrden: number): Promise<void> {
    await tx.execute(sql`SET @rang := 0`);
    await tx.execute(
      sql`UPDATE ${t('commande_fournisseurdet')} SET rang = (@rang := @rang + 1)
          WHERE fk_commande = ${idOrden} ORDER BY rang, rowid`,
    );
  }

  /** update_price: totales de la cabecera = suma de las líneas (redondeo por defecto de Dolibarr). */
  async guardarTotales(
    tx: LegacyTx,
    id: number,
    tot: { sinIva: string; iva: string; conIva: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('commande_fournisseur')} SET total_ht = ${tot.sinIva}, total_tva = ${tot.iva},
        total_ttc = ${tot.conIva}, localtax1 = 0, localtax2 = 0, multicurrency_total_ht = ${tot.sinIva},
        multicurrency_total_tva = ${tot.iva}, multicurrency_total_ttc = ${tot.conIva}
      WHERE rowid = ${id}`);
  }

  /**
   * Siguiente ref de mod_commande_fournisseur_muguet: <prefijo><aamm>-<consecutivo de 4>, con el
   * consecutivo global (no se reinicia cada mes). Se llama con el candado de numeración tomado.
   */
  async siguienteRef(
    tx: LegacyTx,
    prefijo: string,
    aamm: string,
    entidad: number,
  ): Promise<string> {
    const desde = prefijo.length + 6;
    const [f] = await filas(
      tx,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${desde}) AS SIGNED)) AS maximo
          FROM ${t('commande_fournisseur')}
          WHERE ref LIKE ${`${prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}____-%`} AND entity = ${entidad}`,
    );
    const siguiente = n(f?.maximo) + 1;
    const numero = siguiente > 9999 ? String(siguiente) : String(siguiente).padStart(4, '0');
    return `${prefijo}${aamm}-${numero}`;
  }

  async refExiste(tx: LegacyTx, ref: string, entidad: number): Promise<boolean> {
    return (
      (
        await filas(
          tx,
          sql`SELECT 1 FROM ${t('commande_fournisseur')} WHERE ref = ${ref} AND entity = ${entidad}`,
        )
      ).length > 0
    );
  }

  /** CommandeFournisseur::valid (solo si sigue en borrador). */
  async validar(
    tx: LegacyTx,
    id: number,
    ref: string,
    idUsuario: number,
    ahora: string,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET ref = ${ref}, fk_statut = 1, date_valid = ${ahora},
              fk_user_valid = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }

  /** CommandeFournisseur::approve (solo si sigue validada). */
  async aprobar(
    tx: LegacyTx,
    id: number,
    a: { nivel: 1 | 2; idUsuario: number; ahora: string; queda: 1 | 2 },
  ): Promise<boolean> {
    const quien =
      a.nivel === 1
        ? sql`date_approve = ${a.ahora}, fk_user_approve = ${a.idUsuario}`
        : sql`date_approve2 = ${a.ahora}, fk_user_approve2 = ${a.idUsuario}`;
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET ${quien}, fk_statut = ${a.queda}
            WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  /** CommandeFournisseur::refuse (solo si está validada). */
  async rechazar(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET fk_statut = 9 WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  /** Reabrir a borrador (action=reopen de la ficha): sin aprobaciones ni marca de facturada. */
  async aBorrador(tx: LegacyTx, id: number, desde: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET fk_statut = 0, billed = 0, fk_user_approve = NULL,
              fk_user_approve2 = NULL, date_approve = NULL, date_approve2 = NULL
            WHERE rowid = ${id} AND fk_statut = ${desde}`,
      )) > 0
    );
  }

  /** Recepciones o facturas de la orden: con ellas no se borra ni se reabre. */
  async documentosPosteriores(
    tx: LegacyTx,
    id: number,
  ): Promise<{ recepciones: number; facturas: number }> {
    const [f] = await filas(
      tx,
      sql`SELECT
            (SELECT COUNT(*) FROM ${t('receptiondet_batch')} rb WHERE rb.fk_element = ${id}
               AND (rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))) +
            (SELECT COUNT(*) FROM ${t('element_element')} ee WHERE ee.sourcetype = 'order_supplier'
               AND ee.fk_source = ${id} AND ee.targettype = 'reception') AS recepciones,
            (SELECT COUNT(*) FROM ${t('element_element')} ee WHERE ee.sourcetype = 'order_supplier'
               AND ee.fk_source = ${id} AND ee.targettype = 'invoice_supplier') AS facturas`,
    );
    return { recepciones: n(f?.recepciones), facturas: n(f?.facturas) };
  }

  /** CommandeFournisseur::delete: la orden, sus líneas, extrafields, categorías y vínculos. */
  async borrar(tx: LegacyTx, id: number): Promise<boolean> {
    await tx.execute(
      sql`DELETE FROM ${t('categorie_supplier_order')} WHERE fk_supplier_order = ${id}`,
    );
    await tx.execute(
      sql`UPDATE ${t('commandedet')} SET fk_commandefourndet = NULL
          WHERE fk_commandefourndet IN (SELECT rowid FROM ${t('commande_fournisseurdet')} WHERE fk_commande = ${id})`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('commande_fournisseurdet_extrafields')}
          WHERE fk_object IN (SELECT rowid FROM ${t('commande_fournisseurdet')} WHERE fk_commande = ${id})`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('integros_precommande_compra_link')}
          WHERE fk_commande_fournisseurdet IN (SELECT rowid FROM ${t('commande_fournisseurdet')} WHERE fk_commande = ${id})`,
    );
    await tx.execute(sql`DELETE FROM ${t('commande_fournisseurdet')} WHERE fk_commande = ${id}`);
    const borradas = await afectadas(
      tx,
      sql`DELETE FROM ${t('commande_fournisseur')} WHERE rowid = ${id}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('commande_fournisseur_extrafields')} WHERE fk_object = ${id}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (sourcetype = 'order_supplier' AND fk_source = ${id})
             OR (targettype = 'order_supplier' AND fk_target = ${id})`,
    );
    return borradas > 0;
  }

  /**
   * Evento automático de la agenda (interface_50_modAgenda_ActionsAuto): AC_OTH_AUTO, sin
   * porcentaje, asignado a quien lo hizo; con su detalle en el historial de cambios de integros.
   */
  async registrarEvento(tx: LegacyTx, e: EventoAgenda): Promise<void> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec, fk_user_author,
        fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority, visibility, fulldayevent,
        percent, location, durationp, label, note, event_paid, status, fk_element, elementtype)
      SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora}, ${e.idUsuario},
        ${e.idUsuario}, ${e.idTercero ?? null}, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
        ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idOrden}, 'order_supplier'
      FROM ${t('c_actioncomm')} ca WHERE ca.code = 'AC_OTH_AUTO'`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    if (!idEvento) return;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, answer_status,
        mandatory, transparency)
      VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`);
    if (e.cambios?.length) {
      await tx.execute(sql`
        INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
          fk_actioncomm, fk_user, datec, cambios)
        VALUES ('ordenes_compra', '/fourn/commande/card.php', 'order_supplier', ${e.idOrden},
          ${idEvento}, ${e.idUsuario}, ${e.ahora}, ${JSON.stringify(e.cambios)})`);
    }
  }
}
