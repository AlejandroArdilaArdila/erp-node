import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SesionWebService, type UsuarioAutenticado } from '@erp/domain/auth';
import { FacturasWebService } from '@erp/domain/facturacion';
import { AccesoTercerosService } from '@erp/domain/terceros';
import { comercialDeSesion } from '../terceros/acceso-tercero.guard.js';

/**
 * Va después de SesionWebGuard en /web/facturas: sin `societe.client.voir`, solo las facturas de
 * los terceros de los que el usuario es comercial, como restrictedArea('facture') de Dolibarr.
 * Revisa la factura de la ruta (`:id`), el cliente de `?tercero=` y las facturas de un pago
 * (`facturas[].id` del cuerpo). Corrige erp-node: la ficha, el PDF, las pestañas y los pagos no
 * aplicaban la restricción. Lo que no puede ver responde 404.
 */
@Injectable()
export class AccesoFacturaGuard implements CanActivate {
  constructor(
    private readonly sesiones: SesionWebService,
    private readonly acceso: AccesoTercerosService,
    private readonly facturas: FacturasWebService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto.switchToHttp().getRequest<{
      params?: Record<string, string>;
      query?: Record<string, unknown>;
      body?: unknown;
      usuario?: UsuarioAutenticado;
    }>();
    const actor = req.usuario;
    if (!actor) return true;
    const idsFactura: number[] = [];
    const id = Number(req.params?.id);
    if (Number.isInteger(id) && id > 0) idsFactura.push(id);
    const cuerpo = req.body as { facturas?: unknown } | undefined;
    if (cuerpo && Array.isArray(cuerpo.facturas)) {
      for (const f of cuerpo.facturas as Array<{ id?: unknown }>) {
        const x = Number(f?.id);
        if (Number.isInteger(x) && x > 0) idsFactura.push(x);
      }
    }
    const tercero = Number(req.query?.tercero);
    const idTercero = Number.isInteger(tercero) && tercero > 0 ? tercero : null;
    if (!idsFactura.length && idTercero === null) return true;

    const comercial = await comercialDeSesion(this.sesiones, this.acceso, actor);
    if (comercial === null) return true;
    if (idTercero !== null && !(await this.acceso.puedeVer(actor, comercial, [idTercero]))) {
      throw new NotFoundException({ error: 'El tercero no existe.' });
    }
    if (idsFactura.length) {
      const terceros = await this.facturas.tercerosDeFacturas(actor, idsFactura);
      if (!(await this.acceso.puedeVer(actor, comercial, terceros))) {
        throw new NotFoundException({ error: 'La factura no existe.' });
      }
    }
    return true;
  }
}
