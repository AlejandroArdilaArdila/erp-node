import { Injectable } from '@nestjs/common';
import { MAX_FILAS_GRILLA, validarConsulta } from '@erp/database';
import {
  type AlcanceTerceros,
  CAMPOS_TERCERO,
  ListadoTercerosRepositorio,
  type TerceroFila,
} from './listado-terceros.repositorio.js';

/** Máximo de filas por página (la grilla ofrece 50, 100, 200 y 500, como la de Dolibarr). */
export const MAX_FILAS = MAX_FILAS_GRILLA;

/** Listado de terceros para la grilla de la aplicación web (paginado, filtrado y ordenado). */
@Injectable()
export class ListadoTercerosService {
  constructor(private readonly repositorio: ListadoTercerosRepositorio) {}

  async consultar(
    entrada: unknown,
    alcance: AlcanceTerceros,
  ): Promise<{ filas: TerceroFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_TERCERO, entrada), alcance);
  }
}
