import { Inject, Injectable } from '@nestjs/common';
import {
  ConsultasPdoLegado,
  facturas,
  facturasDetalle,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
} from '@erp/database';
import { and, asc, desc, eq, inArray, like, type SQL } from 'drizzle-orm';
import { eliminarCotizacion, eliminarItemCotizacion } from './venta-pos-cotizacion-borrado.js';
import { candadoDeVenta } from './venta-pos.repositorio.js';

/** Cotización (borrador `(PROV…)`) para el listado. */
export interface CotizacionListado {
  id: number;
  ref: string;
  fecha: string | null;
  total: number | null;
  notaPrivada: string | null;
  ultimaModificacion: string | null;
  idCliente: number;
  idUsuarioModifico: number | null;
  idUsuarioAutor: number | null;
  refLocal: string | null;
  enPedido: number | null;
  bloqueoUsuario: number | null;
}

/** Línea de factura para el detalle de la cotización. */
export interface LineaCotizacion {
  id: number;
  idProducto: number | null;
  cantidad: number | null;
  precio: number | null;
  totalIva: number | null;
  total: number | null;
  descuento: number | null;
  porIva: number | null;
  fechaCreacion: string | null;
}

/** Campos de la cotización en facture_extrafields. */
export interface ExtrasCotizacion {
  bloqueoUsuario: number | null;
  enPedido: number | null;
  refLocal: string | null;
}

/** Cotizaciones del POS: lecturas, bloqueo, encabezado y los procedimientos de borrado. */
@Injectable()
export class CotizacionesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly consultas: ConsultasPdoLegado,
  ) {}

  /** Borradores provisionales (ref '(PROV…', fk_statut 0, type 0), del más nuevo al más viejo. */
  async provisionales(filtro: {
    idCliente?: number;
    idFactura?: number;
    limite?: number;
  }): Promise<CotizacionListado[]> {
    const condiciones: SQL[] = [
      like(facturas.ref, '(PROV%'),
      eq(facturas.fkStatut, 0),
      eq(facturas.type, 0),
    ];
    if (filtro.idCliente !== undefined) condiciones.push(eq(facturas.fkSoc, filtro.idCliente));
    if (filtro.idFactura !== undefined) condiciones.push(eq(facturas.rowid, filtro.idFactura));
    const consulta = this.db
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        fecha: facturas.datec,
        total: facturas.totalTtc,
        notaPrivada: facturas.notePrivate,
        ultimaModificacion: facturas.tms,
        idCliente: facturas.fkSoc,
        idUsuarioModifico: facturas.fkUserModif,
        idUsuarioAutor: facturas.fkUserAuthor,
        refLocal: facturasExtrafields.refLocal,
        enPedido: facturasExtrafields.enPedido,
        bloqueoUsuario: facturasExtrafields.bloqueoUsuario,
      })
      .from(facturas)
      .leftJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(and(...condiciones))
      .orderBy(desc(facturas.rowid));
    return filtro.limite !== undefined ? consulta.limit(filtro.limite) : consulta;
  }

  /** Encabezado de la factura (cualquier estado) con su ref_local. */
  async encabezado(id: number) {
    const [fila] = await this.db
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        fecha: facturas.datec,
        total: facturas.totalTtc,
        idCliente: facturas.fkSoc,
        notaPrivada: facturas.notePrivate,
        refLocal: facturasExtrafields.refLocal,
      })
      .from(facturas)
      .leftJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(eq(facturas.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** Líneas de la factura, en el orden en que se crearon (rowid). */
  lineas(id: number): Promise<LineaCotizacion[]> {
    return this.db
      .select({
        id: facturasDetalle.rowid,
        idProducto: facturasDetalle.fkProduct,
        cantidad: facturasDetalle.qty,
        precio: facturasDetalle.subprice,
        totalIva: facturasDetalle.totalTva,
        total: facturasDetalle.totalTtc,
        descuento: facturasDetalle.remisePercent,
        porIva: facturasDetalle.tvaTx,
        fechaCreacion: facturasDetalle.fechaCreacion,
      })
      .from(facturasDetalle)
      .where(eq(facturasDetalle.fkFacture, id))
      .orderBy(asc(facturasDetalle.rowid));
  }

  /**
   * ref de la factura. Dentro de una transacción (`tx`) la fila queda bloqueada
   * (FOR UPDATE) hasta el commit.
   */
  async ref(id: number, tx?: LegacyTx): Promise<string | null> {
    const consulta = (tx ?? this.db)
      .select({ ref: facturas.ref })
      .from(facturas)
      .where(eq(facturas.rowid, id))
      .limit(1);
    const [fila] = tx ? await consulta.for('update') : await consulta;
    return fila?.ref ?? null;
  }

  /** Encabezado bloqueado (FOR UPDATE) para cambiar cliente o nota. */
  async encabezadoParaActualizar(tx: LegacyTx, id: number) {
    const [fila] = await tx
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        idCliente: facturas.fkSoc,
        notaPrivada: facturas.notePrivate,
      })
      .from(facturas)
      .where(eq(facturas.rowid, id))
      .limit(1)
      .for('update');
    return fila ?? null;
  }

  async extras(id: number, ej: LegacyEjecutor = this.db): Promise<ExtrasCotizacion | null> {
    const [fila] = await ej
      .select({
        bloqueoUsuario: facturasExtrafields.bloqueoUsuario,
        enPedido: facturasExtrafields.enPedido,
        refLocal: facturasExtrafields.refLocal,
      })
      .from(facturasExtrafields)
      .where(eq(facturasExtrafields.fkObject, id))
      .limit(1);
    return fila ?? null;
  }

  /** fk_object de la factura con ese ref_local (la primera). */
  async idPorRefLocal(refLocal: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: facturasExtrafields.fkObject })
      .from(facturasExtrafields)
      .where(eq(facturasExtrafields.refLocal, refLocal))
      .orderBy(asc(facturasExtrafields.rowid))
      .limit(1);
    return fila?.id ?? null;
  }

  /** Guarda bloqueo_usuario (crea la fila de extrafields si no existe; fk_object es único). */
  async guardarBloqueo(tx: LegacyTx, id: number, idUsuario: number): Promise<void> {
    await tx
      .insert(facturasExtrafields)
      .values({ fkObject: id, bloqueoUsuario: idUsuario })
      .onDuplicateKeyUpdate({ set: { bloqueoUsuario: idUsuario } });
  }

  /** Guarda en_pedido (crea la fila de extrafields si no existe; fk_object es único). */
  async guardarEnPedido(tx: LegacyTx, id: number, enPedido: 1 | null): Promise<void> {
    await tx
      .insert(facturasExtrafields)
      .values({ fkObject: id, enPedido })
      .onDuplicateKeyUpdate({ set: { enPedido } });
  }

  async actualizarEncabezado(
    tx: LegacyTx,
    id: number,
    cambios: { fkSoc?: number; notePrivate?: string; fkUserModif: number },
  ): Promise<void> {
    await tx.update(facturas).set(cambios).where(eq(facturas.rowid, id));
  }

  /**
   * CALL de un procedimiento de borrado con el mismo candado que la venta de
   * esa cotización (por su ref_local): un borrado no se cruza con un
   * ticket/payment de la misma cotización en curso.
   */
  llamarConCandadoDeVenta(
    procedimiento: 'sp_pos_cotizacion_eliminar_item' | 'sp_pos_cotizacion_eliminar_factura',
    valores: unknown[],
    refLocal: string,
    nativa = false,
  ): Promise<Record<string, unknown>> {
    if (nativa) {
      // Etapa 13: en TypeScript, mismo candado y misma fila de respuesta.
      return this.consultas.sesion(async (s) => {
        await s.bloquear(candadoDeVenta(refLocal), 15);
        return procedimiento === 'sp_pos_cotizacion_eliminar_item'
          ? { ...(await eliminarItemCotizacion(s, valores[0], valores[1], valores[2], valores[3])) }
          : { ...(await eliminarCotizacion(s, valores[0])) };
      });
    }
    return this.consultas.llamarProcedimientoConBloqueo(
      procedimiento,
      valores,
      candadoDeVenta(refLocal),
    );
  }

  /** De esos ids, los de las facturas que existen. */
  async idsExistentes(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const filas = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(inArray(facturas.rowid, ids));
    return new Set(filas.map((f) => f.id));
  }

  /** ref_local de las cotizaciones todavía provisionales (ref '(PROV…'). */
  async refLocalesProvisionales(): Promise<string[]> {
    const filas = await this.db
      .selectDistinct({ refLocal: facturasExtrafields.refLocal })
      .from(facturasExtrafields)
      .innerJoin(facturas, eq(facturas.rowid, facturasExtrafields.fkObject))
      .where(like(facturas.ref, '(PROV%'));
    return filas.flatMap((f) => (f.refLocal ? [f.refLocal] : []));
  }
}
