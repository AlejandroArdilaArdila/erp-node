import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { SesionService } from './sesion.service';

/**
 * Peticiones a la API propia:
 *  - agrega `x-erp-web: 1`, que la API exige en lo que cambia datos (protección CSRF junto con
 *    la cookie SameSite=Strict);
 *  - si la sesión venció (401 fuera del login), la olvida y lleva al login guardando a dónde iba.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const sesion = inject(SesionService);
  const router = inject(Router);
  return next(req.clone({ setHeaders: { 'x-erp-web': '1' } })).pipe(
    catchError((e: unknown) => {
      const esLogin = req.url === '/api/web/sesion' && req.method !== 'DELETE';
      if (e instanceof HttpErrorResponse && e.status === 401 && !esLogin) {
        sesion.olvidar();
        void router.navigate(['/login'], { queryParams: { volver: router.url } });
      }
      return throwError(() => e);
    }),
  );
};
