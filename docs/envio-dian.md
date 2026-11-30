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
| 3     | Cola: reclamar documentos sin duplicar, reintentos con espera y tope, apagada por defecto            | Pendiente              |

### Etapa 1: JSON de envío

Port de `integrosJsonDianParaEnvio` y lo que llama: nota de facturación, embalaje ("um"),
orden de compra, peso de la mercancía, observaciones del formato simple (`pdf_simple::observaciones`:
referencia del cliente, proyecto, nota pública en texto o HTML, texto libre `INVOICE_FREE_TEXT`),
retenciones agrupadas por tarifa (ReteICA por mil), total de retenciones y neto a pagar, con
el mismo `json_encode` de PHP (orden de claves, `{}` → `[]`, decimales de PHP 8.3).

**Variables de sustitución** (`__METODO_PAGO__`, `__MYCOMPANY_NAME__`…) en la nota pública o en el
texto libre: dependen de las traducciones y del motor de sustituciones de Dolibarr y todavía no
están portadas. Un documento así **no se arma**: se marca "no soportado" con la lista de variables
y no se envía, para que nunca le llegue al cliente una factura con observaciones distintas.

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

**Nada lo llama todavía**: la etapa 3 lo pone en una cola. Hasta entonces el envío sigue en Dolibarr.
Permisos que necesita `erp_node`: `sql/2026-11-30_envio-dian.sql` (aplicar con la etapa 3).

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
- No se guarda la constancia de "script de mantenimiento" de cada corrida (la tendrá la cola, etapa 3);
  el resumen queda en el log de erp-node.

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
