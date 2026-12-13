# Pendientes del porteo de apipos

Criterio (ADR 0008, 2026-11-29): se mantiene el **contrato** con el POS (URL,
campos, tipos, status, textos de error) y se **corrige** el comportamiento cuando
es un bug. Este documento lista lo corregido (para que el equipo sepa en qué
difiere erp-node de apipos) y lo que sigue abierto porque necesita una decisión.

Última actualización: 2026-11-30.

## Aplicado en `mercaboy` (preproducción, este servidor) el 2026-11-29

Respaldo previo: `/home/opc/respaldos/mercaboy-20261128-221744-antes-erp-node.sql.gz`.

| Qué                                | Detalle                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usuario MySQL `erp_node`           | `@localhost` y `@127.0.0.1` (erp-node se conecta por TCP), con SELECT en la base y los permisos mínimos de `sql/2026-11-2*.sql`. Contraseña solo en `tenants/mercaboy.env`.                                                                                                                                                                                                                     |
| `llx_pos_auditoria`                | No existía (`pos/auditoria` fallaba también en apipos). Creada con `apipos/sql/2026-08-02_pos_auditoria.sql`.                                                                                                                                                                                                                                                                                   |
| `llx_integros_producto_cliente`    | No existía (`productos/clientes` respondía 500 también en apipos). Creada con `apipos/sql/2026-07-16_integros_producto_cliente.sql`.                                                                                                                                                                                                                                                            |
| Migraciones de apipos no aplicadas | `validado` en las tablas de transacciones DIAN y `llx_integros_facture_link` / `llx_integros_facture_envio` (sin ellas `validarDescripciones`, `pdfDian` y `enviarFactura` fallaban también en apipos). Aplicadas con `sql/2026-11-29_dian-factura-publica.sql`. **Siguen sin aplicar** (no las usa erp-node todavía): `facture_extrafields.auditoria` y la tabla de `resumen_ventas_producto`. |
| B6                                 | Resuelto: `llx_pos_logs_errores` tiene la definición con `id`/`created_at`.                                                                                                                                                                                                                                                                                                                     |
| Deadlocks de la venta              | `sp_pos_crear_ticket_v1` con bloqueo ordenado de productos (verificado idéntico al fuente antes de reemplazar) y apipos en READ COMMITTED (`config/database.php`, revertible con `DB_ISOLATION_LEVEL`).                                                                                                                                                                                         |
| Índice único de aperturas          | Funcional sobre `NULLIF(ref_local, '')`: no requiere cambiar apipos ni Dolibarr.                                                                                                                                                                                                                                                                                                                |
| erp-node                           | `tenants/mercaboy.env` apunta a esta base; `erp-node-mercaboy` corriendo en el PM2 de root (no estaba) y guardado con `pm2 save`. Sin sitio en Apache: no recibe tráfico de los POS.                                                                                                                                                                                                            |
| B3                                 | `POS_ACTUALIZACION_URL_BASE=https://mercaboy-erp.waplicaciones.co/apipos`.                                                                                                                                                                                                                                                                                                                      |
| Permiso y constantes (S10, S13)    | Permiso 4000106 `enviarFactura` en `llx_rights_def` y en el descriptor del módulo (respaldo `/home/opc/respaldos/modIntegrospos.class.php.antes-enviarFactura`); constantes `INTEGROSPOS_PIN_MAX_INTENTOS` = 5 y `INTEGROSPOS_PIN_MINUTOS_BLOQUEO` = 5.                                                                                                                                         |

| Venta nativa (2026-11-30) | `VENTA_POS_NATIVA=true` en `tenants/mercaboy.env`; tablas `llx_erp_consecutivos` y `llx_erp_tareas_factura` y 51 permisos de `erp_node` (scripts de `sql/2026-11-30_*`, adaptados: `docs/encender-venta-nativa.md`). Enrutamiento del POS todavía apagado. |

| Aplicación web (2026-11-30) | `https://erp-node.waplicaciones.co/` sirve el frontend nuevo (`apps/web`); `/api/` sigue yendo a erp-node y `/docs` a Swagger. Vhost `/etc/httpd/sites-available/erp-node.waplicaciones.co.conf` (respaldo en `/home/opc/respaldos/erp-node.waplicaciones.co.conf.antes-frontend-*`); erp-node reiniciado con la sesión web. |

**No aplicado:**

- Índice único en `llx_facture_extrafields.ref_local` (H2): las notas crédito
  pueden llevar el mismo `ref_local` que su venta (`sp_pos_nota_credito_crear`
  deduplica filtrando `f.type = 2`) y varios procedimientos insertan `''`. Hace
  falta otra clave (p. ej. `ref_local` + tipo de documento) o normalizar antes los
  procedimientos.
- ✅ Prueba de carga por HTTP (2026-11-30), en una copia de mercaboy con un usuario
  de clave de prueba: **86 ventas (1, 10, 25 y 50 a la vez) sin una falla**; con 50
  simultáneas p50 0,9 s y p95 1,6 s. Numeración consecutiva sin huecos ni repetidas
  (MBOY100020–100105), 851 líneas = 851 movimientos de stock (1.675 unidades), pagos =
  total facturado. Se cumple el criterio de salida de la fase 1. Ojo al copiar la base
  para pruebas: crearla con la misma intercalación (`utf8mb4_general_ci`); si no, los
  procedimientos fallan con "Illegal mix of collations".
- ✅ Limpiadas (2026-11-29) las 299 facturas de las pruebas de carga del 2026-11-28
  (`ref_local` `CARGA-…`) con `sql/2026-11-29_limpiar-facturas-carga.sql`: stock
  devuelto, sin huérfanos, asientos balanceados; quedan las 58 ventas reales.
  Respaldo previo: `/home/opc/respaldos/mercaboy-20261128-225822-antes-limpieza-carga.sql.gz`.
  Los números MBOY que usaron quedan como huecos. Una nueva prueba de carga vuelve
  a crear facturas: limpiar con el mismo script (prefijo `CARGA-HTTP-`).

## Abierto: necesita decisión del equipo

### Seguridad: endpoints no portados

| #   | Endpoint                                                                          | Problema                                                                                                                                    | Qué falta                                                                                                                          |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| S8  | `custom/integrospos/class/api_cashcontrol.class.php` (Dolibarr, apertura de caja) | Arma el SQL con `$request_data['idTerminal']` y `$request_data['fk_user']` sin escapar: inyección SQL para cualquiera que llegue a esa API. | No es código de erp-node. Corregir en Dolibarr (`(int)` o consultas preparadas) o retirar esa ruta cuando la caja pase a erp-node. |

### Credenciales que el POS necesita sin conexión (S1, S4, S6, S9)

Portadas con el **mismo contrato** (el POS valida el ingreso, calcula el CUFE/CUDE
y habla con el datáfono y Wompi sin pasar por el servidor), con mitigaciones:
límite de 30 descargas por minuto e IP, registro de cada descarga en el log
(usuario y cantidad, sin valores) y `Cache-Control: no-store`. Comparadas por
HTTP con apipos en una copia: respuestas idénticas.

| #   | Endpoint                                                        | Qué entrega todavía                                                                                      | Propuesta (requiere cambio en el POS)                                                                            |
| --- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| S9  | `GET integrospos/user/getUsersPos`                              | Hash de la clave, api_key guardada y **PIN de supervisor en texto plano** de todos los usuarios activos. | Entregar solo los usuarios de la terminal y un hash del PIN (no el PIN); la api_key, solo la del propio usuario. |
| S1  | `GET integrosone/user/getUsersOne`                              | Igual que S9 para la app integrosone.                                                                    | Igual que S9.                                                                                                    |
| S6  | `GET integrospos/pos/cajas` (y las resoluciones de getUsersPos) | Clave técnica y PIN DIAN del software (necesarios para el CUFE/CUDE local).                              | Mantener solo si el POS factura sin conexión; si no, calcular el CUFE en el servidor.                            |
| S4  | `GET integrospos/pos/configuracion`                             | Claves descifradas del datáfono (`password`, `client_secret`) y de Wompi (llave privada, secretos).      | Que el POS cobre a través del servidor (como ya hace Bold) y no reciba las llaves.                               |

### apipos con modo depuración en producción (S20) — resuelto

Los errores de apipos respondían con la excepción, las rutas de archivos y la traza
completa. **Aplicado 2026-11-30:** `APP_DEBUG=false` en `apipos/.env` (respaldo en
`/home/opc/respaldos/apipos.env.antes-app-debug`); verificado: un 401 responde solo
`{"message":"Unauthenticated."}`.

Pendiente relacionado: `apipos/.env` tiene permisos `777` (cualquier usuario del
servidor puede leer y modificar sus credenciales). Dejarlo en `640` con el grupo
del usuario de PHP-FPM.

### Ruta de depuración de apipos (S19)

`GET /api/test-dolibarr` devuelve 10 usuarios de `llx_user` con todas sus
columnas (hash de clave y api_key incluidos) a cualquiera con DOLAPIKEY. **No se
porta**; conviene quitarla de apipos (`routes/api.php`) ya.

### Configuración y datos

| #   | Dónde                                       | Problema                                                                                              | Qué falta                                                                       |
| --- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| B3  | `GET /api.php/integrospos/pos/update/check` | En la copia de apipos revisada, `APP_URL=http://localhost`: el POS recibe `http://localhost/pos.exe`. | Configurar `POS_ACTUALIZACION_URL_BASE` en `tenants/<cliente>.env`.             |
| B6  | `llx_pos_logs_errores`                      | Dos definiciones distintas de la tabla en el repositorio; solo una funciona con apipos.               | Verificar con `SHOW CREATE TABLE` (lo pide `sql/2026-11-28_registros-pos.sql`). |

### Clientes: tipos heredados del contrato (B11)

`customers/clients` responde `phone` y `zipcode` como **enteros**, igual que apipos
(`(int)` sobre columnas de texto): un teléfono `300 123 4567` sale como `300` y el
código DIAN `05001` como `5001`. Se conserva porque el POS en Dart lee esos campos
como enteros; corregirlo (texto) requiere un cambio coordinado con el POS.

### Entradas/salidas y recibos de caja: procedimientos almacenados (B10)

`entradasalidas/create` y `crearReciboCajaPOS` ya están en TypeScript con `VENTA_POS_NATIVA=true`
(etapas 14 y 15 de `docs/venta-pos-nativa.md`, mismo comportamiento que los procedimientos,
incluido lo de abajo); apagado, siguen llamando a `sp_pos_entrada_salida_crear` y
`sp_pos_recibo_caja_crear`, igual que apipos. erp-node corrige alrededor de ellos lo que se puede
sin tocarlos (C5). Quedan dentro de los procedimientos y hay que tenerlos en
cuenta:

- `sp_pos_entrada_salida_crear_interna` inserta el movimiento **sin transacción** y
  después genera el documento contable en otra: si el segundo paso falla, el
  movimiento queda sin documento.
- La numeración (`ES…`, `RC…`, `CE…`) es `MAX()+1` sobre la tabla; el candado de
  erp-node la protege mientras erp-node sea el único que crea estos documentos.
  Si apipos o Dolibarr crean recibos al mismo tiempo, pueden repetirse.
- **B47 (decisión del equipo):** `monto` es INT en el procedimiento y en
  `llx_pos_entrada_salidas.monto`: los centavos se redondean (10.5 → 11) y el recibo o
  egreso se contabiliza por el valor redondeado. Corregirlo requiere cambiar la columna
  (script SQL) y es dinero de corresponsal; el port lo conserva.
- El recibo de caja y el comprobante de egreso del corresponsal se contabilizan en el
  diario `AC – Diario de compras` (como B45 en la venta).
- **B52 (corregido con `VENTA_POS_NATIVA=true`):** el abono a facturas (`tipo: 1`) de
  `crearReciboCajaPOS` **siempre fallaba** en el procedimiento: el cursor `cur_facturas_abono`
  agrupa por `f.rowid, cc.codigo` y selecciona `rcd.amount`, y se creó con
  `ONLY_FULL_GROUP_BY`. El port usa `ANY_VALUE` (lo mismo que MySQL sin ese modo; verificado
  igual al procedimiento recreado sin el modo, 188 filas). Además rechaza antes un abono con
  `amount` menor que las facturas ("El monto a pagar ($…) es menor que el monto de las
  facturas ($…)"); el procedimiento guardaba el recibo por la suma y siempre fallaba la partida
  doble. **Ojo:** el reparto de pagos a facturas nunca había corrido en producción: probar con
  contabilidad al encender el flag. Con el flag apagado sigue fallando (procedimiento).
- **B51 (corregido):** `JSON_EXTRACT(…) + 0` con un null de JSON falla (`Invalid JSON value for
CAST to DOUBLE`). El servicio ya no manda `tipo_fk_soc: null` (también corrige el camino del
  procedimiento) y el port lee los números del JSON con null seguro (`fk_doc`,
  `fk_centro_costos`, `metodoId`… de las líneas que manda el POS).
- **B49 (corregido):** el recibo de caja no se deduplicaba por `refLocal`: si el POS
  reintentaba, se creaba otro recibo (con su contabilidad, pagos y cupo). Ahora, dentro del
  candado de documentos y con el flag encendido o apagado, si ya hay un recibo validado del mismo
  tercero cuya entrada de caja tiene ese `refLocal` (cada recibo la crea con la descripción
  `Recibo de caja: <ref>`), se devuelve el mismo recibo con la misma fila que la primera vez. Sin
  columna nueva, así que también reconoce los recibos viejos. Índices recomendados en
  `sql/2026-11-30_indices-ref-local-caja.sql`. Límite: si apipos o Dolibarr crean recibos a la
  vez que erp-node (sin el candado), un reintento simultáneo todavía podría duplicar.
- **B48:** el `metodoId` del POS (una cuenta de `llx_bank_account`) se usa también como forma de
  pago: `llx_paiement.fk_paiement` y la búsqueda de `llx_c_paiement.code` para `llx_bank`
  (`fk_type`) usan ese mismo id, que es de otra tabla.
- El recibo de caja se contabiliza en el diario `AC – Diario de compras` (B45) y suma al cupo
  del cliente en anticipos y libres, no solo en abonos.

### Venta POS (`pos/ticket/payment`)

Orquestación ya portada a TypeScript (`VentaPosNativa`), **apagada** hasta encender
`VENTA_POS_NATIVA=true`: pruebas de referencia idénticas al procedimiento en 21 casos y
673 tablas, y 50 ventas simultáneas sin fallas ni reintentos. Ver
`docs/venta-pos-nativa.md` (diferencias a propósito: H1, H7, H8, B32; etapas siguientes).
Mientras siga encendida la ruta del procedimiento, sigue aplicando: bloqueo ordenado de
productos en `sp_pos_crear_ticket_v1` (aplicado en mercaboy) y el índice H2 pendiente.

### Venta POS a crédito sin validar cupo ni facturas vencidas (B44)

`pos/ticket/payment` (procedimiento y venta nativa) **no valida** el cupo de crédito ni las facturas
vencidas del cliente: `sp_pos_validar_cupo_credito` existe pero ninguna parte de la venta la llama
(sí la API propia de Dolibarr, `api_pos.class.php`). Las respuestas `FACTURAS_VENCIDAS` y
`CUPO_EXCEDIDO` que arma `sp_pos_validar_factura_pos` hoy no se alcanzan: una venta a crédito pasa
aunque el cliente esté en mora o sin cupo (comprobado en las pruebas de referencia, fases `cupo` y
`vencidas`). Las consultas de esas respuestas ya están en TypeScript y comparadas con los
procedimientos (`sql/diagnostico/comparar-cartera-venta.mts`).

**Decisión del equipo:** activar la validación en la venta (con `autorizacion` del POS para saltarla,
como ya prevé el contrato) puede hacer fallar ventas a crédito que hoy pasan. ¿Se activa? ¿Para
todos los clientes o con una constante por cliente?

### Asientos de venta: subcuenta y diario (B45)

`sp_pos_generar_asientos_contables` (y su port en TypeScript, idéntico a propósito) registra las
ventas con `subledger_account` = código de **proveedor** del cliente (o `-1` si no tiene) en las
líneas de la plantilla, y todas en el diario **"AC — Diario de compras - compras y devoluciones"**.
Las líneas de pago y cartera sí usan el código de cliente. Parece un error, pero cambiarlo altera
los informes contables y la conciliación durante la operación en paralelo (fase 4). **Decisión del
equipo:** ¿se corrige (código de cliente y diario de ventas) y desde cuándo?

### Nota crédito total repetida (B46)

`sp_pos_nota_credito_crear` (y su port, idéntico a propósito) **no revisa lo ya devuelto cuando la nota
es total** (sin líneas): la misma factura se puede anular dos veces y cada nota devuelve todo el stock y
genera otro reembolso y asientos (comprobado en `comparar-nota-credito.mts`). Con líneas sí valida las
cantidades restantes. **Decisión del equipo:** rechazar la segunda nota total (o la nota total de una
factura ya anulada, `fk_statut = 3`)? Puede hacer fallar un reenvío del POS que hoy "funciona".

### Tablero de inicio: saldos de bancos y cajas (T1)

El widget `box_comptes` de Dolibarr suma `llx_bank` por cuenta, pero **la venta POS no registra sus
pagos en bancos** (`llx_paiement.fk_bank = 0`; en mercaboy hay 57 pagos y 6 movimientos bancarios), así
que el saldo saldría incompleto. Además el POS guarda en `llx_paiement.fk_paiement` el id de la cuenta
(`llx_bank_account`: "Efectivo", "CREDIBANCO"…) y no el de `llx_c_paiement` (el 3 aparece como "Direct
Debit"). El tablero nuevo no migra ese widget: lo reemplaza el recaudo por medio de pago (widget
"Movimiento de hoy"), que interpreta `fk_paiement` como cuenta en las facturas del POS.
**Decisión del equipo:** ¿la venta POS debe generar el movimiento en `llx_bank` (como Dolibarr) para
tener saldos y conciliación, o los saldos se calculan desde los pagos y los cierres de caja?

### Tablero de inicio: cajas sin cerrar

El widget "Cajas del POS" marca las cajas abiertas desde un día anterior. En mercaboy hay 3 abiertas
desde el 28-nov (usuarios 1, 3 y 5) con ventas: ¿se cierran a mano o el POS debe exigir el cierre?

### Deuda técnica: dependencias entre dominios

**Hecho (2026-11-30): `auth` ya no depende de ningún dominio de negocio** (solo `configuracion`).
Lo que el login y los guards necesitan de `pos` (terminal y estado de caja) y de `terceros`
(proveedores asignados, clave del portal de proveedores) son contratos propios de auth
(`fuentes-auth.ts`: `CajaParaAuth`, `ProveedoresParaAuth`) que implementa la aplicación
(`apps/api/src/auth/fuentes-auth.module.ts`, módulo global). En vez de mover el login a `pos` (la
propuesta anterior), que habría hecho depender a `pos` de las tablas internas de auth. Con eso
`pos` importa `auth` y `productos` directamente y desaparecen dos rodeos que llegaban como
funciones desde el controlador (`NombreDeUsuario`, `EtiquetasDeProductos`); `DispositivosDeUsuario`
ya no existía. Sin cambio de comportamiento: 911 tests unitarios y 249 e2e.

Queda: `terceros` importa `facturacion` (cartera, mensaje de pedido), así que facturación no
puede importar terceros y recibe esos datos como funciones (`FuentesCotizacion`,
`FuentesFacturacion`). Propuesta: pasar la cartera de clientes de `terceros` a `facturacion`.

Facturación también recibe así los datos de terceros, productos, configuración y
pos (`FuentesFacturacion`). La búsqueda de productos del POS (`searchProducto`,
`getProductosByPromo`) es una excepción consciente: replica en una sola consulta
de lectura el SQL de apipos, que junta producto, stock y bodegas, precios,
proveedor (tercero), categorías de clientes y cuentas contables de retención
(`CatalogoPosRepositorio`). Partirla por dominio cambiaría el orden y el costo de
la consulta; queda como deuda hasta tener un modelo de lectura del catálogo.

La revisión del cierre de periodos (`RevisionCierreRepositorio`, dominio `contabilidad`) también
lee en consultas propias facturas de venta y compra, terceros, usuarios, existencias e inventario,
productos, bodegas, notas contables y el listado de la DIAN: replica las consultas de integros
(conteo y primeras 200 filas por hallazgo). Queda como deuda hasta tener esas lecturas en sus
dominios.

### Lecturas de la app de pedidos (modelo de lectura)

`clientesCompletos` (terceros) y el setup/métodos de pago/almacenes de
`configuracionUsuario` (configuración) leen en consultas propias tablas de otros
dominios (facturas, órdenes, propuestas, bancos, categorías, almacenes, usuarios),
como `CatalogoPosRepositorio`: son la foto que sincroniza la APK. Queda como deuda
hasta tener modelos de lectura por dominio.

Observación (igual que apipos): en `configuracionUsuario`, los permisos iapk se
devuelven por `perms`; si el módulo tiene dos permisos con el mismo `perms` y
distinto `subperms`, el último del catálogo pisa al primero.

### Productos del POS: configuración (B24)

`postCreateProduct` con stock contabiliza el movimiento llamando por HTTP a la API
del ERP (`DOLIBARR_URL`, o el mismo host de la petición) con la DOLAPIKEY del
usuario: configurar `DOLIBARR_URL` por cliente si el POS llega a erp-node por otro host.

### Antes de encender la cola DIAN (`DIAN_ENVIO_COLA`)

Aplicar `sql/2026-11-30_envio-dian.sql` y `sql/2026-11-30_cola-dian.sql` y **apagar la tarea
programada de Dolibarr** (`enviarFacturasDian.php`) del mismo cliente: la cola no se coordina con
ella. Pasos en `docs/envio-dian.md` ("Encender la cola en un cliente"). Las facturas con variables
de sustitución en la nota pública o en el texto libre todavía hay que enviarlas desde Dolibarr.

### Antes de enrutar a erp-node

El enrutamiento ya está preparado y apagado: ver `docs/enrutamiento-pos.md`.

- **Regla de "datos de otro usuario" (S2, S3, S7):** los logs de acceso de apipos
  no permiten verificarlo (los ids van en el cuerpo de los POST). erp-node registra
  cada negación (`Acceso a datos de otro usuario denegado`, con usuario y ruta):
  después de activar, revisar `sudo pm2 logs erp-node-mercaboy | grep "otro usuario"`;
  si aparece un POS legítimo, desactivar el enrutamiento y decidir.
- **Tráfico real de apipos (logs al 2026-11-30):** el POS usa sobre todo
  `pos/auditoria`, `pos/ping`, `detalleFactura`, `searchProducto`, `getUsersPos`,
  `pos/configuracion` y `ticket/payment`. El 28-nov apipos respondió 500 a las 74.690
  llamadas de `pos/auditoria` (no existía la tabla) y a casi todas las de
  `searchProducto`: el POS reintenta sin pausa (~10.000 por hora), así que un error
  persistente en erp-node se notará igual de rápido en los logs.
- **Permisos de toma física (S11):** en cada cliente, los usuarios no
  administradores que usen la app de toma física deben tener los permisos de
  Dolibarr `integros → tomafisica` (generar, inicializar, cerrar, pdf_export,
  ver_otra). En mercaboy todos los que la usan son administradores.
- **Permiso para enviar facturas (S13):** asignar en cada cliente el permiso
  "Enviar facturas al cliente" (módulo Integrospos, id 4000106) a los usuarios o
  grupos que envían facturas por correo/WhatsApp. Requiere el descriptor
  actualizado del módulo (`modIntegrospos.class.php`) y
  `sql/2026-11-29_permiso-enviar-factura.sql`. En mercaboy ya está creado; falta asignarlo.
- **Apertura sin conexión (B9):** si un POS abre caja sin conexión antes de que
  llegue el cierre de la anterior, la apertura se rechaza (403) hasta cerrar la
  caja pendiente.
- **Portal de proveedores:** `llx_integros_usuario_proveedor` y
  `llx_integros_precio_evento_proveedor` no existen en mercaboy (las crea un
  módulo que no está instalado aquí; en apipos esas rutas responden 500). Se
  probaron en una copia con tablas de prueba. Antes de enrutarlas en un cliente
  que las use, comparar con `sql/diagnostico/comparar-http-*`.
- **Hora local (B2, B5, B7):** mientras apipos y erp-node escriban en las mismas
  tablas, `llx_pos_logs_errores.created_at` tendrá filas en UTC (apipos) y en
  hora local (erp-node).

## Corregido en erp-node (difiere de apipos a propósito)

| #   | Endpoint                                                             | En apipos                                                                                                                | En erp-node                                                                                                                                         |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| S2  | `POST /api.php/integrosone/mensajes`                                 | Cualquier usuario autenticado leía el chat de otro.                                                                      | `user` debe ser el dueño de la DOLAPIKEY o un administrador; si no, 403.                                                                            |
| S3  | `GET /api.php/informes/dashboarddinamico/dashboards` y `/{id}`       | Cualquiera listaba los dashboards privados de otro (`user_id` del query) y veía el detalle de cualquiera por id.         | `user_id` (si no es 0) debe ser el propio o el usuario debe ser administrador (403). Un dashboard privado ajeno responde 404, como si no existiera. |
| S7  | `POST cashcontrol/cajasHoy`, `cashcontrol/movimientos`               | `fk_user`/`byUser` del cuerpo sin verificar.                                                                             | Deben ser el usuario de la DOLAPIKEY (o un administrador); en `movimientos`, también el dueño de la caja de `fk_caja_local`. Si no, 403.            |
| B1  | Permisos (`productos/categorias`)                                    | `subperms = NULL` (como lo guarda Dolibarr) no equivalía a `''`: "Sin permisos" para todos.                              | NULL equivale a `''`.                                                                                                                               |
| B2  | `GET carrusel/activas`                                               | "Hoy" en UTC: desde las 7 p. m. mostraba las imágenes de mañana.                                                         | Hora local.                                                                                                                                         |
| B4  | `carrusel/activas`, `mensajes` (con `fecha`), `cashcontrol/cajasHoy` | `DATE(columna) = ?`: no usa índices.                                                                                     | Rangos del día; mismo resultado. En `mensajes`, una fecha que no es un día válido responde `[]` sin consultar.                                      |
| B5  | `POST logs/registrarErrorEndpoint`                                   | `created_at`/`updated_at` en UTC.                                                                                        | Hora local, como el resto de Dolibarr.                                                                                                              |
| B7  | `POST cashcontrol/cajasHoy`                                          | "Hoy" en UTC; cada apertura repetida por cada equipo en el que el usuario inició sesión, con el `deviceid` de ese token. | Hora local; una fila por apertura con `deviceid` = `device_ape` (el equipo que la abrió).                                                           |
| R4  | `POST cashcontrol/getCierreCaja`                                     | Sumas de `total_ttc` y pagos en `float`; "hoy" en UTC; un pago que no era objeto daba 500.                               | Decimal exacto; hora local; los pagos inválidos se ignoran.                                                                                         |
| R3  | `POST pos/auditoria` (`total`, `subtotal`, `iva`)                    | PDO guardaba el número con 14 dígitos (`1234567.891234567` → `1234567.8912346`).                                         | Se guarda con todos los dígitos recibidos; MySQL redondea a la escala de la columna.                                                                |

### Aplicación web: listado de terceros (reemplaza `list_societeAG.php` / `getListTercerosSF`)

`POST /api/web/terceros/consulta` (`listado-terceros.repositorio.ts`). En el original (integros):

- **Inyección SQL:** las fechas, la columna de orden y el campo de los filtros iban pegados al SQL.
  Ahora las columnas salen de una lista fija y los valores van como parámetros.
- Los filtros con varios valores ("Bogotá o Cali", filtro tipo Excel) se unían con AND y no
  devolvían nada. Ahora: valores de un filtro con OR, filtros entre sí con AND.
- `%` y `_` en el texto buscado eran comodines; ahora son literales.
- Naturaleza: un tercero cliente y prospecto (`client = 3`) salía como "N/A".
- Ciudad: en Colombia `s.town` guarda el `rowid` de `llx_c_ciudades_fe` y la grilla mostraba el
  número ("169"). Ahora muestra y filtra por el nombre ("Bogotá, D.C."); en otros países, el texto.
- N+1: cargaba el tercero completo por cada fila. Ahora son dos consultas por página (conteo y datos).

### Aplicación web: tablero de inicio (reemplaza los widgets de `index.php`, `core/boxes/box_*.php`)

`GET /api/web/tablero` y `GET /api/web/tablero/:clave` (`informes/tablero/`). 13 widgets reemplazan 29
de los 33 activos en mercaboy (lista en `WIDGETS[*].reemplaza`; los otros 4, con el motivo, en
`NO_MIGRADOS`). Diferencias con Dolibarr:

- **Ventas:** un solo criterio en todos los widgets (validadas o pagadas, estándar, reemplazo y nota
  crédito; la nota crédito resta). En Dolibarr cada gráfica contaba distinto.
- **Comparaciones justas:** hoy contra el mismo día de la semana pasada _hasta la misma hora_; el mes
  contra el mes anterior hasta el mismo día; 12 meses contra los 12 anteriores.
- **Saldo pendiente** real (total − pagos − créditos aplicados) y días de mora; Dolibarr listaba
  facturas sin pagar sin ordenar por vencimiento.
- **Mejores clientes** sin el consumidor final (se llevaba el 100 % del ranking); su venta va aparte.
- **Stock:** suma real de `llx_product_stock` (no la caché `llx_product.stock`) y además los productos
  con stock negativo (51 en mercaboy).
- **DIAN** (`box_integros_dian`): mostraba solo los rechazados (`estado = 0`) y no los que nunca se
  enviaron (`-1`, 54 en mercaboy); ahora cuenta aceptados, rechazados y sin enviar, y lista ambos.
- **Permisos:** cada widget exige el permiso de lectura de su módulo, validado en la API; la sección
  de cada tipo de documento de "Presupuestos y pedidos" se oculta sin
  su permiso. Fechas por rango (`col >= ? AND col < ?`), hora local y montos DECIMAL exactos.
- Gráficas de **líneas**: periodo actual contra el mismo periodo anterior (hoy contra el mismo día
  de la semana pasada, 12 meses contra los 12 anteriores), con curva monótona (no inventa picos ni
  baja de cero) y detalle al pasar el mouse o con las flechas del teclado.
- Nuevos: movimiento de hoy por hora y recaudo por medio de pago, cajas del POS abiertas y actividad
  del sistema (quién hizo qué). Diagnóstico: `sql/diagnostico/tablero-erp.mts`.
- **Personalizable por usuario** (como mover y cerrar cajas en Dolibarr): orden, ocultos,
  contraídos, tamaño y color (de una paleta validada en contraste) con
  `PUT`/`DELETE /api/web/tablero/preferencias`, guardados en `llx_user_param` (clave
  `ERP_WEB_TABLERO`, sin cambio de esquema). **Requiere**
  `sql/2026-12-01_preferencias-usuario-permisos.sql` (INSERT/UPDATE/DELETE sobre `llx_user_param`
  para erp_node); sin él el tablero funciona en el orden por defecto y solo falla guardar.

### Aplicación web: usuarios, grupos y permisos (reemplaza user/card.php, perms.php y group/*)

`/api/web/usuarios`, `/api/web/grupos` (auth). Mismas reglas que Dolibarr sin
`MAIN_USE_ADVANCED_PERMS` (ver con user.user.lire, cambiar con user.user.creer, eliminar con
user.user.supprimer) y las mismas dependencias de permisos que `addrights`/`delrights` (conceder
agrega el "leer" del que depende; quitar un "leer" quita lo que depende de él). Diferencias:

- **Escalada de privilegios (corregido):** en Dolibarr, quien tiene "crear usuarios" puede darse a sí
  mismo cualquier permiso o meterse en cualquier grupo. Aquí un usuario que no es administrador no
  cambia sus propios permisos ni sus grupos, ni los permisos o la existencia de un grupo al que
  pertenece. Tampoco edita administradores ni da ese rol, nadie se desactiva o elimina a sí mismo y
  siempre queda un administrador activo.
- **Eliminar usuario** solo si no tiene ningún registro en el ERP (se revisan todas las columnas que
  apuntan a usuarios, `information_schema`); Dolibarr lo borraba aunque tuviera facturas, cajas o
  nómina a su nombre. La alternativa es desactivarlo.
- **Auditoría:** cada cambio (datos, estado, clave, permisos, grupos, notas, tokens) deja su evento
  AC_USER_* / AC_USERGROUP_* con el detalle, como el módulo de auditoría de integros.
- **Documentos:** misma carpeta (`documents/users/<id>`) e índice (`llx_ecm_files`) que Dolibarr y su
  límite `MAIN_UPLOAD_DOC`; se rechazan los tipos ejecutables o que el navegador interpreta (php,
  html, svg, js…), que Dolibarr renombraba a `.noexe`.
- **Notas:** se editan como texto; si tenían formato del editor de Dolibarr se avisa que se pierde.
- **Pestañas pendientes:** Perfil de Nómina y RRHH y Banco (con Nómina) se muestran como "en
  migración". Configuración de interfaz y Sitios de agenda externos solo afectan a Dolibarr y no se
  migran (decisión del equipo, 2026-12-01).
- **Terminal POS** (`/api/web/usuarios/:id/terminal`, dominio pos): igual que
  integrospos/backend/terminal/fiche.php en el modo simple (sin SUCURSALES ni SELECCIONAR_CAJA; con
  ellos se sigue usando Dolibarr): la terminal se crea con el id del usuario y el código siguiente,
  y cada cambio emite `TerminalCambiada` al WSS y la encola si el destinatario no está conectado.
  **Corregido:** integrospos emitía con la api_key de quien editaba y no avisaba si no tenía; aquí se
  usa INTEGROSPOS_WSS_API_KEY. Requiere `sql/2026-12-01_terminal-pos-web.sql`.
- Nombres de permisos y módulos en español: `libs/dolibarr/src/permisos/catalogo-permisos.datos.ts`,
  generado de los idiomas de Dolibarr con `sql/diagnostico/generar-catalogo-permisos.mjs`.
- Requiere `sql/2026-12-01_usuarios-web-permisos.sql` y `sql/2026-12-01_grupos-permisos-web.sql`.

### Aplicación web: ficha de terceros (reemplaza custom/integros/societe/card.php)

`/api/web/terceros/:id` (terceros). En esta instalación la ficha de Dolibarr no se usa: el hook de
integros la cambia por `custom/integros/societe/card.php`, que es la que se migró. Permisos: ver
`societe.lire`, crear/editar/recalcular cupo `societe.creer`, eliminar `societe.supprimer`. Tiene
los mismos efectos que Societe::create/update/delete y sus triggers: evento AC_COMPANY_*, detalle
en `llx_integros_auditoria_cambios` (módulo "terceros"), cola de `llx_integrosecommerce_customer` y
aviso `TerceroCambiado` a los POS (mismo formato de `searchTercero`). **Corregido:**

- **Código cliente/proveedor:** se asigna al guardar, con un candado. Antes se proponía al abrir el
  formulario, y dos usuarios recibían el mismo código. Formato igual al de mod_codeclient_monkey
  (`CUyymm-00001`, consecutivo global).
- **Departamento:** sale de la ciudad. El POS dejaba `fk_departement = 30` ("Mascara", de Argelia)
  porque buscaba el departamento por nombre sin filtrar por país. Al guardar desde la web queda el
  de la ciudad. En Colombia, el código postal es el DANE de la ciudad (lo usa la DIAN).
- **Documento:** se guarda sin puntos ni espacios. El NIT va sin DV (se muestra calculado) y no se
  deja repetir un documento que ya tiene otro tercero (Dolibarr no lo revisaba). Los duplicados
  que ya existen no impiden editar otros datos.
- **Campos adicionales:** guardar la ficha ya no apaga "Sincronizar a e-commerce" (el checkbox
  estaba comentado y lo ponía en 0) ni reescribe los que no se editan aquí (autorización de crédito,
  departamento POS, prospecto rápido).
- **CIIU:** se guardan bien. La ficha de integros guardaba `[0081]` (`GETPOST 'alpha'` le quitaba
  las comillas al JSON); al mostrarlos se limpian. Se validan contra `llx_c_codigos_ciiu`.
- **Correo y web inválidos** no se guardan (Dolibarr avisaba y guardaba igual).
- **Recalcular cupo** deja auditoría (antes era un UPDATE directo). Usa la misma regla de saldo
  que `sp_pos_validar_cupo_credito`, en decimal exacto.
- **Eliminar** solo si no tiene ningún registro (se revisan todas las columnas que apuntan a
  terceros; `llx_pos_cash.fk_soc` es un usuario y no cuenta). Explica por qué no se puede y ofrece
  cerrarlo. Antes fallaba en silencio, o con un error crudo de la base si tenía tickets o
  remisiones.
- **Inyección SQL y permisos:** no se portan `setRetencionIvaTercero` ni `update_extras` (concatenaban
  valores y el segundo no revisaba permisos).
- **Avisos a los POS** con la api_key de INTEGROSPOS_WSS_API_KEY, no con la de quien edita
  (`AvisosPosService`, compartido con la terminal). Con INTEGROSPOS_WSS_EXTERNO no se avisa, igual
  que integrospos; la terminal tampoco lo respetaba antes.

**Pestaña Contactos** (`/api/web/terceros/:id/contactos`; societe/contact.php y
custom/integros/contact/card.php). Permisos societe.contact.lire / creer / supprimer. Roles
("contacto por defecto para", `llx_societe_contacts`) de cotizaciones, pedidos, facturas y
compras. Mismos efectos: AC_CONTACT_*, auditoría (pestaña contactos) y cola de e-commerce
(element 'contact'). **Corregido:**

- **Eliminar** solo si no es contacto de ningún documento (`llx_element_contact`), ni del campo
  "contacto" de facturas, ni de eventos ajenos, ni de un usuario. Dolibarr lo sacaba en silencio de
  los documentos y dejaba referencias huérfanas. Sus propios eventos AC_CONTACT_* se conservan sin
  la referencia. Si se usa, se ofrece desactivarlo.
- El evento de modificación lleva el nombre (en Dolibarr salía "Contacto modificado"), y
  actualizar se procesaba dos veces (`update_extras` duplicado).
- Sin el código muerto de PrestaShop: el alias ya no es obligatorio, no hay avisos falsos de
  sincronización y no se copian dni/address2 (address2 varchar(128) hacía fallar el guardado en
  silencio). "Enviar a la tienda en línea" se puede marcar al crear.
- Límites iguales a los de la base (la ficha dejaba escribir 80 caracteres en columnas de 50/30).
- Un administrador ve los contactos privados de otros (Dolibarr le negaba el acceso).
- Las categorías elegidas al crear se perdían: aquí no se manejan categorías de contactos todavía.

Pendiente de contactos: foto, categorías, crear usuario externo desde el contacto, y sincronizar
los datos del usuario vinculado al editar (ningún contacto de mercaboy tiene usuario).

**Pestaña Cliente** (`/api/web/terceros/:id/cliente`; custom/integros/comm/card.php y
comm/remise.php). Edita condiciones y forma de pago, cuenta bancaria, código contable, límite de
crédito, nivel y estado de prospección (solo clientes potenciales) y el descuento relativo con
motivo e historial (`llx_societe_remise`). Muestra saldo pendiente y vencido, descuentos
disponibles y los últimos 3 documentos (`ResumenClienteService`, facturación). **Corregido:**

- El descuento relativo exigía solo "ver terceros"; ahora societe.creer, de 0 a 100 %.
- Un solo aviso a los POS por cambio (setmode/setbankaccount avisaban dos veces). Cambiar las
  condiciones de pago también deja evento y avisa a la tienda (no disparaba COMPANY_MODIFY).
- Cotizaciones: suma solo las abiertas (Dolibarr sumaba borradores y rechazadas). Los bloques usan
  LIMIT en la base (traían todo y cortaban en PHP).
- Un tercero que no es cliente recibe un mensaje claro (antes, "acceso prohibido").

Pendiente de Cliente: descuentos absolutos (crear, dividir, quitar: `comm/remx.php`), nivel de
precios y almacén (apagados en mercaboy). **Deuda:** el resumen lee `llx_commande` desde
facturación (pedidos importa terceros), como `clientesCompletos`.

**Pestañas Notas, Documentos y Eventos** (`/api/web/terceros/:id/notas|documentos|eventos`;
societe/note.php, document.php y agenda.php). Mismos componentes que la ficha de usuario
(`nucleo/pestanas-ficha.ts`) y el nuevo dominio `documentos` (carpeta documents/<módulo>/<id> e
índice `llx_ecm_files`), que también usa usuarios. Notas y documentos se editan con societe.creer.
Los eventos exigen agenda.myactions.read y, sin agenda.allactions.read, muestran solo los del usuario.
**Corregido:** cambiar las notas deja detalle en la auditoría (pestaña notas). **Deuda:** los
nombres de autores de documentos y eventos se leen de `llx_user` en el repositorio (solo para
mostrarlos), porque `documentos` no puede importar `auth`, que lo usa.

**Pestaña Proveedor** (`/api/web/terceros/:id/proveedor`; fourn/card.php y comm/remise.php
con discount_type=1). Ver exige fournisseur.lire y societe.lire; cambiar, societe.creer. Edita
condiciones y forma de pago de compras, cuenta bancaria (la misma columna `fk_account` que la
pestaña Cliente), código contable proveedor, ID tributario extranjero (`tva_intra`) y el descuento
de proveedor con motivo e historial (`llx_societe_remise_supplier`). Muestra lo que se le debe
(vencido o no), descuentos disponibles y los últimos pedidos y facturas (`ResumenProveedorService`).
**Corregido:**

- Cambiar condiciones o forma de pago deja evento y auditoría y avisa a la tienda y al POS. En
  Dolibarr no disparaba nada o disparaba BILL_SUPPLIER_MODIFY con el tercero, y la auditoría de
  la pestaña nunca se registraba (el objeto aún no estaba cargado en el hook).
- No sobrescribe el anticipo (`deposit_percent`) del cliente.
- El descuento es de proveedor; el enlace de Dolibarr abría el de cliente.

Pendiente: productos del proveedor y crear pedidos o facturas desde la pestaña (con Compras).

**Pestaña Métodos de pago** (`/api/web/terceros/:id/cuentas`; societe/paymentmodes.php y la
grilla de integros `api_pagosBancarios`). Cuentas bancarias con banco ACH (`fk_banco_pago`) y tipo
(`tipo_cuenta`), que usan los lotes de pago a proveedores (toman la cuenta con `default_rib = 1`).
Ver con societe.lire; cambiar con societe.thirdparty_paymentinformation.write. **Corregido:**

- **Los lotes ACH salían sin cuenta:** la grilla de integros nunca marcaba una cuenta como
  principal. Ahora la primera queda principal, se puede elegir otra, y al eliminar la principal
  pasa a la más antigua.
- **Permisos:** la API de integros solo pedía DOLAPIKEY y borraba cualquier cuenta de cualquier
  tercero (y mostraba la api_key en el HTML). Ahora exige el permiso y que la cuenta sea del tercero.
- Etiqueta y número se validan en el servidor; el número se guarda sin espacios ni guiones; todo
  en una transacción; la auditoría guarda el número enmascarado (****1234).
- No elimina una cuenta usada en facturas recurrentes u órdenes de débito.

**Requiere** `sql/2026-12-01_terceros-proveedor-cuentas.sql`.

Pendiente (sigue en Dolibarr):
casa matriz, logo, forma jurídica (sin valores para Colombia) y fusionar terceros.
**Requiere** `sql/2026-12-01_ficha-terceros-web.sql`. Prueba sobre una copia, con solo esos
permisos: `sql/diagnostico/probar-ficha-terceros.mts` (41 comprobaciones).

**Ojo:** en mercaboy tampoco se ha aplicado `sql/2026-12-01_terminal-pos-web.sql`: la pestaña
Terminal POS de la ficha de usuario falla al guardar hasta que se aplique.

**Categorías (2026-12-04):** la ficha permite asignar categorías de cliente (`llx_categorie_societe`)
y de proveedor (`llx_categorie_fournisseur`), con selección múltiple que muestra la ruta y el código
rápido. Misma regla de Dolibarr (`Societe::setCategories`): las de cliente solo se cambian si el
tercero es cliente o cliente potencial, y las de proveedor solo si es proveedor. Si el tercero deja de
serlo, sus categorías se conservan. Una lista que no se envía (`null`) deja las categorías como
están, y quien no tiene `categorie.lire` no las ve ni las cambia. Los ids se validan contra el tipo
correcto (400 "Una categoría de cliente/proveedor no existe."). Los cambios quedan en la auditoría
con los nombres. No requiere script SQL. Probado en una copia con
`sql/diagnostico/probar-ficha-terceros.mts`. Deuda: el dominio terceros escribe las tablas de enlace
de categorías, igual que productos lo hace con las suyas.

### Aplicación web: atajos de teclado (2026-12-04)

Para manejar la aplicación con el teclado, al estilo de las KeyTips de Office. Un toque de **Shift**
solo (bajar y soltar, sin otra tecla) muestra una letra sobre cada acción visible y, abajo a la
derecha, la lista de acciones. Esa letra ejecuta la acción. Esc u otro toque de Shift cierran la
lista. Escribir mayúsculas o hacer Shift+clic no la abre. Código: `nucleo/atajos/`, con
`AtajosService`, la directiva `erpAtajo="N"` para cualquier botón o campo y `CapaAtajos` en la raíz.

- **Todas las grillas** (`VistaGrilla`, `BarraGrilla`): E Excel, V CSV, R recargar, L quitar
  filtros, C columnas, T vista, F ir al primer filtro y G ir a las filas. Después de G, ↑ ↓ mueven la
  selección, Enter abre la fila en el panel y Ctrl+Enter la abre en una pestaña nueva (`ClicFila`).
  AvPág/RePág cambian de página aunque el foco no esté en la grilla. Esc cierra el panel.
- **Páginas:** N "Nuevo" en terceros, usuarios, productos, promociones, bancos y órdenes de compra.
  Compras sugeridas tiene además P período, D desde, H hasta, Q quitar el rango, A almacenes,
  K categorías de producto, M categorías de proveedor y S solo pendientes.
- **Fichas y diálogos:** con una ficha abierta en el panel lateral, Shift muestra solo los atajos de
  la ficha, no los del listado de atrás. Igual con un diálogo. Ahí cada botón, pestaña, casilla y
  campo visible recibe una letra automática (la inicial de su nombre si está libre). Si no alcanzan
  las letras y los números, los códigos son de dos letras: la primera filtra y la segunda ejecuta.
  También en las pantallas sin grilla, como una ficha abierta en su propia ventana.
- **Selección con teclado:** al cargar, la grilla deja seleccionada la primera fila y, en la primera
  carga, le da el foco (salvo que el usuario ya esté escribiendo en un campo). ↑ ↓ cambian la fila
  seleccionada y en los bordes pasan de página. Inicio y Fin van a la primera y la última fila.
  Esto lo atiende erp-node antes que Syncfusion, que movía el foco sin seleccionar. Al cerrar la
  ficha, el foco vuelve a la fila desde la que se abrió.
- Los botones deshabilitados no aparecen.

### Aplicación web: grillas configurables y filtros por columna

Todas las grillas de Syncfusion usan `nucleo/grilla/` (hoy: terceros, usuarios y productos):

- **Vista por usuario** (`erpVistaGrilla="<clave>"`): orden, ancho, columnas visibles, columnas
  fijas a la izquierda o la derecha y tamaño de página. Se guarda sola en `llx_user_param`
  (`ERP_WEB_GRILLA_<CLAVE>`); "Restablecer mi vista" la borra.
- **Vista predeterminada** (solo administradores, botón de columnas → "Usar esta vista para
  todos"): `llx_user_param` con `fk_user = 0` (`ERP_WEB_GRILLA_DEF_<CLAVE>`), registro global de
  la aplicación web (no hay clave foránea a llx_user y Dolibarr no lee claves ERP_WEB_). Quien no
  tiene vista propia ve la predeterminada; si no hay, la del código. API `/api/web/grillas/:clave`.
- **Clic derecho en un encabezado:** fijar a la izquierda o la derecha, quitar fijación, ajustar
  ancho y ocultar.
- **Barra dentro de la grilla** (`nucleo/grilla/barra-grilla.ts`): exportar a Excel y CSV (todas
  las filas filtradas, con el permiso de exportar del módulo), recargar conservando filtros, quitar
  filtros, Columnas y **Vista**: ventana con cada columna (visible, fijar a la izquierda/derecha,
  orden arrastrando); "Aplicar para mí" y, para administradores, "Predeterminada para todos".
- Estilo común: bordes verticales, encabezado y pie con fondo, filas alternas
  (`apps/web/src/syncfusion.scss`); números con formato de Colombia (1.234,56) y calendario en
  español con los datos regionales propios (`nucleo/syncfusion-cldr-es.ts`).
- **Filtro por columna** según el tipo: texto (contiene, empieza con, termina con, igual,
  distinto), números (igual, distinto, mayor, menor, ≥, ≤, entre), fechas (rango con calendario,
  "Desde" y "Hasta" en dos líneas) y listas (uno o varios). Cada filtro activo tiene su "x" y
  arriba "Quitar filtros (n)". En terceros reemplazan los botones de naturaleza y estado.
- **Corregido:** el superadministrador de Dolibarr (entity 0) recibía "El tercero no existe" en
  todas las fichas: erp-node usaba el 0 como entidad de trabajo; ahora trabaja en la entidad 1,
  como `$conf->entity` (`entidadDeTrabajo`).

### Aplicación web: productos (reemplaza product/list.php, list_productos.php y product/card.php)

`/api/web/productos` (productos). Permisos: ver `produit.lire`, crear/editar y notas/documentos
`produit.creer`, eliminar `produit.supprimer`, pestaña Stock `stock.lire`. Requiere
`sql/2026-12-01_ficha-productos-web.sql` (GRANT de escritura). Tiene los efectos de
Product::create/update/delete y sus triggers: evento AC_PRODUCT_*, auditoría en
`llx_integros_auditoria_cambios` (módulo "productos"), cola de `llx_integrosecommerce_product`
(datos, precio e imagen) y aviso `ProductoCambiado` a los POS. Pestañas: Producto, Stock por
bodega (solo lectura), Notas, Documentos (carpeta `documents/produit/<ref>`, la misma de Dolibarr)
y Eventos. **Corregido:**

- **IVA desde la plantilla contable, en el servidor:** antes lo ponía el navegador según la
  plantilla elegida; ahora el cliente no puede mandar otro IVA.
- **Cambio de plantilla con otro IVA:** se conserva el precio con IVA, se recalcula el precio sin
  IVA (decimal exacto, 8 decimales como Dolibarr) y queda en el historial (`llx_product_price` e
  `llx_integros_productos_precios`). Antes cambiaba `tva_tx` sin tocar los precios ni dejar
  historial, y el precio cobrado cambiaba sin rastro.
- **Códigos de barras validados en el servidor:** formato, máximo 20 y sin repetir con otro
  producto ni con un empaque (`llx_product_packs.ref`). Antes solo lo revisaba el formulario.
- **Campos adicionales:** guardar la ficha solo escribe los que edita; ya no borra los demás
  (unidad de medida y otros que usan el POS y la tienda).
- **Eliminar:** solo si no se usa en documentos, movimientos ni existencias; explica por qué no
  se puede y ofrece dejar de venderlo. El historial de precios, los precios por cliente y los de
  proveedor ya no impiden eliminar: se borran con el producto.
- **Fotos:** subir o borrar una imagen marca la imagen pendiente en la tienda en línea y avisa a
  los POS (antes solo lo hacía el trigger de ecm_files desde Dolibarr).

**Pestaña Precios** (reemplaza `custom/precios/product/price.php`, precio único):
`GET /:id/precios` y `PUT /:id/precio` (`produit.creer`). Mismo redondeo del precio con IVA
(al peso, o dentro de `PRECIOS_REDONDEO_TTC_MARGEN`), mínimo vacío = el precio, historial en
`llx_product_price` y en la lista de precios de integros (precio anterior, margen, `price_level`
0), auditoría con la pantalla de integros, tienda en línea (precio pendiente) y aviso "precio" al
POS con el mismo texto de integrospos. Con multiprecios o precio por almacén la web no cambia el
precio (lo dice y remite a Dolibarr). **Corregido:**

- Un **precio mínimo mayor** que el de venta y un **margen por encima de
  `PRECIOS_MARGEN_MAXIMO`** se rechazan con su motivo. integros los recortaba en silencio y
  guardaba otro valor del que se escribió.
- El nombre del producto en los avisos al POS va escapado (integrospos lo concatenaba en HTML sin
  escapar). Los textos de los avisos de producto e imagen ahora son los de integrospos
  ("Precio actualizado: <b>REF</b> nombre — $10.950").

**Categorías de proveedor (líneas) (2026-12-04):** además de sus categorías de producto, el producto
puede tener categorías de proveedor (tipo 1), para listar y comprar los productos de una línea. Se
guardan en la tabla nueva propia del ERP `llx_erp_categorie_proveedor_producto`. No se usa
`llx_categorie_product` porque el catálogo del POS, la tienda y procesos de Dolibarr e integros la
leen sin mirar el tipo y mostrarían la línea como categoría del producto. Las claves foráneas con
`ON DELETE CASCADE` borran el vínculo cuando se borra el producto o la categoría, aunque lo borre
Dolibarr. **Requiere** `sql/2026-12-04_categorias-proveedor-producto.sql` (aditivo e idempotente)
**antes** de publicar: sin la tabla fallan la ficha y el listado de productos y el filtro de compras
sugeridas por categoría de proveedor.

- Ficha: campo "Categorías de proveedor (líneas)", con selección múltiple, ruta y código rápido.
  Una lista que no se envía (`null`) las conserva. Se valida que sean de tipo proveedor (400) y los
  cambios quedan en la auditoría.
- Listado: columna y filtro "Categorías de proveedor", que muestra y filtra también por el código
  ("LIC · Licores").
- Compras sugeridas: el filtro por categoría de proveedor trae los productos cuyo proveedor está en
  la categoría (como integros) **o** que tienen esa línea. Sin productos marcados da lo mismo que
  integros (caso nuevo en `comparar-compras-sugeridas.mts`).
- Probado en una copia con `sql/diagnostico/probar-ficha-productos.mts`.

Pendiente: en la pantalla de Categorías, una categoría de proveedor muestra como elementos solo sus
proveedores, no los productos de la línea.

### Aplicación web: apariencia (colores de la empresa)

Administración › Apariencia (solo administradores). Toma el logo de Configuración › Empresa de
Dolibarr (`MAIN_INFO_SOCIETE_LOGO`, `documents/mycompany/logos`), saca sus colores dominantes en el
navegador y sugiere la paleta: principal, secundario y terciario (los dos últimos pueden quedar en
automático). Cada color se puede cambiar; la vista previa se ve en vivo en toda la aplicación y
"Guardar para todos" la deja en `llx_user_param` (fk_user 0, `ERP_WEB_APARIENCIA`). El esquema
completo de Material 3 y los colores de las grillas de Syncfusion se calculan del color elegido
(tonos con contraste AA; los tonos claros se suavizan). Los colores y el logo se leen sin sesión
(`GET /api/web/apariencia`, `/logo`) porque la pantalla de ingreso también los usa.

- **Zonas y estados (2026-12-08):** la paleta guarda además, cada uno opcional (null = el de
  fábrica), el fondo del menú lateral, el de la barra superior, el de la fila seleccionada en todas
  las grillas, el de la insignia del rol, el botón principal (`mat-flat-button`) y el color de los
  valores negativos. Del fondo se calcula el texto que se lee sobre él (blanco si el contraste con
  blanco es ≥ 3; si no, un tono oscuro del mismo matiz). Se aplican como variables `--erp-menu-*`,
  `--erp-barra-*`, `--erp-seleccion-*`, `--erp-insignia-*`, `--erp-negativo` y los tokens del botón
  relleno de Material (`nucleo/apariencia/color.ts`, `variablesZonas`).
- **Paletas sugeridas:** "Sugerir paletas" arma, por cada uno de los dos colores más vivos del logo
  (o del principal si no hay logo), cuatro paletas completas: clara, menú oscuro de la marca, menú
  pizarra (#0f172a con insignia índigo #eef2ff) y barra de la marca. Si el logo trae un verde, va al
  botón principal.
- **Insignia del rol:** la barra superior muestra "Administrador" o "SuperAdmin". SuperAdmin es el
  administrador de Dolibarr con `llx_user.entity = 0`; `GET /api/web/sesion` entrega `superadmin`.
- **Negativos en rojo:** `VistaGrilla` marca con `erp-negativo` las celdas de columnas alineadas a la
  derecha cuyo valor es menor que cero (número o decimal en texto). Vale para todas las grillas con
  `erpVistaGrilla`; los totales de las fichas, fuera de las grillas, todavía no.
- **Indicadores y tipos de documento (2026-12-08):** la paleta guarda también los fondos del
  semáforo del costo (subió #fee2e2, bajó #dcfce7, igual #f1f5f9), los colores de la salud del margen
  (alto esmeralda, estándar gris oscuro, bajo ámbar) con sus umbrales (alto > 12 %, bajo < 8 %; entre
  ambos, incluidos, estándar), el azul de los enlaces (#2563eb) y un color por tipo de documento
  (factura de venta, factura de compra, nota crédito, documento soporte, anticipo). Siempre hay
  variables (`variablesIndicadores`): las elegidas o las de fábrica. Clases globales en `styles.scss`:
  `erp-semaforo[data-tendencia]`, `erp-margen[data-salud]`, `erp-enlace` (y los enlaces de las
  grillas) y `erp-tipo-doc[data-doc]`.
  - Cambios de precio: "Compra nueva" con el semáforo, "Venta − compra" con la salud del margen y
    "Origen" como enlace a la factura de proveedor (`/v/facturas-proveedor/<id>`).
  - Listados de facturas de venta y de proveedor: el tipo como etiqueta con su color; las fichas de
    ambas, el recuadro del documento (`erp-resumen-ficha [tipoDocumento]`).
  - Una paleta sugerida desde el logo cambia solo la base y las zonas; los indicadores y documentos
    elegidos se conservan.

### Aplicación web: producto en dos líneas en las grillas (2026-12-08)

- **Celda de producto** (`erp-celda-producto`, `nucleo/celda-producto.ts`): el nombre en la primera
  línea y, en la segunda, la referencia (enlace a la ficha del producto, en pestaña nueva; el clic no
  abre el panel de la fila) y el código de barras. Con varios códigos se ve el primero y "+N"; la lista
  completa queda en el tooltip. Chips y pistas de la línea (Regalo, centro de costos, precomandas,
  "Nuevo para el proveedor") van al final de la segunda línea.
- **Dónde:** líneas de factura de venta, factura de proveedor y orden de compra; existencias,
  movimientos de stock, cambios de precio y compras sugeridas; nueva orden, pedido por línea, nuevo
  traslado y productos de promociones.
- **Servidor:** las consultas de esas grillas devuelven `codigoBarras` (todos los de
  `llx_product_barcode`, separados por ", ", con `sqlCodigosBarras(alias)` de `@erp/database`). En
  existencias, movimientos, cambios de precio y sugeridas la columna Ref queda oculta por defecto (sigue
  en Columnas para filtrar u ordenar) y hay una columna oculta "Código de barras" filtrable. En las
  fichas el filtro de la columna Producto también busca por código de barras.

### Aplicación web: filtros rápidos e indicadores (KPI) de los listados (2026-12-08)

Facturas de proveedor y facturas de venta:

- **Filtros rápidos:** encima de la grilla, Todas, Facturas, Notas crédito, Documentos soporte (o
  Anticipos en venta), Pendientes de pago y Borradores; y segmentos de fecha (Hoy, Esta semana de
  lunes a domingo, Este mes, Mes anterior, Este trimestre, Este año) sobre la columna Fecha. Ponen los
  mismos filtros de las columnas Tipo, Estado y Fecha (se ven en la barra de filtros y se quitan igual);
  un rango puesto a mano en la columna se muestra como "Rango propio". Componente
  `erp-barra-filtros-rapidos` (`nucleo/grilla/filtros-rapidos.ts`), reutilizable en otros listados.
- **Indicadores:** documentos (y borradores), total validado (las notas crédito restan), pendiente
  de pago / por cobrar y cuánto está vencido a hoy (solo facturas; las notas crédito van aparte) y
  notas crédito validadas. Los calcula el servidor con los mismos filtros, el mismo alcance (almacenes,
  comercial) y la misma validación de la consulta: `POST /api/web/compras/facturas/consulta/resumen` y
  `POST /api/web/facturas/consulta/resumen`. "Vencido" se compara con hoy en hora local (`Reloj`). El
  saldo solo se calcula en las validadas sin pagar (CASE), para no recorrer los pagos de todo el
  historial.
- **Administración › Apariencia:** "Indicadores de los listados" enciende o apaga los KPI de cada
  listado para todos (`kpisApagados` en `ERP_WEB_APARIENCIA`; encendidos por defecto).

- **Configuración:** `DOL_DOCUMENTS_ROOT` faltaba en el `.env` de producción. Las pestañas
  Documentos (terceros, usuarios, productos) respondían "No está configurada la carpeta de
  documentos". Quedó en `/var/www/erp-mercaboy/erp/documents` (2026-12-01).

### Aplicación web: categorías (reemplaza categories/index.php, categorie_list.php, card.php, edit.php y viewcat.php)

`/api/web/categorias` (nuevo dominio `categorias`, dueño de `llx_categorie` y sus tablas de
vínculo). Un árbol por tipo, solo los de módulos encendidos: productos, proveedores, clientes,
contactos, cuentas bancarias, usuarios y bodegas. Permisos: ver `categorie.lire`, crear, editar y
mover `categorie.creer`, eliminar `categorie.supprimer`. La pestaña Elementos exige además el
permiso del módulo de los elementos (p. ej. `produit.lire` para ver y `produit.creer` para agregar o
quitar). Mismos datos que Categorie::create/update/delete/add_type/del_type, y auditoría de integros
(módulo "categorias", `elementtype` 'category'; sin evento de agenda, igual que en Dolibarr). Agregar
o quitar productos los marca en la cola de la tienda en línea (como CATEGORY_LINK/UNLINK de
integrosecommerce). **Requiere** `sql/2026-12-01_categorias-web.sql`; prueba sobre una copia con
solo esos permisos: `sql/diagnostico/probar-categorias.mts` (21 comprobaciones; consultas de los 7 tipos).
**Corregido:**

- **Eliminar:** antes quitaba los elementos sin avisar (una categoría de 769 productos los dejaba
  sin categoría) y fallaba con un error crudo de la base si la usaba una promoción
  (`llx_integros_promociones_categories`). Ahora solo se elimina vacía y explica qué la usa. Las
  subcategorías siguen pasando al padre, como en Dolibarr, y la confirmación las nombra.
- **Nombre repetido en el mismo nivel:** se revisa dentro de un candado (antes se revisaba fuera
  de la transacción y dos altas a la vez lo repetían). El padre tiene que ser del mismo tipo; no se
  puede mover una categoría dentro de una de sus subcategorías.
- **Tienda en línea:** renombrar o mover una categoría de productos (o eliminar una con
  subcategorías) reenvía los productos de su subárbol, porque la tienda recibe la categoría y la
  subcategoría con cada producto. Dolibarr no lo hacía (no hay trigger de CATEGORY_MODIFY). Solo se
  marcan los productos que van a la tienda o ya están en ella; integrosecommerce marcaba todos.
- **Reintentos de la tienda:** un cambio nuevo vuelve `attempts` a 0, como
  `integrosecommerce_mark_product`. La ficha de productos de erp-node no lo hacía y un producto que
  había agotado sus intentos no se volvía a enviar.
- **Auditoría de elementos:** un renglón por elemento agregado o quitado, en vez de la foto
  completa de la categoría antes y después (con cientos de elementos eran dos consultas grandes en
  cada cambio).
- **Color:** se valida como hexadecimal (`#rrggbb`) y se guarda sin '#' en minúscula, como el
  selector de Dolibarr.

**Código rápido (2026-12-04):** cada categoría puede tener un código corto opcional, de 1 a 7
letras o números, que se guarda en mayúsculas y no se repite dentro de su tipo. Por ejemplo, una
categoría de productos y una de proveedores pueden tener el mismo código. Es una extensión propia
del ERP en la columna nueva `llx_categorie.codigo`, que Dolibarr no usa. Se edita en la ficha junto a
la etiqueta, se muestra en el árbol y la búsqueda del árbol también encuentra por código. Cambiarlo
queda en la auditoría. La unicidad se revisa dentro del candado de categorías y la base la asegura
con el índice único `uk_categorie_codigo (entity, type, codigo)`. **Requiere**
`sql/2026-12-04_categorias-codigo.sql` (aditivo e idempotente) **antes** de publicar: sin la columna,
las consultas de categorías fallan. Probado en una copia con `sql/diagnostico/probar-categorias.mts`.
Las 122 categorías de mercaboy quedan sin código hasta que alguien se lo ponga.

Pendiente (sigue en Dolibarr): fotos de la categoría, traducciones (`MAIN_MULTILANGS` está apagado
en mercaboy), campos adicionales (no hay ninguno) y los tipos sin uso en mercaboy (miembros,
proyectos, eventos, tickets, documentos). Sin soporte de `CATEGORIE_RECURSIV_ADD` (agregar un
elemento también a las categorías padre; está en 0 en mercaboy) ni de
`CATEGORY_ASSIGNED_TO_A_CUSTOMER`. **Deuda:** para mostrar los elementos, el repositorio lee su
nombre de la tabla de cada módulo (llx_product, llx_societe…); es solo lectura, igual que en
`documentos`.

### Aplicación web: stock y almacenes, consulta (reemplaza product/stock/list.php, movement_list.php y las grillas de almacenes y movimientos de integros)

`/api/web/stock` (inventario). Resumen (bodegas, productos con existencias, existencias negativas y
valor al costo) y tres grillas con filtros por columna, vistas y exportación: **Bodegas** (existencias
y valor de cada una; clic → sus existencias), **Existencias** por producto y bodega (estado frente al
stock de alerta: negativo, bajo el mínimo, normal) y **Movimientos** (tipo, cantidad, causa de
integros, documento de origen, contabilizado y nota contable). Clic en un producto → su ficha en el
panel lateral. Permisos: `stock.lire`; movimientos, `stock.mouvement.lire` (como Dolibarr). Solo
lectura: no requiere script SQL. Prueba contra la base: `sql/diagnostico/probar-consulta-stock.mts`.

- **Valorización:** costo promedio ponderado (`pmp`) o, si el producto no lo tiene (908 en
  mercaboy), su costo de la ficha. Antes esos productos quedaban valorizados en cero.
- **Orden de los movimientos:** por id, del más reciente al más antiguo (llave primaria), no por
  fecha: `llx_stock_mouvement` no tiene índice de fecha y el `FORCE INDEX` de integros apuntaba a un
  índice que no existe en mercaboy. Filtrar por rango de fechas recorre la tabla; con muchos
  movimientos conviene aplicar `custom/integros/sql/indices_movimientos.sql` (propuesta de integros,
  no aplicada).
- **Clave API:** las grillas de integros ponían la api_key del usuario en el HTML; aquí van con la
  sesión.

**Ficha de bodega** (`/api/web/stock/bodegas/:id`; product/stock/card.php y almacen_card.php de
integros): crear y editar con `stock.creer`. Mismos efectos que Entrepot::create/update y el
trigger WAREHOUSE_* de integros: auditoría (módulo almacenes) y, con `MAIN_INFO_COSTCENTER`, el
centro de costos de la bodega (se crea solo si no existe ninguno; si ya hay, se avisa para
vincularlo a mano, igual que integros). **Corregido:**

- **No se eliminan bodegas:** Entrepot::delete borraba sus movimientos y existencias (se perdía el
  historial). Se cierran (estado Cerrado).
- La referencia repetida se rechaza con su motivo dentro de un candado (antes, un error crudo del
  índice), y el padre no puede ser la bodega ni una de sus hijas también al crear.

**Traslados internos** (`/api/web/stock/traslados`; trasladoInterno.php y api_traslados de
integros): encabezado TRAS-0000001 con sus líneas y, por producto, una salida en el origen y una
entrada en el destino al costo promedio, con el traslado como documento (fk_origin /
origintype 'trasladointerno'). Historial y detalle. Permisos `integros.traslados.generar` e
`integros.traslados.historial`. **Requiere** `sql/2026-12-01_stock-bodegas-traslados.sql`; prueba
sobre una copia: `sql/diagnostico/probar-bodegas-traslados.mts` (21 comprobaciones, con traslados
y anulaciones simultáneos). **Corregido:**

- **Existencias revisadas dentro de la transacción:** integros las revisaba antes de empezar; dos
  traslados a la vez dejaban el origen en negativo aunque `STOCK_DISALLOW_NEGATIVE_TRANSFER` (1 en
  mercaboy) lo prohíbe. Ahora se revisan con los productos bloqueados: de dos traslados que juntos
  superan lo que hay pasa uno solo.
- **Sin bloqueos cruzados:** los productos se bloquean ordenados por id (antes en el orden de la
  pantalla: dos traslados con los mismos productos en otro orden podían bloquearse entre sí).
- **Consecutivo:** se toma con el candado de traslados (antes MAX+1 con reintentos al chocar).
- Cantidades en decimal exacto (antes `float`); las bodegas "solo movimientos internos" se pueden
  usar (integros solo aceptaba abiertas, y ese estado existe justo para traslados).

**Anular traslado** (`POST /api/web/stock/traslados/:id/anular`, `integros.traslados.anular`):
devuelve cada producto del destino al origen al mismo costo con que se trasladó y lo marca
anulado; no se anula con correcciones (TRASC-) vigentes. **Corregido:** las existencias del destino
se revisan dentro de la transacción con los productos bloqueados por id (integros las revisaba
antes de empezar); el costo de la devolución es el PMP exacto del detalle.

**Kárdex** (`GET /api/web/stock/kardex`, `stock.mouvement.lire`; la vista por producto de
listMovimientos de integros): entradas, salidas y saldo por promedio ponderado recorriendo toda la
historia del producto, con saldo inicial, totales y saldo final; filtro por bodega y fechas.
**Corregido:** en decimal exacto (integros usaba `float`: 0,1 × 0,3 daba 0,030000000000000002) y
sin dividir por un saldo en cero o negativo. Comparado con la base de mercaboy: en 300 productos al
azar el saldo final es igual al stock del producto.

**Toma física con concepto** (`/api/web/stock/toma`; tomaFisica.php, tomaFisicaHistorial.php y
api_tomafisica de integros): la toma en curso tiene la llave almacén + número (1 o 2) + concepto
por usuario; conteo por producto (Enter pasa al siguiente), totales sobre todos los productos del
filtro (lo no contado cuenta como cero físico), inicializar vacía o en cero por categorías,
resumen y cierre TOMA-0000001 con observación y corrección de stock, historial con detalle, PDF y
anular. Precio según `INTEGROS_TOMAFISICA_PRECIO` (automático, PMP, costo, último o mejor proveedor,
última factura; con impuestos especiales) y `_CON_IVA`. Auditoría igual a integros: el conteo se
agrupa por usuario y almacén cada 15 minutos; la toma cerrada y la anulación, con su resumen.
Permisos `integros.tomafisica.*` (generar, inicializar, cerrar, ver_otra, costo, historial,
anular, pdf_export, excel_export). **Requiere** `sql/2026-12-01_toma-fisica-web.sql`; prueba sobre
una copia: `sql/diagnostico/probar-toma-web.mts` (18 comprobaciones, con cierres y anulaciones
simultáneos).

- **Decisión (2026-12-01): la toma del POS y la web siguen separadas.** El POS (apipos y su
  contrato en erp-node) guarda los conteos sin concepto (`fk_concepto = 0`) y valoriza con
  `precio_compra`; la web exige concepto y valoriza con `precio_valor`. Como el índice único
  incluye el concepto, son dos tomas distintas: un producto contado en el POS no aparece en la web.
- **Contabilización automática:** con `INTEGROS_STOCK_CONTABILIZAR_AUTO` la web no cierra (lo hace
  Dolibarr, que genera el asiento), y una toma ya contabilizada se anula en Dolibarr.

**Corregido:**

- Guardar, inicializar y cerrar van bajo un candado por toma (almacén, número y concepto): dos
  usuarios no cuentan el mismo producto a la vez y un doble clic no cierra dos veces.
- **Causa de los movimientos:** integros buscaba el movimiento recién creado con `MAX(rowid)` del
  producto y, con una venta en paralelo, le ponía la causa "corrección" a un movimiento ajeno.
  Ahora cada corrección marca el suyo.
- El encabezado y la asociación de líneas van en una transacción; cada corrección de stock en la
  suya, corta y con el producto bloqueado, para que una toma de miles de productos no frene las
  ventas.
- **Anular** bloquea la toma y hace todo en una transacción: dos anulaciones a la vez revertían el
  stock dos veces.
- **Toma del POS:** al cerrar, sus movimientos ahora llevan la toma como documento
  (`origintype = 'tomafisica'`), como los de integros; antes quedaban sin documento y el kárdex y
  la grilla de movimientos no mostraban su TOMA.
- Cantidades y valores en decimal exacto.

Pendiente (sigue en Dolibarr): corregir traslados (TRASC-), importar y exportar traslados y tomas
(Excel y PDF), borradores de traslados, códigos no encontrados y lector de códigos de la toma,
configuración del precio y de los conceptos, contabilizar movimientos (nota contable) y corrección
manual de stock. En mercaboy hay una sola bodega: para trasladar hay que crear otra.

### Aplicación web: facturas de venta, consulta (reemplaza compta/facture/list.php y la ficha de integros en lectura)

`/api/web/facturas` (facturación), permiso `facture.lire`. Listado con filtros por columna, vistas y
exportación (`facture.facture_export`): tipo (factura, nota crédito, anticipo…), facturación
(electrónica, POS, cuenta de cobro), fechas, tercero, totales, pagado, pendiente, estado
(borrador, pendiente, pagada parcialmente, pagada, abandonada) y estado DIAN (aceptada, rechazada,
pendiente o no aplica, de la última transacción de `facturacione_config_factura_transaccion_dian` o
la del POS). Ficha: líneas, totales con retenciones e impuestos especiales, pagos y créditos
aplicados, notas crédito y facturas relacionadas, estado DIAN (CUFE, mensaje, enlace de consulta),
PDF (el mismo de la factura del POS y del link público), documentos (solo lectura) y eventos. La
nota privada solo se ve con `facture.creer`, como en Dolibarr. No requiere script SQL. Prueba
contra la base: `sql/diagnostico/probar-facturas-web.mts` (11 comprobaciones).

- **Pendiente de pago:** como Dolibarr, resta los pagos y también las notas crédito y anticipos
  aplicados (`llx_societe_remise_except`); el listado de integros solo restaba los pagos.
- **Deuda:** el repositorio lee el nombre del tercero, el usuario y el modo de pago para mostrarlos,
  como el listado de facturas del POS.

- **Movimientos contables** (`/:id/movimientos-contables`, reemplaza `custom/integros/cuentasContables.php?list=invoice`):
  si la factura tiene asiento en `llx_integros_accounting_bookkeeping` se muestra ese; si no, la
  vista previa del asiento que se generaría, calculada con el mismo motor que contabiliza las ventas
  (`venta-pos-asientos.ts`) dentro de una transacción que siempre se deshace, y el `error_contable`
  del último intento. Diferencias con integros: el orden de las filas es el del asiento (no el
  agrupado por cuenta de integros), no se muestran los avisos de configuración del tercero
  ("no tiene ReteIVA asignada") y, si la configuración no permite generarlo, se muestra el motivo
  en vez de un asiento parcial. Verificado con MBOY100361: los mismos 7 movimientos que integros.
- **Costos y utilidad** (`/:id/costos`, permiso `integros.costosfactura.read`, reemplaza
  `custom/integros/facture/costos.php` en consulta): resumen de utilidad (venta sin IVA, costo de
  productos, costos vinculados, utilidad, margen) con decimal exacto y la lista de costos. El valor
  hora de las horas calculadas se oculta sin `integros.costosfactura.ver_salario`, como integros.
  Con `integros.costosfactura.write` se agregan, editan y eliminan costos (`/:id/costos`), con la
  vista previa de horas (`/:id/costos/calcular-horas`); los tipos de costo (`/costos/tipos`) con
  `tipos_crear`, `tipos_editar`, `tipos_estado` y `tipos_eliminar`. Auditoría como integros:
  `costos_factura` con el evento AC_BILL_MODIFY de la factura y `costos_tipos`. Comparador contra la
  API real: `sql/diagnostico/comparar-costos-factura.mts` (cero diferencias, eventos incluidos).
  Corrige integros: montos y valor hora con decimal exacto (integros usaba float).

### Aplicación web: facturas de venta, todas las columnas y campos extra (como compta/facture/list.php)

El listado ofrece, además de las columnas de siempre, las demás de `$arrayfields` de Dolibarr que
aplican según los módulos activos (proyecto, banco, POS de Dolibarr, multimoneda; notas públicas y
privadas salvo MAIN_LIST_HIDE_*), y los **campos extra de la factura** con la regla de Dolibarr
(`extrafields_list_array_fields.tpl.php`): `list` distinto de 0 y de ±3, `enabled` y `perms` que se
cumplen; `list` negativo = oculta por defecto (se elige en el selector de columnas). Todas filtran y
ordenan en el servidor. Las condiciones (`dol_eval`) se evalúan con un intérprete acotado
(`campos-extra.ts`): números, textos, isModEnabled, getDolGlobalInt/String, $conf->global,
$user->hasRight, comparaciones y && / ||; una condición con algo más no se muestra (no se adivina).

- select / radio: filtro de lista con sus opciones; sellist: se muestra la etiqueta del registro
  (`tabla:etiqueta:clave`, solo identificadores; si no, el valor guardado).
- La nota privada solo con permiso de editar facturas (como en la ficha).
- Pendiente: Dolibarr traduce la condición de pago y el tipo de tercero por su código (p. ej. "Due
  upon receipt" → "A la recepción"); aquí se muestra el texto del diccionario.
- Columnas de margen, retención en garantía, impuestos locales y "disputa" no se incluyen (módulos
  o funciones no usados en las instalaciones actuales).

### Aplicación web: método de pago del listado de facturas, filtros y hora AM/PM

- **Método de pago** (como `listFacturas` de integros): en lugar del JSON de `metodoPago`, cómo empezó
  la venta y una tarjeta con los métodos de la venta, el efectivo recibido y el cambio (campo
  `regreso`), los pagos aplicados y, si una parte fue a CRÉDITO (cuenta con ref CREDITO), lo
  solicitado, pagado y pendiente (ícono de alerta si falta). Un pago sin cuenta bancaria (común en el
  POS) toma el método de la venta si fue uno solo; si no, el tipo de pago traducido. Corrige integros:
  mostraba primero la ref de la cuenta (p. ej. "LIQ") y no su nombre; "CHQ" se traducía "Verificar".
- **Filtros de las grillas**: iconos más pequeños; el rango de fechas muestra "De" (verde) y "A"
  (naranja) para ahorrar espacio.
- **Hora**: todas las fechas con hora se muestran en 12 h con AM / PM, como Dolibarr en es_CO.

### Aplicación web: registrar pago de facturas (reemplaza custom/integros/facture/paiement.php, pago normal)

Botón "Registrar pago" en la ficha de la factura (permiso `facture.paiement`, factura estándar o de
reemplazo pendiente o parcial): facturas pendientes del cliente con el valor de cada una, cuenta
bancaria, modo, fecha, número y nota. `GET /api/web/facturas/pagos/opciones?tercero=` y
`POST /api/web/facturas/pagos`. Deja lo mismo que integros (pago, líneas, banco, factura pagada,
evento, recibo de caja validado con su detalle y método, asiento, auditoría): comparado contra el
PHP real en dos copias con 4 escenarios (total, parcial, resto del parcial, dos facturas), **cero
diferencias** (`sql/diagnostico/comparar-pago-factura.mts`, detalle en `docs/pagos-facturas.md`).
Script de permisos: `sql/2026-12-01_pagos-facturas-web.sql`. Variable nueva:
`INTEGROS_LICENCIA_NIT` (vacía = pagos desactivados, como integros sin licencia).

- **Licencia (igual que integros):** sin `INTEGROS_LICENCIA_NIT` igual al NIT de la empresa
  (`MAIN_INFO_SIREN`) no se registra el pago (409 con el motivo, la pantalla lo muestra). En
  mercaboy hoy no coincide: los pagos web siguen desactivados hasta configurar licencia y contabilidad.
- **Corrige integros: cuenta por cobrar de la plantilla.** La consulta de integros usa un `GROUP BY`
  inválido con `ONLY_FULL_GROUP_BY` y falla con "no tiene cuenta por cobrar configurada"; en
  erp-node es válida y, si la plantilla da más de una cuenta, rechaza en vez de tomar una al azar.
- **Corrige integros: sobrepago y concurrencia.** El valor de cada factura no puede pasar su
  pendiente (integros solo avisa en pantalla); las facturas se bloquean `FOR UPDATE` y la ref del
  pago se toma con candado: dos pagos a la vez de la misma factura → uno pasa, el otro se rechaza
  (integros dejaba los dos).
- **Consecutivo del recibo:** con `INTEGROS_RECIBOCAJA_MASCARA` se numera bajo candado; sin ella
  queda `(PROVn)` como integros y la respuesta trae un aviso (mercaboy no tiene máscara).
- **Igual que integros por ahora (decisión 2026-12-01), revisar con contabilidad:** el asiento queda
  en el diario `AC` "Diario de compras" y con el tercero inconsistente entre líneas (caja con
  `tipo_tercero` 2 y código del cliente, cartera con 1 y `N/A`).
- **No se regenera el PDF de la factura** al pagarla (decisión 2026-12-01; integros lo regeneraba).
- **Corrige integros: descuento al pagar (decisión 2026-12-01).** Integros modifica la factura ya
  aceptada por la DIAN (línea negativa, totales, retenciones) y reversa IVA sin nota crédito, y
  calcula el asiento sobre la primera factura del pago aunque el descuento sea de otra. erp-node no
  toca la factura: descuento financiero con dos líneas libres en el recibo (débito a
  `INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE`, crédito a la cartera amarrado a la factura) y el pago de
  cruce sin banco que integros usa para esas líneas. Comparado contra el PHP: cero diferencias.
  **Revisar con contabilidad** la cuenta a configurar (en mercaboy no hay ninguna: la pantalla no
  ofrece el descuento hasta configurarla).
- Pendiente: reembolso de notas crédito (etapa 4), junto con la creación de notas crédito.

Pendiente (sigue en Dolibarr): crear, editar, validar, reembolso y creación de notas crédito, anular,
enviar a la DIAN o por correo, subir documentos y facturas recurrentes. Es la fase de mayor riesgo
del plan (DIAN y contabilidad): se hará por partes.

### Aplicación web: promociones, consulta (reemplaza custom/integros/src/promociones/list_promociones.php)

`/api/web/promociones` (productos), permiso `integros.promociones.read`. Listado con filtros por
columna y exportación, ficha (parámetros, clientes/proveedores/categorías/almacenes elegidos,
productos de los pasos 4 y 5 con ventas y utilidad en la vigencia, compras, auditoría). No requiere
script SQL. Comparado contra el PHP: cero diferencias (`sql/diagnostico/comparar-promociones-web.mts`,
detalle en `docs/promociones.md`).

- **Corrige integros:** "Expirada" calculada por fecha (nunca se guardaba: las vencidas seguían
  activas); ventas dentro de la vigencia con hora (integros: solo el día); mismas facturas en todas las
  vistas (el listado contaba notas crédito y abandonadas como compradores); clientes que compraron en
  las de tipo 4 (integros daba 0); costo neto del descuento del proveedor en todas las vistas.

Lanzar, suspender y eliminar (etapa 2) y crear y editar los parámetros del paso 1 (etapa 3) ya
están en la web, con la auditoría global por pasos de integros; scripts
`sql/2026-12-02_promociones-estado-web.sql` y `sql/2026-12-02_promociones-parametros-web.sql`.
**Corrige integros (etapa 3):** la descripción con comilla rompía el guardado (inyección SQL); las
validaciones del formulario y las fechas al crear las hace la API; código bajo candado.

Productos de los pasos 4 y 5 (agregar, quitar, cantidades, regalos, descuento propio y productos
con descuento de la tipo 4) también en la web; script `sql/2026-12-02_promociones-productos-web.sql`.
**Corrige integros (productos):** no se cambian los productos de una activa (los POS no se
enteraban); quitar un producto quita sus regalos (quedaban huérfanos); la auditoría de un regalo con
nombre largo ya no se pierde (varchar(60) en modo estricto).

Clientes, proveedores y sus categorías (pasos 2 y 3) también en la web; script
`sql/2026-12-02_promociones-terceros-web.sql`. **Corrige integros (terceros):** quitar un proveedor
borraba **todos los productos de todas las promociones** que tuvieran a ese proveedor elegido (el
DELETE cruzaba por promoción y no por producto; comprobado en una copia: se llevó los de otra
promoción que nadie estaba editando). Aquí solo se retiran de esa promoción los productos que ese
proveedor surte y ningún otro proveedor elegido. Además: ids pegados al SQL (inyección) y sin
revisión de permisos; no se cambia una activa; solo se eligen terceros o categorías si la promoción
aplica a elegidos o a categorías; los clientes que también son potenciales (client = 3) se pueden
elegir; un error respondía como éxito. **Revisar en producción** si algún usuario quitó proveedores
de una promoción: pudo dejar otras promociones sin productos.

Duplicar (copia completa: integros no copiaba almacenes, mínimo y pack del paso 5, tope ni cantidad
de regalos, y truncaba el descuento a entero) y el Excel de una promoción (una pestaña por parte,
con sus ventas) también en la web. La importación de productos desde Excel no se porta (decisión
2026-12-02).

### Aplicación web: bancos y cajas, consulta (reemplaza compta/bank/list.php y custom/integros/bank/card.php en lectura)

`/api/web/bancos` (dominio nuevo `bancos`), permiso `banque.lire`. Listado con saldo, tipo
(ahorros, corriente, caja), uso de integros (ingreso, egreso, ambos), cuenta contable y estado; ficha
con datos de la cuenta, movimientos (los más recientes primero, con el saldo después de cada uno,
filtro de fechas y la descripción de Dolibarr traducida: "(CustomerInvoicePayment)" → "Pago de
cliente") y documentos (documents/bank/<ref>, solo lectura). No requiere script SQL. Comparado con
Dolibarr (`sql/diagnostico/comparar-bancos-web.mts`, copia con movimientos sembrados): el saldo de
las 12 cuentas igual a `Account::solde()` y el saldo acumulado del último movimiento igual al de la
cuenta. Una cuenta sin cuenta contable se avisa en la ficha (no puede recibir pagos con recibo de
caja).

- **Deuda:** el repositorio lee nombres de terceros, usuarios y pagos para mostrarlos.

**Etapa 2 (crear, editar, habilitar / deshabilitar y eliminar), permiso `banque.configurer`:** como
la ficha de integros (`custom/integros/bank/card.php`) con `Account::create / update / delete`: saldo
inicial "(Balance inicial)", campos de integros (uso, medio de pago DIAN, tercero del banco),
etiquetas, la regla de integros del uso (no pasa a ingreso o egreso si ya tiene documentos del otro
tipo), "Deshabilitar" (clos -1) y la auditoría global (módulo "bancos"). Comparado con el PHP real
(`sql/diagnostico/comparar-bancos-edicion.mts`): **cero diferencias** en crear, editar, deshabilitar,
habilitar y la regla del uso (cuenta, campos adicionales, etiquetas, saldo inicial y auditoría).
Script `sql/2026-12-02_bancos-edicion-web.sql`.

- **Corrige integros / Dolibarr:** eliminar revisa todo lo que guarda la cuenta (movimientos,
  facturas, pedidos, recibos, egresos, notas, conciliaciones, salarios, comisiones del POS…); integros
  solo miraba facturas, recibos y egresos, y como `llx_bank` no tiene llave foránea **dejaba
  movimientos huérfanos** (en el banco: una cuenta con un movimiento se eliminó y el movimiento
  quedó sin cuenta). Dolibarr además dejaba huérfano el saldo inicial; aquí se borra. Sitio web solo
  http(s) y validaciones en la API. Cambiar la referencia de una cuenta con documentos se rechaza
  (Dolibarr renombra la carpeta; aquí no se mueven archivos). Se llenan autor y último en modificar
  (Dolibarr no lo hacía).
- **Listado:** el estado distingue "Deshabilitada" (clos -1, el botón de integros) de "Cerrada".

Pendiente (sigue en Dolibarr): movimientos manuales, traslados entre cuentas y conciliación.

### Aplicación web: Configuración del POS (reemplaza custom/integrospos/admin/pos.php y backend/setPosConfig.php)

`/api/web/configuracion-pos` (pos), solo administradores como en integros. Los 52 parámetros de
`$arrayofparameters` en el mismo orden, agrupados en pantalla (venta, facturación, tirilla,
fidelización, pantalla, cierre de caja, numeración, tiempo real), con un solo "Guardar" que envía lo
que cambió. Guarda como `dolibarr_set_const` (cifra la API key), registra la auditoría global
(`config_pos`, página `/custom/integrospos/admin/pos.php`), reasigna la cola del socket si cambia el
usuario receptor y avisa a las cajas (`ConfiguracionPOSCambiada`, `type: update`, con las mismas
claves que `integrospos_build_pos_config_data`). No requiere script SQL. Comparador contra el PHP
real: `sql/diagnostico/comparar-configuracion-pos.mts` (cero diferencias fuera de las esperadas).
Las máscaras de numeración, los modelos de numeración y la acción `set` (constantes POS_* viejas) de
pos.php no tienen pantalla en integros: no se portan.

- **Solo se escribe lo que cambió:** integros reescribía todas las constantes en cada guardado
  (borraba sus notas y volvía a cifrar la API key con otro IV) y la auditoría registraba siempre un
  cambio de la API key que no existía.
- **Huella de la API key en la auditoría:** sobre el valor descifrado (integros la sacaba del texto
  cifrado, que cambia en cada guardado).
- **Todos los sí/no avisan a las cajas:** los interruptores de pos.php fuera de la lista de
  `setPosConfig.php` (CORREGIR_PRECIO_POS, CIERRE_CAJA_ERP, FACTURA_*, APLICAR_RETENCIONES…) se
  guardaban sin avisar.
- **IMPRIMIR_DESCUENTO_SEPARADO y APLICAR_RETENCIONES** se auditan como Sí/No (integros: 0/1).
  Pendiente en integros: sumarlas a `integrosConfigPosTabsSiNo()`.
- **Validación:** un número inválido era vacío y borraba la constante; ahora es error. Una API key
  que no es de un usuario activo se guardaba con una advertencia y las cajas dejaban de recibir
  avisos; ahora se rechaza. El tipo de factura predeterminado debe estar habilitado.
- **Fidelización:** sus parámetros aparecen al encender el interruptor (integros exigía guardar y
  volver a abrir).

### Aplicación web: Imágenes POS y Datáfono (reemplaza integrospos/admin/imagenesPos.php y setupDatafono.php)

Pestañas de Configuración del POS, solo administradores. Comparador contra el PHP real:
`sql/diagnostico/comparar-datafono-imagenes.mts` (cero diferencias fuera de las esperadas).

- **Imágenes** (`/api/web/configuracion-pos/imagenes`): logo, fondo del inicio de sesión y encabezado
  de la tirilla en `documents/integrospos/images` con su prefijo y la constante MAIN_INFO_POS_IMAGE_*.
  Corrige integrospos: aceptaba cualquier archivo (también .php o .html) de cualquier tamaño; ahora
  solo PNG, JPG, GIF o WebP verificados por su contenido, hasta 10 MB, y el nombre se limpia
  (espacios y caracteres especiales a `_`). La auditoría no guarda la miniatura en base64 (integros
  la genera con GD): queda el nombre, el tamaño y la fecha.
- **Datáfono** (`/api/web/configuracion-pos/datafono`): URLs, credenciales, comercio, método de pago y
  tiempo de validación; aviso `ConfiguracionDatafonoCambiada` a las cajas (sin claves). Corrige
  integrospos: no validaba las URL ni el tiempo, mostraba los últimos 6 caracteres del client
  secret, reescribía todo en cada guardado (y la auditoría registraba cambios de huella de la
  contraseña, el secreto y la URL del token, que dolibarr_set_const cifra por terminar en
  _TOKEN) aunque nada cambiara.

### Aplicación web: Comisión por método de pago (reemplaza integrospos/admin/comisionMetodo.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/comisiones-metodo`).
Por cada método de pago con la etiqueta POS: el servicio que se agrega a la venta, porcentaje, monto
fijo, agregar automáticamente y pedir PIN. Auditoría config_pos (pestaña comision_metodo) y aviso
`ConfiguracionPOSCambiada` con `config.comisionesMetodo` (mismo contenido que
integrospos_wss_emit_comision_metodo). Comparador contra el bloque AJAX real:
`sql/diagnostico/comparar-comision-metodo.mts` (cero diferencias fuera de las esperadas).

Corrige integrospos:

- Porcentaje y monto se calculaban en float; ahora decimal exacto. Un texto que no es número valía 0
  (y se rechazaba con "Indique un porcentaje…"); ahora dice que no es un número.
- Editar, cambiar o eliminar una comisión que ya no existe respondía "actualizada" / "eliminada" y
  avisaba a las cajas: ahora 404, sin aviso.
- Los interruptores invertían el valor guardado (`1 - valor`): dos clics a la vez se anulaban. Ahora
  se guarda el valor pedido; si ya estaba así no se escribe ni se avisa.
- La auditoría no incluía "Pedir PIN": cambiarlo no dejaba rastro. erp-node lo agrega al texto
  (`… · pedir PIN: Sí · activa`). **Pendiente en integros**: agregarlo a `integrosConfigPosTabsFoto`.
- El chequeo de método repetido no estaba en una transacción; ahora se bloquea la fila y la clave
  única (entity, fk_account) responde con el mismo mensaje.

### Aplicación web: Cajas del POS (reemplaza integrospos/admin/cajas.php y class/api_cajas.class.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/cajas`): crear,
editar, activar y eliminar cajas con su sucursal y almacenes, datáfono y resoluciones; el código sale
de MASK_CODIGO. Auditoría config_pos (pestaña cajas) y aviso `CajaCambiada` (entidad caja) como los
triggers CAJA_*. Comparador contra CajasApi real: `sql/diagnostico/comparar-cajas.mts` (cero
diferencias fuera de las esperadas).

Corrige integrospos:

- Abrir la pantalla (formCatalogo) creaba "<sucursal> - Almacén Principal" en cada sucursal sin
  almacenes hijos: ahora solo se crea al guardar una caja de esa sucursal.
- No validaba que los almacenes existieran ni que fueran de la sucursal elegida, ni las resoluciones
  (se guardaba cualquier id); sin sucursales aceptaba varios almacenes aunque la caja usa uno.
- Los textos del datáfono no se recortaban y uno largo era un error 500.
- Activar / desactivar invertía el valor (dos clics a la vez se anulaban): ahora se guarda el pedido.
- La caja y sus almacenes se guardaban en transacciones separadas (podía quedar sin almacenes); el
  código se calculaba sin candado. Ahora todo va en una transacción con candado.
- Con la máscara llena (T{00} después de T99) generaba T100, que la búsqueda de la máscara no vuelve
  a ver, y la siguiente caja repetía el código: ahora es un error que pide ampliar los dígitos. Con la
  máscara vacía guardaba el código "ErrorBadMask": ahora usa T{00}.
- Pendiente: máscaras con fechas u otros códigos ({yy}, {mm}…) aún no se manejan en la web (error
  claro; la caja se crea en el ERP actual).

### Aplicación web: Domicilios del POS (reemplaza integrospos/admin/domicilios.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/domicilios`): tipos
de domicilio con descripción y el servicio que cobra el POS. Auditoría config_pos (pestaña domicilios)
y aviso `ConfiguracionPOSCambiada` con `config.domicilios`, armado igual que la configuración inicial
del POS. Comparador contra el bloque AJAX real: `sql/diagnostico/comparar-domicilios.mts` (cero
diferencias fuera de las esperadas).

Corrige integrospos:

- El servicio no se validaba (se guardaba cualquier id, también un producto que no es servicio).
- Editar o eliminar un tipo que no existe respondía "correctamente" y avisaba a las cajas: ahora 404.
- Eliminar un tipo usado en domicilios los dejaba apuntando a nada: ahora se pide desactivarlo (la
  pantalla de integros no tenía activar / desactivar; los inactivos no llegan al POS).
- Un tipo de más de 100 caracteres era un error de base de datos.
- El aviso repetía un tipo si su servicio tenía varias filas de extrafields (LEFT JOIN).

### Aplicación web: Turnos del POS (reemplaza integrospos/admin/turnosPos.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/turnos`): nombre y
horario (puede cruzar la medianoche). Auditoría config_pos (pestaña turnos) y aviso `TurnoCambiado`
(entidad turno) con el mensaje de integros (nombre con `dol_escape_htmltag`, horas en 12 h). El nombre
se limpia como `GETPOST('alphanohtml')`. Comparador contra las funciones y el bloque AJAX reales:
`sql/diagnostico/comparar-turnos.mts` (cero diferencias fuera de las esperadas).

Corrige integrospos:

- Editar, activar o eliminar un turno que no existe respondía "correctamente": ahora 404.
- Eliminar un turno usado en aperturas de caja (`fk_turno`) las dejaba apuntando a nada: ahora se
  pide desactivarlo.
- Activar / desactivar invertía el valor: ahora se guarda el valor pedido.
- Un nombre de más de 60 caracteres era un error de base de datos; el chequeo de horas repetidas
  ahora va en la transacción.

### Aplicación web: Comisiones Wompi / Bold (reemplaza integrospos/admin/comisiones.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/tarifas-pasarelas`):
calculadora de lo que cobra la plataforma y lo que llega al comercio (comisión, IVA de la comisión,
retenciones y 4x1000; también "cuánto cobrar para recibir X"), comparativa de todos los medios,
ejemplos por monto y las tarifas editables en INTEGROSPOS_TARIFAS_PASARELAS (restaurar = borrar la
constante). El JSON se escribe igual que PHP (la barra como `\/`) y la nota de la constante
también. Comparador: `sql/diagnostico/comparar-tarifas-pasarelas.mts` (cero diferencias fuera de las
esperadas). El cálculo es de la pantalla (`calculadora-pasarelas.ts`, con prueba).

Corrige integrospos: un porcentaje o valor que no es número se guardaba como 0; ahora es error.
Guardar sin cambios no reescribe la constante.

### Aplicación web: Wompi / NEQUI (reemplaza integrospos/admin/wompi.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/wompi`): ambiente,
llaves y secretos (cifrados con dolEncrypt; nunca se devuelven; vacío = se conservan), activo, modo del
QR (dinámico o fijo, con imagen o texto del QR estático), tolerancia e impresión de la tirilla, global
o por sucursal (SUCURSALES con stock), con vista previa de la tirilla y la lista de métodos de pago
Wompi registrados. Valida los prefijos de las llaves por ambiente como integros. Auditoría config_pos
(pestaña wompi). Comparador contra el código real: `sql/diagnostico/comparar-wompi.mts` (cero
diferencias; la imagen del QR la cubre la prueba unitaria porque PHP en consola no deja simular una
subida).

Corrige integrospos:

- La imagen del QR fijo se aceptaba por el tipo que declaraba el archivo: ahora se verifica su
  contenido (PNG, JPG, GIF o WebP).
- Un secreto que no se cambia ya no se vuelve a cifrar en cada guardado.

**Pendiente**: "Registrar métodos de pago Wompi" (crea las cuentas bancarias WOMPI_QR, WOMPI_NEQUI y
WOMPI_TARJ y sus categorías con las clases de Dolibarr) sigue en el ERP actual; al activar Wompi sin
ellos, erp-node avisa en lugar de crearlos. En mercaboy ya están registrados.

### Aplicación web: Bold (reemplaza integrospos/admin/bold.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/bold`): llaves del
API Datáfono, del Botón / Link de pagos y del API Pagos en línea (cifradas con dolEncrypt salvo la
identidad del botón, como integros; nunca se devuelven; vacías = se conservan; "quitar" las borra),
ambiente, correo del usuario Bold, modelo y serial del datáfono ("Consultar datáfonos" llama a la API
de Bold con la llave escrita o la guardada, fuera de cualquier transacción), método de pago
predeterminado e impresión de la tirilla del QR con vista previa, global o por sucursal. Mismas
validaciones que integros. Auditoría config_pos (pestaña bold). Comparador contra el código real:
`sql/diagnostico/comparar-bold.mts` (cero diferencias).

Corrige integrospos: una llave cifrada que no se cambia ya no se vuelve a cifrar en cada guardado.

**Pendiente**: "Registrar métodos de pago Bold" (cuentas BOLD_QR y BOLD_TARJETA con sus categorías)
sigue en el ERP actual, como en Wompi; erp-node avisa si faltan. En mercaboy ya están.

### Aplicación web: Actualización del POS (reemplaza integrospos/admin/actualizacionPos.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/actualizacion`):
versión vigente (POS_UPDATE_VERSION, _BUILD, _CHANGELOG, _FORZAR) con su historial
(llx_integrospos_actualizaciones_historial, 10 por página, con lo que cambió frente a la anterior).
Guardar avisa `ActualizacionPosCambiada` (las cajas actualizan su base local); "Notificar" avisa
`ActualizacionPOSDisponible` y marca la última publicación como notificada. Auditoría config_pos
(pestaña actualizacion). Comparador: `sql/diagnostico/comparar-actualizacion-pos.mts` (cero
diferencias).

Corrige integrospos: sin API key en el usuario que guardaba no se avisaba a las cajas; ahora sale con
el receptor configurado, como todos los avisos de erp-node.

**Instaladores (.exe / .deb)**: se suben **por partes** de 8 MB (Apache limita las peticiones a
la API a 20 MB) a `POS_INSTALADORES_DIR`, la carpeta que publica `POS_ACTUALIZACION_URL_BASE` (en
mercaboy, `apipos/public`). El estado de cada subida vive en disco (sobrevive a un reinicio; las
partes se pueden reintentar); al terminar se valida el archivo completo y solo entonces reemplaza al
publicado con un cambio de nombre atómico (temporal `.tmp`, que Apache no sirve), dueño de la carpeta
y permisos 755; queda en el historial y en la auditoría. Prueba de punta a punta en una copia:
`sql/diagnostico/probar-instaladores-pos.mts`.

Corrige integrospos:

- Escribía los instaladores en la raíz de `htdocs`, pero el POS los descarga de
  `POS_ACTUALIZACION_URL_BASE` (`apipos/public`): lo subido no llegaba a las cajas.
- La validación solo miraba las cabeceras: un `.deb` cortado o un `.exe` con secciones incompletas
  pasaba. Ahora cada miembro del `.deb` y cada sección del `.exe` deben caber en el archivo, y la
  subida exige el tamaño exacto declarado (un `.exe` al que le falte solo el contenido anexado al
  final no se puede detectar por su formato: lo cubre esa verificación de tamaño).

### Aplicación web: Carrusel del Price Checker (reemplaza integrospos/admin/carruselPos.php)

Pestaña de Configuración del POS, solo administradores (`/api/web/configuracion-pos/carrusel`): galería
con estado (vigente, próxima, vencida, sin archivo, sin vigencia), subir imágenes con etiqueta y
vigencia, editar vigencia, registrar las que están en el disco sin registro y eliminar. Al subir, cada
imagen se escala a 600×600 sin deformar sobre fondo blanco y se guarda en WebP (como
`carousel_resize_and_save`, con la librería `sharp` en lugar de GD); mínimo 400×400. Se escribe en
`htdocs/custom/integrospos/frontend/img/carrouselPriceChecker` (la carpeta que lee el Price Checker),
con el dueño de la carpeta. La pantalla manda una imagen por petición (Apache: 20 MB). Auditoría
config_pos (pestaña carrusel) y aviso `CarruselCambiado`. Comparador: `sql/diagnostico/comparar-carrusel.mts`
(editar, huérfanas y eliminar; la subida no se compara porque GD y sharp no dan los mismos bytes: la
cubre la prueba unitaria con imágenes reales).

Corrige integrospos:

- Registrar una imagen que está en el disco sin registro nunca funcionó (validaba `!$rowid` antes de
  esa rama y respondía "Datos inválidos").
- Editar o eliminar una imagen que no existe respondía "success" y avisaba a las cajas: ahora 404.
- Sin límite de cantidad ni de tamaño: ahora 20 imágenes de hasta 10 MB.
- Una fecha imposible (2026-02-31) pasaba por strtotime.

### Aplicación web: Resoluciones de facturación (reemplaza custom/integros/admin/setupFacturacion.php y la copia de integrospos)

`/api/web/resoluciones` (facturación), solo administradores. Los 9 tipos de integros agrupados:
facturación electrónica (facturas, notas crédito y débito), documento equivalente POS (y sus notas
crédito), borrador (y sus notas crédito) y documento soporte (y sus notas de ajuste). Crear, editar,
activar, desactivar y eliminar, con la auditoría global de integros (`config_integros`, página
`setupFacturacion.php#N`; la clave técnica nunca se devuelve ni se audita en claro). En los grupos
del POS, el interruptor FACTURA_* y su color (`/api/web/configuracion-pos/facturacion`, auditoría
`config_pos` y aviso a las cajas). Comparador contra el PHP real:
`sql/diagnostico/comparar-resoluciones.mts` (cero diferencias fuera de las esperadas).

- **Validación:** integros guardaba prefijo vacío, rangos invertidos y fechas imposibles, y los
  campos vacíos quedaban con el texto `'null'`. Ahora: prefijo obligatorio (máx. 10), resolución
  solo dígitos, desde ≤ hasta, vigencia obligatoria (opcional en borrador) y desde ≤ hasta.
- **Eliminar una resolución en uso:** integros la borraba aunque tuviera documentos emitidos
  (`llx_facturacione_resolucion_*_dian`) o cajas / terminales asignadas (`integrospos_cajas`,
  `pos_cash`, `pos_cash_sucursal`), que quedaban apuntando a nada. Ahora se rechaza y se sugiere
  desactivarla.
- **Notas de ajuste del documento soporte:** integros no las auditaba; erp-node sí.
- **Aviso a las cajas al cambiar el interruptor o el color** (integrospos): enviaba la configuración
  con claves 0, 1, 2… (`array_keys` de una lista) en vez de los nombres de las constantes.
  Pendiente en integrospos: corregir `array_keys($arrayofparameters)` en setupFacturacion.php.

### Aplicación web: Configuración → General (reemplaza integros/src/configuracion/integros_global_conf.php)

Primera pestaña de la pantalla Configuración (`/api/web/configuracion/general`), solo administradores:
información de la compañía (incluidos CIIU, clasificación tributaria y autorretenciones),
representante legal, contador y revisor fiscal, cada uno con su guardado, como `save-conf-empresa`,
`-representante`, `-contador` y `-revisor` de la API integrosconf. País y departamento se guardan
"id:código:nombre" como getCountry / getState (el país traducido con `dict.lang`, mapa generado en
`@erp/dolibarr`). Auditoría config_integros (`integros_global_conf.php#1..4`) con las etiquetas y
valores legibles de integros. Comparador contra la API real:
`sql/diagnostico/comparar-configuracion-general.mts` (cero diferencias fuera de las esperadas).

Corrige integros:

- La API no exigía ningún permiso: cualquier usuario con API key podía cambiar los datos de la
  empresa. Ahora solo administradores.
- Se guardaba cualquier texto como correo o como tipo de identificación (CC / NIT / CE), y una base
  de autorretención que no es número quedaba en 0.
- Reescribía todas las constantes en cada guardado: ahora solo las que cambian.

**Pendiente**: "Aplica centros de costos" queda de solo lectura en erp-node: al activarlo integros
crea y vincula un centro de costos por almacén (`integrosBackfillCCParaAlmacenes`), que se porta con
el módulo de centros de costos.

### Aplicación web: Configuración → Bloqueos de periodos, etapa 1 (reemplaza integros/src/configuracion/bloqueos_conf.php)

Segunda pestaña de Configuración (`/api/web/contabilidad/bloqueos`, dominio nuevo `contabilidad`).
Ver exige `integros.bloqueoperiodos.leer`; cambiar la configuración, `…bloquear`, como la API
bloqueosconf. La entrada Configuración del menú se muestra a administradores **o** a quien vea los
bloqueos (`admin|integros.bloqueoperiodos.leer`: el menú acepta alternativas con `|`), y cada
pestaña se muestra solo con su permiso. Etapa 1: lista de periodos con resumen e historial (panel
lateral), protección del libro (los tres triggers de `integros_accounting_bookkeeping`), cierre
automático, reglas del cierre y cuentas con saldo contrario permitido. Comparador contra la API real
con bloqueos de ejemplo (mercaboy no tiene ninguno): `sql/diagnostico/comparar-bloqueos-periodos.mts`
(cero diferencias fuera de las esperadas). Permisos de la base: `sql/2026-12-04_bloqueos-periodos-web.sql`.

Corrige integros:

- Los cambios de configuración quedaban en la bitácora del bloqueo que cubriera el día de hoy
  (`integrosPeriodoLog` busca el bloqueo por la fecha): ahora van sin bloqueo asociado.
- Vaciar "cuentas que se revisan por tercero" borraba la constante y volvían los prefijos por
  defecto (13,22,23,2805): no se podía dejar ninguna. Ahora se guarda `-`, que integros lee como
  lista vacía (probado con la API real).
- Los avisos del cierre automático aceptaban cualquier id de usuario: ahora solo usuarios activos.
- Prefijo repetido creado a la vez por dos usuarios: el segundo daba error de base de datos; se
  revisa con la fila bloqueada. Descripción de más de 255 caracteres: se rechaza.
- Editar una excepción que no existe respondía "guardada"; ahora "Esa excepción ya no existe.".
- Historial de un bloqueo inexistente o de otra entidad: 404 en vez de lista vacía.
- Las horas se muestran en hora local (integros mostraba las de la base, en UTC). Se siguen
  guardando con el reloj de la base, como integros y su cron (ver etapa 2).
- Solo se escriben las constantes que cambian.

### Aplicación web: Configuración → Bloqueos de periodos, etapa 2 (operación)

Nuevo bloqueo con su revisión previa (por mes, uno por cada mes; rango; todo hasta una fecha;
periodo 13), programado a una hora, cancelar un programado, reabrir por horas, volver a bloquear,
verificar contra la foto, y en el panel lateral las pestañas Saldos por cuenta y Documentos
(`periodo_bloqueo_gestion.lib.php` y `periodo_bloqueo_revision.lib.php` de integros; rutas
`POST /api/web/contabilidad/bloqueos` (+ `vista-previa`, `:id/reabrir`, `:id/rebloquear`,
`:id/cancelar`, `:id/verificar`) y `GET :id/saldos`, `:id/documentos`). Bloquear, programar,
rebloquear y verificar exigen `integros.bloqueoperiodos.bloquear`; reabrir,
`integros.bloqueoperiodos.reabrir`. La revisión del cierre (`RevisionCierreService`) devuelve lo
mismo que integros (borradores, facturas sin contabilizar, descuadres, saldos contrarios por cuenta
y por tercero, inventario negativo, documentos de la DIAN, y la del periodo 13) y se guarda con el
bloqueo (`revision_json`) para el acta.

Comparador sobre copias de mercaboy con los 8611 asientos reales:
`sql/diagnostico/comparar-bloqueos-operacion.mts` (vista previa de 8 periodos y 20 operaciones;
compara respuestas y tablas: bloqueo, grupos, rangos, fotos con sus huellas, revisión guardada y
bitácora). Cero diferencias fuera de las esperadas. Permisos de la base:
`sql/2026-12-04_bloqueos-periodos-operacion.sql`.

**Trabajos periódicos** (`TrabajosBloqueosService`, `BLOQUEOS_TRABAJOS=true` por defecto): cada 15
minutos ejecuta los programados cuya hora llegó y vuelve a bloquear las reaperturas vencidas; una vez
al día, desde las 2 a. m., verifica los vigentes contra su foto. Reemplaza los cron 5 y 6 de
`llx_cronjob` de integros, que en este servidor **nunca corrieron** (`datelastrun` vacío): hasta ahora
un programado no se ejecutaba y una reapertura no se volvía a bloquear sola. Si alguna vez se
encienden esos cron de Dolibarr, apagar `BLOQUEOS_TRABAJOS` (los dos a la vez no rompen nada: toda
escritura revisa el estado con la fila bloqueada, pero duplicarían la verificación). Con varias
instancias de erp-node una sola hace la vuelta (candado `bloqueos-periodos-trabajos`).

**Hora**: este servidor, su MySQL y PHP están en UTC; integros guarda las horas de los bloqueos con
ese reloj y su cron las compara con él. erp-node escribe esas columnas con `NOW()` (reloj de la base)
y las muestra en hora local. Es una excepción consciente a "hora local siempre" (ADR 0008): mezclar
relojes en las mismas columnas rompería las comparaciones de integros mientras su pantalla siga
existiendo.

Corrige integros:

- **MySQL 9 ya no trae `MD5()`** (ni `SHA1()`): la huella de cada documento de la foto fallaba y en
  este servidor **ningún bloqueo se podía crear** ("No se pudo tomar la foto del periodo"). erp-node
  usa los primeros 32 caracteres de `SHA2(…, 256)` (la columna `hash` es de 32). La pantalla de
  integros sigue sin poder bloquear ni verificar; para que funcione habría que definir en la base
  una función `MD5` equivalente (el comparador lo hace en su copia), o dejar de usar esa pantalla.
- La hora programada se guardaba tal cual la escribía el usuario (hora local) en una columna que se
  compara con el reloj de la base (UTC): el bloqueo se ejecutaba 5 horas antes. Ahora se convierte.
- El cruce con otro bloqueo se revisaba fuera de la transacción: dos cierres simultáneos del mismo
  periodo podían quedar los dos. Ahora toda escritura va con un candado (`bloqueos-periodos`) y el
  cruce se vuelve a revisar adentro, con la fila del bloqueo bloqueada.
- Un programado que choca con otro bloqueo anotaba "no ejecutado" en la bitácora en cada vuelta del
  cron; ahora solo cuando cambia el motivo (como ya hacía con la revisión).
- La vista previa aceptaba grupos que no existen y revisaba un alcance vacío; ahora pide elegir uno.
- `group_concat_max_len` se fijaba con `SET SESSION` (en erp-node la siguiente consulta puede ir por
  otra conexión del pool): ahora va en la misma sentencia (`/*+ SET_VAR(…) */`).
- Los totales de la foto pasaban por `float` de PHP (14 cifras); ahora se copian en SQL.
- Descuadres e inventario negativo con el mismo valor salían en orden indefinido; ahora desempatan
  por tipo y número, o por producto y bodega.
- CUFE del listado de la DIAN comparado sin pasarlo a minúscula (el de la compra sí).
- Las acciones automáticas (programado ejecutado, rebloqueo al vencer, verificación) quedan en la
  bitácora sin usuario; integros les ponía el usuario del cron.

### Aplicación web: Configuración → Bloqueos de periodos, etapa 3 (informes y avisos)

Acta del cierre en PDF y su anexo en Excel (botones del panel lateral), simulación del cierre de un
mes, documentos tardíos (historial, umbral y responsables por área, detalle) y el listado de
documentos recibidos de la DIAN (cargar el .zip o .xlsx del portal, resumen del mes, marcar como
revisado). `periodo_bloqueo_acta.lib.php`, `_acta_anexo`, `_simulacion`, `_tardios`, `_radian` y
`PeriodoBloqueoCron::cierreAutomatico` de integros; rutas `GET /api/web/contabilidad/bloqueos/:id/acta`,
`:id/anexo`, `simulacion`, `tardios`, `tardios/detalle`, `radian` (permiso `leer`) y `PUT tardios`,
`POST radian`, `POST radian/:id/revisado` (permiso `bloquear`). El .xlsx y el .zip se leen y
escriben con `libs/shared/src/archivos` (node:zlib, sin dependencias nuevas), probado contra
archivos de PhpSpreadsheet.

**Cierre automático** (`CierreAutomaticoService`, dentro de `TrabajosBloqueosService`, una vez al
día desde las 6 a. m.): el día 1 avisa los pendientes del mes anterior; el día de cierre avisa a
los responsables de las áreas con documentos tardíos sobre el umbral y cierra el mes anterior, o
avisa qué falta y lo intenta al día siguiente; N días antes avisa que se acerca. Los avisos van a la
campana (`llx_informes_notificacion`, con la misma huella md5 que integros para no repetirlos) y
por el socket a quien esté conectado. El enlace del aviso apunta todavía a la pantalla de integros.
Reemplaza el cron 7 de integros, que **nunca corrió** en este servidor: hasta ahora no había
cierre automático ni avisos aunque la pantalla dijera que sí.

Comparador contra el PHP real sobre copias de mercaboy: `sql/diagnostico/comparar-bloqueos-informes.mts`
(tardíos, simulación de 3 meses y del mes 13, carga y marcas de RADIAN, acta, anexo hoja por hoja y 5 escenarios
del cierre automático con sus avisos). Cero diferencias fuera de las esperadas. Permisos:
`sql/2026-12-04_bloqueos-periodos-informes.sql`.

Corrige integros:

- **"Hoy" en UTC**: el PHP de este servidor no tiene `date.timezone`; la simulación, los tardíos y
  el cierre automático tomaban la fecha en UTC (de 7 p. m. a medianoche, ya era "mañana"). Ahora es
  la hora local.
- Horas del acta (bloqueo, reapertura, historial) mostradas en UTC; ahora en hora local.
- El nombre de cuenta del acta se buscaba en el plan de cuentas sin filtrar la entidad.
- RADIAN: la fecha de recepción en texto se leía con `strtotime`, que toma 05/01/2026 como 1 de
  mayo y descarta los días mayores a 12; y la fecha serial de Excel se perdía. Los omitidos de otra
  empresa se contaban por NIT distinto, no por fila.
- Un umbral de tardíos que no es número se guardaba como 0 (avisar siempre); ahora se rechaza.
- La simulación aceptaba el mes 13 (que `mktime` corría a enero del año siguiente); ahora lo
  rechaza.

Diferencia: el bloqueo que hace el cierre automático queda con usuario 0 (integros le ponía el
usuario con que corre el cron, como si esa persona hubiera cerrado); la pantalla y el acta muestran
"Cierre automático".

**Guardia en las escrituras contables de erp-node** (`PeriodosCerradosService`, porta
`libsIntegros/php/periodo_bloqueo.lib.php`: rango que cubre una fecha, primer día abierto, mensaje,
lectura del rechazo de los triggers y la bitácora `intento_rechazado`; probado con vectores del PHP
real):

- Pago de facturas (web): la fecha del recibo de caja se valida antes de escribir nada, con el
  mensaje de integros ("No se puede crear un documento con esa fecha: noviembre de 2026 está cerrado
  por contabilidad…") y el intento queda en la bitácora del bloqueo. Antes solo se atrapaba el
  rechazo de la base con un texto propio y sin bitácora.
- Vista previa del asiento de una factura sin contabilizar: con la fecha en un mes cerrado mostraba
  el error de la base ("Error SQL: INTEGROS_PERIODO_CERRADO|…"); ahora dice que se rechazará o, con
  la regla "mover", en qué día se registrará.
- Venta POS, nota crédito, recibo de caja y entradas/salidas del POS siguen igual que los
  procedimientos que reemplazan: si la fecha cae en un periodo cerrado el trigger rechaza el asiento
  y la factura queda con `error_contable` para contabilizarla desde "Facturas no contabilizadas" de
  integros (que aplica la regla rechazar/mover). Son documentos del día, así que solo pasa si se
  cierra el mes en curso o llega una venta fuera de línea de un mes ya cerrado.

Deuda: `InformesCierreRepositorio` lee facturas, terceros, usuarios y el plan de cuentas (tablas de
otros dominios) para el acta, el anexo, los tardíos y la simulación, igual que la revisión de la
etapa 2; cuando esos dominios tengan su servicio de consulta se mueve allá.

### Aplicación web: Compras → Facturas de proveedor, etapa 1 (consulta)

Listado y ficha de facturas de proveedor (reemplazan en lectura el listado de integros
`src/facturas/list_facturasProveedoresAg.php` + `getFacturasProveedorSF` y la ficha
`custom/integros/fourn/card.php`). Rutas `POST /api/web/compras/facturas/consulta`, `GET columnas`,
`GET :id`, `:id/movimientos-contables`, `:id/documentos`, `:id/eventos` (permiso
`fournisseur.facture.lire`). Dominio nuevo `libs/domain/src/compras`. El menú de Compras queda en
dos entradas: Facturas de proveedor y Órdenes de compra (en migración).

**Pagos solo con comprobantes de egreso** (decisión 2026-12-04): lo pagado y lo pendiente salen de
los egresos de integros validados (`llx_integros_comprobantes_egresos*`, estado 10) más las notas
crédito y anticipos aplicados (`llx_societe_remise_except.fk_invoice_supplier`); los pagos de
Dolibarr (`llx_paiementfourn`) no se leen. La ficha lista los egresos en cualquier estado (borrador
y anulado se ven pero no suman). Cuadra con los datos de mercaboy (un egreso, SI2610-0036).

La ficha muestra también: precio de la compra anterior por línea, descuento por monto y regalo,
centro de costos, almacén, retenciones (restando, porque el total ya es neto), órdenes de compra de
origen, el documento soporte con su estado DIAN y, para las demás facturas, si el documento está en
el listado de la DIAN (RADIAN) por CUFE o por NIT y número. La pestaña Movimientos contables
muestra el asiento que quedó en el libro (integros lo recalcula al vuelo con las plantillas, así
que podía mostrar algo distinto de lo registrado).

Corrige integros:

- El listado (`getFacturasProveedorSF`) **no revisaba permisos**, no filtraba por empresa
  (`entity`) y devolvía el SQL en la respuesta. Ahora exige `fournisseur.facture.lire` y filtra la
  empresa.
- Sin `societe.client.voir`, Dolibarr solo deja ver los terceros de los que el usuario es comercial;
  el listado de integros lo ignoraba. Ahora aplica en el listado y en la ficha.
- Compras por almacén (`PRECIOS_COMPRA_POR_ALMACEN` sin `integros.almacenes.cualquiera`): el
  listado comparaba con el almacén raíz y la ficha con el asignado y sus hijos, así que se podía ver
  en el listado una factura que la ficha negaba (y al revés). Ahora los dos usan la regla de la
  ficha: almacén asignado y sus hijos, más las facturas sin almacén (históricas).
- El estado no mostraba el pago parcial (No pagado / Pagado); ahora distingue "Pagada parcialmente".

Corregido también en **facturas de venta** y **terceros** web (2026-12-04): no aplicaban la
restricción de comerciales. Ahora, sin `societe.client.voir`, el listado de terceros y el de
facturas muestran solo los terceros de los que el usuario es comercial, y la ficha del tercero
(con contactos, cliente, proveedor, cuentas, notas, documentos y eventos) y la de la factura (con
PDF, documentos, eventos, movimientos, costos y pagos) responden 404 para los demás
(`AccesoTerceroGuard` y `AccesoFacturaGuard`, sobre `AccesoTercerosService`). El listado de
terceros tampoco filtraba la empresa (`entity`); ahora sí. En mercaboy no cambia nada hoy: no hay
comerciales asignados, y todo usuario activo con lectura de terceros o facturas tiene
`societe.client.voir`.

Deuda: igual que facturación, el repositorio lee el libro contable
(`llx_integros_accounting_bookkeeping`) para la pestaña de movimientos, y nombres de terceros,
usuarios, cuentas y almacenes solo para mostrarlos.

### Aplicación web: Compras → Órdenes de compra, etapa 1 (consulta)

Listado y ficha de órdenes de compra (reemplazan en lectura el listado de integros
`fourn/commande/list.php` + `api ordenescompra/listOrdenesCompra` y la ficha
`fourn/commande/card.php`). Rutas `POST /api/web/compras/ordenes/consulta`, `GET columnas`,
`GET :id`, `:id/documentos`, `:id/eventos` (permiso `fournisseur.commande.lire`). Las facturas y
las órdenes comparten la regla de quién ve qué (`AlcanceComprasService`).

El listado agrega dos columnas que integros no tenía: **% recibido** (unidades recibidas en
recepciones sobre las pedidas) y **facturado** (total de las facturas hechas desde la orden). La
ficha muestra por línea lo pedido y lo recibido, las precomandas de clientes que cubre
(`llx_integros_precommande_compra_link`), las recepciones, las facturas, las órdenes de venta de
origen, quién validó y aprobó (primer y segundo nivel) y el historial de estados
(`llx_commande_fournisseur_log`). La entrega prevista se marca en rojo si ya pasó y la orden no se
ha recibido completa.

Corrige integros:

- El listado no filtraba por empresa ni por los terceros del comercial (`societe.client.voir`).
- El filtro de almacén comparaba con el almacén raíz del usuario (la ficha, con el asignado y sus
  hijos) y, sin almacén asignado, no mostraba ninguna orden, ni las que no tienen almacén. Ahora
  listado y ficha usan la regla de la ficha.
- Las líneas de una orden (`getLineasCommandeFournisseur`) se podían leer sin la restricción de
  almacén; ahora solo se leen desde la ficha, después de revisarla.
- El filtro "Cancelado" solo buscaba el estado 6; las canceladas después de pedirlas (7) se
  mostraban como "Cancelado" pero el filtro no las traía.
- La orden de venta de origen se unía con un LEFT JOIN que repetía la orden de compra por cada
  orden de venta (y el conteo de la grilla no lo incluía, así que no cuadraba); ahora va en una
  subconsulta.

Para la etapa de escritura (crear, aprobar, pedir, recibir) y las compras sugeridas, integros tiene
además estos problemas, encontrados al leer su código. **Corregidos (revisado el 2026-12-08)** en
las etapas 2 y 3 de órdenes y en Compras sugeridas (ver sus tablas "Corrige integros"); de la
última viñeta, lo pedido en órdenes abiertas se resta ("En camino"), el plazo de entrega y el stock
de alerta siguen sin usarse:

- `api_ordenescompra.class.php` ~990: arma el SQL con el producto y el tercero de la petición sin
  convertirlos a número, antes de revisar el permiso `creer`.
- `api_compraspendientes.class.php`: crear la orden desde compras sugeridas, guardar fórmulas y
  borrar el historial no revisan permisos; la orden se inserta con SQL directo (sin triggers), con
  el IVA truncado a entero y totales en `float`. La proyección no filtra por empresa.
- Aprobar con `INTEGROS_STOCK_INCREASE_ON_ORDER` mete el stock, pero la recepción sigue mostrando
  esas unidades como pendientes (puede entrar dos veces); reabrir o cancelar no revierte ese stock.
- El segundo nivel de aprobación solo exige `approuver`, no `approve2`, y no impide que lo haga el
  mismo usuario del primero.
- La recepción ofrece todas las bodegas, sin la restricción de almacén que sí se aplica al aprobar.
- Cambiar el proveedor se permite en órdenes aprobadas o recibidas (solo se bloquea si ya hay
  factura).
- Compras sugeridas no descuenta lo que ya está pedido en órdenes abiertas ni usa el tiempo de
  entrega del proveedor ni el stock de alerta.

### Aplicación web: Compras → Órdenes de compra, etapa 2 (crear y aprobar)

Crear, editar, validar, aprobar, rechazar, devolver a borrador y eliminar órdenes de compra desde
la aplicación web (reemplaza esas acciones de `custom/integros/fourn/commande/card.php`, sobre
`CommandeFournisseur` de Dolibarr 24). Rutas bajo `/api/web/compras/ordenes`: `GET opciones`,
`GET proveedores?q=`, `GET productos?q=&proveedor=`, `POST /` (crear), `PATCH :id`, `DELETE :id`,
`POST|PATCH|DELETE :id/lineas[/:idLinea]`, `POST :id/validar` (`{ aprobar: true }` valida y
aprueba), `POST :id/aprobar` (`{ nivel: 2 }`), `POST :id/rechazar` (`{ motivo }`),
`POST :id/borrador`. La ficha trae `acciones`: los botones que el usuario puede usar según el
estado y sus permisos.

**Requiere `sql/2026-12-04_ordenes-compra-escrituras.sql`** (permisos de erp_node). Faltó al
publicar las etapas 2 y 3 y compras sugeridas etapa 2: en producción crear una orden respondía
"Error interno del servidor" (erp_node no podía escribir `llx_commande_fournisseur_extrafields`,
las líneas ni la recepción). Las sondas no lo detectaron porque corrían con el usuario
administrador. Ahora `comparar-ordenes-compra*.mts`, `probar-orden-por-linea.mts` y
`probar-ordenes-sugeridas.mts` corren los servicios con los permisos que erp_node tiene en
producción más los de los scripts (`sql/diagnostico/usuario-limitado.mts`). Sin el script
reproducen el error; con él, todo bien y cero diferencias.

Igual que Dolibarr (comparado contra el PHP real en copias de la base con
`sql/diagnostico/comparar-ordenes-compra.mts`, sin diferencias): ref provisional `(PROVn)`,
numeración muguet `PO{aamm}-{nnnn}`, precio, descuento e IVA de la tarifa del proveedor para la
cantidad pedida (la de mayor cantidad mínima que no la supere), totales de línea y de cabecera
(vectores del PHP real en `libs/dolibarr/src/precios/vectores`), eventos de la agenda (creada,
modificada, validada, aprobada, rechazada, eliminada) y la carpeta de documentos que se renombra
al validar.

Corrige integros (verificado en su código; tests en `ordenes-compra-edicion.service.spec.ts`):

- Aprobar dos veces (doble clic o reintento) volvía a ejecutar todo aunque la orden ya no estuviera
  validada (y registraba otro evento): cada cambio de estado exige el estado de origen y falla si
  otro usuario lo cambió.
- Validar no revisaba el número que da la numeración (podía guardar la ref "-1") y dos
  validaciones a la vez podían tomar el mismo número: se numera con un candado y se revisa.
- El segundo nivel de aprobación solo exigía `approuver` y lo podía hacer el mismo usuario del
  primero: exige `approve2` y otro usuario.
- Rechazar y borrar no miraban el estado (se podía rechazar o borrar una orden recibida): se
  rechaza una validada y se borra un borrador (o una rechazada, con `supprimer`), sin recepciones,
  facturas ni movimientos de stock.
- Reabrir (volver a borrador) no revisaba permisos ni revertía el stock: exige el permiso y no
  reabre una orden que movió stock. Deja un evento en la agenda, que integros no registraba.
- "Validar y aprobar" solo validaba: aprueba en el mismo paso.
- Una línea con cantidad 0 se aceptaba al agregarla y se volvía 1 al editarla: se rechaza.
- La cabecera y el almacén se podían cambiar en cualquier estado: solo en borrador (la ref. del
  proveedor, la entrega y las notas, hasta que se reciba).

Pendiente o distinto:

- El PDF de la orden lo genera erp-node con su propio formato (etapa B, botón PDF en cualquier
  estado). No usa el modelo `cornas` de Dolibarr y no se guarda en los documentos de la orden.
- Aprobar con `INTEGROS_STOCK_INCREASE_ON_ORDER` (stock al aprobar) responde 409: se hace en
  Dolibarr (mercaboy no lo tiene activo). Lo mismo validar con una numeración distinta de muguet.
- Los precios de compra por almacén (`PRECIOS_COMPRA_POR_ALMACEN`) no se usan: se toma la tarifa
  general del proveedor (mercaboy no lo tiene activo).
- La pestaña Historial lee `llx_commande_fournisseur_log`, que ni Dolibarr ni integros escriben:
  siempre está vacía. El historial real está en Eventos.
- Pedir, recibir y clasificar (etapa 3), Compras sugeridas y crear la factura desde la orden
  (facturas de proveedor, etapa 2a) ya están en erp-node.

### Aplicación web: Compras → Órdenes de compra, etapa 3 (pedir, recibir y clasificar)

Pedir, cancelar, reabrir, recibir, deshacer lo recibido y clasificar recibida o facturada desde la
aplicación web (reemplaza esas acciones de `custom/integros/fourn/commande/card.php` y la recepción
de `fourn/commande/dispatch.php` del núcleo, sobre `CommandeFournisseur` de Dolibarr 24). Servicio
`OrdenesCompraRecepcionService`. Rutas bajo `/api/web/compras/ordenes`: `GET metodos-pedido`,
`POST :id/pedir` (`{ fecha, idMetodo, comentario }`), `POST :id/cancelar` (`{ motivo }`),
`POST :id/reabrir`, `GET :id/recepcion` (lo pendiente por línea y las bodegas), `POST :id/recepcion`
(`{ lineas: [{ idLinea, cantidad, idAlmacen }], comentario, cerrar }`),
`DELETE :id/recepcion/:idDespacho`, `POST :id/clasificar-recibido` (`{ tipo: total|parcial|nunca|cancelada,
fecha, comentario }`), `POST :id/facturada`. La ficha trae los despachos (`despachos`: lo recibido sin
recepción de Dolibarr) y las acciones nuevas en `acciones`.

Igual que Dolibarr (comparado contra el PHP real en copias de la base con
`sql/diagnostico/comparar-ordenes-compra-recepcion.mts`, cero diferencias con y sin
`STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER` = `CON_STOCK=1`): estados (pedida 3, parcial 4,
recibida 5, cancelada 6/7), `fk_input_method`, `date_commande`, cada despacho en
`llx_receptiondet_batch` (sin recepción, `status` 1 o 0 con `SUPPLIER_ORDER_USE_DISPATCH_STATUS`),
el cierre de calcAndSetStatusDispatch (por producto; "cerrar" marcado por defecto), el movimiento
de stock (tipo 3, precio unitario con el descuento de la línea, PMP redondeado a
`MAIN_MAX_DECIMALS_UNIT`, lote `''`), la devolución al deshacer (tipo 2, sin inventorycode) y su
rechazo con `STOCK_DISALLOW_NEGATIVE_TRANSFER` si las unidades ya salieron de la bodega.

**Stock al recibir:** solo si la empresa lo calcula al recibir (`STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER`)
y no entra ya en otro paso (`INTEGROS_STOCK_INCREASE_ON_ORDER/BOTH` al aprobar,
`INTEGROS_STOCK_INCREASE_ON_INVOICE` o `STOCK_CALCULATE_ON_SUPPLIER_BILL` con la factura): así no se
cuenta dos veces. Si no, la recepción registra lo recibido y el inventario no cambia. mercaboy no
tiene ninguna de esas constantes: sus compras no mueven stock (ni en Dolibarr).

Corrige integros/Dolibarr (tests en `ordenes-compra-recepcion.service.spec.ts`):

- Al pedir, el comentario se perdía (la ficha lo leía con `GETPOSTINT('comment')`): queda en la nota
  privada y en el evento.
- Reabrir no revisaba permisos: exige `fournisseur.commande.commander` (lo que pedía el botón). Deja
  un evento de agenda con el cambio de estado, que integros no registraba.
- La recepción ofrecía todas las bodegas: solo las abiertas, sin la sucursal que tiene hijos y, con
  compras por almacén, las del usuario. Aceptaba más de lo pedido aunque
  `SUPPLIER_ORDER_MORE_THAN_WISHED` estuviera apagada, y con esa opción cerraba la orden aunque un
  producto no hubiera llegado.
- Las unidades que entraban al aprobar (`INTEGROS_STOCK_INCREASE_ON_ORDER`) volvían a entrar al
  recibir: la recepción no mueve stock en ese caso.
- Deshacer una recepción no recalculaba el estado (seguía "Recibida" sin lo recibido): pasa a parcial
  o a pedida, y deja un evento. La devolución se valora al costo de la línea (Dolibarr la dejaba en
  precio 0).
- Clasificar recibido sobre una orden en otro estado no cambiaba nada pero registraba el evento:
  responde 409.
- La fecha de recepción (`date_reception`) no se guardaba nunca: se guarda al quedar recibida
  completa y se borra al reabrirla.
- Textos de los eventos: "recibida parcialmente" o "cerrada sin recibir" según el caso (Dolibarr
  ponía el comentario como título y decía "recibida" siempre); "clasificada como facturada" (es_CO
  decía "conjunto facturado").

Pendiente o distinto:

- Con el módulo Recepciones de Dolibarr activo (`MAIN_MODULE_RECEPTION`) erp-node no recibe: responde
  409 y se recibe en Dolibarr (integros crea ahí una recepción con su propio documento).
- Productos por lotes o series con el módulo de lotes activo y stock al recibir: 409, se reciben en
  Dolibarr. Tampoco se aprueban o rechazan despachos (`SUPPLIER_ORDER_USE_DISPATCH_STATUS`) ni se
  actualiza el precio del proveedor al recibir (`SUPPLIER_ORDER_CAN_UPDATE_BUYINGPRICE_DURING_RECEIPT`).
- Como los demás movimientos de stock de erp-node (traslados, tomas), la recepción no avisa al POS
  ni marca el stock pendiente de la tienda en línea (triggers `STOCK_MOVEMENT` de integrospos e
  integrosecommerce).
- La factura de proveedor desde la orden se crea con facturas de proveedor etapa 2a. No se genera
  el PDF al pedir.

### Aplicación web: Compras → Órdenes de compra por línea, etapa A (línea, grilla y descuento)

Funcionalidad nueva (no existe en integros). Al crear una orden se puede elegir una **línea**, es
decir una categoría de proveedor, por su nombre o su código rápido. Después se elige uno de sus
proveedores activos (el que no está en la línea responde 400). Sigue disponible la búsqueda directa
del proveedor.

En borrador, la ficha tiene la pestaña "Pedir por línea", o "Pedir del proveedor" si la orden no
tiene línea. Es una grilla con:

- los productos que tienen la línea (categoría de proveedor del producto);
- los que el proveedor tiene en su lista o le ha facturado;
- los que ya están en la orden.

Columnas:

- **Producto:** nombre, y en una segunda fila la ref. y los códigos de barras.
- **Rotación:** ventas al mes, con tendencia, días de stock y urgencia en el tooltip.
- **Stock:** con lo que está en camino.
- **Margen:** con la misma fórmula de compras sugeridas (`PRECIOS_TIPO_MARGEN`). Se recalcula con
  el precio negociado.
- **Precio de compra:**
  - es el de la última factura validada del proveedor (neta de descuento) o, si no hay, su tarifa
    de menor cantidad mínima;
  - si el proveedor no lo tiene, es el más alto de los otros proveedores;
  - el tooltip muestra los demás proveedores con su precio y origen.
- **Precio negociado** (opcional).
- **Cantidad sugerida:** la de compras sugeridas, período semana, en el almacén de la orden si las
  compras son por almacén.
- **Cantidad a pedir.**

Servicio `OrdenesCompraLineaService`. Rutas bajo `/api/web/compras/ordenes`:

- `GET lineas-proveedor?q=`
- `GET lineas-proveedor/:idLinea/proveedores`
- `GET :id/pedido-linea`
- `GET :id/pedido-linea/producto/:idProducto` (otro producto, aunque el proveedor no lo tenga)
- `PUT :id/pedido-linea` con `{ lineas: [{ idProducto, cantidad, precioNegociado? }] }`. Guarda en
  una transacción solo lo que cambió: cantidad 0 quita la línea, y una línea ya recibida responde 409.

Reglas:

- **Precio negociado:** es solo de la orden. No cambia la lista de precios del proveedor. El precio
  lo decide el servidor: negociado o, si no hay, el de compra. Sin ninguno de los dos responde 400.
- **Producto que el proveedor no tenía:**
  - va a la orden con el precio más alto de los otros proveedores;
  - queda en la lista del proveedor (`llx_product_fournisseur_price`, cantidad 1, sin descuento,
    IVA del producto) en la misma transacción.
- **Descuento global %:**
  - es informativo: no cambia los totales de la orden; se tiene en cuenta al hacer el egreso;
  - si hay descuento, las observaciones (nota pública) son obligatorias: al crear, al editar la
    cabecera y al borrar la nota;
  - el cambio queda en el evento de modificación.
- **Columnas propias:**
  - `llx_commande_fournisseur.erp_fk_linea` y `erp_descuento_global`, en la tabla de la orden y no
    en extrafields, porque Dolibarr borra y vuelve a insertar la fila de extrafields al guardar;
  - las agrega el script `sql/2026-12-04_ordenes-compra-linea.sql`, que es idempotente;
  - **hay que aplicarlo antes de publicar:** la ficha de la orden ya las lee.

Probado en una copia de la base con `sql/diagnostico/probar-orden-por-linea.mts` (21
comprobaciones, con los datos de prueba de la línea PRUEBA). Los comparadores de órdenes de compra
siguen con cero diferencias; aplican el script en sus copias.

Pendiente:

- Sin decidir: cantidad mínima del proveedor, alerta cuando el precio sube respecto a la última
  compra, productos marcados como no comprables y bonificaciones.

### Aplicación web: Compras → Órdenes de compra, etapa B (PDF institucional)

Botón "PDF" en la ficha de la orden, en cualquier estado. En borrador sirve para revisar la orden
antes de validarla. Ruta: `GET /api/web/compras/ordenes/:id/pdf` (inline). Servicio
`OrdenesCompraPdfService`. El PDF se genera al pedirlo y no se guarda en los documentos de la
orden.

**Formato:** es el de integros `pdf_orden_compra_simple`
(`core/modules/supplier_order/doc/pdf_orden_compra_simple.modules.php`), que no es el `cornas` que
mercaboy tiene configurado en `COMMANDE_SUPPLIER_ADDON_PDF`. Lleva:

- logo y datos de la empresa;
- caja Para / Nit / Fecha / Fecha entrega / Ref. proveedor;
- moneda;
- tabla en rejilla;
- totales: bruto, descuentos, subtotal, IVA por tarifa y total a pagar;
- observaciones: forma y método de pago traducidos como Dolibarr, proyecto, y la nota pública con
  las variables propias de integros;
- marco y "Elaborado por" en cada hoja;
- la marca de agua `COMMANDE_DRAFT_WATERMARK` en borrador (mercaboy no la tiene configurada).

**Fuente:** Helvetica. El original incrusta FreeSans, que es su clon.

**Comparación con integros:** `sql/diagnostico/comparar-orden-compra-pdf.mts` compara el contenido
(empresa, caja, moneda, filas, totales y observaciones) en una copia de la base contra el PHP real
(`php/orden-compra-pdf-copia.php`), en 5 casos: tres tarifas de IVA, descuento por línea,
descripción HTML, condición y modo con y sin traducción, proyecto, cuenta bancaria, y notas con
variables vacías y llenas. Resultado: cero diferencias, salvo las esperadas de abajo. También deja
el PDF de cada caso para revisarlo.

Distinto de integros (a propósito):

- La descripción de la línea conserva sus saltos de línea. Integros los juntaba en una sola línea
  (`dol_string_nohtmltag` con `removelinefeed`).
- El descuento global informativo de erp-node va en las observaciones.
- Los totales se suman con aritmética decimal exacta. Integros sumaba `float`.

Pendiente:

- Órdenes en otra moneda: responde 409 y el PDF se genera en Dolibarr. mercaboy no tiene ninguna.
- Variables estándar de Dolibarr en la nota (`__REF__`, `__MYCOMPANY_NAME__`…): quedan como están.
  Sí se sustituyen las propias de integros (`__CONDICION_PAGO__`, `__METODO_PAGO__`,
  `__FECHA_ENTREGA__`, `__REF_PROVEEDOR__`, `__PROYECTO__`, `__CUENTA_BANCARIA__`), y se quita la
  línea que usa una que está vacía.
- Papel: solo A4 o carta (`MAIN_PDF_FORMAT` = `USLetter`); otro formato sale en A4.
- Guardar el PDF en los documentos al validar o pedir (Dolibarr lo regenera en cada cambio).

### Aplicación web: Compras → Compras sugeridas, etapa 1 (cálculo y grilla)

Reemplaza el cálculo y la grilla de `custom/integros/src/commande/comprasSugeridas.php` (API
`CompraspendientesApi::listComprasPendientes`). Servicio `ComprasSugeridasService`, permiso
`fournisseur.commande.lire`. Rutas: `GET /api/web/compras/sugeridas/opciones` (períodos, fuente del
precio, almacenes que puede elegir el usuario y categorías) y `POST /api/web/compras/sugeridas/consulta`
(la consulta de grilla de siempre más `parametros: { periodo: week|15d|month, fechaInicio, fechaFin,
almacenes, categoriasProducto, categoriasProveedor, soloPendientes }`). No requiere script SQL.

Mismas fórmulas que las vistas `view_product_projection_*` (consumo neto de ventas y reversiones,
promedio, tendencia y su colchón, stock sugerido, días de stock, urgencia), el rango de fechas, la
fórmula de proveedor sobre el promedio mensual, las cinco fuentes de precio
(`INTEGROS_COMPRAS_SUGERIDAS_PRECIO`) con sus impuestos especiales, el margen según
`PRECIOS_TIPO_MARGEN`, los productos excluidos y descodificados, y el cálculo por almacén
(`PRECIOS_COMPRA_POR_ALMACEN`: quien tiene `integros.almacenes.cualquiera` elige sedes o almacenes,
obligatorio con más de una sede; los demás, su sede) con varias sedes sumadas en una fila. Comparado
contra el PHP real en una copia (`sql/diagnostico/comparar-compras-sugeridas.mts`): cero diferencias
en 13 casos (tres períodos, rango, solo pendientes, uno y dos almacenes, categoría, cada fuente con
margen de utilidad y descodificados).

Corrige integros (tests en `compras-sugeridas.service.spec.ts`):

- **No restaba lo ya pedido.** La sugerencia seguía igual hasta recibir la mercancía y llevaba a
  pedir dos veces. Ahora resta lo que está en camino: lo pedido en órdenes validadas, aprobadas,
  pedidas o recibidas en parte (estados 1 a 4) que aún no llega. Se cuenta por línea, sin negativos,
  y con almacén solo las órdenes de ese almacén. Columna nueva "En camino". Los borradores no
  cuentan. **Avisar a los compradores:** la sugerencia baja frente a integros cuando hay órdenes
  abiertas.
- El rango de fechas dejaba por fuera el último día: la condición era `BETWEEN inicio AND fin`, con
  `fin` a las 00:00. Ahora incluye el último día y lo cuenta en los días del rango.
- Las ventanas se medían con `NOW()` de MySQL, que en el servidor está en UTC (5 horas adelante).
  Ahora se miden con la hora local.
- El mejor precio de proveedor, y el último cuando hay dos en la misma fecha, tomaba cualquiera de
  los empatados y mezclaba los impuestos de ambos. Ahora toma uno solo, el de menor id.
- No filtraba por empresa: ahora solo cuentan productos, precios de proveedor, facturas y órdenes de
  la entidad.
- Las vistas se recreaban con DDL desde la API cada vez que cambiaba la fuente o el tipo de margen.
  Aquí es una consulta y no se crea nada en la base.
- La paginación usaba `SQL_CALC_FOUND_ROWS`, que está obsoleto. Ahora usa `COUNT(*) OVER ()`.
- Las cantidades con decimales se truncaban a entero (`(int)` de PHP). Ahora se muestran con sus
  decimales.

Pendiente o distinto:

- El filtro por centro de costos (`MAIN_INFO_COSTCENTER` sin almacenes) no está; mercaboy no lo usa.
- No usa el plazo de entrega del proveedor ni el stock mínimo de alerta (`seuil_stock_alerte`), igual
  que integros.

### Aplicación web: Compras → Compras sugeridas, etapa 2 (crear órdenes desde la grilla)

Reemplaza "Crear orden" de `comprasSugeridas.php`
(`CompraspendientesApi::crearOrdenDesdeComprasPendientes` y `js/commande/comprasSugeridas.js`).
Servicio `ComprasSugeridasOrdenesService`. Ruta: `POST /api/web/compras/sugeridas/ordenes`, con
`{ idProveedor, periodo, ordenes: [{ idAlmacen, lineas: [{ idProducto, cantidad, precioNegociado }] }] }`.
Responde cada orden creada (`id`, `ref`, productos sin precio) o su error. No requiere script SQL.

En la grilla, quien tiene `fournisseur.commande.creer` ve dos columnas nuevas:

- **Pedir:** la cantidad de cada producto. Cuando la fila suma varias sedes, hay una cantidad por
  sede (el reparto). El botón "Pedir lo sugerido de esta página" la llena con la sugerencia.
- **Precio negociado:** con o sin IVA según `INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA`.

Lo elegido se conserva al cambiar de página o de filtros. Se elige el proveedor: se propone el de los
productos si todos tienen el mismo, y se avisa cuando son de varios. Se crea una orden en borrador
por almacén, como integros. El resultado enlaza cada orden.

Cómo queda cada orden:

- Precio de cada línea: el negociado si lo hay. Si no, cuando la fuente es un precio de proveedor
  (último o mejor), el registrado para el proveedor elegido (neto de su descuento). Si no, el de la
  grilla. Va neto, sin descuento de línea.
- Almacén: sin compras por almacén, ninguno. Quien no puede elegir, su sede (lo que mande se
  ignora). Quien elige, el de la fila.
- Queda en el historial de órdenes de integros (`llx_integros_compras_ordenes_historial`), que su
  pestaña "Historial de órdenes" sigue mostrando.

Probado en una copia de la base con el servicio real (`sql/diagnostico/probar-ordenes-sugeridas.mts`):
12 comprobaciones bien. Cubre tarifa del proveedor y fuente pmp, negociado con y sin IVA, cantidades
decimales, líneas, totales, evento, historial, permiso y modo por almacén. mercaboy tiene un solo
almacén elegible, así que no se probaron dos órdenes de almacenes distintos con datos reales; el
agrupado está en los tests unitarios.

Corrige integros (tests en `compras-sugeridas-ordenes.service.spec.ts`):

- **No verificaba el permiso de crear órdenes.** Bastaba con poder ver compras sugeridas. Ahora
  exige `fournisseur.commande.creer`.
- **El IVA se truncaba a entero** (`(int)`): 5,5 % quedaba en 5 %. Ahora va con sus decimales.
- **Las cantidades se truncaban a entero** (`parseInt` en el navegador). Ahora van con sus decimales.
- **Las líneas se insertaban a mano**, sin posición (`rang`), sin tipo de producto y sin el evento de
  creación. Ahora la orden se crea como cualquier otra (`OrdenesCompraEdicionService.crear`): líneas
  como Dolibarr, totales en decimal exacto (integros sumaba `float`), evento y auditoría.
- **El historial se escribía después del commit**, y si fallaba la orden quedaba sin él. Ahora va en
  la misma transacción que la orden.
- Una orden que falla (por ejemplo, sin almacén) no impide las demás. Se informa su error y las ya
  creadas quedan. Un error interno se registra en el log y no se muestra el detalle.

Las fórmulas por proveedor, el historial, los informes en Excel por proveedor y la configuración
de la fuente del precio están en la etapa 3 (abajo).

### Aplicación web: Compras → Facturas de proveedor, etapa 2a (borrador desde la orden)

Crear la factura de proveedor en borrador desde una orden de compra, cambiar su cabecera y eliminarla
desde la aplicación web (reemplaza en `custom/integros/fourn/card.php` la acción `add` con
`origin=order_supplier`, `setref_supplier`, `setlabel`, `setdatef`, `setdate_lim_reglement`,
`setconditions`, `setmode`, `setbankaccount`, las notas y `confirm_delete`). Servicio
`FacturasProveedorEdicionService`. Rutas bajo `/api/web/compras/facturas`: `GET desde-orden/:idOrden`
(la propuesta: cabecera, CIIU del proveedor y cantidad por línea), `POST desde-orden/:idOrden`
(`{ refProveedor, etiqueta, fecha, vencimiento, condicionPago, modoPago, cuenta, notaPublica,
notaPrivada, ciiu, lineas: [{ idLinea, cantidad }] }`), `GET :id/edicion`, `PATCH :id` (los mismos
campos de cabecera, todos opcionales) y `DELETE :id`. La ficha trae `acciones` (`editar`, `eliminar`).
Script de permisos: `sql/2026-12-05_facturas-proveedor-borrador.sql`.

Igual que integros (comparado contra el PHP real en copias de la base con
`sql/diagnostico/comparar-facturas-proveedor.mts`, con los permisos de producción; cero diferencias
salvo la corrección marcada): cabecera de `llx_facture_fourn` (ref. provisional `(PROVid)`,
vencimiento con `calculate_date_lim_reglement`, totales como suma de las líneas, `fk_user_modif`),
líneas copiadas de la orden (precio, descuento e IVA de la orden, `ref` = ref. del proveedor de la
línea, `pu_ttc` = total con IVA / cantidad), extrafields (CIIU aplicado: el elegido, o el único del
proveedor; NULL en los campos del formulario y el DEFAULT de la columna en los ocultos; el almacén
solo con `PRECIOS_COMPRA_POR_ALMACEN`), el vínculo orden → factura en `llx_element_element`, el
evento `AC_BILL_SUPPLIER_MODIFY` "creada / modificada (Factura)" con la nota de cambios de
integros y su fila en `llx_integros_auditoria_cambios`, la nota vacía en NULL, y al eliminar el
evento `AC_BILL_SUPPLIER_DELETE`, la remisión de entrada liberada, el asiento contable borrado y la
auditoría con todos los campos vaciados.

Corrige integros (tests en `facturas-proveedor-edicion.service.spec.ts`):

- Desde la orden se propone lo **recibido aún sin facturar** (sin recepciones, lo pedido aún sin
  facturar). integros copiaba siempre lo pedido, también lo que no había llegado o ya estaba en
  otra factura. Cada cantidad se puede ajustar.
- La orden debe estar aprobada, pedida o recibida y no marcada facturada (integros solo lo revisaba
  al mostrar el botón).
- La cabecera solo se cambia en borrador (integros no lo revisaba en el servidor) y la ref. del
  proveedor no puede quedar vacía. La ref. repetida responde con la factura que ya la usa (integros:
  "La referencia utilizada para la creación ya existe", sin decir cuál).
- Eliminar libera la remisión de entrada en la misma transacción que borra la factura (integros la
  liberaba en una transacción aparte, antes de saber si el borrado funcionaba).
- La fecha de la factura no puede ser futura.

Pendiente o distinto:

- Igual que en integros, crear desde la orden no calcula retenciones: quedan en 0 hasta cambiar una línea o
  pulsar "Recalcular retenciones".
- Con centros de costos por bodega (`MAIN_INFO_COSTCENTER` + `INTEGROS_CC_REGLAS`) o una orden en
  otra moneda, la factura desde la orden responde 409 y se crea en Dolibarr.
- Los archivos adjuntos no entran en la foto de auditoría de erp-node (integros los lista en la
  pestaña Documentos); no se genera el PDF.

### Aplicación web: Compras → Facturas de proveedor, etapa 2b (líneas y retenciones)

Agregar, cambiar y quitar líneas de una factura de proveedor en borrador y recalcular retefuente,
reteIVA y reteICA desde la aplicación web (reemplaza en `custom/integros/fourn/card.php` las acciones
`addline`, `updateline`, `confirm_deleteline` y `recalcular_retenciones`, con
`calcularRetencionesFactura`). Servicios `FacturasProveedorEdicionService` (líneas) y
`RetencionesCompraService` (cálculo puro en `retenciones-compra.ts`). Rutas bajo
`/api/web/compras/facturas/:id`: `GET productos?q=` (productos para comprar con la tarifa del
proveedor), `POST lineas` (`{ idProducto, tipo, cantidad, precio, descuento, iva, descripcion }`; sin
producto es una línea libre con descripción), `PATCH lineas/:idLinea` (lo que no llega se conserva),
`DELETE lineas/:idLinea` y `POST retenciones`. La ficha trae `acciones.lineas`. Script de permisos:
`sql/2026-12-05_facturas-proveedor-lineas.sql`.

Igual que integros (comparado contra el PHP real con `sql/diagnostico/comparar-facturas-proveedor.mts`,
con los permisos de producción y las tres retenciones calculándose; cero diferencias salvo las
correcciones marcadas): la descripción del producto con el texto adicional debajo
(`dol_concatdesc`, con `<br>` si es HTML), la ref. del proveedor, el IVA validado contra la plantilla
contable (`validarIvaProductoPlantilla`, mismos mensajes), el ajuste del precio sin IVA cuando el
total con IVA queda a menos de 0,006 de un peso entero, `precio_unitario_anterior`, los extrafields
de la línea (impuestos adicionales en 0, regalo y tipo de descuento en NULL), el precio redondeado a
5 decimales al cambiar la línea, la posición renumerada al quitarla, la suma de los impuestos
adicionales en la cabecera (`personalized_update_price`), y las retenciones: grupos de cuenta de la
plantilla del producto según el tipo de documento y la clasificación tributaria del proveedor,
exclusiones por clasificación, "Aplica" del proveedor, base mínima por cuenta en UVT (modo general o
por producto), reteIVA con el concepto del proveedor, reteICA con la actividad del CIIU aplicado (o el
principal) y la regla de ciudad (misma ciudad, omitir misma ciudad o tarifa de la ciudad del
proveedor), valor por línea y en la cabecera, y el total neto de retenciones. Auditoría y evento
"modificada (Factura)" con la nota de cambios de integros.

Corrige integros (tests en `retenciones-compra.spec.ts`, `lineas-factura-proveedor.spec.ts` y
`facturas-proveedor-edicion.service.spec.ts`):

- ReteIVA y reteICA de la cabecera se guardan redondeados a 2 decimales (a pesos con
  `PRECIOS_SIN_DECIMALES`), como la retefuente y como cada línea; integros guardaba p. ej. 217,5984 y
  el total con IVA quedaba con esos decimales.
- Cambiar una línea actualiza su precio con IVA (`pu_ttc`); integros dejaba el anterior.
- Las retenciones se recalculan también al agregar una línea libre (integros no, y la factura quedaba
  con retenciones de antes de la línea).
- Si las retenciones no se pueden calcular (p. ej. el proveedor sin clasificación tributaria o sin
  actividad de ICA), no se guarda nada y se responde el mensaje; integros, al agregar una línea, la
  dejaba agregada con las retenciones a medio calcular, y al recalcular a mano dejaba las de la
  cabecera en 0.
- El IVA de una línea se valida contra la plantilla también al cambiarlo (integros solo al agregar).
- El mensaje de reteICA sin ciudad dice si le falta a la empresa o al tercero.
- `dol_string_nohtmltag` completo en la auditoría (antes de esta etapa erp-node solo quitaba
  etiquetas y dejaba los saltos de línea; integros deja el texto en una línea).

Pendiente o distinto:

- Solo facturas estándar: notas crédito, anticipos y de reemplazo cambian sus líneas en Dolibarr.
- No se editan impuestos adicionales por línea (ICUI, IBUA, ICL, ADV, consumo, otros), el flete ni
  los regalos: quedan en 0 y siguen en Dolibarr (mercaboy no los usa).
- Con `PRECIOS_COMPRA_POR_ALMACEN` las líneas responden 409 y se manejan en Dolibarr.
- La cantidad debe ser mayor que cero (integros aceptaba negativas en líneas libres).

### Aplicación web: Compras → Facturas de proveedor, etapa 2b (crear sin orden)

Botón "Nueva factura" (atajo N) en el listado de facturas de proveedor: crea el borrador sin orden de
compra y abre la ficha para agregar los productos (reemplaza `custom/integros/fourn/card.php`
`action=add` sin origen). Rutas bajo `/api/web/compras/facturas`: `GET proveedores?q=` (proveedores
activos que el usuario puede ver, desde 2 caracteres), `GET nueva?proveedor=` (propuesta: fecha de
hoy, condición, forma de pago y cuenta del proveedor, sus CIIU y las opciones) y `POST /` (`{
idProveedor, refProveedor, etiqueta, fecha, vencimiento, condicionPago, modoPago, cuenta, notaPublica,
notaPrivada, ciiu }`). Usa las mismas tablas que crear desde la orden: sin script de permisos nuevo.

Igual que integros (comparado contra el PHP real con `sql/diagnostico/comparar-facturas-proveedor.mts`:
crear con condición y forma de pago, sin ellas y con vencimiento, ref. repetida, agregar un producto,
etiqueta y eliminar; cero diferencias): la cabecera, el vencimiento por la condición, los extrafields
del formulario, sin proyecto, sin vínculo y sin líneas, moneda de la empresa con tasa 1, auditoría y
evento de creación.

Corrige integros (tests en `facturas-proveedor-edicion.service.spec.ts`):

- El servidor valida que el proveedor exista, esté activo, sea proveedor y el usuario lo pueda ver
  (con el permiso de ver solo sus terceros); integros confiaba en el `socid` del formulario.
- La fecha de la factura no puede ser futura (igual que desde la orden).

Pendiente o distinto:

- Con `PRECIOS_COMPRA_POR_ALMACEN` o centros de costos por bodega (`MAIN_INFO_COSTCENTER`) responde
  409 y se crea en Dolibarr.
- Sin proyecto, multimoneda, IVA de autoliquidación ni modo de transporte (mercaboy no los usa).

### Aplicación web: Compras → Facturas de proveedor, etapa 2b (CIIU aplicado)

En el diálogo "Editar" de la ficha de un borrador, si el proveedor tiene más de un CIIU, se elige el
CIIU aplicado (o ninguno: el principal) y se recalculan las retenciones (reemplaza
`custom/integros/fourn/card.php` `action=update_extras` con `attribute=ciiu_aplicado`). El campo `ciiu`
va en `PATCH /api/web/compras/facturas/:id`, y `GET :id/edicion` trae el valor y la lista `ciius` del
proveedor. Usa las mismas tablas: sin script de permisos nuevo.

Igual que integros (comparado contra el PHP real con `sql/diagnostico/comparar-facturas-proveedor.mts`:
cambiar a otro CIIU con otra tarifa de ICA, un CIIU que el proveedor no tiene, vacío y de vuelta al
principal; cero diferencias fuera del redondeo de retenciones de la etapa 2b): solo se acepta un CIIU
asignado al proveedor (`llx_societe_ciiu`, o el principal si no tiene), mismo mensaje si no; vacío o
-1 queda en NULL; el reteICA se recalcula con la actividad del CIIU nuevo; auditoría y evento
"modificada (Factura)".

Corrige integros (tests en `facturas-proveedor-edicion.service.spec.ts`):

- Si las retenciones no se pueden recalcular (p. ej. el proveedor sin clasificación tributaria), no
  se guarda el CIIU y se responde el mensaje; integros dejaba guardado el CIIU nuevo, con las
  retenciones del anterior.
- Solo en borrador (el servidor lo valida; integros solo escondía el lápiz).

### Aplicación web: Compras → Facturas de proveedor, etapa 3a (validar, sin asiento)

Validar una factura de proveedor (reemplaza `custom/integros/fourn/card.php` `action=confirm_valid`
hasta antes del asiento contable). Servicio `FacturasProveedorValidacionService` con
`EfectosValidacionCompraService` (los triggers de `BILL_SUPPLIER_VALIDATE`) y las reglas puras de
`validacion-factura-proveedor.ts` y `costo-compra.ts`. La ruta HTTP, el botón y el asiento contable
llegaron con la etapa 3b. Script de permisos: `sql/2026-12-05_facturas-proveedor-validar.sql`.

Igual que integros (comparado contra el PHP real con
`sql/diagnostico/comparar-validar-factura-proveedor.mts`, con los permisos de producción: una factura
con obsequio del mismo producto, flete repartido, ICUI y las tres retenciones; una segunda compra al
mismo costo; la misma factura otra vez; flete sin repartir y proveedor sin identificación; cero
diferencias fuera del redondeo de retenciones de la etapa 2b):

- Revisiones previas: estado borrador ("La solicitud ya se encuentra validada"), IVA de cada línea
  contra la plantilla contable (`validarIvaPlantillaLineasFactura`, todas las líneas en un mensaje),
  datos del tercero (`validInfoTercero`: tipo y número de identificación, clasificación tributaria,
  ciudad o ciudad extranjera; CIIU y reteIVA como avisos), flete de la cabecera repartido completo
  entre las líneas (a 2 decimales), periodo cerrado en modo "rechazar", ref. del proveedor que no
  empiece por "Copia de" y al menos una línea.
- Consecutivo `mod_facture_fournisseur_cactus`: `SI<aamm>-<4 dígitos>` con el año y mes de la fecha de
  la factura y el consecutivo global del prefijo; estado 1, usuario y fecha de validación; evento
  "Factura SI… validada" con el proveedor; carpeta de documentos renombrada.
- Activos fijos de las líneas en estado 3.
- Trigger de integros: precio de proveedor por producto comprado (`update_buyprice`, con el historial
  inicial y el nuevo), prorrateo de los obsequios del mismo producto, descuento por monto fijo pasado
  a %, costo del producto (`cost_price`), flete e impuestos especiales por unidad en los extrafields
  del precio, propuesta de precio de venta si el costo cambió frente a la compra anterior al mismo
  proveedor (descartando la vigente), e impuestos especiales por unidad en la ficha del producto.
- Trigger de Precios: propuesta con el precio de venta vigente y el margen (rentabilidad o utilidad)
  sobre el PMP o el último precio de proveedor, salvo una pendiente igual.
- Trigger de EWM: ingreso a `ewm_bodega_inicial` por línea o por lote.
- Totales recalculados con los impuestos adicionales, configuración de retención por producto (modo
  por producto) y retenciones.

Corrige integros (tests en `facturas-proveedor-validacion.service.spec.ts` y
`validacion-factura-proveedor.spec.ts`):

- Los activos fijos pasan a "en uso" dentro de la transacción de la validación; integros los cambiaba
  antes de las revisiones y quedaban en uso aunque la validación fallara.
- El periodo cerrado se revisa antes de numerar y de tocar nada (integros lo revisaba en el trigger,
  ya numerada la factura, y deshacía).
- La fecha de validación y la del ingreso a EWM son las locales (integros: PHP en UTC).
- El consecutivo se toma con un candado: dos validaciones a la vez podían sacar el mismo número.
- Los mensajes van en texto (integros armaba el del tercero con HTML).

Pendiente o distinto:

- Responden 409 y se validan en Dolibarr: otra numeración distinta de cactus, numeración por almacén
  (`PRECIOS_MASCARA_COMPRA_POR_ALMACEN`), stock al validar la factura (pide bodega), campos del
  tercero obligatorios por configuración (`SOCIETE_*_INVOICE_MANDATORY`) y el módulo integrospresta
  activo. Mercaboy no usa ninguno.
- erp-node no repara líneas con totales inconsistentes (`personalized_update_price` recalcula
  `total_ttc` de la línea si no cuadra con base + IVA + impuestos adicionales); las líneas que crea
  erp-node siempre cuadran.

### Aplicación web: Compras → Facturas de proveedor, etapa 3b (asiento contable y botón Validar)

El asiento de compra de la validación (`AsientosContablesServices::createAsientosContables2` con
`supplier_invoice`, tipo de documento 1). Núcleo puro en `libs/domain/src/compras/asiento-compra.ts`,
lecturas y escritura en `asiento-compra.repositorio.ts` y orden de los pasos en
`AsientoCompraService`. `FacturasProveedorValidacionService` lo llama dentro de su transacción,
después de las retenciones: si el asiento falla, se deshace toda la validación (consecutivo,
precios, EWM). Ruta `POST /api/web/compras/facturas/:id/validar` y botón **Validar** en la ficha
(borrador, factura estándar y permiso de validar). No necesita permisos nuevos: ya había GRANT de
`SELECT, INSERT, DELETE` sobre `integros_accounting_bookkeeping` e `INSERT` sobre
`integros_periodo_bloqueo_log`.

Igual que integros (comparado contra el PHP real con
`sql/diagnostico/comparar-validar-factura-proveedor.mts`, con los permisos de producción, ocho
escenarios: factura con obsequio, flete, ICUI y las tres retenciones; segunda compra; la misma otra
vez; flete sin repartir; proveedor sin identificación; obsequio con IVA; línea libre sin plantilla;
periodo cerrado en modo "rechazar" y en modo "mover". Cero diferencias en las filas del libro, fuera
de `label_operation` (corrección), las columnas de reloj y el redondeo de retenciones de la etapa 2b):

- Antes de borrar el asiento anterior revisa que sus fechas no estén en un periodo cerrado
  (`validarAsientoActualAbierto`); los errores de los triggers de periodo cerrado se traducen al mismo
  mensaje.
- Movimientos por la plantilla contable de cada producto y la clasificación tributaria del proveedor,
  en el mismo orden de grupos y cuentas: IVA, inventario o gasto, reteICA (con la cuenta de compra de
  la ciudad liquidada), reteIVA, retefuente (por línea si la suma de las líneas cuadra con la cabecera,
  si no una vez por cuenta), impuestos especiales (ICUI, IBUA, ICL, ad valorem, otros, consumo),
  descuentos y cartera.
- Líneas de descuento (`fk_remise_except`), obsequios con IVA (el inventario a precio × cantidad más la
  plantilla de descuento del IVA, `INTEGROS_PLANTILLA_DESCUENTO_*`, 167 por omisión) y activos fijos
  (total con IVA a la cuenta del activo, sin IVA aparte).
- Centro de costos solo en las cuentas de tipo 5, 10, 20, 21 y 22 (el de la bodega del movimiento de
  stock en el grupo o tipo 22).
- Residuo de redondeo repartido por el lado mayor con tolerancia 2 (sin tocar cartera), con
  `PRECIOS_SIN_DECIMALES`, y la misma aritmética de punto flotante (el libro guarda `double`).
- Partida doble con el mismo mensaje ("Error. No hay partida doble en el registro del documento.
  [Debito: …][Credito: …]"), y los mismos errores de línea sin plantilla o plantilla sin cuentas.
- Periodo cerrado: en modo "rechazar" no valida (y anota el intento); en modo "mover" el asiento queda
  con fecha del primer día abierto, `fecha_documento` con la de la factura y anotación
  `contabilizado_mes_abierto`.
- Columnas del libro: diario `AC` "Diario de compras - compras y devoluciones", subcuenta con el código
  de proveedor (`N/A` si no tiene), `000000` y "SIN CUENTA" cuando falta la cuenta.

Corrige integros (tests en `asiento-compra.spec.ts` y `facturas-proveedor-validacion.service.spec.ts`):

- `label_operation` lleva "Validación de factura de proveedor". La ficha de integros le pasa cinco
  argumentos al constructor y la descripción terminaba siendo el `mode_reglement_id` (en producción
  queda vacía o con un número).
- Sin fecha de factura, el asiento usa la fecha local (integros: PHP en UTC).
- En modo "mover", la anotación del periodo va en la misma transacción: si la validación falla no
  queda una anotación de un asiento que no existe.

Pendiente o distinto:

- Con las reglas de centros de costo activas (`MAIN_INFO_COSTCENTER=1` e `INTEGROS_CC_REGLAS=1`),
  integros copia el centro de costo de la bodega en la factura antes del asiento
  (`integrosSincronizarCCDocumento`). erp-node aún no lo porta: responde 409 y la factura se valida
  en Dolibarr. Mercaboy no las tiene activas.
- No se porta la revisión de licencia (`$mysoc->idprof1 == CODLICENCE`): en integros, con un NIT
  distinto del licenciado, el asiento falla ("Nit [...] no cuenta con permisos...") y no se valida.

### Aplicación web: Compras → Facturas de proveedor por línea (como la orden de compra)

La factura sin orden se arma igual que la orden de compra por línea, con la misma interfaz:

- **Nueva factura**: la línea (categoría de proveedor, por nombre o código rápido) y uno de sus
  proveedores (con uno solo, ese), o el proveedor buscado directamente. La línea queda en la factura
  (`llx_facture_fourn.erp_fk_linea`, script `sql/2026-12-05_facturas-proveedor-linea.sql`, aditivo,
  sin GRANT nuevo). El proveedor debe estar en la línea.
- **Pestaña "Productos por línea"** de la ficha (borrador): la misma grilla de la orden
  (`pedido-linea-orden.ts`, con `documento="factura"`): los productos de la línea, los del proveedor
  y los que ya están en la factura, con rotación, stock, margen, precio de compra (los otros
  proveedores en el tooltip), sugerida, **Precio factura** y **A facturar**. La factura recién creada
  abre en esa pestaña. Rutas `GET/PUT /api/web/compras/facturas/:id/pedido-linea` (el mismo cuerpo que
  la orden) y `GET .../lineas-proveedor`, con el permiso de facturas (no el de órdenes).
- Guardar (`FacturasProveedorEdicionService.aplicarPedido`): una transacción con un solo recálculo de
  totales, impuestos adicionales, retenciones y auditoría. Producto nuevo: el precio escrito o el de
  compra (último facturado o tarifa; si el proveedor no lo tiene, el más alto de los otros), el IVA
  del producto validado contra la plantilla, sin descuento y con el ajuste al peso entero de
  `addline`. Línea que ya estaba: si el precio neto no cambió conserva su precio y su descuento; si
  cambió, queda con el precio nuevo y sin descuento. Cantidad 0 la quita.
- Teclado: flechas y Enter entre las casillas, **Ctrl+S** guarda, y con un toque de Shift las letras
  fijas: A agregar producto, U usar sugeridas, S solo lo pedido, D descartar, G guardar (también en la
  orden de compra, que usa el mismo componente). En el diálogo: L línea, P proveedor, C crear.
- Sonda con los permisos de producción: `sql/diagnostico/probar-factura-por-linea.mts` (15
  comprobaciones, todas bien).

Distinto de la orden:

- No se crea la tarifa del proveedor al guardar un producto que no tenía: la deja la validación de la
  factura (`update_buyprice`).
- La grilla toca la primera línea de cada producto que no sea obsequio; los obsequios, las líneas
  repetidas del mismo producto y las líneas libres siguen en la tabla de la pestaña Factura.
- Se agrega a las facturas desde orden también (sin línea: los productos del proveedor y los de la
  factura).

### Aplicación web: Compras → Pagar facturas de proveedor con comprobante de egreso (etapa 4a)

Botón **Pagar** (letra P) en la ficha de la factura validada con saldo: facturas pendientes del
proveedor con lo que se paga de cada una, una o varias cuentas de donde sale el dinero, fecha y
observación. `EgresosProveedorService` hace en una transacción lo que integros hace en dos pasos
(guardar y validar el egreso). Detalle y comparador: `docs/egresos-proveedor.md`,
`sql/diagnostico/comparar-egresos-proveedor.mts` (cero diferencias en 6 escenarios). Script de
permisos: `sql/2026-12-05_egresos-proveedor.sql` (INSERT en el detalle y los métodos de pago del
egreso).

La línea de banco se enlaza al egreso (`payment_egreso_libre`). **Pagos de Dolibarr (desde el
2026-12-08, convivencia con integros):** cada factura o nota crédito del egreso lleva su pago de
Dolibarr (`paiementfourn` `SPAYaamm-nnnn`, `paiementfourn_facturefourn` e `integros_paiement_rel`),
como integros, sin línea de banco propia. Así la pantalla de egresos de integros, la de pagos de
Dolibarr y los informes que restan `paiementfourn` ven lo pagado (antes una factura pagada en parte
desde erp-node aparecía allá con todo el saldo). Script: `sql/2026-12-08_egresos-pagos-dolibarr.sql`.
Los egresos hechos en erp-node antes de esta versión no tendrían pago de Dolibarr; revisado en
producción el 2026-12-08 con `sql/2026-12-08_egresos-sin-pago-dolibarr-consulta.sql`: no hay ninguno,
no hace falta completar pagos.

| Corrige integros                       | Antes                                                                                                                                                                             | erp-node                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Sobrepago                              | Solo el navegador revisaba que el valor no pasara de lo pendiente; el servidor pagaba de más y cerraba la factura.                                                                | 409 "A la factura X le faltan $…". Las facturas se bloquean por id: dos pagos a la vez de lo mismo, pasa uno (probado en el comparador). |
| Varios medios de pago                  | Todo el pago salía de la primera cuenta (`LIMIT 1` sin orden) y luego `cuadrarBancoComprobante` corregía con UPDATE o líneas sueltas; la línea de banco no coincidía con el pago. | Una línea de banco por medio, con su valor.                                                                                              |
| Banco sin cuenta contable              | El asiento omitía el banco sin aviso y quedaba descuadrado (o fallaba la partida doble).                                                                                          | 409 antes de escribir.                                                                                                                   |
| Plantilla con varias cuentas por pagar | Ponía el valor completo en cada cuenta.                                                                                                                                           | 409: contabilizar la factura antes de pagarla.                                                                                           |
| Consecutivo                            | `get_next_value` (MAX+1) sin candado ni índice único.                                                                                                                             | Bajo candado (`egresos-consecutivo`), con la fecha de hoy (igual).                                                                       |
| Pasos sueltos                          | En `fourn/paiement.php` el pago se confirmaba antes del asiento: si el asiento fallaba quedaba un pago huérfano.                                                                  | Una sola transacción.                                                                                                                    |
| `PREDEFINED_PAYMENT_MODE` vacío        | La validación tipo 1 fallaba sin mensaje (devolvía null).                                                                                                                         | No hace falta (sin pagos de Dolibarr); el tipo de la línea de banco sale de él o, si falta, LIQ/VIR.                                     |

Pagar varias facturas desde el listado (botón **Pagar a proveedor**, letra A), el descuento por
pronto pago, los egresos libres, los anticipos y las notas crédito están en las secciones de abajo.

### Aplicación web: Compras → Anular el comprobante de egreso de un pago a proveedor (etapa 4b)

Botón **Anular** en cada egreso validado de la tabla de pagos de la ficha (letra U en el más
reciente). `EgresosProveedorService.anular` hace en una transacción lo de `api_contabilidad
anularPago`: quita los pagos de Dolibarr del egreso (los que dejó integros), el dinero del banco y el
asiento; el egreso queda anulado (estado 20) y las facturas con saldo vuelven a pendiente. Con el
asiento en un periodo cerrado no lo toca: asiento y línea de banco contrarios con fecha de hoy, y
`anulado_por_reversa` en la bitácora. Egresos con anticipos, cruces, notas crédito, líneas libres o
pago en el encabezado: 409, se anulan en integros. Comparador: 5 anulaciones (dos de ellas, el egreso
148 hecho por integros y la reversa con noviembre cerrado) con cero diferencias. Script de permisos:
`sql/2026-12-05_egresos-proveedor-anular.sql` (DELETE en `bank_url`, `paiementfourn`,
`paiementfourn_facturefourn` e `integros_paiement_rel`).

| Corrige integros                      | Antes                                                                                                                                                   | erp-node                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Egresos sin pagos de Dolibarr         | Recalculaba la factura solo con `paiementfourn`: al anular un egreso hecho en erp-node (sin pago de Dolibarr) la factura seguía pagada sin ningún pago. | Lo pendiente sale de los egresos validados: la factura con saldo vuelve a pendiente.     |
| Cierre de la factura reabierta        | Dejaba `fk_user_closing` y `date_closing` en la factura que volvía a pendiente.                                                                         | Los limpia (con `close_code` y `close_note`, como `setUnpaid`).                          |
| Auditoría de la factura               | La factura cambiaba de estado sin auditoría ni evento.                                                                                                  | Auditoría y evento "modificada (Factura)" con el cambio de estado.                       |
| Enlace de la línea de banco contraria | `bank_url` tipo `anulacion_egreso` apuntaba a la lista de nómina (`/custom/nomina/liquidador_list.php`).                                                | Apunta al egreso (`egresos_form.php?id=`).                                               |
| Anular y pagar a la vez               | Sin candado: un pago y una anulación simultáneos podían calcular lo pendiente a medias.                                                                 | Bajo el candado `egresos-consecutivo`, con el egreso y las facturas bloqueados (por id). |
| Mensaje de banco conciliado           | HTML (con enlace y lista).                                                                                                                              | El mismo texto, plano (la web no pinta HTML en los errores).                             |

### Aplicación web: Compras → Descuento por pronto pago al pagar a proveedores (etapa 4c)

Columna **Descuento (antes de IVA)** en el formulario de pago. Líneas de
`integrosMovimientosDescuentoPago` (descuento, IVA y retenciones en proporción, ajuste a la cuenta
por pagar) como líneas contables del egreso; la factura no se toca. Antes de publicar: correr
`sql/2026-12-05_descuento-pronto-pago-proveedor.sql` (subcuenta 42104001 y la constante
`INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR`). Detalle y comparador: `docs/egresos-proveedor.md`.

| Corrige integros             | Antes                                                                                                                                            | erp-node                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| La factura se modificaba     | `fourn/paiement.php` le agregaba la línea `Remisse`, le bajaba `total_ht`/`total_ttc` y recalculaba retenciones: dejaba de ser la del proveedor. | La factura no se toca; el descuento queda en el egreso.           |
| Ajuste sin amarrar           | La línea de la cuenta por pagar no iba amarrada a la factura: su saldo contable no cerraba.                                                      | Amarrada (detalle = ref, `supplier_invoice`); cuenta como pagado. |
| Descuento sobre otra factura | La línea `Remisse` iba a la primera factura con monto del pago.                                                                                  | Cada factura lleva su descuento.                                  |
| Pasos sueltos                | El pago de Dolibarr se confirmaba y el egreso quedaba en borrador para validarlo aparte.                                                         | Una transacción, egreso validado.                                 |

### Aplicación web: Finanzas → Comprobantes de egreso libres (etapa 4c)

Egreso libre (tipo 3) a proveedor, cliente o empleado, registrado y validado en un paso, y su
anulación. Detalle y comparador (cero diferencias): `docs/egresos-proveedor.md`, "Egreso libre". Sin
script SQL nuevo (los permisos de 4a/4b alcanzan).

| Corrige integros                   | Antes                                                                                              | erp-node                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Descuadres pequeños                | `reconciliarResiduoRedondeo` metía hasta $2 de diferencia en la línea más grande sin avisar.       | Partida doble exacta: 409 con la diferencia.           |
| Débito y crédito en la misma línea | El servidor guardaba los dos y el asiento perdía el débito.                                        | 400: una línea lleva uno solo.                         |
| Cuenta de la línea                 | No revisaba que existiera, fuera hoja ni estuviera activa (el selector sí, el servidor no).        | 409 con el número de línea.                            |
| Banco sin cuenta contable          | El asiento omitía el banco y fallaba la partida doble.                                             | 409 antes de escribir.                                 |
| Validar dos veces                  | `validarPago` no revisaba el estado: duplicaba las líneas de banco y podía revalidar un anulado.   | Un solo paso, en una transacción.                      |
| Borrador huérfano                  | Si la validación fallaba, el egreso quedaba en borrador `(PROVn)`.                                 | No queda nada.                                         |
| Etiqueta y enlace del banco        | La etiqueta llevaba el HTML de la observación; el enlace iba a la lista de nómina, sin el tercero. | Texto plano (máx. 250); enlace al egreso y al tercero. |
| Terceros                           | La pantalla solo dejaba proveedores.                                                               | Proveedor, cliente o empleado.                         |
| Banco de una cuenta compartida     | Se pedía al validar; el banco elegido no se revisaba contra la cuenta.                             | Se pide al registrar y debe ser de esa cuenta.         |

### Aplicación web: Anticipos a proveedores (etapa 4c)

Nuevo anticipo en Comprobantes de egreso y sección "Anticipos del proveedor" en el formulario de pago.
Antes de publicar: correr `sql/2026-12-05_anticipos-proveedor.sql` (subcuenta 13300501, constante
`INTEGROS_CUENTA_ANTICIPO_EGRESO` y GRANT INSERT en `llx_integros_comprobantes_egresos_anticipos`).
Detalle y comparador: `docs/egresos-proveedor.md`, "Anticipos a proveedores".

| Corrige integros             | Antes                                                                                                         | erp-node                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Saldo del anticipo           | Contado con los pagos de Dolibarr, que no dicen qué anticipo se usó: dos en un egreso se consumían dos veces. | Con la relación de cada anticipo (egresos validados) y las notas. |
| Aplicar sin revisar          | El servidor no revisaba que el anticipo fuera del proveedor, validado ni que alcanzara su saldo.              | 409 con el saldo; anticipos bloqueados por id.                    |
| Anular un anticipo aplicado  | Se podía: la cuenta de anticipos del proveedor quedaba negativa.                                              | 409 hasta anular los egresos que lo aplicaron.                    |
| ANTICIPO-GENERADO            | Una línea a la cuenta de anticipos creaba un anticipo suelto que quedaba huérfano al anular el pago.          | No se genera: la línea se rechaza ("use Nuevo anticipo").         |
| Regla de facturas pendientes | Solo en el navegador, y contaba los anticipos con saldo como pendientes.                                      | No aplica (decisión del usuario).                                 |
| Cuenta de anticipos          | No revisaba que existiera ni fuera de movimiento.                                                             | 409 si no está en el PUC, está inactiva o tiene subcuentas.       |

### Aplicación web: Compras → Notas crédito de proveedor, etapa 1 (borrador)

- **Nota crédito** (D) en la ficha de una factura de compra validada o pagada: por línea, cuánto
  acreditar (propone lo que queda: la factura menos sus otras notas); con todo en 0 queda vacía.
- **Nueva nota crédito** (R) en el listado: sin factura de origen, con el proveedor; queda vacía.
- Las líneas de la nota en borrador se agregan, cambian y quitan en su tabla (el precio se escribe en
  positivo y se guarda negativo, como Dolibarr); la grilla por línea es solo de facturas.
- Sin script SQL ni permisos nuevos. Validar la nota (consecutivo SA, asiento con la plantilla de
  nota crédito) es la etapa 2; hasta entonces se valida en Dolibarr.
- Comparador `sql/diagnostico/comparar-notas-credito-proveedor.mts` (factura de mercaboy con
  retefuente, 8 líneas): cero diferencias.

Decisiones del usuario (2026-12-06): la nota sin factura de origen se permite; no mueve inventario;
no se porta "convertir en descuento"; el cruce sin dinero (anular una factura con nota) será un
comprobante de egreso de cruce por $0 con su asiento, no pagos de Dolibarr.

| Corrige integros                     | Antes                                                                                                              | erp-node                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Acreditar de más                     | "Crear nota crédito" copiaba la factura completa aunque ya tuviera notas: varias notas sumaban más que la factura. | Por producto (o línea libre) no más de lo que queda, y en total no más que su base. |
| Lo ya acreditado                     | Solo "Anular" lo contaba, y solo con las notas validadas.                                                          | Cuentan también las notas en borrador (no las abandonadas).                         |
| Factura de origen                    | El servidor no revisaba que fuera una factura de compra validada del mismo proveedor.                              | 409 si no lo es; el documento soporte (nota de ajuste DIAN) sigue en Dolibarr.      |
| Precio ajustado al TTC entero        | En la nota, el ajuste guardaba la línea en positivo: restaba a la nota en vez de sumar.                            | La línea queda negativa.                                                            |
| Multimoneda de las líneas copiadas   | `multicurrency_subprice` y los totales en multimoneda quedaban positivos (y así la cabecera).                      | Negados como el resto.                                                              |
| Impuestos adicionales de la cabecera | Con las líneas copiadas, la cabecera no sumaba sus impuestos adicionales negados.                                  | Los suma.                                                                           |
| Retenciones con línea libre          | (ya documentado en facturas) no se recalculaban al agregar una línea libre.                                        | Se recalculan.                                                                      |

Retenciones de la nota (tipo de documento 5, como integros): con factura de origen se practica cada
retención que la factura practicó (aunque la nota no llegue a la base mínima); sin origen, el valor
absoluto contra la base mínima. Los valores quedan negativos y el total neto también.

Validar, anular una factura con su cruce, aplicar la nota en el egreso y anular la nota están en las
etapas siguientes; la nota de ajuste del documento soporte, en DS5.

### Aplicación web: Compras → Notas crédito de proveedor, etapa 2 (validar)

- **Validar** (V) en la ficha de la nota crédito en borrador: consecutivo `SA` (cactus), IVA de las
  líneas contra la plantilla de nota crédito (tipo de documento 5), datos del tercero, periodo
  cerrado con `credit_note_supplier`, retenciones como nota crédito y el asiento
  `credit_note_supplier` (la plantilla tipo 5 decide débito y crédito; diario AC), todo en una
  transacción.
- Sin script SQL ni permisos nuevos (los de validar facturas).
- Comparador `sql/diagnostico/comparar-validar-nota-credito-proveedor.mts` (nota con las 8 líneas de
  una factura con retefuente, nota sin origen, sin líneas, con línea libre y una que pasa el tope):
  cero diferencias; asiento idéntico.
- Responden 409 y se validan en Dolibarr: la nota creada con "Anular" de integros y la de una factura
  abandonada (integros las cruza con la factura al validar: etapa 3), y la nota de ajuste del
  documento soporte.

| Corrige integros            | Antes                                                                                                              | erp-node                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| EWM y Precios               | Los triggers no miraban el tipo: la nota entraba a la bodega inicial de EWM y proponía precios.                    | La nota no es un ingreso de mercancía ni una compra: nada.      |
| Validar más de lo facturado | Se validaba una nota aunque la factura ya estuviera acreditada (y el asiento se sumaba).                           | 409: no pasa lo que queda por acreditar (contra las validadas). |
| Línea libre                 | El asiento omitía las líneas sin producto (`JOIN product`): fallaba por partida doble o "no cuenta con productos". | Mensaje claro: la línea no tiene plantilla contable.            |

### Aplicación web: Compras → Notas crédito de proveedor, etapa 3 (anular con nota y cruce)

- **Anular con nota crédito** (X) en la ficha de una factura de compra validada o pagada ("Anular" de
  integros, `integrosAnularFacturaFourn`): crea la nota en borrador por lo que falta devolver (todas
  las líneas menos lo de sus otras notas), con ref. `NC-<ref. del proveedor>-<id>` (con un sello de
  fecha y hora si ya hubo otra), fecha de hoy, la condición, el modo, la cuenta, el proyecto y el
  almacén de la factura, vinculada como nota de anulación (`integros_anulacion`) y anotada al inicio
  de la nota privada de la factura. Se abre la nota para revisarla y validarla.
- Al **validar la nota de anulación**, después del commit, se cruza con su factura por lo menor entre
  la nota y lo pendiente de la factura (`integrosAnulacionNCCruzar`). Si la factura ya no tiene
  saldo, la nota queda como saldo a favor; si el cruce falla, la nota queda validada y se avisa (como
  integros).
- El cruce es un **comprobante de egreso por $0** (decisión del usuario): la factura y la nota en su
  detalle, sin bancos, y su asiento (la cuenta por pagar de la factura al débito y la de la nota al
  crédito). Las dos quedan pagadas. Se anula como cualquier egreso de pago y las dos se reabren.
- El pago a proveedor (`POST .../facturas/pago`) acepta notas crédito en `facturas`: restan del
  valor, no pasan su saldo y quedan pagadas al aplicarse del todo (pantalla: etapa 4).
- Sin script SQL ni permisos nuevos.
- Comparador `sql/diagnostico/comparar-anular-con-nota-proveedor.mts` (anular SI2610-0020 por el
  total y SI2611-0002 con 2 unidades ya devueltas, validar y cruzar, anular con la nota en borrador y
  ya anulada del todo): cero diferencias en facturas, notas, líneas, vínculos y asientos.

| Corrige integros             | Antes                                                                                                                                         | erp-node                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Cruce sin asiento            | Dos pagos de Dolibarr (`paiementfourn`, −monto a la nota y +monto a la factura) sin asiento: el saldo por documento amarrado quedaba abierto. | Comprobante de egreso por $0 con su asiento amarrado a la factura y a la nota. |
| Lo ya devuelto               | Solo contaba las notas validadas.                                                                                                             | Cuentan también las notas en borrador.                                         |
| CIIU de la nota de anulación | Vacío: el reteICA se liquidaba con el CIIU principal del proveedor.                                                                           | Hereda el de la factura.                                                       |
| Nota aplicada de más         | El egreso no revisaba que la nota alcanzara ni que las notas no pasaran las facturas.                                                         | 409 si pasa su saldo; 400 si las notas pasan las facturas.                     |

La nota de ajuste del documento soporte está en DS5. La nota de una factura abandonada sigue en
Dolibarr por decisión del usuario (2026-12-06): solo la produce el "Anular" viejo de integros
(confirm_canceled de una factura de compra), que erp-node no porta; mercaboy no tiene ninguna.

### Aplicación web: Compras → Notas crédito de proveedor, etapa 4 (aplicarlas en el pago)

- El formulario de pago (ficha de la factura y "Pagar a proveedor") muestra **Notas crédito del
  proveedor** (C) con su factura de origen y su saldo: se escribe cuánto aplicar o **Usar** (lo que
  alcance para lo que falta). Restan de lo que sale de los bancos, igual que los anticipos; si cubren
  todo, no sale dinero.
- `GET .../pago/opciones` devuelve `notas` (validadas, sin aplicar del todo).
- Anular un egreso con notas las deja otra vez con saldo (y pendientes si estaban aplicadas del
  todo), como las facturas.
- Comparador `sql/diagnostico/comparar-notas-en-egreso-proveedor.mts` (una nota aplicada en dos
  pagos y la anulación del primero): cero diferencias en el egreso, su detalle, el asiento, el
  banco y el estado de la factura y la nota. Integros además crea pagos de Dolibarr al validar
  (erp-node no, decisión 2026-12-04).

### Aplicación web: Compras → Notas crédito de proveedor, etapa 5 (anular la nota)

- **Anular nota crédito** (X) en la ficha de una nota validada o aplicada (`confirm_canceled` de
  integros con una nota): pide el motivo (mal proveedor u otro) y un comentario.
- No se anula si un comprobante de egreso activo la aplica: el intento queda al inicio de su nota
  privada (con su auditoría) y responde 409. Tampoco la que reversa una factura anulada, la de un mes
  cerrado ni si hoy está cerrado.
- Al anular: desvincula los pagos de Dolibarr que tenga (cruces de integros), registra el asiento
  contrario con fecha de hoy (como factura y como nota crédito), deja el contexto al inicio de la
  nota privada y la marca abandonada con su motivo, con el evento "Factura … cancelada" y la
  auditoría. Todo en una transacción.
- Sin script SQL ni permisos nuevos (los de anular egresos).
- Comparador `sql/diagnostico/comparar-anular-nota-credito-proveedor.mts`: cero diferencias en
  notas, asientos, eventos y auditoría.

| Corrige integros    | Antes                                                                                           | erp-node                                      |
| ------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Anular dos veces    | No revisaba el estado: una nota ya anulada se volvía a anular y duplicaba el asiento contrario. | 409: solo notas validadas o aplicadas.        |
| Egresos y anulación | Revisaba los egresos antes de abrir la transacción.                                             | Se revisan otra vez dentro de la transacción. |

### Aplicación web: Compras → Abandonar y reabrir una factura de proveedor

- **Abandonar** (B) en la ficha de una factura de compra validada sin pagar ("Abandonar" de integros,
  `integrosAbandonarFacturaFourn`): pide el motivo; no se puede con pagos, egresos activos, notas
  crédito (que no estén anuladas), documento soporte ni con su mes cerrado (los motivos de integros,
  todos en un mensaje). La pasa a borrador (evento "volver al estado de borrador"), borra su asiento,
  la deja abandonada con su motivo (evento "cancelada" y auditoría) y lo anota en la nota privada.
- **Reabrir** (E) la abandonada (`integrosReabrirFacturaFourn`): elimina la nota de anulación que
  siga en borrador, la pasa a borrador sin asiento ni motivo y la valida de nuevo con la validación
  de erp-node (mismo consecutivo, triggers, retenciones y asiento "Reapertura de factura de
  proveedor"), con su nota privada y auditoría. No si la reemplazó otra factura, si es documento
  soporte o si una nota validada ya la reversa.
- Con stock al validar la factura o el módulo de contabilidad de Dolibarr responden 409 y se hacen en
  Dolibarr (mercaboy no usa ninguno). Sin script SQL ni permisos nuevos.
- Comparador `sql/diagnostico/comparar-abandonar-factura-proveedor.mts` (abandonar, con nota, con
  noviembre cerrado, una nota, reabrir y reabrir otra vez): cero diferencias; borra sus copias al
  terminar.

### Aplicación web: Compras → Compras sugeridas, etapa 3a (configuración de la grilla)

- Engranaje (G) junto a la fuente del precio, para quien crea órdenes de compra o administradores:
  la fuente del precio de compra (`INTEGROS_COMPRAS_SUGERIDAS_PRECIO`, con la descripción de cada
  opción) y si el precio negociado se escribe con IVA (`INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA`),
  para todos los usuarios de la empresa (`POST /api/web/compras/sugeridas/configuracion`). Cambiar el
  IVA del negociado borra los precios ya escritos, como integros.
- Auditoría `compras_sugeridas_config` (pestaña precio) como integros, solo si algo cambió.
- Sin script SQL (erp_node ya puede escribir `llx_const` y la auditoría). Sonda
  `sql/diagnostico/probar-configuracion-sugeridas.mts` con los permisos de producción: bien.
- Siguen en integros (etapas 3b-3d): editar las fórmulas por proveedor, el historial de análisis y
  el Excel por proveedor.

### Aplicación web: Compras → Compras sugeridas, etapa 3d (Excel por proveedor)

- **Excel por proveedor** (L): diálogo para elegir hasta 20 proveedores (con precios de proveedor) y
  descargar `analisis_compras_AAAAMMDD.xlsx` con una hoja por proveedor
  (`POST /api/web/compras/sugeridas/excel`). Cada hoja: fecha y proveedor, la fórmula y su cálculo,
  los grupos "ANÁLISIS …" y "PRECIOS", y por producto ítem, nombre, rotación mensual, promedio del
  período, proyección, inventario, **en camino**, pedido, costo, venta y margen; filas amarillas en
  quiebre o crítico, grises sin historia; margen en rojo bajo 5 % y en verde desde 15 %; total.
- Los productos son los de la grilla cuyo mejor precio es de ese proveedor, con los mismos
  parámetros (período, fechas, almacenes, categorías, solo pendientes); no aplica los filtros de
  columna. El cálculo ahora devuelve la **proyección** (lo que se quiere tener), y en cada fila
  Proyección − Inventario − En camino = Pedido (salvo al sumar varias sedes, donde el sobrante de
  una no compensa el faltante de otra).
- El generador de Excel compartido (`libs/shared/src/archivos/xlsx.ts`) admite ahora estilos a la
  medida (fondo, color, negrita, tamaño, formatos `#,##0`, `#,##0.00` y `0.00%`, alineación, borde)
  y combinar rangos de columnas; los estilos fijos de los demás informes no cambian.
- Sin script SQL. Probado: `sql/diagnostico/probar-excel-sugeridas.mts` (solo lectura) genera el
  libro y PhpSpreadsheet lo lee con sus estilos; el comparador del cálculo revisa la proyección.

| Corrige integros | Antes                                                                                              | erp-node                                     |
| ---------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Cálculo          | Siempre el global: ignoraba almacenes, "solo pendientes" y lo que viene en camino.                 | El de la grilla, con la columna "En camino". |
| Proyección       | `ceil(CEIL(rotación) × factor)` y sin fórmula el stock sugerido: Proyección − Inventario ≠ Pedido. | La misma del pedido: cuadra.                 |
| Decimales        | Cortaba los decimales (`(int)`).                                                                   | Los conserva.                                |
| Proveedores      | Máximo 5; aceptaba cualquier id.                                                                   | Hasta 20, con precios de proveedor.          |
| Encabezados      | Texto rotado 90°.                                                                                  | Horizontal, ajustado (decisión del usuario). |

### Aplicación web: Compras → Compras sugeridas, etapa 3c (historial de análisis)

- **Guardar análisis** (N): pide notas opcionales y recalcula en el servidor lo que muestra la
  grilla, con todos sus filtros (también los de columna), en `llx_informes_compras_historial`:
  conteos por urgencia y el detalle de cada producto (las claves de integros más en camino, almacén
  y proveedor), con los filtros con que se calculó.
- **Historial** (I): panel con los análisis, del más reciente (busca por notas o usuario), y su
  detalle: filtros, conteos y productos (busca y "solo pendientes"). Los guardados por integros se
  ven sin filtros. **Eliminar** (X) solo quien lo guardó o un administrador.
- Auditoría `compras_sugeridas_historial` como integros al guardar y al eliminar.
- Rutas: `GET|POST /api/web/compras/sugeridas/historial`, `GET|DELETE …/historial/:id`.
- **Requiere `sql/2026-12-06_compras-sugeridas-historial.sql`** (GRANT INSERT, DELETE en
  `llx_informes_compras_historial`).
- Comparador `sql/diagnostico/comparar-historial-sugeridas.mts` (semanal con notas, mensual solo
  pendientes, quincenal con categoría; guardar y eliminar): cero diferencias en la fila, el detalle y
  la auditoría (la sugerencia resta lo que viene en camino, como la grilla).

| Corrige integros | Antes                                                                     | erp-node                                        |
| ---------------- | ------------------------------------------------------------------------- | ----------------------------------------------- |
| Ver el detalle   | Se guardaba y ninguna pantalla lo mostraba.                               | Panel con filtros y productos.                  |
| Reproducir       | No guardaba almacenes, categorías ni "solo pendientes".                   | Los guarda en el detalle (misma tabla).         |
| Eliminar         | Cualquiera borraba el análisis de otro; listar y borrar sin permisos.     | Quien lo guardó o un administrador.             |
| Proveedor        | Guardaba el proveedor elegido para la orden, que no filtraba el análisis. | Vacío ("Todos"): la grilla no filtra proveedor. |
| Hora             | `tms` con la hora UTC del MySQL; la pantalla la mostraba 5 horas corrida. | Hora local (los de integros quedan en UTC).     |
| Avisos           | "¡Análisis guardado!" aunque la API fallara.                              | Muestra el error.                               |

Pendiente: no hay columna de empresa en la tabla (mercaboy tiene una sola).

**Órdenes creadas (2026-12-08):** la pestaña "Historial de órdenes" de integros
(`listHistorialOrdenes`) es el botón **Órdenes creadas** (O) de Compras sugeridas: grilla del
servidor con cada orden creada desde la grilla (proveedor, almacén, período, productos) y su
referencia, estado y total actuales; clic o Enter abre la orden. `POST
/api/web/compras/sugeridas/ordenes-creadas/consulta` (`fournisseur.commande.lire`). Lee
`llx_integros_compras_ordenes_historial`, que erp-node ya escribía al crear las órdenes: sin SQL.
Corrige integros: no filtraba la empresa ni el alcance del usuario; aquí, las reglas del listado de
órdenes (comercial y almacenes). La fecha se guarda en hora local (integros y erp-node hasta ahora
dejaban el `CURRENT_TIMESTAMP` de MySQL, en UTC: las filas anteriores quedan cinco horas adelante).

### Aplicación web: Compras → Compras sugeridas, etapa 3b (fórmulas por proveedor)

- Botón **Fórmulas** (F) en Compras sugeridas: panel con los proveedores que tienen precios de
  proveedor, cuántos productos y su fórmula de pedido. Cambiar la de una fila la guarda; "Aplicar a
  los elegidos" (E, T elige todos) la pone en varios. La grilla se recalcula.
- Los 4 códigos de integros (la tabla `llx_informes_proveedor_formula` se comparte mientras
  convivan), con etiquetas que dicen el factor: mensual (×1), mes y medio (×1,5), 3 semanas
  (×0,75) y 2,5 semanas (×0,625). La auditoría usa las etiquetas de integros, una fila por
  proveedor (`compras_sugeridas_config`, pestaña formulas).
- **Requiere `sql/2026-12-06_compras-sugeridas-formulas.sql`** (GRANT INSERT, UPDATE, DELETE en
  `llx_informes_proveedor_formula`).
- Comparadores: `comparar-formulas-sugeridas.mts` (guardar, cambiar, varios, quitar, sin cambio y un
  cliente) y el cálculo con las 4 fórmulas sembradas en `comparar-compras-sugeridas.mts`: cero
  diferencias. Ese comparador ahora le da a erp-node el reloj del MySQL (integros calcula "hoy" en
  UTC) y vacía las líneas marcadas en productos de su copia.

| Corrige integros | Antes                                                                    | erp-node                                          |
| ---------------- | ------------------------------------------------------------------------ | ------------------------------------------------- |
| Permisos         | `saveFormula` no revisaba permisos.                                      | Quien crea órdenes de compra o un administrador.  |
| Tercero          | Guardaba la fórmula de cualquier id (un cliente, uno que no existe).     | 409 si no es un proveedor de la empresa.          |
| Empresa          | `getFormulas` no filtraba por empresa.                                   | Solo los de la empresa.                           |
| Etiquetas        | "Mensual (×1)" con código `x30`; "Semanal (×3 sem)" sin decir el factor. | Etiquetas con los meses de rotación que se piden. |

### Aplicación web: Compras → Documento soporte (cuenta de cobro), etapas DS1 a DS6

Se porta **apagado**: solo se usa con una resolución de documento soporte activa y vigente
(mercaboy no tiene, no está habilitada). La marca sigue siendo el extrafield `cuenta_cobro`.

- **DS1, consecutivo** (`DocumentoSoporteService`, getNextRefCC): prefijo + (último usado + 1),
  desde el "desde" de la resolución y nunca más allá del "hasta". Comparador
  `comparar-ref-documento-soporte.mts`: cero diferencias (8 casos).
- **DS2, JSON DIAN** (`facturacion/documento-soporte-json.ts`): port de
  `sp_pos_dian_armar_json_cuenta_cobro_interna` y `_nc_` con las mismas expresiones SQL.
  Comparador `comparar-json-documento-soporte.mts` contra los procedimientos: 43 documentos ×
  (regenerar y reusar), transacción DIAN y consecutivo de la resolución: cero diferencias.
- **DS3, validar**: botón Validar en el borrador marcado; diálogo con las resoluciones vigentes y la
  ref que dará cada una (V valida). Retenciones y asiento con el tipo de documento 3; al confirmar
  arma el JSON y queda "sin enviar" para la cola de la DIAN. Comparador
  `comparar-validar-documento-soporte.mts` contra la ficha de integros (5 documentos, dos
  resoluciones, una agotada, un responsable de IVA): cero diferencias. Mercaboy no tiene plantillas
  tipo 3 con IVA: el comparador copia las de compra como tipo 3 en sus copias.
- **DS4, enviar a la DIAN** (`EnvioDocumentoSoporteService`, `POST /web/compras/facturas/:id/enviar-dian`,
  botón "Enviar a la DIAN", atajo T): si nunca se armó o la DIAN lo rechazó, arma el JSON de nuevo
  (resolución de su consecutivo, hora de Bogotá) y lo envía ya por la cola de la DIAN
  (`ColaDianService.enviarSoporte`, endpoint `enviofacturaDs`). Con la cola encendida, también sale
  solo pasado el minuto de gracia. Sonda `probar-envio-documento-soporte.mts` con facturador falso:
  aceptado, ya aceptado, rechazado y reenviado, por la cola, botón y cola a la vez (sale una sola
  vez) y sin JSON. No requiere script nuevo (usa los de envío y cola DIAN).
- Nota: la cola recorre las tablas en orden (facturas, POS, cuentas de cobro) hasta 20 por vuelta;
  con muchos pendientes de venta, el documento soporte espera a las vueltas siguientes (el botón no).
- **DS5, nota de ajuste**: botón "Nota de ajuste" (D) en el documento soporte validado; la nota
  hereda la marca `cuenta_cobro` y se ve como tipo "Nota de ajuste (DS)" (aparte de la nota
  crédito). Al validarla se elige la resolución de notas (`facturacione_config_creditnote_cuenta_cobro`),
  retenciones e IVA con el tipo 5, asiento `credit_note_supplier` con el tipo 12 y JSON con
  `sp_pos_dian_armar_json_nc_cuenta_cobro_interna` (port); se envía con "Enviar a la DIAN" como el
  documento soporte. "Anular con nota crédito" sigue bloqueado para el documento soporte y la nota
  de ajuste no se anula desde erp-node. Comparador `comparar-validar-nota-ajuste.mts` contra la
  ficha de integros (3 notas, una sin plantillas tipo 12 en erp-node): cero diferencias, salvo la
  esperada de EWM (integros registra la nota en la bodega inicial). Sin script SQL nuevo.
- **DS6, PDF y correo**: botón "PDF" (F) en el documento soporte y en su nota de ajuste
  (`GET /web/compras/facturas/:id/pdf-soporte`, diseño de `pdf_wapp_documento_soporte`: título,
  número, CUDS con enlace a la DIAN, autorización de la resolución, QR, emisor y proveedor, líneas,
  totales y pie), en cualquier estado (en borrador dice "No validado"), sin guardarlo. Botón "Correo"
  (C) en el validado: diálogo con el correo del proveedor, asunto y mensaje; sale con el PDF adjunto
  por la configuración de correo de Dolibarr y deja el evento `AC_BILL_SUPPLIER_SENTBYMAIL` (con la
  agenda activa). Sonda `probar-pdf-documento-soporte.mts` (facturador y SMTP falsos): aprobada. Sin
  script SQL nuevo.
- **Requiere `sql/2026-12-06_documento-soporte.sql`** (INSERT/UPDATE en la transacción DIAN de
  cuentas de cobro y en `llx_facturacione_resolucion_cuenta_cobro_dian`, el registro de depuración y
  las funciones `fn_dian_*`, `getDVCompat`, `fn_dolibarr_decrypt` y `fn_pais_nombre_es`).

| Corrige integros           | Antes                                                                                                                  | erp-node                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Resolución del JSON        | El procedimiento la buscaba por el prefijo de la ref (o tomaba cualquiera activa).                                     | La que se eligió al numerar (por id).                                                                                           |
| Hora de emisión            | `NOW()` de MySQL (UTC) con "-05:00" pegado: de 7 p. m. a medianoche, fecha y hora de mañana.                           | Hora de Bogotá; "hoy" de la vigencia de la resolución también.                                                                  |
| Consecutivo                | Sin candado: dos validaciones a la vez podían tomar el mismo número; `LIKE` mezclaba prefijos (DS, DSE).               | Con el candado de la numeración de compras; solo refs del prefijo seguido de dígitos, de la empresa.                            |
| Usuario del consecutivo    | `fk_user` quedaba en 0.                                                                                                | El usuario que valida.                                                                                                          |
| Registro de depuración     | Guardaba el PIN, el código de seguridad y la clave del certificado.                                                    | Ocultos.                                                                                                                        |
| JSON que falla             | Deshacía toda la validación.                                                                                           | Va después de confirmar; si falla, el documento queda validado y se avisa (se arma de nuevo al enviar).                         |
| Proveedor                  | Cualquier proveedor.                                                                                                   | Solo no obligados a facturar (no responsable de IVA, régimen simple, del exterior); un administrador puede validarlo con aviso. |
| Envío manual y cola        | El botón de la ficha y el envío automático podían mandar el mismo documento dos veces.                                 | Comparten el candado del documento: si la cola lo está enviando, el botón avisa y no lo repite.                                 |
| Ya aceptado                | Se podía rearmar y reenviar (la DIAN respondía "documento procesado anteriormente").                                   | No se rearma ni se reenvía.                                                                                                     |
| Marca de la nota de ajuste | Se marcaba a mano en el formulario: sin marcarla quedaba como nota crédito de compra (sin DIAN, asiento tipo 5).       | La nota de un documento soporte hereda la marca; una nota crédito corriente no puede corregir un documento soporte.             |
| Plantilla tipo 12          | Sin cuentas de nota de ajuste en la plantilla, la validación fallaba.                                                  | Usa las de nota crédito (tipo 5) y avisa qué plantillas configurar (decisión del usuario).                                      |
| Origen no aceptado         | Validaba la nota de ajuste de un documento soporte que la DIAN no había aceptado, sin avisar.                          | Valida y avisa: la DIAN la rechazará hasta que acepte el documento soporte.                                                     |
| PDF de la nota de ajuste   | Se titulaba "Nota Crédito", mostraba el CUDS del documento soporte y buscaba la "factura asociada" entre las de venta. | "Nota de ajuste del documento soporte" con su propio CUDS, el documento soporte que corrige y su CUDS.                          |
| Totales del PDF            | Mostraba el total ya sin retenciones debajo del IVA: no cuadraba con el subtotal.                                      | Las retenciones van en renglones aparte y el total a pagar cuadra.                                                              |

### Aplicación web: todas las tablas con la grilla Syncfusion

Pedido del 2026-12-07: toda tabla de la aplicación es una grilla `ejs-grid` con el paquete completo
(vista guardable `erpVistaGrilla`, barra con columnas, exportar y restablecer, filtro por columna,
orden, paginación, flechas y Enter, montos a la derecha). Ya no queda ningún `<table>` en
`apps/web`; el gráfico del tablero conserva una tabla accesible solo para lectores de pantalla y los
resúmenes de etiqueta y valor pasaron a listas `dl`.

Cambios que se notan:

| Pantalla                                | Antes                                       | Ahora                                                                        |
| --------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------- |
| Compras sugeridas › fórmulas            | Letra T                                     | Letra O (T es de la vista de la grilla).                                     |
| Factura de proveedor › Elegir productos | Letra F                                     | Letra E (F es filtrar la grilla).                                            |
| Historial de compras sugeridas          | Detalle cortado en 300 filas                | Detalle paginado, sin tope.                                                  |
| Tarifas de pasarelas (POS)              | Enter guardaba                              | Enter navega la grilla; guardar con Ctrl+S o A. Letras nuevas N, A, X, W, B. |
| Bancos › ficha de cuenta                | Filtro de fechas aparte                     | Paginación en el servidor; la fecha se filtra en su columna.                 |
| Categorías › elementos                  | Lista completa                              | Paginación en el servidor; B busca, Q quita la búsqueda.                     |
| Promociones › productos                 | —                                           | Letras B (buscar) y Q (quitar).                                              |
| Stock › nuevo traslado                  | —                                           | Letra A (agregar).                                                           |
| Costos de factura, resoluciones         | Formulario de edición dentro de la tabla    | Formulario encima de la grilla.                                              |
| Ficha de factura de venta               | Registrar pago a medio llenar se conservaba | Se limpia al cambiar de pestaña (las pestañas se cargan al abrirlas).        |
| Notas contables › editor                | Tabla de movimientos                        | Grilla editable: flechas arriba/abajo dentro de las casillas.                |

Pendiente: la grilla principal de la toma física aún no guarda la vista (los diálogos de Compras ya
abren como panel lateral, 04c74fe); con varias grillas en una pantalla, las letras F/G/C/T son de la primera.

### Aplicación web: Contabilidad → Retenciones que me practicaron, fase 2b

Pedido del 2026-12-07: ajuste de diferencias, cargue de certificados desde Excel y solicitudes por
correo, que hasta ahora solo estaban en integros. La liquidación de tarjetas sigue en integros
(fase 2c): necesita notas con movimiento bancario, que la web todavía no registra, y mercaboy no la
usa (`INTEGROS_RET_TARJETAS` sin definir).

Letras nuevas:

| Dónde                      | Letras                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Barra de retenciones       | X cargar Excel; S pedir certificados (cuando se active).                                                                       |
| Panel de una fila          | J ajustar la diferencia.                                                                                                       |
| Ajuste                     | R cuenta, S sube / B baja lo registrado, V valor, C contrapartida, E tercero, F fecha, O nota, G o Ctrl+S generar, X cancelar. |
| Cargar Excel               | A elegir archivo, P plantilla, G o Ctrl+S guardar.                                                                             |
| Pedir certificados, paso 1 | T marcar todas, L ninguna, V revisar los correos; ↑/↓ y espacio en «Pedir».                                                    |
| Pedir certificados, paso 2 | R remitente, U asunto, M mensaje, B volver, E o Ctrl+S enviar; ↑/↓ y Enter en «Correo».                                        |

Corrige integros:

- **Ajuste**: bajo el candado del consecutivo de notas; montos exactos; la fecha debe caer en el
  periodo de la fila (si no, el ajuste quedaba en otra fila); el saldo inicial no se ajusta; la
  contrapartida debe ser auxiliar, activa y no de un banco (la web aún no registra el movimiento
  bancario); la cuenta de retención tampoco puede ser de un banco (en mercaboy el grupo de ICA
  incluye cuentas de ahorro); en ICA la cuenta debe ser del municipio de la fila; los terceros
  deben existir; se revisa el periodo cerrado antes de escribir.
- **Cargue**: base y fechas inválidas son error de la fila (integros las guardaba en cero o
  vacías); los repetidos se vuelven a mirar dentro de la transacción, bajo candado, para que dos
  cargues simultáneos no dupliquen certificados.
- **Solicitudes**: totales exactos; el correo escrito a mano se valida; «mi correo» sin correo
  válido da un error claro en lugar de enviar sin remitente; el correo sale fuera de la
  transacción y luego se registra.

Las solicitudes necesitan `sql/2026-12-07_retenciones-solicitudes.sql` (GRANT INSERT en
`llx_integros_ret_solicitud`).

### Aplicación web: Notas contables con movimiento de banco (retenciones fase 2c-1)

Pedido del 2026-12-07 (base de la liquidación de tarjetas): las notas contables de la web ya pueden
mover cuentas de bancos, como integros (lib/nota_contable_banco.lib.php). Al validar, cada línea en
la cuenta contable de un banco conciliable (`rappro = 1`, abierto) deja su movimiento en
`llx_bank` (num_chq = ref, tipo EFE) enlazado a la nota (`nota_contable`) y al tercero. Modificar y
anular los borran; con el asiento en un mes cerrado, anular deja el movimiento contrario de hoy
(`anulacion_nota`); si alguno está conciliado no se puede modificar ni anular. Si varios bancos
comparten la cuenta (en mercaboy, 11050501: CREDIBANCO y Efectivo), la línea dice cuál
(`fk_bank_account`): en el editor aparece la lista bajo la cuenta. El ajuste de retenciones acepta
ahora una contrapartida bancaria (letra K para el banco cuando la cuenta es compartida).

Comparado con integros en copias (`sql/diagnostico/comparar-notas-banco.mts`): validar, modificar,
revalidar y anular dejan los mismos movimientos y enlaces; la cuenta compartida sin banco la
rechazan los dos (erp-node desde el borrador). Sin permisos nuevos (erp_node ya tenía INSERT y
DELETE en `llx_bank` y `llx_bank_url`).

### Aplicación web: Retenciones de tarjetas (retenciones fase 2c-2)

Pedido del 2026-12-07: la pestaña Tarjetas de Retenciones que me practicaron (api_retencionestarjetas
de integros) pasa a la web. Se enciende con la casilla «Retenciones de tarjetas» (J) de la
configuración de la consolidación (INTEGROS_RET_TARJETAS, la misma constante de integros). Cada red
o banco tiene su tercero (agente retenedor), el banco donde abona, la cuenta puente (y su banco o
caja si la comparten varios) y las cuentas de comisión, IVA de la comisión, retefuente, ReteIVA y
ReteICA. La liquidación (Excel o CSV) se mapea por columnas una vez por red (la red lo recuerda por
el texto del encabezado), se revisa y genera una nota contable validada por mes o por día
(`tipo_nota = liquidacion_tarjetas`): débito al banco (neto, con su movimiento de banco), comisión,
IVA y retenciones, y crédito a la puente (bruto). Las PDF se guardan como pendientes. El historial
del año permite anular (anula las notas) o descartar la pendiente. Archivos en
`documents/integros/retenciones_tarjetas/<id>` como integros.

Correcciones frente a integros (con test):

- Montos exactos (integros redondeaba floats). Si el archivo trae el neto y bruto − descuentos
  difiere hasta en $1, la diferencia va a la comisión para que la nota cuadre (integros la dejaba
  descuadrada en ese peso); sin cuenta de comisión, o si la comisión quedaría negativa, la fila queda
  en error.
- El cargue va bajo el candado de las notas, con la red bloqueada, y la revisión de «ya se cargó» se
  repite dentro de la transacción (dos cargues simultáneos del mismo archivo duplicaban las notas).
- Una cuenta puente que comparten varios bancos exige elegir el banco o caja al guardar la red
  (integros guardaba la red y la nota fallaba al validar).
- El municipio de ReteICA debe existir; las fechas de una pendiente deben ser reales y en orden; el
  tipo de archivo de una pendiente se revisa por su contenido.
- El archivo se guarda después del commit (nada externo dentro de la transacción). Si falla, las
  notas quedan, el cargue queda sin archivo y se avisa; una pendiente sin archivo se descarta.

Comparado con integros en copias (`sql/diagnostico/comparar-tarjetas.mts`, erp-node con el usuario
limitado): red, lectura y mapeo sugerido, revisión (filas, notas y totales), generación (cargue,
notas, líneas, asiento y movimientos de banco), aviso y 409 de repetida, pendiente, historial,
anular y eliminar la red con cargues (queda inactiva): todo idéntico. Permisos nuevos en
`sql/2026-12-07_retenciones-tarjetas.sql` (INSERT, UPDATE y DELETE en `llx_integros_ret_tarjeta_red`;
INSERT y UPDATE en `llx_integros_ret_tarjeta_cargue`). La numeración de notas por tipo
(INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO) aún no la maneja la web: con ella activa se carga en
integros.

Letras: en la pestaña, A año, R nueva red, P guardar pendiente, L cargar liquidación. Panel de la
red: N nombre, E tercero, B banco donde abona, U cuenta puente, J su banco o caja, C comisión, I IVA
de la comisión, F retefuente, V ReteIVA, K ReteICA, M municipio, Q notas por mes o día, O activa,
G o Ctrl+S guardar, X eliminar. Panel de la liquidación: R red, O archivo; columnas F fecha,
B bruto, C comisión, I IVA de la comisión, E retefuente, W ReteIVA, K ReteICA, Y IVA de las ventas,
N neto, U referencia; V revisar, T nota, Z cargarla aunque parezca repetida, G o Ctrl+S generar.
Pendiente: R red, O archivo, D desde, H hasta, T nota, G guardar. Detalle: X anular o descartar.

### Aplicación web: fichas de factura de venta y de compra (pestañas y grillas)

Pedido del 2026-12-07. Cambios que se notan:

| Pantalla                      | Antes                                                 | Ahora                                                                                                 |
| ----------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Ficha de factura de venta     | Pestañas en una fila propia bajo la cabecera          | Pestañas dentro de la cabecera (como en compras); el contenido ocupa el resto del alto y se desplaza. |
| Fichas de venta y de compra   | Documentos relacionados en una lista                  | Grilla con barra, filtros por columna, exportar y vista; doble clic o Ctrl+Enter abren el documento.  |
| Fichas de venta y de compra   | —                                                     | Doble clic o Ctrl+Enter en una línea abre el producto; en un movimiento contable (venta), el tercero. |
| Ficha de factura de compra    | Líneas sin paginar                                    | Paginan desde 50 líneas.                                                                              |
| Ventana /v/facturas-proveedor | Grillas sin estilos de Syncfusion (aviso de licencia) | Corregido: la ficha carga Syncfusion y la directiva de vista lo hace como respaldo.                   |

### Aplicación web: Ventas → Recibos de caja desde la ficha de la factura

Pedido del 2026-12-07. Pestaña **Recibos de caja** en la ficha de la factura de venta (permiso
`integros.recibos.write`): los recibos que abonan la factura (`integros_recibo_caja_detail`), en
cualquier estado, con lo que cada uno aplicó a esa factura; clic o Enter abre la ficha del recibo
debajo (anular borradores con X), doble clic o Ctrl+Enter la abre en `/v/recibos/:id`. **P** registra
un pago (crea su recibo, como «Registrar pago»). Ruta `GET /api/web/recibos/de-factura/:id`.

Sigue en integros: anular o modificar recibos **validados** (revierte banco, pagos y asiento, con el
cierre de periodos), PDF y correo del recibo.

### Aplicación web: Productos → Precios (cambios de precio)

Pedido del 2026-12-07 («precios; cambio de precio manual y al registrar una compra»). El cambio
manual ya estaba en la pestaña Precios del producto. Nueva pantalla **Productos › Precios** (antes
«en migración»; la pantalla Precios del módulo Precios de integros, `conf_precios.php`): la lista
`llx_integros_productos_precios` con las propuestas de precio de venta que deja la validación de una
compra cuando varió el costo y los cambios manuales. Clic o Enter abre el cambio en el panel:
confirmar con el precio propuesto o uno corregido (P, M, G o Ctrl+S), descartar (X), etiquetado (E,
también con la casilla de la grilla). Abre en «pendientes de etiquetar», como integros; la ficha de
la factura de proveedor tiene **Cambios de precio (R)**, que abre la lista filtrada por esa compra
(`?factura=`). Rutas `POST /api/web/precios/cambios/consulta`, `:id/confirmar`, `:id/descartar`,
`:id/etiquetado`.

Confirmar fija el precio igual que la pestaña Precios del producto (redondeo
`PRECIOS_REDONDEO_TTC_MARGEN`, `product_price`, auditoría, evento, tienda en línea, aviso «precio» a
los POS), sin fila nueva en la lista, y deja la fila en estado 3. Sin mínimo se conserva el del
producto mientras no supere el precio nuevo (como `confirmPriceUpdate`).

Corrige integros:

- `getPriceConfigList`, `confirmPriceUpdate`, `discardPriceUpdate` y `updateTagState` no revisaban
  permisos ni la empresa de la fila. Ahora listar exige «Ver listado de Precios»
  (`precios.price.read`) y cambiar, «Crear/Actualizar Precios» (`precios.price.write`).
- Se podía confirmar o descartar una fila ya confirmada o descartada (otra pestaña, doble clic) y
  aplicar el precio dos veces; ahora la fila se bloquea y se rechaza.
- La columna Mínimo salía siempre vacía (el navegador no copiaba el dato) y no se podía filtrar ni
  ordenar; la diferencia venta − compra se restaba sin el costo del producto cuando no había precio de
  proveedor (no coincidía con la compra mostrada).
- Un precio ≤ 0 solo se revisaba en el navegador; ahora también en el servidor.
- Los nombres de producto y proveedor iban sin escapar en los diálogos y el tooltip de integros
  (inyección de HTML); en la web van como texto.

Sin portar (se hacen en integros): crear un precio nuevo desde esta pantalla (se hace en la pestaña
Precios del producto), el editor de impuestos especiales de la fila (las filas con impuestos
editados se rechazan con aviso), la impresión masiva de etiquetas, el redondeo masivo, varios
niveles de precio y precio por almacén.

### Aplicación web: Compras → Cargar la factura de proveedor desde el XML de la DIAN

Pedido del 2026-12-07 («importar factura de proveedor desde XML DIAN»). En **Compras › Facturas de
proveedor**, **Cargar XML (X)** abre un panel: se sube el XML (AttachedDocument o Invoice suelto) o
el ZIP que entrega la DIAN, se ve la cabecera (proveedor buscado por NIT, número, fechas, CUFE,
totales), lo que bloquea el cargue y los avisos, y la grilla de líneas con el producto encontrado.
Clic o Enter en una línea: elegir otro producto (P), dejarla como línea libre (B), marcarla como
servicio o no cargarla (Q). **Crear borrador (G o Ctrl+S)** crea la factura sin orden con la
cabecera del XML (condición, modo de pago y cuenta del proveedor), agrega las líneas con las mismas
reglas de «Agregar línea» de la ficha, guarda CUFE y QR, y abre la ficha para revisarla y validarla.
Rutas `POST /api/web/compras/facturas/xml/leer` y `xml/crear` (multipart: `archivo` y
`elecciones`).

El producto de cada código se busca en este orden: homologación de integros
(`llx_productos_homologados`, con el NIT), referencia del proveedor en sus precios de compra,
referencia del producto y código de barras. El servidor vuelve a leer el archivo al crear (no confía
en lo que manda el navegador). El CUFE se guarda en `facture_fourn_extrafields`, que ya se escribía; sonda `sql/diagnostico/probar-cargue-xml-compra.mts` con los permisos de
producción. El XML se lee con fast-xml-parser (`xml-ubl.ts`, desde el 2026-12-07; antes un lector
propio): se valida que esté bien formado y se rechaza el DOCTYPE, así no hay entidades declaradas ni
externas. El ZIP se sigue leyendo con zlib de Node y un tope al descomprimir (fflate no permite
limitar lo que infla un ZIP malicioso).

Corrige integros (`cargar_facturas.lib.php`, `api_factura` `setProdFactures`):

- No revisaba ningún permiso; ahora exige crear facturas de proveedor.
- Duplicada solo por número del proveedor; ahora también por CUFE.
- El proveedor se buscaba con `siren LIKE '%nit'` (otro NIT que termine igual servía) y con SQL sin
  escapar; ahora el NIT se compara exacto (con o sin dígito de verificación) y con parámetros. Si no
  existe, se pide crearlo (integros insertaba un tercero incompleto).
- Del ZIP tomaba el último XML aunque no fuera la factura; solo admitía AttachedDocument; sumaba
  solo el primer TaxTotal de IVA; dividía por cero con una línea sin cantidad; montos en `float`.
- Si una línea falla (p. ej. producto sin plantilla contable) se borra el borrador: no queda una
  factura a medias, y el mensaje dice qué línea del XML falló.
- Emparejaba también por nombre del producto (no es único); ahora no.

**Homologación (2026-12-08):** al crear, si para un código del proveedor se eligió un producto
distinto del encontrado (o no se encontró ninguno), se guarda en `llx_productos_homologados` con el
NIT, como integros (producto + referencia del XML + NIT: se actualiza si ya existe, si no se
inserta), y el próximo XML lo trae solo. Si el código estaba homologado a otro producto de ese NIT,
esa fila se borra (`eliminarHomologacionAnterior`); las históricas sin NIT no se tocan. Las líneas
que se dejan iguales, libres o sin código no guardan nada. **Requiere** `sql/2026-12-08_xml-homologacion.sql`
(INSERT, UPDATE, DELETE sobre `llx_productos_homologados`); sin él la factura se crea igual y se
avisa que la homologación no se guardó. Entre varias homologaciones del mismo código y NIT gana la
más reciente. Corrige integros: la fecha de la homologación en hora local (integros guardaba
`CURRENT_TIMESTAMP`, UTC en el servidor), SQL con parámetros, y un fallo al homologar ya no pierde la
factura cargada.

**Archivo adjunto (2026-12-08):** el archivo que se subió (XML o ZIP de la DIAN, tal cual) queda en
los documentos de la factura (`documents/fournisseur/facture/<id%10>/<(id/10)%10>/<ref>`, con su
fila en `llx_ecm_files`); al validar se mueve con la carpeta. Integros solo lo dejaba en
`documents/integros/temp/`. Respeta el máximo de subida (`MAIN_UPLOAD_DOC`); si no se puede
adjuntar, la factura queda creada y se avisa. Sin GRANT nuevo (`llx_ecm_files` ya tenía INSERT).

**Producto nuevo (2026-12-08):** en la línea elegida, **Producto nuevo (N)** abre en el mismo
panel la ficha de producto en modo nuevo con la referencia (el código del proveedor si sirve como
referencia), el nombre (la descripción del XML), el tipo, el código de barras (si el código es un
EAN de 8 a 14 dígitos) y la plantilla contable si una sola tiene el IVA de la línea. Al guardarla
el producto se crea con las reglas de la ficha (`POST /api/web/productos`, permiso
`produit.creer`; el botón solo sale con ese permiso) y queda elegido para la línea; al crear la
factura se guarda la homologación si el código no lo encuentra solo. Corrige integros: creaba el
producto con un INSERT incompleto (sin precio de venta, código de barras, evento ni aviso al POS) y
con SQL sin escapar. Diferencias: el producto se crea al guardar la ficha, no con la factura (si
después no se crea la factura, el producto queda); un nombre repetido se admite (integros lo
rechazaba; la ficha de Productos tampoco lo exige único); el IVA de la plantilla contra el de la
línea lo revisa la factura al agregar la línea, igual que con un producto existente.

Sin portar (se hacen en integros): repartir impuestos distintos del IVA (INC, ICL,
IBUA…), descuentos y cargos de cabecera (fletes) y retenciones del XML (se avisan para completarlos
en la ficha), facturas en otra moneda, compras por almacén y centros de costos.

### Aplicación web: Ventas → Presupuestos (etapa A: listado y ficha)

Pedido del 2026-12-07 («ventas: presupuestos / cotizaciones»). **Ventas › Presupuestos** (antes «en
migración»; `comm/propal/list.php` y `card.php` de Dolibarr): listado del servidor con filtros por
columna, totales sin y con IVA de lo filtrado y exportar; los validados con la fecha de validez ya
pasada se marcan «vencido». Clic o Enter abre la ficha en el panel (cabecera, líneas en grilla,
facturas creadas desde el presupuesto, notas); doble clic o Ctrl+Enter, en `/v/presupuestos/:id`.
Rutas `POST /api/web/presupuestos/consulta` y `GET /api/web/presupuestos/:id`, permiso «Leer
presupuestos» (`propale.lire`); sin «ver todos los clientes» (`societe.client.voir`), solo los de
los clientes del comercial, como Dolibarr. Solo lectura: sin GRANT.

Las «cotizaciones» del POS no son presupuestos de Dolibarr: son facturas en borrador con sus campos
en `facture_extrafields` (ya portadas en `cotizaciones.service.ts` para apipos). En mercaboy
`llx_propal` está vacía hoy.

Etapa B (abajo): crear y editar el borrador, líneas, validar, volver a borrador y eliminar.
Pendiente (etapa C): cerrar firmado o no firmado (en integros, firmar crea el pedido de venta y
envía correos), clasificar facturado, reabrir, crear la factura desde el presupuesto, PDF (`cyan`)
y correo. Mientras tanto se hacen en Dolibarr.

### Aplicación web: Ventas → Presupuestos (etapa B: crear y editar)

Pedido del 2026-12-07 («sigue con la etapa B de presupuestos»). Imita la ficha de cotizaciones de
integros (`custom/integros/src/cotizaciones/card.php`, que reemplaza a `comm/propal/card.php`) con
su auditoría (`llx_integros_auditoria_cambios` y los eventos «Cotización X …» de la agenda).

- **Nuevo presupuesto (N)** en el listado: cliente (B), fecha, días de validez
  (`PROPALE_VALIDITY_DURATION`), entrega, ref. del cliente, condiciones (las del cliente) y notas;
  G o Ctrl+S crean el borrador y el panel pasa a su ficha.
- **Ficha:** A agrega un producto (precio de venta, o el escrito con o sin IVA; descuento en % o
  en pesos sin IVA; IVA; descripción), ✎/✕ cambian o quitan líneas, M modifica la cabecera (validado:
  solo ref. del cliente y notas), D valida (`mod_propale_marbre`, PR<aamm>-<nnnn>), B vuelve a
  borrador (conserva la ref.), X elimina. En los diálogos, G o Ctrl+S guardan.
- Rutas bajo `/api/web/presupuestos`: `GET opciones|clientes|productos`, `POST /`, `PATCH :id`,
  `DELETE :id`, `POST|PATCH|DELETE :id/lineas[/:idLinea]`, `POST :id/validar|borrador`. Permisos:
  `propale.creer` (validar también, sin permisos avanzados), eliminar en borrador con `creer` o
  siempre con `propale.supprimer`.
- **Script:** `sql/2026-12-07_presupuestos-escrituras.sql` (INSERT/UPDATE/DELETE en `llx_propal` y
  `llx_propaldet`; DELETE en sus extrafields, `llx_element_contact` y `llx_categorie_propal`).
- Comparador `sql/diagnostico/comparar-presupuestos.mts` (banco `php/presupuestos-copia.php`): 26
  operaciones, cero diferencias; tres ESPERADAS (las correcciones de abajo).

| Tema                         | integros                                                                                                            | erp-node                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Precio mínimo al editar      | La revisión se hace antes de definir `$price_base_type`: nunca aplica y deja bajar una línea por debajo del mínimo. | **Corrige:** la misma revisión que al agregar (`CantBeLessThanMinPrice[InclTax]`). |
| Editar sin cambiar el precio | La línea digitada con IVA pasa a precio sin IVA (`subprice_ttc` = 0) y el total puede moverse unos centavos.        | **Corrige:** conserva el precio con IVA de la línea.                               |
| Validar sin líneas           | Valida un presupuesto vacío.                                                                                        | **Corrige:** pide al menos una línea.                                              |
| Eliminar con documentos      | Elimina aunque ya haya facturas o pedidos creados desde él (se pierde el vínculo).                                  | **Corrige:** no lo elimina.                                                        |
| Volver a borrador            | «Modificar» desde validado.                                                                                         | Igual (desde validado; reabrir uno cerrado: etapa C1).                             |
| Descuento en pesos           | `prepararDescuento` con el precio sin IVA del formulario.                                                           | Igual; con precio con IVA se rechaza (integros lo ignoraba en silencio).           |
| Líneas libres                | Rechazadas en mercaboy (`MAIN_DISABLE_FREE_LINES`).                                                                 | No se ofrecen.                                                                     |
| PDF                          | Se regenera en cada acción (`MAIN_DISABLE_PDF_AUTOUPDATE` apagado) y la auditoría registra el archivo.              | Sin PDF todavía (etapa C): no hay entradas `archivo_` en la auditoría.             |
| Otros                        | Contactos, cambiar de cliente, clonar, proyecto, disponibilidad, origen, almacén de venta.                          | Siguen en Dolibarr.                                                                |

### Aplicación web: Ventas → Presupuestos (etapa C1: cerrar, facturado y reabrir)

Pedido del 2026-12-07 («sigue con la etapa C de presupuestos»). La etapa C se parte en tres:
**C1** (esta) cerrar firmado / no firmado, clasificar facturado y reabrir; **C2** el PDF (modelo
cyan) y el envío por correo; **C3** la factura desde el presupuesto.

- **Ficha:** F cierra un presupuesto validado como firmado o no firmado, con una nota que se suma a la
  privada (G o Ctrl+S); Z clasifica facturado uno firmado; O reabre uno firmado, no firmado o
  facturado (vuelve a validado). Permiso `propale.creer` (`propale.propal_advance.close` con permisos
  avanzados), como `$usercanclose` de la ficha.
- **Firmar crea el pedido de venta** como el trigger `propalCloseSigned` de integros
  (`Commande::createFromProposal`): borrador `(PROV<id>)` con las líneas, condiciones, notas y campos
  adicionales comunes del presupuesto, el vínculo y su auditoría («Pedido (PROVn): documento vinculado
  (Cotización …)»). Si el presupuesto ya tiene pedido no crea otro. El tercero queda como cliente
  (`Societe::setAsCustomer`). Vive en el dominio pedidos (`PedidoDesdePresupuestoService`); el
  controlador se lo pasa al cierre porque pedidos depende (por productos y terceros) de facturación.
- Rutas: `POST /api/web/presupuestos/:id/cerrar` (`{ estado: 'firmado' | 'no_firmado', nota }`),
  `POST :id/facturado`, `POST :id/reabrir`.
- **Script:** `sql/2026-12-07_presupuestos-cierre.sql` (INSERT en `llx_commande_extrafields`; lo
  demás ya estaba concedido).
- Comparador `sql/diagnostico/comparar-presupuestos.mts`: 32 operaciones (cerrar firmado con pedido,
  facturado, reabrir, no firmado, reabrir, firmar de nuevo sin otro pedido), cero diferencias con los
  permisos de producción; también compara el pedido, sus líneas, campos adicionales, el vínculo y el
  tercero.
- Las piezas comunes de la auditoría de ventas (formato de la foto, campos adicionales, diferencias,
  título del evento) pasaron a `@erp/dolibarr` (`auditoria/auditoria-ventas.ts`). Las listas `select`
  muestran la etiqueta de la opción («Productos basicos»).

| Tema                          | integros                                                                                                                            | erp-node                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Pedido que no se puede crear  | El presupuesto queda firmado igual y la falla se anota en la nota privada («ATENCIÓN: no se pudo crear… debe crearse manualmente»). | **Corrige:** el cierre se hace entero o no se hace; el error se muestra y el presupuesto sigue validado. |
| Correo al cerrar              | `notificarRespuestaCotizacion` solo envía cuando el cliente firma en la página pública.                                             | Igual: cerrar desde la ficha no envía correo.                                                            |
| Stock al crear el pedido      | Con `STOCK_MUST_BE_ENOUGH_FOR_ORDER` revisa el stock antes de crear el pedido (apagado en mercaboy).                                | Con esa opción encendida pide firmar en Dolibarr.                                                        |
| Factura de anticipo al firmar | Solo con la opción oculta `PROPOSAL_SUGGEST_DOWN_PAYMENT_INVOICE_CREATION` (apagada).                                               | No se ofrece; la factura desde el presupuesto es la etapa C3.                                            |
| PDF                           | Cerrar regenera el PDF.                                                                                                             | No regenera nada: el PDF se genera al pedirlo (etapa C2).                                                |
| Anular                        | «Anular presupuesto» desde validado.                                                                                                | Sigue en Dolibarr.                                                                                       |

### Aplicación web: Ventas → Presupuestos (etapa C2: PDF y correo)

Pedido del 2026-12-07 («sigue con la etapa C2 de presupuestos»).

- **PDF** (`GET /api/web/presupuestos/:id/pdf`, P en la ficha): modelo `cotizacion_simple` de integros
  (`pdf_cotizacion_simple`), elegido por el usuario en lugar del `cyan` configurado. Tiene la misma caja,
  columnas, totales y condiciones (`integros_pdf_variablesDocumento`), firma del comercial, logo,
  imagen del formato y la marca de agua de borrador. El comparador confronta el contenido con el PHP real.
- **Correo** (`GET`/`POST :id/correo`, E en la ficha, solo validado o firmado; permiso
  `propal_advance.send` con permisos avanzados):
  - Tiene remitente, cliente y contactos, otros correos, copia, plantilla (`propal_send`, la
    predeterminada o ninguna), asunto, mensaje y PDF adjunto.
  - Reemplaza las variables de Dolibarr y las de integros (`__ONLINE_SIGN_URL__`, `__TOTAL_TTC_FMT__`,
    `__PROPAL_LINES_TABLE__`…).
  - Registra el evento `AC_PROPAL_SENTBYMAIL` con su auditoría, igual que `PROPAL_SENTBYMAIL`.
  - El correo sale fuera de la transacción. Si falla no se registra nada.
- **Variable nueva** `DOLIBARR_URL_PUBLICA`: la raíz pública de Dolibarr para el enlace de firma en
  línea. Dolibarr y erp-node están en hosts distintos. Ya quedó en el `.env` de producción.
- El comparador suma 5 operaciones: la nota pública con variables, el PDF en borrador y validado,
  enviar al cliente y a un contacto con copia y PDF, y enviar firmado a un correo escrito sin PDF.
  Da cero diferencias con los permisos de producción. No hace falta un GRANT nuevo.

| Tema                              | integros                                                     | erp-node                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Contactos destinatarios           | Acepta cualquier id de contacto que llegue en el formulario. | **Corrige integros:** solo contactos del cliente del presupuesto (prueba de regresión).                                                         |
| Descripción de la línea en el PDF | Junta en una línea los saltos de la descripción.             | **Corrige integros:** conserva los saltos, sin líneas vacías (prueba de regresión).                                                             |
| Hora en la auditoría              | `dol_print_date(..., 'dayhour')`: 12 horas con AM/PM.        | **Corrige erp-node:** la auditoría de presupuestos y de facturas de proveedor mostraba 24 horas; ahora usa AM/PM (prueba con vectores del PHP). |
| PDF guardado                      | Se genera y se guarda en `documents/propale/<ref>/`.         | Se genera al pedirlo y no se guarda. La pestaña Documentos de Dolibarr no lo muestra hasta que se regenere allá.                                |
| Modelo                            | `cyan` (el configurado).                                     | `cotizacion_simple`, por decisión del usuario.                                                                                                  |
| Variables no soportadas           | Quedan en el texto sin aviso.                                | Se avisan en el formulario y quedan sin reemplazar.                                                                                             |
| Editor del mensaje                | CKEditor.                                                    | Vista previa y edición del HTML como texto.                                                                                                     |

### Aplicación web: Ventas → Presupuestos (etapa C3: factura desde el presupuesto)

Pedido del 2026-12-07 («sigue con la etapa C3 de presupuestos»).

- **Crear factura** (`GET`/`POST /api/web/presupuestos/:id/factura`, C en la ficha). Solo se ofrece con el
  presupuesto firmado, si los presupuestos son facturables y el usuario tiene el permiso «Crear facturas».
- Hace lo mismo que `custom/integros/facture/card.php` con `origin=propal`: crea una factura estándar al
  100 % en borrador, con ref provisional `(PROVn)`.
  - Toma las líneas elegidas, la fecha (sin pasar de hoy) y la condición de pago (la del presupuesto o
    la del cliente).
  - La cuenta bancaria viene del presupuesto o del cliente y queda fija.
  - El modo de pago es `PREDEFINED_PAYMENT_MODE` y el modelo, `FACTURE_ADDON_PDF`.
  - Copia los campos adicionales visibles del presupuesto.
  - Lleva los campos de integros: tipo de factura (`integrosFiltrarOpcionesTipoFac`), CIIU aplicado,
    método de pago con la cuenta y contacto.
  - Crea el vínculo presupuesto → factura.
  - Registra la auditoría de factura nueva (`BILL_CREATE` de integros: evento `AC_BILL_MODIFY` y fila
    en `facturas_cliente`).
  - Al terminar, abre la factura en la web.
- La validación de la factura (y la DIAN) sigue en Dolibarr.
- El comparador suma 4 operaciones: facturar sin firmar, con fecha futura, todas las líneas con cuenta y
  contacto, y una sola línea con notas y otro CIIU. Da cero diferencias con los permisos de producción.
  No hace falta un GRANT nuevo: las tablas de factura ya tenían permiso por las ventas del POS.
- **Refactor:** la foto de auditoría de facturas (proveedor y cliente) pasó a `@erp/dolibarr`
  (`auditoria-facturas.ts`), igual que `vencimientoPago`. Facturación no puede importar compras.

| Tema                                | integros                                                                                           | erp-node                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Contacto de la factura              | Acepta cualquier id de contacto que llegue en el formulario.                                       | **Corrige integros:** solo contactos del cliente (prueba de regresión).                                        |
| Ninguna línea elegida               | Crea la factura vacía.                                                                             | **Corrige integros:** pide al menos una línea (prueba de regresión).                                           |
| Etiquetas de columnas en auditoría  | `integrosAuditoriaEtiquetaColumna` traduce alias, dni, address2…                                   | **Corrige erp-node:** la auditoría de ventas usaba el nombre de la columna; ahora usa las mismas etiquetas.    |
| Campos adicionales fecha/fecha-hora | `dol_print_date` (`day` / `dayhour`).                                                              | **Corrige erp-node:** la foto de auditoría los mostraba crudos (prueba de regresión).                          |
| Anticipo, porcentaje, situación     | La ficha permite factura de anticipo, por porcentaje o de situación.                               | Solo la estándar al 100 %. Las otras siguen en Dolibarr (en producción no se ha facturado ningún presupuesto). |
| Precio por almacén, centro de costo | Resuelve el almacén y el centro del usuario (`PRECIOS_VENTA_POR_ALMACEN`, `MAIN_INFO_COSTCENTER`). | Con esas opciones activas, rechaza y manda a Dolibarr (hoy están apagadas).                                    |
| PDF de la factura                   | Lo genera al crearla.                                                                              | No lo genera; se regenera en Dolibarr.                                                                         |
| Líneas con precio negativo          | Las copia.                                                                                         | Rechaza y manda a Dolibarr (descuentos de cliente aplicados como línea).                                       |
| Otros campos del formulario         | Proyecto, plantilla de factura recurrente, moneda, retención en garantía, etc.                     | Solo los campos que usa la ficha de integros en Mercaboy.                                                      |
| Remitente                           | Usuario, empresa, robot, alias y otros correos configurados.                                       | Solo usuario, empresa y robot.                                                                                 |
| Texto HTML en el PDF                | TCPDF dibuja el HTML de las notas.                                                                 | Se dibuja como texto plano, con párrafos y saltos.                                                             |

### Aplicación web: Ventas → Nota crédito desde la ficha de la factura

Pedido del 2026-12-07. Botón **Nota crédito (D)** en la ficha de la factura de venta (validada o
pagada, permiso `facture.creer`): cantidades por línea (O devuelve todo lo que queda), bodega que
recibe la mercancía (B, si `INTEGROS_STOCK_DECREASE_ON_INVOICE`), motivo (M); G o Ctrl+S crean la
nota ya validada. Script: `sql/2026-12-07_notas-credito-venta.sql`.

| Tema                        | integros                                                                                                                              | erp-node                                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flujo                       | Borrador con todas las líneas, se ajusta y se valida aparte (elige la resolución).                                                    | Un paso: se eligen las cantidades y se crea validada; la resolución es la de notas crédito que corresponde al prefijo de la factura (como la nota del POS).          |
| Cantidades                  | Acepta devolver más de lo facturado.                                                                                                  | **Corrige:** por producto, no más de lo facturado menos lo ya devuelto en notas validadas.                                                                           |
| Línea parcial               | Impuestos especiales (ICUI, IBUA…) quedan los de la línea completa.                                                                   | **Corrige:** en proporción a la cantidad devuelta. La línea se recalcula con calcul_price_total y su descuento; la completa copia los totales de la factura negados. |
| Consecutivo                 | getNextRefposNew sin candado.                                                                                                         | Contador por prefijo con candado (H1, igual que la nota del POS).                                                                                                    |
| Envío a la DIAN             | `envioInicialDian` transmite en la misma petición.                                                                                    | Se arma el JSON después del commit y lo transmite el envío programado (como las notas del POS).                                                                      |
| Cruce con la factura        | Flujo B: si la nota es igual a lo pendiente, dos pagos sin banco; si la factura ya estaba pagada, reembolso por la única cuenta real. | Igual en el cruce. Factura ya pagada: **no** se reembolsa sola; se avisa para reembolsar desde la nota (integros hace lo mismo cuando no puede decidir la cuenta).   |
| Retenciones, lotes y series | calcularRetencionesFactura en la nota; pide las series al validar.                                                                    | **Sin portar:** con retenciones o productos con lote/serie se pide hacerla en integros.                                                                              |

**Permisos (producción):** `erp_node` no tiene EXECUTE sobre `fn_pos_dian_line_ht_from_ttc`,
`fn_dian_detalle_linea`, `fn_dian_texto_plano` ni `fn_pos_tva_valida`, que usa el armado del JSON de
la DIAN de las notas **y de la venta nativa del POS**. El script las concede. Revisar si alguna venta
o nota del POS nativa quedó sin JSON.

### Aplicación web: Cierre fiscal → Depreciaciones

Pedido del 2026-12-07: la pestaña Depreciaciones del cierre fiscal (cierreFiscal.js y los endpoints
`depreciacion-*` de api_cierrefiscal) pasa a la web, como pestaña «Depreciaciones» junto a «Cierre
fiscal». Tres vistas: cuotas por activo que terminan hasta el 31/12 del año, historial por año y
historial por activo de un año. Al abrir un activo, el panel lateral muestra su cronograma del año:
se contabiliza la primera cuota pendiente (asiento `depreciacion_activo` con fecha del último día de
la cuota, doc_ref `PTE-AA-PP-NNNN`, gasto al débito con el centro de costo del activo si
MAIN_INFO_COSTCENTER, depreciación acumulada al crédito), se revierte la última contabilizada (borra
su asiento) y, en los activos por producción, se registran las unidades de cada período. Si la cuota
que sigue cae en otro año, el panel ofrece ir a ese año. Los activos fijos y sus cronogramas se
siguen creando en integros. No se portaron «contabilizar el año» ni «revertir el año»
(`depreciacion-contabilizar` y `depreciacion-revertir`): la pantalla de integros no los usaba.

Correcciones frente a integros (con test):

- Permiso `integros.cierreFiscal.write` para contabilizar, revertir y registrar unidades (integros no
  revisaba permisos). El cronograma, las cuotas y las unidades solo de activos de la entidad.
- Las cuotas se contabilizan en orden también en la API (integros solo lo imponía en la pantalla) y
  se revierten de la última hacia atrás.
- Las cuotas del activo se bloquean (FOR UPDATE) y el cambio de estado es condicionado: dos usuarios
  a la vez no duplican el asiento (integros podía contabilizar dos veces la misma cuota).
- Periodo cerrado: se rechaza con el mensaje del cierre al contabilizar y al revertir (integros solo
  tenía el error del trigger).
- Las cuentas de gasto y de depreciación acumulada del activo deben estar configuradas y existir en
  el plan de cuentas.
- Unidades de producción: solo en activos por producción (integros las aceptaba en cualquier método y
  pisaba su cronograma); exige las del período anterior (sin ellas integros tomaba 0 como valor en
  libros inicial); no cambia un período si hay posteriores contabilizados; la cuota no baja el valor
  en libros por debajo del salvamento (integros dejaba la depreciación completa y solo topaba el
  valor final, y el asiento iba por más); recalcula en cadena los períodos siguientes que ya tenían
  unidades. Montos en decimal exacto.
- La entidad del asiento y del registro de unidades es la del usuario (integros escribía 1 en el
  asiento y 0 en las unidades y en el cronograma, porque ActivosFijos no carga su entidad sin
  multicompany; por eso las consultas filtran por la entidad del activo, no la del cronograma).
- Auditoría (módulo activos_fijos, pestaña «Cierre fiscal - Depreciación»): se registra la parte de
  la foto del activo que cambia (cronograma, períodos contabilizados, unidades y asientos), con los
  mismos campos y textos que integros.

Comparado con integros en copias (`sql/diagnostico/comparar-depreciaciones.mts`, erp-node con el
usuario limitado; crea tres activos —línea recta con centro de costo, por producción y suma de
dígitos que cruza de año— y su cronograma con integros): vista previa, contabilizar (asientos con
todas sus columnas, estados y auditoría), revertir (mensaje de «hay posteriores» y la última),
unidades (cronograma y `llx_integros_depreciacion_unidades`), contabilizar sin unidades, historial
del año, por años y cronograma del activo: todo idéntico salvo las correcciones de arriba. Permisos
nuevos en `sql/2026-12-07_depreciaciones.sql` (UPDATE en `llx_integros_depreciacion_cronograma`,
INSERT en `llx_integros_depreciacion_unidades`).

Letras: Q cuotas hasta el año, Y historial por año, V historial por activo, A año, B buscar; Enter
en una fila abre el activo (o el año). En el panel: K contabilizar la cuota que sigue, R revertir la
última, U unidades, D descripción, S guardar unidades (también Ctrl+S).

### Avisos a los POS: API key del receptor cifrada

`AvisosPosService` leía `INTEGROSPOS_WSS_API_KEY` sin descifrar. `dolibarr_set_const` guarda cifradas
(`dolcrypt:`) las constantes terminadas en `_KEY`, así que ningún aviso de erp-node llegaba al POS
(el registro decía "sin destinatario"). Ahora se descifra como `getDolGlobalString`. Nuevo en
`@erp/dolibarr`: `cifrarDolibarr` (dolEncrypt con IV aleatorio) y `constanteSensibleDolibarr`, y en
configuración `ConstantesService.guardar` (réplica de `dolibarr_set_const`, cifra las sensibles).

### Aplicación web: informes de ventas (reemplaza custom/informes: resumen_ventas, ventas_productos, ventas_cliente y ventas_productos_por_mes)

`/api/web/informes/ventas` (informes), solo consulta. Cada informe exige el permiso de su menú en
Dolibarr:

| Ruta                                                                                | Permiso (`informes.informes.…`) | Reemplaza                                                                                  |
| ----------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------ |
| `POST resumen/consulta`                                                             | `ver_informe_resumen_ventas`    | `ResumenVentasApi::listResumenVentas`                                                      |
| `POST productos/consulta`, `GET productos/costo`                                    | `ver_informe_ventas_productos`  | `VentasProductosApi::listVentasProductos`, `costoConfig`                                   |
| `POST clientes/consulta`, `POST clientes/facturas`                                  | `ver_informe_compras_cliente`   | `VentasClienteApi::listVentasCliente`, `detalleFacturasGrilla`                             |
| `POST productos-mes/consulta`, `POST productos-mes/dias`, `GET productos-mes/costo` | `ver_informe_ventas_productos`  | `VentasProductosPorMesApi::listVentasProductosPorMes`, `listDetalleDiario…`, `costoConfig` |

Cuerpo: la consulta de la grilla (`desde`, `cantidad`, `orden`, `filtros`) más `parametros` del
informe (periodo obligatorio, usuarios, categorías, centros de costo, cliente, caja, producto,
modo de la rentabilidad). Montos como texto decimal. El costo y el margen salen de una sola
librería, `libs/domain/src/informes/costos/costos-sql.ts` (traducción de `costo_fuentes.lib.php` y
`margen.lib.php`): las 7 fuentes de costo con su cadena de respaldo, impuestos especiales, flete,
participación del almacén, costo con IVA y fórmula del margen (`PRECIOS_TIPO_MARGEN`). La fuente
y el IVA se leen de las constantes de cada informe; cambiarlos y exportar ya se hace en la web (ver
"pantallas de los informes"). No requiere script SQL.

**Verificación** (2026-12-01): `sql/diagnostico/comparar-informes-ventas.mts` compara contra el
informe REAL de Dolibarr sobre la misma base (`sql/diagnostico/php/informe-dolibarr.php`, que
arranca Dolibarr por CLI con la conexión limitada a lecturas, sin commit y en READ ONLY, y las
constantes solo en memoria). En mercaboy: **83 de 83 casos iguales** (fila por fila, orden,
conteo y totales): todas las fuentes de costo × IVA × fórmula del margen, filtros de fila y de
totales, orden, paginación, usuarios, categorías, cliente, caja, producto y los detalles. Sin
datos para probar: centros de costo (mercaboy no tiene) y compras o precios de proveedor (las
fuentes que los usan caen a su respaldo).

- **Resumen de ventas, `ONLY_FULL_GROUP_BY`:** el SQL original selecciona `LPAD(MONTH(datef))` y
  un `CASE` del mes agrupando por `MONTH(datef)`; con el `sql_mode` del servidor MySQL lo rechaza
  (error 1055) y **el informe de Dolibarr sale vacío** (confirmado con el PHP real: 0 filas).
  erp-node agrupa por lo mismo que selecciona. **Revisar en producción.**
- **Inyección SQL en los informes de Dolibarr:** Ventas de productos pega las fechas en el SQL sin
  escapar (`BETWEEN '$startDate' AND '$endDate'`), y `whereFiltersSyncfusion`
  (libsIntegros/php/where_syncfusion.lib.php, la usan muchos informes) pega el **nombre del campo**
  que manda el navegador cuando no está en el mapa (`$campoMap[...] ?? $pred['field']`). En
  erp-node los campos son fijos y los valores van como parámetros. Conviene corregirlo en Dolibarr
  mientras siga en uso.
- **Ventas de productos devolvía su SQL** en la respuesta (`"sql" => $sql`). erp-node no.
- **Precio de proveedor del periodo** (costo por defecto de Ventas de productos): comparaba
  `datec BETWEEN 'desde' AND 'hasta'` sobre una fecha con hora y dejaba fuera el último día;
  erp-node incluye el día completo.
- **Ventas por mes con la página vacía:** el original devolvía los totales del pie en 0; erp-node
  devuelve los de los grupos filtrados.
- **Detalle diario de Ventas por mes:** agrupa por `f.datef` (ya es DATE) en lugar de
  `DATE(f.datef)`, que con `ONLY_FULL_GROUP_BY` también fallaría.
- **Entidad:** los cuatro filtraban `entity = 1` fijo; erp-node usa la entidad del usuario.
- **Ventas por cliente** ya no crea una tabla temporal por consulta (el agregado va en la misma
  consulta con funciones de ventana), así que erp-node no necesita `CREATE TEMPORARY TABLES`.

### Aplicación web: informes de inventario (reemplaza custom/informes: inventario, mercancia_agotada, reabastecimiento y ajustes_salida)

`/api/web/informes/inventario` (informes), solo consulta; cada ruta con el permiso del menú del
informe: `existencias/consulta`, `GET existencias/costo` y `GET existencias/productos?q=`
(`ver_informe_inventario`), `mercancia-agotada/consulta` (`ver_informe_mercancia_agotada`),
`reabastecimiento/consulta` (`ver_informe_reabastecimiento`) y `ajustes-salida/consulta`
(`ver_informe_ajustes_de_salida`). Respetan `STOCK_SUPPORTS_SERVICES`, los productos excluidos de
los informes e `INFORMES_OCULTAR_DESCODIFICADOS`, como el original. Inventario además lee
`INFORMES_INVENTARIO_COSTO` (fuente del costo), `_COSTO_IVA`, `_ALMACENES` ('todos' o 'suyos'),
`PRECIOS_TIPO_MARGEN` e `INTEGROS_ALMACENES_PADRES_SUCURSALES`. Cambiar esa configuración
(`POST costoConfig`) y exportar ya se hace en la web. No requiere script SQL.

Inventario se portó desde la versión **instalada** del informe (`/var/www/erp-mercaboy`, la más
nueva: costo con IVA, modo "solo sus almacenes", columnas en venta / en compra), no desde la copia
de `modbk`, que es anterior.

**Verificación** (2026-12-02): `sql/diagnostico/comparar-informes-inventario.mts`, contra el PHP
real sobre mercaboy: **33 de 33 casos iguales**:

- 918 filas de mercancía agotada, 5.030 productos de reabastecimiento y 4.121 ajustes; filtros,
  orden, paginación, usuario, un día y totales.
- Inventario, 5.030 filas: cada fuente de costo, con IVA, margen por rentabilidad, solo sus
  almacenes, servicios y descodificados, filtros, orden, página 2, categoría, productos y totales.
- El selector de productos con los separadores Y/O y la configuración del costo.

- **Inventario repite productos y no muestra los últimos.** Los movimientos sin lote se guardan
  unos con lote `''` y otros con `NULL`, y el original los agrupa por separado. Un producto sin
  lotes con los dos tipos sale dos veces: entradas en una fila y salidas en la otra.
  - El conteo sí agrupa bien, así que la grilla cree que hay menos filas y **nunca muestra las
    últimas**: en mercaboy faltan 354 de 5.384.
  - Los totales suman dos veces el costo de esos productos. En mercaboy el costo total sale en
    **$3.544 millones y es de $3.262 millones**.
  - erp-node, sin lote, suma todos los movimientos del producto en el almacén; con lote, solo los
    de ese lote.
  - **Revisar en producción.**
- **Mercancía agotada no funciona en Dolibarr:** agrupa por producto, proveedor y almacén pero
  selecciona sin agregar el stock, la ref. del proveedor y la última compra; con
  `ONLY_FULL_GROUP_BY` MySQL lo rechaza y la grilla sale vacía (el error va en la respuesta).
  erp-node toma esos valores con `MAX` (uno por grupo) y da lo mismo que el SQL original sin esa
  regla. **Revisar en producción.**
- **Ajustes de salida, inyección SQL:** las fechas iban pegadas al SQL sin escapar; además el rango
  terminaba en `23:59:59`. erp-node usa parámetros y el día completo. No devuelve `fk_origin` ni
  `origintype` (el informe solo trae movimientos sin origen: siempre vacíos).
- **Entidad:** inventario no filtraba la entidad de productos ni de almacenes, mercancía agotada
  filtraba `entity = 1` fijo y reabastecimiento no filtraba; erp-node usa la entidad del usuario.
- **Inventario, otros cambios:**
  - los totales llegan en todas las páginas, no solo en la primera;
  - los códigos de barras van como lista;
  - en el selector de productos, `%` y `_` son literales, no comodines.
- **Separadores de búsqueda en las grillas.** En Dolibarr, "contiene" de cualquier columna de
  texto parte el valor por `SEPARADOR_BUSQUEDA` (Y, `/`) y `SEPARADOR_BUSQUEDA_O` (O, `;`). La
  grilla de erp-node no lo hace en el servidor: el front lo arma con los filtros (valores de un
  filtro = O, filtros entre sí = Y; "a;b/c" = (a O b) Y (a O c)). El selector de productos sí los
  aplica en el servidor, como el original.
- **Pendiente de decidir:** reabastecimiento promedia también las facturas de compra en borrador
  (el original no filtra su estado); se mantuvo igual.

### Aplicación web: comparativo anual de ventas y ventas mensuales por cliente (reemplaza custom/informes: comparativo_ventas_anual y ventas_mensuales_cliente)

`/api/web/informes/ventas` (informes), solo consulta. Cada informe exige el permiso de su menú en
Dolibarr:

| Ruta                                                                  | Permiso (`informes.informes.…`)    | Reemplaza                                                         |
| --------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------- |
| `POST comparativo-anual/consulta`, `GET comparativo-anual/categorias` | `ver_informe_comparativoVentasYvY` | `ComparativoVentasYvYApi::listVentasComparativo`, `getCategorias` |
| `POST mensuales-cliente/consulta`, `GET mensuales-cliente/categorias` | `ver_informe_compras_cliente`      | `VentasGeneralesClientesApi::listVentasCliente`, `getCategorias`  |

Cuerpo: la consulta de la grilla (`desde`, `cantidad`, `orden`, `filtros`) más `parametros`.
Comparativo: `modo` (cliente/producto), `metrica` (monto/cantidad), `anios`, `meses`, categorías de
cliente y `tipoCliente`; las columnas son dinámicas (`anio2026`, `anio2026Mes11`, `variacion`, con
`null` = "Nuevo") y la respuesta trae `totales` de todas las filas y los años y meses consultados.
Mensuales: `modo` (anio/rango), `anio` o `fechaDesde`/`fechaHasta` (incluidas), categorías de
producto, `tipoCliente` y centros de costo; por cliente, ene…dic, total, % de participación, valor
ponderado y % ponderado, con los filtros aplicados en el mismo momento que el original (NIT y
cliente sobre las líneas; meses y total sobre las sumas; los % sobre las filas calculadas). Montos
como texto decimal. La grilla se exporta desde la web; el Excel anual y trimestral del original,
con su formato propio, sigue en Dolibarr. No requiere script SQL.

**Verificación** (2026-12-05): `sql/diagnostico/comparar-informes-ventas-comparativos.mts` compara
contra el informe REAL de Dolibarr sobre la misma base (`sql/diagnostico/php/informe-dolibarr.php`,
en solo lectura). En mercaboy: **26 de 26 casos iguales** (fila por fila, orden, conteo y totales):
modo cliente/producto × monto/cantidad, uno, dos y tres años, año completo, orden por nombre, año y
variación, paginación, filtros de texto, de sumas y de %, año y rango (con el día final), tipo de
cliente y categorías. Un filtro "contiene" encuentra además las palabras con tilde (la base es
`utf8mb4_general_ci`, como todas las grillas web; el original filtraba en PHP). Sin datos para
probar: notas crédito, ventas de años anteriores (toda variación sale "Nuevo"), asociados y
accionistas, categorías de cliente, centros de costo, productos excluidos y otras entidades.

- **Entidad:** el comparativo tenía `entity = 1` fijo y Ventas mensuales no filtraba por entidad
  (sumaba todas); las categorías del comparativo, `entity IN (0, 1)`. erp-node usa la del usuario.
- **Inyección SQL en Ventas mensuales por cliente:** `tipo_cliente` se pegaba como nombre de
  columna (`se.{tipo_cliente} = 1`). erp-node solo acepta asociado, accionista o
  asociado_accionista (400 si no). Conviene corregirlo en Dolibarr mientras siga en uso.
- **Comparativo en cantidad:** las notas crédito SUMABAN su cantidad (`fd.qty` es positiva en una
  nota crédito); erp-node las resta, como en el monto.
- **Pie del comparativo:** la grilla sumaba solo la página visible; erp-node devuelve `totales`
  (y la variación total) de todas las filas filtradas.
- **Ventas mensuales sin terceros sin extrafields:** el `JOIN societe_extrafields` obligatorio
  dejaba por fuera, sin avisar, las ventas de terceros sin esa fila; erp-node solo lo exige al
  filtrar por tipo de cliente.
- Montos, % y ponderados en DECIMAL (no float); periodo por rango de `datef` (no `YEAR()`);
  `getCategorias` de Ventas mensuales sin `GROUP BY` inválido con `ONLY_FULL_GROUP_BY`.
- **Por decidir:** el comparativo por cliente solo cuenta terceros con `client` 1 o 3 (hoy deja
  fuera 6 de 16 clientes con facturas en mercaboy, que sí salen en Ventas mensuales); se mantuvo.
  En Ventas mensuales un rango que cruza de año suma el mismo mes de los dos años en una columna
  (como el original), y el modo rango exige las dos fechas (el original caía al año).

### Aplicación web: informes de compras (reemplaza custom/informes: resumen_compras, compras_proveedor, compras_mensuales_proveedor y comparativo_compras_anual)

`/api/web/informes/compras` (informes), solo consulta. Cada informe exige el permiso de su menú en
Dolibarr:

| Ruta                                                                           | Permiso (`informes.informes.…`)     | Reemplaza                                                                     |
| ------------------------------------------------------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------- |
| `POST resumen/consulta`, `GET resumen/proveedores`                             | `ver_informe_resumen_compras`       | `ResumencomprasApi::listResumenCompras`, `getTerceros`                        |
| `POST proveedor/consulta`, `GET proveedor/proveedores`, `GET proveedor/margen` | `ver_informe_compras_proveedor`     | `ComprasProveedorApi::listComprasProveedor`, `getTerceros`, `getMargenConfig` |
| `POST mensuales/consulta`                                                      | `ver_informe_compras_proveedor`     | `ComprasGeneralesProveedorApi::listComprasProveedor`                          |
| `POST comparativo/consulta`                                                    | `ver_informe_comparativoComprasYvY` | `ComparativoComprasYvYApi::listComprasComparativo`                            |

Cuerpo: la consulta de la grilla (`desde`, `cantidad`, `orden`, `filtros`) más `parametros` del
informe (periodo, proveedor, categorías de producto y de proveedor, año, tipo de proveedor,
centros de costo; en el comparativo `modo`, `metrica`, `anios` y `meses`, que definen las columnas
`anio2026`, `anio2026mes11` y `variacion`). Montos como texto decimal; cada informe devuelve
también los `totales` del pie. El margen de Compras por proveedor lee
`INFORMES_COMPRAS_MARGEN_PRECIO`, `INFORMES_COMPRAS_MARGEN_TIPO` y `PRECIOS_TIPO_MARGEN`; cambiarlos
y exportar ya se hace en la web. No requiere script SQL.

**Verificación** (2026-12-05): `sql/diagnostico/comparar-informes-compras.mts` compara contra el
informe REAL de Dolibarr sobre la misma base (`sql/diagnostico/php/informe-dolibarr.php`, en
solo lectura, con las constantes reales y los cambios de cada caso solo en memoria). En mercaboy:
**40 de 40 casos iguales** (fila por fila, orden, conteo y totales): precio de la ficha o último
vendido × margen en pesos o % × fórmula, orden, filtros, paginación, un día, almacén por padre,
centros de costo, proveedor, categorías de producto y de proveedor, tipo de proveedor, modo
producto/proveedor y métrica cantidad/monto. Resumen de compras se compara contra la misma
consulta de su `prepareTemporaryTable` (su PHP hace `TRUNCATE`/`INSERT` en una tabla temporal,
que el arnés de solo lectura no deja pasar). Sin datos para probar: notas crédito de compra,
centros de costo, proveedores asociados/accionistas o sin extrafields, compras del año anterior
(toda variación sale "Nuevo") y productos excluidos o descodificados.

- **Compras mensuales: inyección SQL y filtros que fallan.** El tipo de proveedor se pegaba en el
  SQL (`se.{$tipo_proveedor} = 1`); erp-node solo acepta `asociado`, `accionista` y
  `asociado_accionista`. Filtrar una columna de totales (meses, total, %) **hace fallar el
  informe en Dolibarr** (HTTP 500: `whereFiltersSyncfusion` se llama con 5 argumentos pero recibe
  4, y el `SUM()` termina en el `WHERE`; confirmado con el PHP real). erp-node filtra sobre los
  totales, y los % sobre el %, no sobre el total como hacía el original.
- **Compras mensuales: proveedores sin extrafields y notas crédito de abandonadas.** El
  `INNER JOIN` con `societe_extrafields` dejaba por fuera, sin aviso, a los proveedores sin esa
  fila (ahora `LEFT JOIN`). Además no excluía las notas crédito de facturas abandonadas, como sí
  lo hacen los demás informes de compras; ahora sí. **Confirmar con el equipo.**
- **Signo de las notas crédito de compra.** Resumen de compras sumaba `total_ttc` tal como estaba
  guardado (hay notas crédito guardadas en positivo), y el Comparativo sumaba la cantidad y el
  monto de las notas crédito como si fueran compras. En erp-node restan siempre, con el mismo
  criterio que Compras mensuales (`-ABS`). **Confirmar con el equipo.**
- **Entidad fija o ausente:** Compras por proveedor y Compras mensuales no filtraban por entidad, y
  el Comparativo usaba `entity = 1`. En erp-node, la entidad del usuario.
- **Pie TOTAL de Resumen de compras en 0:** el JS lee `grandTotal`, que el PHP nunca envía.
  erp-node devuelve `totales` en los cuatro informes.
- Resumen de compras ya no pasa por una tabla `TEMPORARY` llenada fila por fila con `float`;
  Compras mensuales y el Comparativo ordenan y paginan en SQL (antes traían todas las filas a
  PHP); el almacén de Compras por proveedor sale del primer movimiento por `rowid` (antes
  `LIMIT 1` sin `ORDER BY`).

### Aplicación web: informes de rentabilidad (reemplaza custom/informes: utilidad_factura, margen_producto e ingresos_cliente)

`/api/web/informes/rentabilidad` (informes), solo consulta. Cada informe exige el permiso de su menú en
Dolibarr:

| Ruta                                                                                              | Permiso (`informes.informes.…`) | Reemplaza                                                            |
| ------------------------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------- |
| `POST utilidad/consulta`, `GET utilidad/margen`, `GET utilidad/terceros`                          | `ver_informe_utilidad_factura`  | `UtilidadfacturaApi::listUtilidad`, `getMargenConfig`, `getTerceros` |
| `POST margen-producto/consulta`, `GET margen-producto/margen`                                     | `ver_informe_margen_producto`   | `MargenporproductoApi::listMargenPorProducto`, `getMargenConfig`     |
| `GET margen-producto/terceros`, `GET margen-producto/productos`, `GET margen-producto/categorias` | `ver_informe_margen_producto`   | `MargenporproductoApi::getTerceros`, `getProductos`, `getCategorias` |
| `POST ingresos-cliente/consulta`                                                                  | `ver_informe_ingresos_cliente`  | `InformesApi::ingresosPorCliente` (api_informes.class.php)           |

Cuerpo: la consulta de la grilla (`desde`, `cantidad`, `orden`, `filtros`) más `parametros` del
informe (periodo; cliente, agrupación y "solo con costos" en Utilidad real; cliente, producto,
categorías y tipos en Margen por producto; agrupación en Ingresos por cliente, cuyo periodo es
opcional como en el original pero va con las dos fechas o ninguna). Montos como texto decimal. El
costo y el margen salen de `libs/domain/src/informes/costos/costos-sql.ts` (las fuentes de costo
con su cadena de respaldo, participación del almacén y fórmula `PRECIOS_TIPO_MARGEN`); la fuente y
la forma del margen (pesos o %) se leen de `INFORMES_UTILIDAD_COSTO`/`_TIPO` (por defecto: costo
de la venta, %) e `INFORMES_MARGEN_COSTO`/`_TIPO` (por defecto: costo de la venta, pesos).
Cambiarlas y exportar ya se hace en la web. Ingresos por cliente ahora devuelve los totales
de todo lo filtrado (la grilla de Dolibarr sumaba solo la página visible). No requiere script SQL.

**Verificación** (2026-12-05): `sql/diagnostico/comparar-informes-rentabilidad.mts` compara contra
el informe REAL de Dolibarr sobre la misma base (`sql/diagnostico/php/informe-dolibarr.php`, en
solo lectura, con los permisos del informe y las constantes solo en memoria). En mercaboy: **76 de
76 casos iguales** (fila por fila, orden, conteo y totales): las 6 fuentes de costo × margen en
pesos / % utilidad / % rentabilidad en Utilidad real y Margen por producto, las 5 agrupaciones de
Utilidad real, las 3 de Ingresos por cliente con y sin periodo, filtros, orden, paginación,
cliente, producto, tipos, categorías y los selectores. Sin datos para probar: costos vinculados
(`llx_integros_factura_costo` vacía), notas crédito, clientes con varios comerciales y productos
en dos de las categorías elegidas.

- **Permisos:** las APIs de Margen por producto e Ingresos por cliente no verificaban ningún
  permiso (solo el menú lo ocultaba); erp-node exige `ver_informe_margen_producto` y
  `ver_informe_ingresos_cliente`.
- **Ingresos por cliente:** `f.entity = 1` fijo → la entidad del usuario; agrupado solo por
  cliente unía con `llx_societe_commerciaux` y **multiplicaba el ingreso y las facturas** de un
  cliente con varios comerciales (ya no se une); el total sin IVA (`grand_total_ht`) nunca se
  calculaba (siempre 0); un comercial con nombre o apellido NULL salía como "Sin comercial
  asignado"; los filtros usaban `whereFiltersSyncfusion` no estricto (inyección por el nombre del
  campo). **Por decidir:** agrupado por cliente+comercial o por comercial, un cliente con varios
  comerciales cuenta completo en cada uno, así que la suma de la grilla lo cuenta dos veces (se
  mantuvo como el original).
- **Margen por producto:** el filtro de categorías era un INNER JOIN con `categorie_product` que
  repetía la línea (y el conteo) si el producto estaba en dos de las categorías elegidas; ahora es
  un EXISTS. El selector de clientes dejaba fuera a los "cliente y prospecto" (`client = 3`), que
  Utilidad real sí listaba.
- **Selectores:** la búsqueda iba pegada al SQL con `%`/`_` como comodines; ahora es literal y
  como parámetro.
- **Utilidad real, por decidir:** un costo vinculado a la factura se reparte entre todas sus líneas
  (también las de productos excluidos de los informes), así que la parte de esas líneas no aparece
  en el informe. Se mantuvo como el original.

### Aplicación web: edades de cartera de clientes y proveedores (reemplaza custom/informes: edades_clientes y edades_proveedores)

`/api/web/informes/edades` (informes), solo consulta. Cada informe exige el permiso de su menú en
Dolibarr (el mismo que pide `verificarPermiso` en las pestañas):

| Ruta                                                                                                                       | Permiso (`informes.informes.…`) | Reemplaza                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST clientes/consulta`, `POST clientes/por-tercero`, `POST clientes/proyeccion`, `GET clientes/terceros/:id`             | `ver_informe_edades_terceros`   | `EdadestercerosApi::listEdadesTerceros`, `edadesPorTercero`, `edadesProyeccion`, `fichaTerceroEdades` (clientes)   |
| `POST proveedores/consulta`, `POST proveedores/por-tercero`, `POST proveedores/proyeccion`, `GET proveedores/terceros/:id` | `ver_informe_edades_proveedor`  | `EdadestercerosApi::listEdadesSuplier`, `edadesPorTercero`, `edadesProyeccion`, `fichaTerceroEdades` (proveedores) |

Cuerpo: la consulta de la grilla (`desde`, `cantidad`, `orden`, `filtros`) más `parametros`
(`fechaCorte` 'Y-m-d', por defecto hoy; `tercero` para la lista de documentos de la ficha); la
ficha recibe `?fechaCorte=`. Montos como texto decimal. Mismas reglas que el original: cartera
desde los asientos de `integros_accounting_bookkeeping` (cuentas tipo 13/14, saldos iniciales con
documento como factura), saldo = total − pagos, notas crédito en negativo (ABS(total) − ABS(pagos)),
rangos 1–30/31–60/61–90/>90, estado y "posible redondeo" (≤ 100 con pagos); corte en el pasado =
cartera reconstruida a esa fecha (documentos y pagos hasta el corte, cerrados después cuentan).
Se exporta desde la web. No requiere script SQL.

**Verificación** (2026-12-05): `sql/diagnostico/comparar-informes-edades.mts` compara contra el
informe REAL de Dolibarr sobre la misma base (`sql/diagnostico/php/informe-dolibarr.php`, solo
lectura, con un envoltorio temporal que solo le da al usuario en memoria los permisos de ver
edades). En mercaboy: **68 de 68 casos iguales** (fila por fila, orden, conteo, totales, corte):
por documento con 7 cortes pasados/hoy/futuros, orden, filtros de columnas del asiento y
calculadas, paginación, documentos de un tercero, por tercero, proyección y la ficha (datos,
resumen, pagos y mes a mes). Sin datos para probar: edades de **clientes con saldo** (todas las
facturas de mercaboy están pagadas el mismo día por el POS: 0 filas en ambos), notas crédito y
saldos iniciales en cartera, cupo, origen de pago distinto de "Pago directo" y pagos a proveedores
en la ficha. **Revisar con una base con cartera de clientes antes de producción.**

- **Dinero en DOUBLE:** `total_ttc`, `amount` y `cupo_base` son DOUBLE y el original restaba,
  comparaba (`> 1`) y sumaba en coma flotante. erp-node lo hace en DECIMAL exacto.
- **Hoy en UTC:** el PHP no tiene `date.timezone` (usa UTC): entre las 19:00 y las 24:00 de
  Colombia el corte por defecto era **mañana** (un día más de mora y "hoy" se trataba como
  futuro). erp-node usa la hora local (TZ). Una fecha de corte inválida ahora es 400 (antes se
  tomaba hoy sin avisar).
- **Días completos:** "hasta el corte" era `<= 'corte 23:59:59'`, y los 12 meses de pagos
  `p.datep > fecha` (incluía el día anterior salvo la medianoche, mientras las facturas lo
  excluían). erp-node usa días completos en ambos.
- **Entidad:** el original no filtraba por entidad; erp-node usa la del usuario.
- **Pagos de la ficha:** el encabezado del recibo de caja / egreso se unía con LEFT JOIN y podía
  repetir el pago; erp-node usa EXISTS y desempata pagos de la misma fecha. El medio de pago salía
  con entidades HTML (`domiciliaci&oacute;n`); erp-node lo da en texto plano.
- **Por decidir:** el valor vencido de clientes cuenta las facturas sin fecha de vencimiento y el
  de proveedores no; las notas crédito en modo normal no excluyen borradores; la traducción de
  condición/medio de pago es fija en es_CO (Dolibarr usa el idioma del usuario). Se dejó como el
  original.

### Aplicación web: pantallas de los informes (2026-12-08)

`/m/informes` muestra los 23 informes de las secciones anteriores, cada uno con el permiso de su
menú en Dolibarr. Cada informe es una entrada del menú lateral, en el grupo Informes con
subtítulos por área (2026-12-08). La ruta `/m/informes` la abre cualquiera de esos permisos. Parámetros, grilla del servidor con filtros, orden y vista, totales
del pie y detalle en panel lateral: facturas de una fila cliente×producto, ventas por día de
productos por cliente y la ficha de cartera del tercero.

- **Exportar ya no sigue en Dolibarr:** Excel y CSV desde la grilla, con todas las filas filtradas
  (hasta 50.000). Lo que dicen las secciones anteriores sobre exportar queda reemplazado.
- **PDF de todos los informes (2026-12-08):** botón PDF (atajo P) en la grilla. Saca lo que se ve:
  columnas visibles en el orden y ancho de la vista, filas filtradas y ordenadas, valores como en
  pantalla y totales. Arriba van la empresa (logo, nombre y NIT), el título, la descripción y las
  condiciones (parámetros, filtros de columna y la nota del costo). Usa el diseño del PDF general
  de Dolibarr: A4 horizontal y cabecera verde azulado repetida en cada página. Tiene como máximo
  5.000 filas; si hay más, avisa que se exporte a Excel. Lo arma
  `POST /api/web/informes/pdf` con cualquier permiso de informes y no consulta datos: recibe lo
  que el navegador ya mostró (cuerpo de hasta 8 MB solo en esa ruta). Diferencia con Dolibarr: lo
  tienen todos los informes, no solo los que lo traían.
- **Configuración del costo y el margen (2026-12-08):** botón Configuración (atajo O) en Ventas
  de productos, Ventas por mes, Existencias, Compras por proveedor, Utilidad real y Margen por
  producto. Un panel lateral cambia, para todos los usuarios, lo mismo que los `costoConfig` y
  `margenConfig` de Dolibarr: fuente del costo, IVA del costo, almacenes, precio de comparación y
  forma del margen. `POST` en la misma ruta del `GET` de cada informe (`productos/costo`,
  `productos-mes/costo`, `existencias/costo`, `proveedor/margen`, `utilidad/margen`,
  `margen-producto/margen`). Guarda con `dolibarr_set_const` en `llx_const`, solo lo que cambia
  y en una transacción; erp-node ya tenía el GRANT, así que **no requiere SQL**. Los permisos son
  los mismos de Dolibarr: el del informe, salvo Ventas por mes (`export_informe_ventas_productos`)
  e Inventario (`export_informe_inventario`), que piden el de exportar. Diferencias con Dolibarr:
  - Las fuentes del costo no traen su descripción larga, que en Dolibarr cambia según la
    instalación. El IVA y los almacenes sí la traen.
  - Ventas por cliente no tiene configuración: en Dolibarr la rentabilidad solo salía en su Excel
    y su PDF, y la grilla web no la muestra.
  - La fórmula del margen % (`PRECIOS_TIPO_MARGEN`) se sigue cambiando en la configuración de
    precios.
- **¿Cómo se calculó? (2026-12-08):** en Ventas por producto (columna Margen %) y en Ventas de
  productos por cliente (columna Rentabilidad) un ícono en la celda abre en el panel lateral la
  explicación de la rentabilidad. En Ventas por producto también se abre con clic o Enter en la
  fila. En Ventas de productos por cliente, el detalle de la fila trae el botón (atajo M).
  Reemplaza `explicarRentabilidad` (`custom/informes/lib/explicar_margen.lib.php` y
  `libsIntegros/js/explicarMargen.js`): `POST /api/web/informes/ventas/productos/explicar`
  (`{ idProducto, parametros }`) y `POST …/productos-mes/explicar` (`{ idProducto, idCliente,
parametros }`), los dos con `ver_informe_ventas_productos`. Usan el mismo costo, signos y
  filtros de la grilla. Los montos se calculan con decimal exacto en el servidor, también los
  valores por unidad que el modal calculaba en el navegador. **Sin SQL ni GRANT:** lee las mismas
  tablas que la grilla. Diferencias con Dolibarr:
  - Corrige `f.entity = 1` fijo (usa la entidad del usuario) y pasa las fechas como parámetros.
  - Los montos por unidad se dividen por la cantidad con su signo (Dolibarr, por el valor
    absoluto): solo cambia si en el periodo hubo más devoluciones que ventas.
  - Va en el panel lateral, no en un modal. Las 5 ventas que más bajan la rentabilidad salen en
    una grilla; doble clic abre la factura en erp-node.
  - Las filas por día del detalle de Ventas de productos por cliente todavía no tienen su propio
    "¿Cómo se calculó?". La explicación del producto y el cliente cubre todo el periodo.
  - El aviso de la fuente "Costo registrado en la venta" dice que se cambie en Configuración, no
    en el botón Costo.
- **Existencias, varios productos (2026-12-08):** el parámetro Productos busca por ref, nombre o
  código de barras y agrega cada elegido como un chip (se quita con su ×). Vacío = todos, como en
  Dolibarr. La API ya recibía la lista (hasta 500). El PDF lista los productos de la consulta.
- **API nueva:** `GET /api/web/informes/opciones`, de solo lectura y con cualquier permiso de
  informes. Devuelve usuarios (también los inactivos, marcados), categorías de producto y de
  proveedor y centros de costo (solo si `MAIN_INFO_COSTCENTER = 1`; si no, el parámetro no
  aparece). Existe porque las pantallas de usuarios y categorías piden otros permisos. Lee
  `llx_user`, `llx_categorie` y `llx_integros_centros_costos`, que ya leen otros módulos: no
  requiere GRANT nuevo.
- **Separadores de búsqueda (2026-12-08):** todas las grillas web los aplican en "contiene", como
  `where_syncfusion.lib.php`: primero se parte por O (`SEPARADOR_BUSQUEDA_O`, por defecto `;`) y
  cada opción por Y (`SEPARADOR_BUSQUEDA`, por defecto `/`); una constante vacía lo apaga. La web
  lee las constantes de la empresa en `GET /api/web/apariencia` (`separadoresBusqueda`) y
  convierte la búsqueda en filtros de la API: a O (b Y c) = (a O b) Y (a O c). Con más de 20
  combinaciones busca el texto tal cual. "No contiene" y los demás operadores no se parten, igual
  que en Dolibarr.
- Diferencias de la pantalla con Dolibarr:
  - Ventas de productos por cliente en modo "pesos" muestra el margen en pesos en la columna
    Rentabilidad, que es la que filtra y ordena. El % sigue a su lado.
  - Ajustes de inventario muestra el tipo como E/S.

### Aplicación web: perfil de nómina y cuentas bancarias del usuario (reemplaza custom/nomina: admin/perfil_nomina.php y admin/user_bank.php)

Etapa 1 de nómina, solo API. Las pestañas **Perfil de Nómina** y **RRHH y Banco** del usuario pasan a
`/api/web/nomina/perfil/:idUsuario`. Se puede ver el perfil (mismas claves que `configuracion-nomina`
de `api_perfil`), guardar un campo, agregar y anular libranzas, guardar deducciones (solo el valor) y
consultar las liquidaciones del empleado en grilla. Todo esto exige «Liquidador de nómina: escribir»
(`nomina.liquidador.write`). Las cuentas bancarias (`/bancos`) siguen las reglas de `user/bank.php`:

- ver: administrador, `user.user.lire` o el propio usuario;
- editar: administrador, `salaries.write`, `hrm.employee.write`, `user.user.creer`, o el propio
  usuario con `user.self.creer`.

Cada escritura bloquea el usuario y deja la auditoría Integros de la pestaña
(`integros_auditoria_cambios`, módulo `usuarios`). Si la agenda lo pide, también crea el evento
AC_USER_MODIFY. Consultar el perfil queda en `user_historial`, como en Dolibarr. Comparado contra el
PHP real en copias de mercaboy (`sql/diagnostico/comparar-nomina-perfil.mts`): 114 iguales,
10 diferencias esperadas (las correcciones de abajo), 0 diferencias. Verificado el 2026-12-08.

Corrige Dolibarr:

- La API no revisaba ningún permiso: cualquier sesión cambiaba el salario o las cuentas de otro.
- `actualizar` ponía en el SQL el nombre de columna que llegaba (inyección). Ahora hay una lista
  blanca de campos y `pin_admin` ya no se devuelve en `options`.
- El valor «anterior» de `nomina_operaciones` lo mandaba el navegador. Ahora se lee de la base.
- Un vacío en una columna entera fallaba en silencio y respondía éxito. Ahora es NULL.
- La fecha de ingreso vacía guardaba "--". Ahora es NULL, y una fecha inválida da 400.
- `ica` se guardaba en una columna que no existe. Ahora va a `ica_percent`.
- `fk_soc`, cuando el usuario no tenía extrafields, insertaba en una columna inexistente. Ahora va a
  `fk_societe`.
- Se podía anular la libranza de otro empleado, o editar y borrar la cuenta bancaria de otro
  usuario. Ahora responde 404.
- Elegir como predeterminada una cuenta ajena dejaba al usuario sin ninguna. Ahora responde 404.
- Crear una cuenta dejaba varias predeterminadas. Ahora queda solo la nueva.
- Un texto más largo que la columna fallaba en silencio y creaba extrafields de la cuenta 0. Ahora
  responde 400.
- Una deducción sin archivo guardaba "Sin_archivo" como soporte.
- Las liquidaciones sin usuario listaban las de todos los empleados, y `count` era el tamaño de la
  página.
- La hora del historial era de 12 horas, con minutos y segundos tomados de otra columna. Ahora es la
  hora local de 24 horas.

Pendiente:

- Tipo de operación de la ARL: se guarda 2, igual que la AFP, pero el comentario de la tabla dice 1
  o 5. ¿Cuál es el correcto?
- Cambiar la cuenta predeterminada no deja registro de auditoría, igual que en Dolibarr.
- Nómina lee y escribe `llx_user` (`salary`, `is_assistant`) porque `auth` no tiene un servicio
  público para eso.
- No portado: certificados (`generar-certificado`, `certificado220`); soportes de deducciones
  (subir y eliminar archivos en `users/<id>/deductions`); `delete-nomina-user` (deja huérfanos y va
  con la etapa de liquidación); `provisiones` (vacío en Dolibarr).

### Aplicación web: configuración de nómina y valores anuales (reemplaza custom/nomina: configuracion.php, admin/setup.php y el diccionario "Nomina Año Fiscal")

Etapa 1 de nómina, solo API. Verificado el 2026-12-08 con
`sql/diagnostico/comparar-nomina-configuracion.mts` (PHP real contra erp-node, cada uno en su copia de
mercaboy): 21 de 26 casos iguales, los otros 5 son correcciones esperadas.

- **Rutas**: `/api/web/nomina/configuracion/*` (permiso `nomina.empleados.write`, el del menú
  Configuración; la API de Dolibarr no pedía ninguno): empleados (banco, bonos, deducciones),
  seguridad social (tercero y cuentas por rol), conceptos (cuentas por rol) y buscadores de terceros y
  cuentas PUC. `/api/web/nomina/ajustes` y `/api/web/nomina/ajustes/:seccion` (constantes de
  admin/setup.php por sección) y `/api/web/nomina/valores-anuales` (diccionario
  `llx_c_nomina_configuracion` de admin/dict.php): solo administradores, como en Dolibarr. Cada
  escritura deja la misma auditoría Integros que el PHP.
- **Corrige Dolibarr**:
  - Dinero como decimal exacto: un bono "abc" ya no queda en 0.
  - Validación de fechas (fin antes del inicio), banco, tipo de cuenta, concepto, rol, tercero y
    cuenta del PUC.
  - "actualizar" de un usuario que no es de nómina ahora responde 404.
  - No se pone un tercero en las filas de porcentaje (RIESGO_ARL).
  - Cuentas por rol con `INSERT … ON DUPLICATE KEY` (dos guardados a la vez chocaban).
  - La clave del certificado DIAN ya no se imprime ni se devuelve.
  - `dian_Ambiente` muestra el valor guardado.
  - Las listas de los ajustes se validan.
  - Valores anuales: un año por fila (409), años entre 2000 y 2100, pesos enteros, autoincremento y
    auditoría "Valores del año" (dict.php no auditaba).
- **Por decidir**:
  - Lecturas de tablas de otros dominios que deben pasar a servicios públicos: user/usergroup,
    bank_account, societe, cuentas_contables, c_ciudades_fe, c_integros_tipos_nota_contable,
    gastosviaticos_solicitud_viaticos.
  - Las cuentas del 100 % y activar o desactivar un año no dejan auditoría (igual que en PHP).
  - El saneo restricthtml del certificado no reproduce la normalización con DOMDocument (cerrar
    etiquetas, recomillar atributos); solo quita los atributos `on*` completos.
- **No se porta**:
  - `admin/anualValues.php` es una copia muerta de coloresyfuentes.php; los valores anuales reales son
    el diccionario "Nomina Año Fiscal", que sí se porta.
  - `YearHolidays` llama al servicio externo date.nager.at.
  - `eraseAll*` son borrados masivos por GET.

### Nómina: cuenta bancaria del empleado con una sola fuente (2026-12-10)

Decisión del usuario: la cuenta a la que se le paga al empleado sale **solo** de su cuenta
predeterminada en **RRHH y Banco** (`llx_user_rib` con `default_rib = 1` y
`llx_user_rib_extrafields`: banco ACH, código y tipo S/D). Punto único en erp-node:
`CuentaPagoEmpleadoService` (`libs/domain/src/nomina/perfil/cuenta-pago-empleado*.ts`).

- **Regla**: la predeterminada (si quedaron varias, la de mayor id); si no hay, la única cuenta; si no
  tiene cuentas (o tiene varias y ninguna predeterminada), los campos viejos
  `llx_user_extrafields.account_number` / `account_type`, marcada "sin cuenta en RRHH" para que la web
  lo avise.
- **Configuración de nómina → Empleados**: ya no guarda número ni tipo de cuenta (la API responde 400
  si llegan); muestra la cuenta de pago, deja elegir la predeterminada (la misma operación del perfil,
  con candado y transacción) y abre RRHH y Banco del usuario. `llx_user_extrafields.fk_bank` es la
  **cuenta de la empresa** desde la que se paga (`llx_bank_account`): sigue aparte, con ese nombre
  ("Cuenta de la empresa para pagar"; ruta `PUT …/empleados/:id/cuenta-empresa`, antes `…/banco`).
- **Compatibilidad con el ERP clásico (temporal)**: cada vez que se crea, edita o elimina una cuenta
  en RRHH y Banco o cambia la predeterminada (RRHH y Banco, perfil de nómina o configuración), en la
  **misma transacción** se copia la cuenta que manda a `llx_user_extrafields.account_number` y
  `account_type` ("Cuenta de ahorro" / "Cuenta corriente", los textos de `html.bankInfo.php` y
  `api_configuracion`), que es lo que lee el liquidador PHP (`liquidador.class.php`,
  `api_nomina.class.php`). Si el empleado no tiene cuenta en RRHH y Banco no se toca nada.
  **Quitar esta copia (`sincronizarClasico`) cuando se apague el ERP clásico.**
- **Datos de mercaboy (2026-12-10, solo lectura)**: de 67 empleados activos del grupo NOMINA, los 67
  tienen cuenta en RRHH y Banco; 60 coinciden con los campos viejos, **3 difieren** (en los tres el
  número viejo perdió los ceros a la izquierda: el campo de Dolibarr era `type="number"`) y **4 no
  tienen** número en los campos viejos. Ninguno depende solo de los campos viejos. Propuesta: no hace
  falta tocarlos a mano; un script SQL revisado que copie la predeterminada de RRHH y Banco a
  `account_number` / `account_type` de esos 7 (o volver a elegir su predeterminada en la
  configuración, que hace la copia) deja al liquidador PHP igual que erp-node. Sin aplicar.
- **Comparadores**: `comparar-nomina-perfil.mts` marca ESPERADA la copia a `account_number` /
  `account_type` (Dolibarr no la hace); `comparar-nomina-configuracion.mts` marca ESPERADA el 400 al
  mandar número o tipo de cuenta.

### Concurrencia (ADR 0004)

| #   | Endpoint                                                                                                       | En apipos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | En erp-node                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `POST cashcontrol/aperturaCaja`                                                                                | "Si no existe, insertar" sin bloqueo ni índice único: dos reintentos simultáneos creaban dos aperturas con el mismo `ref_local`. Revisaba la caja abierta de `idTerminal` pero guardaba `fk_user`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Candado por usuario (`TransaccionesLegado.ejecutarConBloqueo`) liberado después del commit; revisa la caja de `fk_user`; sin `fk_user` → 400; `fecha` con zona → hora local; `ref_local` vacío se guarda NULL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| C2  | `POST cashcontrol/cajaObservacion`                                                                             | Leía el JSON, agregaba y guardaba: dos observaciones simultáneas se pisaban.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `SELECT … FOR UPDATE` dentro de la transacción. Fecha en hora local.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| C4  | `POST cashcontrol/cierreCaja`                                                                                  | Cerraba por `ref_local` cualquier caja, ya cerrada o de otro usuario, y sobreescribía el cierre anterior; sin `fk_caja_local` cerraba la primera caja con `ref_local` vacío; sin `datos` daba 500.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `FOR UPDATE`; si ya está cerrada responde igual sin reescribir (reintentos del POS); S7; sin `fk_caja_local` → 401; sin `datos` → NULL; montos exactos; fecha con zona → hora local.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| C5  | `entradasalidas/create`, `crearReciboCajaPOS`                                                                  | Numeración `MAX()+1` sin bloqueo y verificación de duplicados por `refLocal` con carrera: consecutivos repetidos y movimientos duplicados por reintentos simultáneos. El error de MySQL se devolvía al POS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Los dos procedimientos corren con un candado compartido (`documentos-caja-pos`, `TransaccionesLegado.conBloqueo`). Error interno → 500 genérico, detalle solo en el log. S7 sobre `fk_usuario`/`fk_user`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C6  | `POST pos/ticket/payment`                                                                                      | REPEATABLE READ (deadlocks con 5 a 10 ventas simultáneas); un deadlock se le mostraba al cajero como venta fallida (H8); dos envíos simultáneos de la misma venta podían crear dos facturas (H2); cada venta escribía el CALL con los datos del cliente en `procedimientos.log` (H5); sin `fecha`, la hora UTC; una línea sin `lote` daba 500.                                                                                                                                                                                                                                                                                                                                                                   | READ COMMITTED en la sesión; reintento automático (hasta 3) de deadlocks y lock wait timeouts; candado por `refLocal`; sin log de datos; hora local. Los 50 parámetros del CALL están verificados contra el código real de apipos (`facturacion/vectores/`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B12 | `POST customers/clients`                                                                                       | `limit: 1` devolvía TODOS los clientes (solo limitaba con más de 1); cada búsqueda de cada caja ejecutaba `sp_pos_actualizar_puntos_fidelizacion(0)`, que escribe; fin de mes por defecto en UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `limit` desde 1; el vencimiento de puntos corre como mucho una vez por minuto por proceso y, si falla, la búsqueda responde igual; hora local. Respuesta verificada idéntica a la de apipos sobre la misma base (`sql/diagnostico/comparar-clientes-*`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| C7  | `POST puntosfidelizacion/redimirPuntos`                                                                        | Leía los saldos de puntos sin bloqueo y escribía valores absolutos. **Probado en una copia**: 5 redenciones simultáneas de 30 sobre 100 puntos → 3 aprobadas (90 registrados) pero el lote solo descontó 60: 30 puntos gastados dos veces. También registraba redenciones de 0 o negativas, y `idUser` sin verificar.                                                                                                                                                                                                                                                                                                                                                                                            | Candado por cliente + lotes `FOR UPDATE`; misma prueba: 3 aprobadas, lote con 90 redimidos y 10 restantes, resumen 10. Cantidad > 0; S7 sobre `idUser` (sin él, el de la DOLAPIKEY).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| C8  | `POST customers/createClientPos` / `updateClientPos`                                                           | Al editar, un campo que no venía se borraba: **probado en una copia**, editar solo el teléfono dejó en NULL nombre, documento, dirección, correo, IVA, tipo de empresa y puntos, y después el cliente ya no se podía editar ("No se encontró"). Documento repetido sin bloqueo; `fk_user_creat` fijo en 1; `tipoDocumento` distinto al crear y al editar; `datec` en UTC.                                                                                                                                                                                                                                                                                                                                        | Un campo ausente se conserva; candado por documento al crear; autor = DOLAPIKEY; `tipoDocumento` normalizado igual en los dos casos (`'2'` → `CC`); hora local. El cliente creado es igual al de apipos columna por columna (salvo `datec`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B14 | `POST puntosfidelizacion/productoPuntos`                                                                       | `codigo_barras` es una lista JSON (`["16613","2990000050328"]`) en los 5.030 productos y apipos la comparaba con `=`: un código de barras nunca encontraba el producto.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | El código se busca dentro de la lista. `ProductosService::searchProducto` de apipos tiene el mismo `=`: revisar al portarlo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| C9  | Candados de erp-node (`GET_LOCK`)                                                                              | — (errores de erp-node encontrados al probar contra la base real) `GET_LOCK` devuelve BIGINT y con `bigNumberStrings` llega como `"1"`: se comparaba con `1` y **todos los candados respondían 503** (login del POS, apertura de caja, entradas/salidas, clientes). Además el nombre (base + nombre) podía pasar de 64 caracteres.                                                                                                                                                                                                                                                                                                                                                                               | Se compara `Number(ok) === 1` y el nombre va como SHA-256 (64 caracteres). Tests con el valor real.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C10 | `POST facturepos/bloqueoCotizacion`                                                                            | Leía quién la tenía y guardaba en pasos separados. **Probado en una copia**: 6 cajeros a la vez → 2 recibieron "ok" (los dos creen tenerla) y quedó un tercero. `idUsuario` sin verificar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Factura bloqueada (`FOR UPDATE`) durante la lectura y la escritura: la misma prueba da 1 "ok" y 5 "ya está siendo editada". S7: bloquear a nombre de otro exige ser administrador.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| B15 | `DELETE pos/factures/item/{factura}/{item}`                                                                    | El procedimiento instalado recibe 4 parámetros y apipos le pasa 3: **siempre fallaba** ("Incorrect number of arguments", probado). Además ignoraba los ids de la URL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Se pasa el usuario de la DOLAPIKEY como cuarto parámetro (queda en el evento de la factura); si el cuerpo no trae `fk_facture`/`fk_product` se usan los de la URL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| C11 | Borrados de cotización y `ticket/payment`                                                                      | Un borrado de la cotización podía cruzarse con su venta en curso. El error de MySQL se devolvía al POS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Los borrados usan el mismo candado (por `ref_local`) que la venta de esa cotización; error interno → 500 genérico. `encabezado`: S7 sobre `idUsuario`. Detalle: `ivaActual` con decimal exacto.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B17 | `pos/backup/pedido`, `pos/backup/notaCredito`, `pos/configuracion/limpiar*`                                    | Una fecha con zona horaria o inválida hacía fallar el respaldo (500) y se perdía; `limpiarEventosWss` hacía TRUNCATE (exige permiso DROP); "hace 15 días" en UTC.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Fechas en hora local o NULL; DELETE; hora local. Cualquier DOLAPIKEY puede limpiar eventos y auditoría (igual que apipos): ¿restringir a administradores?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C3  | Login del POS (`login.php`)                                                                                    | — (ya portado) El candado por usuario se liberaba antes del commit: dos equipos simultáneos podían quedar con sesión activa.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | El candado se libera después del commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| C12 | `POST pos/ticket/domicilio`                                                                                    | Dos confirmaciones simultáneas de la misma factura creaban dos domicilios (no hay índice único); aceptaba cualquier `fk_facture` (vacío quedaba en 0).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Candado por factura + `FOR UPDATE`; la factura debe existir (401 "No existe una factura con ese ID."). **Probado en una copia**: 5 simultáneas → 1 domicilio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| C13 | `POST pos/registrarTransaccion`                                                                                | Dos reenvíos simultáneos del mismo (`numero_local`, `id_local`) registraban la transacción dos veces; una fecha con zona ("…Z") se guardaba 5 horas adelantada; un monto no numérico era un 500.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Candado por (`numero_local`, `id_local`); fecha en hora local; monto no numérico → 401. **Probado en una copia**: 5 simultáneos → 1 fila.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C14 | `POST facturepos/actualizarEnPedido`                                                                           | Leía la factura y guardaba `en_pedido` sin bloqueo; la fila de extrafields se creaba con "leer y luego insertar".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Cotización bloqueada (`FOR UPDATE`) y upsert de extrafields.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B18 | `POST pos/autorizacion`                                                                                        | Un PIN vacío buscaba `pin_admin = ''` (autorizaba con el usuario que tuviera el PIN en blanco); el PIN de un usuario dado de baja seguía autorizando.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | PIN vacío no autoriza; solo usuarios activos (`statut = 1`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B19 | `POST sorteos/insertarBoletosDirecto`                                                                          | Un error de la base se devolvía con el texto de MySQL (consulta y valores); `fk_sorteo` no numérico se guardaba como 0; `fecha_registro` iba tal cual a MySQL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Mensaje genérico (el código de MySQL va al log); `fk_sorteo` debe ser un id; `fecha_registro` se valida como `YYYY-MM-DD`. **Probado en una copia**: dos lotes simultáneos con el mismo código → uno entra, el otro 409.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B20 | `POST domicilios/getDomiciliosPos`                                                                             | Rango de fecha hasta `23:59:59`; una fecha inválida se comparaba como texto; páginas con empates en el orden podían repetir filas.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Rango `[inicio, día siguiente)`; fecha inválida → sin resultados; el orden desempata por `rowid`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| C15 | `POST facturepos/cancelarfactura`                                                                              | El procedimiento busca la nota por `ref_local` antes de crearla, sin candado: dos reenvíos simultáneos creaban dos notas crédito. Un error del procedimiento devolvía el SQL completo con sus parámetros.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Candado por `refLocal` y READ COMMITTED (como la venta); el error responde 500 `{status: 0, message}` solo con el mensaje de MySQL. **Probado en una copia** contra apipos: misma respuesta y mismo rechazo de una devolución repetida.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B21 | `POST facturepos/detalleFactura`                                                                               | Con `ref` buscaba `ref LIKE '%texto%'` y devolvía la primera que lo contuviera ("POS1" encontraba "POS10").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Primero el ref exacto; si no hay, la búsqueda parecida de siempre. El detalle (`datosFactura`) es idéntico a apipos en las 58 facturas de mercaboy y en una copia con notas crédito, domicilio, impuestos adicionales y borrador.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| B22 | `facturesPerUser`, `facturesPerProduct`, `pos/factures/list`                                                   | S7: `byUser` de cualquier vendedor sin verificar. Una factura sin `facture_extrafields` tumbaba todo el listado (500); un `metodoPago` guardado que no es lista, también.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `byUser` debe ser el dueño de la DOLAPIKEY o un administrador (403); sin extrafields sale `fk_apertura`/`ref_local` null; `metodoPago` inválido sale `[]`. Respuestas idénticas a apipos en 17 combinaciones de filtros.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| C16 | `POST products/postCreateProduct`                                                                              | Validaba la ref y los códigos y luego guardaba sin candado: dos altas simultáneas con la misma ref terminaban en 500 (índice único) y con el mismo código de barras quedaban duplicadas. La corrección de stock bloqueaba la bodega antes que el producto (deadlock posible) y escribía `reel` leído.                                                                                                                                                                                                                                                                                                                                                                                                            | Candado de altas/ediciones con revalidación adentro; bloqueo producto → existencias; `reel = reel + x` atómico. **Probado en una copia**: 5 altas simultáneas → 1 creada y 4 rechazos 401. Alta, edición y errores idénticos a apipos (respuesta y filas de las 6 tablas).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| B23 | `POST products/searchProducto`                                                                                 | Un `Descuento` del producto que no es número ni porcentaje ("abc") daba 500 a toda la búsqueda.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Cuenta como 0. Búsqueda idéntica a apipos en los 5.030 productos de mercaboy y en una copia con promociones (generales, categoría, exclusivas, regalos tipo 2 y 3), niveles, packs, PUM, variantes, características y retención por producto.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| C17 | Consultas con columnas JSON (erp-node)                                                                         | — (error de erp-node encontrado al probar) mysql2 trataba las columnas JSON como binarias y escribía un aviso por consola en cada fila.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `typeCastComoPdo` las lee como UTF-8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B25 | `GET pos/licencias`                                                                                            | Sin conexión con el facturador, la respuesta incluía el texto interno del error HTTP (URL y detalles del cliente).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Mensaje fijo "Sin conexion con la API de licencias."; el tipo de error va al log. La ApiKey del facturador nunca se devuelve ni se registra.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| S11 | `integros/tomafisica/*`                                                                                        | apipos quitó los permisos que exigía el módulo de Dolibarr: cualquier usuario con DOLAPIKEY podía contar, inicializar, cerrar una toma (moviendo stock) o ver el conteo de otro usuario. Tampoco validaba que el almacén existiera.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Permisos `integros → tomafisica → generar / inicializar / cerrar / pdf_export / ver_otra` con los mismos textos del módulo (respuesta 200 `{success: false, message}`); el administrador siempre puede; almacén validado.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C18 | `integros/tomafisica/guardarLinea`, `cerrarToma`, `inicializarToma`                                            | Las reglas "otro usuario ya contó el producto" y "tienes otra toma pendiente" se revisaban sin candado; el cierre no usaba transacción (encabezado y líneas por separado) y un doble cierre podía crear dos encabezados; la corrección de stock bloqueaba la bodega antes que el producto y escribía `reel` leído.                                                                                                                                                                                                                                                                                                                                                                                               | Candado por toma (almacén + número) para contar, inicializar y cerrar; encabezado y líneas en una transacción; bloqueo producto → existencias y `reel` atómico (servicio de movimientos de inventario compartido con `postCreateProduct`). **Probado en dos copias idénticas**: respuestas, encabezado, líneas, movimientos, existencias y PMP iguales a apipos; dos cierres simultáneos → un encabezado. El PDF lo genera `pdfkit` (mismo contenido; no es el mismo archivo que el de dompdf).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| C19 | `POST preorden/crear`                                                                                          | Verificaba `order_reference` y creaba sin candado (la columna no tiene índice único): **probado en una copia**, 5 envíos simultáneos crearon 2 preórdenes con la misma referencia. `employeeId` de cualquier usuario (S7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Candado por referencia con la verificación adentro: 5 simultáneos → 1 creada y 4 respuestas 409. `employeeId` debe ser el de la DOLAPIKEY o un administrador (403).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C20 | `POST ordenventa/crear`                                                                                        | Sin idempotencia: **probado en una copia**, 3 reenvíos del mismo `refLocal` crearon 3 órdenes. `employeeId` de cualquier usuario (S7); una `fecha` inválida daba 500.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Candado por `refLocal`; un reenvío del mismo `refLocal` del mismo cliente devuelve la orden ya creada (mismos campos). `employeeId` verificado (403); fecha inválida → 401.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R5  | `ordenventa/crear`, `preorden/crear` (`price` DOUBLE sin escala)                                               | PDO guardaba el precio con 14 dígitos (6680.6722689076).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Se guarda el valor completo (6680.672268907563), como en R3. El resto de las filas (órdenes, líneas, preórdenes, extrafields) es idéntico a apipos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S12 | `GET facturepos/dian/actualizarTransaccion/{id}`, `GET facturepos/dian/validarDescripciones/{id?}`             | Rutas **públicas** que escriben en la base: cualquiera en Internet podía regenerar el CUFE de todas las transacciones pendientes (`/0?regenerarCufe=1`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Exigen DOLAPIKEY (la pantalla Documentos electrónicos del ERP ya la envía). Cada factura se arma con candado; el modo masivo no corre dos veces a la vez y no devuelve el texto de las excepciones. Respuestas y filas idénticas a apipos en dos copias.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B26 | `pdfDian`, `GET /api/f/{token}`, `enviarFactura`                                                               | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Mismo contrato. Los datos del PDF son idénticos a apipos; el PDF lo dibuja `pdfkit` (con QR de `qrcode`) en vez de dompdf: mismo contenido y orden, no el mismo archivo. El link público usa `POS_ACTUALIZACION_URL_BASE` (el APP_URL de apipos) + `/api/f/<token>`. El envío queda a nombre del usuario de la DOLAPIKEY (S7) y los errores del correo no se devuelven con su texto interno. `/f/{token}` no tiene el límite de 60/min de apipos (el token es aleatorio de 40 caracteres).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| S14 | `POST /bold/webhook`                                                                                           | Si alguna sucursal tenía Bold en ambiente de pruebas, apipos aceptaba la firma hecha con la llave vacía para **cualquier** cobro: **probado en una copia**, un webhook falsificado marcó como APROBADO un cobro de producción sin pagar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | La llave vacía solo vale para cobros del ambiente de pruebas (un cobro de producción queda igual y se responde `procesado: false`). Cada notificación se procesa bajo candado por cobro (no avisa dos veces).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| B27 | `bold/qr`, `bold/datafono`, `bold/transaccion/{ref}`                                                           | Una referencia propuesta ya usada en dos cobros simultáneos terminaba en 500 (índice único); la llave del link de pagos se usaba sin descifrar; los errores de conexión devolvían el texto interno.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Candado por referencia; llaves siempre descifradas; mensaje fijo sin detalles. Validaciones (mensajes de Laravel en inglés) y estado idénticos a apipos. `expiraEn` sale en hora local (`-05:00`); apipos lo guardaba y devolvía en UTC (B2): un cobro QR creado por apipos y consultado en erp-node durante la transición vería el vencimiento 5 horas corrido.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| S10 | `POST pos/autorizacion`                                                                                        | El PIN de supervisor se podía probar sin límite de intentos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Límite de intentos fallidos por cajero (usuario de la DOLAPIKEY), configurable en `llx_const`: `INTEGROSPOS_PIN_MAX_INTENTOS` (5 por defecto, 0 = sin límite) y `INTEGROSPOS_PIN_MINUTOS_BLOQUEO` (5). Al agotarlos responde 429 `{ message }` sin buscar el PIN; un PIN válido reinicia la cuenta. Contador en memoria del proceso (un proceso PM2 por cliente). Script `sql/2026-11-29_pin-intentos.sql` (opcional).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| S13 | `POST facturepos/enviarFactura`                                                                                | Cualquier DOLAPIKEY enviaba el PDF de cualquier factura a cualquier correo o celular.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Exige el permiso de Dolibarr **Enviar facturas al cliente** (integrospos `enviarFactura`/`write`, id 4000106), que se asigna por usuario o grupo, o ser administrador. Sin él: 403 `{ success: false, error: 'No tiene permiso para enviar facturas.' }`. Script `sql/2026-11-29_permiso-enviar-factura.sql` + descriptor del módulo integrospos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| B8b | `getCierreCaja` (`ventasTotales`)                                                                              | Restaba el cambio (`regreso`) del total en efectivo por método, una vez por cada línea de pago en efectivo; no cuadraba con `mEfectivo`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | El valor del pago ya es el efectivo que queda en caja; el cambio es informativo y no se descuenta en ningún total (decisión del equipo).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B9  | `POST cashcontrol/aperturaCaja`                                                                                | Con un `fk_caja_local` nuevo abría una segunda caja aunque el usuario tuviera otra abierta.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 403 `La caja ya se encuentra abierta [fecha]. Debe cerrar la caja actual antes de abrir una nueva.` (también sin `fk_caja_local`). Reenviar la misma caja sigue respondiendo "Apertura de caja ya existe". Ojo: una apertura creada sin conexión en el POS se rechaza hasta que llegue el cierre de la anterior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| B16 | `DELETE pos/factures`, `DELETE pos/factures/item/…`                                                            | Borraban la cotización o una línea aunque otro cajero la tuviera abierta (`bloqueo_usuario`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Solo si está libre o la bloqueó el mismo usuario, salvo administrador; si no, 409 `{ error }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| B24 | `searchProducto`, `getProductosByPromo`, `postCreateProduct`                                                   | El % del obsequio "lleva N con %" se calculaba con IVA 0; al crear un producto guardaba `localtax1_tx` = IVA y la búsqueda lo sumaba otra vez al precio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | El % del obsequio se convierte con el IVA del producto, igual que el producto principal. Al crear, solo se guarda el IVA que eligió el usuario (`tva_tx`); `localtax1_tx` queda en 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B28 | `GET proveedores/{id}/preordenes/pdf`                                                                          | La cantidad salía con `number_format($qty, 0)`: 2,5 unidades se mostraban como "3".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | La cantidad muestra sus decimales cuando los tiene (2,5; hasta 3 decimales). El resto del PDF tiene el mismo contenido y orden (pdfkit en vez de dompdf).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C21 | Portal de proveedores (`proveedores/login`, `…/productos`, `…/categorias`, `…/preordenes`, `…/preordenes/pdf`) | `throttle` de Laravel con un contador por IP compartido entre todas las rutas; la preorden de proveedor podía duplicarse con dos envíos simultáneos del mismo `order_reference`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Mismos límites por minuto (10, 60, 60, 30, 30) con 429 `Too Many Attempts.`, pero el contador es por ruta e IP. La preorden usa el candado por `order_reference` de `preorden/crear`. Respuestas idénticas a apipos (19 lecturas y 8 escrituras comparadas por HTTP en una copia; filas guardadas idénticas). Claves en argon2 no se aceptan (Dolibarr usa bcrypt; apipos sí las aceptaba con `password_verify`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S16 | `GET integrosone/configuracionUsuario`                                                                         | El aviso por WebSocket ("Configuración usuarios actualizada", a **todos** los conectados) llevaba el hash de la clave, la api_key y el PIN de supervisor del usuario (solo salía con administradores: el WSS rechaza "all" a los demás).                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | El aviso va sin `pass_crypted`, `api_key` ni `pin_admin`, y solo se envía si el usuario es administrador (a los demás el WSS lo rechazaba). La respuesta HTTP al propio usuario no cambia (la APK la usa para entrar sin conexión).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| B29 | `POST integrosapk/app/enviarMensajePedido`                                                                     | Con `enviar_pdf` adjuntaba el PDF de **cualquier** factura (`id_factura`), aunque fuera de otro cliente, a cualquier correo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | El PDF solo se adjunta si la factura es de `id_cliente`; si no, se envía el correo sin adjunto (`adjunto_pdf: false`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| B30 | `POST integrosapk/app/enviarMensajePedido`                                                                     | Buscaba el PDF en `documents/compta/facture/REF/REF.pdf`, carpeta que Dolibarr no usa: nunca adjuntaba nada.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Lo busca donde lo guarda Dolibarr (`documents/facture/REF/REF.pdf`). Un error del servidor de correo ya no se devuelve al cliente (traía servidor y usuario SMTP): queda en el log.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C22 | `GET integrosone/app/clientesCompletos`, `configuracionUsuario`, `enviarMensajePedido`                         | La cartera vencida usaba "hoy" en UTC (de 7 p. m. a medianoche, un día más de mora).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Hoy en hora local. Respuestas idénticas a apipos en 16 casos comparados por HTTP en una copia (vendedor, administrador, proveedor, clientes por asesor) y los mismos correos recibidos por un SMTP local de prueba. Mismos límites de solicitudes (60, 60, 30).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| S21 | Tiempo real (wss, igual en erp-node)                                                                           | (1) `POST /wss/emitir-evento`: cualquier usuario con API key puede enviar **cualquier evento a cualquier usuario** (p. ej. `NotificacionERP` o `cambioProvisional` a otro cajero); Dolibarr lo usa con la clave del usuario en sesión hacia el receptor, y algunas páginas a otros usuarios. (2) `cambioProvisionalAplicado` se reenvía a **todas** las sesiones conectadas (datos de la cotización de un POS a todos). (3) `custom/integrosac` desconecta usuarios revocados llamando a `http://127.0.0.1:3028/wss/desconectar`: en mercaboy ese puerto no existe y **la revocación no desconecta a nadie**. (4) `apipos/wss/eventos_entrantes.log` (59 KB) guarda datos de los POS: borrarlo al apagar el wss. | **Decisión del equipo** para (1) y (2): limitar `emitir-evento` de un no administrador a sí mismo y al receptor, y `cambioProvisionalAplicado` a administradores y al mismo usuario (revisar antes las páginas de Dolibarr que envían a otros usuarios). (3): usar `DOL_MAIN_URL_ROOT./wss/desconectar` como los demás módulos. erp-node mantiene el comportamiento actual para no romper a nadie.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| S22 | Dolibarr (`htdocs/conf/conf.php`)                                                                              | Dolibarr se conecta a MySQL con el usuario **root** (permisos sobre todas las bases del servidor). Cualquier fallo de inyección SQL en un módulo de Dolibarr tendría acceso total.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Crear un usuario MySQL propio de Dolibarr con permisos solo sobre su base y cambiarlo en `conf.php` (y su contraseña).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| S15 | `GET proveedores/{id}/preordenes/pdf`                                                                          | Ruta abierta: con el id del proveedor y el `ref` consecutivo (PRE-AAAA-NNNN) cualquiera descargaba el PDF con los datos del cliente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Exige el token `t` del link o la DOLAPIKEY del proveedor; sin ellos, el mismo 404 "Pre-orden no encontrada.". La creación de la preorden de proveedor devuelve el link en el campo nuevo `pdf_url` (HMAC con la clave de la instancia, no vence). **Quien hoy arme el link solo con `ref` debe pasar a usar `pdf_url`.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| S17 | `POST integrosapk/app/enviarMensajePedido`                                                                     | Con la DOLAPIKEY de un proveedor se enviaba un correo libre desde el remitente de la empresa a cualquier dirección.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Con DOLAPIKEY de proveedor, `email` solo puede ser el correo del cliente o de sus contactos activos (si no, 401 `El correo de destino no está registrado para este cliente`). Los vendedores siguen como en apipos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S18 | `GET integrosone/app/clientesCompletos`                                                                        | Con la DOLAPIKEY de un proveedor devolvía todos los clientes con contactos, notas privadas, movimientos y cartera.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Para un proveedor, mismas claves pero `contactos`, `movimientos` y `cartera_vencida` vacíos y `note_private` ''. Los vendedores, igual que apipos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| S5  | `consultadinamica/*` (4 rutas)                                                                                 | Arma SQL con las consultas guardadas en `llx_informes_cd_consulta` y lo ejecuta en la conexión normal (con permisos de escritura); un error devolvía el SQL y el mensaje de MySQL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Mismas validaciones que apipos y, además, todo el SQL del módulo corre en una transacción `READ ONLY` con límite de 15 s por SELECT (verificado: una escritura es rechazada y una consulta pesada se corta). Un error responde 500 `Error al ejecutar la consulta.` sin SQL ni detalle; una consulta de opciones inválida deja la lista vacía (apipos tumbaba el listado). 37 de 42 casos idénticos a apipos (las 10 consultas reales de mercaboy y 6 de prueba); los 5 restantes son esos 500 sin detalle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| B31 | `POST informes/dashboarddinamico/dashboards/datos`                                                             | Solo conocía las variables de fecha: `{{const:…}}`, `{{constfecha:…}}`, `{{si_modulo:…}}`, `{{user_id}}`, `{{entity}}` y `{{anio_anterior}}` quedaban en el SQL; en mercaboy fallaban 54 de los 57 widgets. `user_id` del cuerpo daba acceso a un dashboard privado ajeno; el SQL corría con permisos de escritura y un error devolvía el mensaje de MySQL.                                                                                                                                                                                                                                                                                                                                                      | Variables iguales a las del ERP (`dashboardInterpolarVariables`): en mercaboy funcionan 55 de 57 (los 2 restantes fallan también en el ERP: módulo de tickets apagado y un SQL que el guard rechaza). S7: `user_id` debe ser el de la DOLAPIKEY o un administrador. SQL en transacción READ ONLY con límite de tiempo; error sin detalle de MySQL. Fechas y variables en hora local.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| B32 | Venta POS (`sp_pos_crear_ticket_v1`)                                                                           | Una cuenta de pago inexistente (o un producto sin fila de stock) dispara el `NOT FOUND` del cursor dentro de un `SELECT … INTO`: el ciclo de pagos (o la revisión de stock) se corta y los métodos siguientes no se registran; la factura queda pagada sin sus pagos.                                                                                                                                                                                                                                                                                                                                                                                                                                            | La venta nativa (`VENTA_POS_NATIVA`, docs/venta-pos-nativa.md) procesa todos los métodos y todas las líneas. Con el procedimiento sigue igual hasta encenderla.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B33 | Venta POS (`sp_pos_registrar_pago`)                                                                            | El consecutivo de pagos `PAYaamm-N` se calcula con `ORDER BY ref DESC` como texto: después de `PAYaamm-9` siempre sale `PAYaamm-10` (en mercaboy, 48 pagos con `PAY2611-10`). Sin índice único, dos ventas simultáneas también podían tomar el mismo número.                                                                                                                                                                                                                                                                                                                                                                                                                                                     | En la venta nativa: orden numérico y candado por mes hasta el `COMMIT`. Verificado: 86 pagos de una carga con 50 ventas simultáneas, 86 referencias distintas y consecutivas. Con el procedimiento sigue igual.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B34 | Venta POS (`sp_pos_aplicar_cupon`)                                                                             | Con `total_field` negativo el cupón se divide en dos y los nuevos se insertan con `fk_soc = 0`, que viola la llave foránea hacia `llx_societe`: la venta siempre falla ("Error SQL [23000] … fk_soc_remise_fk_soc").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | En la venta nativa los dos cupones quedan a nombre del cliente del cupón original (decisión del equipo, 2026-11-30): la venta se completa. Verificado con las pruebas de referencia (`INCLUIR_B34=1`). Con el procedimiento sigue fallando.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| B35 | Venta POS (`sp_pos_crear_ticket_v1`, después del `COMMIT`)                                                     | Si el evento de la agenda, la siembra de la numeración local o el JSON DIAN fallan por SQL **después** del `COMMIT`, el manejador de errores devuelve "Error SQL …" y `idFactura` NULL: el POS ve una venta fallida que sí quedó guardada (con stock y pagos), y nadie reintenta el JSON DIAN.                                                                                                                                                                                                                                                                                                                                                                                                                   | En la venta nativa la contabilidad y el JSON DIAN se encolan dentro de la transacción de la venta (`llx_erp_tareas_factura`, H3) y se ejecutan después del `COMMIT`; un error ahí se registra, la venta responde OK y `ColaFacturasService` reintenta. Requiere `sql/2026-11-30_cola-facturas.sql` antes de encender `VENTA_POS_NATIVA`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B36 | Venta POS (`sp_pos_crear_ticket_v1`, actualizar cotización)                                                    | Lee el estado de la cotización sin bloquearla y numera sin candado. Prueba (`sql/diagnostico/concurrencia-cotizacion.mts`, copia de mercaboy): 5 cajas validando a la vez la misma cotización → **5 respuestas OK, 5 pagos y el stock descontado 5 veces** (15 movimientos para 3 líneas). En producción todavía no ha pasado (0 facturas con stock o pagos duplicados).                                                                                                                                                                                                                                                                                                                                         | En la venta nativa la cotización se bloquea antes de leer su estado y el número se toma con el candado de la resolución hasta el `COMMIT`: 1 OK y 4 rechazos ("La factura ya está validada"), 1 pago y 3 movimientos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B37 | Venta POS: líneas sin totales (**datos de producción**)                                                        | En mercaboy, 293 de 421 líneas de venta tienen `total_ht/total_tva/total_ttc` en NULL y **41 de las 57 facturas validadas quedaron con total 0 aunque se cobraron** (27 y 28 de noviembre, usuarios 1, 4 y 5, numeración local, sin enviar a la DIAN). El POS manda el precio (con y sin IVA) pero no los totales, y `sp_pos_crear_lineas_factura_bulk` los inserta tal cual.                                                                                                                                                                                                                                                                                                                                    | **Corregido en erp-node (2026-11-30):** los totales que faltan se calculan al armar las líneas (para el procedimiento y para la venta nativa) con la regla del POS, base con IVA y pesos enteros (`completarTotales`), verificada contra las 128 líneas que sí traen totales (128/128) y contra lo cobrado en las 41 facturas (41/41). Se registra una advertencia con el usuario para ubicar el POS. **Reparación de las 41 facturas:** `sql/diagnostico/reparar-totales-b37.mts` (sin `--aplicar` solo muestra), probada en una copia: 41 reparadas, totales = lo cobrado, JSON DIAN rearmado con el mismo CUFE. **Aplicada en producción (2026-11-30, autorizada):** 41 facturas reparadas, 0 en cero, 0 líneas sin totales, las 41 con total = lo cobrado (6.866.473 en total), JSON DIAN rearmado con el mismo CUFE, siguen sin enviar (estado -1). Respaldo previo de las filas: `/home/opc/respaldos/b37-antes-reparacion-*.sql`; registro: `/home/opc/respaldos/b37-reparacion.log`. |
| B38 | Tiempo real (`terminal_error` del wss)                                                                         | Inserta `fk_caja_local ?? null` en una columna NOT NULL: un error de terminal sin `fk_caja_local` no se registraba ("Error interno al registrar el error de terminal").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | En erp-node se guarda vacío.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B39 | Numeración (`sp_pos_numerar_factura`, decisión tomada 2026-11-30)                                              | Rellena el menor número libre aunque sea menor que números ya emitidos (en mercaboy hay 309 huecos: **la próxima venta por apipos sale MBOY100020** aunque ya existe MBOY100366) y no revisa el tope (`a`) ni la vigencia de la resolución. Lo usan también las notas crédito (`sp_pos_nota_credito_crear`, rango NCBOY 10000–10001: solo 2 notas) y `sp_pos_cotizacion_validar` (apipos).                                                                                                                                                                                                                                                                                                                       | Decisión: número **siempre creciente**, tomado al final de la transacción, y **rechazo** al pasar el tope o con la resolución vencida. Aplicado en la venta POS nativa (`llx_erp_consecutivos`). Pendiente: mientras apipos siga atendiendo ventas seguirá rellenando hacia atrás; las notas crédito y la validación de cotizaciones de apipos siguen con el procedimiento.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| B40 | Datos de producción: MBOY100009                                                                                | Cobrada 20.000 con total 11.500 (el pago en efectivo parece registrado sin descontar el cambio). Anterior a erp-node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Revisar con contabilidad.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| B41 | Envío a la DIAN (`enviarFacturasDian.php`, fase 4 etapa 2)                                                     | Sin tiempo límite en el token ni en el envío (un facturador colgado detiene el lote para siempre); un 200 que no es JSON deja el documento rechazado (estado 0, nunca se reintenta) con todos sus campos en blanco; el resultado se guarda en consultas sueltas sin transacción.                                                                                                                                                                                                                                                                                                                                                                                                                                 | `EnvioDianService` (aún sin encender): 30 s / 120 s, el 200 no JSON queda pendiente, escrituras en una transacción. Idéntico al script real en todo lo demás (54 documentos, `docs/envio-dian.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| B42 | Lote de envío a la DIAN (tarea programada de Dolibarr)                                                         | Dos corridas a la vez envían el mismo documento (el estado "en proceso" está comentado); los errores se reintentan en cada corrida sin espera ni tope; con la autenticación caída, cada corrida vuelve a intentar con cada documento.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `ColaDianService` (apagada, `DIAN_ENVIO_COLA`): candado de la cola y de la factura, relectura antes de enviar, espera 1 min → 6 h, fallido a los 20 intentos, pausa ante errores de autenticación. Probada con dos instancias a la vez (`docs/envio-dian.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S23 | Dolibarr: variables `__[CONSTANTE]__` en la nota pública o el texto libre de las facturas                      | `isASecretKey()` solo reconoce nombres en inglés: `__[FACTURACIONE_API_CLAVE]__` imprime la clave del facturador en la factura que reciben el cliente y la DIAN (comprobado con el PHP real).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | erp-node (envío DIAN) oculta también nombres en español y valores cifrados (`*****forbidden*****`). En Dolibarr sigue abierto: corregir `isASecretKey` o revisar que ninguna plantilla lo use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| B43 | Dolibarr: `__AMOUNT_TEXT__` y demás montos en letras en español                                                | Salen mal escritos (307.250 → "Tres cien Siete mil dos cien cincuenta").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | No se porta: las facturas que lo usan quedan "no soportadas" en erp-node. Si se necesita, escribir el monto en letras bien (como el del PDF de la DIAN).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| S24 | `sp_pos_dian_armar_json_factura_interna` (cada factura electrónica y POS)                                      | Escribe en `llx_facturacione_dian_debug_log` la clave técnica, el PIN del software DIAN y el código de seguridad de cada factura.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | erp-node (venta nativa, etapa 9) los guarda ocultos (`*****`). Los registros viejos siguen en la tabla: conviene limpiarlos (`UPDATE … SET debug_data = JSON_REMOVE(…)`) o vaciarla, y corregir el procedimiento mientras siga en uso.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Dinero: decimal exacto (ADR 0008)

R1, R2 y R4 quedan resueltos por la regla del ADR 0008: los montos y cantidades
se calculan con aritmética decimal exacta y se responden como número JSON. Pueden
diferir de apipos en los últimos decimales, que en apipos eran error de `float`.
Aplica al portar `pos/actividadesEconomicasIca` (R1), `productos/clientes` y
similares (R2). `getCierreCaja` (R4) y `cierreCaja` ya lo aplican, con `Decimal`
de `@erp/shared`.

## Diferencias generales aceptadas

- Ante un método HTTP no permitido, Laravel responde 405 y erp-node 404.
- En las respuestas con JSON de la base (`responderJsonPhp`), los textos se
  escriben con `JSON.stringify`: no se escapan `/` ni los caracteres no ASCII
  como hace PHP (PHP escribe `\/` y `\u00f1`). El JSON es equivalente para cualquier cliente.
- `carbonParse` acepta solo el formato ISO que genera el POS en Dart
  (`DateTime.toString()` y `toIso8601String()`). Carbon también acepta textos
  como `now`, `tomorrow` u `11/28/2026`; con esos, erp-node responde
  "no es una fecha valida".

### Aplicación web: Contabilidad → PDF de la nota contable y del cierre fiscal

Pedido del 2026-12-07 («sigue con lo pendiente de contabilidad»).

- **El PDF del cierre fiscal es el de la nota contable.** integros usa `dowloadPdf` tipo 3
  (`Documentos::descargarDocumento`) para los dos. Ahora sale de la web:
  - En la ficha de la nota, con **P**: carta u oficio, 1 o 2 copias por página, columna Detalle
    (descripción de las líneas libres) y columna Cuenta.
  - En el historial del cierre fiscal, con **I** sobre el cierre seleccionado: carta u oficio y copias.
  - Rutas `GET /api/web/contabilidad/notas/:id/pdf` (permiso de notas) y
    `GET /api/web/contabilidad/cierre-fiscal/:id/pdf` (lectura de contabilidad; solo notas de cierre).
- **Misma maquetación que TCPDF.** `LienzoTcpdf` (`@erp/dolibarr`) imita lo que usa integros:
  - Los anchos de Helvetica son los de la tabla de TCPDF, no los del AFM de Adobe (la í, por ejemplo).
  - Corta las líneas como `getNumLines`.
  - Usa los márgenes y el salto automático del constructor de TCPDF.
  - Calcula el alto de la celda HTML de las observaciones como `writeHTMLCell` (`<br>`, `<p>`,
    negrita), con vectores medidos en TCPDF.
  - pdfkit pinta el resultado.
- **Comparador** `comparar-nota-contable-pdf.mts`. Corre el `Documentos` real de integros con un TCPDF que
  anota cada celda (`php/nota-contable-pdf.php`) y compara celda por celda: página, posición, tamaño,
  fuente, texto y líneas. Los casos son nota corta en carta y oficio, con y sin columnas, un cierre de 320
  líneas en carta y oficio (11 páginas), un borrador sin asiento y dos copias. Da cero diferencias
  (tolerancia de 0,011 mm por redondeo). En producción todavía no hay notas: el comparador las crea en la copia.
- No se guarda el PDF. integros solo lo guardaba en la descarga en ZIP, que luego lo borraba.

| Tema                         | integros                                                                                                                                                            | erp-node                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Asiento de la nota           | Lo busca solo por `doc_ref`. Cualquier documento de otro tipo con la misma ref se cuela en la tabla y en los totales.                                               | **Corrige integros:** por `doc_type nota_contable` y `piece_num` (comparador: caso «otro documento con la misma ref»). |
| Orden de las líneas          | Sin `ORDER BY`: MySQL las devuelve en el orden de un índice, no en el del asiento.                                                                                  | **Corrige integros:** en el orden del asiento (`rowid`).                                                               |
| Última línea de la celda     | Cuando el alto de la fila es justo el del texto, TCPDF no dibuja la última línea de la celda más alta (`maxh` y redondeo): nombres de cuenta largos salen cortados. | **Corrige integros:** dibuja todas las líneas (en el comparador, 512 celdas cortadas en integros).                     |
| Segunda copia                | La ref, «Nota contable No» y la fecha de la segunda copia van en posición fija, encima de las de la primera.                                                        | **Corrige integros:** van en la cabecera de su copia (prueba de regresión).                                            |
| Columna Facturas             | La consulta de la nota no trae facturas: la columna sale siempre vacía.                                                                                             | Igual (vacía).                                                                                                         |
| Negrita en las observaciones | La dibuja.                                                                                                                                                          | Se escribe como texto normal. El alto es el de integros. Las notas de erp-node guardan texto sin formato.              |
| Logo                         | `mycompany/logos/<logo>` o `theme/common/logos/<logo>`.                                                                                                             | Solo `mycompany/logos/<logo>`.                                                                                         |

### Aplicación web: Configuración → Plan de cuentas → importar y exportar Excel

Pedido del 2026-12-07 («sigue con lo pendiente de contabilidad»).

- **Qué reemplaza.** Porta el asistente de importación de `puc_conf.php` (la revisión `importar=1`, la
  plantilla `importar=2`, la exportación `importar=3`) y `api_integrosconf::cargarArchivo`.
  - En el plan de cuentas: **X** exporta el PUC a Excel y **M** abre el asistente.
  - El asistente tiene dos modos:
    - **Solo auxiliares**: columnas A código y B nombre.
    - **Reemplazar todo el plan**: plantilla de 15 columnas.
  - Al elegir el archivo, la grilla muestra cada fila con su estado.
  - Al seleccionar una fila, abajo se editan su tarifa y su base, o los nombres de los padres que le
    faltan (**D** los crea).
  - Una casilla decide si las cuentas ya registradas toman el nombre del Excel.
- **Rutas.** Todas llevan el permiso `integros.configuracion.write`, como el plan de cuentas.
  - `GET …/puc/plantilla?modo=` y `GET …/puc/exportacion`.
  - `POST …/puc/importacion/revision`: el archivo; no guarda nada.
  - `POST …/puc/importacion`: los auxiliares revisados, con los padres a crear.
  - `POST …/puc/importacion/reemplazo`: el archivo con `confirmar=1`.
  - No hace falta GRANT: `cuentas_contables` y la auditoría ya tenían INSERT, UPDATE y DELETE.
- **Auditoría, como integros.**
  - Cada cuenta creada o cambiada queda en el módulo `puc`, pestaña `importacion`.
  - El resumen del plan va en `puc_plan`: cantidad, activas, ocultas y huella.
- **Comparador** `comparar-puc-importacion.mts`.
  - Por el lado de integros corre su código real: la revisión de `puc_conf.php`, lo que hace `confPuc.js`
    y `cargarArchivo`.
  - Por el lado de erp-node corre el servicio con los permisos de producción.
  - Compara los conteos, el estado de cada fila, el plan que queda y la auditoría.
  - Casos:
    - auxiliares nuevas, existentes y sin padre;
    - con y sin cambio de nombres;
    - crear una cadena de dos padres y uno suelto;
    - reemplazo completo del plan real con cambios.
  - Resultado: cero diferencias.
  - En el modo completo, el banco corre el TRUNCATE de integros sin revisar llaves (ver la primera fila de
    la tabla).

| Tema                                                            | integros                                                                                                                                                                                                                                                              | erp-node                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reemplazo completo en mercaboy                                  | El `TRUNCATE` falla por la llave de `llx_formatos_exogenas` y integros no lo revisa: inserta el plan nuevo encima del viejo y todo queda duplicado (comparador: 6.111 cuentas en vez de 3.056). Donde sí funciona, confirma solo y no se deshace si una cuenta falla. | **Corrige integros:** todo va en la transacción. Las cuentas que siguen conservan su rowid (las exógenas apuntan a él), las nuevas se insertan y las que no vienen se borran.                                                                                                                       |
| Reemplazo que deja cuentas en uso sin crear                     | Lo hace.                                                                                                                                                                                                                                                              | **Corrige integros:** si el archivo no trae una cuenta que usa el sistema, no hace nada (409) y la revisión la muestra. Cuenta como uso: movimientos, plantillas, bancos, ICA, ReteICA, retenciones, cuentas por defecto, exógenas y constantes.                                                    |
| Reemplazo con filas malas                                       | Inserta lo que llegue: textos donde van números, códigos repetidos o de niveles que no existen. La revisión busca los padres en el plan que va a borrar.                                                                                                              | **Corrige integros:** las filas con errores detienen el reemplazo. Un padre que no está en el archivo, un id de catálogo inexistente o un padre que no sigue la regla del código solo avisan, porque el plan real los tiene (60 cuentas con grupos borrados, 5 padres fuera de regla y 1 huérfana). |
| Estado y concepto de autorretención en el reemplazo             | Todas quedan activas y sin concepto (la plantilla no los trae).                                                                                                                                                                                                       | **Corrige integros:** se conservan los del código que sigue.                                                                                                                                                                                                                                        |
| Nombres con espacios a los lados (modo completo)                | Los guarda tal cual.                                                                                                                                                                                                                                                  | Los quita (trim de PHP: el espacio duro se conserva, como en la auditoría).                                                                                                                                                                                                                         |
| Padre vacío en la plantilla completa                            | Queda NULL.                                                                                                                                                                                                                                                           | Se deduce del código.                                                                                                                                                                                                                                                                               |
| Auxiliares: código repetido en el archivo                       | Lo inserta dos veces.                                                                                                                                                                                                                                                 | **Corrige integros:** la segunda fila sale inválida.                                                                                                                                                                                                                                                |
| Auxiliares: código de un nivel que no existe (p. ej. 3 dígitos) | Lo inserta sin padre ni configuración.                                                                                                                                                                                                                                | **Corrige integros:** inválido; nombre de más de 100 caracteres, también.                                                                                                                                                                                                                           |
| Auxiliares: cuenta de 2 dígitos                                 | Queda como raíz, sin padre.                                                                                                                                                                                                                                           | **Corrige integros:** cuelga de su clase, como en la ficha.                                                                                                                                                                                                                                         |
| Padres a crear                                                  | Acepta cualquier prefijo como padre.                                                                                                                                                                                                                                  | **Corrige integros:** cada padre cuelga del inmediato, que existe o también se crea.                                                                                                                                                                                                                |
| Datos de la importación                                         | Confía en lo que calcula el navegador: padre, tipo, grupo, repetida, sin padre.                                                                                                                                                                                       | **Corrige integros:** el servidor vuelve a revisar el archivo contra la base dentro de la transacción.                                                                                                                                                                                              |
| Exportación: «Tarifa (%)»                                       | Lleva la fracción (0,11).                                                                                                                                                                                                                                             | **Corrige integros:** mismo valor con formato de porcentaje (11,00 %).                                                                                                                                                                                                                              |
| Auditoría del PUC (también la ficha)                            | El trim de PHP conserva el espacio duro de los nombres.                                                                                                                                                                                                               | **Corrige erp-node:** la foto usaba el trim de JavaScript; ahora el de PHP.                                                                                                                                                                                                                         |
| Exportar el JSON de auxiliares para otro ambiente               | Botón que descarga padres y cuentas para `scripts/importar_puc_auxiliares_json.php`.                                                                                                                                                                                  | No se portó: la importación de auxiliares hace lo mismo en cada empresa.                                                                                                                                                                                                                            |
| Plantilla de auxiliares                                         | No existe: solo la de 15 columnas.                                                                                                                                                                                                                                    | Se agrega una de dos columnas (código y nombre).                                                                                                                                                                                                                                                    |

### Aplicación web: Contabilidad → Activos fijos

Pedido del 2026-12-07 («sigue con activos fijos y sus cronogramas»).

- **Qué reemplaza.** Porta `activosfijos_list.php` de integros:
  - la lista `getActivosFijosSF`;
  - la ficha `getActivoByIdSF` y `getCronogramaSF`;
  - crear y editar con `saveActivoSF`, que calcula el cronograma como `Depreciacion::generarCronograma` y
    `guardarCronograma`.
  - Los cuatro métodos: línea recta, suma de dígitos, saldo decreciente doble y por producción.
- **Cómo se usa.**
  - En Contabilidad, pestaña Activos fijos: **N** crea un activo.
  - Clic o Enter en un activo abre el panel con su ficha y, debajo, su cronograma.
  - Las cuotas se siguen contabilizando en Cierre fiscal → Depreciaciones.
- **Permisos.** Ver con `integros.activosfijos.read` y guardar con `integros.activosfijos.write` («Ver» y
  «Crear/Actualizar Activos Fijos»; la API de integros no los revisaba).
- **Script de permisos.** `sql/2026-12-07_activos-fijos.sql`:
  - INSERT y UPDATE del activo;
  - INSERT y DELETE del cronograma.
- **Numeración.** La referencia sale de la máscara `INTEGROS_ACTIVOSFIJOS_MASCARA`. Mercaboy no la tiene, así
  que hoy no se puede crear un activo ni en integros ni aquí: hay que configurarla en el módulo Integros (por
  ejemplo `AF{mm}{yy}-{0000000}`). La pantalla lo avisa.
- **Comparador** `comparar-activos-fijos.mts`.
  - Corre el `saveActivoSF` real de integros con el cuerpo que arma `listActivosFijos.js` contra el servicio
    con los permisos de producción.
  - Casos:
    - crear uno por método: con vehículo, póliza, fecha de inicio propia, residuo de redondeo y capacidad;
    - editar solo el nombre;
    - cambiar la vida útil;
    - cambiar el valor con una cuota contabilizada.
  - Compara el activo columna por columna, el cronograma y la auditoría campo por campo.
  - Resultado: cero diferencias, salvo las correcciones de la tabla.

| Tema                                                                                                       | integros                                                                                                                           | erp-node                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Última cuota de línea recta y suma de dígitos                                                              | Redondea cada cuota y la suma no da el costo menos el salvamento: con 1.000 en 3 meses quedan 999,99 depreciados y 0,01 en libros. | **Corrige integros:** la última cuota se lleva el residuo. Se deprecia exactamente el costo menos el salvamento y el valor final en libros es el salvamento.                                                                                             |
| Cronograma que no se puede calcular (valor 0, salvamento mayor que el costo, por producción sin capacidad) | Guarda el activo igual y responde «Activo creado pero el cronograma falló».                                                        | **Corrige integros:** valida antes de escribir. El activo y su cronograma van en la misma transacción.                                                                                                                                                   |
| Editar un activo con cuotas contabilizadas                                                                 | Deja cambiar valor, vida útil y método; el cronograma queda viejo («no regenerado»).                                               | **Corrige integros:** no deja cambiar lo que define el cronograma (valor, salvamento, vida útil, método, capacidad y mes de inicio). Sí deja cambiar el nombre, las cuentas y los demás datos. Para cambiar la depreciación hay que revertir las cuotas. |
| Editar un activo sin cambiar la depreciación                                                               | Borra y vuelve a insertar el cronograma. Se pierden las unidades de producción registradas que aún no se contabilizaron.           | **Corrige integros:** solo regenera si cambió lo que define el cronograma; con unidades registradas aplica la misma regla que con cuotas contabilizadas.                                                                                                 |
| Entidad del cronograma                                                                                     | Queda en 0 (`ActivosFijos` no carga su entidad sin multicompany).                                                                  | **Corrige integros:** la del usuario. El cronograma se borra por activo, así que también reemplaza el que dejó integros.                                                                                                                                 |
| Cuentas                                                                                                    | Ofrece las cuentas activas, también las que tienen subcuentas. No valida en el servidor.                                           | **Corrige integros:** las tres cuentas deben existir, estar activas y no tener subcuentas. Responsable, centro de costo, vehículo, inmueble y póliza deben existir.                                                                                      |
| Centro de costo obligatorio (`MAIN_INFO_COSTCENTER`)                                                       | Solo lo exige el navegador.                                                                                                        | **Corrige integros:** lo exige el servidor.                                                                                                                                                                                                              |
| Ubicación al editar                                                                                        | El formulario no manda la ubicación y queda en NULL.                                                                               | **Corrige integros:** se conserva.                                                                                                                                                                                                                       |
| Vehículo, inmueble o póliza desmarcados                                                                    | Guarda el id elegido antes aunque la marca esté apagada.                                                                           | Con la marca apagada queda 0.                                                                                                                                                                                                                            |
| Capacidad sin método por producción                                                                        | Guarda 0 (el formulario manda 0).                                                                                                  | Queda NULL.                                                                                                                                                                                                                                              |
| Referencia                                                                                                 | Dos activos creados a la vez pueden tomar el mismo consecutivo.                                                                    | **Corrige integros:** se toma bajo candado.                                                                                                                                                                                                              |
| «Dep. acumulada» de la lista                                                                               | Estimación: valor ÷ vida × meses desde el ingreso, sin salvamento ni método.                                                       | **Corrige integros:** suma de las cuotas contabilizadas, y el valor en libros que queda.                                                                                                                                                                 |
| Vida útil                                                                                                  | Sin límite (la columna es SMALLINT).                                                                                               | Entre 1 y 1.200 meses.                                                                                                                                                                                                                                   |
| Inmuebles, vehículos y pólizas                                                                             | Tienen sus propias listas y fichas.                                                                                                | Pendiente: siguen en integros. Aquí solo se eligen para el activo.                                                                                                                                                                                       |
| Regenerar cronogramas en lote (`regenerar-cronogramas`) y borrar activos                                   | Existen en la API, sin botón en la pantalla Syncfusion.                                                                            | No se portaron.                                                                                                                                                                                                                                          |

### Aplicación web: Contabilidad → Activos fijos → Inmuebles, Vehículos y Pólizas

Pedido del 2026-12-07 («sigue con inmuebles, vehículos y pólizas»).

- **Qué reemplaza.** `listInmuebles.js`, `listVehiculos.js` y `listPolizas.js` de integros: la lista
  (`getXxxSF`), la ficha (`getXxxByIdSF`) y crear o editar (`saveXxxSF`).
  - La pestaña Activos fijos de Contabilidad ahora tiene sub-pestañas: Activos, Inmuebles, Vehículos
    y Pólizas.
  - **N** crea; clic o Enter abre el panel, que muestra también los activos fijos que lo tienen asociado.
- **Permisos.** Los de integros: `activosfijosinmuebles`, `activosfijosvehiculos` y `polizas` (read para
  ver, write para crear y editar). La API de integros no los revisaba.
- **Script de permisos.** `sql/2026-12-07_activos-registros.sql`: INSERT y UPDATE en las tres tablas.
- **Comparador** `comparar-activos-registros.mts`: corre los `saveXxxSF` reales con el cuerpo de las
  pantallas de integros.
  - Pasos: crear uno de cada tipo, editarlos, guardar sin cambios y un vehículo sin fechas.
  - Compara todas las columnas y la auditoría campo por campo: cero diferencias, salvo las correcciones
    de la tabla.

| Tema                                           | integros                                                                                                          | erp-node                                                                                                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vehículo sin modelo, o con letras en el modelo | El modelo es un número (SMALLINT) y el formulario manda texto: el guardado falla con «Error creando el vehículo». | **Corrige integros:** el modelo es el año (1900–2100) y es opcional.                                                                                                                    |
| Vehículo sin fecha de matrícula o de licencia  | Guarda la fecha de hoy («para respetar el NOT NULL», pero las columnas aceptan NULL).                             | **Corrige integros:** quedan vacías.                                                                                                                                                    |
| Póliza sin vigencia                            | Guarda hoy como inicio y como fin.                                                                                | **Corrige integros:** las dos fechas son obligatorias y el fin no puede ser anterior al inicio.                                                                                         |
| Placa, referencia o póliza repetida            | No revisa: el mismo vehículo puede quedar dos veces y asociado a activos distintos.                               | **Corrige integros:** no deja repetir la placa (sin importar guiones, espacios ni mayúsculas), la referencia del inmueble ni la póliza en la misma aseguradora. Se revisa bajo candado. |
| Editar un registro que no existe               | Responde «actualizado correctamente».                                                                             | **Corrige integros:** 404.                                                                                                                                                              |
| Textos más largos que la columna               | El guardado falla con un error genérico.                                                                          | Se avisa el máximo de cada campo.                                                                                                                                                       |
| Monto asegurado                                | `floatval`.                                                                                                       | Decimal exacto.                                                                                                                                                                         |
| Lista                                          | Todas las entidades.                                                                                              | Solo la del usuario, con cuántos activos usan cada registro y, en las pólizas, si están vigentes, vencidas o por iniciar.                                                               |
| Eliminar                                       | Solo por la API (`deleteActivo`), sin botón en la pantalla.                                                       | No se portó.                                                                                                                                                                            |

### Aplicación web: Punto de venta → Aperturas y cierres, etapa P1 (consulta)

Pedido del 2026-12-07 («sigue con lo pendiente de la migración»). Contabilidad quedó completa. De los
módulos que seguían «en migración», Punto de venta es el más usado (pedidos de venta: mercaboy no tiene
ninguno).

- **Qué reemplaza.** `integrospos/backend/cierres/cierres.php` y `getCierres` de `CierresApi`, en
  lectura.
  - Una fila por cajero y día, con sus cajas.
  - Debajo, las sesiones del día elegido.
  - Con clic o Enter en una sesión, su informe de cierre en un panel. Es `obtenerDatosCierreApertura`,
    el mismo informe ya portado para el POS.
- **Permiso.** `integrospos.aperturas.read`, el del menú. La API de integros solo exigía una DOLAPIKEY.
- **Sin script SQL.** Solo lee.
- **Comparador** `comparar-aperturas-cierres.mts`: corre el `getCierres` real (agrupado y por sesión)
  sobre una copia con casos agregados (nota crédito, entradas/salidas, medio de pago editado, error de
  sincronización). Da cero diferencias en 12 sesiones y 10 días, salvo las correcciones.
- **Siguen en integros:**
  - P2: el cuadre (guardar, cerrar y reabrir, con su historial). Ver la sección siguiente.
  - P3: los PDF (por fila, por día y del rango).
  - Abrir y cerrar la caja desde el backend.
  - Los datos que reportó el POS (`getDatosPOSVerificado`).

| Tema                         | integros                                                                                                                                           | erp-node                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Facturas que cuentan         | Todas las de la apertura, también borradores y abandonadas.                                                                                        | **Corrige integros:** solo validadas o pagadas, como el informe de cierre.                             |
| Entradas y salidas           | Las del usuario entre la hora de apertura y la de cierre: con dos cajas del mismo cajero a la vez se mezclan.                                      | **Corrige integros:** las de la apertura (`fk_apertura`), como el informe de cierre y el POS.          |
| Notas crédito                | En el día, por `pos_source` = apertura y misma fecha; en la sesión, por `pos_source` = usuario o apertura y la hora. Pueden no coincidir entre sí. | **Corrige integros:** las de la apertura (`fk_apertura` de la nota), iguales en el día y en la sesión. |
| Estado del día               | `MAX(estado)`: con una sesión cerrada y otra abierta, el día sale «Cerrado».                                                                       | **Corrige integros:** abierto mientras alguna sesión lo esté, y sin fecha de cierre.                   |
| Almacén en varias sucursales | La lista por sesión repite la fila.                                                                                                                | **Corrige integros:** una fila por sesión, con las sucursales unidas.                                  |
| Fechas del filtro            | Se arman dentro del SQL con el texto recibido (inyección).                                                                                         | **Corrige integros:** parámetros; rango de hasta un año (por defecto, los últimos 30 días).            |
| Montos                       | `float`.                                                                                                                                           | Decimal exacto.                                                                                        |
| Respuesta                    | Devuelve el SQL ejecutado.                                                                                                                         | No lo devuelve.                                                                                        |

### Aplicación web: Punto de venta → Aperturas y cierres, etapa P2 (cuadre de caja)

Sigue de P1 (pedido del 2026-12-07, «sigue con lo pendiente de la migración»).

- **Qué reemplaza.** El diálogo «Cuadre de caja» de `cierres.php` y, de `CierresApi`: `guardarCuadre`,
  `cerrarCuadre`, `abrirCuadre`, `getLogCuadre`, `getFacturasPostCuadre` y `getMetodosPago`.
- **Pantalla.** Al abrir una sesión, el panel muestra arriba su cuadre y debajo el informe de cierre.
  - Una grilla con todos los medios de pago: sistema, contado (con máscara) y diferencia. Debajo, el
    total contado, el total de la caja y la diferencia.
  - El sistema por medio es lo vendido con ese medio más las entradas y menos las salidas hechas con
    él. El efectivo es el resto del total de la caja, como integros.
  - Botones: Guardar (G o Ctrl+S), Cerrar cuadre (K), Abrir cuadre (A) y Ver cambios (H). En
    «Contado», ↑/↓ y Enter pasan de un medio a otro.
  - Debajo, las facturas sincronizadas después del cuadre y, con H, el historial.
  - La grilla de sesiones tiene la columna «Cuadre» (abierto o cerrado, con candado).
- **Permisos.** Ver: `integrospos.aperturas.read`. Guardar y cerrar: `integrospos.cierre.write`
  («Crear cierres»). Reabrir: `integrospos.reabrirCuadre.write`, como integros.
  - La API de integros solo pedía una DOLAPIKEY para guardar y cerrar.
  - En mercaboy todos los que tienen «Aperturas/cierres» tienen también «Crear cierres»: nadie pierde
    acceso.
- **Script de permisos.** `sql/2026-12-07_pos-cuadre.sql`: INSERT en `llx_integrospos_cuadre_log`.
  - erp_node ya tenía UPDATE en la tabla de sesiones y los permisos de la auditoría.
- **Comparador** `comparar-cuadre-caja.mts`: corre la `CierresApi` real con el cuerpo de
  `listCierres.js`.
  - Pasos: guardar, guardar sin cambios, cambiar medios, cerrar con lo escrito, guardar cerrado,
    abrir, abrir abierto, guardar sin medios, historial y facturas posteriores.
  - Compara las columnas del cuadre, el historial y la auditoría campo por campo: cero diferencias.
    Hay dos esperadas, de las correcciones.

| Tema                                 | integros                                                                                                         | erp-node                                                                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Caja abierta                         | La API guarda y cierra el cuadre (solo la pantalla lo impide).                                                   | **Corrige integros:** 409 «La caja está abierta: el cuadre se registra cuando se cierre.».                                                |
| Cerrar con lo escrito                | Dos llamadas (guardar y cerrar): si la segunda falla, queda guardado y abierto.                                  | **Corrige integros:** una sola operación, con la sesión bloqueada. El historial y la auditoría quedan igual (editar y cerrar).            |
| Nombre del medio                     | Lo manda la pantalla, y decide cuál es el efectivo.                                                              | **Corrige integros:** sale de la cuenta bancaria. El efectivo sigue siendo el primer medio con «efec» en el nombre.                       |
| Medio repetido, negativo o inválido  | Se guarda; la auditoría pisa el repetido.                                                                        | **Corrige integros:** 400 con el motivo. Hasta dos decimales y dentro de DECIMAL(15,2). Los ceros no se guardan, como la pantalla.        |
| Concurrencia                         | Lee, compara y escribe sin transacción.                                                                          | **Corrige integros:** la sesión se bloquea (FOR UPDATE) y todo va en una transacción.                                                     |
| Hora del historial y de la auditoría | `dol_now()` con el PHP del servidor sin zona horaria: UTC.                                                       | **Corrige integros:** hora local. Las filas que ya escribió integros siguen en UTC: en mercaboy hay una (sesión 14, 2026-12-03).          |
| Facturas después del cuadre          | Compara `fechas` (la llena MySQL en UTC) con la hora del historial. Las notas crédito, también por `pos_source`. | La hora del historial se pasa a UTC para comparar y la de sincronización se muestra en hora local. Las notas, por `fk_apertura`, como P1. |
| Montos                               | `float`.                                                                                                         | Decimal exacto; el JSON del cuadre se escribe desde el decimal.                                                                           |

- **Siguen en integros:** P3, los PDF (por fila, por día y del rango). También abrir y cerrar la caja
  desde el backend y los datos que reportó el POS (`getDatosPOSVerificado`).

### Aplicación web: Punto de venta → Aperturas y cierres, etapa P3 (PDF del cierre)

Sigue de P2 (pedido del 2026-12-08, «sigue con P3, los PDF del cierre»).

- **Qué reemplaza.** Los botones de PDF de `listCierres.js` que se ven: por sesión
  (`downloadPdfFilaDB`) y por cajero y día (`downloadPdfFilaAgrupadoDB`, agrupado o detallado), con el
  diseño de `PDFexport` (`PDFAperturaCierre.class.php`).
- **Pantalla.**
  - En el panel de la sesión: «PDF del cierre» (P).
  - Sobre las sesiones del día: «PDF del día (una hoja por sesión)» (D) y «PDF del día (agrupado)» (U).
  - Se abren en otra pestaña.
- **Diseño.** Mismo contenido, orden, medidas y colores que integros:
  - encabezado con la empresa, el logo y el cajero, y pie con «Página X de Y»;
  - marca de agua «NO VÁLIDO» si la caja está abierta, falta el cuadre o no se ha cerrado;
  - resumen de cierre con la columna CUADRE (diferencia por medio frente a lo esperado);
  - resumen general, resúmenes por producto externo y por categoría, impuestos y observaciones;
  - tablas de facturas, notas y entradas/salidas, y «Datos no sincronizados».
  - Se dibuja con pdfkit y DejaVu Sans, la fuente de integros (Helvetica si el servidor no la tiene).
  - No es el mismo archivo, pero cada texto cae en la misma hoja y a la misma altura.
- **Permiso.** `integrospos.aperturas.read`, el de la lista. La API de integros solo exigía una
  DOLAPIKEY.
- **Sin script SQL.** Solo lee; el comparador corre erp-node con el usuario MySQL limitado.
- **Comparador** `comparar-cierre-pdf.mts`. Registra el texto de cada celda del PDF real de integros
  (`PDFexport` por subclase), con su hoja y altura, y lo compara con el de erp-node.
  - Casos: cuadre cerrado, entradas/salidas con medio, nota crédito, pendientes del POS, caja
    abierta, sesión inexistente, día detallado con dos sesiones y día sin sesiones.
  - Resultado: cero diferencias en texto, orden, hoja y altura (hasta 990 textos y 8 hojas). Hay dos
    esperadas, de las correcciones.
- **Siguen en integros:**
  - ~~El informe del rango~~: portado, ver «Informe de cierres del rango» abajo.
  - El modo «comparar POS y ERP» (constante `PDF_COMPARAR_POS_ERP`, apagada en mercaboy).
  - Los PDF con los datos del POS (`downloadPdfFila`, `downloadPdfFilaAgrupado`), ocultos en la
    pantalla.

| Tema                    | integros                                                                                                                    | erp-node                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pendientes del POS      | Pinta como «no sincronizado» todo lo que el POS marcó así al cerrar, aunque ya haya llegado, y lo suma otra vez al sistema. | **Corrige integros:** como su `_procesarDatosParaPDF`, solo lo que no está en el ERP (por `ref_local`; los movimientos por tipo, monto y texto). |
| Facturas que cuentan    | Todas las de la apertura, también borradores y abandonadas (también en impuestos y resúmenes).                              | **Corrige integros:** solo validadas o pagadas, como P1.                                                                                         |
| Día agrupado: validez   | No evalúa el cuadre: sin columna CUADRE y sin «NO VÁLIDO», aunque una caja esté abierta.                                    | **Corrige integros:** no válido si alguna caja está abierta, sin cuadre o con el cuadre sin cerrar; la columna suma los cuadres.                 |
| Día agrupado: contado   | Suma vacío como $0.                                                                                                         | **Corrige integros:** «—» si ninguna sesión tiene contado.                                                                                       |
| Día agrupado: secciones | Sin impuestos, sin observaciones y sin pendientes del POS; con una caja abierta muestra la hora de cierre de otra.          | **Corrige integros:** impuestos sumados por tasa, observaciones de todas y sus pendientes; con una caja abierta, «en curso».                     |
| Sesiones del día        | `DATE(fecha_apertura) = 'día'` armado en el SQL con el texto recibido.                                                      | **Corrige integros:** rango con parámetros; cajero y día validados (400).                                                                        |
| Nombre del cajero       | `CONCAT(firstname, ' ', lastname)`: con el nombre vacío queda un espacio delante.                                           | Sin espacios sobrantes.                                                                                                                          |
| Hora de «Generado»      | `date()` del PHP del servidor sin zona horaria: UTC.                                                                        | **Corrige integros:** hora local.                                                                                                                |
| Montos                  | `float`.                                                                                                                    | Decimal exacto; se redondea solo al escribir.                                                                                                    |

#### Informe de cierres del rango (P3, `downloadPdf`)

Pedido del 2026-12-08: «sigue con el informe de cierres por rango».

- **Qué reemplaza.** El botón «PDF» de la barra de `listCierres.js` (diálogo comprimido o detallado):
  «Informe de Cierres» con el **resumen general de ventas** al comienzo.
  - El resumen trae periodo y total, ventas por cajero, por día (si hay más de uno), medios de
    pago, transacciones, impuestos y los resúmenes por producto externo y por categoría.
  - Comprimido: un bloque por cajero y día, con base, estado, fechas, total, medios, resumen
    general, resúmenes e impuestos.
  - Detallado: una hoja por sesión.
- **Pantalla.** En la barra de Aperturas y cierres: «Informe de cierres» (I) y «Informe detallado»
  (O).
  - Cubren el rango consultado. Con filtros en la tabla, solo las cajas que muestra (integros
    mandaba los filtros de su grilla).
  - Se abre en otra pestaña.
- **API.** `POST /api/web/pos/aperturas/pdf-rango` con `{ desde, hasta, modo, ids? }`. Va por POST
  porque lleva las sesiones de la tabla filtrada. Hasta un año y 5000 sesiones.
- **Comparador** `comparar-cierre-pdf.mts` (los mismos datos de P3):
  - Comprimido del 27 al 30 de noviembre: igual en texto, hoja y altura.
  - Detallado del 2 al 3 de diciembre (6 sesiones, 17 hojas, 1667 textos): igual. La hoja del
    resumen se compara con la de integros; las de cada sesión, con el PDF de la sesión de integros.
  - Esperadas: la base sumada del día y el rango sin sesiones.

| Tema                             | integros                                                                                                                     | erp-node                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Detallado: datos de cada hoja    | Arma cada hoja con lo que reportó el POS (`_procesarDatosParaPDF`): otra cosa que el PDF de la fila.                         | **Corrige integros:** los datos del ERP, la misma hoja que el PDF de la sesión.                |
| Detallado: casillas de tipos     | El diálogo pide Electrónicas, POS, Borrador y Notas crédito, pero `downloadPdf` no las usa en el detallado: no cambian nada. | No se ofrecen.                                                                                 |
| Comprimido: base del día         | La de la sesión más reciente del cajero ese día.                                                                             | **Corrige integros:** la suma de las bases del día, como el PDF del día agrupado.              |
| Comprimido: estado del día       | El de la sesión más reciente: «Cerrado» aunque otra del día siga abierta.                                                    | **Corrige integros:** «Abierto» si alguna sigue abierta (y sin hora de cierre, como integros). |
| Comprimido: total por bloque     | `(int)`: trunca los centavos.                                                                                                | Redondea, como el resto del informe.                                                           |
| Rango sin sesiones               | Arma un PDF con el resumen vacío (periodo « al »).                                                                           | 404 «No hay cierres en ese rango.»                                                             |
| Fechas y filtros                 | `BETWEEN` y filtros de la grilla armados en el SQL con el texto recibido.                                                    | **Corrige integros:** días validados (hasta un año) y sesiones por id con parámetros.          |
| Facturas que cuentan e impuestos | Todas las de la apertura, también borradores y abandonadas.                                                                  | Solo validadas o pagadas, como el resto de P3.                                                 |

### Aplicación web: jornada horaria y aprobación de horas extra (reemplaza custom/nomina: api_jornada, api_aprobacionhoras y getUserSelect de api_horasextra)

Etapa 2 de nómina (primera parte), solo API.

- **Jornada** (`/api/web/nomina/jornada/:idUsuario`, permiso `nomina.liquidador.write`, el de la
  pestaña Perfil de Nómina donde vive): ver, agregar / cambiar / eliminar franjas, asignar un perfil
  de horario de integrosac (o volver a franjas propias), activar / desactivar y limpiar. Devuelve lo
  mismo que el PHP (`jornada`, `segments`, `profiles`, `fcEvents`, `allowedDays`, `schedule_config`).
  Cada cambio deja la auditoría de la pestaña Perfil de Nómina (la foto ya incluye la jornada), como
  `integrosUsuarioTabsDesdeApiNomina`.
- **Horas extra** (`/api/web/nomina/horas-extra`): pendientes, historial y empleados para el selector
  con `nomina.horas_extra.read`; aprobar y rechazar con `nomina.horas_extra.write`. Horas como texto
  decimal.

Corrige Dolibarr:

- La API de jornada no revisaba permisos ni que el usuario existiera; los listados de horas extra
  tampoco pedían permiso.
- Cambiar o borrar una franja de otro empleado respondía éxito sin hacer nada: ahora 404.
- Horas de la franja sin validar: ahora HH:MM, fin después del inicio y sin cruzarse con otra franja
  del mismo día (las horas se contaban dos veces).
- Se guardaba un perfil de horario inexistente (o sin integrosac instalado, como en mercaboy, donde
  no están las tablas `llx_iac_schedule_*`): ahora 404.
- Agregar una franja eran tres sentencias sueltas: ahora una transacción con el usuario bloqueado.
- Horas solicitadas negativas cuando la franja cruza la medianoche.
- Se podían aprobar más horas de las solicitadas o con más de 2 decimales; una solicitud inexistente
  respondía 409 "ya había sido decidida" (ahora 404); `fecha_aprobacion` con `NOW()` de MySQL (ahora
  hora local).
- Aprobar o rechazar una solicitud dada de baja en integrostime (`status = 0`) funcionaba, y la hora
  quedaba aprobada aunque no se viera en ningún listado: ahora 404 (comparador T8a).

Pantalla (T8a): pestaña **Horas extra** de Nómina (con `nomina.horas_extra.read`): pendientes e
historial con rango de fechas y grilla completa; clic en una pendiente abre el panel para aprobar las
horas que se pagan (de 0 a las solicitadas, hasta 2 decimales; acepta coma) o rechazar, con
comentario (`nomina.horas_extra.write`). Comparador `sql/diagnostico/comparar-nomina-horas-extra.mts`:
14 comparaciones, 0 diferencias, 11 esperadas (las correcciones de arriba).

Pantalla (T8b): sub-pestaña **Jornada horaria** del Perfil de Nómina del usuario: semana hábil y
horas por día y por semana, jornada activa, perfil de horario (si integrosac está instalado), grilla
de franjas con agregar / cambiar / eliminar en panel, y limpiar. Cambiar la semana hábil en
Configuración de nómina pide confirmación y limpia la jornada si tiene franjas o perfil (como
`perfil.js`; el perfil web ya publicado la cambiaba sin limpiar). Comparador
`sql/diagnostico/comparar-nomina-jornada.mts` (con las tablas de integrosac creadas en las copias):
18 iguales, 0 diferencias, 11 esperadas.

Hallazgos de T8b:

- **Sin integrosac (mercaboy) la jornada del PHP no funciona**: `getJornada` une
  `llx_iac_schedule_profile`, que no existe; la consulta falla y el PHP cree que no hay jornada.
  Muestra todo vacío y desde la segunda franja falla con `Duplicate entry` (intenta crear la jornada
  otra vez). erp-node revisa si las tablas existen.
- erp-node gastaba un número del autoincremento de `llx_nomina_jornada` en cada franja
  (`INSERT IGNORE` / `ON DUPLICATE KEY`): ahora busca la jornada primero (con el usuario bloqueado).
- Faltaba permiso: eliminar una franja y limpiar la jornada borran de
  `llx_nomina_jornada_segmento`, y `2026-12-08_nomina-escrituras.sql` solo dio INSERT y UPDATE.
  Script `sql/2026-12-09_nomina-jornada-borrar.sql` (GRANT DELETE); sin él, eliminar falla.
- El día no permitido respondía 500 en el PHP; erp-node 400 con el mismo texto.

Pendiente / por decidir:

- Las franjas que cruzan la medianoche (turno nocturno en la jornada fija) se rechazan; el PHP las
  guardaba pero el calendario no las pintaba bien. ¿Se necesitan?
- `viewFormHorasExtra` y `viewFormHorasExtraUser` devolvían HTML (Twig) para modales de Dolibarr: no
  se portan; la aplicación web arma sus pantallas.
- El selector de empleados usa el grupo `NOMINA` por nombre, como la configuración de nómina; el PHP
  usaba la constante `NOMINA_GROUP_ID` y, si no estaba, **creaba** el grupo en una consulta GET.
- `getDominicalesEnJornada` y `getExtraAprobadaClasificada` (los usa el liquidador): portados con
  turnos (`CalculoTurnosService.recargosRotativos`).

### Aplicación web: turnos rotativos (reemplaza custom/nomina: api_turnos y nomina_turnos)

Etapa 2 de nómina, solo API. `/api/web/nomina/turnos/…` con las mismas rutas y cuerpos del PHP
(POST responden 200): lectura con `nomina.turnos.read`, cambios con `nomina.turnos.write`, y
`recargos-rotativos` con `nomina.liquidador.read` (lo llama la liquidación). Horas como texto decimal.
`abrir-periodo` solo crea el período y pinta F / novedades si el usuario tiene `nomina.turnos.write`.

Corrige Dolibarr:

- Las rutas de lectura no pedían permiso.
- Con integrostime activo, un día confirmado a mano sin fichaje no generaba recargo aunque el exceso
  semanal sí lo contaba como trabajado: ahora paga el recargo.
- Abrir un período ya vinculado seguía llenando F / V / I / L / X en las celdas vacías.
- Sin integrostime instalado la grilla no mostraba asignaciones (la consulta unía una tabla que no
  existe): ahora se revisan las tablas opcionales y las marcas cuentan 0.
- Con dos novedades cruzadas, `_quitarDiasSinRegistro` solo miraba la primera.
- Registros inexistentes respondían 500 o un falso éxito (borrar concepto, asignación, período en
  `toggle-vinculo`, horas manuales en un día sin turno): ahora 404.
- Mandar solo una de las dos horas manuales las borraba en silencio: ahora 400.
- Validación de fechas, horas HH:MM, horas DECIMAL(5,2), largos y mes; código duplicado 409 en vez
  de 500. `hhmm` daba horas negativas. `DATE(fecha_hora) = fecha` pasa a rango. Hora local con
  `Reloj` en `tms`, `fecha_vinculo` y `fecha_confirmo`. Bloqueos `FOR UPDATE` y `generarPeriodo` en
  una sola transacción.

Pendiente / por decidir:

- `exportXlsx` e `importar-xlsx-previa/aplicar` no se portan todavía.
- `getPeriodDayBreakdown` aquí solo trae la novedad por día; el desglose completo está en
  `liquidacion-datos` (desglose-dias). Unificar.
- Novedades pinta / libera los días de Turnos con su propio repositorio mínimo
  (`novedades/turnos-novedad.repositorio.ts`); hay que pasarlo a `TurnosService.sincronizarNovedad` /
  `liberarNovedad`.
- ¿`recargos-rotativos` también con `nomina.turnos.read`? ¿Abrir un período con permiso de escritura
  debería ser una acción "generar" aparte (hoy una consulta escribe, como el PHP)?
- Asignaciones y períodos sin filtro de entidad, como el PHP (una entidad por tenant).
- **T8c1, conceptos de turno en la web (2026-12-09):** pestaña "Turnos" de Nómina (permiso
  `nomina.turnos.read`; crear, cambiar y dar de baja con `nomina.turnos.write`). Comparador
  `sql/diagnostico/comparar-nomina-turnos-conceptos.mts` contra `TurnosApi` real (puente
  `php/nomina-turnos-copia.php`): 16 iguales, 0 diferencias, 5 esperadas. El PHP aceptaba mes 13
  (fallaba con "Failed to parse time string") y horas como 25:00; un concepto sin código o
  inexistente daba 500, y dar de baja uno inexistente respondía éxito. erp-node responde 400 / 404.
  El cuadro de turnos (T8c2) y el fichaje (T8c3) siguían en el ERP actual.
- **T8c2, cuadro de turnos en la web (2026-12-09):** vista "Cuadro" de la pestaña Turnos (la otra
  vista es "Conceptos"): una fila por empleado rotativo y una columna por día del período (semana,
  quincena o mes según TIPO_NOMINA), con anterior / siguiente, filtro por rol, vincular /
  desvincular y limpiar (del rol elegido o de todos). Clic o Enter en una casilla abre el panel del
  día: concepto, quitar turno, horas manuales (avisa si se cruzan con horas extra) e historial. Los
  días de novedades y los períodos vinculados son de solo consulta. Comparador
  `sql/diagnostico/comparar-nomina-turnos-cuadro.mts` contra `TurnosApi` real: 30 iguales, 0
  diferencias, 6 esperadas. El PHP mandaba una fecha mal escrita a la base (500), guardaba turnos
  para un empleado inexistente, respondía 500 a horas manuales en un día sin turno, a quitar un
  turno o vincular un período que no existen, y borraba las horas manuales si llegaba una sola
  hora; erp-node responde 400 / 404.
- **Corregido en erp-node (T8c2):** abrir un período que ya existía gastaba un id del
  autoincremento de `llx_nomina_turnos_periodo` (INSERT IGNORE); ahora busca antes de crear. Lo
  vigila el comparador del cuadro (compara los ids de los períodos).
- **T8c3, fichaje y exceso semanal en la web (2026-12-09):** vista "Fichaje" de la pestaña Turnos
  (turno contra marcación real por día, con las marcaciones en el panel) y, en el Cuadro, las
  marcaciones del día, "Sí trabajó (sin fichaje)" y el panel del exceso semanal al abrir el nombre
  del empleado (consultar y confirmar cuántas horas se pagan). Comparador
  `sql/diagnostico/comparar-nomina-turnos-fichaje.mts` contra `TurnosApi` real (con marcaciones de
  integrostime de prueba): 30 iguales, 0 diferencias, 4 esperadas; también compara
  `recargos-rotativos`, que la web no muestra (lo usa la liquidación).
- **Corregido en erp-node (T8c3):** "marcaciones del día" sin una entrada ese día devolvía la entrada
  y la salida del día siguiente, y el informe de fichaje le asignaba a un día sin entrada la salida
  del día siguiente. Los dos lo hacía igual el PHP. La salida del día siguiente ahora solo cuenta
  como la de un turno nocturno que entró ese día. Tests de regresión en `turnos.service.spec.ts`.
  Confirmar sin fichaje uno que no existe: 404 (el PHP, 400). La hora de la confirmación del
  exceso se guarda en hora local (el PHP, en UTC).
- **Permiso nuevo (T8c3):** confirmar el exceso semanal bloquea la fila (SELECT … FOR UPDATE) y
  escribe con INSERT … ON DUPLICATE KEY UPDATE en `llx_nomina_turnos_exceso_semana`; las dos exigen
  UPDATE y producción solo tenía INSERT. Script `sql/2026-12-09_nomina-turnos-exceso.sql`; sin él
  el comparador falla con "SELECT with locking clause command denied" (`SIN_GRANT_NUEVO=1`).

### Aplicación web: novedades: incapacidades, licencias e inasistencias (reemplaza custom/nomina: api_inasistencias y los borrados / listados de api_nomina)

Etapa 2 de nómina, solo API. `/api/web/nomina/novedades` con `nomina.empleados.read` / `.write`:
fecha de regreso, usuarios, listado, licencias / incapacidades / inasistencias por empleado, ausencias
y licencias del período, crear (`POST /`), editar (`PUT :tipo/:id`) y borrar (`DELETE :tipo/:id`),
con `tipo` = `incapacitar`, `licencia` o `inasistencia`. Los GET de borrado viejos
(`inability-delete`, `license-delete`, `absense-delete`) usan la misma lógica de `delete-novedad`.

Corrige Dolibarr:

- No revisaba permisos y aceptaba empleados de otra empresa; inyección SQL en `absenses-list`
  (`where` del cliente).
- Las validaciones de nómina liquidada y de cruces corrían fuera de la transacción: ahora empleado y
  novedad con `FOR UPDATE`.
- Una novedad nueva no pintaba sus días en Turnos hasta reabrir el período.
- El ajuste de días y auxilio de transporte tocaba también nóminas borradas (status 3); auxilio con
  float (ahora Decimal).
- Los borrados viejos no revisaban nómina liquidada y devolvían días de forma distinta.
- Nombres de soporte con `/` o `..` podían mover o borrar archivos fuera de la carpeta del empleado;
  editar sin `soporte` borraba los soportes; enlaces de soporte sin `inability/`.
- Incapacidad con regreso antes del inicio o con 0 días. Errores con código HTTP real.

Pendiente / por decidir:

- **Inasistencia remunerada**: también descuenta días de la nómina en borrador (como el PHP). Parece
  incorrecto según la ley laboral: decidir.
- ~~El auxilio de transporte usa el SMMLV del último año~~: corregido en T7a (ver abajo).
- Borrar una licencia no devuelve las vacaciones que corrió, y editarla no las corre (como el PHP).
- Falta la foto "antes" de la auditoría de la pestaña y de las liquidaciones afectadas
  (`integrosAuditoriaTabs`).
- No hay endpoint para subir soportes: siguen llegando a `temp/` como en Dolibarr. Las URLs de soporte
  son relativas a la raíz web de Dolibarr.
- `GET provisiones/{id}` (código muerto) no se porta.

**T7a (2026-12-09): comparador y pestaña "Novedades".** `sql/diagnostico/comparar-nomina-novedades.mts`
contra el PHP real (InasistenciasApi y los listados de NominaApi): fecha de regreso, registrar
incapacidades, una licencia que suspende unas vacaciones e inasistencias, los rechazos por cruce y por
nómina liquidada, las consultas por empleado y por período, editar y eliminar. Cero diferencias; las
esperadas:

- Errores como 404/409 con el mismo texto (el PHP: status dentro de un 200).
- Los listados viejos (`licenses-list`, `inability-list`, `absenses-list`) devuelven un arreglo, no
  un objeto con claves 1, 2, …; el listado general ya no trae `soportes_json` (solo `soportes`).
- **Corrige Dolibarr: auxilio de transporte del ajuste.** Al registrar, editar o borrar una novedad
  se descuenta o devuelve el auxilio proporcional de las nóminas en borrador. El PHP usaba la última
  fila de `c_salario_minimo_legal_vigente` y, si estaba vacía (mercaboy), 200.000 y SMMLV 1.423.500
  (2025): en 2026 descontaba 6.667 por día en vez de 8.303. Ahora usa los valores del año de cada
  liquidación (`ParametrosNominaService.valoresAnio`: "Valores del año" o las constantes), como el
  liquidador. Prueba de regresión en `novedades.service.spec.ts`.
- El auxilio de la liquidación se guarda en pesos enteros: cada ajuste redondea y, tras registrar y
  borrar varias novedades cruzadas, puede quedar 1 peso de diferencia (también en el PHP). Al volver
  a liquidar la nómina se recalcula.
- Una novedad registrada antes con el auxilio de 2025 se devuelve, al borrarla, con el del año: la
  nómina en borrador puede quedar con unos pesos más de auxilio hasta que se vuelva a liquidar.

Pestaña "Novedades" en Nómina (`nomina.empleados.read`; registrar, editar y eliminar con
`nomina.empleados.write`): listado de todas las novedades con filtros y orden del servidor, panel
para registrar o editar (incapacidad con origen, pago al 100 % y regreso; licencia con su tipo;
inasistencia remunerada, suspensión y concepto; el regreso de licencias e inasistencias lo calcula el
servidor con la jornada y los festivos) y eliminar. Subir soportes sigue en Dolibarr (al editar se
conservan). La pestaña se crea al abrirla (`matTabContent`): su grilla está en la raíz de la
plantilla y Syncfusion fallaba al dibujarla fuera del documento.

### Aplicación web: datos de la pantalla de liquidación (reemplaza custom/nomina: liquidador_list.php y lecturas de api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/liquidacion` con `nomina.liquidador.read`: `pantalla`
(lo que armaba el PHP para Twig), `empleados/:idUsuario` (empleado-grid), `:id/empleados`,
`:id/borrador`, `recurrentes`, `desglose-dias` (period-breakdown), `vacaciones` (checkVacations),
`primas` (checkPrimasPeriodo), `intereses-cesantias`, `retencion/:idUsuario` (payroll/{id}/month) y
`festivos/:anio`. Dinero y horas como texto decimal.

Corrige Dolibarr:

- checkVacations forzaba el fin de febrero al 28: no veía una vacación del 29 en año bisiesto.
- Novedades DATETIME con hora que empiezan el último día del período no se pintaban en el desglose.
- Filas forzadas en la grilla (inactivos aún en la liquidación) sin `es_rotativo`.
- Retención, procedimiento 1: buscaba licencias con el mes sin cero (`'2026-6-15'`) y con el año de
  hoy, así que de enero a septiembre no encontraba nada.
- Totales del semestre (junio / diciembre) con el año de hoy: rehacer diciembre en enero tomaba el año
  nuevo.
- Retención de contratos de servicios truncaba la tarifa con `(int)` (3,5 % → 3 %).
- interesesCesantias usaba el año anterior a hoy y no al del período.

Pendiente / por decidir:

- No se portan (sin uso o código muerto): socialOptions, basic-salary-employess,
  getBaseCotizacionMesAnterior, semesterGaps, payroll/{id}/month/IP, endAnualBonus, checkPrimas.
  nomina-config-anio ya está en valores anuales (solo admin): ¿el selector de año del liquidador lo
  necesita para no admin?
- `festivos/:anio` solo lee `llx_festivos_anios`; el PHP lo refrescaba de Nager.Date en cada GET
  (llamada externa que escribía en la base). Hace falta un POST o una tarea aparte.
- El grupo de nómina se resuelve como `nomina_getOrCreateGroupId` pero nunca se crea en un GET.
- Los totales del semestre incluyen el borrador del mismo período (¿doble conteo?), y diciembre
  devuelve `monthsQty` = 13: confirmar con nómina.
- `configPorAnio` sale ascendente (el PHP, el más reciente primero); `vacaciones[].fechas` en ISO.
- Unificar ayudantes duplicados entre turnos, jornada, novedades y liquidación (festivos, laborables de
  turnos, mensaje de bloqueo por viáticos).

### Aplicación web: conceptos de la liquidación: bonos, deducciones y catálogos de retención (reemplaza custom/nomina: api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/conceptos` con `nomina.liquidador.read` / `.write`:
catálogos de retenciones, ingresos no constitutivos y rentas exentas (generales, semestrales y
adicionales), recurrentes del período, bonos y deducciones por empleado (ver, crear, guardar,
actualizar, desactivar, cuenta contable, quitar) y libranzas del empleado. Los GET del PHP que
borraban pasan a DELETE. Respuestas en JSON real (el PHP devolvía JSON dentro de un texto); dinero
como texto decimal.

Corrige Dolibarr:

- Ninguna ruta pedía permiso y todas las consultas se armaban con datos del cliente (inyección SQL).
- Sin validar valores, fechas, cuentas ni empleados: ahora 400 / 404 en vez de asignaciones huérfanas;
  desactivar o cambiar la cuenta de algo inexistente respondía éxito.
- `ret/additional` aceptaba deducciones sin nombre.
- `saveDeductions` con `{label, rowid, value}` (lo que manda `nomina.js`) guardaba 1.
- Un número JSON 1500.5 se leía como pesos con punto de miles (15005).
- `saveBonus.eliminados` borraba el concepto del catálogo (lo usan otros empleados y nóminas
  guardadas): ahora se desactiva y se quita de todos.
- `deduction/payroll/delete` borraba líneas de nóminas ya liquidadas (`llx_deducciones`): ahora
  desactiva y quita solo la asignación del empleado.
- `tms` en formato de 12 horas o `NOW()`; escrituras de varias sentencias sin transacción.

Pendiente / por decidir:

- `supplies` / `updateSupplies` (recalcular provisiones del mes) van con la etapa de provisiones.
- `bonus`, `bonus-extra` y `bonus/delete` escriben en primas (`llx_prima`) y solo los llamaba
  `FuncPrima.js` por una ruta que no existe (`nominaapi`): van con primas.
- `percentage/{id}` no se porta: columna desde el cliente y `ALTER TABLE` (prohibido).
- `setLibranzas`, `eliminarLibranza` y `libranza-delete`: ya cubiertos por el perfil de nómina
  (etapa 1).
- El bloqueo de deducciones de viáticos lee `gastosviaticos_solicitud_viaticos.fk_deduccion_nomina`
  si la tabla existe; si otro módulo agrega ese gancho hay que sumarlo aquí.

### Aplicación web: guardar y gestionar nóminas (reemplaza custom/nomina: setNewPayroll, draft, listNominas, totalNomina, detalleNomina, borrados e historial de api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/nominas` con `nomina.liquidador.*`: guardar
(`POST /`, base64 `aPayroll` como el PHP), borradores, consulta del listado, estadísticas, total y
detalle de una nómina, historial y campos cambiados, auditoría, log de acciones, quitar un empleado
(`DELETE empleados/:idFila`, permiso delete), anular (`POST empleados/:idFila/eliminar`, status 3,
permiso deletePayroll) y borrar la nómina (`DELETE :id`).

Corrige Dolibarr:

- Dos guardados del mismo período podían duplicar filas o quedar a medias: ahora bloqueo del período y
  una sola transacción.
- Guardar o borrar en un período con nómina validada la sobrescribía: ahora 409.
- El liquidador no pedía permisos.
- ARL, intereses, otros devengos y totales con `Decimal` y el redondeo del PHP, no con float.
- Tablas de detalle que no existen en una instalación hacían fallar el guardado: ahora se omiten.
- Historial duplicado en cada guardado; los campos cambiados ahora se enlazan con `fk_historial`.
- 30/02 en el período pasa al último día real de febrero.
- `listNominas` y `detalleNomina` devolvían el texto SQL en la respuesta.
- Datos inválidos se guardaban como ceros o nulos: ahora 400 `{error}`.

Pendiente / por decidir:

- Al quitar un empleado, el recálculo de la provisión del mes (`ProvisionesNomina::recalcularMes`)
  responde "recalcúlela desde Provisiones" hasta que se porte la etapa de provisiones.
- No portados: `liquidation/rollback/{id}` (necesita anular la contabilidad), `pay-roll-info` (HTML),
  `changeUserOptions` (ya está en el perfil de nómina, etapa 1).
- Hoy el navegador llama a `supplies` después de guardar: ¿lo debe hacer el backend?
- `usuarios_rechazados` siempre `[]` (el PHP tampoco lo llenaba).
- Contabilidad, DIAN y exportaciones (Excel, PDF, ZIP, desprendibles) van aparte.

### Nómina: base común (refactor estructural de `libs/domain/src/nomina`, sin cambios de rutas ni respuestas)

Qué se unificó (antes → ahora):

- **Festivos**: cuatro lecturas de `llx_festivos_anios` (turnos, novedades, liquidación-datos,
  calendario) con formas distintas (Set, Map por año, objeto) → una clase `Festivos`
  (`comun/calendario.ts`) leída por `BaseNominaRepositorio.festivos(anios?)`.
- **Fechas**: copias de `esFecha`, `fechaPeriodoIso`, `periodoDeNomina`, `rangoVigencia`,
  `masDias`/`diasEntre` en turnos, novedades, liquidación-datos, conceptos y liquidación →
  `comun/fechas.ts`. `liquidacion.ts` y `conceptos.ts` conservan sus nombres delegando en comun.
- **Día laborable según la jornada**: `reglaDiaLaborable` (novedades) y `esDiaDescansoJornada`
  (liquidación-datos) → `comun/jornada-laboral.ts`.
- **Desglose día a día del período** (`getPeriodDayBreakdown`): `NovedadesPorDia` de turnos y
  `desglosePeriodo` de liquidación-datos → `comun/novedades-dia.ts`, una sola implementación.
- **Consultas compartidas**: tablas opcionales, columnas, jornadas, turnos laborables, novedades
  del período, grupo de nómina y deducciones de viáticos repetidas en los repositorios de turnos,
  jornada, novedades, liquidación-datos, configuración, conceptos y liquidación →
  `comun/base-nomina.repositorio.ts`. Los repositorios de bloque que ya tenían esos métodos
  (conceptos, liquidación) delegan en la base, así sus specs no cambian.
- **Parámetros** (TIPO_NOMINA, HORAS_MES, horario nocturno, NOMINA_GROUP_ID, salario mínimo…):
  cada bloque leía constantes con sus propios valores por omisión → `ParametrosNominaService`.
- **Turnos de una novedad**: `novedades/turnos-novedad.repositorio.ts` (sincronización mínima
  propia) → `TurnosService.sincronizarNovedad` / `liberarNovedad`.
- **Validación y valores**: `horaValida` (jornada y turnos) → `comun/validacion.ts`;
  `perfil/valores.ts` → `comun/valores.ts` (+ `enteroONulo`); motivo del viático →
  `comun/deducciones-externas.ts`; `str`/`esNumericoPhp` de liquidación → `phpString`/
  `phpEsNumerico` de `@erp/shared`.
- **Módulo**: proveedores agrupados por etapa (`COMUN`, `PERFIL`, `ASISTENCIA`, `LIQUIDACION`);
  exportaciones sin cambios.

Archivos borrados: `turnos/calendario.ts` (+ spec, movidos a `comun/`),
`novedades/turnos-novedad.repositorio.ts`, `perfil/valores.ts` (movido a `comun/`).

Decisiones y diferencias pequeñas aceptadas:

- **Grupo de nómina**: un solo resolvedor. Usa el grupo de `NOMINA_GROUP_ID` si existe en la
  entidad; si no, el grupo llamado "Nómina" (la colación no distingue tildes ni mayúsculas, así
  que encuentra el "NOMINA" de siempre). Nunca lo crea. Horas extra y configuración filtraban por
  `ug.nom = 'NOMINA'`: ahora respetan también `NOMINA_GROUP_ID`; sin grupo, lista vacía.
- **Festivos con valor null** en el JSON no cuentan (`isset` del PHP). Antes novedades y
  liquidación-datos contaban cualquier clave; caso borde sin efecto práctico.
- **Caché de tablas opcionales**: solo se recuerda lo que existe (un módulo se puede instalar con
  el proceso andando).
- **Fechas más estrictas**: horas extra rechaza fechas imposibles (2026-02-30);
  `normalizarFecha` acepta día/mes de un dígito; `fechaPeriodo` exige año de 4 dígitos
  (liquidación mantiene además el mínimo 1900).
- **Constantes enteras** (HORAS_MES, NOMINA_GROUP_ID…) con `phpEntero` (respeta exponente, como PHP).
- **Configuración** comprueba que exista la tabla de Gastos y viáticos antes de consultarla
  (antes fallaba sin el módulo).
- **Sin utilidades de test compartidas**: el repo no tiene esa convención (cada dominio repite su
  `error()`); se dejó igual.
- Fuera de alcance: `prestaciones/` y `recargos/` (otros trabajos en curso); `turnos/recargos.ts`
  y `turnos/horas.ts` conservan su lógica y se integrarán con `recargos/`. `enteroPhp` de
  liquidación sigue propio (pasa por `Decimal`, no es idéntico a `phpEntero`).

### Aplicación web: cesantías e intereses de cesantías (reemplaza custom/nomina: api_cesantias e interesesCesantias de api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/cesantias`: por liquidar, calcular, registrar
(`POST /`), historial, pendientes de egreso, eliminar (`DELETE :idUsuario/:anio`) e intereses
registrados del año (`intereses/:anio`) para la nómina de enero. Todas las fórmulas salen de
`nomina/prestaciones` (docs/nomina-reglas-prestaciones.md).

Corrige Dolibarr:

- Sin permisos; filtros, orden, `idUser` y `year` iban al SQL desde la petición (inyección).
- El año salía de la fecha de hoy (de enero a marzo, el anterior) y el año en curso se cortaba hoy:
  ahora el año es obligatorio y el corte es el 31 de diciembre.
- `guardar` guardaba días, cesantías e intereses calculados en el navegador y el autor del cuerpo
  (`userCreate`): ahora el servidor recalcula con la librería; solo la base se corrige a mano y el
  autor es el usuario de la sesión.
- Se podía registrar un año sin terminar: ahora 409.
- Días: suma de días de nómina, o calendario menos solo ausencias que empezaban después del inicio y
  sin recortar. Ahora días 360 menos todas las novedades no computables recortadas al año (la misma
  regla de primas).
- La base promediaba el devengado con auxilio, prima y vacaciones pagadas: ahora sin ellos, y el
  auxilio del año se suma aparte.
- Duplicado (empleado y año) sin bloqueo: ahora `FOR UPDATE` en una transacción.
- `eliminar` respondía `status: 0` con HTTP 200 en los errores (ahora 404 / 409); el conteo del
  historial no filtraba por el grupo de nómina y el de pendientes era el tamaño de la página.
- Sin integros o sin la columna `fk_egreso` las consultas fallaban.

Pendiente / por decidir:

- **Base:** promedio de lo liquidado en el año más el auxilio del año (como el PHP). ¿Regla de los 3
  meses del art. 253 (último salario si no cambió)?
- **Días:** ahora salen del calendario, no de la suma de días liquidados en nómina; pueden diferir si
  hubo nóminas incompletas. `diasLiquidados` se devuelve aparte para comparar.
- ¿Se necesita registrar antes del 31 de diciembre? Sin salario mínimo y auxilio del año en Valores
  anuales la grilla responde 409.
- No portados: `registrarEgresoCesantias` y `getMetodosPago` (egreso contable al fondo, va con la
  contabilidad); `layoffs` y `endAnualBonus` (código muerto, ruta `nominaapi` inexistente).
- Sin aviso de las fechas legales (consignar al fondo antes del 14 de febrero, pagar intereses antes
  del 31 de enero; si no, se deben dobles). ¿Se quiere?

### Aplicación web: vacaciones (reemplaza custom/nomina: api_vacaciones y nomina_vacaciones_pagos)

Etapa 4 de nómina, solo API. `/api/web/nomina/vacaciones` (`nomina.empleados.read` / `.write`, los
del menú "Liquidar Vacaciones"): empleados (grilla con saldo), registrar (`POST /`), eliminar
(`DELETE :id`), vacaciones de un empleado, historial, pendientes de pago, cálculo del anticipo,
festivos y estadísticas. Fórmulas de `nomina/prestaciones`.

Corrige Dolibarr:

- Sin permisos y aceptaba empleados de otra empresa.
- El valor del lote se guardaba tal como lo mandaba el navegador: ahora lo calcula el servidor
  (`valorVacaciones(baseVacaciones)`).
- Crear una vacación no pintaba la V en Turnos: ahora sí, en la misma transacción con el empleado
  bloqueado.
- Saldo con días calendario / 360 sin descontar nada: ahora días 360 menos inasistencias no
  remuneradas, suspensiones y licencias no remuneradas.
- Borrar sin bloqueo y con `status 300`: ahora `FOR UPDATE` y 404 / 409.
- Anticipo: salud, pensión y fondo de solidaridad con `descuentosEmpleado`; el aprendiz (107) no
  aporta y 106/109 ya no se tratan como aprendiz. Retención validada. Hora local en `tms` y `fecha`.

Pendiente / por decidir:

- La grilla ya no filtra ni ordena por días causados / tomados / disponibles (se calculan fuera del
  SQL); `dias_trabajados` son días 360 que cuentan. Confirmar que suspensiones y licencias no
  remuneradas reducen las vacaciones.
- Base: salario actual (como `salary / 30`); si se decide el promedio para salario variable
  (art. 192), definir de dónde sale el indicador.
- Los días anteriores no suman al valor (como `vacaciones.js`, aunque la ayuda dice lo contrario).
- No se bloquea por nómina validada en esas fechas ni por saldo insuficiente (como el PHP).
- Subir a `prestaciones/`: la excepción "tiempo parcial sin salud" y los aportes del empleador sobre
  el anticipo. Llevar la foto del empleado (`SoportesNovedadService.foto`) a `comun/`.
- No portados: `getMetodosPago` (contabilidad), `exportXlsx` (`registrarEgresoVacaciones` y
  `anularAnticipoVacaciones` pasaron al orquestador de pagos, `docs/nomina-pagos.md`); de `api_nomina`, `vacations*`, `vacationsAvailable`,
  `compare-dates` (solo los usa `vacaciones_cardcopy.php`) y `vacations-pdf` (sin llamadas).
- Falta la foto "antes" de la auditoría (`nominaViaticosAuditoriaDesdeApi('vacaciones')`).

### Nómina: horas extra y recargos con el modelo único (nomina/recargos)

Turnos (recargo del turno, horas extra aprobadas, exceso semanal, horas manuales), las columnas de
horas del guardado de nómina, las constantes que recibe el liquidador y el conteo de horas
solicitadas usan ahora la clasificación y el vocabulario de `nomina/recargos`
(docs/nomina-reglas-horas-extra.md); se borraron `partirNoche`, `minutosEnVentanaNocturna` y el mapa
de columnas propio. Mismos resultados que antes.

Corrige Dolibarr: lo que una hora extra aprobada tenga dentro del turno trabajado del rotativo se
pagaba dos veces (salario + recargo del turno y otra vez como extra). Ahora esos minutos no se pagan
como extra y las horas aprobadas bajan en la misma proporción.

Por decidir (opciones `OpcionesRecargos`, hoy apagadas, mismo resultado que el PHP):

- Partir los turnos en la medianoche (lo del domingo después de las 00:00 sería dominical).
- Ventana nocturna y horas del mes de la ley por fecha (nocturno desde las 19:00 desde el 25/12/2025)
  aunque la configuración diga otra cosa.
- Límite semanal de la Ley 2101 por semana en vez de 42 h fijas.
- Falta la constante del tenant para activarlas. La pantalla del liquidador trae
  `advertenciasHorasExtra` con lo que la configuración no cumple de la ley de hoy (los porcentajes no
  se comparan: unas instalaciones los guardan como factor 1.25 y otras como 25).

Límite conocido: una hora aprobada de madrugada del primer día del rango no se cruza con el turno del
día anterior que pasa la medianoche (ese turno queda fuera del rango consultado).

### Aplicación web: primas de servicios (reemplaza custom/nomina: api_primas y nomina_prima_anticipos)

Etapa 4 de nómina, solo API. `/api/web/nomina/primas` (`nomina.liquidador.read` / `.write` /
`.delete`): grilla de primas por registrar del semestre, registrar, borrar un semestre, pendientes de
egreso, historial, anticipos (causado, disponible y liquidación previa, sin registrar), medios de pago
y estadísticas. Fórmulas de `nomina/prestaciones`.

Corrige Dolibarr:

- Sin permisos; el SQL se armaba con filtros, año y paginación del pedido.
- "Crear primas" guardaba los días y la prima que mandaba el navegador: ahora los recalcula el
  servidor (del pedido solo la base digitada a mano y la nota).
- Se guardaba con la fecha de hoy y el año se leía de ahí: la prima de julio a diciembre registrada
  en enero quedaba en el año siguiente y se podía volver a crear.
- Quien no tenía tipo de contrato no salía en la grilla (`NOT IN` con NULL).
- El fin de inasistencias y licencias (día de regreso) se contaba como ausente: un día de más por
  novedad.
- Sin nóminas liquidadas la base no llevaba auxilio de transporte; la grilla no restaba la prima
  pagada en nómina y el anticipo no proyectaba los días sin liquidar: ahora una sola base.
- Dos registros del mismo semestre a la vez podían duplicar primas: ahora empleados bloqueados y
  comprobación dentro de la transacción.
- Totales del historial y pendientes = filas de la página; medios de pago sin filtro de entidad; hora
  local con `Reloj`.

Pendiente / por decidir:

- No portados: `registrarEgresoPrima`, `registrarAnticipoPrima`, `anularAnticipoPrima` (contabilidad),
  el pago dentro de `guardar` con `metodosPago` (el JS nunca lo manda) y `exportXlsx`. De
  `api_nomina`, `bonus`, `bonus-extra`, `bonus/delete` y `bonusInfo` son código muerto (`nominaapi`).
- Permisos: ahora `nomina.liquidador.*`, pero el menú "Liquidar Prima" se veía con
  `nomina.empleados.read`. Confirmar.
- Base: promedio con nóminas (como el PHP); pendiente la regla del art. 253, igual que cesantías. Los
  días sin liquidar se proyectan con la tasa de las nóminas al salario vigente: confirmar con nómina.
- La grilla arma quincenas 1-15 / 16-30 (supone nómina quincenal): con mensual o semanal marca
  "quincenas sin liquidar" de más.
- Borrar un semestre no revisa egresos en borrador ni si una nómina ya incluyó esa prima (como el
  PHP).
- SMMLV y auxilio salen de `c_nomina_configuracion` por año fiscal; novedades usa
  `c_salario_minimo_legal_vigente`. Unificar.
- Falta la foto de auditoría de la pestaña. Subir a `comun/`: cuentas del rol de nómina
  (`cuentaConcepto`, `rolDe`, `errorCuentaRol`) y `saldoProvision`.

### Aplicación web: liquidación de contrato / retiro (reemplaza custom/nomina: liquidation/{id}, setPdfLiquidation y liquidation/rollback de api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/liquidacion-contrato`: calcular (`GET :idUsuario`, con
`sinJustaCausa` y `finPactado`), aprobar (`POST :idUsuario/aprobar`, guarda y devuelve la
liquidación con `pdf_pendiente: true`) y reiniciar (`POST :idUsuario/reiniciar`). Cálculos de
`nomina/prestaciones` y `nomina/recargos`.

Corrige Dolibarr:

- Sin permisos y aceptaba empleados de otra entidad.
- El año de inicio de cesantías salía de hoy, no de la fecha de retiro.
- Dos valores distintos de intereses de cesantías; `vacaciones_faltantes` (días ÷ pesos × 30) entraba
  en los totales; los totales no sumaban las vacaciones en pesos.
- Vacaciones contaban un día menos y no restaban suspensiones ni licencias no remuneradas; prima y
  cesantías ahora también restan esos días recortados al período.
- Indemnización solo para el contrato 106 (que no es laboral), y además fallaba; ahora art. 64 CST con
  `sinJustaCausa`.
- Contratos civiles (106/109) con prestaciones, auxilio y descuentos de salud y pensión; faltaba el
  fondo de solidaridad.
- `dias_desde_ultima_liq` solo traía la parte de días del intervalo.
- Aprobar una liquidación con egreso desincronizaba egreso y PDF (ahora 409); fecha en formato de 12
  horas con minutos y segundos invertidos; motivo sin validar.
- Reinicio en una transacción con `FOR UPDATE`; período contable cerrado responde 409 (antes HTTP 200
  con status 300).

Igual que Dolibarr 0284074 (2026-12-04): lo pagado en nómina por vacaciones
(`valor_vacaciones_periodo`) se cuenta desde la misma fecha que los días de vacaciones (la "desde" de
Cuadrar valores, `desdeVacaciones`, si se movió). Antes contaba desde el inicio de prestaciones y
restaba vacaciones pagadas antes de esa fecha, dejando el valor en 0. Prueba en
`liquidacion-contrato.service.spec.ts`.

Pendiente / por decidir:

- El PDF (`pdf_generator_liquidador`) se sigue generando desde Dolibarr.
- Reiniciar una liquidación con egreso responde 409 hasta migrar la anulación contable
  (`anularPago_interno`); `liquidacion-nota-sugerida` va con la contabilidad.
- Despido sin justa causa y fecha pactada de fin se guardan en el JSON `liquidation_ajustes`
  (`retiro: {sin_justa_causa, fin_pactado}`); si esa columna no existe no se guardan y la interfaz
  debe mandarlos en cada pedido.
- Porcentajes de horas extra faltantes en la configuración usan el legal por fecha (el PHP usaba
  0 %); intereses al 12 % legal, no la constante `INTERES`; auxilio con la regla ≤ 2 SMMLV.
- El pago de incapacidades (días 1-2 empresa, 3-90 EPS al 66,67 %, desde el 91 al 50 %) está en
  `liquidacion-contrato/novedades-retiro.ts`: llevarlo a `prestaciones/` con PILA y nómina electrónica.
  Por decidir: la ley dice que no puede ser menor al SMMLV y el PHP solo aplica 100 % si el salario es
  ≤ SMMLV.
- Dinero como texto decimal; campos nuevos (`indemnizacion`, `fondo_solidaridad_resumen`,
  `dias_no_computables`, `contrato_civil`, `horas_extras.advertencias`).

**T7b (2026-12-09): comparador y pestaña "Retiro".**
`sql/diagnostico/comparar-nomina-liquidacion-contrato.mts` contra el PHP real (`getLiquidation`,
`getPdfLiquidation` y `setLiquidationInitial` de NominaApi): cuatro empleados (contratos 103, 104 y
105, con inicio de prestaciones, promedio variable, préstamos y bono, y un despido sin justa causa),
aprobar, reabrir lo aprobado, reiniciar y aprobar sin inicio de prestaciones. Cero diferencias; las
esperadas son las correcciones de arriba, y las de los totales se verifican (la diferencia es
exactamente la de las vacaciones en pesos y la indemnización). Además:

- `inicio_cesantia` muestra la fecha con que de verdad se cuentan (el PHP mostraba el inicio de
  prestaciones aunque contaba desde el 1 de enero del año anterior al retiro); mismos días y valor.
- **Corrige Dolibarr: aprobar sin inicio de prestaciones.** El PHP intentaba guardar la fecha de
  ingreso, que Dolibarr entrega como timestamp: el UPDATE fallaba (fecha inválida), no guardaba
  nada y respondía que había aprobado (y generaba el PDF). Y aunque guardara, la liquidación
  reabierta contaba vacaciones y cesantías desde el ingreso, no desde la primera nómina con que se
  calculó. Ahora se guarda el inicio vacío y la aprobada es exactamente la que se vio (prueba de
  regresión en `liquidacion-contrato.service.spec.ts`).
- Campo nuevo `aprobacion` en `GET :idUsuario` (`aprobada`, `razon`, `fecha`, `con_egreso`), de
  `liquidation_status` y `liquidation_reason`.
- Por decidir: si las cesantías de años anteriores nunca se registraron (`llx_cesantias`), la
  liquidación igual cuenta solo desde el 1 de enero del año anterior al retiro (como el PHP).

Pestaña "Retiro" en Nómina (`nomina.liquidador.read` y `nomina.empleados.read`; aprobar y reiniciar
con `nomina.liquidador.write`): buscar el empleado, parámetros (terminación, inicio de prestaciones,
promedio variable con el sugerido, préstamos, bono, despido sin justa causa y fin pactado),
calcular, tarjetas con días, salario, base, devengos, deducciones y neto, y una grilla con cada
concepto y su detalle. Aprobar pide la razón en un panel (exige recalcular si cambiaron los
parámetros); reiniciar con confirmación; con egreso, ambos se bloquean. El PDF, el egreso y la
anulación de una liquidación pagada siguen en Dolibarr. Atajos: K calcular, P aprobar (A en el
panel), Z reiniciar.

### Aplicación web: provisiones (reemplaza custom/nomina: api_provisiones, ProvisionesNomina, la lectura de ProvisionesPagosEntidades y supplies / updateSupplies de api_nomina)

Etapa 4 de nómina, solo API. `/api/web/nomina/provisiones`: consulta del listado, estadísticas,
detalle, auditoría y recalcular (`nomina.provisiones.auditar`), recalcular por nómina y por
liquidación (`nomina.liquidador.write`), vista previa (JSON en vez de la tabla HTML) y pago a
entidades (datos y consolidado). Fórmulas de `nomina/prestaciones`. Quitar un empleado de una nómina
ahora sí recalcula la provisión del mes (`RecalculoProvisionNomina` → `ProvisionesService`).

Corrige Dolibarr:

- `recalcularMes` calculaba fuera de la transacción y sin bloquear la fila del mes: dos recálculos a
  la vez podían insertar dos filas APR. Ahora bloqueo con nombre `nomina:provision:APR-AAAA-MM`,
  `FOR UPDATE` y respaldo del historial + upsert / borrado en una transacción corta.
- `listProvisiones` sin permiso y con filtros y orden de la grilla pegados al SQL.
- Un recálculo fallido después de guardar la nómina responde `status:false` en vez de un error.
- Hora local en `tms` y `datec`; bancos de pago a entidades filtrados por la entidad del usuario;
  fecha o mes inválido 400, provisión inexistente 404 (antes status 300 / 0 dentro de un 200).

Pendiente / por decidir:

- La fila guardada usa `provisionMes` (redondeado al peso); las comparaciones de auditoría y detalle,
  la suma sin redondear (como el PHP). `datos_despues` mantiene el JSON entero del PHP.
- Sin las constantes `CESANTIAS`, `INTERES`, `PRIMA` o `VACACIONES` la tasa cuenta 0 (como el PHP):
  ¿usar las tasas legales de la librería?
- Sin `exempt_from_payment` la empresa cuenta como exonerada (como el PHP): confirmar.
- En `detalle`, ante empate el motivo agregado es el primer código (el `arsort` del PHP era
  impredecible).
- Hoy el navegador llama a `recalcular-por-nomina` después de guardar; `NominasService` solo recalcula
  al borrar. ¿El guardado debería recalcular solo?
- No portados: `pagoEntidades/pagar` y `/anular` (egresos contables), `pila/revisar`, `pila/config` y
  el cruce PILA de `detalle` (`avisos_pila: []`, etapa 5), `getPdfProvision`, Excel y
  `GET /provisiones/{id}` (código muerto).

### Nómina: una sola lectura de las novedades que no cuentan para prestaciones

Prima, cesantías, vacaciones y liquidación de contrato leían por su cuenta las inasistencias no
remuneradas, suspensiones y licencias no remuneradas, con criterios distintos. Ahora las cuatro usan
`BaseNominaRepositorio.novedadesNoComputables` (comun): la fecha final de inasistencias y licencias es
el día de **regreso** (no cuenta, como en Turnos) y la licencia no remunerada se identifica por
`c_licencias.code = 1`.

Corrige Dolibarr (y diferencias entre los ports): las cesantías contaban el día de regreso como
ausente (un día de menos por novedad) y la liquidación de contrato buscaba la licencia por
`fk_object = 100` (el rowid de los datos de instalación, que puede no coincidir).

Los intereses de cesantías que recibe la pantalla de liquidación (`intereses-cesantias`) salen ahora
del bloque de cesantías (`CesantiasService.interesesRegistrados`), en pesos enteros como antes.

### Aplicación web: desprendible de pago de nómina (reemplaza custom/nomina: getPdfPayroll, exportDesprendibles, exportZipEmpleados, desprendibles-correo-datos, desprendible-correo-enviar y liquidador_document.php)

Etapa 3 de nómina, solo API. `/api/web/nomina/desprendibles` (`:id` = fila del empleado en
`llx_nomina_liquidador`, `:idNomina` = `llx_liquidaciones_totales`):

- `GET :id/pdf` (en línea) y `GET :id/contenido` (lo que dice, sin dibujar): `nomina.liquidador.read`.
- `GET nominas/:idNomina/zip` (un PDF por empleado no excluido, `<cédula> <apellidos> <nombres>.pdf`,
  y `NO_GENERADOS.txt` con los que fallen) y `POST zip` `{ids}` (`Nomina_empleado_<id>.pdf`):
  `nomina.liquidador.read`.
- `GET nominas/:idNomina/correo[?fk_user=]` (remitentes, plantillas `nomina_send`, variables y
  empleados con su correo validado, formato y MX): `nomina.liquidador.read`.
- `POST nominas/:idNomina/correo` (UN empleado por llamada; `directo: 1` usa la plantilla y el
  remitente predeterminados): `nomina.liquidador.write`. Deja el historial de la liquidación con la
  acción `correo` (`NominasService.registrarAccion`).
- `GET :id/documentos` y `GET :id/documentos/:nombre[?ver=1]` (`documents/nomina/liquidador/<ref>`,
  solo consulta): `nomina.liquidador.read`.

El contenido (`desprendibles/desprendible.ts`, puro) y el dibujo (`desprendible-pdf.ts`, pdfkit,
Times, A4) van aparte: mismo orden, textos y tamaños que `writeFilePayroll`. El PDF se genera en
memoria; el correo lo adjunta sin pasar por disco. El logo sale de `logoEmpresaPdf` (ahora exportado
por `@erp/domain/compras`).

Corrige Dolibarr:

- Nada pedía permisos y el SQL se armaba interpolando el id.
- **Total neto**: `$object->total_neto =+ $interes` cambiaba el neto por el interés de cesantías.
  Ahora sale el `total_neto` guardado (que ya incluye los intereses) y la línea "Interés de
  cesantías" sale de `intereses_cesantias` de la fila cuando es mayor que 0. Antes solo salía si el
  período empezaba el 16 de enero, por `if ($conf->global->TIPO_NOMINA = 2)` (asignación, no
  comparación) y leyendo `llx_cesantias` del año anterior.
- **Salario básico**: el `basico` de la fila (el del período), no `u.salary` (el actual, que cambia
  con los aumentos). Si la fila no lo trae, el actual.
- **Días por novedad**: sumaba los días completos de toda incapacidad, licencia o inasistencia que
  tocara el período, también la parte de otro período, y contaba la que regresaba el primer día
  (`fin >= inicio`). Ahora la fecha final es el día de regreso (como Turnos y `novedadesNoComputables`)
  y, si la novedad cruza el período, solo cuentan los días calendario de adentro; las observaciones
  muestran esos mismos días.
- La consulta de rentas exentas tenía un error de SQL (`re.rowid re.label`) y las tres consultas de
  retenciones no se imprimían: no se portan.
- El encabezado de la empresa con correo, web y teléfono se montaba sobre el título (Y fija 24): el
  título baja si hace falta.
- `exportZipEmpleados` omitía en silencio las filas que no se pudieran generar: ahora van en
  `NO_GENERADOS.txt`; dos empleados con el mismo nombre ya no se pisan en el ZIP.
- Los errores del envío (sin correo, correo inválido, sin remitente, sin asunto, correo desactivado,
  fallo SMTP) salen como `{error, email}` con 4xx/503 en vez de `status: 0` con 200.

Pendiente / por decidir:

- **Permiso para enviar**: se pidió `nomina.liquidador.write` (el PHP no pedía nada). Confirmar.
- **Formato de los valores**: `price()` en es_CO con al menos min(`MAIN_MAX_DECIMALS_UNIT`,
  `MAIN_MAX_DECIMALS_TOT`) decimales (`1.750.905,00`). Comparar con un PDF real de Dolibarr de la
  misma instalación (no se pudo ver el PDF generado: el servidor no tiene con qué rasterizarlo).
- `addUserAction` ("El usuario X presionó el botón para Crear Liquidaciónes…", hora en formato de
  12 h) no se porta: ver el PDF no deja rastro. ¿Hace falta registrarlo?
- La pestaña Documentos es solo consulta (subir y borrar quedan para cuando haya pantalla).
- Sin filtro por entidad, como el resto de la nómina (una entidad por instalación).
- Variables de correo: solo las de `NominaCorreo::variables()`; las comunes de Dolibarr
  (`__MYCOMPANY_*__`, `__USER_EMAIL__`…) no se sustituyen.
- El MX se consulta con el DNS del servidor; si el DNS no responde se da el dominio por bueno.

### Aplicación web: exportaciones del listado de nómina (reemplaza custom/nomina: exportXlsx, exportPdf, exportZipNominas y exportMergeNominas de api_nomina)

Etapa 3 de nómina, solo API. `/api/web/nomina/exportaciones` (todas `POST`, `nomina.liquidador.read`,
descarga como adjunto): `xlsx` (`{idNomina}`), `pdf` (`{idNomina}`), `zip` (`{ids}`, un PDF por
nómina) y `pdf-combinado` (`{ids}`). Usan `NominasConsultasService.detalleCompleto`: el archivo trae
lo mismo que la consulta en pantalla. Cada PDF deja su línea en `llx_user_historial`, como el PHP.

Corrige Dolibarr:

- TOTALES del Excel solo en algunas columnas: ahora todas las de dinero (prima, vacaciones,
  licencias, otros devengos, intereses de cesantías).
- Consolidado del PDF: "Bonificación ocasional" siempre 0, "Retención" mal sumada y "Otras
  deducciones" con el valor del último empleado; ahora sumado con Decimal.
- "Salario básico" mostraba el devengado (duplicado con "Salario devengado"); faltaban prima,
  vacaciones, licencias y otros devengos (ahora en "Otros devengos") y los intereses de cesantías: el
  total devengado y el neto ahora cuadran con sus columnas.
- Las celdas medían 368 mm y se salían de la página; dos nóminas con la misma ref (o sin ref) se
  pisaban en el ZIP; hora del log en formato de 12 horas; sin permisos.

Pendiente / por decidir:

- `CrearColillaXls.php` no se porta: nada lo llama y está roto (`$liquidacion` sin definir).
  `excel_custom.modules.php` no lo usan estas exportaciones.
- ZIP y PDF combinado no tenían quién los llamara en el PHP; se portaron igual. El combinado ya no
  fusiona PDFs (TCPDI): dibuja todas las nóminas en un documento, cada una desde página nueva.
- Límites nuevos: 60 nóminas por petición (las que no existen se saltan) y 4.500 filas en el Excel
  (413).

### Aplicación web: pantallas de nómina N0 y N1 (configuración, perfil y cuentas del empleado)

Pantallas web sobre la API de nómina de la etapa 1 (ver `docs/nomina.md`, "Pantallas web"). Solo se
muestran con `NOMINA_WEB=true` (la sesión devuelve `funciones: ['nomina']`).

- Configuración: "Bonos y Deducciones" e "Información bancaria básica" de `configuracion.php` quedan
  en una sola grilla de empleados; el panel del empleado edita banco, bonos y deducciones.
- Seguridad social y Conceptos: grilla + panel con el tercero y las cuentas por rol (búsqueda en el
  PUC). La columna "Configuración por roles" cuenta los roles con cuentas.
- Perfil de Nómina: cada dato se guarda al cambiarlo, como en Dolibarr. Pendientes en Dolibarr:
  jornada horaria (N7), certificado 220 (etapa 5) y soportes de las deducciones.
- **Decisión pendiente:** la búsqueda de terceros del perfil y de las libranzas usa la de
  configuración (`nomina.empleados.write`); quien solo tiene `nomina.liquidador.write` no ve
  sugerencias. ¿Abrirla a ese permiso?
- SQL que corre el usuario antes de encender: `sql/2026-12-08_nomina-escrituras.sql`.

### Aplicación web: listado de nómina e historial (N2)

- Liquidaciones: reemplaza la grilla de `liquidador_list.php` (filtro de año y mes, tarjetas del
  año). El panel de una liquidación muestra sus totales y los empleados; sin validar permite quitar un
  empleado o eliminar la liquidación (`nomina.liquidador.delete`, queda en el historial).
- Pendiente para N3 (liquidador): crear, editar, validar, separar por centro de costo, descargar
  Excel / PDF / colillas (ZIP) y el asistente de "¿qué falta?" de la configuración.
- Historial: liquidaciones (clic: cambios campo a campo) y acciones de los usuarios
  (`logs_list.php`). Mismos datos que Dolibarr.

### Nómina: cálculo de la liquidación en el servidor (N3a: calcNetPay de nomina2.js)

En Dolibarr el liquidador calcula en el navegador y la API guarda lo que llega. `libs/domain/src/
nomina/calculo/` lleva al servidor el cálculo por empleado (salario devengado con incapacidades y
descansos de vacaciones, auxilio de transporte, extras, devengos, salud, pensión, fondo de
solidaridad, deducciones y neto) y el período y los días trabajados, con los mismos redondeos que el
JavaScript (`nrnd`, `parseInt`). Comparador `sql/diagnostico/comparar-nomina-calculo.mts`: ejecuta las
funciones originales de `nomina2.js` (con moment.js) en Node; 200.000 casos generados, cero
diferencias.

Corrige Dolibarr:

- Coma flotante: un valor exacto terminado en ,5 (p. ej. auxilio 249.095 / 30 × 15 = 124.547,5)
  quedaba en ,4999… y bajaba; con `Decimal` sube (1 peso, o 10 en el fondo de solidaridad). En el
  comparador, 2,7 % de los casos, todos clasificados como esperados.
- Un valor que llegara como texto se concatenaba en vez de sumarse (`7 + "3.75"` = `"73.75"` días):
  el servidor trabaja con números.

Decisiones pendientes (hoy se replican tal cual):

- `nrnd` deja en 0 todo lo menor que 1 peso, **incluido un neto negativo** (deducciones mayores que
  lo devengado): ¿mostrar el saldo negativo o un aviso en vez de pagar 0 en silencio?
- `origenIncapacidad === 1` es estricto: si llega `'1'` como texto la incapacidad se paga como ARL.
- Incapacidad EPS al 66,67 % sin el piso del salario mínimo diario (solo es 100 % si el salario es el
  mínimo).
- Tiempo parcial: suma `(salario / 30 × 7 / 6) × 4,33` a cualquier número de días y no cotiza salud;
  confirmar la regla con nómina.

### Nómina: novedades y horas extra del liquidador en el servidor (N3b)

`calculo/novedades.ts` (recalcularNovedades, cargarRecurrentesPeriodo, checkInteresesCesantias) y
`calculo/horas-extra.ts` (calcValorHE, dominicalSoloRecargo, _revalorizarDominicales con la fórmula
única de `recargos/`). El comparador `comparar-nomina-calculo.mts` ejecuta la función original
`recalcularNovedades` con las respuestas de las consultas simuladas, y las de horas extra: sin
diferencias.

Corrige Dolibarr (diferencias esperadas en el comparador):

- Licencias y vacaciones: el mismo redondeo exacto de ,5 que N3a.
- Dominicales con detalle por días: el JavaScript redondeaba cada día y sumaba; ahora la categoría se
  redondea una vez (regla única de `docs/nomina-reglas-horas-extra.md`). 1 a 2 pesos; en el
  comparador, 17 % de los casos de horas extra.

Pendiente: las libranzas del período (`abrirLibranza`) van con la pantalla del liquidador (N3d).

### Nómina: retención en la fuente del liquidador en el servidor (N3c)

`calculo/retencion.ts`: los cuatro caminos de `abrirRetencion` en `nomina2.js` (el cálculo vive ahí,
no en `FuncNomina.js`): honorarios (valor del servidor), procedimiento 1 (asistente de 4 pasos con la
tabla del art. 383), procedimiento 2 fuera de junio y diciembre (porcentaje guardado) y en esos meses
(recálculo semestral), con el modo quincenal (dividida / completa). Los valores que el usuario digita
en los catálogos del asistente entran como parámetro. El comparador ejecuta el asistente original
(cada paso avanza solo): 50.000 casos sin diferencias; esperadas por coma flotante (≤ 1 peso, o 1.000
en los pasos que el procedimiento 2 redondea a miles).

En mercaboy (copia del 2026-12-07) ningún empleado tiene método de retención y ninguna de las 343
liquidaciones guardadas tiene retención: lo de abajo no ha afectado pagos.

Decisiones pendientes (hoy se replica tal cual):

- **Procedimiento 2: el porcentaje sale dividido otra vez por la base en UVT**
  (`(retención / base) / UVT de la base × 100`). Con una base de $10.000.000 el porcentaje es 0,06 %
  en vez de 12,88 %: la retención queda en unos $6.000 en vez de $1.288.000. Parece un error; confirmar
  con contabilidad antes de corregirlo.
- Salud y pensión no constitutivas: siempre el 4 % del salario básico, no lo descontado en la nómina
  (ni el 0 de pensionados o aprendices).
- La renta exenta del 25 % se limita solo con el tope mensual de 420 UVT (procedimiento 1) o 5.040
  UVT (procedimiento 2); no aplica el tope anual de 790 UVT.
- `nrnd(·, 3)` redondea a miles los pasos del procedimiento 2 y la licencia (no a 3 decimales).

### Nómina: liquidador en el servidor, `POST /api/web/nomina/liquidacion/calcular` (N3d-1)

`LiquidadorService.calcular` arma la nómina del período sin el navegador: empleados del centro de
costo (con sus descendientes), configuración del año, novedades, vacaciones, prima, intereses,
recurrentes, horas extra y valores digitados por empleado, y la retención si se pide (con los
catálogos del asistente). Devuelve las filas con la forma de `nomina2.js`, listas para `POST
/nominas`. No escribe. Permiso `nomina.liquidador.read`.

Validación con datos reales (copia del banco): la primera quincena de abril de 2026 calculada en el
servidor contra la liquidación NOM-2026-4-I guardada desde Dolibarr: 48 de 48 empleados iguales salvo
**1 peso** de auxilio de transporte (249.095 / 30 × 15 = 124.547,5: Dolibarr paga 124.547 por coma
flotante, el servidor 124.548).

**Decidido (usuario, 2026-12-09):** se deja el redondeo exacto (124.548): 1 peso más por quincena
que Dolibarr a quien recibe auxilio, y en general los valores exactos terminados en ,5 suben.

Pendiente: horas automáticas de turnos (prefetchRecargosRotativos; mercaboy no usa turnos), libranzas
del período (hoy como valor digitado) y que `POST /nominas` recalcule en el servidor en vez de confiar
en los valores que llegan.

### Aplicación web: liquidador de nómina (N3d-2)

Pestaña Liquidaciones → "Nueva liquidación" (`nomina.liquidador.write`): período (año, mes, quincena o
semana), centro de costo, fecha de pago (el cierre, hacia atrás si cae en domingo o en sábado L-V) y la
grilla de empleados calculada en el servidor (`POST /liquidacion/calcular`). Clic en un empleado:
panel con días a descontar, excluir, horas extra por tipo, devengos y deducciones digitados y "Calcular
retención". Guarda con `POST /nominas` (activa o borrador) y, si es activa, recalcula la provisión del
mes (`POST /provisiones/recalcular-por-nomina`), como Dolibarr.

Corrige / cambia:

- El cuerpo JSON de `/web/nomina/nominas` y `/web/nomina/liquidacion` admite hasta 4 MB (con el límite
  por defecto de 100 KB, 48 empleados ya no cabían: 112 KB).

Verificado en el banco: mayo de 2026 quincena 1 calculado y guardado como borrador (NOM-2026-5-I):
el neto y la fila de un empleado con 2 horas extra y un bono quedan iguales a lo calculado.

Pendiente (sigue en Dolibarr o por hacer):

- Editar una liquidación guardada (rehidratar lo digitado: `:id/borrador`), separar por centro de
  costo, plantilla Excel de novedades, desprendibles (ZIP / correo), Excel y PDF.
- Retención: los valores de los catálogos del asistente (rentas de trabajo, no constitutivos, exentas)
  aún no se digitan en la web; se calcula con ellos en cero.
- Libranzas del período automáticas y horas automáticas de turnos.
- Validar y contabilizar (etapa 5).

### Aplicación web: editar liquidaciones guardadas (N3d-3) y desgloses del guardado

- `GET /api/web/nomina/liquidacion/:id/edicion` (`LiquidadorService.abrir`, como hidratarBorrador):
  período, centro de costo, fecha de pago y lo digitado de cada empleado (horas, devengos,
  deducciones, días quitados con su motivo, salario básico guardado y el detalle de los ocasionales).
  Los activos que no estaban en la liquidación quedan excluidos; al calcular la editada entran también
  los guardados que hoy están inactivos. En la web: "Editar en el liquidador" (o "Ver", si está
  validada) en el detalle de una liquidación; el período queda fijo.
- Corrige lo publicado en N3d-2 (nadie había podido guardar en producción: falta el GRANT): la fila
  no llevaba los desgloses que el guardado registra por concepto. Ahora lleva
  `deduccionesRecurrentesJson` y `bonosRecurrentesDetalle` (recurrentes por concepto), `vacacionesDetalle`
  (pagos de vacaciones: sin él se podrían volver a pagar), `bonosOcasionalesJson` /
  `deduccionesOcasionalesJson` (concepto y cuenta; una línea con el concepto por defecto si no hay
  detalle) y el motivo del ajuste de días. Las libranzas dejan de digitarse: llegan de la pantalla con
  sus cuotas y se abonan al guardar, como en Dolibarr.
- La web ya no guarda "borradores": siempre guarda activa (editable hasta validarla), como el
  liquidador de Dolibarr.

Verificado en el banco: NOM-2026-4-I (guardada en Dolibarr) reabierta y recalculada: 48 de 49 iguales
(±1 peso; el otro es un empleado al que la prueba le cambió la fecha de ingreso). NOM-2026-5-I guardada,
reabierta (recupera horas, bono y salario), editada (deducción ocasional con concepto y 1 día menos con
motivo) y guardada sobre la misma liquidación: 48 filas, sin duplicados, conceptos registrados.

**Pendiente en la API de guardar (de la etapa 4):** `POST /nominas` acepta `status: 0`, pero esas filas
quedan invisibles para el guardado y el borrador (solo miran estados 1 y 2): un segundo guardado del
mismo período falla por referencia duplicada. ¿Quitar el estado 0 o tratarlo como los demás?

### Aplicación web: catálogos del asistente de retención en el liquidador

- Con "Calcular retención" activo, el panel del empleado muestra los catálogos que aplican (mensuales
  en el procedimiento 1, semestrales en el 2 en junio y diciembre: `GET /conceptos/catalogos/:tipo`)
  para digitar rentas de trabajo, ingresos no constitutivos y rentas exentas, y un resumen de la
  depuración (ingresos, después de no constitutivos, después de exentas, base).
- Corrige la fila del guardado (como `_retRenderPaso4`): procedimiento 1 en `retencionJson` con el
  detalle, `uvtwithholdingbase`, `withholdingbasepractice` y las listas "id-valor"; procedimiento 2 con
  las listas en `retencionJson` y el detalle en `retfntconfiguration` (antes iba todo en
  `retencionJson` y el guardado habría registrado una retención con campos del procedimiento 1).
- En mercaboy (copia del 2026-12-07) los catálogos están vacíos: el asistente no muestra conceptos
  (igual que en Dolibarr). Verificado en el banco con un concepto digitado por la API: la lista llega
  al guardado y la nómina queda con su retención.

Pendiente:

- **Procedimiento 2:** `nomina2.js` manda la configuración semestral como `retfntconfiguration`,
  pero el guardado (como el PHP) solo lee `retfntsconfiguration`: el porcentaje recalculado en junio y
  diciembre nunca se guarda en el perfil. Se replica; decidir junto con el error del porcentaje (N3c).
- Al editar una liquidación guardada, la retención no se recupera (tampoco en Dolibarr): hay que volver
  a activar "Calcular retención" y digitar los catálogos.

### Aplicación web: Excel, PDF y desprendibles de una liquidación (reemplaza exportXlsx, exportPdf, exportDesprendibles y getPdfPayroll)

`DocumentosNominaService` y `GET /api/web/nomina/nominas/:id/excel | pdf | desprendibles` y
`:id/empleados/:idFila/desprendible` (`nomina.liquidador.read`). En la web, botones en el detalle de
la liquidación y un ícono por empleado.

- Excel: las columnas de exportXlsx (con título y fila de totales), hasta 4.500 empleados.
- PDF resumen: un renglón por empleado y el consolidado, con el PDF de tabla de los informes
  (`tablaInformePdf`, ahora en la API pública de informes).
- Desprendible: el formato de `writeFilePayroll` (empleado, devengado, deducciones, neto,
  observaciones de incapacidades, licencias e inasistencias del período y firmas). ZIP con uno por
  empleado ("cédula apellidos nombres.pdf"). Se generan en memoria: no se escriben en documents.

Corrige Dolibarr:

- "Salario Básico Mensual" mostraba el salario de hoy del usuario: ahora el básico guardado en la
  nómina (lo mismo en el PDF resumen, que mostraba el salario devengado).
- Intereses de cesantías: solo salían en la segunda quincena de enero por un `=` en vez de `==`;
  ahora los de la fila, si los hay. Se agrega la línea "Total devengado".
- `retencionJson` del detalle (las listas de retención) no se usan en el desprendible: igual que
  Dolibarr (que las consultaba pero no las imprimía).

Script GRANT corregido el mismo día: guardar una nómina con retención inserta en
`retenciones_renta_trabajo`, `retenciones_no_constitutivos` y `retenciones_rentas_exentas` (solo
tenían DELETE).

Pendiente: enviar los desprendibles por correo (`desprendibles-correo-datos`,
`desprendible-correo-enviar`).

### Aplicación web: desprendibles por correo (reemplaza NominaCorreo, desprendibles-correo-datos y desprendible-correo-enviar)

`CorreoNominaService` y `GET | POST /api/web/nomina/nominas/:id/desprendibles/correo`
(`nomina.liquidador.write`; Dolibarr no pedía permiso). Solo nóminas liquidadas (status 2), como
Dolibarr. Remitentes como el envío de facturas (usuario, empresa, alias de la empresa, perfiles de
envío), plantillas `nomina_send` (y las de uso general), variables, correo del empleado o el
personal con validación de formato y de MX del dominio, copia, el desprendible en PDF adjunto y la
acción "correo" en el historial de la liquidación. Usa la configuración de correo de Dolibarr
(`CorreoDolibarrService`). En la web: "Enviar por correo" en el detalle de una liquidación liquidada,
con envío a todos (uno por uno, con el resultado de cada uno) o a un empleado.

- Esta versión de Dolibarr no tiene `llx_user.email_aliases`: los alias del usuario no se ofrecen
  (el PHP los leía vacíos).
- Variables: las de NominaCorreo; las comunes de Dolibarr (`getCommonSubstitutionArray`) no se
  reemplazan salvo `__USER_FULLNAME__` y `__USER_SIGNATURE__`.
- Verificado en el banco con un SMTP falso local (la copia tiene correos reales de los empleados):
  envío directo y con asunto y copia propios, adjunto y variables correctos, historial registrado; la
  configuración de correo de la copia quedó como estaba.

### Aplicación web: validar y contabilizar la nómina, y revertir (reemplaza generatePayrollAccountingEntries, NominaContable::procesar y revertirContabilidadNomina)

`ContabilizarNominaService` y `POST /api/web/nomina/nominas/:id/validar` (`{ simular: true }` hace todo
y lo deshace, y devuelve el resumen del asiento) y `POST /api/web/nomina/nominas/:id/revertir`, con
`nomina.liquidador.write` (Dolibarr no pedía permiso). El asiento es función pura
(`nomina/contabilidad/asiento-nomina.ts`, port de `NominaContable::procesar`): las mismas
validaciones de configuración por empleado (rol, conceptos, entidades y sus terceros, cuentas de
incapacidad por clase, deducciones y bonos con cuenta propia, libranzas, vacaciones pagadas por
anticipado), los mismos débitos y créditos, terceros, etiquetas y orden de inserción
(`setAsientosContables`), con las provisiones de la fórmula única (`provisionFila`). Después:
períodos cerrados (como integros: no recontabiliza en uno cerrado y corre la fecha en modo
"mover"), partida doble, estado 2, historial "validar" y las advertencias de pasivos laborales a
nombre de terceros. En la web: "Validar y contabilizar" en el detalle de una liquidación activa
(primero simula y muestra líneas, débitos, créditos y advertencias, o los errores por empleado en
grilla) y "Revertir contabilización" en una liquidada.

- Comparador `sql/diagnostico/comparar-nomina-contabilizar.mts` (PHP real contra erp-node, cada uno
  en su copia, recorriendo las 8 liquidaciones del banco por fecha): **cero diferencias** en
  revertir, simular (estado, mensaje, errores, resumen, advertencias) y validar (las ~930 filas del
  libro de cada liquidación, estado de la liquidación y de sus filas, historial), con los permisos
  de producción. Corre con `COMPARADOR_ORIGEN=mercaboy_prueba_capturas` y borra sus copias.
- No hace falta GRANT nuevo: el libro ya tenía INSERT, DELETE (`sql/2026-11-30_asientos-venta.sql`)
  y los UPDATE de estado y el historial están en `sql/2026-12-08_nomina-escrituras.sql`.

Correcciones:

- Asiento, estado e historial van en UNA transacción. En PHP el asiento se confirmaba primero: si
  fallaba el UPDATE de estado, quedaba contabilizada pero activa.
- Las filas eliminadas de la liquidación (status 3) no se contabilizan ni vuelven a status 2 (PHP
  las contabilizaba y, al validar, las revivía con `SET status = 2` sobre todas las filas). El
  resumen del historial tampoco las cuenta.
- Cuando el asiento no cuadra, además de "No hay partida doble" (ahora con los valores, que PHP
  devolvía aparte) dice **qué empleado** no cuadra y por qué. En el banco: NOM-2026-4-I y
  NOM-2026-5-I no se pueden validar ni en Dolibarr ni en la web porque Camila Quintero tiene una
  deducción recurrente "prestam moto" de $1.000.000 mayor que lo que devenga: su neto (−$65.896) se
  guardó en 0 y el asiento queda corto por esa diferencia. **Decisión del equipo:** revisar esa
  deducción (o partirla) en mercaboy; y si la liquidación debería avisar o impedir un neto negativo
  al guardar (hoy lo deja en 0 sin aviso).
- Revertir revisa los períodos cerrados antes de borrar el asiento (antes dependía del trigger) y
  deja historial "revertir" (PHP no dejaba nada).
- Sin el registro de errores contables de integros (`registrarErrorContable`): el error se muestra
  en la pantalla.

### Aplicación web: provisiones (N4a comparador y N4b pantalla)

- **Comparador** `sql/diagnostico/comparar-nomina-provisiones.mts` (arnés
  `php/nomina-provisiones-copia.php`, PHP real contra `ProvisionesService`, cada uno en su copia):
  stats, listado, detalle de cada mes y de cada liquidación, auditoría, pago a entidades de cada mes y
  consolidado; recalcular cada mes y todos, supplies, updateSupplies y su vista previa, comparando
  también `llx_provisiones_empleador` y su historial. **Cero diferencias** en 70 comparaciones con
  los permisos de producción; esperadas: bancos filtrados por entidad, 400 en vez de status 0 y el
  cruce con la PILA del detalle (etapa 5). Los datos del banco no tienen prima pagada, vacaciones
  compensadas ni liquidaciones de contrato: esos caminos los cubren las unitarias.
- **Pantalla:** pestaña Provisiones de Nómina (`nomina.liquidador.read`): meses (fila APR con
  prestaciones, aportes, estado de la nómina y lo pendiente con las entidades), detalle del mes en
  panel (mes completo o cada liquidación; cada valor con su fórmula en el tooltip; empleados;
  entidades del mes y pagos registrados; recalcular la fila si difiere de sus nóminas, con
  `nomina.liquidador.write`), "Por pagar a entidades" (consolidado por año) y "Auditoría"
  (`nomina.provisiones.auditar`: guardado contra nóminas y contra el libro, recalcular un mes o los
  que difieren). En Dolibarr la auditoría se abría escribiendo "ndev"; aquí es una vista con permiso.
- Siguen en Dolibarr: registrar y anular pagos a entidades (N4c, crean egresos contables), PDF y
  Excel de la provisión, PILA y nómina electrónica (etapa 5).

### Aplicación web: separar una liquidación por centro de costo (reemplaza separar-cc-previa y separar-cc)

`SepararCentroCostoService`, `GET | POST /api/web/nomina/nominas/:id/separar-cc`
(`nomina.liquidador.write`; Dolibarr no pedía permiso) y la acción en el listado de liquidaciones.
Misma revisión (liquidación "Todos" sin validar, todos los empleados con centro de costo, ningún
centro padre con liquidación propia en el período), mismos grupos por centro raíz y misma
separación: copia del encabezado con todas sus columnas, filas movidas sin recalcular, totales
recalculados, encabezado original borrado e historial "separar" y "crear".

- Comparador `sql/diagnostico/comparar-nomina-separar.mts` (crea el mismo árbol de centros de costo
  en las dos copias porque mercaboy no tiene): cero diferencias en cinco casos.
- Corrige Dolibarr: al fallar, la respuesta ya no expone los ids internos de las filas de cada grupo.

### Aplicación web: egreso de nómina y anular egresos (reemplaza registrarEgresoNomina y anularEgresosNomina)

`EgresosNominaService` y `POST /api/web/nomina/nominas/egresos` (un empleado; status 0 = bien, como
el PHP), `POST /api/web/nomina/nominas/:id/egresos/anular` y `GET /api/web/nomina/nominas/egresos/bancos`
(`nomina.liquidador.write`). El pago es el egreso libre de erp-node (tipo 3, tercero el empleado,
una línea débito a "salarios por pagar" del rol, crédito al banco), registrado y validado en una
transacción con el vínculo `fk_egreso`, la prima del semestre marcada como pagada y el historial
"pago". En la web: acción "Egreso de nómina" en el listado y en el detalle (fecha, banco, empleados
sin pagar con selección, resultado por empleado) y "Anular egresos".

- Comparador `sql/diagnostico/comparar-nomina-egresos.mts`: cero diferencias pagando tres
  empleados (respuesta, egreso, medios, asiento, banco, vínculo e historial), pagando dos veces y
  anulando.
- Nuevos ganchos opcionales en compras: `EgresosLibresService.registrar(..., alRegistrar)` y
  `EgresosProveedorService.anularEgreso(..., alAnular)` (efectos de Nómina en la misma transacción).
- El permiso es el de nómina, no `integros.egresos.write` (como el PHP).

Correcciones:

- El neto sale de la fila guardada, no del navegador (el PHP pagaba el `totalNeto` que llegaba).
- Solo liquidaciones validadas (el PHP pagaba también filas de liquidaciones activas, sin asiento).
- Una fila con egreso en borrador tampoco se paga dos veces.
- Anular: el PHP solo ponía estado 20 y dejaba asiento y banco; ahora se anula como cualquier
  egreso (asiento contrario y movimiento de banco). Cada egreso en su transacción: si uno no se puede
  anular (p. ej. período cerrado) se detiene y dice cuántos anuló (el PHP era todo o nada, pero sin
  revisar asientos). La prima vuelve a pendiente solo si la había pagado ese egreso.
- **Pendiente:** la línea del egreso no lleva el centro de costo del empleado (el egreso libre de
  erp-node no lo maneja por línea); mercaboy no usa centros de costo.

### Aplicación web: pago a entidades desde Provisiones (reemplaza pagoEntidades/pagar y /anular)

`PagosEntidadesService` y `POST /api/web/nomina/provisiones/pago-entidades/pagar` y
`POST /api/web/nomina/provisiones/pago-entidades/:idEgreso/anular` (`nomina.liquidador.write`;
status 1 = bien, como el PHP). El pago es el egreso libre de erp-node (tipo 3, tercero la entidad, una
línea débito por cada cuenta por pagar contra el banco), registrado y validado en una transacción con
las líneas de `llx_nomina_provisiones_pagos`. Un valor menor que lo pendiente es un abono que se
reparte en proporción entre las cuentas (al peso; la última absorbe el redondeo), como `repartir`.
Anular usa la anulación común de egresos (asiento contrario y banco); lo pagado deja de contar
porque el egreso queda anulado. En la web: columna Acciones (Pagar) en "Entidades del mes" del detalle
de cada mes de provisiones, con su panel (fecha, banco, valor), y la grilla "Egresos del mes" con
Anular.

- Comparador `sql/diagnostico/comparar-nomina-pagos-entidades.mts`: cero diferencias en 15 pasos
  (pago total, abono y saldo, pagar sin saldo, validaciones, anular, anular dos veces, egreso ajeno y
  volver a pagar): respuesta, egreso, medios, asiento, banco y filas de pagos.
- Script GRANT `sql/2026-12-09_nomina-pagos-entidades.sql` (INSERT en llx_nomina_provisiones_pagos).
- `EgresosLibresService.registrar(..., { terceroActivo: true })`: acepta cualquier tercero activo
  como proveedor (las entidades no siempre están marcadas como proveedor).
- El mensaje "supera lo pendiente" usa price() con dos decimales (MAIN_MAX_DECIMALS_* de mercaboy).

Correcciones:

- Lo pagado se vuelve a leer dentro de la transacción del egreso, bajo el candado de los egresos: dos
  pagos a la vez no pagan de más (el FOR UPDATE del PHP no bloqueaba nada cuando aún no había pagos
  de esa entidad y mes).
- **Pendiente:** con centros de costo en lo causado no paga y remite a Dolibarr: el egreso libre de
  erp-node aún no lleva el centro de costo por línea (mercaboy no los usa).

#### Pago a entidades: ajuste al peso, mayor valor, cierre de diferencias y PILA (2026-12-11, port de e8e951d)

| Tema                                                                                                                                                                                                                                                                                                                                            | Estado     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `armarPago` (función pura, port fiel del PHP): diferencia hasta `NOMINA_PAGO_ENT_MARGEN_AJUSTE` (1000) = ajuste al peso (cuenta `NOMINA_PAGO_ENT_CTA_AJUSTE_PESO`); mayor diferencia pide el concepto (MORA, CORRECCION de otro mes, MAYOR_VALOR); faltando la cuenta del concepto la pide y la recuerda. Pruebas con vectores sacados del PHP. | Hecho      |
| Cerrar diferencia: nota contable (cuenta de recuperación `NOMINA_PAGO_ENT_CTA_RECUPERACION`) con filas CIERRE y `fk_nota`; anular el cierre anula la nota.                                                                                                                                                                                      | Hecho      |
| Pagar según PILA: compara lo causado con lo liquidado en la PILA del mes por entidad (`ResultadoPila.por_entidad`) y propone el valor.                                                                                                                                                                                                          | Hecho      |
| Rutas nuevas `pago-entidades/simular`, `/pila`, `/cuentas`, `/cerrar`, `/cierre/:idNota/anular`; la grilla del mes muestra egresos y notas con la columna "Ajustes".                                                                                                                                                                            | Hecho      |
| **Bug corregido:** erp-node contaba AJUSTE_PESO y MORA como pagado e ignoraba los CIERRE. Ahora solo PAGO/CORRECCION/CIERRE (NULL = PAGO), como el PHP. En mercavil031126 ya había filas AJUSTE_PESO, MORA y CIERRE.                                                                                                                            | Hecho      |
| Corrige Dolibarr: lo pagado de la entidad se vuelve a leer bajo el candado (pago y cierre) y responde 409 si otro pago entró mientras tanto.                                                                                                                                                                                                    | Hecho      |
| Corrige Dolibarr: la cuenta de recuperación del cierre se valida (existe, activa, de movimiento).                                                                                                                                                                                                                                               | Hecho      |
| Notas contables no deja editar ni anular las notas que generó Nómina (vacaciones, cierres de entidades): se gestionan desde Nómina.                                                                                                                                                                                                             | Hecho      |
| Revertir la nómina cuenta también los cierres (notas) activos como pagos a entidades.                                                                                                                                                                                                                                                           | Hecho      |
| Columnas `concepto`, `fk_nota`, `observacion` de `llx_nomina_provisiones_pagos`: ya existen en mercavil031126 y mercaboy_erp_24; sin ellas el código paga sin ajustes y avisa.                                                                                                                                                                  | Sin script |
| Editar el margen y las cuentas en la configuración (sigue en el ERP clásico).                                                                                                                                                                                                                                                                   | Pendiente  |
| Selector de cuentas compartido para la web (hoy autocompletado local en el panel de pago).                                                                                                                                                                                                                                                      | Pendiente  |
| Comparador `comparar-nomina-pagos-entidades.mts` actualizado al constructor nuevo; no se volvió a correr (copia la base).                                                                                                                                                                                                                       | Pendiente  |

### Aplicación web: vacaciones (T6a: comparador y pantalla; reemplaza la pantalla "Liquidar Vacaciones")

Pestaña "Vacaciones" en Nómina (`nomina.empleados.read`; registrar y eliminar con
`nomina.empleados.write`) sobre la API `/api/web/nomina/vacaciones`, que ya existía: empleados con
días causados, tomados y disponibles (panel "Programar vacaciones": inicio, días hábiles, días
anteriores, trabajadas y valor estimado), historial (eliminar si no está pagado; panel "Ver anticipo"
con la liquidación y la retención) y pendientes de pago, con tarjetas de estadísticas.

- Comparador `sql/diagnostico/comparar-nomina-vacaciones.mts` (puente
  `sql/diagnostico/php/nomina-vacaciones-copia.php`): 26 comparaciones contra el PHP real, cero
  diferencias y 8 esperadas (lote, traslape, sin días, filas por empleado, historial, pendientes,
  estadísticas, anticipo con y sin retención, eliminar). Prepara 3 empleados del grupo NOMINA con
  fecha de ingreso, salario, semana hábil y día de descanso iguales en las dos copias.
- El listado solo muestra empleados con fecha de ingreso (como el PHP); la tarjeta "Empleados" cuenta
  todo el grupo NOMINA.
- **Siguen en Dolibarr:** el egreso del anticipo (`registrarEgresoVacaciones`) y su anulación
  (`anularAnticipoVacaciones`); la pantalla lo dice.

Correcciones:

- Corrige Dolibarr: `vacacionesUsuario` y el historial pedían `v.support`, columna que no existe en
  la tabla de vacaciones de mercaboy: la consulta fallaba (en el PHP también). El repositorio solo la
  pide si existe (`columnaExiste`) y si no devuelve `support` nulo.

### Aplicación web: primas de servicios (T6b: comparador y pantalla)

Pestaña "Primas" en Nómina (`nomina.liquidador.read`; registrar `.write`, eliminar `.delete`) sobre
`/api/web/nomina/primas`: por registrar del año y semestre elegidos (con base manual por empleado y
registrar todo el semestre), historial por semestre con su detalle y eliminar (si ninguna está
pagada), pendientes de pago y anticipos (causado, anticipado, disponible y la liquidación previa del
anticipo), con tarjetas del semestre.

- Comparador `sql/diagnostico/comparar-nomina-primas.mts` (puente
  `sql/diagnostico/php/nomina-primas-copia.php`): 34 comparaciones contra el PHP real, cero
  diferencias y 4 esperadas (registrar dos veces, mensaje de eliminar con el número de filas,
  eliminar sin primas 404 y unos pesos por el auxilio). Prepara cinco empleados con nóminas del
  primer semestre de 2026 (uno de prestación de servicios, que no causa prima).
- Diferencia esperada de unos pesos por empleado: erp-node suma a la base el auxilio de transporte
  vigente del año (249.095) y el PHP promediaba el que pagaron las quincenas (124.547 × 2).
- **Siguen en Dolibarr:** pagar la prima con egreso (`registrarEgresoPrima`), registrar y anular
  anticipos (`registrarAnticipoPrima`, `anularAnticipoPrima`) y el Excel.

Correcciones:

- Primas y cesantías tomaban el salario mínimo y el auxilio del último año configurado en "Nomina
  Año Fiscal" (`llx_c_nomina_configuracion`), que en mercaboy termina en 2020: con el mínimo de 2020
  (877.802) un salario de 1.759.905 superaba dos mínimos y la base de la prima quedaba **sin auxilio
  de transporte** (prima de 879.953 en vez de 1.004.500 en el semestre). Ahora las dos usan
  `ParametrosNominaService.valoresAnio`, la regla del liquidador: la fila de ese año y, si no está,
  las constantes `SALARIO_MINIMO` y `AUXILIO_TRANSPORTE`.
- **Pendiente:** mercaboy no tiene 2021–2026 en "Nomina Año Fiscal" (la nómina usa las constantes).
  Conviene cargarlos en "Valores del año" para que los años anteriores se calculen con sus propios
  valores.

### Aplicación web: cesantías e intereses (T6c: comparador y pantalla)

Pestaña "Cesantías" en Nómina (`nomina.empleados.read`; registrar `.write`, eliminar `.delete`) sobre
`/api/web/nomina/cesantias`: por liquidar del año elegido (días, auxilio, base, cesantías e intereses
calculados por el servidor; la base se puede corregir a mano y el servidor recalcula), registrar el
año (solo si ya terminó; el año en curso se muestra como proyección al 31 de diciembre), historial
con eliminar (si no está pagada) y pendientes de pago.

- Comparador `sql/diagnostico/comparar-nomina-cesantias.mts` (puente
  `sql/diagnostico/php/nomina-cesantias-copia.php`): 11 comparaciones contra el PHP real, cero
  diferencias y 7 esperadas. Registra 2025 (año cerrado; el banco no tiene nóminas de 2025) y lee
  2026 (en curso). Para comparar las fórmulas aplica al PHP la corrección del auxilio (base +
  auxilio, cesantías = base × días ÷ 360, intereses = cesantías × días × 12 % ÷ 360).
- Esperadas: sin nóminas en el año la base lleva el auxilio de transporte (el PHP, solo el salario);
  el año en curso se corta al 31/12 con días 360 (el PHP cortaba hoy con los días liquidados); quien
  entra después del año no sale; registrar dos veces 409; eliminar sin cesantías 404 (el PHP decía
  que las había eliminado); erp-node no registra un año que no ha terminado.
- **Siguen en Dolibarr:** consignar al fondo con egreso (`registrarEgresoCesantias`).
- **Pendiente:** sin la fila del año en "Valores del año", el auxilio sale de las constantes (valores
  de hoy): las cesantías de 2025 se calcularían con el auxilio de 2026 (249.095 en vez de 200.000).
  Cargar 2021–2026 en "Valores del año" antes de registrar años anteriores.

### Aplicación web: planilla PILA (T9a; reemplaza PilaArchivo, pila/revisar y pila/config de api_provisiones y la descarga pilaTxt de provisiones_card.php)

`PilaService` (`libs/domain/src/nomina/pila`): la fórmula pura está en `pila.ts` (segmentos del mes
por novedad, IBC, tarifas, aportes y avisos) y el formato del archivo en `pila-formato.ts`
(registro 01 de 359 posiciones y registro 02 de 693, Resolución 2388 de 2016). La base de aportes de
cada nómina es la de Provisiones (`provisionFila`). Rutas: `POST /api/web/nomina/provisiones/pila/revisar`
(`nomina.liquidador.read`), `GET /api/web/nomina/provisiones/pila/archivo?year&month` (el TXT;
404 sin nómina en el mes) y `POST /api/web/nomina/provisiones/pila/config` (`nomina.liquidador.write`:
códigos PILA de las entidades y constantes NOMINA_PILA_*, en una transacción). En la web: botón
"Planilla PILA" (P) en Provisiones, con un panel que muestra el resumen, los aportes del empleador,
los avisos, los datos de la empresa y la grilla de entidades con su código (editable).

- Comparador `sql/diagnostico/comparar-nomina-pila.mts`: 39 iguales, 0 diferencias, 3 esperadas.
  Compara la configuración guardada y la planilla de enero, febrero, marzo (borrador), junio (sin
  nómina) y julio (solo una liquidación de contrato), campo por campo, con incapacidades común y
  laboral, licencias no remunerada, de maternidad y de luto, vacaciones disfrutadas y compensadas,
  suspensión, pensionado, salario alto (sin exoneración y con fondo de solidaridad), bono no salarial
  (Ley 1393), ingreso, retiros con liquidación de contrato, aprendiz y empleado sin departamento.
- Sin GRANT nuevo: UPDATE en llx_c_nomina_configuracion_seguridad_social e INSERT/DELETE en llx_const
  ya están en producción.

Correcciones:

- El salario mínimo era la constante SALARIO_MINIMO (la de hoy) aun para meses de otros años: ahora
  es el del año de la planilla ("Nomina Año Fiscal" o, si el año no está, la constante).
- El salario del cotizante era el de la ficha HOY (`llx_user.salary`): una planilla de un mes anterior
  a un aumento salía con el salario nuevo, y con él el piso del IBC, el salario variable (VST, tipo V)
  y la exoneración del Art. 114-1. Ahora es el básico de la última nómina del mes (el de la ficha solo
  si en el mes no hay nómina, p. ej. solo la liquidación de contrato).
- El permiso por protección temporal (tipo de documento 48, PPT) salía como cédula (CC): ahora PT.
- La tarifa de la caja (CAJA) se usaba tal cual; ahora se normaliza como SENA e ICBF (una absurda,
  más de 5 veces la legal, vale la legal).
- El aviso "no tiene CAJA DE COMPENSACIÓN asignada" salía como "COMPENSACIóN" (strtoupper de PHP no
  pasa a mayúscula las tildes).
- Guardar la configuración no validaba el rowid de las entidades (400 "Entidad inválida") y no era
  una transacción.

### Aplicación web: certificado de ingresos y retenciones, Formulario 220 (T9b; reemplaza Certificado220.service.php y certificado220 / certificado220/pdf de api_perfil)

`Certificado220Service` (`libs/domain/src/nomina/certificado220`): reglas puras en `certificado220.ts`
(casillas 36 a 75, redondeo a miles como `round($v, -3)`, totales 52, 67, 74 y 75, período), SQL en
`certificado220.repositorio.ts` y el formulario en PDF carta con pdfkit en `certificado220-pdf.ts`
(las mismas secciones que el HTML de TCPDF, en una página). Rutas, con `nomina.liquidador.write`
como el resto del perfil (la API de Dolibarr no revisaba permisos):
`GET /api/web/nomina/perfil/:idUsuario/certificado220?anio` (`{ status: 1, anios, datos }` o
`{ status: 0, msg, anios: [] }`) y `POST /api/web/nomina/perfil/:idUsuario/certificado220/pdf`
(`{ anio, numeroFormulario, casillas }`; devuelve el PDF, no base64). En la web: sub-pestaña
"Certificado 220" del Perfil de Nómina, con el año, el número de formulario, las casillas editables
(redondeo a miles al salir, totales al momento), la ayuda de cada casilla (instructivo DIAN y de
dónde sale) y el PDF. Atajos: A año, N número, R recalcular, P PDF.

- Comparador `sql/diagnostico/comparar-nomina-certificado220.mts`: 15 iguales, 0 diferencias, 10
  esperadas. Con los datos del origen, y luego con las nóminas activas fuera de las dos copias y casos
  sembrados: prima, vacaciones y cesantías pagadas por egreso (validado, anulado y de otro año),
  anticipos de prima y de vacaciones (y un pago de vacaciones por nómina que no cuenta), liquidación
  de contrato con fila guardada (y una anulada) y sin ella, contrato de servicios, nombres compuestos,
  tipo de documento 0 y usuario inexistente; casillas del PDF con las de pantalla y errores del PDF.
- Sin GRANT nuevo: solo lee.

Correcciones:

- Sumaba toda nómina con `status <> 0`: también las activas sin liquidar (status 1) y las anuladas
  (status 3). El certificado es de pagos hechos: ahora solo las liquidadas (status 2), en los años,
  las casillas, el período y el promedio de seis meses (casilla 59).
- La liquidación de contrato se recalculaba con `getLiquidation` y los datos de hoy (salario, nóminas
  y novedades pueden haber cambiado desde el pago). Ahora se usan los valores guardados al pagarla
  (`llx_nomina_liquidacion_contrato`, no anulada, egreso validado en el año). Solo si se pagó antes
  de que existiera esa tabla (sin fila) se recalcula como en Dolibarr.
- Con el NIT guardado como "830075637-4" en MAIN_INFO_SIREN, el DV quedaba pegado al número y se
  calculaba otro DV. Ahora se quita (como en PILA).
- La fecha de expedición era `date('Y-m-d')` del servidor sin zona horaria (UTC): ahora la local.
- Las casillas que llegaban de la pantalla se tomaban sin validar (texto → 0, negativos al PDF): ahora
  400 "Las casillas deben ser valores en pesos, sin signo negativo."

### Aplicación web: nómina electrónica, vista previa sin firmar (T9c1; reemplaza Liquidador::getPreXml de custom/nomina)

`NominaElectronicaService` (`libs/domain/src/nomina/electronica`): reglas puras en
`nomina-electronica.ts` (conceptos, totales, avisos, XML NominaIndividual y CUNE), SQL en
`nomina-electronica.repositorio.ts`. Un documento por empleado con las nóminas validadas que terminan
en el mes, armado con las columnas guardadas de cada nómina (lo que se pagó). Rutas, con
`nomina.liquidador.read`: `GET /api/web/nomina/electronica/previa?anio&mes` (resumen, avisos del mes
y por empleado: conceptos, devengados, deducciones, neto, `listo` y lo que hay que revisar) y
`GET /api/web/nomina/electronica/xml?anio&mes&usuario` (XML sin firmar). En la web: pestaña "Nómina
electrónica" de Nómina con año y mes, tarjetas del mes, la grilla por empleado y un panel con los
conceptos y la descarga del XML. Atajos: A año, M mes, Enter o clic abre el detalle, X descarga el
XML.

- Comparador `sql/diagnostico/comparar-nomina-electronica.mts`: 1 igual, 0 diferencias, 98 esperadas.
  Enero de 2026 con los datos del origen y febrero con casos sembrados (incapacidad común, licencia por
  luto, bono ocasional, libranza con & en la descripción, retención y deducción ocasional, intereses
  de cesantías pagados en la nómina y contrato de servicios); además, cada documento de erp-node
  cuadra y es XML bien formado (xmllint). El puente PHP carga la clase con getTrm sin consultar
  superfinanciera.gov.co y con `SET SESSION` en vez de `SET GLOBAL sql_mode`.
- Sin GRANT nuevo: solo lee.
- Lo pagado por egreso en el mes se agregó en T9c2 (sección siguiente). Falta (T9c3, con el usuario):
  numeración definitiva (hoy el consecutivo provisional es la última nómina del mes, como el PHP),
  firma, envío, validación contra los XSD de la DIAN y el tipo de trabajador de los aprendices (hoy
  12, etapa lectiva).
- Para revisar con quien conozca el anexo técnico: el período de nómina (se toma 1 semanal, 4
  quincenal y 5 mensual) y los nombres de atributos de viáticos (`ViaticoManuAlojS`).

Correcciones:

- `<Basico>` llevaba el devengado total, con el auxilio, que también salía en `<Transporte>`: la suma
  de los conceptos no daba el total y la DIAN lo rechaza. Ahora cada concepto sale de lo que guardó la
  nómina y el documento se marca "Revisar" si no cuadra con lo pagado.
- Incapacidades y licencias se recalculaban con salario/30 (y 66,7 % para la EPS); ahora es lo pagado
  en la nómina, repartido entre los registros por sus días.
- Las horas extras se buscaban en `llx_horas_extras` (vacía en mercaboy) y cada fila se repetía en los
  cuatro tipos; las pagadas en la nómina no salían aunque estaban en el total. Ahora cada tipo (HED,
  HEN, HRN, HEDDF, HRDDF, HENDF, HRNDF) con su cantidad y valor pagado.
- El bono ocasional y los intereses de cesantías pagados en la nómina no sumaban al total devengado;
  la deducción ocasional, el ICA, las sanciones y los anticipos descontados no sumaban a las
  deducciones.
- Agrupaba por empleado y tomaba las fechas de una sola quincena (período 1 al 15 con los valores del
  mes). Ahora el período va de la primera a la última nómina y lleva todas las fechas de pago.
- Una nómina contaba en el mes en que empezaba y en el que terminaba; ahora solo en el que termina.
- Los contratos de prestación de servicios y por honorarios salían como contrato 3; ahora no llevan
  documento. El de aprendizaje salía como 5 (prácticas): ahora 4. El de tiempo parcial (110) quedaba
  sin tipo: ahora se marca para revisar.
- La quincenal salía con período 5 (mensual) y la mensual con 4.
- El CUNE de la vista previa se armaba sin PIN ni ambiente y el SoftwareID era uno fijo que no es el de
  la empresa; el Empleador llevaba los nombres del representante legal como si fuera persona natural.
- Los textos no se escapaban (una dirección o libranza con & o ' rompía el XML).
- `fetchAllByMonth` cambiaba `sql_mode` con `SET GLOBAL` en el servidor compartido; erp-node no lo
  necesita.
- Avisa lo que la DIAN rechazaría: sin fecha de ingreso (o posterior al período), sin documento, sin
  tipo de contrato equivalente o sin departamento y ciudad del trabajo.

### Aplicación web: nómina electrónica, pagos por egreso del mes (T9c2)

El documento de cada empleado suma, además de las nóminas validadas, lo pagado en el mes con egreso
validado (estado 10): anticipos de vacaciones (`llx_nomina_vacaciones_pagos`, origen anticipo: el
valor va a `VacacionesComunes` o `VacacionesCompensadas` con sus descuentos, y los domingos y
festivos al básico), anticipos de prima (`llx_nomina_prima_anticipos`), la prima del semestre
(`llx_prima`, solo el saldo después de lo anticipado en el semestre), las cesantías e intereses
(`llx_cesantias`) y la liquidación de contrato (`llx_nomina_liquidacion_contrato`, con los valores
guardados: sueldo, auxilio, horas extras como `OtroConcepto`, prima, cesantías, intereses, vacaciones
compensadas, indemnización, bono, salud, pensión y préstamos, y `FechaRetiro`). Los totales que se
exigen para marcar "Listo" incluyen esos pagos.

- Comparador `sql/diagnostico/comparar-nomina-electronica.mts`, fase 3 (febrero con egresos, casillas
  de prima y cesantías del PHP marcadas): coinciden anticipo de vacaciones, anticipo de prima y retiro
  pagado en el mes; total 2 iguales, 0 diferencias, 105 esperadas. El puente PHP acepta las opciones
  de la pantalla (`get`).
- Sin GRANT nuevo: solo lee.

Correcciones:

- La prima del semestre y las cesantías e intereses pagados con egreso solo salían si alguien marcaba
  las casillas de la pantalla (y la prima se buscaba por el año de la fecha de la prima, no del pago),
  y no sumaban al total devengado ni al neto: el documento no cuadraba. Ahora entran solas en el mes
  en que se validó el egreso y suman a los totales.
- Un empleado sin nómina validada en el mes y con un anticipo pagado no tenía documento: el envío
  avisaba y se detenía, y la vista previa lo omitía. Ahora tiene su documento con lo pagado por
  egreso (consecutivo provisional 900000000 + id).
- La liquidación de contrato se reportaba en el mes de la fecha de retiro aunque no se hubiera pagado
  (egreso sin validar). Ahora va en el mes en que se pagó (fecha de pago o, sin ella, la del egreso
  validado), como el resto de pagos (DIAN: mes del pago o abono).

### Aplicación web: ficha de la factura de venta, ajustes del usuario (2026-12-09)

- Impuestos especiales (impuesto al consumo, ICUI, IBUA, ICL, ADV, otros): integros los guarda por
  línea (`llx_facturedet_extrafields`) y la cabecera suele quedar en cero, así que la ficha no los
  mostraba. Ahora cada impuesto que tenga alguna línea sale como columna de las líneas y su suma en
  los totales (si la cabecera trae el valor, se respeta ese). Prueba en
  `facturas-web-impuestos.spec.ts`.
- Cabecera: "Pago debido en", método de pago (el mismo detalle del listado), efectivo recibido,
  regreso, cuenta bancaria, nota de la factura y los demás campos extra de la factura visibles en la
  ficha de integros (`llx_extrafields`, list 1, 3, 4 o 5).
- Botón ZIP: lo pide al facturador (`FACTURACIONE_MYPARAM8/factura/zip`, ApiKey
  `FACTURACIONE_APIKEY`) con el número del último envío; no escribe en disco. Si el facturador no lo
  entrega responde 502; sin configuración, 409.
- Pestaña DIAN: envíos de `llx_facturacione_log_dian` (fecha, documento, aprobado o rechazado y la
  respuesta leída: IsValid, StatusCode, descripción, mensaje, CUFE/CUDE, archivo y reglas), con el
  detalle completo en un panel. Probado en el banco con respuestas SOAP simuladas (aprobada y
  rechazada).
- Pagos e información: grilla sin barra, filtros ni exportar; cada pago enlaza su recibo de caja (con
  el permiso de recibos). Se quitó la pestaña "Recibos de caja".
- Movimientos contables: el estado del asiento va en la barra de la grilla.
- Documentos: subir (arrastrar o elegir) y eliminar con `facture.creer`; vista previa como en las
  demás fichas. Sin GRANT nuevo (`llx_ecm_files` ya tiene permisos).
- Barra de las líneas: "N productos en esta factura" (o "nota").

Corrección posterior (2026-12-09): `llx_facturacione_log_dian` la comparten venta y compra con ids de
tablas distintas (el acuse de facturas de proveedor usa el tipo 4 y el documento soporte el 6, con
ids de `llx_facture_fourn`). La pestaña DIAN de la venta ya publicada leía todos los envíos del id y
podía mostrar los de una compra con el mismo número. Ahora filtra por los tipos de la venta, como
`integrosTiposLogFactura` (1 y 2; POS 1 y 3, y 4 solo en notas crédito POS). Prueba `tiposLogVenta`.

### Aplicación web: ficha de la factura de compra, los mismos ajustes (2026-12-09)

- Impuestos especiales por línea (`llx_facture_fourn_det_extrafields`): columna por impuesto y suma
  en los totales cuando la cabecera no trae valor (`impuestosCompraDeLineas`, con prueba).
- "Pago debido en" en lugar de "Vence"; "N productos en esta factura / este documento / esta nota".
- Pagos: grilla sin barra, filtros ni exportar; cada egreso enlaza su comprobante (pestaña junto al
  título). Se conserva el botón Anular.
- Movimientos contables: el estado del asiento en la barra de la grilla.
- DIAN del documento soporte y la nota de ajuste: envíos (tipo 6) con el detalle de la respuesta, el
  mismo componente de la venta (`envios-dian.ts`).
- Documentos: subir y eliminar con `fournisseur.facture.creer` (antes solo consulta). Sin GRANT
  nuevo.
- No aplica: ZIP (el facturador solo lo entrega para documentos de venta; integros no lo ofrece en
  compras) ni método de pago, efectivo y regreso (son del POS de venta).

## Tienda en línea: el stock movido por erp-node y por las ventas POS no se enviaba (2026-12-09)

En Dolibarr, cada movimiento de stock dispara `STOCK_MOVEMENT` y el módulo `integrosecommerce`
deja el producto con `stock_pending = 1` en `llx_integrosecommerce_product`; la tarea
`scripts/sync_pendientes.php` envía después el stock a la tienda. Ni apipos (ventas y notas
crédito POS) ni erp-node (compras validadas, traslados, tomas físicas, ajustes, notas crédito
web) ejecutan ese trigger, así que la tienda mostraba el stock viejo hasta que alguien tocaba el
producto en Dolibarr.

**Corrección:** `libs/domain/src/tienda-en-linea/stock-tienda.ts` (`marcarStockTienda`), llamada
en `MovimientosStockService.registrar` (todo movimiento de inventario y compras), en la venta POS
nativa (tabla temporal de la venta), en las notas crédito POS y en la nota crédito web. Igual que
el PHP: solo si `MAIN_MODULE_INTEGROSECOMMERCE` está activo y `stock` está en
`INTEGROSECOMMERCE_CAMPOS`; fecha `UTC_TIMESTAMP()`, reinicia `error_type` y `attempts`.
Diferencia: solo encola productos con `ecommerce = 1` o ya enviados (`external_id`), para no
llenar la cola con todo lo vendido. Sin GRANT nuevo (`llx_integrosecommerce_product` ya tenía
INSERT/UPDATE).

## Tienda en línea: "Productos a sincronizar" actuaba sobre otro producto (2026-12-09)

En `custom/integrosecommerce/productos.php` la consulta del listado es
`SELECT p.rowid, …, q.*`: el `rowid` de la cola (`llx_integrosecommerce_product`) pisa el del
producto. Las casillas, el botón "Sincronizar" y el ícono de excluir / incluir de cada fila usan
`$o->rowid`, así que actúan sobre el producto cuyo id es el de la fila en la cola (otro producto,
o ninguno). En la copia de mercaboy pasaba en 1.034 de las filas listadas. Las acciones en sí
(marcar, excluir) están bien; el error es el id que lleva cada fila.

**erp-node:** la pantalla "Tienda en línea → Productos a sincronizar" usa el id del producto
(comparador `sql/diagnostico/comparar-tienda-productos.mts` contra la página real: 19 iguales,
0 diferencias). Mientras se use la página del ERP actual, no usar la selección ni los botones por
fila; "Sincronizar pendientes ahora" y "Encolar todos" no dependen de ese id.

Diferencias deliberadas de la pantalla nueva: las acciones validan que los productos existan (404)
y se hacen en una sola sentencia ordenada por id; el envío inmediato (sincronizar, reenviar
imágenes) sigue en el ERP actual. En las grillas con casillas, `VistaGrilla` ya no selecciona sola
la primera fila al cargar (seleccionar es marcar y la fila recibiría las acciones de la barra).

## Tienda en línea: "Clientes" con ids cruzados y total en cero (2026-12-09)

`custom/integrosecommerce/clientes.php` tiene el mismo error que productos.php: su consulta es
`SELECT s.rowid, …, q.*` (o `c.rowid` para contactos) y el `rowid` de la cola pisa el del tercero
o contacto. El enlace a la ficha y el botón "Sincronizar" de cada fila apuntan a otro tercero, y en
los que nunca entraron a la cola el id queda vacío. Además el total de la lista siempre sale 0:
`SELECT COUNT(*) FROM (… s.rowid, … q.*) t` falla por la columna `rowid` repetida.

**erp-node:** "Tienda en línea → Clientes" (terceros y contactos) usa los ids correctos y cuenta
bien (comparador `sql/diagnostico/comparar-tienda-clientes.mts`: 19 iguales, 0 diferencias, 8
esperadas por estos dos errores). Agrega "Marcar pendientes" para los elegidos (la tarea
programada los envía) en lugar del envío inmediato, que sigue en el ERP actual.

## Tienda en línea: promociones en la web (2026-12-10)

"Tienda en línea → Promociones" reemplaza la consulta de `custom/integrosecommerce/promociones.php`
(comparador `sql/diagnostico/comparar-tienda-promociones.mts`, tabla fila por fila: 11 iguales, 0
diferencias). Agrega el estado "Pendiente de envío" con el mismo SQL de
`EcommerceSync::syncChangedPromotions` (activas porcentuales vigentes nunca enviadas, y enviadas que
cambiaron después) y avisa si `INTEGROSECOMMERCE_PROMOCIONES_MANUAL` desactiva el envío automático.
Enviar ya y borrar de la tienda siguen en el ERP actual. Los comparadores de la tienda corren el PHP
con `date.timezone=UTC`, como el de producción: con la zona de Bogotá, `jdate()` toma como hora
local las fechas que el módulo guarda en UTC.

## Control de tiempo: Registros en la web (2026-12-10)

"Control de tiempo → Registros" reemplaza `custom/integrostime/registros_list.php` y su AJAX salvo
"Importar" (encolar `importar_eventos` al lector) y el PDF, que siguen en el ERP actual. Comparador
`sql/diagnostico/comparar-tiempo-registros.mts`: 22 iguales, 0 diferencias, 6 esperadas por estas
correcciones:

- **Turno de noche con horas negativas.** `getResumenPeriodo` agrupa las marcas por fecha: el día
  con la salida de la madrugada (06:00) y la entrada de la noche (22:00) daba −16 h y restaba del
  total del empleado. erp-node deja ese día incompleto, sin horas. Falta decidir cómo sumar un
  turno que cruza la medianoche (en nómina, el fichaje de turnos ya lo une al día de la entrada).
- **Cumplimiento ≈ 100 % siempre.** La vista mensual calculaba las semanas esperadas como
  `round(horas netas / horas por semana)`, con las mismas horas trabajadas. erp-node usa las
  semanas del período (días / 7).
- **Usuarios desactivados.** Los resúmenes por día y por empleado los omitían aunque tuvieran marcas
  en el período (el listado de marcaciones sí las mostraba). erp-node los incluye.
- **Eliminar una marcación que no existe** respondía "ok"; erp-node responde 404 (y no anula las
  reservadas por "¿Emergencia?", que no tienen hora).

**Hora de las marcaciones mezclada (sin corregir, para el equipo).** Las marcaciones hechas desde
la app se guardan con `$db->idate(dol_now())`, y el PHP del servidor no tiene zona horaria: quedan
en **UTC** (en el banco, `fecha_hora` = `tms`, 22:45 para una marca de las 17:45). Las importadas
del lector (`fechaHora` del evento) quedan en **hora local**. Las alertas de llegada tarde comparan
esa hora UTC con el horario local. erp-node las muestra tal como están guardadas, igual que el ERP
actual; corregirlo exige decidir con qué hora quedaron las marcas existentes antes de convertirlas.

Permiso nuevo: eliminar anula la marcación (`UPDATE … SET status = 0`), y `erp_node` solo tenía
SELECT sobre `llx_integrostime_registro`: `sql/2026-12-10_tiempo-registros.sql`.

## Control de tiempo: Estado de horarios vacío en mercaboy (2026-12-10)

`custom/integrostime/horarios_list.php` une `llx_iac_schedule_profile` para mostrar el nombre del
perfil de horario, y esa tabla solo existe con integrosac instalado. En mercaboy la consulta falla y
la página muestra la lista vacía, con 0 configurados, 0 rotativos y 0 sin configurar. Además, con
varias jornadas un empleado salía repetido.

**erp-node:** "Control de tiempo → Estado de horarios" solo consulta los perfiles si la tabla existe
y toma una jornada por empleado (la activa de menor id, como `getHorasSemanaEsperadas`).
"Alertas de incumplimiento" reemplaza `alertas_list.php` con la misma consulta de Registros
filtrada por alerta. Comparador `sql/diagnostico/comparar-tiempo-horarios.mts`: 9 iguales, 0
diferencias, 1 esperada (la lista vacía sin integrosac; con la tabla creada coincide fila por fila).

## Control de tiempo: Mi jornada en la web (2026-12-10)

"Control de tiempo → Mi jornada" reemplaza `custom/integrostime/index.php` y las rutas `estado`,
`turno-hoy`, `marcar` y `excepcion` de su API para el usuario de la sesión: la siguiente marcación,
la línea de tiempo de hoy, el turno del rotativo, "¿Emergencia?" y las horas de hoy, la semana y el
mes. Siguen en el ERP actual las horas extra, justificar salidas tardías, la programación del
rotativo y la foto del lector. La app móvil sigue marcando por la API del PHP. Comparador
`sql/diagnostico/comparar-tiempo-mi-jornada.mts` (la clase real `IntegrosTime` contra
`MiJornadaService`): 30 iguales, 0 diferencias, 2 esperadas.

- **Hora local.** El PHP guarda la marcación con `$db->idate(dol_now())` y el servidor no tiene zona
  horaria: queda en UTC (5 horas adelante) y las alertas la comparan con el horario local (una
  salida a las 21:26 quedaba como "Salió temprano: 873 min"). erp-node guarda la hora local. Las
  marcas de la app siguen en UTC mientras la app use el PHP (ver "Registros en la web").
- **"¿Emergencia?" de un rotativo.** Al completar la fila reservada el PHP evaluaba la alerta sin el
  turno del día (caía al horario por defecto del tipo); erp-node usa el turno, como en una marcación
  normal.
- **Comentario del turno elegido.** El PHP reemplazaba las observaciones de la entrada por el
  comentario; erp-node las junta ("observaciones | comentario").
- **Doble clic.** Dos peticiones casi simultáneas podían pasar las dos la validación de la
  secuencia; erp-node marca de a una por empleado (`GET_LOCK`) y guarda la marcación, su intento y
  el turno elegido en una sola transacción.
- **Origen.** Las marcaciones de la web quedan con origen `web` (las de la app, `app`; las del
  lector, `lector`).
- Los días se leen por rango de `fecha_hora`, no con `DATE(fecha_hora)`.

Permiso nuevo: marcar crea la marcación y su intento, y `erp_node` no tenía INSERT sobre
`llx_integrostime_registro` ni `llx_integrostime_registro_intento`:
`sql/2026-12-10_tiempo-marcar.sql`. El comparador confirma que sin él falla con "INSERT command
denied". El turno que elige un rotativo usa los permisos de Turnos que ya tiene.

## Control de tiempo: horas extra en Mi jornada (2026-12-10)

Registrar horas extra, cambiar una pendiente, justificar salidas tardías y ver los próximos turnos
del rotativo pasaron a la web (`HorasExtraJornadaService`). Comparador
`sql/diagnostico/comparar-tiempo-horas-extra.mts`: 19 comparaciones, 0 diferencias, 1 esperada.

- **Actividad como texto.** El ERP actual guarda la actividad como HTML de su editor; la web
  recibe texto y lo guarda escapado (`&lt;`, saltos como `<br>`), así que se lee bien en los dos.
  Nómina → Horas extra mostraba ese HTML crudo (`<p>…</p>`); ahora lo muestra como texto
  (`htmlATextoPlano`), con prueba.
- **Justificar toma el rango de la marcación.** El ERP actual recibe el "desde" y el "hasta"
  del navegador al justificar; erp-node solo recibe la fecha y vuelve a calcular el rango con la
  salida y las horas manuales de Turnos, para que no se pueda justificar otro rato.
- **Doble envío.** Registrar y justificar se hacen de a uno por empleado (GET_LOCK), y justificar
  revisa dentro del bloqueo que la salida siga sin justificar.
- **Fechas locales.** "Hoy", los últimos 30 días y los próximos 14 se calculan en hora de
  Colombia; el ERP actual corre en UTC, y después de las 19:00 ya tomaba el día siguiente.
- **Permiso:** `sql/2026-12-10_tiempo-horas-extra.sql` (INSERT en
  `llx_integrostime_horas_extra`).

## Control de tiempo: lector biométrico en la web (2026-12-10)

La pantalla del lector (`dispositivo_list.php`, `dispositivo_comandos_list.php` y su AJAX) pasó a
erp-node (`LectorService`). Solo deja comandos en `llx_integrostime_dispositivo_comando`: el agente
local los sigue tomando por la API REST del ERP actual (`/comandos/pendientes`, `/resultado`,
eventos), que no se migró. Comparador `sql/diagnostico/comparar-tiempo-lector.mts`: 23
comparaciones, 0 diferencias, 3 esperadas.

- **El PIN no sale del servidor.** El ERP actual mostraba el PIN de cada empleado en la grilla y
  devolvía al navegador los parámetros de cada comando (con el PIN y las fotos en base64). La web
  muestra solo si tiene PIN y un resumen del resultado, sin fotos.
- **Sincronizar sin número.** El ERP actual encolaba la sincronización de un empleado sin
  employeeNo; erp-node la rechaza ("Este empleado no tiene employeeNo asignado todavía.").
- **Cambiar el número de quien ya está en el lector.** El ERP actual lo permitía y el lector se
  quedaba con el número viejo; erp-node pide desvincular primero.
- **Nro Empleado solo letras y números** (hasta 32, el tamaño de la columna).
- **Números repetidos.** Vincular se hace de a uno (GET_LOCK): antes dos personas vinculando a la
  vez podían sacar el mismo "siguiente número" y la segunda fallaba con un error de base de datos.
  Una fila inactiva del empleado se reactiva en vez de fallar por la clave única.
- **Fotos.** Un archivo que no es imagen se rechaza (el ERP actual lo guardaba y lo mandaba al
  lector tal cual); la reducción (640 px, hasta 200 KB) se hace con sharp. Fotos por lote limita
  lo que se descomprime a 200 MB.
- **Permiso:** `sql/2026-12-10_tiempo-lector.sql` (INSERT, UPDATE y DELETE en
  `llx_integrostime_dispositivo_empleado`; INSERT en `llx_integrostime_dispositivo_comando`).
- **Pendiente (CT4b):** la configuración del lector (`admin/dispositivo.php`: datos del equipo,
  probar conexión, mensajes y borrado en bloque) sigue en el ERP actual.

## Control de tiempo: configuración del lector en la web (2026-12-10)

Pantalla `Control de tiempo → Configuración del lector` (reemplaza
`custom/integrostime/admin/dispositivo.php` y `admin/dispositivo_ajax.php`). Solo administradores,
como el ERP actual. Comparador: `sql/diagnostico/comparar-tiempo-lector-config.mts` (AJAX real por
`php/tiempo-lector-config-copia.php`).

Correcciones respecto al ERP actual:

- **IP o host del lector validada.** El ERP actual guardaba cualquier texto (`http://…/isapi`,
  espacios) y el agente fallaba después al conectar. Ahora solo IP o nombre de equipo.
- **Puerto 0 o fuera de rango.** El ERP actual lo cambiaba en silencio por 80; ahora pide un puerto
  entre 1 y 65535.
- **Minutos entre marcaciones negativos.** El ERP actual los cambiaba en silencio por 0; ahora avisa
  (y el máximo es 1440, un día).
- **Guardar es todo o nada.** El ERP actual guardaba cada constante por separado (y los mensajes:
  primero encolaba y luego guardaba); un error a la mitad dejaba la configuración mezclada.
- **"Eliminar empleados" en una sola transacción.** El ERP actual lo hacía desde el navegador, uno
  por uno; si se cerraba la página a la mitad quedaba hecho en parte.
- **La clave del lector nunca llega al navegador.** Se guarda cifrada (dolcrypt), igual que
  `dolibarr_set_const`, y el PHP la lee igual (lo comprueba el comparador).

Hallazgo sin corregir (para el equipo del agente):

- **El método de verificación no se aplica.** `INTEGROSTIME_HIKVISION_VERIFY_MODE` se guarda pero ni
  `sync_usuario` ni el agente (`agente/hikvision_agente_comandos.php`) lo envían al lector
  (`userVerifyMode`): el equipo sigue con el método que tenga configurado localmente. Hace falta que
  el agente lo lea de `GET /integrostime/config` (API del ERP actual) o que viaje en los parámetros de la
  sincronización.

## Tienda en línea: configuración en la web (2026-12-10)

Pantalla `Tienda en línea → Configuración` (reemplaza `custom/integrosecommerce/admin/setup.php`).
Solo administradores, como el ERP actual. Comparador: `sql/diagnostico/comparar-tienda-config.mts`
(página real por `php/tienda-config-copia.php`). "Probar conexión" y la lista de categorías de la
tienda solo hacen GET a su API de integración; el envío sigue en la tarea programada del ERP actual.

Correcciones respecto al ERP actual:

- **El prefijo del externalId no se puede cambiar si ya hay productos en la tienda.** El ERP actual
  solo lo advertía en el texto: al cambiarlo, la siguiente sincronización creaba los productos otra
  vez con el prefijo nuevo (duplicados en la tienda).
- **Prefijo con caracteres no permitidos.** El ERP actual los quitaba en silencio ("M B!" → "MB");
  ahora avisa.
- **Máximo de imágenes fuera de 1 a 10.** El ERP actual lo cambiaba en silencio; ahora avisa.
- **La clave de API nunca llega al navegador.** Se guarda cifrada (dolcrypt) y la tarea del ERP
  actual la lee igual (lo comprueba el comparador).

## Tienda en línea: categorías de la tienda en la web (2026-12-10)

Pantalla `Tienda en línea → Categorías de la tienda` (reemplaza
`custom/integrosecommerce/admin/categorias.php`). Solo administradores. Comparador:
`sql/diagnostico/comparar-tienda-categorias.mts` (página real por `php/tienda-categorias-copia.php`;
las dos copias hablan con una tienda falsa local, `sql/diagnostico/tienda-falsa.mjs`). La lista de
categorías de la tienda solo se lee (GET); el envío sigue en la tarea programada del ERP actual.
Permiso nuevo: `sql/2026-12-10_tienda-categorias.sql`.

Correcciones respecto al ERP actual:

- **"Volver a enviar los productos" marcaba también los que no van a la tienda.** Ahora solo deja
  pendientes los productos con E-Commerce = sí o que ya se enviaron alguna vez, igual que el stock.
  El mensaje cuenta solo esos.
- **Una categoría de la tienda que ya no existe se saltaba en silencio** ("0 categorías
  actualizadas"). Ahora avisa cuál es y no guarda nada.
- **"Asociar por nombre" podía asociar la categoría de e-commerce misma**, que la pantalla no
  muestra (la lista la excluye pero la asociación automática la incluía). Ahora solo asocia las que
  se ven.
- **La cola de la tienda quedaba sin referencia** al marcar un producto que no estaba en ella; ahora
  guarda la referencia del producto.

### Nómina: orquestador único de pagos, fase 1 (reemplaza custom/nomina: registrarEgresoVacaciones, anularAnticipoVacaciones y registrarEgresoCesantias)

Todo egreso de nómina pasa por `PagosNominaService` (diseño en `docs/nomina-pagos.md`). Fase 1:
anticipo de vacaciones y cesantías al fondo, registrar y anular, en
`POST /api/web/nomina/pagos/:origen/:id` y `.../anular` con `nomina.liquidador.write`. El motor de
egresos de compras queda en un módulo pequeño (`MotorEgresosModule`) que usan compras y nómina
dentro de su propia transacción; las pruebas de compras siguen en verde.

Corrige Dolibarr (cada uno con su prueba en `libs/domain/src/nomina/pagos/*.spec.ts`):

- **Monto del navegador:** `registrarEgresoVacaciones` y `registrarEgresoCesantias` tomaban
  `totalNeto` del navegador (vacaciones lo comparaba ±1; cesantías lo usaba tal cual como total del
  egreso). Ahora el servidor recalcula (vacación guardada / `valor_cesantias`), `totalNeto` se ignora
  y los medios deben sumar exactamente el neto («el monto del cliente se ignora», «los medios deben
  sumar exactamente el neto»).
- **Banco sin cuenta contable:** cesantías no lo revisaba (`errorBancosSinCuenta` solo estaba en
  vacaciones). Ahora toda cuenta bancaria debe tener cuenta contable válida, antes de escribir nada
  («banco sin cuenta contable»).
- **Cesantías sin forma de anular:** el pago al fondo no se podía anular desde Nómina y el egreso
  quedaba bloqueado en Egresos («lo generó Nómina»). Ahora se anula por la reversa del motor
  («el pago al fondo se puede anular»).
- **Pagar dos veces:** el PHP revisaba el egreso vigente sin bloquear la fila; dos clics simultáneos
  podían generar dos egresos. Ahora la fila origen se bloquea (`FOR UPDATE`) bajo los candados de
  egresos y notas («no paga dos veces»).
- **Nota y egreso por separado:** cada uno se validaba con su propio `validarPago`; ahora nota,
  egreso y vínculo van en una sola transacción, y las cuentas de la nota se revisan en el PUC
  (existe, activa, sin subcuentas) («cuenta de la nota fuera del PUC»).
- **Empresa del empleado:** el PHP no revisaba la entidad; la cesantía y la vacación se buscan solo
  entre usuarios de la entidad de quien paga (en el SQL; sin prueba unitaria porque las pruebas no
  usan base de datos).

Decisiones tomadas (revisar):

- Permiso: `nomina.liquidador.write` para pagar y anular (el PHP no pedía ninguno en estas rutas).
- Sin máscara de notas por tipo (`INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO`), la nota de causación
  queda sin tipo (como `nominaTipoNotaCausacion`). Con máscara por tipo la web responde que aún no la
  maneja (igual que las demás notas generadas): crear el tipo «Causación de nómina» sigue en Dolibarr.
- Anular deja `fk_egreso` en la vacación / cesantía apuntando al egreso anulado (como el PHP): todas
  las lecturas filtran por estado 10.
- Un anticipo de vacaciones antiguo (egreso en `vacaciones.fk_egreso` sin fila en
  `nomina_vacaciones_pagos`) no se anula desde aquí (como el PHP).

Decisiones abiertas para el equipo:

1. **Pago de más a un empleado** (fase 2, diferencias en nóminas ya pagadas): ¿deducción automática
   en la siguiente nómina o cuenta por cobrar al empleado?
2. **Anticipo pagado por fuera** (en efectivo o desde otro sistema): ¿se registra un egreso de
   caja/banco o solo el registro del anticipo sin asiento?
3. **¿Se permite anular egresos de nómina?** Hoy: sí, solo sin movimientos de banco conciliados y
   con el periodo abierto. Con el periodo cerrado responde 409 (no hace asiento contrario como
   Compras). ¿Se deja así, se permite la reversa con fecha de hoy o se prohíbe del todo?

Pendiente (siguientes fases): neto de la nómina, prima y su anticipo, pagos a entidades de seguridad
social, liquidación de contrato; las pantallas web (Angular) de pago y anulación.

### Aplicación web: familia del empleado (reemplaza custom/nomina: api_familia y nomina_familia, Dolibarr 7542990)

Solo API: `/api/web/nomina/familia` (empleado, guardar, eliminar, listado y su Excel), permiso
`nomina.liquidador.write`. Detalle en `docs/nomina.md`.

**Requiere actualizar el módulo nómina en Dolibarr antes de usarse:** la tabla
`llx_nomina_empleado_familia` (`sql/llx_nomina_empleado_familia.sql` del módulo) no existe todavía en
producción; la crea Dolibarr al actualizar el módulo. Mientras tanto las rutas responden 503 con
`{ error }`. erp-node no la crea (nunca `CREATE`/`ALTER` sobre la base de Dolibarr).

Corrige Dolibarr:

- `empleado/{id}` y `guardar` no revisaban que el empleado fuera de la entidad (se podía registrar
  familia a un usuario de otra entidad o inexistente): ahora 404 («empleado de otra entidad: 404»).
- La regla del contacto principal se leía y escribía sin bloqueo: dos guardados a la vez podían dejar
  dos principales o ninguno. Ahora la fila del empleado se bloquea (`FOR UPDATE`) en la transacción
  de guardar y de eliminar («el primer contacto de emergencia queda principal, con el empleado
  bloqueado»).
- Errores con el status propio: registro inexistente 404 (antes 400).

Pendiente:

- Las variables en los documentos del empleado (`NominaDocumentos`) quedan listas en
  `FamiliaService.variablesEmpleado`, pero los documentos del empleado aún no están portados.
- La impresión del listado (grilla) es de la pantalla web, que no hace parte de esta entrega.

## Mezcla de feat/nomina (Yeison) en feat/tablero-inicio (2026-12-10)

Se mezclaron desprendibles y exportaciones, el orquestador de pagos de nómina (anticipo de
vacaciones y cesantías al fondo), la corrección de vacaciones en la liquidación de contrato y la
familia del empleado. Todo es API: todavía no tienen pantalla en la web.

- **Egresos:** se tomó el motor de egresos de Yeison (`motor-egresos.service.ts`) y se le agregaron
  los ganchos que usan Provisiones y el egreso de nómina (`alRegistrar`, `terceroActivo` →
  `terceroSinRol`, `alAnular`), ejecutados en la misma transacción después del motor. Los
  comparadores de egresos (libres, proveedor, nómina, pagos a entidades) dan 0 diferencias; se
  actualizaron para pasar el motor.
- **Permisos:** `sql/2026-12-10_nomina-pagos-familia.sql` (UPDATE de `llx_cesantias`; la tabla de
  familia cuando exista).
- **Dos mecanismos de pago conviven:** el egreso de nómina y los pagos a entidades de Provisiones
  (nuestros, T4/T5) y el orquestador de Yeison (anticipo de vacaciones y cesantías al fondo). No se
  pisan; a futuro conviene unificarlos en el orquestador.
- **Hallazgo previo a la mezcla:** en `comparar-anticipos-proveedor.mts` queda 1 diferencia ("pagos
  de Dolibarr": el PHP crea 2 `llx_paiementfourn`, erp-node 1) en "anticipo con dos medios". Sale
  igual sin la mezcla. Además, a ese comparador le faltaba el script
  `2026-12-08_egresos-pagos-dolibarr.sql`.

## Pedidos de venta PD2: cambios de estado (2026-12-10)

- **Corrige integros: no elimina un pedido con facturas vinculadas.** `CommandeIntegros::delete`
  lo borraba y quitaba el vínculo (la factura quedaba sin su pedido). erp-node responde 409.
- **Clasificar no facturado un pedido en borrador:** Dolibarr responde éxito sin cambiar nada
  (`UPDATE … AND fk_statut > 0`); erp-node avisa que en borrador no se clasifica.
- **Stock con el pedido:** si la empresa descuenta stock al validar el pedido
  (`INTEGROS_STOCK_DECREASE_ON_ORDER` / `_BOTH` o `STOCK_CALCULATE_ON_VALIDATE_ORDER`), validar,
  volver a borrador, anular y eliminar se rechazan en erp-node y siguen en Dolibarr. Mercaboy
  descuenta en la factura, así que no le aplica.
- **Volver a borrador con una factura vinculada al revés** (`facture → commande`): integros solo
  revisa `commande → facture` y lo permite; erp-node hace lo mismo (sin cambio).
- **Foto de auditoría del pedido:** ahora incluye contactos, movimientos de stock, todos los
  vínculos, correos y enlaces, como `integrosVentasTabsFoto('pedido')`; no incluye los archivos de
  la carpeta (igual que la del presupuesto).
- **Permisos:** `sql/2026-12-10_pedidos-acciones.sql` (DELETE en `llx_commande`, `llx_commandedet`
  y sus extrafields).
- Comparador `sql/diagnostico/comparar-pedidos-acciones.mts`: 13 iguales, 0 diferencias, 2
  esperadas.

## Pedidos de venta PD3: factura desde el pedido (confirmProducts.php)

erp-node crea la factura en borrador como `custom/integros/src/ordenes/venta/confirmProducts.php`
(comparador `sql/diagnostico/comparar-pedidos-facturar.mts`: 3 iguales, 0 diferencias, 2
esperadas). Correcciones respecto a integros:

- **Volvía a facturar una línea ya facturada.** La pantalla deshabilita las líneas con status 1,
  pero el servidor no lo revisaba: con el id de una línea facturada creaba otra factura. erp-node
  responde 409.
- **El tipo de la línea se perdía.** confirmProducts.php no pasaba `product_type`, etiqueta,
  unidad ni precio de compra a la línea de la factura: un servicio quedaba como producto. erp-node
  los copia del pedido.
- **Sumaba líneas distintas.** Juntaba las del mismo producto y precio aunque tuvieran distinto
  descuento (la sumada tomaba el de la primera) y juntaba las líneas libres de igual precio. erp-node
  solo junta las del mismo producto, precio, descuento, IVA y descuento de integros.

Siguen en Dolibarr: facturar varios pedidos a la vez (la lista de órdenes), la validación de precios
(`INTEGROS_VALIDACION_PRECIOS_ORDENES`) y los pedidos en otra moneda.

## Pedidos de venta PD3b: PDF del pedido (pdf_orden_venta_simple)

erp-node genera el PDF del pedido con el formato `orden_venta_simple` de integros (el que usan las
órdenes de venta), no con `eratosthene` de Dolibarr (el `COMMANDE_ADDON_PDF` configurado), igual que
el presupuesto usa `cotizacion_simple`. Se genera al pedirlo y no se guarda en los documentos del
pedido. Comparador `sql/diagnostico/comparar-pedidos-pdf.mts` (con los permisos de producción): 20
iguales, 0 diferencias, 2 esperadas. Correcciones respecto a integros:

- **Juntaba en una línea la descripción de la línea.** `dol_string_nohtmltag` quitaba los saltos;
  erp-node los conserva, como en el presupuesto y la orden de compra.
- **«Un billón pesos m/cte».** El valor en letras solo agregaba «de» tras millón/millones; erp-node
  también tras billón/billones.

No se muestran las retenciones ni los impuestos de los campos adicionales del pedido (IBUA, ICUI,
retefuente…): `llx_commande_extrafields` de mercaboy no tiene esas columnas. El texto libre de los
pedidos (`ORDER_FREE_TEXT`) solo reemplaza `__FROM_NAME__` y `__FROM_EMAIL__`; el resto de variables
de Dolibarr (`pdf_getSubstitutionArray`) quedan como están. Sigue en Dolibarr el PDF de pedidos en
otra moneda (erp-node responde 409).

## Pedidos de venta PD4a: crear el pedido y editar la cabecera (commande/card.php y note.php)

erp-node crea el pedido en borrador `(PROVn)` y cambia su cabecera y sus notas como la ficha de
integros (`Commande::create`, `set_date`, `setDeliveryDate`, `availability`, `demand_reason`,
`setPaymentTerms`, `setPaymentMethods`, `set_ref_client`, `update_note`), con la misma auditoría y
los mismos eventos de agenda. Comparador `sql/diagnostico/comparar-pedidos-cabecera.mts` (con los
permisos de producción): 21 iguales, 0 diferencias, 3 esperadas. Correcciones respecto a Dolibarr:

- **Cambiar la fecha de un pedido validado respondía «éxito» sin cambiar nada** (`set_date` solo
  actualiza `fk_statut = 0`). erp-node responde 409: la fecha solo se cambia en borrador.
- **Aceptaba un contacto de otro tercero.** erp-node exige que el contacto sea del cliente del pedido.
- **Aceptaba ids de diccionario que no existen o están inactivos** (tiempo de entrega, origen,
  condición y modo de pago). erp-node responde 400.
- **Un comercial sin «ver todos los clientes» podía crear pedidos para cualquier cliente** enviando el
  id. erp-node solo acepta los clientes que le corresponden.

Agregar, cambiar y eliminar líneas: ver PD4b. Con `PRECIOS_VENTA_POR_ALMACEN` activo, crear sigue
en el ERP actual (erp-node responde 409).

## Pedidos de venta PD4b: agregar, cambiar y quitar líneas (custom/integros/src/commande/card.php)

erp-node agrega, cambia y quita productos de un pedido en borrador sin facturas como la ficha de
integros (`addline`, `updateline`, `confirm_deleteline` sobre `Commande` de Dolibarr 24), con el
descuento en % o en pesos (`tipo_descuento` / `monto_descuento`), la revisión del stock al agregar,
el límite de la preorden al cambiar y la misma auditoría («línea agregada / editada / eliminada»).
Comparador `sql/diagnostico/comparar-pedidos-lineas.mts` (con los permisos de producción): 24
iguales, 0 diferencias, 3 esperadas. Correcciones respecto a integros:

- **Precio mínimo al agregar sin el descuento:** el formulario manda `remise`/`remise_type` y no
  `remise_percent`, así que la revisión del mínimo usaba 0 %. Con un descuento que dejaba el precio
  bajo el mínimo, la línea se guardaba. erp-node revisa el precio con el descuento.
- **Precio con IVA y descuento en pesos al cambiar:** integros convertía el monto a % sobre el
  precio sin IVA del formulario, que va vacío, y guardaba 0 %. erp-node lo convierte con el precio
  sin IVA que resulta del precio con IVA.
- **Productos que no están en venta:** el buscador de integros no los ofrece, pero el servidor los
  aceptaba. erp-node responde 400.
- **Mensajes:** las claves sin traducir `CantBeLessThanMinPrice` y `ErrorCannotModifyOrderWithInvoices`
  y el error vacío de agregar a un pedido validado son ahora textos claros.
- **Estado de facturación de la línea:** al editar una línea sin fila de campos adicionales integros
  deja `status` NULL; erp-node deja 0 (el valor por defecto). Para integros los dos son «sin
  facturar»; el comparador los iguala.

Siguen en el ERP actual (erp-node responde 409): agregar con `PRECIOS_VENTA_POR_ALMACEN` o con
`PRECIOS_REDONDEO_TTC_MARGEN`, líneas con descuento con las reglas de redondeo de Precios activas
(`PRECIOS_REDONDEO_REGLAS_ACTIVO`), y pedidos en otra moneda.

### Aplicación web: dotación (reemplaza custom/nomina: api_dotacion, nomina_dotacion, nomina_dotacion_entregas, nomina_dotacion_stock y nomina_dotacion_avisos; Dolibarr 906b1f5, efca100, a5e4b71, c8016e7 y ff3fa24)

Solo API: `/api/web/nomina/dotacion` (configuración, emisores, elementos, grupos por cargo, ficha del
empleado, periodos, entregas, devoluciones, datos del acta, acta firmada y paz y salvo). Detalle y
permisos en `docs/nomina.md`.

**Requiere actualizar el módulo nómina en Dolibarr antes de usarse:** las 12 tablas
`llx_nomina_dotacion_*` (`sql/llx_nomina_dotacion*.sql` del módulo) no existen todavía en
producción; las crea Dolibarr al actualizar el módulo. Mientras tanto todas las rutas responden 503
con `{ error }`. erp-node no las crea (nunca `CREATE`/`ALTER` sobre la base de Dolibarr). Los
repositorios se escribieron contra el esquema de esos `.sql`; conviene una prueba manual contra la
copia de pruebas apenas el módulo esté actualizado allí.

Corrige Dolibarr:

- Guardar la configuración general y guardar un elemento con sus productos escribían por partes (si
  una referencia fallaba quedaba guardado a medias): ahora se valida todo (emisor, acta, bodega,
  causa) y se escribe en una sola transacción.
- La ficha de dotación no revisaba que el empleado fuera de la entidad: ahora 404.
- Sin candados: dos registros a la vez de la misma entrega podían descontar el inventario dos veces y
  dos devoluciones a la vez podían devolver más de lo entregado. Ahora se bloquean (`FOR UPDATE`)
  periodo → entrega → productos (en orden de id), y la conciliación del inventario se hace dentro
  de la misma transacción.
- La devolución revisaba lo disponible por fila, sin sumar dos filas del mismo elemento (se podía
  devolver más de lo entregado en una sola devolución): ahora se acumula.
- La antigüedad mínima restaba meses con desborde de fin de mes (31 de mayo − 3 meses = 3 de marzo):
  ahora queda en el último día del mes (28 de febrero).
- Errores con el status propio: periodo o entrega inexistente 404 (antes 400).

Pendiente:

- **PDF del acta de entrega y actas unidas** (`POST entregas/acta`, `entregas/actas-unidas`): usan el
  diseñador de documentos del empleado (`NominaDocumentos`, plantillas docx), que no está portado.
  Siguen en Dolibarr; la API expone sus datos (`GET entregas/:id/acta`) y descarga el PDF ya
  generado. Igual el paz y salvo: sus variables están en `GET empleado/:id/paz-y-salvo`.
- Recordatorios antes de la fecha límite (`cronRecordatorios`): siguen en el cron de Dolibarr.
- Movimientos de inventario con la contabilización automática de integros encendida: responden 409
  (se registran en Dolibarr, que genera el asiento), como la toma física web.
- La `alerta` de la contabilización automática del movimiento siempre va vacía (con la
  contabilización automática encendida la API responde 409 en lugar de mover).
- Las pantallas web (configuración, ficha y entregas) no hacen parte de esta entrega.

## Product Manager, fase 1: servicios en el listado y la ficha de productos (2026-12-10)

Plan del área en `docs/product-manager.md`. Sin tocar stock ni contratos del POS.

- Listado: columna y filtro "Tipo" (Producto/Servicio); el Stock de un servicio sale vacío (la venta
  POS les descuenta stock y quedan en negativo: 11 servicios en la copia mercavil031126).
- Ficha: campo Duración (`llx_product.duration`, número entero + unidad, p. ej. `8h`, `30mn`), solo
  en servicios; en productos la columna no se toca.

Corrige Dolibarr:

- Convertir en servicio un producto con existencias distintas de cero en `llx_product_stock`: el
  clásico lo cambia sin revisar (`setValueFrom`) y el inventario queda por fuera de existencias y
  tomas físicas (que solo cuentan productos). Ahora 409 con las bodegas y cantidades: hay que llevar
  el inventario a cero antes.

Mismo comportamiento que el clásico (antes la web no lo aplicaba):

- Un servicio exige además `service.lire` (ver la ficha, precios, notas, documentos, eventos),
  `service.creer` (crear, editar, cambiar precio, notas, documentos, convertir en servicio) y
  `service.supprimer` (eliminar). En mercaboy hay grupos con `produit.creer` sin `service.creer`:
  esos usuarios ya no pueden editar servicios en la web (tampoco en el clásico).

Pendiente:

- Un usuario con solo `service.*` (sin `produit.lire`) no entra al área de productos en la web.
- La lista de cambios de precio no revisa `service.*` (usa el permiso de Precios).

## Product Manager, fase 2a: listas de materiales en solo lectura (2026-12-10)

Listado y ficha (productos, servicios y costo) de `llx_bom_bom`, permiso `bom.read`. No escribe en
la base. Costo: port de `Bom::calculateCosts` probado con vectores del PHP real
(`sql/diagnostico/generar-vectores-costo-lista.php`).

Corrige Dolibarr (el costo puede diferir del clásico solo en estos casos; la línea lleva aviso):

- Línea de servicio sin unidad: el clásico toma la escala de la primera fila de `llx_c_units`
  (tonelada) y calcula horas sin sentido; aquí la línea no tiene horas (con puesto o duración, 0).
- Unidad que no es de tiempo en un servicio: el clásico usa su escala como segundos (gramos dan
  costo negativo); aquí no tiene horas.
- Puesto de trabajo o lista hija inexistente: el clásico corta el cálculo (total parcial, costo
  unitario 0); aquí la línea vale 0 y se suman las demás.
- Producto inexistente: el clásico lo calcula con el tipo del producto de la línea anterior; aquí es
  producto. Sublistas en ciclo (el clásico no termina) y eficiencia 0 (el clásico falla): línea en 0.

Pendiente:

- La ficha de integros no muestra las líneas cuyo producto ya no existe (en mercavil, 2 por lista);
  la web sí, con "Producto no encontrado". Conviene limpiar esas líneas en la fase 2b.
- Sin permiso de exportación propio del módulo: quien ve las listas puede exportar la grilla.

## Product Manager, fase 3: puestos de trabajo (2026-12-10)

Listado y ficha con edición de `llx_workstation_workstation` (con sus grupos de usuarios y
máquinas): crear, editar, activar/desactivar y eliminar, permisos `workstation.workstation.read`,
`.write` y `.delete`. Escrituras: `sql/2026-12-10_fabricacion-web.sql` (sección fase 3).
Comparador contra el clásico listo pero sin correr: `sql/diagnostico/comparar-puestos-trabajo.mts`
(ver `docs/product-manager.md`).

Corrige Dolibarr:

- Ref repetida: la tabla no tiene índice único y el clásico la acepta (409). Ref vacía al editar: el
  clásico la guarda (400); al crear, vacía toma la siguiente `WKSTATION-NNNN`.
- La siguiente ref se calcula al guardar y bajo candado; el clásico la calcula al abrir el
  formulario y dos personas creando a la vez obtienen la misma.
- Tarifas por hora negativas o no numéricas y operarios negativos o con decimales: 400 (el clásico
  los guarda tal cual con `price2num`).
- Grupos de usuarios o recursos inexistentes: 400 (el clásico guarda el id).
- Eliminar revisa productos, líneas de listas de materiales y de órdenes de fabricación aunque el
  módulo BOM o MRP esté apagado, y explica quién lo usa (el clásico dice `ErrorRecordHasChildren`).

Pendiente:

- Clonar puesto, pestañas Notas y Documentos: no se migraron (en mercavil hay 1 puesto, sin notas
  ni documentos).
- Puesto por defecto de un servicio (`llx_product.fk_default_workstation`): sigue solo en el
  clásico; la web lo respeta al eliminar.

## Product Manager, fase 2b: edición de listas de materiales (2026-12-10)

Crear, modificar cabecera y líneas, validar (ref `BOMyymm-nnnn`), volver a borrador, desactivar,
reabrir, clonar y eliminar listas de materiales desde la web, con `bom.write` / `bom.delete`, eventos
de agenda y auditoría de integros como el clásico. Escrituras: `sql/2026-12-10_fabricacion-web.sql`
(sección fase 2b). Detalle en `docs/product-manager.md`.

Corrige Dolibarr:

- Cantidades 0, negativas o no numéricas (cabecera y líneas): 400; el clásico las guarda.
- Eficiencia de línea fuera de (0, 1]: 400; el clásico la cambia por 1 sin avisar.
- Producto, bodega, unidad, puesto y lista hija deben existir; el producto a fabricar no puede ser
  materia prima ni una línea de su propia lista; la lista hija no puede ser la misma lista ni una
  que ya la contiene (ciclo).
- Eliminar una línea solo en borrador (el clásico solo revisa `status < 0`).
- Eliminar una lista usada como hija o con órdenes de fabricación: 409 con el detalle (el clásico
  la borra y deja referencias rotas).
- Clonar no copia fecha ni usuario de validación del original.
- La ref definitiva se calcula bajo candado al validar.

Pendiente:

- Ejecutar los GRANT de la fase 2b antes de publicar.
- Pestañas Notas, Documentos y Agenda de la lista; generar el PDF al validar (la carpeta de
  documentos sí se renombra a la ref definitiva).
- Validar con una numeración distinta de `mod_bom_standard`: solo en el clásico.
- Comparador contra el clásico sin escribir.
- Las líneas cuyo producto ya no existe (2 por lista en mercavil, fase 2a) ya se pueden eliminar
  desde la web con la lista en borrador.

## Product Manager, fase 4a: órdenes de fabricación sin stock (2026-12-11)

Listado, ficha, crear desde una lista validada, editar cabecera y líneas en borrador, regenerar,
validar (ref `MOaamm-nnnn`), volver a borrador, cancelar, reabrir, clonar y eliminar desde la web,
con `mrp.read` / `mrp.write` / `mrp.delete`. Escrituras: `sql/2026-12-10_fabricacion-web.sql`
(sección fase 4a). Detalle en `docs/product-manager.md`.

Corrige Dolibarr:

- Cantidades 0, negativas o no numéricas: 400; el clásico las guarda.
- Listas o sublistas con cantidad 0, que no existen o con ciclo: error claro; el clásico falla o se cuelga.
- Al cambiar la lista, el producto o el tipo, las líneas se generan de nuevo (el clásico deja las anteriores).
- Producto, bodega, tercero y proyecto deben existir; el fin previsto no puede ser anterior al inicio.
- Reabrir con consumos o producción deja la orden en curso, no validada.
- Clonar toma la fecha de hoy y no copia fecha de validación ni usuario que modificó.
- Eliminar: 409 si tiene consumos, producción u órdenes hijas (el clásico la borra y deja el stock movido).
- La cantidad escrita en líneas de servicio no se reemplaza por la duración.

Pendiente:

- Ejecutar los GRANT de la fase 4a antes de publicar.
- ~~Consumir y producir (fase 4b, mueve stock)~~: hecho en la fase 4b.
- Pestañas Notas, Documentos y Agenda de la orden; PDF de la orden.
- Si mercavil crea `llx_categorie_mo`, descomentar su GRANT (hoy el clásico no puede eliminar órdenes).

## Product Manager, fase 4b: consumir y producir en órdenes de fabricación (2026-12-11)

En la ficha de una orden validada o en curso, pestaña "Consumir y producir": consumir y producir
por línea (o todo lo pendiente), agregar líneas, anular un consumo o una producción (devuelve el
stock), eliminar líneas sin registros, cerrar y cancelar devolviendo el stock. Mueve stock con
`MovimientosStockService.registrar`; sin asiento contable (como el clásico). Escrituras:
`sql/2026-12-10_fabricacion-web.sql` (sección fase 4b). Detalle y análisis de bloqueos frente a
`sp_pos_crear_ticket_v1` en `docs/product-manager.md`.

Corrige Dolibarr:

- Producción en negativo: 400; el clásico hace una "recepción" negativa que baja el stock con tipo entrada.
- Costo unitario negativo o no numérico: 400; el clásico lo acepta.
- Enviar con todas las cantidades en 0: 400; el clásico deja la orden "en curso" sin registrar nada.
- La bodega debe existir en la entidad.
- Candado por orden y bloqueo de existencias y productos: dos envíos simultáneos no consumen doble.

Pendiente:

- **Antes de publicar: apagar las acciones de escritura de órdenes de fabricación en el ERP
  clásico** (permiso `mrp` de escritura o botones de producir) y ejecutar los GRANT de la fase 4b.
- Productos por lotes o series, kits con `PRODUIT_SOUSPRODUITS` y servicios con
  `STOCK_SUPPORTS_SERVICES`: hoy 409 ("regístrelo en el ERP clásico"); en mercavil no se usan.
- Costo sugerido sin precio de proveedor ni conversión de horas de servicios (el clásico sí).
- Asiento contable de la producción (decisión pendiente 1 de `docs/product-manager.md`).
- Los demás escritores de stock de erp-node bloquean "producto → existencias" y el POS y la 4b
  "existencias → producto": unificar el orden si aparecen deadlocks (se reintentan).

## Gastos y viáticos GV1: listado, resumen y ficha de consulta (custom/gastosviaticos)

erp-node muestra el listado (`viaticos_list.php`), las tarjetas de resumen y la ficha
(`detalle_viatico.php`) con las mismas reglas de visibilidad de `api_viaticos`. Comparador:
`sql/diagnostico/comparar-viaticos.mts` (18 iguales, 0 diferencias, 1 esperada).

- **Ficha de otra entidad:** `api_viaticos::ficha` buscaba el viático solo por id, sin revisar la
  entidad; erp-node responde 404 («El viático no existe.»). Es la diferencia esperada del comparador.
- **Fecha de hoy:** las revisiones para legalizar (fechas de gastos futuras, días abierto) usaban la
  fecha UTC del servidor; después de las 19:00 ya era el día siguiente. erp-node usa la hora local.
- **Texto heredado sin cambiar:** «Falta configurar la cuenta de cuenta por pagar al empleado…»
  repite «cuenta» porque así lo arma `ViaticosContabilidad::cuentaConfigurada`; se mantuvo igual
  para que el comparador coincida. Se puede pulir cuando la legalización pase a erp-node (GV4).
- Siguen en el ERP actual: crear y editar la solicitud, aprobar, desembolsar, legalizar, reintegro,
  pago del exceso, cobro por nómina, soportes, PDF y la configuración (GV2–GV5).

## Gastos y viáticos GV2a: crear, editar, aprobar, anular y eliminar la solicitud

erp-node reemplaza `nuevoViatico`, `actualizarViatico` y `borrarViatico` (gastosviaticos.lib.php:
newViatico, updateViatico, deleteViatico). Comparador:
`sql/diagnostico/comparar-viaticos-solicitudes.mts` (21 iguales, 0 diferencias, 6 esperadas).
Permiso nuevo: `sql/2026-12-10_viaticos-solicitudes.sql`.

Correcciones (las esperadas del comparador van primero):

- **Anular un viático sin desembolsar era imposible:** `actualizarViatico` rechazaba todo estado
  ≥ 3 («Para desembolsar usa el botón…») y el anulado es 5. erp-node lo anula, con la fecha de
  cierre de hoy (el PHP además la dejaba vacía: la ponía y la borraba después).
- **Anular un desembolsado dejaba el viático anulado aunque respondía error:** `updateEstado`
  guardaba el estado antes de las demás validaciones. erp-node valida todo y guarda en una sola
  transacción; si algo falla, no cambia nada.
- **Un borrador no se podía editar sin cambiarle el estado** («Estado no válido.»).
- **El borrador nuevo quedaba con fecha de aprobación, entrega y cierre de hoy**; ahora vacías.
- **Crear aprobado no revisaba el monto aprobado** (podía ser mayor a lo solicitado o cero).
- **Entidad:** el viático nuevo no guardaba la entidad (quedaba en 1) y editar o eliminar no la
  revisaba; ahora se guarda la del usuario y uno de otra entidad responde «El viático no existe.».
- **Aprobador:** cambiaba en cada edición de un viático aprobado; ahora solo al aprobar.
- **Solicitante:** podía ser un usuario inexistente o inactivo; ahora se revisa.
- **Consecutivo:** se tomaba sin candado; dos a la vez podían repetir la referencia.
- **Fechas:** el orden solicitud → aprobación → entrega → cierre se revisa por día (con la hora,
  aprobar el mismo día podía quedar «antes» de la solicitud).
- **Mensajes:** sin los prefijos repetidos («Error al guardar el viático: Error al guardar: …»).
- **Numeración:** si `GASTOS_VIATICOS_MASCARA` no está configurada, erp-node lo avisa (el PHP
  guardaba la referencia `ErrorBadMask`).

## Gastos y viáticos GV2b: gastos del viático y sus soportes

erp-node reemplaza `saveGasto`, `editarGasto`, `eliminarGasto`, `obtenerEvidenciasGasto` y
`eliminarEvidencia` de api_viaticos (gastosviaticos.lib.php: saveGasto, updateGasto, deleteGasto,
getEvidenciasGasto y deleteEvidencia). Los soportes se guardan en la misma carpeta del ERP actual
(`htdocs/custom/gastosviaticos/documentos_anexos`, con el prefijo de `uniqid()`), así que los dos
los ven. Comparador: `sql/diagnostico/comparar-viaticos-gastos.mts` (12 iguales, 0 diferencias,
5 esperadas; los soportes se prueban solo del lado de erp-node, en una carpeta temporal, porque el
PHP no recibe archivos desde la consola). Permiso nuevo: `sql/2026-12-10_viaticos-gastos.sql`.

Correcciones (las esperadas del comparador van primero):

- **Editar un gasto lo marcaba «sin soporte»:** `updateGasto` ponía `gastos_sin_soporte`, la
  ubicación, el centro de costos y el responsable en 1 cuando no llegaban (el formulario no los
  manda), y la revisión para legalizar contaba todo gasto editado como «sin soporte». erp-node
  conserva lo guardado; «sin soporte» es una casilla del formulario.
- **Cuenta con subcuentas, fecha futura:** solo las impedía el navegador; el servidor las
  aceptaba. erp-node exige una cuenta activa de movimiento y una fecha hasta hoy.
- **Quitar un soporte cuyo archivo ya no está** fallaba («No se encontró la ruta del archivo.») y
  lo dejaba en la lista para siempre; erp-node lo quita.
- **Monto gastado:** se sumaba y restaba por partes (crear no usaba transacción: si fallaba a
  mitad quedaba descuadrado) y lo gastado de más no volvía a 0 al bajar un gasto. erp-node lo
  recalcula con la suma de los gastos, en la misma transacción.
- **Centro de costos:** con centros activos, un usuario sin «Elegir el centro de costo» no podía
  guardar (se le exigía un campo que no veía); ahora conserva el guardado.
- **Validaciones del servidor:** que la cuenta, el centro, el tercero y el usuario existan; que la
  cuenta con base tenga tarifa (solo lo revisaba el navegador); concepto de hasta 200 caracteres.
- **Archivos huérfanos:** al eliminar el gasto sus soportes quedaban en el disco; ahora se borran.
- **Gasto de otro viático:** las rutas del PHP llevan solo el id del gasto; erp-node revisa que
  sea del viático de la ruta y de la entidad del usuario.
- **Permisos:** editar un gasto exigía solo «Registrar gastos» (`saveGasto` servía para los dos);
  erp-node pide «Editar gastos» para cambiarlo.
- **Tipos de soporte:** solo pdf, jpg, jpeg y png, como el PHP, con el tope de `MAIN_UPLOAD_DOC`.

## Gastos y viáticos GV3a: desembolso y pago del exceso

erp-node reemplaza `desembolsar`, `anularDesembolso`, `pagarExceso`, `anularExceso` y `mediosPago`
de api_viaticos (ViaticosContabilidad). El egreso libre (tipo 3, a nombre del solicitante) lo
registra, valida y anula el motor de egresos que ya usan Compras y Nómina, en la misma transacción
que cambia el viático y deja el historial. Comparador: `sql/diagnostico/comparar-viaticos-desembolso.mts`
(61 iguales, 0 diferencias, 1 esperada: coinciden el egreso, sus medios, líneas y asiento, lo que
mueve el banco, la anulación y el historial). Permiso nuevo: `sql/2026-12-10_viaticos-desembolso.sql`.

Correcciones:

- **Texto del historial del desembolso** (la esperada del comparador): el PHP escribe el valor con
  `price()` («$300 000»); erp-node como el resto del módulo («$ 300.000»).
- **Hora de entrega del dinero:** era la UTC del servidor (`date('H:i:s')`); ahora la de Colombia.
- **Doble desembolso:** la revisión del egreso vigente iba fuera de la transacción; dos clics o dos
  personas a la vez podían generar dos egresos. erp-node bloquea el viático (bajo el candado del
  consecutivo de egresos) y revisa dentro.
- **Medios de pago:** el PHP aceptaba centavos y media peseta de diferencia con el monto; erp-node
  exige pesos enteros y la suma exacta (las columnas de monto son enteras).
- **Entidad:** el viático de otra entidad se podía desembolsar o anular; ahora responde que no existe.
- **Solicitante inactivo:** el PHP solo exigía que existiera; el motor de egresos exige un usuario
  activo, como en cualquier egreso de la web. Sin caso en mercaboy; queda anotado por si aparece.
- **Anular el pago del exceso con el periodo cerrado:** como cualquier egreso de la web, se anula
  con el asiento contrario fechado hoy. El desembolso, igual que en el PHP, no se anula si su
  asiento está en un periodo cerrado.

## Gastos y viáticos GV3b: reintegro del saldo con recibo de caja

erp-node reemplaza `generarReintegro` y `anularReintegro` de api_viaticos (ViaticosContabilidad). El
recibo de caja libre (tipo 3, a nombre del solicitante, `tipo_fk_soc` 3) lo registra, valida y anula
un motor nuevo de recibos de caja (`MotorRecibosCajaService` en facturación, módulo pequeño como el
de egresos), en la misma transacción que amarra el recibo al viático y deja el historial.
Comparador: `sql/diagnostico/comparar-viaticos-reintegro.mts` (70 iguales, 0 diferencias, 14
esperadas: coinciden el recibo, sus medios y líneas, el asiento salvo el tipo de tercero, lo que
entra al banco con su enlace, la auditoría del recibo, la anulación y el historial). Corrió con los
permisos de producción: no hace falta script nuevo.

Correcciones:

- **Tercero del asiento del recibo** (esperada del comparador): integros escribe `tipo_tercero = 2`
  (proveedor) con el id del usuario en `fk_tercero`, es decir, el asiento queda a nombre de la
  sociedad que tenga ese mismo id. erp-node lo escribe como usuario (`tipo_tercero = 3`), como ya
  hacen los egresos de un usuario. Los recibos de reintegro que ya generó integros siguen con 2.
- **Doble reintegro:** la revisión del recibo vigente iba fuera de la transacción; dos clics podían
  generar dos recibos. erp-node bloquea el viático (bajo el candado del consecutivo de recibos) y
  revisa dentro.
- **Medios de pago:** pesos enteros y suma exacta, como en GV3a.
- **Cuenta de la línea:** el PHP no revisaba que existiera, fuera de movimiento ni estuviera activa;
  el motor de recibos sí (como el de egresos).
- **Consecutivo:** el PHP numeraba con `get_next_value` sin bloqueo; erp-node bloquea las referencias
  del mes (`FOR UPDATE`) bajo el candado `recibos-caja-consecutivo`. El procedimiento del POS sigue
  numerando con `MAX + 1` sin ese candado: el bloqueo de filas evita que los dos tomen el mismo
  número a la vez, pero queda anotado por si aparece un duplicado.
- **Entidad:** el viático de otra entidad ahora responde que no existe.

Pendiente (sigue en el ERP actual): si el viático tiene **cobro por nómina**, el pago del resto del
saldo también quita de nómina las cuotas pendientes; erp-node lo rechaza con un aviso y se hace en
el ERP actual hasta GV4 (cobro por nómina).

## Gastos y viáticos GV4a: legalizar y revertir la legalización

erp-node reemplaza `legalizar` y `revertirLegalizacion` de api_viaticos (ViaticosContabilidad). La
nota contable la crea, numera, contabiliza y anula el motor de notas generadas de contabilidad
(`NotasGeneradasService.crearValidada` y `NotasContablesService.anularGenerada`) en la misma
transacción que cierra o reabre el viático. Comparador:
`sql/diagnostico/comparar-viaticos-legalizacion.mts` (55 iguales, 0 diferencias, 19 esperadas:
coinciden el viático, la nota con sus movimientos y el asiento, la anulación al revertir y el
historial). Corrió con los permisos de producción: no hace falta script nuevo.

Correcciones:

- **Cuenta de anticipos de Contabilidad:** si la cuenta de anticipos de viáticos (o la de un gasto)
  es la de anticipos de clientes o proveedores de Integros › Contabilidad
  (`INTEGROS_CUENTA_ANTICIPO_RECIBOCAJA` / `_EGRESO`), la validación de la nota exige un proveedor
  y crea o cruza anticipos: el PHP fallaba con «Línea N (anticipo): elige el proveedor del
  anticipo». erp-node no la usa y dice qué cuenta cambiar. Para los anticipos de viáticos conviene
  una cuenta propia (p. ej. 133015 A trabajadores).
- **Fecha de la nota y del cierre:** era la UTC del servidor (después de las 19:00 ya el día
  siguiente); ahora la de Colombia.
- **Doble legalización:** la revisión iba fuera de la transacción; dos clics o un gasto registrado
  a la vez podían legalizar dos veces o con otro total. erp-node bloquea el viático y revisa dentro;
  si los gastos cambiaron, pide volver a abrirlo.
- **Cuentas de los gastos:** `guardarNotaContable` no revisaba que existieran ni fueran de
  movimiento (solo la revisión de la pantalla); ahora también al crear la nota.
- **Entidad:** el viático de otra entidad se podía legalizar o revertir.

Diferencias aceptadas:

- La auditoría de la nota: el PHP la crea en borrador y audita solo la validación; el motor de
  erp-node la audita completa como creada y validada.
- Un viático no desembolsado responde solo «No se puede legalizar: Solo se legaliza un viático
  desembolsado.», sin el resto de la revisión.

Sigue en el ERP clásico: revertir un viático legalizado **antes** de la nota contable (asiento
interno `gastos_viaticos`): el PHP borraba ese asiento sin revisar el periodo cerrado.

## Gastos y viáticos GV4b: cobro del saldo por nómina

erp-node reemplaza `cobrarNomina`, `anularCobroNomina` y el pago del resto de `reintegro` de
api_viaticos (ViaticosContabilidad: cobrarPorNomina, anularCobroNomina y generarReintegro con cobro
vigente). Las cuotas las programa un servicio nuevo de nómina, `DeduccionesProgramadasService`
(`@erp/domain/nomina`): crea o reutiliza la deducción recurrente (`llx_c_deducciones_recurrentes`)
y una cuota por período en `llx_user_deductions`, dentro de la transacción del viático. Comparador:
`sql/diagnostico/comparar-viaticos-cobro-nomina.mts` (72 iguales, 0 diferencias, 0 esperadas:
coinciden los rechazos, el viático, la deducción con sus cuotas y el historial, también con una
nómina validada sembrada que ya descontó una cuota). Los permisos sobre las tablas de deducciones ya
están en `sql/2026-12-08_nomina-escrituras.sql`: no hace falta script nuevo.

Correcciones:

- **Tipo de nómina por defecto:** sin `TIPO_NOMINA` configurado, el PHP programaba las cuotas por
  quincenas, pero la liquidación de nómina toma mensual por defecto, así que una cuota quincenal
  podía no caer en ninguna nómina o caer dos en la misma. erp-node usa el mismo tipo que la
  liquidación. En mercaboy está configurado (quincenal), así que allí no cambia nada.
- **Doble cobro:** la revisión y la programación iban fuera de una transacción; dos clics podían
  programar el cobro dos veces. Ahora se bloquean el viático y la deducción.
- **Anular a medias:** anular no revisaba el resultado de borrar las cuotas ni de desactivar la
  deducción; ahora todo va en una transacción.
- **Entidad:** un viático de otra entidad se podía cobrar o anular; ahora responde que no existe.

## Gastos y viáticos GV5: configuración

erp-node reemplaza `admin/setup.php` (cuentas contables, tipo de nota de la legalización si la
numeración va por tipo y días de alerta) y `admin/permisos.php` (guía de permisos con quién los
tiene hoy y grupos de ejemplo) en Finanzas › Configuración de viáticos, solo para administradores.
Quién tiene cada permiso lo da el dominio de usuarios (`GruposPermisosService.titularesDeModulo`).
Comparador: `sql/diagnostico/comparar-viaticos-config.mts` contra las páginas reales (8 iguales,
0 diferencias, 6 esperadas: coinciden las constantes guardadas, el estado de cada cuenta, los
mensajes y la tabla de permisos). No hace falta script de permisos.

Correcciones:

- **Guardado a medias:** con los días de alerta fuera de rango, setup.php ya había guardado las
  cuentas y luego mostraba el error. erp-node revisa todo antes y no guarda nada.
- **Cuentas que no sirven:** setup.php guardaba cuentas inexistentes, inactivas o con subcuentas y
  solo después las marcaba en rojo; también aceptaba la cuenta de anticipos de clientes o
  proveedores de Integros › Contabilidad, con la que la legalización falla al validar la nota (ver
  GV4a). erp-node las rechaza al guardar.

## Bodega (EWM) EW1: diseño de la bodega (pasillos, racks y categorías)

erp-node reemplaza `custom/integrosewm/src/pasillos/pasillosform.php` (y `lib/pasillos.lib.php`) en
Bodega (EWM) › Diseño de la bodega: el plano de cada almacén con sus pasillos (arrastrar para
moverlos, girar de a 90°), la grilla de pasillos con sus racks y lo ubicado, y el panel de racks
de cada lado. Suma las categorías de rack (`llx_c_categorias_rack`), que en integros solo se
editaban en el diccionario de Dolibarr y sin las cuales no se podía configurar un rack. Ver pide
«Ver gestión de bodegas»; cambiar, además «Gestionar pasillos». La recepción de mercancía al
validar una compra (`ewm_bodega_inicial`) ya la hacía erp-node desde la validación de facturas de
compra. Comparador: `sql/diagnostico/comparar-bodega-diseno.mts` contra las funciones reales de
`pasillos.lib.php` (8 iguales, 0 diferencias, 6 esperadas). Script de permisos:
`sql/2026-12-10_bodega-diseno.sql`.

Correcciones:

- **Código repetido:** el pasillo se identifica por una letra, pero el PHP solo revisaba en el
  navegador que no se repitiera en el almacén; erp-node lo revisa en el servidor.
- **Quitar un lado con producto:** la revisión de `updateAisleCodeEdit` unía `ubicacion_id` (el
  rack) con el id del pasillo y nunca bloqueaba; además, si se quitaban los dos lados a la vez, no
  borraba ningún rack. erp-node no deja quitar un lado con producto ubicado y borra el rack del lado
  que se quita si está vacío.
- **Eliminar con producto:** `deletePasillo` eliminaba el pasillo aunque tuviera producto ubicado y
  dejaba sus racks sueltos. erp-node no lo deja si hay producto y borra los racks con el pasillo.
- **Racks:** `saveconfiguracion` armaba el SQL con lo que llegara (sin validar números ni categoría),
  guardaba lo que podía y respondía éxito; permitía dejar el rack con menos niveles o estibas que la
  posición más alta con producto. erp-node valida enteros positivos y categoría activa, rechaza
  reducir por debajo de una posición ocupada y guarda todo o nada.
- **Pasillos encimados:** todos los pasillos nuevos nacían en (100, 100), uno encima de otro;
  erp-node pone el nuevo a la derecha del que está más a la derecha.
- **Mover sin permiso y clave en la página:** mover un pasillo solo pedía sesión, y la página
  ponía la api key del usuario en el JavaScript. erp-node exige «Gestionar pasillos» y usa la sesión
  web.
- **Ocupación:** la columna `ocupacion` de pasillos y racks nunca se actualizaba; erp-node calcula
  la ocupación de cada rack con lo ubicado (posiciones con producto sobre niveles × estibas) y la
  pinta con los colores del plano del ERP clásico.

## Bodega (EWM) EW2a: recepciones

erp-node reemplaza `custom/integrosewm/src/bodega/listado_recepciones.php` (y `setMercanciaRecibida`,
`listMercanciaRecibida` y `getFacturasProveedor` de `class/api_bodega.class.php`) en Bodega (EWM) ›
Recepciones: se elige la factura de compra con mercancía por ubicar, la línea y la casilla (nivel,
estiba) de un rack del pasillo, y se guarda. Pide «Recepciones». Comparador:
`sql/diagnostico/comparar-bodega-recepciones.mts` contra `setMercanciaRecibida` real (12 iguales,
0 diferencias, 10 esperadas). Script de permisos: `sql/2026-12-10_bodega-recepciones.sql`.

Decisión del usuario (2026-12-10): en erp-node EWM solo ubica.

Correcciones:

- **Stock contado dos veces:** recibir sumaba la cantidad directo a `llx_product_stock`,
  `llx_product.stock` y `llx_product_batch`, sin movimiento de inventario (sin rastro ni costo
  promedio), aunque en mercaboy el stock ya entra con la recepción de la orden de compra. erp-node
  no toca el stock del almacén: solo ubica.
- **Lo ubicado de cada línea no se guardaba:** `qty_almacenado` nunca se actualizaba, así que no se
  podía recibir una factura por partes (la pantalla exigía ubicar todo de una vez). erp-node lo guarda
  y marca la línea completa (estado 10) al ubicar toda su cantidad.
- **Validación solo en el navegador:** el servidor aceptaba ubicar más de lo recibido, en un nivel o
  estiba que el rack no tiene, y volver a ubicar una línea ya completa. erp-node lo rechaza, todo o
  nada.
- **Una fila por recepción:** cada recepción creaba una fila nueva aunque el producto ya estuviera en
  esa posición; erp-node suma a la del mismo producto y lote.
- **Facturas:** el buscador mostraba solo 4 facturas, de cualquier entidad, y armaba el SQL con lo que
  se escribía; erp-node lista todas las de la entidad con su proveedor y lo pendiente.
- **Hora y clave:** la fecha de la ubicación y del movimiento se guardaba en UTC; ahora es la de
  Colombia. La página ya no pone la api key del usuario en el JavaScript.
- **Plano:** quien tiene Recepciones, Almacenados o Salidas ve los pasillos aunque no tenga «Ver
  gestión de bodegas» (antes la API no revisaba permisos).

## Bodega (EWM) EW2b: productos almacenados

erp-node reemplaza `custom/integrosewm/src/bodega/listado_almacenados.php` (y `setMercanciaAlmacenada`
y `getProductsAlmacenados` de `class/api_bodega.class.php`) en Bodega (EWM) › Almacenados: la grilla
de lo ubicado en los racks del almacén (posición, producto, lote y cantidad) y mover de una posición
a otra eligiendo la fila de origen, la cantidad y la casilla de destino. Ver pide «Ver gestión de
bodegas» o «Almacenados»; mover, «Almacenados». Comparador:
`sql/diagnostico/comparar-bodega-almacenados.mts` contra `setMercanciaAlmacenada` real (12 iguales,
0 diferencias, 3 esperadas). No hace falta script de permisos (usa el de EW2a).

Correcciones:

- **Mover a otro almacén:** el ERP clásico dejaba mover a un pasillo de otro almacén, con lo que el
  producto quedaba ubicado en un almacén distinto del que tiene su stock. erp-node lo rechaza y pide
  un traslado de inventario.
- **Posición inexistente o la misma:** aceptaba un nivel o estiba que el rack no tiene, y mover a la
  misma posición (restaba y sumaba en la misma fila y dejaba un movimiento). erp-node lo rechaza.
- **Concurrencia:** leía la cantidad de origen y escribía el resultado; dos personas moviendo a la vez
  podían dejar cantidades equivocadas. erp-node bloquea las filas y resta con UPDATE condicionado.
- **Listado:** mostraba el stock total del producto en el almacén (o del lote), no lo que hay en cada
  posición; erp-node muestra cada posición con su cantidad.
- **Hora:** la fecha de la ubicación nueva y del movimiento se guardaba en UTC; ahora es la de Colombia.

## Bodega (EWM) EW2c: salidas

erp-node reemplaza `custom/integrosewm/src/bodega/listado_salidas.php` (y `getRemisiones`,
`listProductosRemision` y `setMercanciaDespachada` de `class/api_bodega.class.php`) en Bodega (EWM) ›
Salidas: se elige la remisión, de qué posiciones sale cada producto (o lote) y se despacha.
Comparador: `sql/diagnostico/comparar-bodega-salidas.mts` (16 iguales, 0 diferencias, 6 esperadas).
Correcciones del ERP clásico:

- **Stock (decisión del usuario, 2026-12-10):** despachar restaba `product_stock.reel` y
  `product_batch.qty` directo, sin movimiento de inventario, aunque la venta ya descuenta el stock
  (`INTEGROS_STOCK_DECREASE_ON_INVOICE`): contaba dos veces. En erp-node la bodega solo cambia la
  ubicación.
- **Despacho a medias:** marcaba la remisión como despachada (`estado = 1`) aunque se tomara menos de
  lo pedido. erp-node exige tomar exactamente lo de cada producto y lote.
- **Remisiones en borrador:** el listado mostraba todas las de `estado = 0`, de cualquier entidad y
  también en borrador o abandonadas. erp-node solo lista las validadas o cerradas de la entidad.
- **Producto o lote equivocado:** aceptaba sacar de una posición con otro producto u otro lote.
- **Concurrencia:** bloquea la remisión y las posiciones (por id) y resta con UPDATE condicionado.
- **Fechas:** el movimiento quedaba en UTC; ahora en hora de Colombia.

## Bodega (EWM) EW3a: informe de existencias y movimientos de bodega

erp-node reemplaza `custom/integrosewm/src/bodega/listado_existencias.php` y
`src/movimientos/listado_movimientos.php` (`listExistencias` y `listMovimientos` de
`class/api_bodega.class.php`). Comparador: `sql/diagnostico/comparar-bodega-informes.mts`
(5 iguales, 0 diferencias, 1 esperada). Correcciones del ERP clásico:

- **Origen de un movimiento entre posiciones:** mostraba el nivel y la estiba del destino (los toma de
  la fila de ubicación, que es la de destino). La tabla no guarda los del origen, así que erp-node
  muestra solo el rack de origen.
- **Filtros como SQL:** `listExistencias` y `listMovimientos` pegaban en la consulta el `where` que
  manda el navegador (inyección SQL). En erp-node se filtra en la grilla y por un rango de fechas.
- **Movimientos sin rango:** se pedían de a 50 sin límite de fechas; erp-node consulta un rango
  (por defecto el mes actual, máximo un año) y avisa si pasa de 5.000.
- **Exportar a PDF:** sigue en el ERP clásico; la web exporta a Excel y CSV con los filtros.

## Bodega (EWM) EW3b: inventario de bodega (conteo por posición)

`custom/integrosewm/src/inventario/` nunca quedó terminado en el ERP clásico: «nuevo» deja un
`var_dump($user); exit;`, la carga de Excel solo llena `llx_ewm_inventario_temp` (que en mercaboy no
existe) con el almacén 1 fijo e inyección SQL, nunca aplica nada, y el listado lee `llx_inventory`
con una consulta que falla (`f.date_valid`). Por decisión del usuario (2026-12-10) erp-node lo hace
nuevo y coherente con «la bodega solo ubica»:

- Bodega (EWM) › Inventario de bodega: se elige almacén y pasillo, se anota lo contado en cada
  posición y se guarda. Las posiciones sin contar no cambian.
- Guardar fija `llx_ewm_product_ubicacion.qty` a lo contado (solo si la cantidad del sistema no
  cambió mientras se contaba) y deja un movimiento `tipo_movimiento = 3` («Ajuste por conteo»;
  el faltante sale de la posición y el sobrante entra). El stock del almacén no cambia.
- El tipo 3 es nuevo: el listado de movimientos del ERP clásico lo lista sin fallar, pero no tiene
  texto para él. Comparador: `sql/diagnostico/comparar-bodega-informes.mts`, sección 3.
- Pendiente para otra etapa si hace falta: cargar el conteo desde Excel y registrar producto
  encontrado en una posición vacía.

## Bodega (EWM) · EW4a remisiones de salida y de entrada (consulta)

erp-node: Bodega (EWM) › Remisiones de salida y Remisiones de entrada (listado por rango de fechas
y ficha de consulta en el panel). Crear, editar y validar remisiones sigue en el ERP clásico.
Comparador: `sql/diagnostico/comparar-bodega-remisiones.mts` (10 iguales, 0 diferencias, 4 esperadas).

Corrige integros (`class/api_remision.class.php` y `api_remisionFourn.class.php`):

- **Fechas corridas un día:** el listado en pantalla sumaba un día a la fecha, la fecha límite, la
  creación, la modificación y el cierre (`strtotime(... ' +1 day')`); solo la exportación salía bien.
- **Uniones por el id equivocado:** el listado unía pagos (`paiement_facture`), campos de la factura
  (`facture_extrafields`) y transacciones DIAN por el id de la **remisión**, no el de la factura:
  mostraba datos de otra factura que tuviera ese mismo número.
- **Sin entidad:** listaba remisiones de todas las entidades.
- **Anulada:** la remisión anulada (`fk_statut` 3) salía como «Estado no seteado».
- **Inyección SQL:** el filtro `where`, `orderBy`, `limit` y las fechas del rango llegaban de la
  petición y se pegaban en la consulta. En erp-node se filtra en la grilla y por fechas validadas.

## Bodega (EWM) · EW4b1 validar y eliminar remisiones

erp-node: en la ficha de la remisión (salida y entrada), **Validar** (D) un borrador con líneas y
**Eliminar** (X) un borrador. Exige «Crear remisiones de salida/entrada» (el ERP clásico pedía los
permisos de facturas de proveedor). Comparador: `sql/diagnostico/comparar-bodega-remisiones-acciones.mts`
(11 iguales, 0 diferencias, 6 esperadas). Permiso nuevo: `sql/2026-12-10_bodega-remisiones.sql`.

Corrige integros (`class/remision.class.php` y `remision_fourn.class.php`, copias de la clase de facturas):

- **Validar dispara el evento de facturas (`BILL_VALIDATE`) con la remisión.** La rutina de integros
  `billValidate` toma el número de la remisión como si fuera el de una factura: a la **factura con
  ese mismo número** le quita el bloqueo de usuario y la marca de pedido (comprobado en el
  comparador) y puede ajustarle las líneas de regalo. También deja al prospecto solo como cliente
  (1) y, con períodos bloqueados en modo «rechazar», aplica a la remisión el bloqueo contable de
  facturas. erp-node no dispara nada de facturas: valida, numera y marca al cliente como lo hace
  `Societe::setAsCustomer` (el prospecto queda «cliente y prospecto», 3).
- **Anular (`setCanceled`)**, sin botón en la ficha, desvincula los descuentos de la factura cuyo
  número coincide con el de la remisión (`societe_remise_except.fk_facture = id de la remisión`).
  erp-node no ofrece anular.
- La clase valida una remisión **sin líneas** o **ya validada** (cambia el validador y la fecha); la
  ficha solo escondía el botón. erp-node lo rechaza.
- La remisión de **entrada** marcaba al **proveedor como cliente** (`setAsCustomer`). erp-node no.
- Sin máscara de numeración (`INTEGROSEWM_REMISIONES_SALIDA_MASCARA` / `…_ENTRADA_MASCARA`) el ERP
  clásico fallaba sin mensaje; erp-node pide configurarla.

## Bodega (EWM) · EW4b2 crear y editar remisiones

erp-node: **Nueva remisión** (N) en Remisiones de salida y de entrada (tercero, fecha, ref., condición
y modo de pago, notas) y, en la ficha del borrador, **Editar** (M) la cabecera, **Agregar producto**
(A) y cambiar o quitar cada línea (cantidad, precio con o sin IVA, IVA, descuento por unidad en % o en
pesos, descripción, ref. del proveedor en entrada y el reparto en lotes). Exige «Crear remisiones de
salida/entrada». Comparador: `sql/diagnostico/comparar-bodega-remisiones-edicion.mts` (13 iguales, 0
diferencias, 4 esperadas). Permiso nuevo: `sql/2026-12-11_bodega-remisiones-edicion.sql`.

Corrige integros (`src/remisiones*/card.php`, `class/api_remision*.class.php` saveNewLine):

- **Crear una remisión de entrada siempre falla** en el ERP clásico: `RemisionFourn::create` recalcula
  los totales con `update_price`, que escribe la columna `tva` (la tabla no la tiene) y deshace todo
  («FailedToUpdatePrice»). Además la ficha de entrada exige el modo de pago pero no lo guarda, ni la
  condición ni las notas. erp-node la crea con todos sus datos.
- **saveNewLine no revisa permisos ni el estado**: agrega y cambia líneas en remisiones ya validadas
  (comprobado). Arma el SQL con los valores del formulario sin escapar (`idprod`, `qty`, `rowid`…).
  erp-node exige el permiso y el borrador, y usa parámetros.
- **Totales de la cabecera descuadrados al editar una línea**: resta `$objDet->tva`, un campo que no
  existe, así que el IVA de la cabecera crece en cada edición (en el comparador: 1.710,72 contra
  1.197,45 reales). erp-node recalcula los totales sumando las líneas.
- **Toda línea queda como producto** (`product_type` 0), también los servicios. erp-node guarda el
  tipo del producto.
- **Lotes solo revisados en el navegador**: el servidor no comprobaba que los lotes fueran del
  producto, que sumaran la cantidad ni (en salida) la existencia del lote. erp-node lo revisa.
- Dinero con `float`; erp-node calcula igual (precio sin IVA, descuento por unidad redondeado a 2, IVA
  por unidad redondeado a 2, × cantidad) con aritmética exacta.
- La ficha mostraba «Modificada» (tms) en la hora de MySQL (UTC); erp-node la muestra en hora local.
- Sin cambio: en salida, sin modo de pago elegido toma `PREDEFINED_PAYMENT_MODE` como la ficha (que lo
  imponía aunque se eligiera otro; erp-node respeta el elegido).

## Bodega (EWM) · EW4c cargar remisiones desde Excel

erp-node: **Bodega (EWM) › Cargar remisiones** lee la plantilla de integros (B1 fecha, fila 5 el
cliente con su NIT o cédula en B5, desde la fila 7 ref., cantidad, valor bruto, % descuento y %
impuestos), muestra la revisión de cada fila y crea la remisión de salida en borrador con las filas
válidas, en una sola transacción, con la condición y el modo de pago elegidos; la abre en el panel.
Al confirmar se vuelve a leer el archivo en el servidor. Exige «Cargue de remisiones». La plantilla
se descarga desde la pantalla. Comparador: `sql/diagnostico/comparar-bodega-cargue-remisiones.mts`
(11 iguales, 0 diferencias, 3 esperadas). Sin permisos nuevos.

Corrige integros (`class/procesar_remision_xlsx.php`):

- **Cada línea guardaba el subtotal de la línea como precio unitario** (`subprice`) y dejaba vacíos
  su total sin IVA y su total; la descripción iba con el nombre del producto y la etiqueta con la
  ref.; todo quedaba como producto. erp-node guarda la línea igual que al agregarla a mano.
- **El IVA se calculaba sobre el total de la línea** y no por unidad como en saveNewLine (en el
  comparador, 185,18 contra 185,19): la misma remisión daba otro IVA según cómo se creara.
- **La cabecera quedaba como «PROVn»** (sin los paréntesis de todo borrador) y sin condición ni modo
  de pago elegidos, ni fecha límite.
- **El cliente se buscaba solo por NIT**, sin revisar que fuera cliente ni que estuviera activo, y
  tomaba uno cualquiera si varios tenían el mismo NIT; erp-node lo exige único, cliente y activo.
- **Lo que se guardaba lo mandaba el navegador** (productos, cantidades e importes): erp-node vuelve
  a leer el archivo en el servidor al confirmar.
- **Productos por lotes sin lotes**: se guardaban sin repartir. erp-node marca la fila («agréguelo
  desde la ficha») si el producto tiene lotes con existencia.
- La fecha podía ser futura; la revisión marcaba como error el nombre, la dirección, la ciudad y el
  teléfono del contacto (no se usan); no había límite de filas (erp-node: 500, como la ficha).

## Agenda · AG1 calendario y ficha (consulta)

Reemplaza `comm/action/index.php` (calendario) y `comm/action/list.php` en la web: vistas de mes,
semana, día y lista, mes pequeño, pendientes del usuario (vencidos, hoy, próximos 7 días),
categorías con color que se pueden ocultar y ficha del evento en panel lateral.

- Mismas reglas de acceso que `list.php`: sin «Ver todos los eventos» solo los asignados al usuario
  (`fk_user_action` o recurso); sin «ver todos los clientes» solo eventos sin tercero o de sus clientes.
- Los eventos automáticos (facturas validadas, productos creados…, el 95 % de la tabla) se muestran
  resumidos por día y categoría; un clic abre la lista de ese día. El ERP clásico los pinta uno a uno
  y el mes se vuelve ilegible.
- Rango máximo de una consulta: 62 días y 3.000 eventos manuales (la pantalla avisa si se recorta).
- Pendiente general, no solo de la agenda: «Modificó» sale de `tms` (TIMESTAMP) y la conexión no fija
  la zona de la sesión MySQL, así que puede verse en UTC, igual que en usuarios, grupos y contactos.
- Crear, editar, mover, marcar hecho y eliminar: AG2.

## Agenda · AG2 crear, editar, mover, marcar hecho y eliminar

Reemplaza las acciones de `comm/action/card.php` y el arrastre de `comm/action/index.php`
(`mupdate`) para los eventos manuales. Deja la misma auditoría de integros (`agenda_eventos`) que la
ficha del ERP clásico. Comparador: `sql/diagnostico/comparar-agenda-edicion.mts` (23 iguales,
0 diferencias, 2 esperadas).

- **Fin antes del inicio** (esperada): `ActionComm::create`/`update` igualaban el fin al inicio sin
  avisar; erp-node lo rechaza.
- **Tercero, contacto y usuarios** (esperada): el ERP clásico guardaba cualquier id que llegara.
  erp-node exige un tercero activo de la entidad (y del comercial si no ve todos los clientes), un
  contacto activo de ese tercero y usuarios asignados activos.
- **Eventos automáticos**: la ficha dejaba cambiar título, tercero y estado de los eventos que crea
  el sistema (factura validada, producto creado…). erp-node no los modifica ni los mueve.
- **Bloqueo**: la edición bloquea solo la fila del evento (`FOR UPDATE OF a`); al eliminar se borran
  también categorías y recordatorios del evento, como `ActionComm::delete`.
- Siguen en el ERP clásico: proyecto y tarea del evento, recordatorios, eventos recurrentes,
  enviar el evento por correo y adjuntos.

## Tienda en línea · EN1 motor de envío (productos)

Porta el envío de productos de `custom/integrosecommerce/class/ecommercesync.class.php`
(`syncPending`, `syncProducts`, `buildProductPayload`, conciliación y retiro) a erp-node, con el
mismo contrato hacia la tienda (`/api/integracion/v1`: búsquedas, `POST /productos`,
`POST /productos/lote`, lotes de 50 o 18 MB, uno a uno ante 413, reintentos por red). Comparador:
`sql/diagnostico/comparar-tienda-envio.mts` contra una tienda falsa (10 iguales, 0 diferencias,
2 esperadas).

- **Hallazgo: nadie envía los pendientes.** En el ERP clásico el envío corre al final de cada
  petición de Dolibarr y una tarea programada (`scripts/sync_pendientes.php` o la tarea de Dolibarr
  `cronSyncPending`) recoge lo demás. En este servidor esa tarea no corre (no hay crontab y la tarea
  de Dolibarr está desactivada), así que lo que marca erp-node (stock de ventas POS, precios…) queda
  pendiente y no se envía. erp-node trae su propia tarea: `TIENDA_ENVIO_COLA=true` la enciende
  (cada `TIENDA_ENVIO_INTERVALO_SEGUNDOS`, 300 por defecto) y respeta Habilitado/En pausa de la
  configuración. Usa un candado (`GET_LOCK('envio-tienda')`): no corren dos envíos a la vez. Si se
  enciende, no programar también `sync_pendientes.php`.
- **Cambios que llegan durante el envío** (esperada): el ERP clásico limpiaba las marcas de
  pendiente al terminar aunque el producto hubiera cambiado mientras se enviaba (p. ej. una venta
  movió el stock), y ese cambio no se enviaba nunca. erp-node solo limpia la marca si no cambió
  después de leer el producto.
- **Última ejecución** (esperada): EN1 guarda `clientes: null`; los clientes y las promociones van
  en EN2. Se guarda con DELETE + INSERT en `llx_const` (producción no tiene UPDATE en esa tabla).
- Pantalla `Tienda en línea → Productos a sincronizar`: «Enviar pendientes ahora» (A, hasta unos
  100 s), «Enviar ahora» (N) y «Reenviar imágenes» (M) de los elegidos (máximo 200), con el
  resultado en la pantalla. «Encolar todos» pasa del atajo T al O: la T es de «Vista» en la barra de
  la grilla.

## Tienda en línea · EN2 envío de clientes y promociones

Porta `syncCustomer`, `syncPendingCustomers`, `syncPromotion`, `syncChangedPromotions` y
`deletePromotion` de `EcommerceSync` (módulo integrosecommerce). El envío de pendientes (automático
o «Enviar pendientes ahora») manda productos, luego clientes y luego promociones, como `syncPending`.
Comparador: `sql/diagnostico/comparar-tienda-envio.mts` (22 iguales, 0 diferencias, 7 esperadas,
contando las de EN1). Permiso nuevo: `sql/2026-12-11_tienda-envio-promociones.sql`.

- **Cliente marcado durante el envío** (esperada): el ERP clásico lo dejaba como enviado aunque se
  volviera a marcar mientras se enviaba; erp-node lo deja pendiente.
- **Tercero inactivo** (esperada): el ERP clásico lo enviaba (solo revisaba el estado de los
  contactos); erp-node lo omite con «El tercero está inactivo.».
- **Promoción que falló y se corrigió** (esperada): el ERP clásico solo reenviaba las que ya
  tenían id de la tienda, así que una promoción cuyo primer envío falló (p. ej. sin productos) no
  se volvía a enviar aunque se corrigiera. erp-node la reenvía cuando cambia.
- **Promoción que termina hoy** (esperada en la noche): el ERP clásico comparaba con `CURDATE()`
  de la base, que es UTC: desde las 7 p. m. ya es mañana y las que terminan hoy no se enviaban.
  erp-node usa la fecha de Colombia (también en la pantalla).
- **Borrar de la tienda** (esperada): el ERP clásico quitaba la fila de la cola y, si la promoción
  seguía activa, el siguiente envío automático la volvía a subir. erp-node la deja como «Borrada de
  la tienda» y solo la vuelve a enviar si la promoción cambia en el ERP.
- Pantallas: Clientes con «Enviar pendientes ahora» (A) y «Enviar ahora» (N) de los elegidos
  (máximo 50); «Encolar todos los marcados» pasa de T a O (la T es de «Vista»). Promociones con
  casillas, «Enviar las activas ahora» (A), «Enviar ahora» (N) y «Borrar de la tienda» (B).
- Pendiente menor (no se cambió): en Clientes los botones «Terceros» (R) y «Contactos» (C) usan
  letras de la barra de la grilla (Recargar y Columnas).

## Control de acceso · IA1 IPs autorizadas y registro (custom/integrosac)

Nuevo en erp-node: Administración → Control de acceso y Registro de accesos, y la revisión de IP
al iniciar sesión en la web. Necesita `sql/2026-12-11_control-acceso.sql` (crea las tablas
`llx_iac_*`, la columna `llx_user.ip_bypass` y los GRANT). Todo queda apagado hasta encenderlo.

| Comportamiento del ERP clásico                                                                                                                               | erp-node                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Tomaba la IP de cabeceras que manda el navegador (`CF-Connecting-IP`, `X-Real-IP`, `X-Forwarded-For`): cualquiera podía decir que venía de una IP autorizada | Usa la IP que entrega Apache (proxy de confianza solo en el mismo servidor)      |
| Aceptaba máscaras de rango inválidas (`/99`, `/-1`)                                                                                                          | Exige 0–32 (IPv4) o 0–128 (IPv6)                                                 |
| «Entrar desde cualquier IP» (`ip_bypass`) solo se podía marcar a administradores, que nunca se bloquean: no servía                                           | Se marca a cualquier usuario                                                     |
| Guardaba `IAC_BLOCK_MESSAGE` pero nunca lo mostraba                                                                                                          | Se muestra al bloquear; vacío, el mensaje con la IP                              |
| Dejaba encender el control sin ninguna IP, o quitar/desactivar la última, y todos quedaban por fuera                                                         | No deja encenderlo sin una IP activa ni quitar la última mientras está encendido |
| El registro guardaba la hora de la base (UTC en este servidor)                                                                                               | Hora local                                                                       |
| «Vaciar registro» borraba todo (TRUNCATE)                                                                                                                    | «Borrar anteriores al Desde» conserva lo reciente                                |
| Revocaba el acceso con el campo adicional `acceso` del usuario                                                                                               | No existe en mercaboy; queda pendiente si se necesita                            |

Pendiente para las etapas siguientes: perfiles de horario, usuarios y horarios, «Mi horario», el
bloqueo por horario con aviso y cierre al terminar, y el perfil «Acceso 24 horas».

## Control de acceso · IA2 Perfiles de horario (custom/integrosac/admin/schedules.php)

Nuevo en erp-node: Administración → Perfiles de horario, con la semana de cada perfil y la
franja de cada día (marcaciones esperadas de Control de tiempo). Usa las tablas de IA1.

| Comportamiento del ERP clásico                                                                                                                             | erp-node                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Guardar un día borraba sus franjas y las creaba con varias peticiones sueltas: un error a la mitad dejaba el día vacío                                     | Todo el día (o los días elegidos) se guarda en una transacción                                  |
| Solo se editaba un día a la vez                                                                                                                            | Se puede guardar la misma franja para varios días (p. ej. lunes a viernes)                      |
| Entrada/salida obligatorias, descansos en pareja y marcaciones dentro de la franja solo se revisaban en el navegador                                       | Se revisan también en el servidor (también entrada antes de salida y tolerancias 0–600 enteras) |
| Eliminaba perfiles con usuarios asignados (quedaban sin horario y, con el control por horario encendido, sin poder entrar) o usados por jornadas de nómina | No deja eliminarlos; pide reasignar primero                                                     |
| No había cómo cambiar el nombre ni la descripción del perfil                                                                                               | Se cambian desde la pantalla                                                                    |
| Nombres de perfil repetidos                                                                                                                                | No se repiten                                                                                   |
| La fecha de creación quedaba en la hora de la base (UTC)                                                                                                   | Hora local                                                                                      |
| Emitía el evento `CambioHorario` por WebSocket                                                                                                             | No hay quién lo escuche en erp-node; queda pendiente si se necesita                             |

## Control de acceso · IA3a Horarios de usuarios y «Mi horario» (users_schedule.php, my_schedule.php)

Nuevo en erp-node: Administración → Horarios de usuarios (perfil, horario propio, sin horario,
encender/apagar) y Personas → Mi horario (cada usuario ve su semana y si está dentro ahora).
El bloqueo por horario al entrar, el aviso antes del cierre y las opciones de 24 horas van en IA3b.

| Comportamiento del ERP clásico                                                                                   | erp-node                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Revisaba el horario con la hora de la base (UTC en este servidor): dejaba entrar o bloqueaba cinco horas corrido | Hora local                                                                          |
| Guardaba franjas propias a quien tenía perfil; no se usaban y no avisaba                                         | Pide pasar a horario propio primero                                                 |
| Franjas propias encimadas (08–13 y 12–15)                                                                        | Se rechazan; se guardan varias franjas y varios días de una vez, en una transacción |
| La fecha del horario quedaba en la hora de la base                                                               | Hora local                                                                          |
| Listaba también usuarios inactivos                                                                               | Solo usuarios activos de la entidad                                                 |

## Control de acceso · IA3b Bloqueo por horario, aviso y cierre de la sesión (afterLogin, check_session.php, setup.php)

Nuevo en erp-node: en Horarios de usuarios, el bloque «Control por horario» (encender, minutos de
aviso, «Acceso 24 horas» para quien no tenga horario y «Todos con 24 horas»). Al entrar se revisa
el horario; la sesión vence al terminar la franja, la web avisa los últimos minutos con cuenta
regresiva y al llegar a cero lleva al ingreso con el motivo. Todo apagado hasta que el
administrador lo encienda.

| Comportamiento del ERP clásico                                                | erp-node                                                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| El horario solo se revisaba si el control por IP estaba encendido             | Son independientes: cada uno con su interruptor                                            |
| «Cualquier IP» saltaba también el horario                                     | Solo salta la revisión de IP                                                               |
| Un horario apagado bloqueaba al usuario (no encontraba franjas activas)       | Apagado = sin restricción de horario, como dice la pantalla                                |
| Dejaba encender el control con usuarios sin horario: quedaban por fuera       | No deja, salvo con «Acceso 24 horas» para quien no tenga horario (se les asigna al entrar) |
| «Todos con 24 horas» era una opción guardada que se aplicaba en cada guardado | Es una acción con confirmación; la opción queda en 0                                       |
| La revisión de la sesión usaba la hora de la base (UTC)                       | Hora local; la cuenta regresiva usa el reloj del servidor                                  |
| Si el usuario solo tenía acceso un día y ya pasó, no decía el próximo         | «Próximo acceso: el próximo viernes de 06:00 a 08:00»                                      |

Pendiente menor: alargar o apagar el horario de alguien con la sesión abierta no alarga su
sesión (vence en la hora que tenía; se avisa antes y vuelve a entrar). Acortarlo sí la acorta.

## Correo CO1: cuentas y proveedores (2026-12-11)

| Tema                                                                                                                                                                                                            | Estado                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Módulo nuevo de cuentas de correo (SMTP, Microsoft 365 Graph y Google Workspace con cuenta de servicio), tablas propias `llx_erp_correo_*` (script `sql/2026-12-11_correo.sql`).                                | Hecho                  |
| Los secretos (clave SMTP, secreto de la aplicación, llave de la cuenta de servicio) se guardan cifrados con la llave de la instancia y nunca vuelven al navegador.                                              | Hecho                  |
| Asignación de la cuenta de envío por tipo de documento, con cuenta por defecto.                                                                                                                                 | Hecho                  |
| Los 9 envíos existentes (facturas, presupuestos, retenciones, documento soporte, nómina, desprendibles, dotación, pedidos a terceros) siguen usando `CorreoDolibarrService` (constantes MAIN_MAIL_*) hasta CO4. | Pendiente CO4          |
| Cola con reintentos e historial (CO2), plantillas (CO3), envío masivo (CO5).                                                                                                                                    | Hecho (CO2, CO3 y CO5) |

## Correo CO2: cola e historial (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                    | Estado        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `CorreoService.encolar()` (API pública del dominio correo): valida destinatarios y tamaño de adjuntos según el proveedor, copia los adjuntos en `DOL_DATA_ROOT/erp_correo/AAAA/MM/<uuid>/` y guarda el envío en `llx_erp_correo_envio`.                                                                                                                 | Hecho         |
| Cola (`CORREO_COLA`, encendida; cada `CORREO_COLA_INTERVALO_SEGUNDOS`=30 s y al encolar): toma cada envío con un UPDATE condicionado (dos instancias no lo mandan dos veces), reintenta los errores temporales a 1, 5, 30 min y 2 h; al quinto intento o con un error permanente queda «Falló». Un envío «enviando» por más de 10 min vuelve a la cola. | Hecho         |
| Administración › Envíos de correo: historial por fechas, tipo y estado, detalle con el mensaje tal como salió (iframe con sandbox) y descarga de adjuntos, reenviar (crea un envío nuevo) y cancelar pendientes; «Nuevo correo» escrito a mano.                                                                                                         | Hecho         |
| Limpieza de adjuntos viejos de `erp_correo` (no se borran por ahora).                                                                                                                                                                                                                                                                                   | Pendiente     |
| Historial en la ficha de cada documento (`CorreoService.deDocumento`) se conecta en CO4.                                                                                                                                                                                                                                                                | Pendiente CO4 |

## Correo CO3: plantillas (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                            | Estado        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Administración › Plantillas de correo sobre `llx_c_email_templates` (las mismas del ERP clásico): por tipo de documento, predeterminada única por tipo, activa, privada («solo para mí»), adjuntar el documento; editor HTML con formato, variables y vista previa con datos de ejemplo. Script `sql/2026-12-11_correo-plantillas.sql` (GRANT). | Hecho         |
| Tipos nuevos de plantilla propios del ERP: `erp_nota_credito_send`, `erp_recibo_caja_send`, `erp_egreso_send`, `erp_general_send`; los demás usan los de Dolibarr (`facture_send`, `propal_send`, `order_send`, `order_supplier_send`, `invoice_supplier_send`, `nomina_send`, `all`).                                                          | Hecho         |
| Variables compatibles con las plantillas del ERP clásico: las de Dolibarr (`__THIRDPARTY_NAME__`, `__[MAIN_INFO_SOCIETE_NOM]__`, `__TOTAL_TTC_FMT__`…) y las de la PLANTILLA_FACTURA de integros (`_EMISOR_`, `_VALOR_`…). Los valores se escapan en el HTML (el ERP clásico no los escapaba).                                                  | Hecho         |
| Las plantillas de fábrica de Dolibarr (entity 0, nombre «(Clave)», con textos `__(Traducción)__`) no se muestran.                                                                                                                                                                                                                               | Decisión      |
| Si un tipo no tiene plantilla, `componer` usa una sugerida (diseño propio por tipo). Los envíos reales la usarán desde CO4.                                                                                                                                                                                                                     | Pendiente CO4 |

## Correo CO4a: enviar facturas y notas crédito (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                         | Estado    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `EnvioDocumentoService` (dominio correo): servicio común para enviar cualquier documento. El dominio dueño entrega destinatario sugerido, variables y adjuntos posibles; el servicio arma remitente, plantilla (elegida, predeterminada o sugerida), historial del documento y deja el correo en la cola. Panel web reutilizable `erp-enviar-correo` (en panel propio o dentro de la ficha). | Hecho     |
| Ficha de factura y de nota crédito: botón «Enviar» (M) que abre la pestaña «Correo» con Para (correo del tercero), CC/CCO, plantilla, asunto, adjuntos (PDF y ZIP de la DIAN; el ZIP solo se marca si la DIAN la aceptó), mensaje editable con vista previa e historial de envíos. Rutas `GET/POST /api/web/facturas/:id/correo`.                                                            | Hecho     |
| Las plantillas de «todos los documentos» (`all`, como la PLANTILLA_FACTURA de integros) se pueden elegir pero no se proponen solas: se propone la del tipo o la sugerida.                                                                                                                                                                                                                    | Decisión  |
| Una plantilla del ERP clásico sin «adjuntar archivos» deja los adjuntos sin marcar (se pueden marcar a mano).                                                                                                                                                                                                                                                                                | Decisión  |
| Permiso para enviar: el de ver facturas (`facture.lire`), como Dolibarr sin permisos avanzados. Con `MAIN_USE_ADVANCED_PERMS`, Dolibarr pide `facture.invoice_advance.send`; no se replica todavía.                                                                                                                                                                                          | Pendiente |
| Si el facturador no entrega el ZIP, el envío se rechaza con su mensaje y no se encola nada (no se envía a medias).                                                                                                                                                                                                                                                                           | Hecho     |
| El envío del POS (`enviarFactura`, contrato apipos) sigue saliendo por la configuración de correo del ERP clásico y de forma inmediata: pasarlo a la cola cambiaría su respuesta (hoy confirma que salió). Se decide con el equipo del POS.                                                                                                                                                  | Pendiente |
| Sugerir también los correos de los contactos del tercero (están en el dominio terceros, que depende de facturación).                                                                                                                                                                                                                                                                         | Pendiente |

## Correo CO4b: PDF y envío de recibos de caja y egresos (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                                                     | Estado    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| PDF del recibo de caja y del comprobante de egreso (`dowloadPdf` tipos 2 y 1 de integros) portado a erp-node: `GET /api/web/recibos/:id/pdf` y `/api/web/egresos/:id/pdf` con las opciones del diálogo (carta u oficio, 1 o 2 copias, detalle, columna cuenta y, en egresos, la referencia interna, externa o ambas). Comparador `sql/diagnostico/comparar-comprobante-pdf.mts`: 13 casos, cero diferencias, 1 esperada. | Hecho     |
| Ficha del recibo y del egreso: botones «PDF» (D, abre el diálogo de opciones) y «Enviar» (M, panel de correo con la plantilla sugerida o la elegida y el PDF adjunto). Solo en documentos validados.                                                                                                                                                                                                                     | Hecho     |
| Corrige integros: el asiento del PDF se buscaba solo por `doc_ref`, sin orden; con otro documento de la misma ref (p. ej. una factura) mezclaba sus líneas. erp-node lo busca por `doc_type` y `piece_num` y ordena por `rowid`.                                                                                                                                                                                         | Hecho     |
| Corrige integros: el valor en letras de ICU deja un guion suave invisible en «nove­cientos» (se nota al copiar o buscar el texto del PDF). erp-node lo quita.                                                                                                                                                                                                                                                            | Hecho     |
| El correo solo se envía para recibos y egresos validados (409 en borradores y anulados), igual que las facturas. El PDF sí sale para cualquier estado, como en integros.                                                                                                                                                                                                                                                 | Decisión  |
| Con 2 copias por hoja y un asiento largo, la segunda copia pasa de la hoja y las firmas quedan una en cada página siguiente (igual que integros). No se cambió para no apartarse del formato; si molesta, conviene pasar la segunda copia completa a otra hoja.                                                                                                                                                          | Pendiente |
| Medición de celdas HTML: una línea con negrita seguida de texto normal suma 0,0395 mm aunque sea la última (medido con TCPDF real); aplica también al PDF de notas contables.                                                                                                                                                                                                                                            | Hecho     |

## Correo CO4c1: órdenes de compra, pedidos de venta y documento soporte (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Estado          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Orden de compra: botón «Enviar» (M) en la ficha, con el correo en su pestaña junto al título (`GET/POST /api/web/compras/ordenes/:id/correo`). Propone el correo del proveedor, la plantilla `order_supplier_send` (o la sugerida) y el PDF de la orden.                                                                                                                                                                                                                         | Hecho           |
| Pedido de venta: botón «Enviar» (E) en la ficha (`GET/POST /api/web/pedidos/:id/correo`), con el correo del cliente, la plantilla `order_send` y el PDF del pedido.                                                                                                                                                                                                                                                                                                              | Hecho           |
| Documento soporte y nota de ajuste: el envío pasa de la configuración de correo del ERP clásico (`CorreoDolibarrService`, diálogo con para/asunto/mensaje) a la cola del módulo de correo: cuenta por documento, plantillas `invoice_supplier_send`, CC/CCO, historial y reintentos. Rutas `GET/POST /api/web/compras/facturas/:id/correo` (reemplazan `correo-soporte`). El evento de agenda AC_BILL_SUPPLIER_SENTBYMAIL se registra al encolar, con el remitente de la cuenta. | Hecho           |
| Borradores y documentos cancelados o anulados no se envían por correo (409), igual que facturas, recibos y egresos.                                                                                                                                                                                                                                                                                                                                                              | Decisión        |
| Si la orden o el pedido no tienen fecha de entrega, la fila «Entrega esperada» de la plantilla sugerida queda vacía.                                                                                                                                                                                                                                                                                                                                                             | Pendiente menor |
| Presupuestos (CO4c2): su envío actual tiene más funciones (contactos del tercero, tabla de líneas `PROPAL_LINES_TABLE`, enlace de firma en línea, evento y auditoría); se pasa a la cola en una etapa aparte.                                                                                                                                                                                                                                                                    | Hecho (CO4c2)   |

## Correo CO4c2: presupuestos por la cola (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                                  | Estado     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| El envío del presupuesto deja la configuración de correo del ERP clásico (`CorreoDolibarrService`, diálogo propio con remitente usuario/empresa/robot) y pasa al panel común y a la cola: cuenta del tipo «Presupuestos», plantillas `propal_send`, CC/CCO, historial y reintentos. Rutas `GET/POST /api/web/presupuestos/:id/correo` con el contrato del módulo de correo.                           | Hecho      |
| Se conservan las variables del ERP clásico (`__PROPAL_LINES_TABLE__`, `__ONLINE_SIGN_BUTTON__`, `__ONLINE_SIGN_URL__`, `__TOTAL_TTC_FMT__`, `__SENDEREMAIL_SIGNATURE__`…), los destinatarios por defecto (contactos externos del presupuesto o, si no hay, el cliente), la copia oculta automática `MAIN_MAIL_AUTOCOPY_PROPOSAL_TO`, el evento AC_PROPAL_SENTBYMAIL con sus contactos y la auditoría. | Hecho      |
| Sin URL pública del ERP clásico, el botón y el enlace de firma en línea quedan vacíos (antes la variable podía quedar escrita en el correo).                                                                                                                                                                                                                                                          | Corrección |
| Plantillas del ERP clásico en texto plano (sin HTML): ahora pasan a párrafos HTML al componer el correo (antes perdían los saltos de línea en la cola). Aplica a todos los documentos.                                                                                                                                                                                                                | Corrección |
| El remitente ya no se elige entre usuario, empresa y robot: sale la cuenta asignada a presupuestos en Administración › Correo (o la predeterminada). El evento de agenda muestra esa dirección como remitente.                                                                                                                                                                                        | Decisión   |
| El evento y la auditoría se registran al encolar; si el proveedor rechaza el correo, el historial del panel lo muestra como fallido y se puede reenviar.                                                                                                                                                                                                                                              | Decisión   |

## Correo CO4d: nómina por la cola (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                                                                     | Estado   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Los desprendibles por correo (Nómina › Liquidaciones › Enviar por correo) dejan la configuración de correo del ERP clásico (`CorreoDolibarrService`) y pasan a la cola del módulo de correo: cuenta del tipo «Nómina» de Administración › Correo (o la predeterminada), reintentos e historial; cada envío lleva el lote `desprendibles-<id>`. Se conservan plantillas `nomina_send`, variables, copia y el historial de la liquidación. | Hecho    |
| El selector «Sale desde» ya no ofrece usuario, empresa y robot: muestra la cuenta de nómina. Sin cuenta activa, el envío responde «No hay una cuenta de correo activa para nómina: configúrela en Administración › Correo.».                                                                                                                                                                                                             | Decisión |
| La respuesta por empleado pasa de «Enviado» a «En cola»: el resultado final (enviado o fallido, con reintentos) se ve en Administración › Correo. El historial de la liquidación se registra al encolar.                                                                                                                                                                                                                                 | Decisión |
| Las rutas duplicadas de desprendibles (`/api/web/nomina/desprendibles/nominas/:id/correo`, de la mezcla de Yeison, que la web no usa) cambian igual para no dejar dos caminos de correo.                                                                                                                                                                                                                                                 | Hecho    |
| Los avisos de entrega de dotación también salen por la cola (tipo «Nómina»).                                                                                                                                                                                                                                                                                                                                                             | Hecho    |

## Correo CO5a: envío masivo (2026-12-11)

| Tema                                                                                                                                                                                                                                                                                                                                                                                                          | Estado     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Envío masivo desde el listado de facturas de venta: casillas de selección y «Enviar por correo» (M) abren un panel común (`erp-envio-masivo`) con cuenta, plantilla, CC/CCO para todos y adjuntos; cada factura sale a su cliente con sus propios datos, en un lote de la cola (`lote` en `llx_erp_correo_envio`). Usa las rutas de cada documento (`GET/POST <ruta>/:id/correo`), con sus permisos y reglas. | Hecho      |
| Avance del lote: `GET /api/web/correo/lotes/:lote` (cada usuario ve sus correos; el administrador, todos) con conteo por estado; la pantalla lo sigue hasta que no queda nada en cola. Los documentos sin correo se omiten y se muestran como tales.                                                                                                                                                          | Hecho      |
| Máximo 200 documentos por envío (cada uno genera su PDF). El envío corre en el navegador: si se cierra el panel a mitad, se detiene; lo ya encolado sigue saliendo.                                                                                                                                                                                                                                           | Decisión   |
| ZIP de la DIAN en el masivo: solo en los documentos que la DIAN ya aceptó (igual que en el envío uno por uno).                                                                                                                                                                                                                                                                                                | Decisión   |
| Vista guardada de grillas: la columna de casillas de selección quedaba al final (fuera de la vista) en las grillas con vista guardada; ahora va siempre primero. El clic en la casilla ya no abre la ficha. Aplica a todos los listados.                                                                                                                                                                      | Corrección |
| CO5b: el mismo envío masivo en recibos de caja, egresos, órdenes de compra, documento soporte (listado de facturas de proveedor), pedidos y presupuestos. La casilla y el botón son un componente común (`erp-boton-envio-masivo`), según la regla de componentes compartidos.                                                                                                                                | Hecho      |
| En el listado de facturas de proveedor solo se envían los documentos soporte; si se eligen facturas normales, el panel lo avisa con el mensaje de la ruta («… no es un documento soporte»). Lo mismo con presupuestos en borrador.                                                                                                                                                                            | Decisión   |

## Correo: envíos restantes a la cola (2026-12-11)

| Qué | Estado |
| --- | --- |
| Mensaje de pedido a terceros (app móvil, `enviarMensajePedido`), solicitudes de certificados de retención y avisos de Mi jornada: si hay cuenta de «Otros avisos» en Administración › Correo, van a la cola del módulo (reintentos e historial); si no, salen como antes por el correo del ERP clásico. Convivencia porque producción todavía no tiene cuentas: pasarlos a la cola sin más habría dejado sin correo a la app y a Mi jornada. | Hecho |
| Mensaje de pedido: la respuesta a la app es la misma en los dos caminos (contrato). Con la cola, `ok: true` significa que quedó en la cola, no que salió; un correo de destino inválido ahora responde su motivo («… no es un correo válido») en vez del error genérico del servidor de correo. | Decisión |
| Solicitudes de certificados: se quitó «Enviar desde: mi correo». La cola sale siempre por la cuenta configurada; sin cuenta, por el correo de la empresa. Si se necesita que respondan al usuario, se configura «Responder a» en la cuenta de «Otros avisos». El campo `remitente` se acepta y se ignora. | Decisión |
| Envío de facturas desde el POS (`envio-factura`): sigue por el correo del ERP clásico; pendiente decidir con el usuario. | Pendiente |

## Informes · Generador de informes (custom/informes/consulta_dinamica.php)

Nuevo en erp-node: Informes → Informes personalizados → Generador de informes, con diagrama,
constructor, editor SQL, consultas guardadas (las mismas de Dolibarr) y las opciones de «Más
opciones»: Organizar menús, Consulta Inteligente (IA, F7), Consultas predeterminadas (F3) y
Diccionario (F4).

| Comportamiento del ERP clásico                                                                                    | erp-node                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cualquier usuario del generador cambiaba el diccionario de datos de todos                                         | Solo un administrador o quien tenga «Actualizar todas las consultas»; los demás lo consultan                                                                       |
| Un campo del diccionario marcado como oculto, sin otros datos, se borraba (y volvía a verse)                      | Se conserva como oculto                                                                                                                                            |
| Cualquier usuario creaba, renombraba o borraba carpetas del menú Informes                                         | Solo un administrador o quien tenga «Actualizar todas las consultas»; mover una consulta sigue siendo del autor (o de esos usuarios)                               |
| La IA recibía el diccionario completo y podía generar SQL con credenciales (`pass`, `api_key`, tablas de tokens…) | Tablas y columnas protegidas no se envían al modelo y el SQL que las use se rechaza                                                                                |
| La IA guardaba caché de respuestas y usaba la biblioteca de ejemplos                                              | Igual: caché (`llx_informes_cd_ia_cache`, se puede saltar con «Sin caché» o vaciar) y hasta 8 ejemplos relevantes; los ejemplos con tablas protegidas no se envían |
| Cualquier usuario editaba reglas, ejemplos y relaciones de la IA                                                  | Solo un administrador o quien tenga «Actualizar todas las consultas»; el historial lo borra su autor o un administrador                                            |
| «Probar SQL» ejecutaba el SQL editado a mano                                                                      | Solo administradores (vista previa de solo lectura)                                                                                                                |
| Reglas de la IA sin límite de largo                                                                               | Hasta 10 000 caracteres (hay reglas reales de 3 606)                                                                                                               |
| Exportar/importar la configuración de la IA | No migrado |
| «Generar diccionario con IA» era un lote para todas las tablas que escribía directo en la base | «Completar con IA» por tabla: llena solo lo vacío (o reemplaza si el usuario confirma) y no guarda hasta «Guardar»; solo administradores o «Actualizar todas las consultas» |
| El SQL de la IA lo ejecutaba el navegador como SQL libre                                                          | Vista previa de solo lectura en el servidor (15 s, 100 filas); abrirlo en el editor SQL es solo de administradores                                                 |
| Plantillas «desde URL con IA» en Consultas predeterminadas                                                        | No migrado; se listan las plantillas ya guardadas (SQL, para administradores)                                                                                      |
| Eliminar una consulta con menú la quitaba también del menú                                                        | Hay que sacarla del menú primero («Organizar menús»)                                                                                                               |
| apipos (y antes erp-node) ignoraba el HAVING y la condición extra del ON de las consultas del constructor: devolvían filas que la consulta excluye, en el generador y en la App | Se aplican como en Dolibarr (validados igual que los filtros manuales). Puede cambiar el resultado en la App de consultas que los usan: ahora coincide con Dolibarr |
| `getEntity('…')` en el SQL fallaba fuera de Dolibarr («FUNCTION getEntity does not exist») | Se resuelve a la entidad 1 antes de ejecutar, en el generador y en la App |
| «Usar en el editor» (IA) e «Importar SQL»: convertía al constructor con los alias de tabla sin traducir dentro de las expresiones (fallaba al ejecutar) | Detecta Dinámica o SQL, deja elegir, traduce los alias y el servidor arma la consulta antes de cargarla; si no puede, la abre en SQL |
| Modo SQL: Procedimiento | No migrado: aquí no se usan procedimientos |
| apipos (y antes erp-node) rechazaba las consultas SQL que empiezan con `WITH` (CTE) y las que tenían palabras como 'Do' o 'Leído' dentro de un texto: «El SQL no es un SELECT puro» (p. ej. «Nómina: resumen por empleado», «Movimientos diarios», «Anomalías de Stock») | Revisión igual a la de Dolibarr: acepta `WITH … SELECT` y no mira dentro de textos ni nombres. Sigue rechazando escrituras y varias sentencias; además todo corre en una transacción de solo lectura. Afecta también a la App: esas consultas ahora se ejecutan |
| Filtros de Entrada con condición manual: `$_VALOR`, `$_DESDE` y `$_HASTA` no se reemplazaban (la consulta fallaba) | Se reemplazan como en Dolibarr: `$_VALOR` = lista de valores elegidos para `IN`; `$_DESDE`/`$_HASTA` = cada lado del rango (NULL si queda vacío). También en la App |
| «Columnas del resultado» con formato «Enlace/HTML»: Dolibarr pintaba el HTML tal cual (un dato con `<img onerror=…>` ejecutaba código) | Se limpia el HTML antes de mostrarlo (los enlaces y el formato se conservan) |
| El PDF del «Formato PDF» lo armaba TCPDF en Dolibarr; las imágenes y fondos subidos viven en documents/informes/pdf_imagenes y pdf_fondos | El PDF lo arma erp-node (pdfkit) con el mismo formato guardado. Las imágenes/fondos subidos se leen y guardan en la misma carpeta de DOL_DOCUMENTS_ROOT: **en un servidor sin esa carpeta (hoy mercaboy) no aparecen y no se pueden subir**; los tres fondos incluidos sí. Falta: «Subir PDF de fondo» (se sube PNG) |
| Subconsulta: Dolibarr ejecutaba el SQL de la subconsulta que mandaba el navegador, con los valores de la fila pegados al texto | erp-node arma el SQL en el servidor: con la consulta guardada usa su subconsulta; probar una sin guardar es solo para administradores. Los valores `$_PADRE_…` se escapan. Falta el PDF «con subconsulta» (detalle por fila en el PDF) |
| Envío de correo: el cuerpo era HTML (CKEditor) y el PDF lo subía el navegador en base64 | El cuerpo es texto (se escapa; los saltos de línea se respetan) y el PDF lo genera el servidor con el «Formato PDF». Máximo 50 destinatarios y 20 en copia; los errores del SMTP no se muestran (quedan en el registro). Los destinatarios salen de una columna de correos del resultado o se escriben; falta tomarlos de los terceros (llx_societe) |
| Reporte IA: Dolibarr ejecutaba el SQL que mandaba el navegador (`cd_reporte_ia_generar`) y mandaba todas las filas a la IA | erp-node ejecuta la consulta en el servidor con los permisos del usuario (hasta 1000 filas; a la IA van las que caben en ~60.000 caracteres). Respeta «IA solo para administradores». Los tipos «por defecto» solo los cambia un administrador. El historial no guarda las gráficas (el PDF guardado sale sin ellas). **Requiere los GRANT nuevos de `sql/2026-12-11_generador-informes.sql`** (tipos e historial) |

Organizar menús escribe `llx_menu` igual que `Menubase::create` de Dolibarr (mismas columnas,
`perms` y `enabled`), en una transacción con el cambio de la consulta o la carpeta.

La tabla de caché de la IA no existía en mercaboy: se creó con `sql/2026-12-11_generador-informes.sql`
(solo el `CREATE TABLE`). En otros clientes hay que correr el script, incluidos los `GRANT` para
`erp_node` (cambiar el nombre de la base).
