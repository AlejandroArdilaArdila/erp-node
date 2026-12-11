import { Inject, Injectable } from '@nestjs/common';
import {
  domicilios,
  facturas,
  facturasDetalle,
  facturasDetalleExtrafields,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
  plantillasContables,
  tiposDomicilio,
} from '@erp/database';
import { and, asc, count, desc, eq, gte, inArray, or, sql, type SQL } from 'drizzle-orm';

export interface FiltroListadoFacturas {
  idAutor?: number;
  idCliente?: number;
  idFactura?: number;
  limite?: number;
  /** Solo facturas de estas aperturas (fk_apertura); lista vacía = ninguna. */
  idsAperturas?: number[];
  provisional?: boolean;
  /** Solo facturas con alguna línea de estos productos; lista vacía = ninguna. */
  idsProductos?: number[];
}

export interface DomicilioListado {
  idFactura: number;
  direccion: string;
  telefono: string;
  detalle: string;
  bolsas: number;
  idTipo: number | null;
  tipo: string | null;
}

/** Consultas del listado de facturas del POS (listarApp de apipos). */
@Injectable()
export class ListadoFacturasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Facturas estándar (type 0) y notas crédito validadas (type 2, fk_statut
   * >= 1) con su extrafields, de la más nueva a la más vieja.
   */
  async facturas(filtro: FiltroListadoFacturas) {
    const condiciones: SQL[] = [
      or(eq(facturas.type, 0), and(eq(facturas.type, 2), gte(facturas.fkStatut, 1)))!,
    ];
    if (filtro.idAutor !== undefined) condiciones.push(eq(facturas.fkUserAuthor, filtro.idAutor));
    if (filtro.idCliente !== undefined) condiciones.push(eq(facturas.fkSoc, filtro.idCliente));
    if (filtro.idFactura !== undefined) condiciones.push(eq(facturas.rowid, filtro.idFactura));
    if (filtro.provisional) condiciones.push(eq(facturas.fkStatut, 0));
    if (filtro.idsAperturas !== undefined) {
      condiciones.push(
        filtro.idsAperturas.length > 0
          ? inArray(facturasExtrafields.fkApertura, filtro.idsAperturas)
          : sql`false`,
      );
    }
    if (filtro.idsProductos !== undefined) {
      condiciones.push(
        filtro.idsProductos.length > 0
          ? sql`${facturas.rowid} IN (select ${facturasDetalle.fkFacture} from ${facturasDetalle} where ${inArray(facturasDetalle.fkProduct, filtro.idsProductos)})`
          : sql`false`,
      );
    }
    const consulta = this.db
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        type: facturas.type,
        fecha: facturas.datec,
        totalIva: facturas.totalTva,
        totalSinIva: facturas.totalHt,
        total: facturas.totalTtc,
        idCliente: facturas.fkSoc,
        notaPrivada: facturas.notePrivate,
        idExtras: facturasExtrafields.rowid,
        idApertura: facturasExtrafields.fkApertura,
        tipoFac: facturasExtrafields.tipoFac,
        metodoPago: facturasExtrafields.metodoPago,
        refLocal: facturasExtrafields.refLocal,
      })
      .from(facturas)
      .leftJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(and(...condiciones))
      .orderBy(desc(facturas.rowid));
    return filtro.limite !== undefined ? consulta.limit(filtro.limite) : consulta;
  }

  /** Domicilio de cada factura (el primero por rowid) con la descripción de su tipo. */
  /** Referencia de cada factura pedida. */
  async refsPorIds(ids: number[]): Promise<Array<{ id: number; ref: string }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: facturas.rowid, ref: facturas.ref })
      .from(facturas)
      .where(inArray(facturas.rowid, ids));
  }

  async domicilios(ids: number[]): Promise<Map<number, DomicilioListado>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db
      .select({
        idFactura: domicilios.fkFacture,
        direccion: domicilios.direccionEntrega,
        telefono: domicilios.telefonoEntrega,
        detalle: domicilios.detalleEntrega,
        bolsas: domicilios.numeroBolsas,
        idTipo: domicilios.fkTipoDomicilio,
        tipo: tiposDomicilio.tipo,
      })
      .from(domicilios)
      .leftJoin(tiposDomicilio, eq(tiposDomicilio.rowid, domicilios.fkTipoDomicilio))
      .where(inArray(domicilios.fkFacture, ids))
      .orderBy(asc(domicilios.rowid));
    const mapa = new Map<number, DomicilioListado>();
    for (const f of filas) if (!mapa.has(f.idFactura)) mapa.set(f.idFactura, f);
    return mapa;
  }

  /** Líneas de cada factura y cuántas son el producto de un tipo de domicilio. */
  async conteoLineas(ids: number[]): Promise<Map<number, { lineas: number; deDomicilio: number }>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db
      .select({
        idFactura: facturasDetalle.fkFacture,
        lineas: count(),
        // IN (subconsulta) y no EXISTS: Drizzle escribe las columnas sin tabla y,
        // dentro de un EXISTS, MySQL las resolvería contra la tabla de la subconsulta.
        deDomicilio:
          sql<number>`SUM(${facturasDetalle.fkProduct} IN (select ${tiposDomicilio.fkProduct} from ${tiposDomicilio} where ${tiposDomicilio.fkProduct} is not null))`.mapWith(
            Number,
          ),
      })
      .from(facturasDetalle)
      .where(inArray(facturasDetalle.fkFacture, ids))
      .groupBy(facturasDetalle.fkFacture);
    return new Map(
      filas.map((f) => [f.idFactura, { lineas: f.lineas, deDomicilio: f.deDomicilio }]),
    );
  }

  /** Líneas con su extrafields y plantilla contable, por factura y rowid. */
  async lineas(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        rowid: facturasDetalle.rowid,
        idFactura: facturasDetalle.fkFacture,
        idProducto: facturasDetalle.fkProduct,
        label: facturasDetalle.label,
        description: facturasDetalle.description,
        qty: facturasDetalle.qty,
        price: facturasDetalle.price,
        subprice: facturasDetalle.subprice,
        subpriceTtc: facturasDetalle.subpriceTtc,
        tvaTx: facturasDetalle.tvaTx,
        remisePercent: facturasDetalle.remisePercent,
        totalHt: facturasDetalle.totalHt,
        totalTva: facturasDetalle.totalTva,
        totalTtc: facturasDetalle.totalTtc,
        tipoDescuento: facturasDetalleExtrafields.tipoDescuento,
        montoDescuento: facturasDetalleExtrafields.montoDescuento,
        icui: facturasDetalleExtrafields.icui,
        ibua: facturasDetalleExtrafields.ibua,
        icl: facturasDetalleExtrafields.icl,
        adv: facturasDetalleExtrafields.adv,
        otrosImpuestos: facturasDetalleExtrafields.otrosImpuestos,
        idPlantilla: facturasDetalleExtrafields.fkPlantillaContable,
        plantillaId: plantillasContables.rowid,
        plantillaRef: plantillasContables.ref,
      })
      .from(facturasDetalle)
      .leftJoin(
        facturasDetalleExtrafields,
        eq(facturasDetalleExtrafields.fkObject, facturasDetalle.rowid),
      )
      .leftJoin(
        plantillasContables,
        eq(plantillasContables.rowid, facturasDetalleExtrafields.fkPlantillaContable),
      )
      .where(inArray(facturasDetalle.fkFacture, ids))
      .orderBy(asc(facturasDetalle.rowid));
  }
}
