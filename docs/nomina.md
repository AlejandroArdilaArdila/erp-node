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

| Etapa web | Pantallas                                                                                                                                                                                                        | Estado                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| N0        | Función encendida en la sesión, menú, script GRANT                                                                                                                                                               | Hecha (2026-12-09)            |
| N1        | Nómina: Empleados (cuenta de pago, bonos y deducciones), Seguridad social, Conceptos, Valores del año, Ajustes. Ficha del usuario: Perfil de Nómina (datos, libranzas, deducciones, liquidaciones), RRHH y Banco | Hecha (2026-12-09)            |
| N2        | Listado de nóminas e historial de acciones                                                                                                                                                                       | Hecha (2026-12-09)            |
| N3        | Liquidar (antes, comparador de la liquidación en cero diferencias)                                                                                                                                               | Pendiente                     |
| N4        | Provisiones: comparador de la API (N4a), pantalla (N4b); pagos a entidades (N4c)                                                                                                                                 | N4a y N4b hechas (2026-12-09) |
| N5–N7     | Vacaciones, prima y cesantías; novedades y retiro; turnos, jornada y horas extra                                                                                                                                 | Pendiente                     |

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

## Cuenta bancaria del empleado: una sola fuente

La cuenta a la que se le paga al empleado es su **cuenta predeterminada de RRHH y Banco**
(`llx_user_rib` + `llx_user_rib_extrafields`). Todo lo que la necesite la pide a
`CuentaPagoEmpleadoService` (`libs/domain/src/nomina/perfil/cuenta-pago-empleado*.ts`): predeterminada
(la de mayor id si hay varias) → única cuenta → campos viejos `llx_user_extrafields.account_number` /
`account_type` marcada "sin cuenta en RRHH". La configuración de nómina solo la muestra, deja elegir la
predeterminada y enlaza a RRHH y Banco; `fk_bank` es la cuenta **de la empresa** para pagar.

Mientras conviva el ERP clásico, cada cambio de cuentas copia la que manda a `account_number` /
`account_type` en la misma transacción (el liquidador PHP lee de ahí). **Se quita cuando se apague el
ERP clásico.** Detalle y datos de mercaboy: `docs/pendientes-equipo.md` ("Nómina: cuenta bancaria del
empleado con una sola fuente").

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

### Dotación (`nomina/dotacion`, Dolibarr 906b1f5, efca100, a5e4b71, c8016e7 y ff3fa24)

Dotación de ley por periodos (fechas límite configurables): quién tiene derecho (tipo de contrato,
tope en salarios mínimos y antigüedad, o decisión manual), qué recibe (grupos por cargo con sus
elementos y tallas) y cómo (física, vale o tarjeta). Tablas `llx_nomina_dotacion_*` (12, las de
`sql/llx_nomina_dotacion*.sql` del módulo). Rutas `/api/web/nomina/dotacion/...`:

Configuración, **solo administradores** (403 si no; como `api_dotacion::_admin`), y ficha del
empleado con `nomina.liquidador.write`:

| Método y ruta                                              | Qué hace                                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET config` / `POST config/guardar`                       | Configuración general (constantes `NOMINA_DOTACION_*`), validada y guardada en una transacción |
| `GET emisores` / `POST emisores/guardar`, `eliminar`       | Emisores de vales y tarjetas (tercero opcional)                                                |
| `GET terceros?q=&id=`, `GET productos?q=&ids=`             | Búsquedas para el emisor y para ligar productos del inventario                                 |
| `GET elementos` / `POST elementos/guardar`, `eliminar`     | Elementos (prenda, calzado, EPP) con sus productos por talla                                   |
| `GET grupos` / `POST grupos/guardar`, `copiar`, `eliminar` | Grupos por cargo: cargos, elementos y cantidades, forma propia                                 |
| `GET empleado/:idUsuario` / `POST empleado/guardar`        | Ficha: derecho (criterios), decisión manual, grupo, forma y tallas                             |

Entregas: leer con `nomina.dotacion.read`, registrar con `nomina.dotacion.write`:

| Método y ruta                                                                           | Qué hace                                                                          |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET periodos`                                                                          | Periodos, fechas sugeridas, emisores, formas, acta, bodegas y `puede_registrar`   |
| `POST periodos/abrir`                                                                   | Crea el periodo y arma la lista de quién tiene derecho (avisa a quienes entregan) |
| `POST periodos/guardar`, `actualizar`                                                   | Nombre, valor y nota; rehacer la lista (solo las pendientes)                      |
| `POST periodos/estado`, `eliminar`                                                      | Cerrar o reabrir; eliminar solo sin entregas registradas                          |
| `GET periodos/:id/entregas`, `GET entregas/:id`                                         | Lista del periodo; una entrega con sus elementos                                  |
| `POST entregas/registrar`                                                               | Entregada (física, vale o tarjeta), no entregada con motivo o pendiente           |
| `POST entregas/registrar-varias`                                                        | Varias pendientes como entregadas con la misma fecha (`hechas`, `omitidas`)       |
| `POST entregas/inventario`                                                              | Producto y existencia por elemento según la talla y la bodega                     |
| `GET entregas/:id/devoluciones`, `POST entregas/devolucion`, `POST devoluciones/anular` | Devoluciones (cambio de talla, retiro, defecto u otro)                            |
| `GET entregas/:id/acta`                                                                 | Variables y filas del acta (`[PERIODO]`, `[FECHA_ENTREGA]`, filas `EL_*`)         |
| `POST entregas/acta-firmada`                                                            | Sube el acta firmada (PDF, JPG o PNG en base64, hasta 10 MB)                      |
| `GET entregas/:id/archivo?cual=acta\|firmada`                                           | Descarga el acta generada (por Dolibarr) o la firmada                             |
| `GET empleado/:idUsuario/paz-y-salvo?hasta=`                                            | Estado de la dotación para el paz y salvo (`[DOTACION_RESUMEN]`, filas `DT_*`)    |

Inventario: con `NOMINA_DOTACION_STOCK` y el módulo de stock activos, la entrega física saca de la
bodega el producto de cada talla con el código `DOTE-<id>` y cada devolución entra (o cambia de
talla) con `DOTD-<id>`. Al guardar se **concilia** lo ya movido con ese código (volver a guardar no
duplica; pasar a pendiente devuelve todo). Los movimientos se hacen con `MovimientosStockService`
del dominio inventario (mismos candados y PMP). Con la contabilización automática de integros
encendida (`INTEGROS_STOCK_CONTABILIZAR_AUTO`) cualquier movimiento responde 409: esa entrega se
registra en Dolibarr, que genera el asiento.

Avisos (app y/o correo, según `NOMINA_DOTACION_AVISO_*`): al abrir un periodo, a quienes entregan; al
registrar una entrega, al empleado. Los recordatorios antes de la fecha límite siguen en el cron de
Dolibarr. El PDF del acta (y las actas unidas) los sigue generando Dolibarr con el diseñador de
documentos.

Pantallas web (`apps/web/src/app/paginas/nomina/dotacion*.ts`): pestaña **Dotación** del Perfil de
Nómina (ficha y, con `nomina.dotacion.read`, lo recibido para el paz y salvo), **Entregas de
dotación** (Prestaciones y novedades) y **Configuración de dotación** (Configuración, solo
administradores). El acta se descarga si Dolibarr ya la generó; generarla y unir varias sigue allá.

## Asiento de la nómina: incapacidades, prórrogas y devengos (ERP clásico 84a8402, 4e6f3d5, 5abee80)

- **Incapacidad EPS/ARL según la cuenta crédito del concepto.** La cuenta débito siempre es la cuenta
  por cobrar a la entidad (clase 1). Con crédito clase 4 (ingreso por recuperación) el asiento no
  cambia. Con crédito clase 5 (gasto de incapacidades) se registra en bruto:
  - Sueldos va sin la incapacidad (EPS: días 1-2 de la empresa + EPS; ARL: todo), con piso en 0.
  - Débito al gasto de incapacidades por toda la incapacidad, a nombre del empleado.
  - Débito a la cuenta por cobrar por lo que reconoce la entidad, a nombre de la entidad.
  - Crédito al gasto como "menor valor del gasto por reconocimiento", a nombre del empleado.

  Ejemplo: devengado $ 1.000.000, días de la empresa $ 66.667 y EPS $ 177.778. El asiento queda así:

  | Cuenta                     |    Débito |   Crédito |
  | -------------------------- | --------: | --------: |
  | Sueldos                    | $ 755.555 |           |
  | Gasto de incapacidades     | $ 244.445 | $ 177.778 |
  | Cuenta por cobrar a la EPS | $ 177.778 |           |

  Las cuentas al revés (débito clase 5, crédito clase 1) se rechazan con un mensaje que dice cómo
  arreglarlas.

- **Prórrogas.** Los días 1-2 de la incapacidad común son de la empresa solo en el período donde la
  incapacidad empieza. `ausenciasEnPeriodo` devuelve `diasIncapacidadEmpresa`, y `calcularEmpleado`
  lo usa (si no llega, son 2 días como antes). En una incapacidad pagada al 100 %, esos días no
  cuentan en `diasIncapacidad100`.
- **Devengos de `llx_devengos_nomina`** (auxilios, dotación, apoyo de sostenimiento, teletrabajo,
  bonificación, indemnización, reintegro, viáticos y anticipos; se toma la última fila de cada
  liquidación). Cada uno va al débito de la cuenta de su concepto por rol. Si tiene valor y el
  concepto no tiene cuenta, la validación lo dice. Antes el asiento quedaba descuadrado.
- **Advertencia de pasivos a nombre del empleado como tercero.** El NIT se compara sin puntos, sin
  espacios y sin dígito de verificación.

## Horas extra por días: cómo se paga cada día (ERP clásico db608bd y f305b31)

- `dominicalesEnJornada` (getDominicalesEnJornada) devuelve también `motivos`: por qué cada domingo
  o festivo es de la jornada o de descanso. Ejemplos: «tiene asignado el turno "F - Descanso", que
  es de descanso (no laborable)», «es rotativo y ese día no tiene turno asignado…», «su jornada no
  incluye los festivos». Llega en `recargos-rotativos` (`dominicalJornada.motivos`).
- `calculo/explicar-horas-extra.ts` (`infoDiaHorasExtra`, `explicarDiaHorasExtra`) es el port de
  `_heInfoDia` y `_heExplicarDia`. Dice si el día es de descanso (hora + recargo) o de la jornada
  (solo el recargo), con la cuenta y el valor en `Decimal`. Marca error si se usa una columna «Dom.»
  en un día normal o una normal en domingo o festivo. Un día con horas y sin tipo «no se cuenta».
  Los pesos se muestran como «$ 35.000» (el ERP clásico usaba «$35,000»).
- Falta la tabla por días en la web: casillas de un solo tipo por día, botón para limpiar el día y
  la etiqueta «Cómo se paga». Hoy el liquidador web digita horas por tipo, y la jornada por día
  (turnos, `prefetchRecargosRotativos`) aún no entra al cálculo (pendiente N3d).

## Provisión de la prima ya pagada con egreso (ERP clásico c48079b)

Si la prima de "Crear Primas" (que cubre hasta el cierre del semestre) se pagó con un egreso
validado, las nóminas que **terminan el día del pago o después** ya no la provisionan: la nota de
causación de ese pago llevó al gasto lo que faltaba. Las nóminas que terminaron antes sí provisionan
(esa provisión es la que consume el pago). Los anticipos de prima no cuentan: solo pagan lo causado.

- Regla pura: `primaPagadaConEgreso(periodoInicio, periodoFin, fechaPago)` y
  `semestrePrimaDeNomina` en `provisiones/provisiones.ts`; `provisionFila` recibe
  `primaPagadaConEgreso` (prestaciones).
- La fecha del pago es el primer `fecha_recibido` de los egresos validados (estado 10) enlazados a
  `llx_prima.fk_egreso` del empleado, año y semestre (`pagosPrimaConEgreso`).
- Aplica igual en el asiento de la nómina, en Provisiones (fila APR) y en la explicación de cada
  valor (`PRIMA_PAGADA`: «La prima del semestre ya se pagó completa con egreso: no se provisiona.»).

Ejemplo: prima del 2.º semestre pagada con egreso el 10/12/2026. La quincena del 16 al 30/11 provisiona
$ 83.300 (base $ 1.000.000 × 8,33 %); la del 1 al 15/12 provisiona $ 0.

## Libro de vacaciones (ERP clásico 5b835d4, 93bcadc y ccb7658)

Cada empleado pide sus vacaciones y RR. HH. las aprueba, sugiere otra fecha o rechaza. Tablas del
ERP clásico: `llx_nomina_vacaciones_solicitud` y su historial `llx_nomina_vacaciones_solicitud_log`
(las crea el ERP clásico al actualizar el módulo; si faltan, la API responde 503).

- API: `web/nomina/libro-vacaciones/*` (`LibroVacacionesService`, `SolicitudesVacacionesRepositorio`,
  reglas puras en `libro-vacaciones/libro-vacaciones.ts`). Mismos campos JSON del PHP (`mapear`).
- Permisos, como `LibrovacacionesApi`: con sesión cada usuario ve y maneja **sus** solicitudes
  (crear, cambiar fechas, aceptar la sugerida, cancelar, historial). Con `nomina.vacaciones.aprobar`
  (derecho 600015 del ERP clásico): ver todas, registrar a nombre de otro (paso
  `creada_por_rrhh`), aprobar, sugerir otra fecha, rechazar (con motivo), bandeja, calendario del
  equipo y lista de empleados. El empleado no pide con inicio anterior a hoy; RR. HH. sí. Una fecha
  sugerida nunca puede ser pasada.
- Estados: pendiente → aprobada | sugerida | rechazada | cancelada; sugerida → aprobada (aceptar o
  aprobar), pendiente (contrapropuesta) o cancelada; aprobada → liquidada al registrarla.
- Fechas: el último día y el regreso salen de `VacacionesService.programar`, el mismo cálculo de
  Crear vacaciones (semana hábil, día de descanso, festivos, turnos y licencias). Así lo aprobado es
  lo que se liquida. Se rechazan cruces con vacaciones registradas o con otra solicitud abierta.
- Avisos que no bloquean: días pedidos por encima de lo disponible (vacaciones anticipadas) y
  compañeros del mismo centro de costo que salen en esas fechas.
- **Aprobar no crea la vacación** (igual que el ERP clásico). La aprobada queda precargada en Crear
  vacaciones (`solicitud` en la grilla). Al registrarla con `fk_solicitud`, en la misma transacción
  se inserta `llx_vacaciones` y la solicitud pasa a `liquidada` con su `fk_vacacion`
  (`marcarLiquidada`, paso `liquidada`). Si después se elimina ese registro de vacaciones, la
  solicitud vuelve a `aprobada` sin `fk_vacacion` (paso `liquidacion_eliminada`).
- Concurrencia: cada cambio corre en `TransaccionesLegado.ejecutar`. Bloquea al empleado
  (`llx_user` FOR UPDATE) y luego la solicitud (FOR UPDATE), en ese orden, el mismo de Crear
  vacaciones. El estado se revisa con la fila bloqueada. Si dos personas aprueban a la vez, la
  segunda recibe «No se puede aprobar una solicitud en estado "Aprobada".». El UPDATE además exige
  el estado de origen: si no cambia ninguna fila responde 409.
- Corrige Dolibarr: el saldo disponible usa el mismo cálculo de la grilla de Crear vacaciones
  (`saldoVacaciones`: base 360 menos no computables). El PHP contaba días calendario y decía que
  era «el mismo criterio que la grilla», pero no lo era. Además, las solicitudes se filtran por la
  entidad del usuario.
- Pantallas:
  - **Personas › Mis vacaciones** (`/m/mis-vacaciones`, cualquier usuario): saldo, pedir fechas con
    el último día y el regreso calculados al digitar, avisos, sus solicitudes con las acciones de
    cada estado e historial.
  - **Nómina › Libro de vacaciones** (`nomina.vacaciones.aprobar`):
    - Por aprobar: contadores y cruces del centro de costo. Aprobar una sugerida pregunta qué fechas
      se aprueban: las pedidas (`aprobar`) o las sugeridas (`aceptar`).
    - Calendario del equipo: por mes y centro de costo, con colores por estado.
    - Historial.
    - Registrar por un empleado.

    El nombre del empleado abre su perfil de nómina en la pestaña Vacaciones
    (`/v/usuarios/:id?pestana=vacaciones`).

  - **Perfil de Nómina › Vacaciones** (ficha del usuario): el mismo libro del empleado. La ve el
    propio empleado o quien puede aprobar, y la pestaña Perfil de Nómina sigue pidiendo
    `nomina.liquidador.write`.
  - **Vacaciones › Programar**: la fila lleva «Libro: aprobada». Al programar, inicio y días vienen
    de la solicitud con la casilla «Registrar la solicitud SV-…» marcada. Si se desmarca, la
    solicitud sigue aprobada.
- Permisos de base: `sql/2026-12-11_nomina-prima-egreso-libro-vacaciones.sql` (INSERT/UPDATE en la
  solicitud, INSERT en el historial).
