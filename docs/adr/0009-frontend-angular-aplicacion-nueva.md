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
- Hace falta definir antes de la primera pantalla: biblioteca de componentes (p. ej. Angular
  Material o PrimeNG), cómo se generan los tipos desde OpenAPI y la dirección de la aplicación.
