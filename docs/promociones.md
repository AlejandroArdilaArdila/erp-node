# Promociones de integros en erp-node

Reemplaza `custom/integros/src/promociones/list_promociones.php` (la pantalla más usada de integros
según `docs/inventario-pantallas.md`) y su API `class/api_promociones.class.php` (~5.300 líneas) más
el asistente en JavaScript (~4.700 líneas). Lo que el POS lee de las promociones ya estaba portado
(`libs/domain/src/productos/promociones.service.ts`).

## Etapas

1. **Consulta (hecha, 2026-12-02):** listado, ficha con parámetros, a quién aplica, productos con sus
   ventas, compras y auditoría.
2. **Lanzar, suspender y eliminar (hecha, 2026-12-02):** ver abajo.
3. Paso 1 del asistente: crear y editar los parámetros (`savePromotion`, código con
   `INTEGROS_PROMOCIONES_MASCARA`).
4. Pasos 2 y 3: clientes, categorías, proveedores y almacenes.
5. Pasos 4 y 5: productos, regalos, descuentos por producto e importación de Excel; duplicar.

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
