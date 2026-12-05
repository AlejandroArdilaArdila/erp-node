import { Injectable } from '@nestjs/common';
import {
  type CompraDeProducto,
  type ResumenVentasProducto,
  VentasProductosRepositorio,
} from './ventas-productos.repositorio.js';

/** Ventana de tiempo 'Y-m-d H:i:s' (hora local, inclusiva). */
export interface VentanaVentas {
  desde: string;
  hasta: string;
}

/**
 * Ventas de productos en una ventana de tiempo, para otros dominios (resumen de promociones).
 * Cuenta las facturas validadas o pagadas creadas en la ventana; las notas crédito restan
 * unidades y valor; las líneas de regalo (special_code 99) se cuentan aparte.
 */
@Injectable()
export class VentasProductosService {
  constructor(private readonly repositorio: VentasProductosRepositorio) {}

  async resumen(
    productos: number[],
    ventana: VentanaVentas,
    entity: number,
  ): Promise<Map<number, ResumenVentasProducto>> {
    const filas = await this.repositorio.resumen(
      [...new Set(productos)],
      ventana.desde,
      ventana.hasta,
      entity,
    );
    return new Map(filas.map((f) => [f.idProducto, f]));
  }

  /** Líneas de venta (hasta `maximo`); `completo` es falso si hay más. */
  async compras(
    productos: number[],
    ventana: VentanaVentas,
    entity: number,
    maximo = 1000,
  ): Promise<{ compras: CompraDeProducto[]; completo: boolean }> {
    const filas = await this.repositorio.compras(
      [...new Set(productos)],
      ventana.desde,
      ventana.hasta,
      entity,
      maximo + 1,
    );
    return { compras: filas.slice(0, maximo), completo: filas.length <= maximo };
  }

  compradores(
    ventanas: Array<{ clave: number; productos: number[] } & VentanaVentas>,
    entity: number,
  ): Promise<Map<number, number>> {
    return this.repositorio.compradores(ventanas, entity);
  }
}
