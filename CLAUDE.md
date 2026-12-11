# erp-node: reglas del proyecto

ERP Integros365 en NestJS + TypeScript. Reemplaza de forma progresiva a Dolibarr y apipos (Laravel).
Plan general: `/var/www/PLAN_MIGRACION_ERP_NODE.md`. Decisiones: `docs/adr/`.

## Comandos

```bash
npm run start:dev     # API en modo desarrollo (http://127.0.0.1:3100/api, docs en /api/docs)
npm run check         # typecheck + lint + formato + tests unitarios + e2e: correr ANTES de cada PR
npm test              # tests unitarios (*.spec.ts junto al código)
npm run test:e2e      # tests e2e (apps/*/test/*.e2e-spec.ts)
npm run build         # build de producción → dist/apps/api/main.js
```

## Arquitectura (monolito modular)

```
apps/api/src/<dominio>/     Controladores HTTP. Solo traducen HTTP ↔ servicios. Sin lógica de negocio.
libs/domain/src/<dominio>/  Lógica de negocio: servicios, repositorios, guards. API pública en index.ts.
libs/database/              Conexiones, esquema de tablas legado (llx_*), transacciones.
libs/dolibarr/              Imitación de comportamientos de Dolibarr (cifrado, contraseñas). Con tests contra PHP real.
libs/shared/                Configuración, errores, logging. Sin lógica de negocio.
```

Reglas (ESLint hace cumplir varias de ellas):

- Otro módulo se importa **solo** desde su API pública: `@erp/domain/<dominio>`, nunca un archivo interno.
- Un dominio **no consulta tablas de otro dominio**: llama al servicio público del otro.
- Solo los repositorios (`*.repositorio.ts`) acceden a la base de datos.
- La configuración se lee **solo** con `AppConfig` (validada con zod en `env.schema.ts`), nunca con `process.env`.
- Cada variable de entorno nueva va en `env.schema.ts` **y** en `.env.example`.

## Base de datos

- La base MySQL de Dolibarr **no es nuestra**: nunca `drizzle-kit push`/`migrate` sobre ella y nunca `ALTER`/`CREATE` desde código. Los cambios de esquema van como script SQL revisado (igual que `apipos/sql/`).
- En `libs/database/src/legacy/schema/` se declaran **solo** las columnas que se usan, con `tablaLegado('nombre_sin_prefijo', ...)`.
- **Dinero y cantidades: nunca `number`/float.** DECIMAL llega como `string`; usar aritmética decimal exacta.
- Escrituras con más de una sentencia: **siempre** `TransaccionesLegado.ejecutar(tx => ...)`.
- **Valores siempre como parámetro:** dentro de `` sql`...` `` todo valor va como `${valor}`, nunca
  concatenado en el texto de la consulta.
- **`sql.raw` solo con texto fijo del código:** prefijo de tabla, nombres de tabla o columna escritos
  en el código, o una palabra de una lista cerrada (por ejemplo `ASC`/`DESC`). Si el nombre de
  columna depende de lo que manda el usuario (ordenar, filtrar o elegir columnas en una grilla), se
  busca en un mapa fijo `campo → columna` y se rechaza lo que no esté en el mapa. Nunca se pasa a
  `sql.raw` un texto que venga de la petición, de la base o de un archivo.
- **Filas tipadas en código nuevo:** cada consulta nueva de un repositorio declara la interfaz de la
  fila que devuelve y la convierte en un solo lugar, en lugar de leer campos sueltos sin tipo. Así
  el compilador avisa cuando una columna cambia. El código existente se ajusta cuando se toque, sin
  reescrituras masivas.

## Concurrencia (la razón de esta migración; ver docs/adr/0004)

1. Transacciones cortas. **Nada externo dentro de una transacción**: ni HTTP, ni DIAN, ni datáfono, ni correo, ni impresión. Primero commit, después el efecto externo (o a la cola).
2. Stock con UPDATE atómico condicionado (`SET qty = qty - ? WHERE ... AND qty >= ?`), nunca leer y luego escribir.
3. Bloquear filas (`FOR UPDATE`) **ordenadas por id**, para evitar deadlocks.
4. Consecutivos (facturas, resoluciones): bloquear la fila del contador **al final** de la transacción.
5. Operaciones que el POS puede reintentar (ventas): clave de idempotencia.
6. Toda transacción debe poder reintentarse completa (la reintenta `TransaccionesLegado` ante deadlock).

## Compatibilidad con apipos (fases 1–5)

- Al portar un endpoint se mantiene **idéntico** el contrato: URL, método, nombres de campos, tipos, status HTTP y textos de error. Los POS en producción no cambian.
- Respuestas de error legado: `throw new HttpException({ error: 'TEXTO' }, status)`; el filtro las devuelve tal cual (+ `requestId`).
- **Se mantiene el contrato, se corrige el comportamiento** (ADR 0008): los bugs del original (hora UTC, datos de otro usuario sin verificar, `float` para dinero, `DATE(col) = ?`, JOIN que repiten filas) se corrigen, con comentario "Corrige apipos" en el código, test de regresión y fila en `docs/pendientes-equipo.md`. Solo se consulta antes si la corrección puede hacer fallar a un POS que hoy funciona.
- Hora local (`TZ`) siempre, nunca UTC. Un id de usuario que llega en la petición debe ser el dueño de la DOLAPIKEY o un administrador (`exigirAccesoAUsuario` de `@erp/shared`; vive ahí para que cualquier dominio la use sin importar `auth`, que importa `pos` y `terceros`).
- Cada endpoint portado lleva un test e2e "contrato apipos" con los casos reales. Guía paso a paso: `docs/guia-portar-endpoint.md`.

## Tests

- Los tests **nunca** se conectan a una base real (y menos a producción). Se reemplazan los repositorios con fakes.
- Comportamientos que imitan PHP/Dolibarr se prueban con vectores generados por el PHP real (`php -r ...`).
- Un bug corregido lleva su test de regresión.

## Seguridad

- Nunca registrar ni devolver credenciales, api keys, tokens o parámetros de consultas. El logger y el filtro de errores ya los ocultan; no evitarlos (p. ej. con `console.log` o metiendo datos sensibles en `message`).
- Secretos solo en `.env` (fuera de git). Nunca en código, `.md` ni archivos `.bak`.

## Convenciones

- Nombres de negocio en **español** (`UsuariosRepositorio`, `TransaccionesLegado`, `usuarioPorApiKey`); sufijos del framework en inglés (`Module`, `Controller`, `Service`, `Guard`).
- Archivos en kebab-case: `api-key.service.ts`, `usuarios.repositorio.ts`, `*.spec.ts` junto al archivo que prueban.
- ESM: los imports relativos llevan extensión `.js` (`import { x } from './x.js'`).
- `main.ts`: `import '@erp/shared/cargar-env'` **siempre** como primer import.

## Web (apps/web, Angular)

- **Textos al usuario:** nunca la palabra "Dolibarr". Se dice "ERP clásico".
- **Componentes compartidos primero:** un control que se repite en varias pantallas (grilla, fecha,
  selector, barra de acciones…) vive en `apps/web/src/app/nucleo/` y las pantallas lo usan. No se
  copia su configuración ni sus estilos pantalla por pantalla. Si falta algo, se mejora el componente
  compartido para todos.
- **Grillas de listado responsivas en altura:** la grilla principal de un listado ocupa desde su
  posición hasta el final de la pantalla, con la paginación pegada abajo, sin franja vacía, tenga 5
  o 500 filas. Se recalcula al cambiar el tamaño de la ventana o el zoom, al abrir o cerrar el panel
  lateral y al mostrar u ocultar filtros o indicadores de arriba. Tiene un alto mínimo para celular.
  Lo resuelve una directiva compartida en `nucleo/grilla/`. Las pantallas no fijan el alto de la
  grilla a mano (`height: calc(100dvh - …)` o similares). Las grillas dentro de fichas y diálogos no
  se estiran hasta el fondo. _Estado: la directiva está pendiente. Mientras no exista, no agregar
  más altos fijos nuevos._

## Entorno del servidor

- El CPU no tiene AVX2: herramientas nativas que lo exijan (p. ej. oxlint) fallan con "Instrucción ilegal". Por eso se usa ESLint.
