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

  buscarProductos(entity: number, buscar: string | undefined) {
    const q = (buscar ?? '').trim().slice(0, 100);
    return q ? this.repositorio.buscarProductos(q, entity) : Promise.resolve([]);
  }
}
