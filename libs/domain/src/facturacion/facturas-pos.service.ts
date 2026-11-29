import { Injectable } from '@nestjs/common';
import {
  type FacturaPos,
  type FiltroFacturasPos,
  FacturasPosRepositorio,
} from './facturas-pos.repositorio.js';

export type { FacturaPos, FiltroFacturasPos };

/** Consultas de facturas del POS para otros dominios (caja, informes). */
@Injectable()
export class FacturasPosService {
  constructor(private readonly facturas: FacturasPosRepositorio) {}

  /** Facturas de la terminal en el día (opcionalmente por tipo y estado), por id. */
  deTerminalEnDia(filtro: FiltroFacturasPos): Promise<FacturaPos[]> {
    return this.facturas.deTerminalEnDia(filtro);
  }

  /** Métodos de pago del POS (cuentas bancarias abiertas): id → nombre. */
  async metodosPago(): Promise<Map<number, string>> {
    const cuentas = await this.facturas.cuentasAbiertas();
    return new Map(cuentas.map((c) => [c.id, c.nombre]));
  }
}
