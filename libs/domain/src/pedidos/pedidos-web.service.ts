import { Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFecha, Reloj } from '@erp/shared';
import {
  CAMPOS_PEDIDO,
  type PedidoDetalle,
  type PedidoFila,
  PedidosWebRepositorio,
  type ResumenPedidos,
} from './pedidos-web.repositorio.js';

/** Pregunta si el usuario tiene un permiso de Dolibarr (`modulo.permiso`). */
export type TienePermisoPedido = (permiso: string) => boolean;

/**
 * Pedidos de venta (Commande de Dolibarr, commande/list.php y card.php) en la aplicación web:
 * listado con grilla del servidor y ficha de consulta con líneas, facturas y presupuestos
 * vinculados. El permiso (commande.lire) lo exige el controlador; sin societe.client.voir solo se
 * ven los pedidos de los terceros de los que el usuario es comercial (como Dolibarr).
 *
 * Los cambios de estado están en PedidosEdicionService. Aún en Dolibarr: crear y editar,
 * facturar y PDF.
 */
@Injectable()
export class PedidosWebService {
  constructor(
    private readonly repositorio: PedidosWebRepositorio,
    private readonly reloj: Reloj = new Reloj(),
  ) {}

  /**
   * Indicadores (KPI) del listado con los mismos filtros y el mismo alcance que la grilla; la
   * página y el orden no cuentan. "Atrasado" es contra hoy en hora local.
   */
  async resumen(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<ResumenPedidos> {
    return await this.repositorio.resumen(
      validarConsulta(CAMPOS_PEDIDO, entrada),
      actor.entity,
      this.comercial(actor, tiene),
      formatearFecha(this.reloj.ahora()),
    );
  }

  private comercial(actor: UsuarioAutenticado, tiene: TienePermisoPedido): number | null {
    return actor.admin || tiene('societe.client.voir') ? null : actor.id;
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<{ filas: PedidoFila[]; total: number; sinIva: string; conIva: string }> {
    return await this.repositorio.consultar(
      validarConsulta(CAMPOS_PEDIDO, entrada),
      actor.entity,
      this.comercial(actor, tiene),
    );
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<PedidoDetalle> {
    const p = await this.repositorio.ficha(id, actor.entity, this.comercial(actor, tiene));
    if (!p) throw new NotFoundException({ error: 'El pedido no existe.' });
    return p;
  }
}
