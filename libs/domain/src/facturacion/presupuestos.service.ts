import { Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { TienePermisoFactura } from './facturas-web.service.js';
import {
  CAMPOS_PRESUPUESTO,
  type PresupuestoDetalle,
  type PresupuestoFila,
  PresupuestosRepositorio,
} from './presupuestos.repositorio.js';

/**
 * Presupuestos (propuestas comerciales de Dolibarr, comm/propal/list.php y card.php) en la
 * aplicación web: listado con grilla del servidor y ficha con líneas y facturas creadas desde el
 * presupuesto. El permiso (propale.lire) lo exige el controlador; sin societe.client.voir solo se
 * ven los presupuestos de los terceros de los que el usuario es comercial (como Dolibarr).
 *
 * Aún en Dolibarr: crear y editar, validar, cerrar (firmado o no), facturar, PDF y correo.
 */
@Injectable()
export class PresupuestosService {
  constructor(private readonly repositorio: PresupuestosRepositorio) {}

  private comercial(actor: UsuarioAutenticado, tiene: TienePermisoFactura): number | null {
    return actor.admin || tiene('societe.client.voir') ? null : actor.id;
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }> {
    return await this.repositorio.consultar(
      validarConsulta(CAMPOS_PRESUPUESTO, entrada),
      actor.entity,
      this.comercial(actor, tiene),
    );
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<PresupuestoDetalle> {
    const p = await this.repositorio.ficha(id, actor.entity, this.comercial(actor, tiene));
    if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
    return p;
  }
}
