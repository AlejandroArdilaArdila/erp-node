import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AlmacenesService } from '@erp/domain/inventario';
import type { AlcanceFacturasProveedor } from './facturas-proveedor.repositorio.js';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (el administrador, todos). */
export type TienePermisoCompras = (permiso: string) => boolean;

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());

/**
 * Qué documentos de compra (facturas y órdenes) ve el usuario: su empresa; sin
 * `societe.client.voir`, solo los terceros de los que es comercial; y con compras por almacén
 * (PRECIOS_COMPRA_POR_ALMACEN sin `integros.almacenes.cualquiera`), los de su almacén asignado y
 * sus hijos, más los que no tienen almacén (la regla de las fichas de integros).
 */
@Injectable()
export class AlcanceComprasService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly almacenes: AlmacenesService,
  ) {}

  /** Compras por almacén activas (isModEnabled('precios') && PRECIOS_COMPRA_POR_ALMACEN). */
  async comprasPorAlmacen(): Promise<boolean> {
    const v = await this.constantes.valores(['MAIN_MODULE_PRECIOS', 'PRECIOS_COMPRA_POR_ALMACEN']);
    return (
      activa(v.get('MAIN_MODULE_PRECIOS')) &&
      (Number.parseInt(v.get('PRECIOS_COMPRA_POR_ALMACEN') ?? '', 10) || 0) !== 0
    );
  }

  async alcance(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
  ): Promise<AlcanceFacturasProveedor> {
    const todos = actor.admin || tiene('societe.client.voir');
    const libre = actor.admin || tiene('integros.almacenes.cualquiera');
    return {
      entidad: actor.entity,
      comercial: todos ? null : actor.id,
      almacenes:
        libre || !(await this.comprasPorAlmacen())
          ? null
          : await this.almacenes.permitidosDeUsuario(actor.id),
    };
  }
}
