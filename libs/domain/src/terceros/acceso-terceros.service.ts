import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AccesoTercerosRepositorio } from './acceso-terceros.repositorio.js';

/**
 * Qué terceros puede ver un usuario, como Dolibarr: con `societe.client.voir` (o administrador)
 * todos los de su empresa; sin él, solo aquellos de los que es comercial (llx_societe_commerciaux).
 * Aplica a la ficha del tercero y a todo lo que cuelga de él (facturas, contactos, cuentas…).
 */
@Injectable()
export class AccesoTercerosService {
  constructor(private readonly repositorio: AccesoTercerosRepositorio) {}

  /** null: ve todos; si no, el id del usuario (solo sus terceros). */
  comercial(actor: UsuarioAutenticado, veTodos: boolean): number | null {
    return actor.admin || veTodos ? null : actor.id;
  }

  /** ¿Puede ver todos esos terceros? Un id que no existe o es de otra empresa cuenta como no. */
  async puedeVer(
    actor: UsuarioAutenticado,
    comercial: number | null,
    ids: readonly number[],
  ): Promise<boolean> {
    if (comercial === null) return true;
    const unicos = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
    if (!unicos.length) return true;
    const vistos = new Set(await this.repositorio.delComercial(actor.entity, comercial, unicos));
    return unicos.every((x) => vistos.has(x));
  }
}
