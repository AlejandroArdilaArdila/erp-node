import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import {
  CAMPOS_HISTORIAL_ORDENES,
  HistorialOrdenesSugeridasRepositorio,
  type OrdenSugeridaHistorial,
} from './historial-ordenes-sugeridas.repositorio.js';

/**
 * Historial de órdenes creadas desde Compras sugeridas (pestaña "Historial de órdenes" de
 * integros, listHistorialOrdenes): grilla del servidor con la ref, el estado y el total actuales de
 * cada orden; las eliminadas no salen.
 *
 * Corrige integros: no filtraba la empresa ni el alcance del usuario (veía órdenes de proveedores
 * o almacenes que no puede abrir); aquí, las mismas reglas del listado de órdenes de compra.
 */
@Injectable()
export class HistorialOrdenesSugeridasService {
  constructor(
    private readonly repositorio: HistorialOrdenesSugeridasRepositorio,
    private readonly alcance: AlcanceComprasService,
  ) {}

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ filas: OrdenSugeridaHistorial[]; total: number }> {
    const consulta = validarConsulta(CAMPOS_HISTORIAL_ORDENES, entrada);
    return this.repositorio.consultar(consulta, await this.alcance.alcance(actor, tiene));
  }
}
