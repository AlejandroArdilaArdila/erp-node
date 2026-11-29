import { Inject, Injectable } from '@nestjs/common';
import {
  domicilios,
  facturas,
  facturasDetalle,
  facturasDetalleExtrafields,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
  resolucionesBorrador,
  resolucionesFactura,
  resolucionesPos,
  tiposDomicilio,
  transaccionesDianFactura,
  transaccionesDianPos,
} from '@erp/database';
import { asc, eq, inArray, like, sql } from 'drizzle-orm';

/** Línea de la factura con los impuestos de su extrafields (todo DOUBLE → number). */
export interface LineaDetalleFactura {
  rowid: number;
  idProducto: number | null;
  cantidad: number | null;
  totalIva: number | null;
  totalSinIva: number | null;
  total: number | null;
  totalImpuestoLocal: number | null;
  precio: number | null;
  lote: string | null;
  /** null si la línea no tiene fila en facturedet_extrafields. */
  extras: {
    montoDescuento: number | null;
    ibua: number | null;
    icl: number | null;
    adv: number | null;
    icui: number | null;
    impuestoConsumo: number | null;
    otrosImpuestos: number | null;
  } | null;
}

export interface ResolucionActiva {
  prefijo: string;
  resolucion: bigint;
  de: number;
  a: number;
  fechaDesde: string;
  fechaHasta: string;
  infoQr: string | null;
}

/** Lecturas para el detalle completo de una factura (datosFactura de apipos). */
@Injectable()
export class DetalleFacturaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async encabezado(id: number) {
    const [fila] = await this.db
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        fecha: facturas.datec,
        totalSinIva: facturas.totalHt,
        totalIva: facturas.totalTva,
        total: facturas.totalTtc,
        notaPrivada: facturas.notePrivate,
        idCliente: facturas.fkSoc,
        tieneExtras: facturasExtrafields.rowid,
        tipoFac: facturasExtrafields.tipoFac,
        metodoPago: facturasExtrafields.metodoPago,
        efectivo: facturasExtrafields.efectivo,
        regreso: facturasExtrafields.regreso,
        refLocal: facturasExtrafields.refLocal,
      })
      .from(facturas)
      .leftJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(eq(facturas.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** rowid de la primera factura (por rowid) cuyo ref contiene el texto. */
  async idPorRefParecida(texto: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(like(facturas.ref, `%${texto}%`))
      .orderBy(asc(facturas.rowid))
      .limit(1);
    return fila?.id ?? null;
  }

  /** rowid de la factura con ese ref exacto. */
  async idPorRef(ref: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(eq(facturas.ref, ref))
      .orderBy(asc(facturas.rowid))
      .limit(1);
    return fila?.id ?? null;
  }

  /** Domicilio de la factura (el primero) con la descripción de su tipo. */
  async domicilio(idFactura: number) {
    const [fila] = await this.db
      .select({
        direccion: domicilios.direccionEntrega,
        telefono: domicilios.telefonoEntrega,
        detalle: domicilios.detalleEntrega,
        bolsas: domicilios.numeroBolsas,
        idTipo: domicilios.fkTipoDomicilio,
        tipo: tiposDomicilio.tipo,
      })
      .from(domicilios)
      .leftJoin(tiposDomicilio, eq(tiposDomicilio.rowid, domicilios.fkTipoDomicilio))
      .where(eq(domicilios.fkFacture, idFactura))
      .orderBy(asc(domicilios.rowid))
      .limit(1);
    return fila ?? null;
  }

  /** Resolución activa (estado 1, la primera) del tipo de documento 1, 2 o 3. */
  async resolucionActiva(tipoFac: 1 | 2 | 3): Promise<ResolucionActiva | null> {
    const tabla =
      tipoFac === 1 ? resolucionesFactura : tipoFac === 2 ? resolucionesPos : resolucionesBorrador;
    const [fila] = await this.db
      .select({
        prefijo: tabla.prefijo,
        resolucion: tabla.resolucion,
        de: tabla.de,
        a: tabla.a,
        fechaDesde: tabla.fechaDesde,
        fechaHasta: tabla.fechaHasta,
        infoQr: tipoFac === 3 ? resolucionesBorrador.infoQr : sql<string | null>`NULL`,
      })
      .from(tabla)
      .where(eq(tabla.estado, 1))
      .orderBy(asc(tabla.rowid))
      .limit(1);
    return fila ?? null;
  }

  /** CUFE guardado de la factura electrónica (1) o POS (2). */
  async cufe(tipoFac: 1 | 2, idFactura: number): Promise<string | null> {
    const tabla = tipoFac === 1 ? transaccionesDianFactura : transaccionesDianPos;
    const [fila] = await this.db
      .select({ cufe: tabla.cufe })
      .from(tabla)
      .where(eq(tabla.fkFactura, idFactura))
      .orderBy(asc(tabla.rowid))
      .limit(1);
    return fila?.cufe ?? null;
  }

  async lineas(idFactura: number): Promise<LineaDetalleFactura[]> {
    const filas = await this.db
      .select({
        rowid: facturasDetalle.rowid,
        idProducto: facturasDetalle.fkProduct,
        cantidad: facturasDetalle.qty,
        totalIva: facturasDetalle.totalTva,
        totalSinIva: facturasDetalle.totalHt,
        total: facturasDetalle.totalTtc,
        totalImpuestoLocal: facturasDetalle.totalLocaltax1,
        precio: facturasDetalle.price,
        lote: facturasDetalle.batch,
        idExtras: facturasDetalleExtrafields.rowid,
        montoDescuento: facturasDetalleExtrafields.montoDescuento,
        ibua: facturasDetalleExtrafields.ibua,
        icl: facturasDetalleExtrafields.icl,
        adv: facturasDetalleExtrafields.adv,
        icui: facturasDetalleExtrafields.icui,
        impuestoConsumo: facturasDetalleExtrafields.impuestoConsumo,
        otrosImpuestos: facturasDetalleExtrafields.otrosImpuestos,
      })
      .from(facturasDetalle)
      .leftJoin(
        facturasDetalleExtrafields,
        eq(facturasDetalleExtrafields.fkObject, facturasDetalle.rowid),
      )
      .where(eq(facturasDetalle.fkFacture, idFactura))
      .orderBy(asc(facturasDetalle.rowid));
    return filas.map(
      ({
        idExtras,
        montoDescuento,
        ibua,
        icl,
        adv,
        icui,
        impuestoConsumo,
        otrosImpuestos,
        ...l
      }) => ({
        ...l,
        extras:
          idExtras === null
            ? null
            : { montoDescuento, ibua, icl, adv, icui, impuestoConsumo, otrosImpuestos },
      }),
    );
  }

  /**
   * IVA e impuesto local agrupados por tarifa, con la misma consulta que
   * apipos (el orden de los grupos lo decide MySQL igual que allá).
   */
  async impuestosPorTarifa(idFactura: number) {
    return this.db
      .select({
        base: sql<number | null>`SUM(${facturasDetalle.totalHt})`.mapWith(numeroONulo),
        tarifaIva: facturasDetalle.tvaTx,
        iva: sql<number | null>`SUM(${facturasDetalle.totalTva})`.mapWith(numeroONulo),
        tarifaLocal: facturasDetalle.localtax1Tx,
        impuestoLocal: sql<number | null>`SUM(${facturasDetalle.totalLocaltax1})`.mapWith(
          numeroONulo,
        ),
      })
      .from(facturasDetalle)
      .where(eq(facturasDetalle.fkFacture, idFactura))
      .groupBy(facturasDetalle.tvaTx, facturasDetalle.localtax1Tx);
  }

  /** Cantidad devuelta por producto en las notas crédito de esta factura (SUM(qty)). */
  async cantidadesDevueltas(idFactura: number): Promise<Map<number | null, number | null>> {
    const notas = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(eq(facturas.fkFactureSource, idFactura));
    if (notas.length === 0) return new Map();
    const filas = await this.db
      .select({
        idProducto: facturasDetalle.fkProduct,
        cantidad: sql<number | null>`SUM(${facturasDetalle.qty})`.mapWith(numeroONulo),
      })
      .from(facturasDetalle)
      .where(
        inArray(
          facturasDetalle.fkFacture,
          notas.map((n) => n.id),
        ),
      )
      .groupBy(facturasDetalle.fkProduct);
    return new Map(filas.map((f) => [f.idProducto, f.cantidad]));
  }
}

/** SUM() de DOUBLE: mysql2 lo entrega como número; null si no hay filas. */
function numeroONulo(valor: unknown): number | null {
  return valor === null || valor === undefined ? null : Number(valor);
}
