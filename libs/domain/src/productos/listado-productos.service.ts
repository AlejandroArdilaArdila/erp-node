import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  CAMPOS_PRODUCTO,
  ListadoProductosRepositorio,
  type ProductoFila,
} from './listado-productos.repositorio.js';

/** Listado de productos para la grilla de la aplicación web (paginado, filtrado y ordenado). */
@Injectable()
export class ListadoProductosService {
  constructor(private readonly repositorio: ListadoProductosRepositorio) {}

  consultar(entity: number, entrada: unknown): Promise<{ filas: ProductoFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PRODUCTO, entrada), entity);
  }
}
