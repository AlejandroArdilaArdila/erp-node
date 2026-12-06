import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { LineaCosto } from './costo-compra.js';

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

/** Impuestos especiales: columna de la línea → columna del precio de proveedor y de la ficha. */
export const IMPUESTOS_PRODUCTO = {
  icui: 'icui',
  ibua: 'ibua',
  icl: 'icl',
  adv: 'adv',
  impuesto_consumo: 'al_consumo',
  otros_impuestos: 'otros_impuestos',
} as const;
export type ImpuestoLinea = keyof typeof IMPUESTOS_PRODUCTO;
export type ImpuestoProducto = (typeof IMPUESTOS_PRODUCTO)[ImpuestoLinea];
const COLUMNAS_IMPUESTO = Object.keys(IMPUESTOS_PRODUCTO) as ImpuestoLinea[];

/** Línea de FactureFournisseur::fetch_lines con sus extrafields. */
export interface LineaValidar extends LineaCosto {
  rang: number;
  refProveedor: string | null;
  descripcion: string | null;
  refProducto: string | null;
  etiquetaProducto: string | null;
  ivaTasa: string;
  moneda: string | null;
  activoFijo: number | null;
  /** JSON de lotes de EWM (detalle_lotes). */
  lotes: string | null;
  impuestos: Record<ImpuestoLinea, number>;
}

export interface TerceroValidar {
  /** idprof1: número de identificación. */
  identificacion: string | null;
  /** idprof2: tipo de identificación. */
  tipoIdentificacion: string | null;
  clasificacion: string | null;
  pais: number;
  ciudad: string | null;
  ciudadExtranjera: string | null;
  ciiu: string | null;
  reteIva: string | null;
}

export interface PrecioProveedorNuevo {
  idProducto: number;
  idProveedor: number;
  refProveedor: string;
  descripcion: string;
  idUsuario: number;
  precio: number;
  cantidad: number;
  descuento: number;
  unitario: number;
  iva: string;
  precioMoneda: number;
  tasaMoneda: string;
  moneda: string | null;
  entidad: number;
  ahora: string;
}

/** Lecturas y escrituras de validar una factura de proveedor (etapa 3a). */
@Injectable()
export class FacturasProveedorValidacionRepositorio {
  /** Extrafields de la cabecera que mira la validación. */
  async extrasCabecera(
    tx: LegacyTx,
    id: number,
  ): Promise<{ flete: number; cuentaCobro: boolean; multicurrencyTx: string }> {
    const [f] = await filas(
      tx,
      sql`SELECT ef.flete, ef.cuenta_cobro, f.multicurrency_tx
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} ef ON ef.fk_object = f.rowid
          WHERE f.rowid = ${id}`,
    );
    return {
      flete: Number(f?.flete ?? 0) || 0,
      cuentaCobro: n(f?.cuenta_cobro) === 1,
      multicurrencyTx: texto(f?.multicurrency_tx) ?? '1',
    };
  }

  /** fetch_lines: ORDER BY rang, rowid, con el producto y los extrafields de la línea. */
  async lineas(tx: LegacyTx, id: number): Promise<LineaValidar[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, d.fk_product, d.product_type, d.qty, d.pu_ht, d.multicurrency_subprice,
                 d.remise_percent, d.tva_tx, d.tva, d.ref AS ref_supplier, d.description, d.multicurrency_code,
                 p.ref AS product_ref, p.label AS product_label,
                 e.flete_linea, e.tipo_descuento, e.monto_descuento, e.es_regalo, e.fk_activo_fijo,
                 e.detalle_lotes, ${sql.join(
                   COLUMNAS_IMPUESTO.map((c) => sql.raw(`e.${c}`)),
                   sql`, `,
                 )}
          FROM ${t('facture_fourn_det')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          LEFT JOIN ${t('facture_fourn_det_extrafields')} e ON e.fk_object = d.rowid
          WHERE d.fk_facture_fourn = ${id}
          ORDER BY d.rang, d.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      rang: n(f.rang),
      idProducto: n(f.fk_product) || null,
      tipo: n(f.product_type),
      cantidad: Number(f.qty ?? 0),
      precio: Number(f.pu_ht ?? 0),
      precioMoneda: Number(f.multicurrency_subprice ?? 0),
      descuento: Number(f.remise_percent ?? 0),
      iva: Number(f.tva ?? 0),
      ivaTasa: texto(f.tva_tx) ?? '0',
      esRegalo: n(f.es_regalo) === 1,
      fleteLinea: Number(f.flete_linea ?? 0),
      descuentoFijo: n(f.tipo_descuento) === 1 ? Math.abs(Number(f.monto_descuento ?? 0)) : 0,
      refProveedor: texto(f.ref_supplier),
      descripcion: texto(f.description),
      refProducto: texto(f.product_ref),
      etiquetaProducto: texto(f.product_label),
      moneda: typeof f.multicurrency_code === 'string' ? f.multicurrency_code : null,
      activoFijo:
        f.fk_activo_fijo === null || f.fk_activo_fijo === undefined ? null : n(f.fk_activo_fijo),
      lotes: texto(f.detalle_lotes),
      impuestos: Object.fromEntries(
        COLUMNAS_IMPUESTO.map((c) => [c, Number(f[c] ?? 0) || 0]),
      ) as Record<ImpuestoLinea, number>,
    }));
  }

  /** Datos que revisa MovimientosErrorServices::validInfoTercero. */
  async tercero(tx: LegacyTx, id: number): Promise<TerceroValidar | null> {
    const [f] = await filas(
      tx,
      sql`SELECT s.siren, s.siret, s.fk_pays, s.town, s.ape, e.clasificacion_tributaria,
                 e.ciudad_extranjera, e.fk_reteiva
          FROM ${t('societe')} s
          LEFT JOIN ${t('societe_extrafields')} e ON e.fk_object = s.rowid
          WHERE s.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      identificacion: texto(f.siren),
      tipoIdentificacion: texto(f.siret),
      clasificacion: texto(f.clasificacion_tributaria),
      pais: n(f.fk_pays),
      ciudad: texto(f.town),
      ciudadExtranjera: texto(f.ciudad_extranjera),
      ciiu: texto(f.ape),
      reteIva: texto(f.fk_reteiva),
    };
  }

  /** getCountry('CO', '3'): rowid de Colombia en llx_c_country. */
  /** La nota crédito la creó "Anular" de integros (vínculo integros_anulacion con su factura). */
  async esNotaDeAnulacion(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS si FROM ${t('element_element')}
          WHERE sourcetype = 'integros_anulacion' AND fk_target = ${id}
            AND targettype = 'invoice_supplier' LIMIT 1`,
    );
    return !!f;
  }

  /** Etiqueta de una clasificación tributaria (llx_c_clasificacion_tributaria). */
  async nombreClasificacion(tx: LegacyTx, codigo: string): Promise<string | null> {
    if (codigo === '') return null;
    const [f] = await filas(
      tx,
      sql`SELECT label FROM ${t('c_clasificacion_tributaria')} WHERE rowid = ${codigo} LIMIT 1`,
    );
    return f ? texto(f.label) : null;
  }

  async paisColombia(tx: LegacyTx): Promise<number> {
    const [f] = await filas(tx, sql`SELECT rowid FROM ${t('c_country')} WHERE code = 'CO' LIMIT 1`);
    return n(f?.rowid);
  }

  /**
   * validarConfiguracionRetencionProductos (modo de retención por producto): el primer producto con
   * retefuente propia (base y tarifa de compra distintas de cero) cuya plantilla no tiene cuenta de
   * Retefuente (grupo 11) para el tipo de documento.
   */
  async retencionPropiaSinCuenta(
    tx: LegacyTx,
    idsProducto: number[],
    tipoDoc: number,
  ): Promise<{ ref: string; tarifa: number; base: number } | null> {
    for (const id of idsProducto) {
      const [p] = await filas(
        tx,
        sql`SELECT p.ref, pe.base_retencion_compra AS base, pe.tarifa_retencion_compra AS tarifa
            FROM ${t('product_extrafields')} pe
            INNER JOIN ${t('product')} p ON p.rowid = pe.fk_object
            WHERE pe.fk_object = ${id}`,
      );
      const base = Number(p?.base ?? 0) || 0;
      const tarifa = Number(p?.tarifa ?? 0) || 0;
      if (!p || base === 0 || tarifa === 0) continue;
      const cuenta = await filas(
        tx,
        sql`SELECT 1 FROM ${t('product_extrafields')} pe
            INNER JOIN ${t('integros_plantillas_contables_cuentas')} pcc
              ON pcc.fk_plantilla = pe.fk_plantilla_contable AND pcc.tipo_doc = ${String(tipoDoc)}
            INNER JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
              AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 11
            WHERE pe.fk_object = ${id} LIMIT 1`,
      );
      if (cuenta.length === 0) return { ref: texto(p.ref) ?? '', tarifa, base };
    }
    return null;
  }

  /** Activos fijos de las líneas: pasan a estado 3 (en uso). */
  async activarActivosFijos(tx: LegacyTx, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`UPDATE ${t('integros_activosfijos')} SET estado = '3' WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
  }

  // ── Numeración (mod_facture_fournisseur_cactus) ─────────────────────────────────────────

  /** <prefijo><aamm>-<consecutivo de 4>, consecutivo global por prefijo. Con el candado tomado. */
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
          FROM ${t('facture_fourn')}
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
          sql`SELECT 1 FROM ${t('facture_fourn')} WHERE ref = ${ref} AND entity = ${entidad} LIMIT 1`,
        )
      ).length > 0
    );
  }

  /** FactureFournisseur::validate: ref definitiva, estado 1, usuario y fecha de validación. */
  async marcarValidada(
    tx: LegacyTx,
    id: number,
    ref: string,
    idUsuario: number,
    ahora: string,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('facture_fourn')} SET ref = ${ref}, fk_statut = 1, fk_user_valid = ${idUsuario},
              date_valid = ${ahora}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) === 1
    );
  }

  // ── Trigger de integros: precio de proveedor, costo y propuesta de precio ────────────────

  /** Costo de la última compra validada del producto al mismo proveedor (sin obsequios). */
  async compraAnterior(
    tx: LegacyTx,
    idProducto: number,
    idProveedor: number,
    idFactura: number,
    entidad: number,
  ): Promise<{ precio: number; descuento: number; cantidad: number; flete: number } | null> {
    const [f] = await filas(
      tx,
      sql`SELECT fd.pu_ht, fd.remise_percent, fd.qty, fde.flete_linea
          FROM ${t('facture_fourn_det')} fd
          JOIN ${t('facture_fourn')} ff ON ff.rowid = fd.fk_facture_fourn
          LEFT JOIN ${t('facture_fourn_det_extrafields')} fde ON fde.fk_object = fd.rowid
          WHERE fd.fk_product = ${idProducto} AND ff.fk_soc = ${idProveedor} AND ff.fk_statut IN (1, 2)
            AND ff.type != 2 AND ff.rowid != ${idFactura} AND ff.entity = ${entidad}
            AND fd.remise_percent < 100 AND COALESCE(fde.es_regalo, 0) = 0
          ORDER BY ff.date_valid DESC, ff.rowid DESC, fd.rowid DESC LIMIT 1`,
    );
    if (!f) return null;
    return {
      precio: Number(f.pu_ht ?? 0),
      descuento: Number(f.remise_percent ?? 0),
      cantidad: Number(f.qty ?? 0),
      flete: Number(f.flete_linea ?? 0),
    };
  }

  async producto(
    tx: LegacyTx,
    id: number,
  ): Promise<{ ref: string; precioConIva: number; pmp: number } | null> {
    const [f] = await filas(
      tx,
      sql`SELECT ref, price_ttc, pmp FROM ${t('product')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      ref: texto(f.ref) ?? '',
      precioConIva: Number(f.price_ttc ?? 0),
      pmp: Number(f.pmp ?? 0),
    };
  }

  /** El precio de proveedor de esa ref y cantidad (sin filtro de empresa, como el trigger). */
  async precioProveedor(
    tx: LegacyTx,
    idProducto: number,
    idProveedor: number,
    refProveedor: string,
    cantidad: number,
  ): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid FROM ${t('product_fournisseur_price')}
          WHERE fk_product = ${idProducto} AND fk_soc = ${idProveedor} AND ref_fourn = ${refProveedor}
            AND quantity = ${cantidad}`,
    );
    return n(f?.rowid);
  }

  /** update_buyprice sin id: busca el de esa ref y cantidad en la empresa. */
  async precioProveedorEmpresa(
    tx: LegacyTx,
    p: {
      idProducto: number;
      idProveedor: number;
      refProveedor: string;
      cantidad: number;
      entidad: number;
    },
  ): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid FROM ${t('product_fournisseur_price')}
          WHERE fk_product = ${p.idProducto} AND fk_soc = ${p.idProveedor} AND ref_fourn = ${p.refProveedor}
            AND quantity = ${p.cantidad} AND entity = ${p.entidad}`,
    );
    return n(f?.rowid);
  }

  /**
   * listProductFournisseurPriceLog vacío: update_buyprice deja primero en el historial el precio
   * que tenía (con su fecha y su usuario), si era distinto de cero y el usuario existe.
   */
  async registrarPrecioInicial(tx: LegacyTx, idPfp: number, entidad: number): Promise<void> {
    const [log] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('product_fournisseur_price_log')} pfpl
          JOIN ${t('product_fournisseur_price')} pfp ON pfp.rowid = pfpl.fk_product_fournisseur
          JOIN ${t('user')} u ON u.rowid = pfpl.fk_user
          WHERE pfp.entity IN (0, ${entidad}) AND pfpl.fk_product_fournisseur = ${idPfp}`,
    );
    if (n(log?.c) > 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('product_fournisseur_price_log')} (multicurrency_price, multicurrency_unitprice,
        multicurrency_tx, fk_multicurrency, multicurrency_code, datec, fk_product_fournisseur, fk_user, price,
        quantity)
      SELECT pfp.multicurrency_price, pfp.multicurrency_unitprice, COALESCE(pfp.multicurrency_tx, 1),
        pfp.fk_multicurrency, pfp.multicurrency_code, pfp.datec, pfp.rowid, pfp.fk_user, pfp.price, pfp.quantity
      FROM ${t('product_fournisseur_price')} pfp
      JOIN ${t('user')} u ON u.rowid = pfp.fk_user
      WHERE pfp.rowid = ${idPfp} AND pfp.price != 0`);
  }

  /** update_buyprice con id: actualiza el precio (la fecha de creación pasa a ahora). */
  async actualizarPrecioProveedor(
    tx: LegacyTx,
    idPfp: number,
    p: PrecioProveedorNuevo,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('product_fournisseur_price')} SET fk_user = ${p.idUsuario}, datec = ${p.ahora},
        ref_fourn = ${p.refProveedor}, desc_fourn = ${p.descripcion}, price = ${p.precio},
        quantity = ${p.cantidad}, remise_percent = ${p.descuento}, remise = 0, unitprice = ${p.unitario},
        fk_availability = 0, multicurrency_price = ${p.precioMoneda}, multicurrency_unitprice = NULL,
        multicurrency_tx = ${p.tasaMoneda}, fk_multicurrency = NULL, multicurrency_code = ${p.moneda},
        entity = ${p.entidad}, tva_tx = ${p.iva}, default_vat_code = NULL, info_bits = 0, charges = 0,
        delivery_time_days = 0, supplier_reputation = NULL, barcode = NULL, fk_barcode_type = NULL
      WHERE rowid = ${idPfp}`);
  }

  /** update_buyprice sin id: borra los de esa ref y cantidad del proveedor y crea el nuevo. */
  async crearPrecioProveedor(tx: LegacyTx, p: PrecioProveedorNuevo): Promise<number> {
    await tx.execute(sql`
      DELETE FROM ${t('product_fournisseur_price')}
      WHERE fk_soc = ${p.idProveedor} AND ref_fourn = ${p.refProveedor} AND quantity = ${p.cantidad}
        AND entity = ${p.entidad}`);
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('product_fournisseur_price')} (multicurrency_price, multicurrency_unitprice,
        multicurrency_tx, fk_multicurrency, multicurrency_code, datec, fk_product, fk_soc, ref_fourn, desc_fourn,
        fk_user, price, quantity, remise_percent, remise, unitprice, tva_tx, charges, fk_availability,
        default_vat_code, info_bits, entity, delivery_time_days, supplier_reputation, barcode, fk_barcode_type)
      VALUES (${p.precioMoneda}, NULL, ${p.tasaMoneda}, NULL, ${p.moneda}, ${p.ahora}, ${p.idProducto},
        ${p.idProveedor}, ${p.refProveedor}, ${p.descripcion}, ${p.idUsuario}, ${p.precio}, ${p.cantidad},
        ${p.descuento}, 0, ${p.unitario}, ${p.iva}, 0, 0, NULL, 0, ${p.entidad}, 0, NULL, NULL, NULL)`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** logPrice del precio nuevo (fk_multicurrency y el unitario en moneda quedan en 0). */
  async registrarPrecio(tx: LegacyTx, idPfp: number, p: PrecioProveedorNuevo): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('product_fournisseur_price_log')} (multicurrency_price, multicurrency_unitprice,
        multicurrency_tx, fk_multicurrency, multicurrency_code, datec, fk_product_fournisseur, fk_user, price,
        quantity)
      VALUES (${p.precioMoneda}, 0, ${p.tasaMoneda}, 0, ${p.moneda}, ${p.ahora}, ${idPfp}, ${p.idUsuario},
        ${p.precio}, ${p.cantidad})`);
  }

  async actualizarCosto(tx: LegacyTx, idProducto: number, costo: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product')} SET cost_price = ${costo} WHERE rowid = ${idProducto}`,
    );
  }

  /** Extrafields del precio de proveedor (fila nueva si no tiene). */
  async extrasPrecioProveedor(
    tx: LegacyTx,
    idPfp: number,
    valores: Record<string, number>,
  ): Promise<void> {
    const columnas = Object.keys(valores).filter((c) => /^[a-z_]+$/.test(c));
    const existe = await filas(
      tx,
      sql`SELECT fk_object FROM ${t('product_fournisseur_price_extrafields')} WHERE fk_object = ${idPfp}`,
    );
    if (existe.length > 0) {
      await tx.execute(sql`
        UPDATE ${t('product_fournisseur_price_extrafields')} SET ${sql.join(
          columnas.map((c) => sql`${sql.identifier(c)} = ${valores[c]}`),
          sql`, `,
        )} WHERE fk_object = ${idPfp}`);
    } else {
      await tx.execute(sql`
        INSERT INTO ${t('product_fournisseur_price_extrafields')} (fk_object, ${sql.join(
          columnas.map((c) => sql.identifier(c)),
          sql`, `,
        )}) VALUES (${idPfp}, ${sql.join(
          columnas.map((c) => sql`${valores[c]}`),
          sql`, `,
        )})`);
    }
  }

  /** El flete por unidad entra al precio efectivo de compra. */
  async sumarFletePrecioProveedor(
    tx: LegacyTx,
    idPfp: number,
    fletePorUnidad: number,
    fleteTotal: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('product_fournisseur_price')}
      SET unitprice = unitprice + ${fletePorUnidad}, price = price + ${fleteTotal}
      WHERE rowid = ${idPfp}`);
  }

  /** Precio de venta anterior del nivel 0 (el penúltimo registrado). */
  async precioVentaAnteriorNivel0(tx: LegacyTx, idProducto: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT price_ttc FROM ${t('product_price')} WHERE fk_product = ${idProducto} AND price_level = 0
          ORDER BY rowid DESC LIMIT 1 OFFSET 1`,
    );
    return Number(f?.price_ttc ?? 0);
  }

  /** La propuesta vigente del producto (con precio de este proveedor) se descarta (estado 4). */
  async descartarPropuesta(tx: LegacyTx, idProducto: number, idProveedor: number): Promise<void> {
    const [f] = await filas(
      tx,
      sql`SELECT ipp.rowid FROM ${t('integros_productos_precios')} ipp
          INNER JOIN ${t('product_fournisseur_price')} pfp ON pfp.fk_product = ipp.id_producto
          WHERE ipp.id_producto = ${idProducto} AND pfp.fk_soc = ${idProveedor} AND ipp.estado NOT IN (3, 4)
          ORDER BY pfp.datec DESC LIMIT 1`,
    );
    if (f) {
      await tx.execute(
        sql`UPDATE ${t('integros_productos_precios')} SET estado = 4 WHERE rowid = ${n(f.rowid)}`,
      );
    }
  }

  async insertarPropuesta(
    tx: LegacyTx,
    p: {
      idProducto: number;
      anterior: number;
      venta: number;
      margen: number | null;
      entidad: number;
      idFactura: number;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_productos_precios')} (id_producto, precio_anterior, precio_venta, price_level,
        estado, entity, etiquetado, margen, fk_facture_fourn)
      VALUES (${p.idProducto}, ${p.anterior}, ${p.venta}, 0, 1, ${p.entidad}, 'No etiquetado', ${p.margen},
        ${p.idFactura})`);
  }

  /** Impuestos especiales por unidad en la ficha del producto (y quedan activos). */
  async impuestosProducto(
    tx: LegacyTx,
    idProducto: number,
    valores: Partial<Record<ImpuestoProducto, number>>,
  ): Promise<void> {
    const campos = Object.keys(valores) as ImpuestoProducto[];
    if (campos.length === 0) return;
    const existe = await filas(
      tx,
      sql`SELECT fk_object FROM ${t('product_extrafields')} WHERE fk_object = ${idProducto}`,
    );
    if (existe.length > 0) {
      await tx.execute(sql`
        UPDATE ${t('product_extrafields')} SET ${sql.join(
          campos.flatMap((c) => [
            sql`${sql.identifier(c)} = ${valores[c]}`,
            sql`${sql.identifier(`${c}_estado`)} = 1`,
          ]),
          sql`, `,
        )} WHERE fk_object = ${idProducto}`);
    } else {
      await tx.execute(sql`
        INSERT INTO ${t('product_extrafields')} (fk_object, ${sql.join(
          campos.flatMap((c) => [sql.identifier(c), sql.identifier(`${c}_estado`)]),
          sql`, `,
        )}) VALUES (${idProducto}, ${sql.join(
          campos.flatMap((c) => [sql`${valores[c]}`, sql`1`]),
          sql`, `,
        )})`);
    }
  }

  // ── Trigger del módulo Precios ──────────────────────────────────────────────────────────

  /** El último precio de proveedor del producto (cuando no tiene PMP). */
  async ultimoPrecioProveedor(tx: LegacyTx, idProducto: number): Promise<number | null> {
    const [f] = await filas(
      tx,
      sql`SELECT price FROM ${t('product_fournisseur_price')} WHERE fk_product = ${idProducto}
          ORDER BY tms DESC LIMIT 1`,
    );
    return f ? Number(f.price ?? 0) : null;
  }

  /** Precio de venta con IVA vigente (offset 0) o el anterior (offset 1). */
  async precioVenta(tx: LegacyTx, idProducto: number, offset: 0 | 1): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT price_ttc FROM ${t('product_price')} WHERE fk_product = ${idProducto} AND price_ttc > 0
          ORDER BY tms DESC, rowid DESC LIMIT 1 OFFSET ${offset}`,
    );
    return Number(f?.price_ttc ?? 0);
  }

  async propuestaPendienteIgual(tx: LegacyTx, idProducto: number, venta: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('integros_productos_precios')}
          WHERE id_producto = ${idProducto} AND price_level = 0 AND precio_venta = ${venta} AND estado = 1`,
    );
    return n(f?.c) > 0;
  }

  // ── Trigger de EWM ──────────────────────────────────────────────────────────────────────

  /** ingresoInicialMercancia: una fila por línea (o por lote) en la bodega inicial de EWM. */
  async ingresoEwm(
    tx: LegacyTx,
    filasEwm: Array<{
      idProducto: number;
      idFactura: number;
      cantidad: number;
      lote: number | null;
    }>,
    ahora: string,
  ): Promise<void> {
    if (filasEwm.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('ewm_bodega_inicial')} (tms, producto_id, factura_id, qty, fecha_ingreso, estado,
        fk_product_batch)
      VALUES ${sql.join(
        filasEwm.map(
          (f) =>
            sql`(${ahora}, ${f.idProducto}, ${f.idFactura}, ${f.cantidad}, ${ahora}, '0', ${f.lote})`,
        ),
        sql`, `,
      )}`);
  }
}
