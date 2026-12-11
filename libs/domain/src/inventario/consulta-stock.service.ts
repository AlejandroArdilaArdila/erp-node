import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  type BodegaFila,
  CAMPOS_BODEGA,
  CAMPOS_EXISTENCIA,
  CAMPOS_MOVIMIENTO,
  ConsultaStockRepositorio,
  type ExistenciaFila,
  type MovimientoFila,
} from './consulta-stock.repositorio.js';
import { calcularKardex, type Kardex } from './kardex.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export interface KardexProducto extends Kardex {
  producto: { id: number; ref: string; nombre: string | null };
}

export interface ResumenStock {
  bodegas: number;
  /** Productos con existencias distintas de cero. */
  productos: number;
  /** Existencias negativas (producto y bodega). */
  negativos: number;
  /** Valor al costo de las existencias positivas (texto decimal). */
  valorCosto: string;
  causas: Array<{ codigo: string; nombre: string }>;
}

/**
 * Stock y almacenes de la aplicación web (consulta): bodegas, movimientos y existencias, en
 * grillas paginadas, filtradas y ordenadas en el servidor. Solo lectura.
 */
@Injectable()
export class ConsultaStockService {
  constructor(private readonly repositorio: ConsultaStockRepositorio) {}

  async resumen(entity: number): Promise<ResumenStock> {
    const [r, causas] = await Promise.all([
      this.repositorio.resumen(entity),
      this.repositorio.causas(),
    ]);
    return { ...r, causas };
  }

  bodegas(entity: number, entrada: unknown): Promise<{ filas: BodegaFila[]; total: number }> {
    return this.repositorio.bodegas(validarConsulta(CAMPOS_BODEGA, entrada), entity);
  }

  movimientos(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: MovimientoFila[]; total: number }> {
    return this.repositorio.movimientos(validarConsulta(CAMPOS_MOVIMIENTO, entrada), entity);
  }

  existencias(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ExistenciaFila[]; total: number }> {
    return this.repositorio.existencias(validarConsulta(CAMPOS_EXISTENCIA, entrada), entity);
  }

  /**
   * Kárdex de un producto (opcionalmente de una bodega) entre dos fechas, valorizado por promedio
   * ponderado recorriendo toda su historia (calcularKardex).
   */
  async kardex(
    entity: number,
    c: { producto?: string; bodega?: string; desde?: string; hasta?: string },
  ): Promise<KardexProducto> {
    const id = Number(c.producto);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException({ error: 'Elija un producto para ver el kárdex.' });
    }
    const bodega = Number(c.bodega);
    const desde = c.desde && FECHA.test(c.desde) ? c.desde : null;
    const hasta = c.hasta && FECHA.test(c.hasta) ? c.hasta : null;
    const producto = await this.repositorio.producto(id, entity);
    if (!producto) throw new NotFoundException({ error: 'El producto no existe.' });
    const historia = await this.repositorio.historiaProducto(
      id,
      Number.isInteger(bodega) && bodega > 0 ? bodega : null,
      hasta,
    );
    const { pmp, ...datos } = producto;
    return { producto: datos, ...calcularKardex(historia, desde, pmp) };
  }

  // ── Para otros dominios (dotación de nómina): solo lectura ──────────────────────────────

  /** Bodegas abiertas para elegir de dónde sale o a dónde vuelve un producto. */
  bodegasAbiertas(entity: number) {
    return this.repositorio.bodegasAbiertas(entity);
  }

  /** Existencia de cada producto en la bodega (texto decimal; '0' si no hay fila). */
  async existenciasEn(productos: readonly number[], bodega: number): Promise<Map<number, string>> {
    const ids = [...new Set(productos)].filter((p) => p > 0);
    const out = new Map(ids.map((id) => [id, '0']));
    if (ids.length === 0 || bodega <= 0) return out;
    for (const f of await this.repositorio.existenciasEn(ids, bodega)) out.set(f.id, f.existencia);
    return out;
  }

  /** Número de lote de cada lote pedido (los que no existen no aparecen). */
  async lotesPorIds(ids: readonly number[]): Promise<Map<number, string>> {
    const lista = [...new Set(ids)].filter((p) => p > 0);
    if (lista.length === 0) return new Map();
    return new Map((await this.repositorio.lotesPorIds(lista)).map((f) => [f.id, f.lote]));
  }

  /** Productos para la línea de un documento, por texto (mínimo 2 caracteres). */
  buscarParaDocumento(entity: number, buscar: string) {
    const q = buscar.trim().slice(0, 100);
    return q.length < 2
      ? Promise.resolve([])
      : this.repositorio.productosParaDocumento({ buscar: q }, entity);
  }

  /** Productos de la entidad con esas referencias exactas (para cargar un archivo). */
  productosPorRefsParaDocumento(entity: number, refs: string[]) {
    const unicas = [...new Set(refs.map((r) => r.trim()).filter((r) => r !== ''))];
    return this.repositorio.productosParaDocumento({ refs: unicas }, entity);
  }

  /** El producto para la línea de un documento, o null si no es de la entidad. */
  async productoParaDocumento(entity: number, id: number) {
    return (await this.repositorio.productosParaDocumento({ id }, entity))[0] ?? null;
  }

  /** Lotes con existencia del producto en la entidad, los que vencen primero arriba. */
  lotesDeProducto(idProducto: number, entity: number) {
    return this.repositorio.lotesDeProducto(idProducto, entity);
  }

  /** Ficha corta (ref, nombre, tipo, lotes) de los productos de la entidad. */
  productosPorIds(ids: readonly number[], entity: number) {
    const lista = [...new Set(ids)].filter((p) => p > 0);
    return lista.length ? this.repositorio.productosPorIds(lista, entity) : Promise.resolve([]);
  }

  /** Productos almacenables sin lote (búsqueda), más los ya elegidos. */
  buscarAlmacenables(entity: number, buscar: string | undefined, incluir: readonly number[]) {
    const q = (buscar ?? '').trim().slice(0, 100);
    return this.repositorio.buscarAlmacenables(
      q,
      [...new Set(incluir)].filter((p) => p > 0),
      entity,
    );
  }

  /** Causas de movimiento de integros activas, con su cuenta contable. */
  causasActivas() {
    return this.repositorio.causasActivas();
  }

  buscarProductos(entity: number, buscar: string | undefined) {
    const q = (buscar ?? '').trim().slice(0, 100);
    return q ? this.repositorio.buscarProductos(q, entity) : Promise.resolve([]);
  }
}
