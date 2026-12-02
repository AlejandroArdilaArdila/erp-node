# Promociones de integros en erp-node

Reemplaza `custom/integros/src/promociones/list_promociones.php` (la pantalla más usada de integros
según `docs/inventario-pantallas.md`) y su API `class/api_promociones.class.php` (~5.300 líneas) más
el asistente en JavaScript (~4.700 líneas). Lo que el POS lee de las promociones ya estaba portado
(`libs/domain/src/productos/promociones.service.ts`).

## Etapas

1. **Consulta (hecha, 2026-12-02):** listado, ficha con parámetros, a quién aplica, productos con sus
   ventas, compras y auditoría.
2. **Lanzar, suspender y eliminar (hecha, 2026-12-02):** ver abajo.
3. **Paso 1 del asistente: crear y editar los parámetros (hecha, 2026-12-02):** ver abajo.
4. **Pasos 2 y 3: clientes, proveedores y sus categorías (hecha, 2026-12-02):** ver abajo. Los
   almacenes se eligen en los parámetros (etapa 3).
5. **Pasos 4 y 5: productos, regalos y descuentos por producto (hecha, 2026-12-02):** ver abajo.
   Duplicar y el Excel de una promoción: hechos (ver abajo). La importación de Excel no se porta
   (decisión 2026-12-02).

## Duplicar y Excel de una promoción

**Duplicar** (`POST /api/web/promociones/:id/duplicar {inicio, fin}`, permiso
`integros.promociones.write`, en `PromocionesParametrosService`): como `duplicarPromocion` de
integros, una promoción nueva en edición con otro código (máscara, bajo candado), las mismas
condiciones y contenido y otras fechas; historial "Creación (copia de la promoción #id)", auditoría
global de una promoción nueva y aviso a los POS. En la web, botón "Duplicar" en la ficha (pide las
fechas; propone desde mañana con la misma duración) que abre la copia.

Comparado con `sql/diagnostico/comparar-promociones-duplicar.mts`: una promoción sin nada de lo que
integros copia mal sale **igual** (columnas, código, historial, terceros, productos y auditoría
global). Correcciones, que el banco muestra como esperadas:

- integros no copiaba los **almacenes** (la copia quedaba para todos), la **cantidad mínima** y el
  **pack** del paso 5, el **tope de regalo** de los productos ni la **cantidad de cada regalo**
  (quedaba 1);
- truncaba el **descuento** a entero (12,5 % → 12 %);
- no validaba las fechas (aquí, como al crear: no anteriores a hoy y la final posterior a la de
  inicio) ni el permiso; duplica cualquier promoción, no solo las vencidas.

**Excel de una promoción** (web, `paginas/promociones/excel-promocion.ts`): un libro con una
pestaña por parte: Promoción (parámetros), A quién aplica, Productos y Productos con descuento (con
sus ventas en la vigencia y utilidad), Ventas (cada línea vendida), Historial, Auditoría de terceros
y Auditoría de productos. Se arma en el navegador con lo que ya entrega la API (ficha, compras y
auditoría). Está en la ficha ("Excel") y en el listado, donde el botón de Excel exporta **solo la
promoción seleccionada** (la abierta o la fila marcada). En este módulo no hay CSV.

## Etapa 4: clientes, proveedores y categorías (pasos 2 y 3)

En `PromocionesTercerosService` (productos):

| Ruta (`/api/web/promociones/…`)                          | Permiso | integros                                                                       |
| -------------------------------------------------------- | ------- | ------------------------------------------------------------------------------ |
| `GET :id/terceros/{clientes\|proveedores}?q=&elegidos=1` | read    | grillas de los pasos 2 y 3 (`getClientesPromo`, `getSuppliersPromo`)           |
| `POST :id/terceros/{clientes\|proveedores}`              | write   | `procesarClientesPromo` add / remove (`ids`) y addAll / removeAll (`busqueda`) |
| `GET :id/categorias/{clientes\|proveedores}`             | read    | `getCategoriasPromo`                                                           |
| `POST :id/categorias/{clientes\|proveedores}`            | write   | `procesarCategorias` add / remove                                              |

Responden `{ cambios, productosRetirados }`. Misma auditoría de terceros
(`llx_integros_promociones_terceros_audit`: Cliente, Proveedor, Categoría de cliente / de proveedor;
Agregado / Retirado; solo lo que cambió), auditoría de productos al quitar un proveedor ("Retirado",
"Proveedor retirado"), auditoría global por pasos (clientes, proveedores, productos) y aviso a los POS
en las de tipo 4 (`PromocionEspecialCambiada` "modify"). Requiere
`sql/2026-12-02_promociones-terceros-web.sql`.

En la web, al editar la promoción: pestañas Clientes y Proveedores según lo elegido en los
parámetros (buscador con casillas y "todos los de la búsqueda", o la lista de categorías).

Comparado con `sql/diagnostico/comparar-promociones-terceros.mts` (dos copias de mercaboy con
clientes, proveedores, precios de proveedor y categorías sembrados): fase A, 14 operaciones contra el
PHP real (agregar y quitar de a uno, repetidos, todos los de una búsqueda, proveedores, categorías de
los dos tipos, tipo 4): **cero diferencias** en respuestas, terceros y categorías elegidos, productos,
auditoría de terceros (12 filas) y auditoría global (11 filas). Fase B, las correcciones de abajo.

### Correcciones (difieren de integros a propósito)

- **Quitar un proveedor borraba productos de todas las promociones:** el DELETE de integros
  (`DELETE pp … JOIN …suppliers pps ON pp.fk_prom = pps.fk_prom WHERE pps.fk_soc = X`) cruza por
  promoción: borra todos los productos de esta promoción y de cualquier otra que tenga a ese
  proveedor elegido. En el banco, quitar P1 borró los 3 productos de la promoción (incluido uno que
  solo surte P2) y el de otra promoción que nadie estaba editando. Aquí solo se retiran de esta
  promoción los productos que ese proveedor surte y ningún otro proveedor elegido.
- **Inyección SQL y permisos:** integros pegaba los ids al SQL y no revisaba permisos
  (`integros.promociones.write`).
- **Promoción activa:** no se cambia (hay que suspenderla, como los parámetros y productos).
- **Modo del paso 1:** terceros elegidos solo si "Aplicar a" / "Proveedores" es "seleccionados", y
  categorías solo si es "categoría" (integros guardaba lo que llegara, sin efecto); solo terceros que
  son clientes (o proveedores) y categorías del tipo correcto.
- **Cliente y potencial:** integros listaba solo `client` 1 o 2; los que son ambos (3) no se podían
  elegir con "todos".
- **Errores:** integros respondía `status 1` también al fallar; aquí todo va en una transacción con la
  promoción bloqueada.

## Etapa 5: productos (pasos 4 y 5)

En `PromocionesProductosService` (productos), permiso `integros.promociones.write`:

| Ruta (`/api/web/promociones/…`)          | integros                                                |
| ---------------------------------------- | ------------------------------------------------------- |
| `GET :id/productos/buscar?q=`            | grilla del paso 4 (búsqueda)                            |
| `POST :id/productos {ids}`               | `procesarProductosPromo` add                            |
| `POST :id/productos/quitar {ids}`        | `procesarProductosPromo` remove                         |
| `PATCH :id/productos/:idProducto`        | `actualizarProductosPromo` (un campo)                   |
| `POST :id/productos/:idProducto/regalos` | `procesarRegalosProducto` add / remove / updateCantidad |
| `POST :id/descuentos`                    | `guardarDescuentoProductosPromo` (paso 5)               |

Responden `{ cambios, avisos }`: lo que no se hizo va en `avisos` con los textos de integros (cruce
con otra promoción activa, monto mayor o igual al precio, ya está en el paso 4). Mismas reglas y
mensajes: cantidades enteras, "Qty máxima a regalar" 0 = sin límite, descuento propio (monto
variable) menor al precio, regalo con cantidad mínima 1, y en el paso 5 el tipo del descuento sale de
los parámetros (porcentaje hasta 100 o monto), cantidad mínima / máxima (0 = sin mínimo / sin límite)
y pack. Auditoría de productos (`llx_integros_promociones_products_audit`) con los mismos textos;
auditoría global (paso "productos") en los cambios del paso 4, no en los del paso 5 (como integros).
En las de tipo 4 se avisa a los POS (`PromocionEspecialCambiada` "modify"). Requiere
`sql/2026-12-02_promociones-productos-web.sql`.

En la web, "Editar" abre la configuración de la promoción con pestañas Parámetros, Productos y (tipo 4) Productos con descuento: buscador para agregar, selección para quitar o aplicar en bloque y cada
celda se guarda al salir de ella.

Comparado con `sql/diagnostico/comparar-promociones-productos.mts` (32 operaciones contra el PHP real,
una por proceso: agregar con y sin cruce, cantidades, tope de regalo, regalos, descuento propio, paso
5 en monto y porcentaje con todas sus validaciones, limpiar y quitar): **cero diferencias** en
respuestas, avisos, filas de los pasos 4 y 5, auditoría de productos y auditoría global; las
correcciones de abajo salen como esperadas.

### Correcciones (difieren de integros a propósito)

- **Promoción activa:** no se cambian sus productos (hay que suspenderla, como los parámetros).
  integros lo permitía y, salvo en las de tipo 4, los POS no se enteraban.
- **Regalos huérfanos:** quitar un producto quita también sus regalos (integros dejaba las filas de
  `…_products_regalos` sin su producto).
- **Agregar varios:** el cruce con otra promoción activa se revisa para cada uno (integros solo al
  agregar de a uno) y un producto del paso 5 no se agrega al paso 4 (integros solo lo detectaba al
  lanzar). Agregar uno que ya está no lo duplica en la auditoría.
- **Auditoría que se perdía:** `campo` es varchar(60) y el servidor está en modo estricto: un
  "Cantidad regalo: REF - nombre" largo hacía fallar el INSERT y el cambio quedaba sin auditoría.
  Aquí se recorta al ancho de la columna.
- **Descuento que no es número** en el paso 5: error "El descuento debe ser mayor a cero." (integros
  lo tomaba como "sin descuento" y aplicaba lo demás).
- Todo en una transacción con la promoción bloqueada.

## Etapa 3: crear y editar los parámetros (paso 1)

`POST /api/web/promociones` y `PUT /api/web/promociones/:id` (permiso `integros.promociones.write`,
"Crear/Modificar Promociones"), más `GET /api/web/promociones/formulario/opciones` (niveles de precio,
almacenes y el siguiente código), en `PromocionesParametrosService` (productos). En la web: botón
"Nueva promoción" en el listado (`?ficha=nuevo`) y "Editar" en la ficha (si no está activa). Los pasos
2 a 5 siguen en Dolibarr. Requiere `sql/2026-12-02_promociones-parametros-web.sql` (y el de la etapa 2).

Igual que `savePromotion`: las mismas reglas por tipo (porcentaje, monto fijo o variable en la
comercial; en especie con descuento 1 en "Siguiente unidad"; sin tipo de descuento en "Compra X lleva
Y"; porcentaje o monto para el paso 5 y una sola condición mínima en la de tipo 4), los niveles de
precio del sistema (`PRODUIT_MULTIPRICES_LIMIT` o el más alto usado), "Descuento con IVA" solo en los
tipos 1, 2 y 4, el mensaje para la tirilla (300 caracteres) y los almacenes (módulo Precios con
`PRECIOS_VENTA_POR_ALMACEN`: con `integros.almacenes.cualquiera` se eligen; sin él, la sucursal del
usuario). El código sale de `INTEGROS_PROMOCIONES_MASCARA` (por defecto `PM{mm}{yy}-{0000000}`, mismo
motor que los recibos de caja). Al editar: no si está activa, fechas cambiadas no anteriores a hoy,
"No hay cambios para guardar" si nada cambia, y en la de tipo 4 el cambio de porcentaje a monto borra
los descuentos del paso 5. Historial "Creación" / "Edición" con los mismos textos y aviso a los POS
(`PromocionCambiada` "create"/"modify" o `PromocionEspecialCambiada`).

**Auditoría global por pasos** (`llx_integros_auditoria_cambios`, la de Herramientas › Auditoría):
integros la escribe en toda petición que cambia una promoción (foto de los pasos parámetros, clientes,
proveedores y productos antes y después; una fila con la card del primer paso que cambió y sin evento
de agenda). erp-node la escribe igual al crear, editar, lanzar, suspender y eliminar
(`PromocionesAuditoriaService`), dentro de la misma transacción. Las fechas van como las deja la API
de integros en es_CO ("30/11/2026 01:00 AM"). **La etapa 2 no la escribía**: corregido aquí.

Comparado con `sql/diagnostico/comparar-promociones-parametros.mts` (dos copias de mercaboy, 17
operaciones contra el PHP real, una por proceso como una petición: crear de los cuatro tipos, editar,
sin cambios, fecha pasada, cambio de tipo de descuento con paso 5, lanzar, editar activa, suspender,
cambiar clientes y eliminar): **cero diferencias** en respuestas, columnas guardadas, código,
historial, almacenes, paso 5 y filas de la auditoría global; las dos correcciones de abajo salen como
esperadas. El banco de la etapa 2 sigue en cero diferencias.

### Correcciones (difieren de integros a propósito)

- **Inyección SQL:** integros armaba el INSERT pegando la descripción y las fechas; una comilla
  ("D'Onofrio") rompía el guardado ("Error al crear la promoción") y permitía inyección. Aquí van como
  parámetros.
- **Validaciones en la API:** descripción, prioridad de 1 a 5, fechas, porcentaje hasta 100 y cantidad
  a comprar solo se revisaban en el navegador. Al crear, las fechas tampoco pueden ser anteriores a hoy
  y la final debe ser posterior a la de inicio (integros creaba con fechas pasadas por la API).
- **Descripción:** se guardan los espacios normalizados también al crear (integros solo al editar).
- **Valores escondidos:** la cantidad a comprar solo se guarda en "Siguiente unidad" y "Compra X lleva
  Y" no toma un monto que quedara escondido en el formulario (integros lo convertía en "Monto fijo").
- **Concurrencia:** el consecutivo del código se toma bajo un candado (dos creaciones a la vez no
  chocan con el índice único) y la promoción se bloquea al editarla (integros revisaba "activa" sin
  bloqueo: un lanzamiento simultáneo podía colarse).
- **Almacén del usuario:** una sucursal que ya no existe no se toma como la del usuario.
- **Auditoría global:** en la misma transacción que el cambio (integros la escribía al terminar la
  petición: si fallaba, el cambio quedaba sin auditoría).

## Etapa 2: lanzar, suspender y eliminar

`POST /api/web/promociones/:id/lanzar` y `…/suspender` (permiso `integros.estadoPromociones.write`,
"Lanzar/Suspender Promociones") y `DELETE /api/web/promociones/:id` (`integros.promociones.delete`),
en `PromocionesEstadoService` (productos). Botones en la ficha según el estado, como la grilla de
integros. Requiere `sql/2026-12-02_promociones-estado-web.sql`.

Igual que `updateStatus` y `delete-prom`: las mismas validaciones al lanzar, en el mismo orden y con
los mismos mensajes (vencida, clientes o categorías sin elegir, proveedores, productos del paso 4,
cruce con otra promoción activa con las dos vigencias, descuento, cantidad mínima, regalos, paso 5
de la compra X lleva Y con descuento); la entrada "Lanzada"/"Suspendida" en el historial; y el aviso
a los POS (`PromocionCambiada` con sus productos, o `PromocionEspecialCambiada` para las de tipo 4),
en cola si el POS no está conectado (`AvisosPosService`).

Comparado con `sql/diagnostico/comparar-promociones-estado.mts` (dos copias de mercaboy con 13
promociones de prueba, 18 operaciones contra el PHP real de integros): **cero diferencias** en
respuestas, mensajes, estado final, historial y productos que recibe el POS; las correcciones de
abajo salen marcadas como esperadas.

### Correcciones (difieren de integros a propósito)

- **Bajo el costo y regalos incompletos:** integros solo lo revisaba en el navegador (la API lanzaba
  igual); aquí lo revisa la API, con la lista de productos afectados.
- **Descuentos decimales:** integros comparaba el descuento como entero y rechazaba un 0,5 %.
- **Estado:** solo se lanza una promoción en edición o suspendida y solo se suspende una activa
  (integros aceptaba cualquier cambio). Los lanzamientos van con un candado: dos a la vez no pueden
  activar el mismo producto en dos promociones con fechas que se cruzan.
- **Eliminar:** exige que no esté activa y que nadie haya comprado con ella (antes solo lo escondía
  la pantalla). Se hace en una transacción y borra también los almacenes y los regalos de cada
  producto. **Integros no podía eliminar una promoción con almacenes** (la llave foránea lo impide)
  y, como no usaba transacción, antes de fallar ya le había borrado productos, clientes y
  proveedores: la promoción quedaba vacía. El historial de productos y terceros se conserva.
- **Aviso al POS:** con la api_key configurada para el socket (integros usaba la de quien editaba y
  no avisaba si no tenía).

## Etapa 1: consulta

`/api/web/promociones` (productos), permiso `integros.promociones.read` ("Ver Promociones de
Integros"): `POST consulta`, `GET :id`, `GET :id/compras`, `GET :id/auditoria`. Pantalla en
Ventas › Promociones, con la ficha en el panel lateral y en `/v/promociones/:id`. Las ventas salen de
`VentasProductosService` (facturación), no de consultas de productos a las tablas de facturas.

Comparado con `sql/diagnostico/comparar-promociones-web.mts` (copia de mercaboy con promociones de
ejemplo de los cuatro tipos sembradas: comercial activa con clientes, categoría de proveedores,
almacén y productos vendidos; compra X lleva Y con regalo, en edición y vencida; siguiente unidad
suspendida; y la de mercaboy, tipo 4 con 7 productos con descuento): **cero diferencias** en listado
(orden incluido), ficha (`getById`), historial (`getAuditoriaPromo`) y productos de los pasos 4 y 5.
Las ventas, mostradas lado a lado, coinciden en estos datos.

### Correcciones (difieren de integros a propósito)

- **"Expirada"**: nadie guarda el estado 4; una promoción vencida seguía "Activa" y el filtro
  "Expirada" de integros no encontraba nada. Se calcula con la fecha final y la hora local (MySQL
  está en UTC).
- **Ventas con la vigencia completa:** integros compara solo el día (`DATE(f.datef)`); aquí se usa la
  hora de inicio y fin contra la creación de la factura (`datec`), como la exportación de integros.
- **Mismas facturas en todas las vistas:** validadas o pagadas, notas crédito restan, regalos
  (`special_code 99`) aparte. El listado de integros contaba como compradores notas crédito y
  facturas abandonadas (`fk_statut >= 1`) y "Clientes que compraron" mostraba devoluciones como compras.
- **Clientes que compraron en las de tipo 4:** integros solo miraba los productos del paso 4 y daba 0;
  aquí se incluyen los productos con descuento del paso 5.
- **Costo:** el último precio de proveedor neto de su descuento en todas las vistas (la ventana de
  productos de integros no restaba el descuento; la exportación sí).

### Deuda

- El repositorio lee nombres de terceros, categorías, almacenes, productos y usuarios para mostrarlos
  (como facturas web).
- La exportación PDF/Excel con hojas de detalle de integros (`exportExcelPromociones`) no se portó: la
  grilla exporta lo que muestra.
