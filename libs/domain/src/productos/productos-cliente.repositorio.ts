import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  productos,
  productosCliente,
  productosExtrafields,
} from '@erp/database';
import { asc, eq } from 'drizzle-orm';

/** llx_integros_producto_cliente: productos asignados a cada cliente. Solo lectura. */
@Injectable()
export class ProductosClienteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Productos del cliente con su código de barras, stock y características, por nombre. */
  delCliente(idCliente: number) {
    return this.db
      .select({
        rowid: productosCliente.rowid,
        fkSoc: productosCliente.fkSoc,
        fkProduct: productosCliente.fkProduct,
        referencia: productosCliente.referencia,
        nombre: productosCliente.nombre,
        cantidadTipica: productosCliente.cantidadTipica,
        fechaCreacion: productosCliente.fechaCreacion,
        barcode: productos.barcode,
        stock: productos.stock,
        caracteristicas: productosExtrafields.caracteristicas,
      })
      .from(productosCliente)
      .leftJoin(productos, eq(productos.rowid, productosCliente.fkProduct))
      .leftJoin(productosExtrafields, eq(productosExtrafields.fkObject, productosCliente.fkProduct))
      .where(eq(productosCliente.fkSoc, idCliente))
      .orderBy(asc(productosCliente.nombre), asc(productosCliente.rowid));
  }

  /** Todas las asignaciones (cliente, producto), por nombre. */
  todas() {
    return this.db
      .select({ fkSoc: productosCliente.fkSoc, fkProduct: productosCliente.fkProduct })
      .from(productosCliente)
      .orderBy(asc(productosCliente.nombre), asc(productosCliente.rowid));
  }
}
