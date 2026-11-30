import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { SesionService } from './sesion.service';

/** Rutas que exigen sesión: sin ella, al login (y de vuelta a donde iba después). */
export const sesionGuard: CanActivateFn = async (_ruta, estado) => {
  const sesion = inject(SesionService);
  if (await sesion.cargar()) return true;
  return inject(Router).createUrlTree(['/login'], { queryParams: { volver: estado.url } });
};

/** El login no se muestra a quien ya tiene sesión. */
export const sinSesionGuard: CanActivateFn = async () => {
  const sesion = inject(SesionService);
  return (await sesion.cargar()) ? inject(Router).createUrlTree(['/']) : true;
};

/** Ruta que exige un permiso (data.permiso): sin él, al inicio. */
export const permisoGuard: CanActivateFn = (ruta) => {
  const permiso = ruta.data['permiso'] as string | undefined;
  return inject(SesionService).tiene(permiso) ? true : inject(Router).createUrlTree(['/']);
};
