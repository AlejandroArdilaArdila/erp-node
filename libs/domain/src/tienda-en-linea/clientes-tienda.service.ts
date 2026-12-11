import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import { z } from 'zod';
import {
  CAMPOS_CLIENTE_TIENDA,
  type ClienteTiendaFila,
  ClientesTiendaRepositorio,
  type ResumenClientesTienda,
  TIPOS_CLIENTE_TIENDA,
  type TipoClienteTienda,
} from './clientes-tienda.repositorio.js';
import { MAX_PRODUCTOS_ACCION } from './productos-tienda.service.js';

const IDS = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MAX_PRODUCTOS_ACCION),
});

/** Clientes que se pueden enviar ya de una vez (cada uno es una o tres peticiones a la tienda). */
export const MAX_CLIENTES_ENVIO = 50;

/** El tipo de la ruta: terceros (societe) o contactos (contact). */
export function tipoCliente(valor: unknown): TipoClienteTienda {
  if (!TIPOS_CLIENTE_TIENDA.includes(valor as TipoClienteTienda)) {
    throw new BadRequestException({ error: 'Tipo inválido: societe o contact.' });
  }
  return valor as TipoClienteTienda;
}

/**
 * Clientes de la tienda en línea (reemplaza custom/integrosecommerce/clientes.php salvo el envío
 * inmediato): terceros y contactos con "Sincronizar a Ecommerce", su estado en la cola, marcar
 * pendientes y encolar todos los marcados. Los envía la tarea de envío (o «Enviar ahora»).
 */
@Injectable()
export class ClientesTiendaService {
  constructor(
    private readonly repositorio: ClientesTiendaRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  consultar(
    tipo: TipoClienteTienda,
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ClienteTiendaFila[]; total: number }> {
    return this.repositorio.consultar(
      tipo,
      entity,
      validarConsulta(CAMPOS_CLIENTE_TIENDA, entrada),
    );
  }

  resumen(tipo: TipoClienteTienda, entity: number): Promise<ResumenClientesTienda> {
    return this.repositorio.resumen(tipo, entity);
  }

  /** Los elegidos quedan pendientes: la tarea programada los envía (o los omite). */
  async marcarPendientes(
    tipo: TipoClienteTienda,
    entity: number,
    entrada: unknown,
  ): Promise<{ clientes: number }> {
    const r = IDS.safeParse(entrada ?? {});
    if (!r.success) throw new BadRequestException({ error: 'Seleccione los clientes.' });
    const ids = [...new Set(r.data.ids)].sort((a, b) => a - b);
    if ((await this.repositorio.existentes(tipo, entity, ids)) !== ids.length) {
      throw new NotFoundException({ error: 'Alguno de los clientes no existe.' });
    }
    await this.transacciones.ejecutar((tx) => this.repositorio.marcar(tx, tipo, entity, ids));
    return { clientes: ids.length };
  }

  /** Los elegidos para enviar ya (máximo 50, existentes en la entidad), ordenados. */
  async paraEnviar(tipo: TipoClienteTienda, entity: number, entrada: unknown): Promise<number[]> {
    const r = IDS.safeParse(entrada ?? {});
    if (!r.success || r.data.ids.length > MAX_CLIENTES_ENVIO) {
      throw new BadRequestException({
        error: `Seleccione entre 1 y ${MAX_CLIENTES_ENVIO} clientes para enviar ahora.`,
      });
    }
    const ids = [...new Set(r.data.ids)].sort((a, b) => a - b);
    if ((await this.repositorio.existentes(tipo, entity, ids)) !== ids.length) {
      throw new NotFoundException({ error: 'Alguno de los clientes no existe.' });
    }
    return ids;
  }

  /** "Encolar todos los marcados" del tipo. */
  async encolarTodos(tipo: TipoClienteTienda, entity: number): Promise<{ clientes: number }> {
    const clientes = await this.transacciones.ejecutar((tx) =>
      this.repositorio.marcar(tx, tipo, entity, 'marcados'),
    );
    return { clientes };
  }
}
