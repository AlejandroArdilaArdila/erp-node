# Pendientes del porteo de apipos

Criterio (ADR 0008, 2026-11-29): se mantiene el **contrato** con el POS (URL,
campos, tipos, status, textos de error) y se **corrige** el comportamiento cuando
es un bug. Este documento lista lo corregido (para que el equipo sepa en qué
difiere erp-node de apipos) y lo que sigue abierto porque necesita una decisión.

Última actualización: 2026-11-29.

## Aplicado en `mercaboy` (preproducción, este servidor) el 2026-11-29

Respaldo previo: `/home/opc/respaldos/mercaboy-20261128-221744-antes-erp-node.sql.gz`.

| Qué                             | Detalle                                                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usuario MySQL `erp_node`        | `@localhost` y `@127.0.0.1` (erp-node se conecta por TCP), con SELECT en la base y los permisos mínimos de `sql/2026-11-2*.sql`. Contraseña solo en `tenants/mercaboy.env`.                             |
| `llx_pos_auditoria`             | No existía (`pos/auditoria` fallaba también en apipos). Creada con `apipos/sql/2026-08-02_pos_auditoria.sql`.                                                                                           |
| `llx_integros_producto_cliente` | No existía (`productos/clientes` respondía 500 también en apipos). Creada con `apipos/sql/2026-07-16_integros_producto_cliente.sql`.                                                                    |
| B6                              | Resuelto: `llx_pos_logs_errores` tiene la definición con `id`/`created_at`.                                                                                                                             |
| Deadlocks de la venta           | `sp_pos_crear_ticket_v1` con bloqueo ordenado de productos (verificado idéntico al fuente antes de reemplazar) y apipos en READ COMMITTED (`config/database.php`, revertible con `DB_ISOLATION_LEVEL`). |
| Índice único de aperturas       | Funcional sobre `NULLIF(ref_local, '')`: no requiere cambiar apipos ni Dolibarr.                                                                                                                        |
| erp-node                        | `tenants/mercaboy.env` apunta a esta base; `erp-node-mercaboy` corriendo en el PM2 de root (no estaba) y guardado con `pm2 save`. Sin sitio en Apache: no recibe tráfico de los POS.                    |
| B3                              | `POS_ACTUALIZACION_URL_BASE=https://mercaboy-erp.waplicaciones.co/apipos`.                                                                                                                              |

**No aplicado:**

- Índice único en `llx_facture_extrafields.ref_local` (H2): las notas crédito
  pueden llevar el mismo `ref_local` que su venta (`sp_pos_nota_credito_crear`
  deduplica filtrando `f.type = 2`) y varios procedimientos insertan `''`. Hace
  falta otra clave (p. ej. `ref_local` + tipo de documento) o normalizar antes los
  procedimientos.
- La prueba de carga por HTTP: necesita una DOLAPIKEY, y erp-node no la descifra
  por su cuenta. Plantilla lista en `/home/opc/carga/plantilla-carga.json`.
- ✅ Limpiadas (2026-11-29) las 299 facturas de las pruebas de carga del 2026-11-28
  (`ref_local` `CARGA-…`) con `sql/2026-11-29_limpiar-facturas-carga.sql`: stock
  devuelto, sin huérfanos, asientos balanceados; quedan las 58 ventas reales.
  Respaldo previo: `/home/opc/respaldos/mercaboy-20261128-225822-antes-limpieza-carga.sql.gz`.
  Los números MBOY que usaron quedan como huecos. Una nueva prueba de carga vuelve
  a crear facturas: limpiar con el mismo script (prefijo `CARGA-HTTP-`).

## Abierto: necesita decisión del equipo

### Seguridad: endpoints no portados

| #   | Endpoint                                                                          | Problema                                                                                                                                                                                                      | Qué falta                                                                                                                                            |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | `GET /api.php/integrosone/user/getUsersOne`                                       | Devuelve `pass_crypted` (hash de contraseña) y `api_key` de **todos** los usuarios activos a cualquiera con una DOLAPIKEY válida. En producción es una vulnerabilidad.                                        | Decidir qué necesita realmente la app (¿validación offline del PIN?) y diseñar un contrato sin credenciales.                                         |
| S4  | `GET /api.php/integrospos/pos/configuracion`                                      | Entrega descifradas las claves del datáfono (`password`, `client_secret`), de Wompi y de Bold.                                                                                                                | Igual que S1. Es grande (~700 líneas con reglas tributarias y resoluciones DIAN).                                                                    |
| S5  | `consultadinamica/*`                                                              | Arma SQL a partir de lo guardado en la base y lo ejecuta.                                                                                                                                                     | Revisión de seguridad dedicada antes de portar.                                                                                                      |
| S8  | `custom/integrospos/class/api_cashcontrol.class.php` (Dolibarr, apertura de caja) | Arma el SQL con `$request_data['idTerminal']` y `$request_data['fk_user']` sin escapar: inyección SQL para cualquiera que llegue a esa API.                                                                   | No es código de erp-node. Corregir en Dolibarr (`(int)` o consultas preparadas) o retirar esa ruta cuando la caja pase a erp-node.                   |
| S6  | `GET /api.php/integrospos/pos/cajas`                                              | Devuelve la clave técnica y el PIN DIAN del software (`FACTURACIONE_MYPARAM3/4`, `POS_PIN`) y calcula `ultimoConsecutivo` recorriendo `llx_facture` con `LIKE`/`REGEXP` (H1 de `docs/analisis-venta-pos.md`). | ¿El POS calcula el CUFE/CUDE localmente sin conexión? Si no, quitar la clave del contrato.                                                           |
| S9  | `GET /api.php/integrospos/user/getUsersPos`                                       | Igual que S1: devuelve `pass_crypted` y `api_key` de todos los usuarios activos (más el PIN `pin_admin`) a cualquiera con una DOLAPIKEY válida. Es el listado que usa el POS para el login offline.           | Mismo diseño que S1: decidir qué necesita el POS sin conexión (¿un hash propio del PIN?) y un contrato sin credenciales. No se porta hasta entonces. |
| S10 | `POST /api.php/integrospos/pos/autorizacion` (portado)                            | El PIN (`pin_admin`, hasta 14 caracteres, muchas veces 4 dígitos) se puede probar sin límite de intentos.                                                                                                     | Decidir un límite de intentos por usuario/terminal (p. ej. 5 por minuto) y si se registra cada intento fallido en la auditoría.                      |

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

### Efectivo del cuadre (B8b)

En `getCierreCaja` y en el informe de `cierreCaja`, `mEfectivo` suma lo recibido
en efectivo **sin restar el cambio** (`regreso`); `ventasTotales` sí lo resta, y lo
resta una vez por cada línea de pago en efectivo de la factura. ¿`mEfectivo` debe
ser neto? Se conserva igual hasta decidirlo.

### Apertura de caja (B9)

`cashcontrol/aperturaCaja` con `fk_caja_local` nuevo **no** revisa si el usuario ya
tiene otra caja abierta (apipos tampoco): el POS sincroniza aperturas creadas sin
conexión, y rechazarlas podría trabar su cola si el cierre anterior todavía no
llegó. ¿Se rechaza o se cierra la anterior? Hay que decidirlo con quien mantiene
el POS. Mientras tanto, el índice único de `sql/2026-11-29_aperturas-ref-local-unico.sql`
evita los duplicados por reintento.

### Entradas/salidas y recibos de caja: procedimientos almacenados (B10)

`entradasalidas/create` y `crearReciboCajaPOS` siguen llamando a
`sp_pos_entrada_salida_crear` y `sp_pos_recibo_caja_crear` (~800 líneas con la
contabilidad de los documentos), igual que apipos; se portan a TypeScript con el
dominio contabilidad (fase 4). erp-node corrige alrededor de ellos lo que se puede
sin tocarlos (C5). Quedan dentro de los procedimientos y hay que tenerlos en
cuenta:

- `sp_pos_entrada_salida_crear_interna` inserta el movimiento **sin transacción** y
  después genera el documento contable en otra: si el segundo paso falla, el
  movimiento queda sin documento.
- La numeración (`ES…`, `RC…`, `CE…`) es `MAX()+1` sobre la tabla; el candado de
  erp-node la protege mientras erp-node sea el único que crea estos documentos.
  Si apipos o Dolibarr crean recibos al mismo tiempo, pueden repetirse.

### Venta POS (`pos/ticket/payment`)

Sigue llamando a `sp_pos_validar_factura_pos` (27 procedimientos, ~4.900 líneas);
se porta a TypeScript por partes cuando haya una base de QA para grabar los
golden tests (docs/analisis-venta-pos.md §4). Antes de enrutarla:

1. Aplicar `sql/2026-11-29_venta-pos.sql` (permisos).
2. Aplicar en la base del cliente el bloqueo ordenado de productos de
   `sp_pos_crear_ticket_v1` (sql/propuestas-apipos/, rama `docs/analisis-venta-pos`):
   erp-node pone READ COMMITTED y reintenta los deadlocks, pero sin ese cambio
   siguen ocurriendo.
3. Correr `sql/diagnostico/carga-venta-http.mjs` contra erp-node en la base de
   pruebas con una venta real como plantilla (criterio de salida de la fase 1:
   50 ventas simultáneas sin fallas).
4. Mientras apipos y erp-node vendan a la vez en la misma base, el candado por
   `refLocal` de erp-node no protege contra un reenvío que llegue a apipos: el
   índice único en `llx_facture_extrafields.ref_local` (H2) sigue pendiente.

### Cotizaciones: borrar una cotización que otro está editando (B16)

`DELETE pos/factures` y `DELETE pos/factures/item/…` no revisan `bloqueo_usuario`
(apipos tampoco): un cajero puede borrar la cotización o una línea que otro tiene
abierta. ¿Se exige que la cotización esté libre o sea propia (salvo administrador)?

### Deuda técnica: dependencias entre dominios

`auth` importa `pos` (el login usa el estado de caja) y `terceros` (proveedores
asignados); `terceros` importa `facturacion` (cartera). Por eso `pos`, `terceros`
y `facturacion` no pueden importar `auth` ni `productos`, y en cuatro lugares las
consultas de otro dominio llegan como funciones desde el controlador
(`DispositivosDeUsuario`, `EtiquetasDeProductos`, `NombreDeUsuario`,
`FuentesCotizacion`). Propuesta: pasar el login del POS (`SesionPosService`) de
`auth` a `pos`, y la cartera de clientes de `terceros` a `facturacion`. Así `auth`
no depende de nadie y las dependencias quedan en un solo sentido.

Facturación también recibe así los datos de terceros, productos, configuración y
pos (`FuentesFacturacion`). La búsqueda de productos del POS (`searchProducto`,
`getProductosByPromo`) es una excepción consciente: replica en una sola consulta
de lectura el SQL de apipos, que junta producto, stock y bodegas, precios,
proveedor (tercero), categorías de clientes y cuentas contables de retención
(`CatalogoPosRepositorio`). Partirla por dominio cambiaría el orden y el costo de
la consulta; queda como deuda hasta tener un modelo de lectura del catálogo.

### Productos del POS: decisiones pendientes (B24)

| Punto                                                                       | Qué pasa hoy (igual que apipos)                                                                                                                 | Qué decidir                                                                     |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `postCreateProduct` al crear                                                | Guarda `localtax1_tx` igual al IVA (19 → 19). En la búsqueda ese valor se suma como "impuestos" al precio total.                                | Si es intencional (impoconsumo) o debe quedar en 0.                             |
| Obsequio de una promo "lleva N con %" (tipo 2, `discount_type_promotion` 1) | El descuento para el POS del obsequio se calcula con IVA 0 (el obsequio no trae `porcentajeIva`): con "Descuento sin IVA" el % no se convierte. | Si se debe usar el IVA del producto, como en el producto principal.             |
| `postCreateProduct` con stock                                               | Contabiliza el movimiento llamando por HTTP a la API del ERP (`DOLIBARR_URL`, o el mismo host de la petición) con la DOLAPIKEY del usuario.     | Configurar `DOLIBARR_URL` por cliente si el POS llega a erp-node por otro host. |

### Antes de enrutar a erp-node

- **Regla de "datos de otro usuario" (S2, S3, S7):** revisar en los logs de apipos
  que ningún POS consulte legítimamente datos de otro usuario sin ser
  administrador; con erp-node recibiría 403.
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

### Concurrencia (ADR 0004)

| #   | Endpoint                                                                    | En apipos                                                                                                                                                                                                                                                                                                                                                                 | En erp-node                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `POST cashcontrol/aperturaCaja`                                             | "Si no existe, insertar" sin bloqueo ni índice único: dos reintentos simultáneos creaban dos aperturas con el mismo `ref_local`. Revisaba la caja abierta de `idTerminal` pero guardaba `fk_user`.                                                                                                                                                                        | Candado por usuario (`TransaccionesLegado.ejecutarConBloqueo`) liberado después del commit; revisa la caja de `fk_user`; sin `fk_user` → 400; `fecha` con zona → hora local; `ref_local` vacío se guarda NULL.                                                             |
| C2  | `POST cashcontrol/cajaObservacion`                                          | Leía el JSON, agregaba y guardaba: dos observaciones simultáneas se pisaban.                                                                                                                                                                                                                                                                                              | `SELECT … FOR UPDATE` dentro de la transacción. Fecha en hora local.                                                                                                                                                                                                       |
| C4  | `POST cashcontrol/cierreCaja`                                               | Cerraba por `ref_local` cualquier caja, ya cerrada o de otro usuario, y sobreescribía el cierre anterior; sin `fk_caja_local` cerraba la primera caja con `ref_local` vacío; sin `datos` daba 500.                                                                                                                                                                        | `FOR UPDATE`; si ya está cerrada responde igual sin reescribir (reintentos del POS); S7; sin `fk_caja_local` → 401; sin `datos` → NULL; montos exactos; fecha con zona → hora local.                                                                                       |
| C5  | `entradasalidas/create`, `crearReciboCajaPOS`                               | Numeración `MAX()+1` sin bloqueo y verificación de duplicados por `refLocal` con carrera: consecutivos repetidos y movimientos duplicados por reintentos simultáneos. El error de MySQL se devolvía al POS.                                                                                                                                                               | Los dos procedimientos corren con un candado compartido (`documentos-caja-pos`, `TransaccionesLegado.conBloqueo`). Error interno → 500 genérico, detalle solo en el log. S7 sobre `fk_usuario`/`fk_user`.                                                                  |
| C6  | `POST pos/ticket/payment`                                                   | REPEATABLE READ (deadlocks con 5 a 10 ventas simultáneas); un deadlock se le mostraba al cajero como venta fallida (H8); dos envíos simultáneos de la misma venta podían crear dos facturas (H2); cada venta escribía el CALL con los datos del cliente en `procedimientos.log` (H5); sin `fecha`, la hora UTC; una línea sin `lote` daba 500.                            | READ COMMITTED en la sesión; reintento automático (hasta 3) de deadlocks y lock wait timeouts; candado por `refLocal`; sin log de datos; hora local. Los 50 parámetros del CALL están verificados contra el código real de apipos (`facturacion/vectores/`).               |
| B12 | `POST customers/clients`                                                    | `limit: 1` devolvía TODOS los clientes (solo limitaba con más de 1); cada búsqueda de cada caja ejecutaba `sp_pos_actualizar_puntos_fidelizacion(0)`, que escribe; fin de mes por defecto en UTC.                                                                                                                                                                         | `limit` desde 1; el vencimiento de puntos corre como mucho una vez por minuto por proceso y, si falla, la búsqueda responde igual; hora local. Respuesta verificada idéntica a la de apipos sobre la misma base (`sql/diagnostico/comparar-clientes-*`).                   |
| C7  | `POST puntosfidelizacion/redimirPuntos`                                     | Leía los saldos de puntos sin bloqueo y escribía valores absolutos. **Probado en una copia**: 5 redenciones simultáneas de 30 sobre 100 puntos → 3 aprobadas (90 registrados) pero el lote solo descontó 60: 30 puntos gastados dos veces. También registraba redenciones de 0 o negativas, y `idUser` sin verificar.                                                     | Candado por cliente + lotes `FOR UPDATE`; misma prueba: 3 aprobadas, lote con 90 redimidos y 10 restantes, resumen 10. Cantidad > 0; S7 sobre `idUser` (sin él, el de la DOLAPIKEY).                                                                                       |
| C8  | `POST customers/createClientPos` / `updateClientPos`                        | Al editar, un campo que no venía se borraba: **probado en una copia**, editar solo el teléfono dejó en NULL nombre, documento, dirección, correo, IVA, tipo de empresa y puntos, y después el cliente ya no se podía editar ("No se encontró"). Documento repetido sin bloqueo; `fk_user_creat` fijo en 1; `tipoDocumento` distinto al crear y al editar; `datec` en UTC. | Un campo ausente se conserva; candado por documento al crear; autor = DOLAPIKEY; `tipoDocumento` normalizado igual en los dos casos (`'2'` → `CC`); hora local. El cliente creado es igual al de apipos columna por columna (salvo `datec`).                               |
| B14 | `POST puntosfidelizacion/productoPuntos`                                    | `codigo_barras` es una lista JSON (`["16613","2990000050328"]`) en los 5.030 productos y apipos la comparaba con `=`: un código de barras nunca encontraba el producto.                                                                                                                                                                                                   | El código se busca dentro de la lista. `ProductosService::searchProducto` de apipos tiene el mismo `=`: revisar al portarlo.                                                                                                                                               |
| C9  | Candados de erp-node (`GET_LOCK`)                                           | — (errores de erp-node encontrados al probar contra la base real) `GET_LOCK` devuelve BIGINT y con `bigNumberStrings` llega como `"1"`: se comparaba con `1` y **todos los candados respondían 503** (login del POS, apertura de caja, entradas/salidas, clientes). Además el nombre (base + nombre) podía pasar de 64 caracteres.                                        | Se compara `Number(ok) === 1` y el nombre va como SHA-256 (64 caracteres). Tests con el valor real.                                                                                                                                                                        |
| C10 | `POST facturepos/bloqueoCotizacion`                                         | Leía quién la tenía y guardaba en pasos separados. **Probado en una copia**: 6 cajeros a la vez → 2 recibieron "ok" (los dos creen tenerla) y quedó un tercero. `idUsuario` sin verificar.                                                                                                                                                                                | Factura bloqueada (`FOR UPDATE`) durante la lectura y la escritura: la misma prueba da 1 "ok" y 5 "ya está siendo editada". S7: bloquear a nombre de otro exige ser administrador.                                                                                         |
| B15 | `DELETE pos/factures/item/{factura}/{item}`                                 | El procedimiento instalado recibe 4 parámetros y apipos le pasa 3: **siempre fallaba** ("Incorrect number of arguments", probado). Además ignoraba los ids de la URL.                                                                                                                                                                                                     | Se pasa el usuario de la DOLAPIKEY como cuarto parámetro (queda en el evento de la factura); si el cuerpo no trae `fk_facture`/`fk_product` se usan los de la URL.                                                                                                         |
| C11 | Borrados de cotización y `ticket/payment`                                   | Un borrado de la cotización podía cruzarse con su venta en curso. El error de MySQL se devolvía al POS.                                                                                                                                                                                                                                                                   | Los borrados usan el mismo candado (por `ref_local`) que la venta de esa cotización; error interno → 500 genérico. `encabezado`: S7 sobre `idUsuario`. Detalle: `ivaActual` con decimal exacto.                                                                            |
| B17 | `pos/backup/pedido`, `pos/backup/notaCredito`, `pos/configuracion/limpiar*` | Una fecha con zona horaria o inválida hacía fallar el respaldo (500) y se perdía; `limpiarEventosWss` hacía TRUNCATE (exige permiso DROP); "hace 15 días" en UTC.                                                                                                                                                                                                         | Fechas en hora local o NULL; DELETE; hora local. Cualquier DOLAPIKEY puede limpiar eventos y auditoría (igual que apipos): ¿restringir a administradores?                                                                                                                  |
| C3  | Login del POS (`login.php`)                                                 | — (ya portado) El candado por usuario se liberaba antes del commit: dos equipos simultáneos podían quedar con sesión activa.                                                                                                                                                                                                                                              | El candado se libera después del commit.                                                                                                                                                                                                                                   |
| C12 | `POST pos/ticket/domicilio`                                                 | Dos confirmaciones simultáneas de la misma factura creaban dos domicilios (no hay índice único); aceptaba cualquier `fk_facture` (vacío quedaba en 0).                                                                                                                                                                                                                    | Candado por factura + `FOR UPDATE`; la factura debe existir (401 "No existe una factura con ese ID."). **Probado en una copia**: 5 simultáneas → 1 domicilio.                                                                                                              |
| C13 | `POST pos/registrarTransaccion`                                             | Dos reenvíos simultáneos del mismo (`numero_local`, `id_local`) registraban la transacción dos veces; una fecha con zona ("…Z") se guardaba 5 horas adelantada; un monto no numérico era un 500.                                                                                                                                                                          | Candado por (`numero_local`, `id_local`); fecha en hora local; monto no numérico → 401. **Probado en una copia**: 5 simultáneos → 1 fila.                                                                                                                                  |
| C14 | `POST facturepos/actualizarEnPedido`                                        | Leía la factura y guardaba `en_pedido` sin bloqueo; la fila de extrafields se creaba con "leer y luego insertar".                                                                                                                                                                                                                                                         | Cotización bloqueada (`FOR UPDATE`) y upsert de extrafields.                                                                                                                                                                                                               |
| B18 | `POST pos/autorizacion`                                                     | Un PIN vacío buscaba `pin_admin = ''` (autorizaba con el usuario que tuviera el PIN en blanco); el PIN de un usuario dado de baja seguía autorizando.                                                                                                                                                                                                                     | PIN vacío no autoriza; solo usuarios activos (`statut = 1`).                                                                                                                                                                                                               |
| B19 | `POST sorteos/insertarBoletosDirecto`                                       | Un error de la base se devolvía con el texto de MySQL (consulta y valores); `fk_sorteo` no numérico se guardaba como 0; `fecha_registro` iba tal cual a MySQL.                                                                                                                                                                                                            | Mensaje genérico (el código de MySQL va al log); `fk_sorteo` debe ser un id; `fecha_registro` se valida como `YYYY-MM-DD`. **Probado en una copia**: dos lotes simultáneos con el mismo código → uno entra, el otro 409.                                                   |
| B20 | `POST domicilios/getDomiciliosPos`                                          | Rango de fecha hasta `23:59:59`; una fecha inválida se comparaba como texto; páginas con empates en el orden podían repetir filas.                                                                                                                                                                                                                                        | Rango `[inicio, día siguiente)`; fecha inválida → sin resultados; el orden desempata por `rowid`.                                                                                                                                                                          |
| C15 | `POST facturepos/cancelarfactura`                                           | El procedimiento busca la nota por `ref_local` antes de crearla, sin candado: dos reenvíos simultáneos creaban dos notas crédito. Un error del procedimiento devolvía el SQL completo con sus parámetros.                                                                                                                                                                 | Candado por `refLocal` y READ COMMITTED (como la venta); el error responde 500 `{status: 0, message}` solo con el mensaje de MySQL. **Probado en una copia** contra apipos: misma respuesta y mismo rechazo de una devolución repetida.                                    |
| B21 | `POST facturepos/detalleFactura`                                            | Con `ref` buscaba `ref LIKE '%texto%'` y devolvía la primera que lo contuviera ("POS1" encontraba "POS10").                                                                                                                                                                                                                                                               | Primero el ref exacto; si no hay, la búsqueda parecida de siempre. El detalle (`datosFactura`) es idéntico a apipos en las 58 facturas de mercaboy y en una copia con notas crédito, domicilio, impuestos adicionales y borrador.                                          |
| B22 | `facturesPerUser`, `facturesPerProduct`, `pos/factures/list`                | S7: `byUser` de cualquier vendedor sin verificar. Una factura sin `facture_extrafields` tumbaba todo el listado (500); un `metodoPago` guardado que no es lista, también.                                                                                                                                                                                                 | `byUser` debe ser el dueño de la DOLAPIKEY o un administrador (403); sin extrafields sale `fk_apertura`/`ref_local` null; `metodoPago` inválido sale `[]`. Respuestas idénticas a apipos en 17 combinaciones de filtros.                                                   |
| C16 | `POST products/postCreateProduct`                                           | Validaba la ref y los códigos y luego guardaba sin candado: dos altas simultáneas con la misma ref terminaban en 500 (índice único) y con el mismo código de barras quedaban duplicadas. La corrección de stock bloqueaba la bodega antes que el producto (deadlock posible) y escribía `reel` leído.                                                                     | Candado de altas/ediciones con revalidación adentro; bloqueo producto → existencias; `reel = reel + x` atómico. **Probado en una copia**: 5 altas simultáneas → 1 creada y 4 rechazos 401. Alta, edición y errores idénticos a apipos (respuesta y filas de las 6 tablas). |
| B23 | `POST products/searchProducto`                                              | Un `Descuento` del producto que no es número ni porcentaje ("abc") daba 500 a toda la búsqueda.                                                                                                                                                                                                                                                                           | Cuenta como 0. Búsqueda idéntica a apipos en los 5.030 productos de mercaboy y en una copia con promociones (generales, categoría, exclusivas, regalos tipo 2 y 3), niveles, packs, PUM, variantes, características y retención por producto.                              |
| C17 | Consultas con columnas JSON (erp-node)                                      | — (error de erp-node encontrado al probar) mysql2 trataba las columnas JSON como binarias y escribía un aviso por consola en cada fila.                                                                                                                                                                                                                                   | `typeCastComoPdo` las lee como UTF-8.                                                                                                                                                                                                                                      |
| B25 | `GET pos/licencias`                                                         | Sin conexión con el facturador, la respuesta incluía el texto interno del error HTTP (URL y detalles del cliente).                                                                                                                                                                                                                                                        | Mensaje fijo "Sin conexion con la API de licencias."; el tipo de error va al log. La ApiKey del facturador nunca se devuelve ni se registra.                                                                                                                               |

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
