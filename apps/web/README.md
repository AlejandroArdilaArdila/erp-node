# apps/web — Aplicación nueva del ERP (Angular)

Reemplaza las pantallas de Dolibarr módulo por módulo (ADR 0009). Proyecto Angular aparte dentro
del monorepo, con su propio `package.json`; la API está en `apps/api` (NestJS).

## Comandos

```bash
npm run web:install   # desde la raíz: instala apps/web (npm ci)
npm run web:start     # ng serve en http://localhost:4200, con /api → http://127.0.0.1:3100 (proxy.conf.json)
npm run web:build     # compilación de producción → dist/apps/web/browser
npm run web:test      # tests (Vitest)
```

Para desarrollar hace falta la API corriendo en el puerto 3100 (`npm run start:dev` en la raíz) con
`NODE_ENV=development`: en producción la cookie de sesión es `Secure` y no viaja por `http`.

## Versiones

Angular y Angular Material 22.2.6, Syncfusion 35.1.42 (grillas, tema Material 3), fijas (sin `^`):
todo el equipo instala lo mismo. Se actualizan a propósito, en un commit propio.

**Licencia de Syncfusion:** la clave no va al repositorio. `scripts/licencias.mjs` (corre solo antes de
`start`, `build` y `test`) la toma de la variable `SYNCFUSION_LICENSE` o de `apps/web/.licencias.json`
(`{ "syncfusion": "…" }`, ignorado por git). Sin clave, las grillas muestran el aviso de prueba.

## Estructura

```
src/app/
  nucleo/        sesión, guards, interceptor, menú (lo común a toda la aplicación)
  estructura/    barra superior y menú lateral
  paginas/       una carpeta por pantalla o por módulo
```

- `nucleo/menu.ts` define los módulos del menú y el permiso de Dolibarr que los habilita. Los que no
  tienen pantallas todavía abren "En migración". Al migrar uno, su pantalla se registra en
  `PANTALLAS` de `app.routes.ts`.
- Grillas con muchos registros: **enlace personalizado** (`dataStateChange`), el servidor pagina,
  filtra y ordena. Ejemplo completo: `paginas/terceros/` (la traducción del estado de la grilla a la
  consulta de la API está en `consulta-grilla.ts`, con sus tests). Los textos en español de
  Syncfusion están en `nucleo/syncfusion-es.ts`.
- El inventario de lo que hay que migrar está en `docs/inventario-pantallas.md`.

## Reglas

- **Componentes independientes, `signals` y `OnPush`.** Nombres de negocio en español (como en el
  backend); prefijo de selector `erp-`.
- **Angular Material** para formularios, botones, diálogos, menús y mensajes; **Syncfusion** solo
  para grillas (`ejs-grid`). No sumar otras bibliotecas de componentes. Una pantalla con grilla
  llama `inject(Syncfusion).preparar()` al crearse (registra la licencia y carga `syncfusion.css`).
- Íconos: `<mat-icon>nombre</mat-icon>` de Material Symbols (alojados en el sitio).
- **Sesión:** el token vive solo en la cookie httpOnly `erp_sesion`. Nunca guardar tokens ni datos
  sensibles en `localStorage` o `sessionStorage`. `SesionService` expone el usuario y `tiene(permiso)`.
- **Llamadas a la API:** siempre a rutas relativas `/api/…` con `HttpClient`; el interceptor agrega
  `x-erp-web: 1` (obligatoria en lo que cambia datos) y lleva al login si la sesión vence.
- **Permisos:** cada ruta de módulo lleva `data.permiso` y `permisoGuard`; ocultar un botón no basta,
  la API también debe validar el permiso.
- **Errores:** la API responde `{ error: "texto para el usuario" }`; `mensajeDeError()` lo extrae.
- **Fichas (ver, crear, editar):** siempre en el panel lateral `nucleo/panel-lateral.ts` sobre el
  listado, nunca en una página aparte. La ficha abierta va en la dirección (`?ficha=5` o
  `?ficha=nuevo`) para volver atrás, recargar o compartir, y tiene su ruta sola sin menú
  (`/v/<modulo>/:id`, ruta hija de `v` en `app.routes.ts`) para "Abrir en una ventana nueva". El
  panel se pasa de lado y se maximiza (se recuerda en el navegador). Antes de cerrar con cambios sin
  guardar, preguntar. Ejemplo completo: `paginas/usuarios/`.
- **Clic en listados:** un clic abre el elemento en el panel lateral; doble clic, en una pestaña
  independiente (`/v/<modulo>/:id`). En grillas, `[urlFila]` + `(clicFila)` de
  `nucleo/grilla/clic-fila.ts`; en tarjetas o árboles, `[urlDobleClic]` + `(clicSimple)` de
  `nucleo/clic-doble.ts`.
- **Resumen de la ficha:** fijo arriba y las pestañas debajo (solo se desplaza la pestaña): clase
  `ficha-fija` en el componente de la ficha (`host: { class: 'ficha-fija' }`, estilos en
  `styles.scss`) y `nucleo/resumen-ficha.ts`, que muestra como miniatura la primera imagen de los
  documentos del elemento (p. ej. la foto del producto). El contenedor da el alto (panel lateral y
  ventanas `/v/…` ya lo hacen).
- **Documentos:** vista previa con `nucleo/vista-previa.ts` (imágenes, PDF y texto; lo demás se
  descarga). La API entrega en línea con `?ver=1` solo esos tipos (`apps/api/src/comun/archivo-documento.ts`):
  SVG y HTML nunca, porque son archivos de usuarios.
- **Valores en moneda: siempre a la derecha**, con cifras tabulares, para que los montos queden en
  columna. Grillas: `textAlign="Right"` en la columna. Tablas de las fichas: clase `num` en la celda.
  Tarjetas de cifras, totales, listas `dt`/`dd` y casillas donde se escribe un monto: clase global
  `moneda` (`styles.scss`). Un monto dentro de una frase ("Por cobrar: $ 1.200") es texto y no se
  alinea. Los negativos de las grillas salen en rojo solos (`VistaGrilla`, color de Apariencia).
- **Colores de zonas:** menú, barra, selección de las grillas, insignia y botón principal se toman
  de las variables `--erp-*` de Administración › Apariencia, siempre con el de fábrica de respaldo
  (`var(--erp-menu-fondo, var(--mat-sys-surface))`); no se fijan colores a mano en esas zonas.
- **Confirmaciones y avisos:** `confirmar()` de `nucleo/confirmacion.ts` (con `peligro: true` en
  acciones destructivas) y `MatSnackBar` para "Guardado".
- **Contrato con el backend:** cada pantalla nueva tiene su API en `apps/api` bajo `/api/web/…`,
  documentada en Swagger (`/api/docs`). El equipo de backend publica el contrato antes de que el de
  frontend la consuma.
- **Estados "bien" en verde, información en azul, nunca con el color principal**: el color
  corporativo puede ser rojo (el del logo) y se lee como alerta. "Pagada", "activa", "aceptada",
  "asiento registrado"… usan `--erp-exito` / `--erp-exito-fondo`; los avisos informativos,
  `--erp-info` / `--erp-info-fondo` (`styles.scss`). El rojo / error queda para lo que de verdad
  requiere atención.

## Despliegue

Un subdominio por cliente: `/` sirve `dist/apps/web/browser`, `/api/` va a erp-node y `/docs`
redirige a la documentación. Plantilla de Apache: `deploy/apache/erp-web.conf.ejemplo`.
