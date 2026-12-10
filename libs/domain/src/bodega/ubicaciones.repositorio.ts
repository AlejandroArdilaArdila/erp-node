import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nulo = (v: unknown) => (v === null || v === undefined ? null : n(v));
const lista = (ids: readonly number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Tipos de llx_ewm_producto_movimiento.tipo_movimiento (api_bodega.class.php). */
/** tipo_movimiento: 0, 1 y 2 son del ERP clásico; 3 (ajuste por conteo) es de erp-node. */
export const TIPO_MOVIMIENTO = { recepcion: 0, almacen: 1, salida: 2, conteo: 3 } as const;

/** Estado de llx_ewm_bodega_inicial: 0 pendiente, 10 almacenada por completo. */
export const RECEPCION_COMPLETA = 10;

/** Línea de mercancía por ubicar (llx_ewm_bodega_inicial). */
export interface LineaRecepcion {
  id: number;
  idProducto: number;
  idFactura: number;
  cantidad: number;
  almacenada: number;
  estado: number;
  idLote: number | null;
  fechaIngreso: string;
}

/** Factura con mercancía por ubicar. */
export interface FacturaPendiente {
  idFactura: number;
  lineas: number;
  unidades: number;
  fechaIngreso: string;
}

/** Rack con su pasillo (para validar una posición). */
export interface RackDePosicion {
  id: number;
  idPasillo: number;
  codigoPasillo: string;
  idAlmacen: number | null;
  niveles: number;
  estibas: number;
}

/** Lo ubicado en una posición (rack, nivel, estiba) por producto y lote. */
export interface UbicadoFila {
  id: number;
  idRack: number;
  nivel: number;
  estiba: number;
  idProducto: number;
  idLote: number | null;
  cantidad: number;
}

/** fk_statut de llx_integros_remision (remision.class.php). */
export const REMISION_VALIDADA = 1;
export const REMISION_CERRADA = 2;

/** Remisión de salida por despachar de la bodega. */
export interface RemisionPorDespachar {
  id: number;
  ref: string;
  idTercero: number;
  fecha: string;
  lineas: number;
  unidades: number;
}

/** Fila de ubicación con su rack y pasillo. */
export interface UbicadoConPosicion extends UbicadoFila {
  lado: 'izquierdo' | 'derecho';
  idPasillo: number;
  codigoPasillo: string;
  idAlmacen: number | null;
}

/** Un movimiento de la bodega con los racks de origen y destino y la posición de su fila. */
export interface MovimientoBodegaFila {
  id: number;
  tipo: number;
  cantidad: number;
  fecha: string;
  idUsuario: number | null;
  idProducto: number | null;
  idLote: number | null;
  nivel: number | null;
  estiba: number | null;
  origen: { lado: 'izquierdo' | 'derecho'; pasillo: string; idAlmacen: number | null } | null;
  destino: { lado: 'izquierdo' | 'derecho'; pasillo: string; idAlmacen: number | null } | null;
}

/**
 * Lo ubicado en la bodega de integrosewm: la mercancía recibida por ubicar
 * (llx_ewm_bodega_inicial), lo que hay en cada posición (llx_ewm_product_ubicacion: ubicacion_id
 * es el rack y coordenada lleva pasillo, rack, nivel y estiba) y sus movimientos
 * (llx_ewm_producto_movimiento). No toca el stock de los almacenes.
 */
@Injectable()
export class UbicacionesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private lineaDe(f: Fila): LineaRecepcion {
    return {
      id: n(f.rowid),
      idProducto: n(f.producto_id),
      idFactura: n(f.factura_id),
      cantidad: n(f.qty),
      almacenada: n(f.qty_almacenado),
      estado: n(f.estado),
      idLote: nulo(f.fk_product_batch),
      fechaIngreso: texto(f.fecha),
    };
  }

  /** Facturas con líneas por ubicar, la más reciente primero. */
  async facturasPendientes(): Promise<FacturaPendiente[]> {
    const filas = await this.filas(
      sql`SELECT factura_id, COUNT(*) AS lineas,
                 SUM(qty - COALESCE(qty_almacenado, 0)) AS unidades,
                 DATE_FORMAT(MIN(fecha_ingreso), '%Y-%m-%d %H:%i:%s') AS fecha
          FROM ${t('ewm_bodega_inicial')}
          WHERE estado <> ${RECEPCION_COMPLETA} AND qty > COALESCE(qty_almacenado, 0)
          GROUP BY factura_id ORDER BY factura_id DESC`,
    );
    return filas.map((f) => ({
      idFactura: n(f.factura_id),
      lineas: n(f.lineas),
      unidades: n(f.unidades),
      fechaIngreso: texto(f.fecha),
    }));
  }

  /** Líneas de la factura (todas: también las ya ubicadas); con `tx`, FOR UPDATE por id. */
  async lineasFactura(idFactura: number, tx?: LegacyEjecutor): Promise<LineaRecepcion[]> {
    const filas = await this.filas(
      sql`SELECT rowid, producto_id, factura_id, qty, COALESCE(qty_almacenado, 0) AS qty_almacenado,
                 estado, fk_product_batch,
                 DATE_FORMAT(fecha_ingreso, '%Y-%m-%d %H:%i:%s') AS fecha
          FROM ${t('ewm_bodega_inicial')} WHERE factura_id = ${idFactura}
          ORDER BY rowid ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    return filas.map((f) => this.lineaDe(f));
  }

  async sumarAlmacenada(
    tx: LegacyEjecutor,
    id: number,
    cantidad: number,
    completa: boolean,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('ewm_bodega_inicial')}
          SET qty_almacenado = COALESCE(qty_almacenado, 0) + ${cantidad}
              ${completa ? sql`, estado = ${RECEPCION_COMPLETA}` : sql``}
          WHERE rowid = ${id}`,
    );
  }

  /** Racks pedidos con su pasillo. */
  async racksDePosicion(ids: readonly number[], tx?: LegacyEjecutor): Promise<RackDePosicion[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT r.rowid, r.pasillo_id, r.niveles, r.estibas, p.name, p.almacen_id
          FROM ${t('ewm_rack')} r JOIN ${t('ewm_pasillo')} p ON p.rowid = r.pasillo_id
          WHERE r.rowid IN (${lista(ids)}) ORDER BY r.rowid ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idPasillo: n(f.pasillo_id),
      codigoPasillo: texto(f.name),
      idAlmacen: nulo(f.almacen_id),
      niveles: n(f.niveles),
      estibas: n(f.estibas),
    }));
  }

  /** Racks del pasillo (orientacion 1 izquierdo, 2 derecho), ordenados por id. */
  async racksDelPasillo(idPasillo: number) {
    const filas = await this.filas(
      sql`SELECT rowid, orientacion, niveles, estibas FROM ${t('ewm_rack')}
          WHERE pasillo_id = ${idPasillo} ORDER BY rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      orientacion: n(f.orientacion),
      niveles: n(f.niveles),
      estibas: n(f.estibas),
    }));
  }

  /** Lo ubicado (con cantidad) en los racks pedidos. */
  async ubicadoEnRacks(ids: readonly number[]): Promise<UbicadoFila[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT rowid, ubicacion_id, product_id, fk_product_batch, qty,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.estiba')) AS SIGNED) AS estiba
          FROM ${t('ewm_product_ubicacion')}
          WHERE ubicacion_id IN (${lista(ids)}) AND qty > 0
          ORDER BY ubicacion_id, nivel, estiba, rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idRack: n(f.ubicacion_id),
      nivel: n(f.nivel),
      estiba: n(f.estiba),
      idProducto: n(f.product_id),
      idLote: nulo(f.fk_product_batch),
      cantidad: n(f.qty),
    }));
  }

  /** Lo ubicado (con cantidad) en los pasillos del almacén, con su posición. */
  async ubicadoEnAlmacen(idAlmacen: number): Promise<UbicadoConPosicion[]> {
    const filas = await this.filas(
      sql`SELECT u.rowid, u.ubicacion_id, u.product_id, u.fk_product_batch, u.qty,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED) AS estiba,
                 r.orientacion, r.pasillo_id, p.name, p.almacen_id
          FROM ${t('ewm_product_ubicacion')} u
          JOIN ${t('ewm_rack')} r ON r.rowid = u.ubicacion_id
          JOIN ${t('ewm_pasillo')} p ON p.rowid = r.pasillo_id
          WHERE p.almacen_id = ${idAlmacen} AND u.qty > 0
          ORDER BY p.name, r.orientacion, nivel, estiba, u.rowid`,
    );
    return filas.map((f) => this.conPosicionDe(f));
  }

  /** Todo lo ubicado (con cantidad) en los racks, de cualquier almacén. */
  async ubicadoTodo(): Promise<UbicadoConPosicion[]> {
    const filas = await this.filas(
      sql`SELECT u.rowid, u.ubicacion_id, u.product_id, u.fk_product_batch, u.qty,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED) AS estiba,
                 r.orientacion, r.pasillo_id, p.name, p.almacen_id
          FROM ${t('ewm_product_ubicacion')} u
          JOIN ${t('ewm_rack')} r ON r.rowid = u.ubicacion_id
          JOIN ${t('ewm_pasillo')} p ON p.rowid = r.pasillo_id
          WHERE u.qty > 0
          ORDER BY p.almacen_id, p.name, r.orientacion, nivel, estiba, u.rowid`,
    );
    return filas.map((f) => this.conPosicionDe(f));
  }

  /** Movimientos entre dos fechas (inclusive), los más recientes primero; a lo sumo `limite`. */
  async movimientos(desde: string, hasta: string, limite: number): Promise<MovimientoBodegaFila[]> {
    const filas = await this.filas(
      sql`SELECT m.rowid, m.tipo_movimiento, m.qty, m.fk_user,
                 DATE_FORMAT(m.fecha_movimiento, '%Y-%m-%d %H:%i:%s') AS fecha,
                 u.product_id, u.fk_product_batch,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED) AS estiba,
                 ro.orientacion AS o_lado, po.name AS o_pasillo, po.almacen_id AS o_almacen,
                 rd.orientacion AS d_lado, pd.name AS d_pasillo, pd.almacen_id AS d_almacen
          FROM ${t('ewm_producto_movimiento')} m
          LEFT JOIN ${t('ewm_product_ubicacion')} u ON u.rowid = m.producto_ubicacion_id
          LEFT JOIN ${t('ewm_rack')} ro ON ro.rowid = m.ubicacion_origen_id
          LEFT JOIN ${t('ewm_pasillo')} po ON po.rowid = ro.pasillo_id
          LEFT JOIN ${t('ewm_rack')} rd ON rd.rowid = m.ubicacion_destino_id
          LEFT JOIN ${t('ewm_pasillo')} pd ON pd.rowid = rd.pasillo_id
          WHERE m.fecha_movimiento >= ${desde + ' 00:00:00'}
            AND m.fecha_movimiento < DATE_ADD(${hasta}, INTERVAL 1 DAY)
          ORDER BY m.fecha_movimiento DESC, m.rowid DESC
          LIMIT ${limite}`,
    );
    const rack = (lado: unknown, pasillo: unknown, almacen: unknown) =>
      pasillo === null || pasillo === undefined
        ? null
        : {
            lado: n(lado) === 2 ? ('derecho' as const) : ('izquierdo' as const),
            pasillo: texto(pasillo),
            idAlmacen: nulo(almacen),
          };
    return filas.map((f) => ({
      id: n(f.rowid),
      tipo: n(f.tipo_movimiento),
      cantidad: n(f.qty),
      fecha: texto(f.fecha),
      idUsuario: nulo(f.fk_user),
      idProducto: nulo(f.product_id),
      idLote: nulo(f.fk_product_batch),
      nivel: nulo(f.nivel),
      estiba: nulo(f.estiba),
      origen: rack(f.o_lado, f.o_pasillo, f.o_almacen),
      destino: rack(f.d_lado, f.d_pasillo, f.d_almacen),
    }));
  }

  /** Lo ubicado (con cantidad) de los productos pedidos, en cualquier almacén. */
  async ubicadoDeProductos(ids: readonly number[]): Promise<UbicadoConPosicion[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT u.rowid, u.ubicacion_id, u.product_id, u.fk_product_batch, u.qty,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED) AS estiba,
                 r.orientacion, r.pasillo_id, p.name, p.almacen_id
          FROM ${t('ewm_product_ubicacion')} u
          JOIN ${t('ewm_rack')} r ON r.rowid = u.ubicacion_id
          JOIN ${t('ewm_pasillo')} p ON p.rowid = r.pasillo_id
          WHERE u.product_id IN (${lista(ids)}) AND u.qty > 0
          ORDER BY u.product_id, p.almacen_id, p.name, r.orientacion, nivel, estiba, u.rowid`,
    );
    return filas.map((f) => this.conPosicionDe(f));
  }

  /** Remisiones de salida validadas o cerradas sin despachar de la bodega (estado 0). */
  async remisionesPorDespachar(entity: number): Promise<RemisionPorDespachar[]> {
    const filas = await this.filas(
      sql`SELECT r.rowid, r.ref, r.fk_soc, DATE_FORMAT(r.datef, '%Y-%m-%d') AS fecha,
                 COUNT(d.rowid) AS lineas, COALESCE(SUM(d.qty), 0) AS unidades
          FROM ${t('integros_remision')} r
          JOIN ${t('integros_remisiondet')} d ON d.fk_remision = r.rowid AND d.fk_product > 0
            AND d.product_type = 0
          WHERE r.entity = ${entity} AND COALESCE(r.estado, 0) = 0
            AND r.fk_statut IN (${REMISION_VALIDADA}, ${REMISION_CERRADA})
          GROUP BY r.rowid, r.ref, r.fk_soc, r.datef ORDER BY r.rowid DESC`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref),
      idTercero: n(f.fk_soc),
      fecha: texto(f.fecha),
      lineas: n(f.lineas),
      unidades: n(f.unidades),
    }));
  }

  /** Cabecera de la remisión de la entidad; con `tx`, FOR UPDATE. */
  async remision(
    entity: number,
    id: number,
    tx?: LegacyEjecutor,
  ): Promise<{
    id: number;
    ref: string;
    idTercero: number;
    estado: number;
    fkStatut: number;
  } | null> {
    const filas = await this.filas(
      sql`SELECT rowid, ref, fk_soc, COALESCE(estado, 0) AS estado, fk_statut
          FROM ${t('integros_remision')} WHERE rowid = ${id} AND entity = ${entity}
          ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    const f = filas[0];
    return f
      ? {
          id: n(f.rowid),
          ref: texto(f.ref),
          idTercero: n(f.fk_soc),
          estado: n(f.estado),
          fkStatut: n(f.fk_statut),
        }
      : null;
  }

  /** Líneas de producto (no servicios) de la remisión, con su detalle de lotes. */
  async lineasRemision(
    id: number,
    tx?: LegacyEjecutor,
  ): Promise<Array<{ id: number; idProducto: number; cantidad: number; lotes: string }>> {
    const filas = await this.filas(
      sql`SELECT rowid, fk_product, qty, detalle_lotes FROM ${t('integros_remisiondet')}
          WHERE fk_remision = ${id} AND fk_product > 0 AND product_type = 0 ORDER BY rang, rowid`,
      tx,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product),
      cantidad: n(f.qty),
      lotes: texto(f.detalle_lotes),
    }));
  }

  /** Marca la remisión despachada de la bodega; false si ya lo estaba. */
  async marcarDespachada(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('integros_remision')} SET estado = 1
          WHERE rowid = ${id} AND COALESCE(estado, 0) = 0`,
    );
    return Number((r as unknown as { affectedRows: number }).affectedRows) === 1;
  }

  /** Filas de ubicación pedidas con su rack y pasillo, FOR UPDATE ordenadas por id. */
  async ubicacionesParaMover(
    tx: LegacyEjecutor,
    ids: readonly number[],
  ): Promise<UbicadoConPosicion[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT u.rowid, u.ubicacion_id, u.product_id, u.fk_product_batch, u.qty,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.nivel')) AS SIGNED) AS nivel,
                 CAST(JSON_UNQUOTE(JSON_EXTRACT(u.coordenada, '$.estiba')) AS SIGNED) AS estiba,
                 r.orientacion, r.pasillo_id, p.name, p.almacen_id
          FROM ${t('ewm_product_ubicacion')} u
          LEFT JOIN ${t('ewm_rack')} r ON r.rowid = u.ubicacion_id
          LEFT JOIN ${t('ewm_pasillo')} p ON p.rowid = r.pasillo_id
          WHERE u.rowid IN (${lista(ids)}) ORDER BY u.rowid FOR UPDATE`,
      tx,
    );
    return filas.map((f) => this.conPosicionDe(f));
  }

  private conPosicionDe(f: Fila): UbicadoConPosicion {
    return {
      id: n(f.rowid),
      idRack: n(f.ubicacion_id),
      nivel: n(f.nivel),
      estiba: n(f.estiba),
      idProducto: n(f.product_id),
      idLote: nulo(f.fk_product_batch),
      cantidad: n(f.qty),
      lado: n(f.orientacion) === 2 ? 'derecho' : 'izquierdo',
      idPasillo: n(f.pasillo_id),
      codigoPasillo: texto(f.name),
      idAlmacen: nulo(f.almacen_id),
    };
  }

  /** Deja la cantidad contada si la del sistema sigue igual; false si cambió mientras tanto. */
  async fijarCantidad(
    tx: LegacyEjecutor,
    id: number,
    sistema: number,
    contado: number,
  ): Promise<boolean> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('ewm_product_ubicacion')} SET qty = ${contado}
          WHERE rowid = ${id} AND qty = ${sistema}`,
    );
    return Number((r as unknown as { affectedRows: number }).affectedRows) === 1;
  }

  /** Resta si alcanza (UPDATE condicionado); false si no alcanzó. */
  async restarUbicacion(tx: LegacyEjecutor, id: number, cantidad: number): Promise<boolean> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('ewm_product_ubicacion')} SET qty = qty - ${cantidad}
          WHERE rowid = ${id} AND qty >= ${cantidad}`,
    );
    return Number((r as unknown as { affectedRows: number }).affectedRows) === 1;
  }

  /** La fila de ese producto y lote en esa posición, FOR UPDATE (null si no hay). */
  async ubicacionExistente(
    tx: LegacyEjecutor,
    idRack: number,
    nivel: number,
    estiba: number,
    idProducto: number,
    idLote: number | null,
  ): Promise<number | null> {
    const filas = await this.filas(
      sql`SELECT rowid FROM ${t('ewm_product_ubicacion')}
          WHERE ubicacion_id = ${idRack} AND product_id = ${idProducto}
            AND fk_product_batch <=> ${idLote}
            AND CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.nivel')) AS SIGNED) = ${nivel}
            AND CAST(JSON_UNQUOTE(JSON_EXTRACT(coordenada, '$.estiba')) AS SIGNED) = ${estiba}
          ORDER BY rowid LIMIT 1 FOR UPDATE`,
      tx,
    );
    return filas.length ? n(filas[0].rowid) : null;
  }

  async sumarUbicacion(tx: LegacyEjecutor, id: number, cantidad: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('ewm_product_ubicacion')} SET qty = qty + ${cantidad} WHERE rowid = ${id}`,
    );
  }

  async crearUbicacion(
    tx: LegacyEjecutor,
    u: {
      idProducto: number;
      idRack: number;
      idPasillo: number;
      nivel: number;
      estiba: number;
      cantidad: number;
      idLote: number | null;
      ahora: string;
    },
  ): Promise<number> {
    // Mismo orden de claves que registrarUbicacion (recepciones.lib.php).
    const coordenada = JSON.stringify({
      pasillo_id: u.idPasillo,
      rack_id: u.idRack,
      nivel: u.nivel,
      estiba: u.estiba,
    });
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('ewm_product_ubicacion')}
            (product_id, ubicacion_id, qty, fecha_asignacion, coordenada, fk_product_batch)
          VALUES (${u.idProducto}, ${u.idRack}, ${u.cantidad}, ${u.ahora}, ${coordenada}, ${u.idLote})`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async registrarMovimiento(
    tx: LegacyEjecutor,
    m: {
      idUbicacion: number;
      tipo: number;
      cantidad: number;
      idRackOrigen: number | null;
      idRackDestino: number | null;
      ahora: string;
      idUsuario: number;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('ewm_producto_movimiento')}
            (producto_ubicacion_id, tipo_movimiento, qty, ubicacion_origen_id,
             ubicacion_destino_id, fecha_movimiento, fk_user)
          VALUES (${m.idUbicacion}, ${m.tipo}, ${m.cantidad}, ${m.idRackOrigen},
                  ${m.idRackDestino}, ${m.ahora}, ${m.idUsuario})`,
    );
  }
}
