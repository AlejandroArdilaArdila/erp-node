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
| 2     | Cliente del facturador (token, tiempo límite, 401) e interpretación de la respuesta, log y auditoría | Pendiente              |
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
