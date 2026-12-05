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
casa matriz, categorías, logo, forma jurídica (sin valores para Colombia) y fusionar terceros.
**Requiere** `sql/2026-12-01_ficha-terceros-web.sql`. Prueba sobre una copia, con solo esos
permisos: `sql/diagnostico/probar-ficha-terceros.mts` (41 comprobaciones).

**Ojo:** en mercaboy tampoco se ha aplicado `sql/2026-12-01_terminal-pos-web.sql`: la pestaña
Terminal POS de la ficha de usuario falla al guardar hasta que se aplique.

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

### Aplicación web: apariencia (colores de la empresa)

Administración › Apariencia (solo administradores). Toma el logo de Configuración › Empresa de
Dolibarr (`MAIN_INFO_SOCIETE_LOGO`, `documents/mycompany/logos`), saca sus colores dominantes en el
navegador y sugiere la paleta: principal, secundario y terciario (los dos últimos pueden quedar en
automático). Cada color se puede cambiar; la vista previa se ve en vivo en toda la aplicación y
"Guardar para todos" la deja en `llx_user_param` (fk_user 0, `ERP_WEB_APARIENCIA`). El esquema
completo de Material 3 y los colores de las grillas de Syncfusion se calculan del color elegido
(tonos con contraste AA; los tonos claros se suavizan). Los colores y el logo se leen sin sesión
(`GET /api/web/apariencia`, `/logo`) porque la pantalla de ingreso también los usa.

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

Deuda: `InformesCierreRepositorio` lee facturas, terceros, usuarios y el plan de cuentas (tablas de
otros dominios) para el acta, el anexo, los tardíos y la simulación, igual que la revisión de la
etapa 2; cuando esos dominios tengan su servicio de consulta se mueve allá.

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
y el IVA se leen de las constantes de cada informe; cambiarlos y exportar a Excel/PDF siguen en
Dolibarr. No requiere script SQL.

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
(`POST costoConfig`) y exportar siguen en Dolibarr. No requiere script SQL.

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
como texto decimal. La exportación a Excel (anual y trimestral) sigue en Dolibarr. No requiere
script SQL.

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
y exportar a Excel/PDF siguen en Dolibarr. No requiere script SQL.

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
Cambiarlas y exportar a Excel siguen en Dolibarr. Ingresos por cliente ahora devuelve los totales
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
Exportar a Excel sigue en Dolibarr. No requiere script SQL.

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
