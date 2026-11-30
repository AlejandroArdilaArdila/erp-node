import type { Routes } from '@angular/router';
import { MODULOS } from './nucleo/menu';
import { permisoGuard, sesionGuard, sinSesionGuard } from './nucleo/sesion.guard';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Ingresar · Integros ERP',
    canActivate: [sinSesionGuard],
    loadComponent: () => import('./paginas/login/login').then((m) => m.Login),
  },
  {
    path: '',
    canActivate: [sesionGuard],
    loadComponent: () => import('./estructura/estructura').then((m) => m.Estructura),
    children: [
      {
        path: '',
        title: 'Inicio · Integros ERP',
        loadComponent: () => import('./paginas/inicio/inicio').then((m) => m.Inicio),
      },
      // Un módulo por entrada del menú; al migrarlo, su ruta apunta a sus pantallas.
      ...MODULOS.map((m) => ({
        path: `m/${m.clave}`,
        title: `${m.titulo} · Integros ERP`,
        canActivate: [permisoGuard],
        data: { permiso: m.permiso, clave: m.clave },
        loadComponent: () =>
          import('./paginas/en-migracion/en-migracion').then((c) => c.EnMigracion),
      })),
    ],
  },
  { path: '**', redirectTo: '' },
];
