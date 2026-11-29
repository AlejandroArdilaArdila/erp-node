import { Injectable } from '@nestjs/common';
import { AlmacenesService } from '@erp/domain/inventario';
import { AperturasRepositorio } from './aperturas.repositorio.js';

/** Almacén y sucursal en que se abrió una caja. */
export interface UbicacionCaja {
  almacen: string | null;
  sucursal: string | null;
}

const SIN_UBICACION: UbicacionCaja = { almacen: null, sucursal: null };

/**
 * Nombre del almacén (llx_entrepot.ref) y de su sucursal según la
 * configuración de sucursales de las terminales: almacén →
 * pos_cash_sucursal_almacen → pos_cash_sucursal → entrepot.ref (nombreSucursal()
 * de apipos). Uso interno del dominio pos.
 */
@Injectable()
export class UbicacionesCaja {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly almacenes: AlmacenesService,
  ) {}

  /** Ubicación de cada almacén pedido; los ids 0/NULL quedan sin ubicación. */
  async describir(ids: Array<number | null>): Promise<(id: number | null) => UbicacionCaja> {
    const unicos = [...new Set(ids.filter((id): id is number => !!id))];
    if (unicos.length === 0) return () => SIN_UBICACION;

    const candidatas = new Map(
      await Promise.all(
        unicos.map(async (id) => [id, await this.aperturas.sucursalesDeAlmacen(id)] as const),
      ),
    );
    const refs = await this.almacenes.refsPorIds([...unicos, ...[...candidatas.values()].flat()]);

    const sucursales = new Map<number, string>();
    for (const [idAlmacen, idsSucursal] of candidatas) {
      // apipos: INNER JOIN con entrepot y ->value(): la primera sucursal que existe.
      const ref = idsSucursal.map((id) => refs.get(id)).find((r) => r !== undefined);
      if (ref !== undefined) sucursales.set(idAlmacen, ref);
    }
    return (id) =>
      id ? { almacen: refs.get(id) ?? null, sucursal: sucursales.get(id) ?? null } : SIN_UBICACION;
  }
}
