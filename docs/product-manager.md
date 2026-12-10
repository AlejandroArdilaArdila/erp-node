# Área Product Manager (PM): servicios, listas de materiales, puestos de trabajo y fabricación

Plan por fases para llevar a la aplicación web lo que hoy se hace en el ERP clásico con los módulos
Productos/Servicios, BOM (listas de materiales), Workstation (puestos de trabajo) y MRP (órdenes de
fabricación). Rama de trabajo: `feat/product-manager`.

Estado: fase 0 hecha (2026-12-10). Las demás, pendientes.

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
