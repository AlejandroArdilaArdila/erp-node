import type { Type } from '@angular/core';
import type { Routes } from '@angular/router';
import { MODULOS } from './nucleo/menu';
import { permisoGuard, sesionGuard, sinSesionGuard } from './nucleo/sesion.guard';

/** Pantalla de cada módulo ya migrado (clave del menú → componente). Los demás: "En migración". */
const PANTALLAS: Record<string, () => Promise<Type<unknown>>> = {
  terceros: () => import('./paginas/terceros/listado-terceros').then((m) => m.ListadoTerceros),
};
const enMigracion = () => import('./paginas/en-migracion/en-migracion').then((c) => c.EnMigracion);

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
        loadComponent: PANTALLAS[m.clave] ?? enMigracion,
      })),
    ],
  },
  { path: '**', redirectTo: '' },
];
