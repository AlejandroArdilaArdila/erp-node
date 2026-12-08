import { Injectable } from '@nestjs/common';
import { ConfigInformesService } from './costos/config-informes.service.js';
import { OpcionesInformesRepositorio } from './opciones-informes.repositorio.js';
import type { OpcionSelector } from './rentabilidad/selectores-rentabilidad.repositorio.js';

/** Listas comunes de los parámetros de los informes web. */
export interface OpcionesInformes {
  usuarios: OpcionSelector[];
  categoriasProducto: OpcionSelector[];
  categoriasProveedor: OpcionSelector[];
  /** Vacía si la empresa no maneja centros de costo (MAIN_INFO_COSTCENTER ≠ 1). */
  centrosCosto: OpcionSelector[];
  centroCostoActivo: boolean;
}

@Injectable()
export class OpcionesInformesService {
  constructor(
    private readonly repositorio: OpcionesInformesRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  async opciones(entity: number): Promise<OpcionesInformes> {
    const centroCostoActivo = await this.config.centroCostoActivo();
    const [usuarios, categoriasProducto, categoriasProveedor, centrosCosto] = await Promise.all([
      this.repositorio.usuarios(entity),
      this.repositorio.categorias(entity, 0),
      this.repositorio.categorias(entity, 1),
      centroCostoActivo ? this.repositorio.centrosCosto() : Promise.resolve([]),
    ]);
    return { usuarios, categoriasProducto, categoriasProveedor, centrosCosto, centroCostoActivo };
  }
}
