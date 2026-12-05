# ADR 0009: Frontend en Angular, aplicación nueva y migración de todo Dolibarr por módulos

- Estado: aceptado
- Fecha: 2026-11-30
- Reemplaza la decisión pendiente de frontend del plan (§8, "React + Vite o Angular")

## Contexto

Con la API del POS ya portada (fase 1), sigue el frontend del ERP: hoy son las pantallas de
Dolibarr y de los módulos propios en PHP + Twig (~1.156 páginas en 30 módulos activos, ver
`docs/inventario-pantallas.md`). El objetivo es **salir de Dolibarr por completo**, no extenderlo.
El equipo se reparte: unos desarrolladores en el frontend y otros en el backend.

## Decisión

1. **Angular** (TypeScript, componentes independientes y _signals_) para `apps/web`, en el mismo
   monorepo que `apps/api`. Motivos:
   - el mismo modelo que NestJS (módulos, decoradores, inyección de dependencias, servicios,
     guards): un solo modelo mental para backend y frontend;
   - un ERP es sobre todo formularios, tablas y permisos; Angular trae formularios con validación,
     enrutador con guards, cliente HTTP e internacionalización sin elegir librerías por separado;
   - con varios desarrolladores, una estructura impuesta mantiene el código uniforme.
2. **Aplicación nueva e independiente**: su propio login, sus propias rutas y su propio aspecto.
   Nada se embebe en Dolibarr ni Dolibarr se embebe en ella.
3. **Se migra todo, por módulos**, empezando por el login y la estructura (menú según permisos,
   diseño, componentes de tablas y formularios). Mientras dura la migración, las dos aplicaciones
   trabajan sobre la misma base MySQL (la de Dolibarr): lo migrado se usa en la aplicación nueva y
   lo que falta, en Dolibarr. **Dolibarr se apaga cuando se migra el último módulo**; después
   viene el paso a PostgreSQL (fase 6). Se descarta el cambio de golpe ("big bang") por el riesgo
   en contabilidad, nómina y DIAN.
4. **Equipos de frontend y backend con un contrato explícito**: cada pantalla nueva tiene su API
   en `apps/api` documentada en OpenAPI (Swagger), con los tipos compartidos generados desde ese
   contrato. Para las pantallas nuevas no aplica el contrato heredado de apipos (ADR 0005): las
   rutas, nombres y respuestas se diseñan limpios (JSON en español, errores uniformes).

## Consecuencias

- El backlog sale de `docs/inventario-pantallas.md`. Ese inventario se generó con logs de
  preproducción, así que hay que repetirlo con los logs de producción (mismo script,
  `sql/diagnostico/inventario-pantallas.mts`) para ordenar los módulos por uso real.
- Login web: sesión propia de la aplicación nueva (no compartida con Dolibarr) contra los usuarios
  y contraseñas actuales (`llx_user`, con la verificación de contraseñas de Dolibarr ya portada) y
  los permisos de Dolibarr ya portados (`PermisosService`), hasta que la gestión de usuarios y
  permisos se migre también.
- Componentes: **Angular Material** (MIT, del equipo de Angular) para la interfaz general (login,
  menú, formularios, diálogos) y **Syncfusion** (`@syncfusion/ej2-angular-grids`) para las grillas.
  Se descartó PrimeNG: desde la versión 22 (27-nov-2026) usa la licencia comercial PrimeUI, que
  muestra un aviso sin clave y prohíbe quitarlo; su versión gratis exige menos de 5 desarrolladores, y
  la última versión MIT (17.18.15) solo sirve para Angular 17 y 18. Syncfusion también es comercial:
  su licencia comunitaria cubre hasta 5 desarrolladores, menos de 10 empleados y menos de USD 1
  millón de ingresos; sin clave muestra un aviso de prueba. La clave no va al repositorio
  (`apps/web/scripts/licencias.mjs`). Versiones fijas: Angular y Angular Material 22.2.6, Syncfusion
  35.1.42.
- **Un subdominio por cliente** para la aplicación nueva: `/` sirve el frontend, `/api/` la API de
  erp-node y `/docs` la documentación (Swagger). Plantilla: `deploy/apache/erp-web.conf.ejemplo`.
- Sesión web: `POST/GET/DELETE /api/web/sesion`, cookie httpOnly `erp_sesion` (SameSite=Strict,
  Secure en producción), cabecera `x-erp-web` en lo que cambia datos, límite de intentos. Guía del
  equipo de frontend: `apps/web/README.md`.
