import { Injectable } from '@nestjs/common';
import {
  type CuentaBancaria,
  type FacturaDeApertura,
  type FacturaPorRefLocal,
  type FacturaPos,
  type FacturaSincronizada,
  type FiltroFacturasPos,
  FacturasPosRepositorio,
  type ImpuestoPorTasa,
  type VentaPorProducto,
} from './facturas-pos.repositorio.js';

export type {
  CuentaBancaria,
  FacturaDeApertura,
  FacturaPorRefLocal,
  FacturaPos,
  FacturaSincronizada,
  FiltroFacturasPos,
  ImpuestoPorTasa,
  VentaPorProducto,
};

/** Consultas de facturas del POS para otros dominios (caja, informes). */
@Injectable()
export class FacturasPosService {
  constructor(private readonly facturas: FacturasPosRepositorio) {}

  /** ref y cliente (fk_soc) de una factura, o null si no existe. */
  refYCliente(id: number) {
    return this.facturas.refYCliente(id);
  }

  /** Facturas vendidas en una apertura de caja (opcionalmente por tipo y estado). */
  deApertura(filtro: FiltroFacturasPos): Promise<FacturaPos[]> {
    return this.facturas.deApertura(filtro);
  }

  /** Facturas validadas o pagadas (estándar y notas crédito) de varias aperturas. */
  deAperturas(ids: number[]): Promise<FacturaDeApertura[]> {
    return this.facturas.deAperturas(ids);
  }

  /** Facturas y notas de la apertura sincronizadas después de `desde` (hora de la columna fechas). */
  sincronizadasDespuesDe(idApertura: number, desde: string): Promise<FacturaSincronizada[]> {
    return this.facturas.sincronizadasDespuesDe(idApertura, desde);
  }

  /** IVA por tasa (base y valor netos) de las facturas y notas de las aperturas. */
  impuestosDeAperturas(ids: number[]): Promise<ImpuestoPorTasa[]> {
    return this.facturas.impuestosDeAperturas(ids);
  }

  /** Vendido y devuelto por producto en las aperturas (`productos` null: todos). */
  ventasPorProductoDeAperturas(
    ids: number[],
    productos: number[] | null,
  ): Promise<VentaPorProducto[]> {
    return this.facturas.ventasPorProductoDeAperturas(ids, productos);
  }

  /** Facturas del ERP con esas referencias del POS (ref_local). */
  porRefLocal(refs: string[]): Promise<FacturaPorRefLocal[]> {
    return this.facturas.porRefLocal(refs);
  }

  /** Métodos de pago del POS (cuentas bancarias abiertas): id → nombre. */
  async metodosPago(): Promise<Map<number, string>> {
    const cuentas = await this.facturas.cuentasAbiertas();
    return new Map(cuentas.map((c) => [c.id, c.nombre]));
  }

  /** Todas las cuentas (también cerradas), la de caja ('LIQ') primero. */
  todasLasCuentas(): Promise<CuentaBancaria[]> {
    return this.facturas.todasLasCuentas();
  }
}
