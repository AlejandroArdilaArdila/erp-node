import { Injectable } from '@nestjs/common';
import { CarteraRepositorio, type FacturaCartera } from './cartera.repositorio.js';

export type { FacturaCartera };

/** Cartera de clientes para otros dominios (terceros: cupo y facturas pendientes). */
@Injectable()
export class CarteraService {
  constructor(private readonly cartera: CarteraRepositorio) {}

  /** Facturas no pagadas de los clientes, por cliente, de la más nueva a la más vieja. */
  async noPagadasPorCliente(idsClientes: number[]): Promise<Map<number, FacturaCartera[]>> {
    const resultado = new Map<number, FacturaCartera[]>();
    for (const f of await this.cartera.noPagadasDe([...new Set(idsClientes)])) {
      const lista = resultado.get(f.idCliente) ?? [];
      lista.push(f);
      resultado.set(f.idCliente, lista);
    }
    return resultado;
  }
}
