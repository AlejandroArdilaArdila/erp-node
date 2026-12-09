# Nómina web: plan de trabajo desasistido (desde 2026-12-09)

Plan para avanzar sin el usuario, con las reglas de trabajo autónomo de siempre:

- Cada tarea: código + pruebas; si toca dinero o escrituras, **comparador contra el PHP real** en
  copias (`COMPARADOR_ORIGEN=mercaboy_prueba_capturas`, copias borradas al final) con los permisos
  de producción; revisión de la pantalla en el banco de capturas.
- **Publicar sin preguntar** solo si `npm run check` y `web:test` pasan, los comparadores dan cero
  diferencias (o solo correcciones documentadas) y **no** hay script SQL/GRANT nuevo pendiente. Si
  hace falta un GRANT: dejar el script listo, commit sin publicar y seguir con la siguiente tarea.
- Correcciones de bugs de Dolibarr: se corrigen y se anotan en `docs/pendientes-equipo.md`.
  Decisiones de negocio dudosas: la opción más fiel a Dolibarr, anotada como "Decisión pendiente".
- Avance de cada tarea en `docs/bitacora-autonoma.md` (hecho, commits, publicado o no y por qué).

Estado al empezar: N0–N4b publicados (liquidar, validar y contabilizar, revertir, documentos, correo,
provisiones). Pendiente del usuario: correr `sql/2026-12-08_nomina-escrituras.sql` en producción y
revisar la deducción "prestam moto" de Camila Quintero (NOM-2026-4-I y 5-I no cuadran).

## Tareas, en orden

| #   | Tarea                                                                                                                                                                                                                                                                              | Riesgo | Estado                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------- |
| T1  | Observación 1 del usuario: grillas de Liquidaciones, Empleados, Seguridad social, Conceptos y Valores del año al 100 % del alto disponible; iconos en las pestañas de Nómina                                                                                                       | Bajo   | Hecha y publicada (2026-12-09)                                                   |
| T2  | Observación 2 del usuario: columna **Acciones** en el listado de liquidaciones como en Dolibarr: ver/editar en el liquidador, Excel, PDF, ZIP de desprendibles, validar, revertir, eliminar (ya existen en la API y en el panel; aquí como iconos por fila, con permisos y estado) | Bajo   | Hecha y publicada (2026-12-09)                                                   |
| T3  | Acciones que faltan en la API: **separar por centro de costo** (`btnSepararCC`) con su comparador                                                                                                                                                                                  | Medio  | Hecha y publicada (2026-12-09)                                                   |
| T4  | **Egreso de nómina** (pagar a los empleados: comprobantes de egreso y su asiento) y **anular egresos** de una liquidación, con comparador contra el PHP (`_anularEgresosNominaCore` y el egreso de nómina de custom/nomina)                                                        | Alto   | Hecha y publicada (2026-12-09)                                                   |
| T5  | N4c: **pagar y anular pagos a entidades** desde Provisiones (`pagoEntidades/pagar` y `/anular`, egresos contables) con comparador                                                                                                                                                  | Alto   | Hecha y publicada (2026-12-09)                                                   |
| T6  | N5: pantallas de vacaciones, prima y cesantías/intereses (la API existe sin comparador: primero comparador, luego pantalla)                                                                                                                                                        | Medio  | Publicada (T6a, T6b, T6c)                                                        |
| T7  | N6: novedades (incapacidades, licencias, inasistencias) y retiro / liquidación de contrato (comparador + pantalla)                                                                                                                                                                 | Medio  | T7a y T7b publicadas                                                             |
| T8  | N7: turnos, jornada y aprobación de horas extra (comparador + pantalla)                                                                                                                                                                                                            | Medio  | T8a, T8b publicadas; T8c1 publicada; T8c2 publicada; T8c3 publicada; T8 completa |
| T9  | Etapa 5 (después, con el usuario): PILA, nómina electrónica DIAN y certificado 220                                                                                                                                                                                                 | Alto   | Con el usuario                                                                   |

T9 (decidido con el usuario el 2026-12-09): orden T9a PILA (archivo plano, comparador contra el TXT
del PHP), T9b certificado 220 (datos y PDF) y T9c nómina electrónica. mercaboy todavía no transmite
nómina electrónica: T9c es habilitarla, no migrar envíos existentes.
T9a (PILA) publicada (67676af): comparador 39 iguales, 0 diferencias, 3 esperadas; sin GRANT nuevo.
T9b (certificado 220) publicada (aea0189): comparador 15 iguales, 0 diferencias, 10 esperadas; sin
GRANT nuevo (solo lee).
T9c (nómina electrónica) en partes: T9c1 (publicada, 2e8a595) vista previa sin firmar con las nóminas validadas del mes
(conceptos, totales, avisos y XML NominaIndividual; comparador contra getPreXml): 1 igual, 0
diferencias, 98 esperadas; sin GRANT nuevo (solo lee). T9c2 (hecha sin publicar): lo pagado por
egreso en el mes (anticipos de vacaciones y de prima, prima, cesantías e intereses pagados con
egreso, liquidación de contrato): 2 iguales, 0 diferencias, 105 esperadas; sin GRANT nuevo.
T9c3, con el usuario: numeración (prefijo y consecutivo), firma con el certificado de la empresa y
envío (directo a la DIAN o por el proveedor), validación contra los XSD de la DIAN y set de pruebas
de habilitación.

T4 y T5 crean documentos contables: van con comparador del libro (como validar y contabilizar) y no
se publican si el comparador no queda en cero. Si una tarea se bloquea, se anota el motivo aquí y se
pasa a la siguiente.
