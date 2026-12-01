import { Injectable } from '@nestjs/common';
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
}
