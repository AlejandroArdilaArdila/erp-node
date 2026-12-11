import { ForbiddenException } from '@nestjs/common';

/** Quien consulta: permiso del ERP clásico `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermisoProducto = (permiso: string) => boolean;

export type AccionServicio = 'lire' | 'creer' | 'supprimer';

const TEXTO: Record<AccionServicio, string> = {
  lire: 'No tiene permiso para ver servicios.',
  creer: 'No tiene permiso para crear o modificar servicios.',
  supprimer: 'No tiene permiso para eliminar servicios.',
};

/** ¿Puede hacer la acción sobre un producto de este tipo? Los productos (tipo 0) no piden más. */
export function puedeConServicio(
  tipo: number,
  accion: AccionServicio,
  tiene: TienePermisoProducto,
): boolean {
  return tipo !== 1 || tiene(`service.${accion}`);
}

/**
 * Un servicio (fk_product_type 1) exige además `service.lire` / `creer` / `supprimer`, como la
 * ficha del ERP clásico (product/card.php y la de integros: $usercanread/create/delete según el
 * tipo). El permiso `produit.*` lo exige el controlador. 403 con el motivo si no lo tiene.
 */
export function exigirPermisoServicio(
  tipo: number,
  accion: AccionServicio,
  tiene: TienePermisoProducto,
): void {
  if (!puedeConServicio(tipo, accion, tiene)) {
    throw new ForbiddenException({ error: TEXTO[accion] });
  }
}
