# Envío a la DIAN por cola (fase 4) — en TypeScript

Reemplaza al envío por lotes de Dolibarr (`custom/integros/scripts/enviarFacturasDian.php` +
`lib/facturacion_dian.lib.php`), que hoy:

1. toma los documentos pendientes (`estado < 0`) de las tres tablas de transacciones DIAN;
2. **completa el JSON** de cada uno (`integrosJsonDianParaEnvio`) con los datos de la
   representación gráfica y lo guarda;
3. pide un token al facturador (`FACTURACIONE_MYPARAM8/login_check`) y envía el documento;
4. interpreta la respuesta (aceptado, regla 90 "procesado anteriormente", código 98
   "intente más tarde", rechazado), actualiza la transacción (con el CUFE/CUDE que devuelve
   la DIAN), guarda un log (`llx_facturacione_log_dian`) y una constancia de auditoría.

Problemas que corrige la cola: dos corridas a la vez envían el mismo documento (no se
reclama: el estado "en proceso" está comentado), `CURLOPT_TIMEOUT => 0` (sin tiempo límite)
y los errores de conexión se reintentan en cada corrida sin espera ni tope.

En mercaboy (preproducción) el envío no está configurado: no hay URL del facturador ni tarea
programada. Las pruebas usan un facturador falso; nunca se envía nada al real.

## Etapas

| Etapa | Qué                                                                                                  | Estado                 |
| ----- | ---------------------------------------------------------------------------------------------------- | ---------------------- |
| 1     | JSON de envío (`envio-dian-json.ts`, `envio-dian.repositorio.ts`)                                    | **Lista** (2026-11-30) |
| 2     | Cliente del facturador (token, tiempo límite, 401) e interpretación de la respuesta, log y auditoría | **Lista** (2026-11-30) |
| 3     | Cola: reclamar documentos sin duplicar, reintentos con espera y tope, apagada por defecto            | **Lista** (2026-11-30) |

### Etapa 1: JSON de envío

Port de `integrosJsonDianParaEnvio` y lo que llama: nota de facturación, embalaje ("um"),
orden de compra, peso de la mercancía, observaciones del formato simple (`pdf_simple::observaciones`:
referencia del cliente, proyecto, nota pública en texto o HTML, texto libre `INVOICE_FREE_TEXT`),
retenciones agrupadas por tarifa (ReteICA por mil), total de retenciones y neto a pagar, con
el mismo `json_encode` de PHP (orden de claves, `{}` → `[]`, decimales de PHP 8.3).

**Variables de sustitución** (`__METODO_PAGO__`, `__MYCOMPANY_NAME__`…) en la nota pública o en el
texto libre: ver "Variables de sustitución" más abajo.

Comparación con Dolibarr (`sql/diagnostico/comparar-json-dian.mts`, que llama a la función PHP real
con `sql/diagnostico/php/json-dian-envio.php` sobre una copia): **53 de 53 transacciones idénticas**
(las de mercaboy más casos preparados: nota en texto y HTML con entidades, referencia de cliente,
proyecto, orden de compra, nota de facturación, dos tarifas de retefuente, ReteIVA, ReteICA que no
cuadra con las líneas, pesos en gramos y unidades, embalajes y texto libre); la nota con variables
quedó "no soportada", como se esperaba.

Hallazgo: Dolibarr se conecta a MySQL como **root** (`conf.php`); ver S22 en `pendientes-equipo.md`.

### Etapa 2: envío, respuesta, log y auditoría

Port de `getToken()`, `enviarFactura()`, `obtenerFacturas()` e `integrosAprobarLogProcesadoAnterior()`
(`lib/facturacion_dian.lib.php`), de `integrosDianConstanciaEnvio()` (`lib/auditoria_fallas.lib.php`) y
del bucle de `scripts/dian/enviarFacturasDian.php`:

| Archivo                      | Qué                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `envio-dian-respuesta.ts`    | Lógica pura: tipo y endpoint, aceptado / regla 90 / código 98 / rechazado, log a aprobar, constancia |
| `facturador-dian.cliente.ts` | HTTP: `login_check` y envío, con tiempo límite                                                       |
| `envio-dian.repositorio.ts`  | Pendientes, JSON completado, resultado en una transacción, log y constancia                          |
| `envio-dian.service.ts`      | `EnvioDianService.enviarPendientes(fkFactura?)`: una corrida del lote                                |

Lo llama la cola (etapa 3). Permisos que necesita `erp_node`: `sql/2026-11-30_envio-dian.sql`.

Igual que Dolibarr: modo prueba (`INTEGROS_DIAN_SIMULAR_ENVIO`), un 401 renueva el token y reintenta
una vez (el segundo 401 detiene el lote), regla 90 → procesado y se aprueba el log del envío anterior
con su CUFE, código 98 → sigue pendiente, aceptado → CUFE/CUDE de `XmlDocumentKey` y se borran los
logs de error (menos los de regla 90), constancia "Resultado · Origen · Documento · Mensaje" en
`llx_integros_auditoria_cambios`.

#### Diferencias con Dolibarr (correcciones)

- **Tiempo límite**: 30 s el token y 120 s el envío (antes `CURLOPT_TIMEOUT => 0`). Si vence, el
  documento queda pendiente; si la DIAN sí lo recibió, el siguiente intento recibe la regla 90.
- **Un 200 que no es JSON** (p. ej. una página de error de un proxy) ya no marca el documento como
  rechazado: Dolibarr lo dejaba en estado 0 (que nunca se reintenta) con todos los campos en blanco.
  Ahora queda pendiente, con log y constancia "Respuesta no válida del facturador".
- **Escrituras en una transacción**: actualizar la transacción, el CUFE, borrar logs, el log y la
  aprobación de la regla 90 van juntos (antes consultas sueltas que podían quedar a medias) y con
  consultas preparadas (antes SQL armado con `escape`).
- Campos recortados al largo de su columna (en modo estricto MySQL rechazaba el UPDATE entero).
- Sin documentos pendientes no pide token; sin usuario o clave no llama; un 200 sin token es error.
- Un `type_code` desconocido no se envía (antes iba a la raíz del facturador con tipo 0).
- Origen de la constancia: "Lote automático (erp-node)", para distinguirlo del lote de Dolibarr.
- La constancia de cada corrida (módulo Mantenimiento) la guarda la cola (etapa 3).

#### Comparación con Dolibarr

`sql/diagnostico/comparar-envio-dian.mts` corre el **script real** de Dolibarr
(`sql/diagnostico/php/enviar-dian-copia.php`) y `EnvioDianService` sobre dos copias de mercaboy, contra
el mismo **facturador falso local** (nunca el real), con siete respuestas: aceptado, rechazado, regla 90
(la mitad con un envío previo aceptado en el log), código 98, HTTP 500, 401 una vez y 200 que no es
JSON; antes, logs de error que el aceptado debe borrar. erp-node corre con un usuario MySQL que solo
tiene los permisos de `sql/2026-11-30_envio-dian.sql`.

Resultado (2026-11-30): **54 documentos, mismas 55 peticiones al facturador, transacciones, 71 logs y
54 constancias idénticos; 0 diferencias no esperadas.** Las 70 diferencias esperadas son las de los 7
documentos con 200 no JSON (Dolibarr: estado 0 y campos en blanco; erp-node: pendiente). Las copias
`mercaboy_prueba_envio_php` y `mercaboy_prueba_envio_erp` quedan para revisión.

Lo que encontró la prueba al armarse: con `execFileSync` el facturador falso no podía responder y el
curl de Dolibarr, sin tiempo límite, esperó indefinidamente: es el mismo bloqueo que tendría el lote
real con un facturador colgado.

### Etapa 3: cola (`ColaDianService`)

Reemplaza a la tarea programada de Dolibarr (`scripts/dian/enviarFacturasDian.php`). **Apagada por
defecto** (`DIAN_ENVIO_COLA=false`). Los documentos por enviar siguen siendo las transacciones de
Dolibarr con estado < 0; la tabla propia `llx_erp_envio_dian` (`sql/2026-11-30_cola-dian.sql`) solo
lleva los reintentos. No se modifica ninguna tabla de Dolibarr.

Cada `DIAN_ENVIO_INTERVALO_SEGUNDOS` (60 por defecto):

1. Toma el candado de la cola (`GET_LOCK`): con varias instancias de erp-node, una sola procesa.
2. Busca hasta 20 pendientes cuyo turno llegó (nunca intentados, con la espera vencida o ya
   terminados que Dolibarr volvió a dejar pendientes), con 1 minuto de gracia desde su creación.
   Sin candidatos no pide token.
3. Por documento: toma el candado de su factura (el mismo de la venta POS y de la cola H3: no se
   envía mientras se arma el JSON), relee que siga pendiente y lo envía (etapa 2).
4. Resultado definitivo (aceptado, regla 90, rechazado) → terminado. Temporal (conexión, HTTP,
   código 98, respuesta no válida, JSON no soportado) → espera de 1, 2, 4… minutos hasta 6 h; a
   los 20 intentos queda **fallido** (estado 2) y no se reintenta solo.
5. Si falla la autenticación o falta configuración: no cuenta intentos y la cola se pausa 5, 10…
   hasta 60 minutos. En modo prueba no envía nada.
6. Si procesó documentos, constancia de la corrida en la auditoría (módulo Mantenimiento, card
   `/erp-node/cola-dian`), como el lote de Dolibarr.

Corrige del lote: dos corridas a la vez enviaban el mismo documento (el estado "en proceso" estaba
comentado) y los errores se reintentaban en cada corrida, sin espera ni tope.

**Prueba** (`sql/diagnostico/probar-cola-dian.mts`, copia de mercaboy y facturador falso, usuario MySQL
con solo los permisos de los dos scripts), 2026-11-30, **aprobada**: dos instancias a la vez sobre 54
pendientes → ningún documento enviado dos veces (una cede con "otra instancia"); el de una factura
con el candado de una venta tomado se saltó y salió en la vuelta siguiente; 31 temporales con espera
de 1 min que una vuelta inmediata no reenvía y, al vencer, se reintentan una vez (espera 2 min);
aceptadas en Dolibarr = terminadas en la cola; con la autenticación rechazada, pausa sin envíos ni
intentos; constancias de la corrida guardadas.

#### Encender la cola en un cliente

1. Aplicar `sql/2026-11-30_envio-dian.sql` y `sql/2026-11-30_cola-dian.sql` (administrador de MySQL).
2. Comprobar en Dolibarr la URL del facturador, el usuario y la clave (Ajustes software FE) y que el
   modo prueba esté apagado.
3. **Apagar la tarea programada de Dolibarr** que corre `enviarFacturasDian.php` para ese cliente
   (crontab). Si corren las dos pueden enviar el mismo documento (la DIAN responde la regla 90 y se
   maneja, pero queda un rechazo en el log). Los envíos manuales desde Dolibarr siguen funcionando.
4. Si hay pendientes viejos que NO se deben enviar (p. ej. en habilitación, donde la DIAN los cuenta
   contra el set de pruebas), `DIAN_ENVIO_DESDE=AAAA-MM-DD HH:MM` en `tenants/<cliente>.env`: la cola
   solo toma transacciones con `date_creation` desde esa fecha (hora local). Los anteriores quedan
   como están (se pueden enviar a mano desde Dolibarr). Vacía: todos.
5. `DIAN_ENVIO_COLA=true` en `tenants/<cliente>.env` y `pm2 reload`. En el log de erp-node: "Cola de
   envío a la DIAN encendida" (con la fecha, si se puso `DIAN_ENVIO_DESDE`).
6. Seguimiento: `SELECT estado, ultimo_resultado, COUNT(*) FROM llx_erp_envio_dian GROUP BY 1, 2;` y
   los fallidos (estado 2). Volver atrás: `DIAN_ENVIO_COLA=false` y encender de nuevo la tarea de
   Dolibarr.

Las notas con variables que erp-node todavía no arma (ver abajo) quedan "No enviado" y, tras 20
intentos, fallidas: esos documentos se envían desde Dolibarr.

### Variables de sustitución (`envio-dian-sustituciones.ts`)

Port de `make_substitutions()`, de la parte de `getCommonSubstitutionArray()` que aplica a una factura
en el lote (consola, sin usuario, idioma `MAIN_LANG_DEFAULT`) y de `integros_pdf_sustituir()` /
`integros_pdf_variablesDocumento()`. En la nota pública van las variables de Dolibarr y las propias de
Integros (y la línea con una variable propia vacía se quita); en el texto libre, solo las de Dolibarr
con `__FROM_NAME__` / `__FROM_EMAIL__` del emisor, como en `pdf_simple::observaciones`.

El orden de las claves (Dolibarr reemplaza en orden y un valor puede traer otra variable), las
traducciones es_CO que usan (medios y condiciones de pago, meses, separadores, formato de fecha) y los
símbolos de moneda vienen de una instantánea generada con el PHP real:
`sustituciones-dolibarr.datos.ts` (`sql/diagnostico/php/instantanea-sustituciones.php`; volver a
generarla al actualizar Dolibarr). Las traducciones cambiadas desde la configuración
(`llx_overwrite_trans`, `MAIN_OVERWRITE_TRANS_es_CO`) se leen de la base.

| Portadas                                                                                                                                                           | No portadas (el documento queda "no soportado" y se envía desde Dolibarr)                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Propias de Integros: `__METODO_PAGO__`, `__CONDICION_PAGO__`, `__CUENTA_BANCARIA__`, `__PROYECTO__`, `__REF_CLIENTE__` y las que en una factura son siempre vacías | Montos en letras (`__AMOUNT_TEXT__`…) y fechas en texto (`__DATE_YMD_TEXT__`, `__DAY_TEXT__`)  |
| Documento: `__REF__`, `__ID__`, `__REF_CLIENT__`, notas, fechas (`__DATE_YMD__`, vencimiento, creación, validación)                                                | Teléfonos con valor (`dol_print_phone`), estado y país en texto, dirección completa, capital   |
| Montos crudos y con formato (`__AMOUNT__`, `__AMOUNT_FORMATTED__`, IVA, base, multimoneda)                                                                         | Saldo (`__AMOUNT_REMAIN__`), anticipos, tabla HTML, URLs de pago y descarga, vCard del usuario |
| Empresa (nombre, NIT, dirección, país, moneda), tercero (nombre, NIT, correo, dirección, país)                                                                     | Campos extra `__EXTRAFIELD_…__`, traducciones `__(Clave)__`, fecha de modificación             |
| Fecha actual (día, mes y año, nombres de mes), usuario del lote (vacío), constantes `__[NOMBRE]__`                                                                 | Otro idioma que no sea es_CO                                                                   |

Una variable que Dolibarr no conoce queda tal cual, como en Dolibarr.

**Comparación con el PHP real** (`comparar-json-dian.mts` con `PREPARAR=1`, copia de mercaboy, 2026-11-30):
los 11 medios de pago (con y sin traducción), condiciones de pago, cuentas con y sin banco, notas en texto
y HTML con quita de líneas, variables comunes, constantes, fecha actual y texto libre con variables en
todas las facturas: **52 de 54 idénticas**; las otras dos son las esperadas: `__AMOUNT_TEXT__` (no
soportada) y la corrección S23.

**S23 (corregido):** `isASecretKey()` de Dolibarr solo reconoce nombres en inglés, así que
`__[FACTURACIONE_API_CLAVE]__` en una nota o en el texto libre imprime la clave del facturador en la
factura (comprobado con el PHP real). erp-node oculta también los nombres en español (`…CLAVE`,
`…CONTRASENA`, `…SECRETO`, `…APIKEY`, `…_PIN`) y cualquier valor cifrado (`dolcrypt:`).

Hallazgo (no se porta): Dolibarr escribe mal los montos en letras en español (`__AMOUNT_TEXT__` de
307.250 da "Tres cien Siete mil dos cien cincuenta").
