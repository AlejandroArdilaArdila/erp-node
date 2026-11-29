import { Injectable } from '@nestjs/common';
import { ProductosRepositorio } from './productos.repositorio.js';

/** Datos de productos para otros dominios, que no consultan llx_product directamente. */
@Injectable()
export class ProductosService {
  constructor(private readonly productos: ProductosRepositorio) {}

  /**
   * `label` de cada producto pedido. Los que no existen no aparecen en el mapa.
   * Los ids repetidos se consultan una sola vez.
   */
  async etiquetasPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.productos.etiquetasPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.etiqueta]));
  }
}
