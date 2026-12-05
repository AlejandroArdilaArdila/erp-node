import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { SesionService } from './sesion.service';

// inject() solo funciona antes del primer `await`: después se pierde el contexto de inyección
// (error NG0203 y la página queda en blanco). Por eso el Router se pide al comienzo.

/** Rutas que exigen sesión: sin ella, al login (y de vuelta a donde iba después). */
export const sesionGuard: CanActivateFn = async (_ruta, estado) => {
  const sesion = inject(SesionService);
  const router = inject(Router);
  if (await sesion.cargar()) return true;
  return router.createUrlTree(['/login'], { queryParams: { volver: estado.url } });
};

/** El login no se muestra a quien ya tiene sesión. */
export const sinSesionGuard: CanActivateFn = async () => {
  const sesion = inject(SesionService);
  const router = inject(Router);
  return (await sesion.cargar()) ? router.createUrlTree(['/']) : true;
};

/** Ruta que exige un permiso (data.permiso): sin él, al inicio. */
export const permisoGuard: CanActivateFn = (ruta) => {
  const permiso = ruta.data['permiso'] as string | undefined;
  return inject(SesionService).tiene(permiso) ? true : inject(Router).createUrlTree(['/']);
};
