# Área Product Manager (PM): servicios, listas de materiales, puestos de trabajo y fabricación

Plan por fases para llevar a la aplicación web lo que hoy se hace en el ERP clásico con los módulos
Productos/Servicios, BOM (listas de materiales), Workstation (puestos de trabajo) y MRP (órdenes de
fabricación). Rama de trabajo: `feat/product-manager`.

Estado: fase 0 y fase 1 hechas (2026-12-10). Las demás, pendientes.

## Fases

| Fase | Qué                                                                                                                                                                                                                                                                                                                                                                                                                                      | Escribe stock |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 0    | Preparación, sin lógica de negocio: este documento, esquema `libs/database/src/legacy/schema/fabricacion.ts`, `sql/2026-12-10_fabricacion-web.sql` (SELECT; escrituras comentadas por fase) y línea base `sql/diagnostico/linea-base-pm.sql`.                                                                                                                                                                                            | No            |
| 1    | Servicios en el listado y la ficha de productos: columna y filtro Tipo, stock vacío para servicios, campo Duración (solo servicios), no convertir en servicio un producto con existencias, permisos `service.*` por tipo.                                                                                                                                                                                                                | No            |
| 2a   | Listas de materiales, solo lectura: listado, ficha con líneas y costo (port de `Bom::calculateCosts`: componentes a `cost_price`/PMP, sublistas recursivas, servicios de mano de obra por duración × tarifa del puesto).                                                                                                                                                                                                                 | No            |
| 3    | Puestos de trabajo: listado y ficha (tipo, operarios, tarifas hora operario/máquina), usados por el costo de 2a y por las líneas de servicio.                                                                                                                                                                                                                                                                                            | No            |
| 2b   | Edición de listas de materiales: crear, editar líneas (cantidad, congelada, eficiencia, unidad, puesto), validar, cancelar.                                                                                                                                                                                                                                                                                                              | No            |
| 4a   | Órdenes de fabricación sin stock: crear desde una lista (líneas `toconsume`/`toproduce`), editar en borrador, validar, cancelar. Ref única por entidad con consecutivo bloqueado al final de la transacción.                                                                                                                                                                                                                             | No            |
| 4b   | Consumir y producir: movimientos con `MovimientosStockService.registrar` (sin cambiar su firma), candado por OF, productos bloqueados `FOR UPDATE` ordenados por id, y las protecciones de `custom/integros/class/integros_mrp_proteccion.class.php` (no volver a borrador con movimientos, no duplicar un producto ya consumido, no editar un consumo registrado sin ajustar stock, no borrar una producción, revertir con una salida). | Sí            |
| 5    | Variantes de producto: **aplazada**. Las variantes viven en el contrato del POS (catálogo, códigos, venta) y no se tocan hasta tener un plan acordado con el equipo del POS.                                                                                                                                                                                                                                                             | —             |

Orden de publicación: 0 → 1 → 2a → 3 → 2b → 4a → 4b. Cada fase lleva sus GRANT en
`sql/2026-12-10_fabricacion-web.sql` (o un script nuevo con fecha) y sus pruebas.

## No tocar

Contratos de los POS y escritores de stock que ya funcionan en producción:

- La venta POS y su descuento de stock, **incluidos los servicios** (`venta-pos-nativa.ts`,
  `sp_pos_crear_ticket_v1`). Los servicios tienen stock negativo por esto: es conocido y no se
  corrige en estas fases.
- Notas crédito POS.
- `catalogo-pos.*`, `codigos-operativos.*`.
- Rutas `api.php/integrospos/*` y `api.php/integros/tomafisica/*`.
- La firma de `MovimientosStockService.registrar` (4b la usa tal cual).
- Los filtros `fk_product_type = 0` de existencias y tomas físicas se quedan: los servicios no se
  cuentan ni se ajustan.

## Decisiones pendientes

1. **Contabilidad de la mano de obra** (fase 4b): ¿la producción genera asiento (consumo de
   materiales contra inventario de producto terminado, mano de obra contra un pasivo o gasto)? El
   ERP clásico no contabiliza la OF; si no se decide, 4b solo mueve stock y costo como el clásico.
2. **Apagar las OF en el ERP clásico al publicar 4b**: dos sistemas moviendo stock de la misma OF
   rompen las protecciones (el candado de erp-node no lo ve el PHP). Propuesta: al publicar 4b,
   quitar el permiso `mrp` de escritura en el ERP clásico o ocultar los botones de producir.

## Fase 0: decisiones

- `fabricacion.ts` declara ya las columnas que usarán las fases 2 a 4 (no todas las de la tabla:
  sin notas, `import_key`, `model_pdf`, `last_main_doc`, `extraparams`, proyecto ni tercero). Es
  una excepción acotada a "declarar solo lo que se usa" de CLAUDE.md: al publicar cada fase se
  quitan las columnas que no se usaron. `llx_c_units` ya estaba declarada (`unidadesMedida` en
  `configuracion.ts`).
- El script SQL solo da SELECT (erp_node ya lo tiene sobre toda la base: queda explícito). Las
  escrituras van comentadas con la fase que las necesita.

## Fase 1: decisiones

- **Tipo en el listado**: columna "Tipo" (Producto/Servicio) con filtro de lista; la API ya filtraba
  por `tipo`. El Stock de un servicio se muestra vacío (no el número negativo que deja la venta POS).
- **Duración** (`llx_product.duration`): mismo formato del ERP clásico, número entero + unidad de
  `llx_c_units` tipo `time` (`s`, `mn`, `h`, `d`, `w`, `m`, `y`; p. ej. `8h`, `30mn`). También se
  aceptan `i` y `min`, que `Product::getProductDurationHours` entiende. Solo se lee y escribe en
  servicios; en productos la columna no se toca. Valores sin número (`h`, `0s`, `0`, vacío: 1.086
  filas en la copia) se leen como "sin duración"; al borrarla se guarda vacío (`''`).
- **No convertir en servicio un producto con existencias** (Corrige el ERP clásico, que lo permite
  con `setValueFrom` sin revisar nada): 409 si alguna fila de `llx_product_stock` es distinta de 0.
- **Permisos `service.*`**: el ERP clásico (`product/card.php` y `custom/integros/product/card.php`)
  exige `service.lire` / `creer` / `supprimer` para ver, editar y eliminar un servicio. La web aplica
  la misma regla **además** de `produit.*` (la entrada al área sigue siendo `produit.lire`): ver la
  ficha o sus pestañas de un servicio exige `service.lire`; crear, editar, cambiar precio, notas y
  documentos de un servicio (o convertir en servicio) exige `service.creer`; eliminarlo,
  `service.supprimer`. El listado mixto se queda como en el clásico (`produit|service`). Pendiente
  para el equipo: un usuario con solo `service.*` (sin `produit.lire`) no entra al área en la web.
- Menú "Servicios" (listado prefiltrado): no se hizo. El menú admite parámetros (`consulta`), pero
  la entrada "Productos y servicios" (sin parámetros) quedaría marcada a la vez, abrir una ficha
  reemplaza los parámetros de la URL y el menú no sabe exigir dos permisos a la vez
  (`produit.lire` y `service.lire`). Con la columna Tipo el filtro es un clic.
- Lo que no cambia: la lista de cambios de precio (`CambiosPrecioService`) no revisa `service.*`
  (su permiso es el de Precios); el listado mixto muestra servicios con `produit.lire`.

## Línea base (mercavil031126, solo lectura, 2026-12-10)

`sql/diagnostico/linea-base-pm.sql`:

| #   | Verificación                                        | Resultado                                                                                                                                                                          |
| --- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `product.stock` ≠ `SUM(product_stock.reel)`         | 0 productos descuadrados (6.012 productos, 43 servicios).                                                                                                                          |
| 2   | Movimientos `facture` sobre servicios / existencias | 33.447 movimientos `facture` de 11 servicios (2026-09-23 a 2026-12-03); 29 filas de `product_stock` de servicios, las 29 negativas; 11 servicios con `stock` < 0 (mínimo −33.991). |
| 3   | Refs repetidas en `llx_mrp_mo`                      | 0 (la tabla está vacía: 0 órdenes).                                                                                                                                                |
| 4   | Integridad `mrp_production` ↔ `stock_mouvement`     | Sin filas: 0 líneas consumidas/producidas, 0 movimientos con origen `mo`.                                                                                                          |
| 5   | Contexto                                            | 2 listas de materiales (1 validada, 1 borrador), 6 líneas sin sublistas, 1 puesto de trabajo.                                                                                      |

Volver a correrlo antes de publicar 4b y después de la primera semana con órdenes reales.
