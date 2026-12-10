# Nómina: migración de custom/nomina

Reemplaza el módulo `custom/nomina` de Dolibarr por etapas, de menos a más riesgo. **Empleados**
(`empleados_*`, `contactos_*`) no se migra: no se usa.

| Etapa | Alcance                                                                                                                                                                                                                   | Estado                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Perfil de nómina del usuario y cuentas bancarias (`admin/perfil_nomina.php`, `admin/user_bank.php`); configuración (`configuracion.php`), ajustes (`admin/setup.php`) y valores anuales (diccionario "Nomina Año Fiscal") | API hecha (2026-12-08)                                                                                                                                                                                                                                                                                                                                                 |
| 2     | Turnos, jornada, horas extra y su aprobación, novedades e inasistencias                                                                                                                                                   | API hecha (2026-12-08); faltan exportar / importar Excel de turnos                                                                                                                                                                                                                                                                                                     |
| 3     | Historial de acciones y consulta de la liquidación (listado, colillas)                                                                                                                                                    | En curso (2026-12-08): desprendible de pago hecho (PDF, ZIP de la nómina y de empleados, envío por correo, documentos de la fila); exportaciones del listado en `nomina/exportaciones`                                                                                                                                                                                 |
| 4     | Liquidar nómina, provisiones, vacaciones, prima y cesantías                                                                                                                                                               | API hecha (2026-12-08): datos de la pantalla, conceptos, guardar y gestionar nóminas, vacaciones, primas, cesantías e intereses, provisiones y liquidación de contrato, sobre las reglas únicas de `nomina/prestaciones` (docs/nomina-reglas-prestaciones.md) y `nomina/recargos` (docs/nomina-reglas-horas-extra.md). Faltan PDF, Excel y la parte contable (etapa 5) |
| 5     | Asientos contables (`NominaContable`), PILA, certificado 220 y nómina electrónica (DIAN)                                                                                                                                  | Pendiente                                                                                                                                                                                                                                                                                                                                                              |

Código: `libs/domain/src/nomina/` (dominio), `apps/api/src/nomina/` (controladores web, rutas
`/api/web/nomina/...`). Comparadores contra el PHP real en copias de mercaboy:
`sql/diagnostico/comparar-nomina-*.mts`. Detalle de cada etapa, correcciones y decisiones
pendientes: `docs/pendientes-equipo.md` (secciones "Aplicación web: ... nómina ...").

**Pagos (egresos) de nómina:** todos pasan por el orquestador único `PagosNominaService`
(`docs/nomina-pagos.md`). Fase 1 hecha (2026-12-09): anticipo de vacaciones y cesantías al fondo
(registrar y anular, rutas `/api/web/nomina/pagos/...`). Faltan neto de la nómina, prima, entidades
y liquidación de contrato.

Fuera de la etapa 1 a propósito: certificados (`generar-certificado`, `certificado220`), soportes de
deducciones (archivos), `delete-nomina-user` (etapa 4), `YearHolidays` (servicio externo) y los
borrados masivos `eraseAll*` de setup.php.

**Encendido por cliente** (mercaboy: encendida el 2026-12-09): las rutas `/api/web/nomina/...` responden 404 mientras `NOMINA_WEB` no
sea `true` en el entorno del cliente (apagadas por defecto; las pruebas e2e las encienden). Antes de
encenderlas en un cliente: aplicar el script de permisos (GRANT) de las tablas que escribe nómina,
probarlo con el usuario de producción y aprobar los comparadores de las etapas 2 y 4.

## Pantallas web

La sesión web (`GET /api/web/sesion`) devuelve `funciones: ['nomina']` con `NOMINA_WEB=true`; la web
muestra Nómina (menú Personas) y las pestañas de nómina de la ficha del usuario solo entonces, si no
"en migración". Permisos de escritura: `sql/2026-12-08_nomina-escrituras.sql` (probado con los
comparadores de perfil y configuración y los permisos de producción: cero diferencias).

| Etapa web | Pantallas                                                                                                                                                                                               | Estado                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| N0        | Función encendida en la sesión, menú, script GRANT                                                                                                                                                      | Hecha (2026-12-09)            |
| N1        | Nómina: Empleados (banco, bonos y deducciones), Seguridad social, Conceptos, Valores del año, Ajustes. Ficha del usuario: Perfil de Nómina (datos, libranzas, deducciones, liquidaciones), RRHH y Banco | Hecha (2026-12-09)            |
| N2        | Listado de nóminas e historial de acciones                                                                                                                                                              | Hecha (2026-12-09)            |
| N3        | Liquidar (antes, comparador de la liquidación en cero diferencias)                                                                                                                                      | Pendiente                     |
| N4        | Provisiones: comparador de la API (N4a), pantalla (N4b); pagos a entidades (N4c)                                                                                                                        | N4a y N4b hechas (2026-12-09) |
| N5–N7     | Vacaciones, prima y cesantías; novedades y retiro; turnos, jornada y horas extra                                                                                                                        | Pendiente                     |

N2: pestañas Liquidaciones (año y mes, tarjetas por estado, panel con totales y empleados; quitar
un empleado o eliminar la liquidación sin validar con `nomina.liquidador.delete`) e Historial
(liquidaciones con sus cambios campo a campo y acciones de los usuarios), con
`nomina.liquidador.read`. Crear, editar, validar y descargar (Excel, PDF, colillas) son de N3.

N3 (liquidar) va por partes, porque en Dolibarr el cálculo se hace **en el navegador**
(`js/nomina2.js`, ~6.000 líneas, y `js/FuncNomina.js` para la retención) y el servidor solo guarda lo
que llega. En erp-node el cálculo pasa al servidor (`libs/domain/src/nomina/calculo/`) y se compara
contra el JavaScript original ejecutado en Node:

| Parte | Alcance                                                                                      | Estado                                                                                       |
| ----- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| N3a   | Nómina por empleado (`calcNetPay` y sus funciones), período y días trabajados                | Hecha (2026-12-09): `comparar-nomina-calculo.mts`, 200.000 casos sin diferencias             |
| N3b   | Novedades → días, valor de horas extra, recurrentes, libranzas, vacaciones, prima, intereses | Hecha (2026-12-09) salvo libranzas (con la pantalla, N3d): mismo comparador, sin diferencias |
| N3c   | Retención en la fuente (asistente de `nomina2.js`)                                           | Hecha (2026-12-09): mismo comparador, sin diferencias                                        |
| N3d   | Pantalla del liquidador (crear y editar; guarda con `POST /nominas`)                         | Hecha (2026-12-09): crear y editar (o ver la validada) en la web                             |
| N3e   | Validar y contabilizar (asiento `nomina`), simular y revertir                                | Hecha (2026-12-09): `comparar-nomina-contabilizar.mts`, sin diferencias                      |

Validar la nómina (con su asiento contable) ya está en la web (N3e). De la etapa 5, la planilla PILA
(T9a) y el certificado 220 (T9b) ya están en la web, y la vista previa sin firmar de la nómina
electrónica (T9c1, pestaña "Nómina electrónica"), que suma lo pagado por egreso en el mes (T9c2);
falta firmar y enviar a la DIAN (T9c3, con el usuario).

Recomendación: encender `NOMINA_WEB` en un cliente después de N1 y N2; la liquidación pasa a la web
solo con el comparador de N3 en cero diferencias. En Dolibarr siguen, mientras tanto: jornada
horaria del perfil, certificado 220, soportes de las deducciones y todo lo de las etapas N2–N7.

## Datos del empleado: familia y dotación (solo API)

Funciones nuevas del módulo Dolibarr (diciembre de 2026) portadas solo como API. **Sus tablas las crea
Dolibarr al actualizar el módulo nómina**: mientras no se actualice, las rutas responden 503 con
`{ error }` ("falta actualizar el módulo Nómina en Dolibarr"). erp-node nunca crea esas tablas.

### Familia del empleado (`nomina/familia`, Dolibarr 7542990)

Contactos de emergencia, hijos y personas a cargo, y referencias (`llx_nomina_empleado_familia`, una
fila por persona; `tipo` = EMERGENCIA, CARGO o REFERENCIA). Permiso `nomina.liquidador.write` (o
administrador), como `api_familia`. Rutas `/api/web/nomina/familia/...`:

| Método y ruta             | Qué hace                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET empleado/:idUsuario` | Personas del empleado por tipo y catálogos (tipos, documentos, parentescos sugeridos)               |
| `POST guardar`            | Crear o editar (con `rowid`); siempre hay un contacto principal: el primero, o el que se marque     |
| `POST eliminar`           | Borrar (`rowid`); si era el principal, pasa al siguiente contacto de emergencia                     |
| `GET listado`             | Contactos de emergencia: `tipo` (EMERGENCIA, CARGO, REFERENCIA, TODOS, SIN_EMERGENCIA), `retirados` |
| `POST listado/excel`      | Excel con las filas (`ids`) y columnas (`columnas`) visibles de la grilla                           |

`FamiliaService.variablesEmpleado` deja listas las variables `[CONTACTO_EMERGENCIA]`,
`[TELEFONO_EMERGENCIA]`, `[NUMERO_HIJOS]` y `[PERSONAS_A_CARGO]` para cuando se porten los documentos
del empleado. La marca _dependiente_ es informativa (no toca la retención). La impresión del
listado es de la pantalla (web), no de la API.
