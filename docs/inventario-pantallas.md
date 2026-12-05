# Inventario de pantallas de Dolibarr

Generado con `sql/diagnostico/inventario-pantallas.mts` (catálogo de páginas PHP de cada módulo activo y menús de `llx_menu`, cruzado con los logs de acceso de Apache). Es la base del backlog de la migración del frontend (`apps/web`, Angular).

- Módulos activos: 30. Páginas catalogadas: 1156. Solicitudes a páginas en los logs: 59290.
- Logs: 27 al 30 de noviembre de 2026, preproducción de mercaboy (uso del equipo en pruebas, no de usuarios finales).
- "Página" = archivo .php que se abre en el navegador (sin clases, librerías, plantillas ni AJAX). Una pantalla de la aplicación nueva puede reunir varias páginas (ficha, lista, pestañas).

## Resumen por módulo

| Módulo                                           | Tipo     | Páginas | Con uso | Solicitudes | Más usada                                                   |
| ------------------------------------------------ | -------- | ------: | ------: | ----------: | ----------------------------------------------------------- |
| Inicio y administración (`GENERAL`)              | general  |     200 |       7 |       15379 | `viewimage.php` (15272)                                     |
| integrospos (`INTEGROSPOS`)                      | propio   |     157 |      19 |         412 | `custom/integrospos/backend/encolarEvento.php` (159)        |
| Productos y servicios (`PRODUCT`)                | estándar |      45 |       4 |         226 | `product/card.php` (183)                                    |
| Usuarios y grupos (`USER`)                       | estándar |      28 |       9 |         120 | `user/card.php` (71)                                        |
| integros (`INTEGROS`)                            | propio   |     265 |      23 |          76 | `custom/integros/src/promociones/list_promociones.php` (26) |
| Facturas de venta (`FACTURE`)                    | estándar |      28 |       3 |          47 | `compta/facture/card.php` (29)                              |
| Bancos y cajas (`BANQUE`)                        | estándar |      19 |       2 |          22 | `compta/bank/card.php` (14)                                 |
| Categorías (`CATEGORIE`)                         | estándar |      11 |       3 |          21 | `categories/categorie_list.php` (9)                         |
| integrostime (`INTEGROSTIME`)                    | propio   |      25 |       5 |           9 | `custom/integrostime/index.php` (3)                         |
| integrosecommerce (`INTEGROSECOMMERCE`)          | propio   |       6 |       1 |           7 | `custom/integrosecommerce/admin/setup.php` (7)              |
| Terceros y contactos (`SOCIETE`)                 | estándar |      39 |       3 |           6 | `societe/card.php` (4)                                      |
| nomina (`NOMINA`)                                | propio   |      63 |       2 |           5 | `custom/nomina/admin/perfil_nomina.php` (4)                 |
| Stock y almacenes (`STOCK`)                      | estándar |      29 |       2 |           4 | `product/stock/movement_list.php` (2)                       |
| Proveedores (pedidos y facturas) (`FOURNISSEUR`) | estándar |      32 |       1 |           3 | `fourn/commande/list.php` (3)                               |
| integrosewm (`INTEGROSEWM`)                      | propio   |      36 |       2 |           2 | `custom/integrosewm/src/remisionesFourn/card.php` (1)       |
| precios (`PRECIOS`)                              | propio   |      12 |       1 |           2 | `custom/precios/src/configuracion/conf_precios.php` (2)     |
| Pedidos de venta (`COMMANDE`)                    | estándar |      11 |       1 |           2 | `commande/list.php` (2)                                     |
| Presupuestos (`PROPALE`)                         | estándar |       9 |       1 |           2 | `comm/propal/list.php` (2)                                  |
| informes (`INFORMES`)                            | propio   |      65 |       1 |           1 | `custom/informes/consulta_dinamica.php` (1)                 |
| Agenda (`AGENDA`)                                | estándar |       8 |       1 |           1 | `comm/action/list.php` (1)                                  |
| gastosviaticos (`GASTOSVIATICOS`)                | propio   |      29 |       0 |           0 | —                                                           |
| Salarios (`SALARIES`)                            | estándar |      11 |       0 |           0 | —                                                           |
| Fabricación (MRP) (`MRP`)                        | estándar |       8 |       0 |           0 | —                                                           |
| Variantes de producto (`VARIANTS`)               | estándar |       6 |       0 |           0 | —                                                           |
| Listas de materiales (`BOM`)                     | estándar |       6 |       0 |           0 | —                                                           |
| revolutionpro (`REVOLUTIONPRO`)                  | propio   |       4 |       0 |           0 | —                                                           |
| Importaciones (`IMPORT`)                         | estándar |       3 |       0 |           0 | —                                                           |
| Exportaciones (`EXPORT`)                         | estándar |       1 |       0 |           0 | —                                                           |

## Páginas usadas, por módulo

### Inicio y administración (`GENERAL`)

| Página                  | Solicitudes |
| ----------------------- | ----------: |
| `viewimage.php`         |       15272 |
| `admin/modules.php`     |          51 |
| `index.php`             |          32 |
| `admin/index.php`       |          19 |
| `admin/company.php`     |           2 |
| `admin/const.php`       |           2 |
| `admin/tools/index.php` |           1 |

Sin uso en los logs: 193 páginas.

### integrospos (`INTEGROSPOS`)

| Página                                                             | Solicitudes |
| ------------------------------------------------------------------ | ----------: |
| `custom/integrospos/backend/encolarEvento.php`                     |         159 |
| `custom/integrospos/validateApiKey.php`                            |         107 |
| `custom/integrospos/backend/terminal/fiche.php`                    |          53 |
| `custom/integrospos/admin/pos.php`                                 |          46 |
| `custom/integrospos/admin/setupFacturacion.php`                    |          13 |
| `custom/integrospos/admin/imagenesPos.php`                         |           4 |
| `custom/integrospos/admin/wompi.php`                               |           4 |
| `custom/integrospos/backend/actividad/actividadUsuarios.php`       |           4 |
| `custom/integrospos/admin/bold.php`                                |           3 |
| `custom/integrospos/admin/setupDatafono.php`                       |           3 |
| `custom/integrospos/backend/sincronizacion/index.php`              |           3 |
| `custom/integrospos/backend/ticket/index.php`                      |           3 |
| `custom/integrospos/backend/cierres/cierres.php`                   |           2 |
| `custom/integrospos/backend/etiquetas/test_client.php`             |           2 |
| `custom/integrospos/backend/facturas/list_facturasClientesAG2.php` |           2 |
| `custom/integrospos/admin/actualizacionPos.php`                    |           1 |
| `custom/integrospos/backend/enLinea/enLinea.php`                   |           1 |
| `custom/integrospos/backend/facturas/logTransacciones.php`         |           1 |
| `custom/integrospos/backend/sincronizacion/forzarSync.php`         |           1 |

Sin uso en los logs: 138 páginas.

### Productos y servicios (`PRODUCT`)

| Página                 | Solicitudes |
| ---------------------- | ----------: |
| `product/card.php`     |         183 |
| `product/document.php` |          24 |
| `product/price.php`    |          10 |
| `product/list.php`     |           9 |

Sin uso en los logs: 41 páginas.

### Usuarios y grupos (`USER`)

| Página                 | Solicitudes |
| ---------------------- | ----------: |
| `user/card.php`        |          71 |
| `user/list.php`        |          18 |
| `user/home.php`        |          14 |
| `user/perms.php`       |           6 |
| `user/agenda.php`      |           3 |
| `user/group/card.php`  |           3 |
| `user/group/perms.php` |           2 |
| `user/logout.php`      |           2 |
| `user/group/list.php`  |           1 |

Sin uso en los logs: 19 páginas.

### integros (`INTEGROS`)

| Página                                                                  | Solicitudes |
| ----------------------------------------------------------------------- | ----------: |
| `custom/integros/src/promociones/list_promociones.php`                  |          26 |
| `custom/integros/admin/setupFacturacion.php`                            |          11 |
| `custom/integros/admin/software.php`                                    |           7 |
| `custom/integros/cuentasContables.php`                                  |           3 |
| `custom/integros/facture/costos.php`                                    |           3 |
| `custom/integros/src/configuracion/integros_global_conf.php`            |           3 |
| `custom/integros/admin/integros.php`                                    |           2 |
| `custom/integros/product/stock/product.php`                             |           2 |
| `custom/integros/src/almacenes/listMovimientos.php`                     |           2 |
| `custom/integros/src/almacenes/tomaFisica.php`                          |           2 |
| `custom/integros/src/configuracion/integros_global_conf_tributaria.php` |           2 |
| `custom/integros/src/preordenes/clientes/orderList.php`                 |           2 |
| `custom/integros/src/almacenes/tomaFisicaHistorial.php`                 |           1 |
| `custom/integros/src/almacenes/trasladoInterno.php`                     |           1 |
| `custom/integros/src/configuracion/bloqueos_conf.php`                   |           1 |
| `custom/integros/src/configuracion/plantillas_conf.php`                 |           1 |
| `custom/integros/src/configuracion/puc_conf.php`                        |           1 |
| `custom/integros/src/dian/documentos_electronicos.php`                  |           1 |
| `custom/integros/src/dian/plan_envio.php`                               |           1 |
| `custom/integros/src/movimientos/movimientos_sistema.php`               |           1 |
| `custom/integros/src/ordenes/venta/clientes_pendientes.php`             |           1 |
| `custom/integros/src/ordenes/venta/productos_pendientes.php`            |           1 |
| `custom/integros/src/preordenes/clientes/resumen.php`                   |           1 |

Sin uso en los logs: 242 páginas.

### Facturas de venta (`FACTURE`)

| Página                      | Solicitudes |
| --------------------------- | ----------: |
| `compta/facture/card.php`   |          29 |
| `compta/facture/list.php`   |          16 |
| `compta/facture/agenda.php` |           2 |

Sin uso en los logs: 25 páginas.

### Bancos y cajas (`BANQUE`)

| Página                 | Solicitudes |
| ---------------------- | ----------: |
| `compta/bank/card.php` |          14 |
| `compta/bank/list.php` |           8 |

Sin uso en los logs: 17 páginas.

### Categorías (`CATEGORIE`)

| Página                          | Solicitudes |
| ------------------------------- | ----------: |
| `categories/categorie_list.php` |           9 |
| `categories/card.php`           |           7 |
| `categories/index.php`          |           5 |

Sin uso en los logs: 8 páginas.

### integrostime (`INTEGROSTIME`)

| Página                                      | Solicitudes |
| ------------------------------------------- | ----------: |
| `custom/integrostime/index.php`             |           3 |
| `custom/integrostime/admin/dispositivo.php` |           2 |
| `custom/integrostime/registros_list.php`    |           2 |
| `custom/integrostime/admin/setup.php`       |           1 |
| `custom/integrostime/dispositivo_list.php`  |           1 |

Sin uso en los logs: 20 páginas.

### integrosecommerce (`INTEGROSECOMMERCE`)

| Página                                     | Solicitudes |
| ------------------------------------------ | ----------: |
| `custom/integrosecommerce/admin/setup.php` |           7 |

Sin uso en los logs: 5 páginas.

### Terceros y contactos (`SOCIETE`)

| Página                  | Solicitudes |
| ----------------------- | ----------: |
| `societe/card.php`      |           4 |
| `societe/list.php`      |           1 |
| `societe/messaging.php` |           1 |

Sin uso en los logs: 36 páginas.

### nomina (`NOMINA`)

| Página                                  | Solicitudes |
| --------------------------------------- | ----------: |
| `custom/nomina/admin/perfil_nomina.php` |           4 |
| `custom/nomina/admin/user_bank.php`     |           1 |

Sin uso en los logs: 61 páginas.

### Stock y almacenes (`STOCK`)

| Página                            | Solicitudes |
| --------------------------------- | ----------: |
| `product/stock/movement_list.php` |           2 |
| `product/stock/product.php`       |           2 |

Sin uso en los logs: 27 páginas.

### Proveedores (pedidos y facturas) (`FOURNISSEUR`)

| Página                    | Solicitudes |
| ------------------------- | ----------: |
| `fourn/commande/list.php` |           3 |

Sin uso en los logs: 31 páginas.

### integrosewm (`INTEGROSEWM`)

| Página                                                          | Solicitudes |
| --------------------------------------------------------------- | ----------: |
| `custom/integrosewm/src/remisionesFourn/card.php`               |           1 |
| `custom/integrosewm/src/remisionesFourn/listado_remisiones.php` |           1 |

Sin uso en los logs: 34 páginas.

### precios (`PRECIOS`)

| Página                                              | Solicitudes |
| --------------------------------------------------- | ----------: |
| `custom/precios/src/configuracion/conf_precios.php` |           2 |

Sin uso en los logs: 11 páginas.

### Pedidos de venta (`COMMANDE`)

| Página              | Solicitudes |
| ------------------- | ----------: |
| `commande/list.php` |           2 |

Sin uso en los logs: 10 páginas.

### Presupuestos (`PROPALE`)

| Página                 | Solicitudes |
| ---------------------- | ----------: |
| `comm/propal/list.php` |           2 |

Sin uso en los logs: 8 páginas.

### informes (`INFORMES`)

| Página                                  | Solicitudes |
| --------------------------------------- | ----------: |
| `custom/informes/consulta_dinamica.php` |           1 |

Sin uso en los logs: 64 páginas.

### Agenda (`AGENDA`)

| Página                 | Solicitudes |
| ---------------------- | ----------: |
| `comm/action/list.php` |           1 |

Sin uso en los logs: 7 páginas.

## Páginas con uso fuera de los módulos catalogados

Infraestructura (imágenes, temas, AJAX) y páginas de módulos no activos o de otras carpetas.

| Página                                                           | Solicitudes |
| ---------------------------------------------------------------- | ----------: |
| `api/api.php`                                                    |       30515 |
| `custom/integrostime/global_alerta_ajax.php`                     |        7827 |
| `custom/revolutionpro/js/ajax.php`                               |        1464 |
| `custom/integrospos/js/integrosSocketClient.js.php`              |         742 |
| `custom/informes/js/notificaciones.js.php`                       |         726 |
| `libsIntegros/php/grid_layout.php`                               |         356 |
| `custom/integros/js/asistente_asesor.js.php`                     |         243 |
| `custom/integros/ajax/licencia_sesion.php`                       |         178 |
| `libsIntegros/php/export_background.php`                         |         177 |
| `custom/integrostime/admin/dispositivo_ajax.php`                 |         116 |
| `custom/revolutionpro/css/revolutionpro.css.php`                 |         110 |
| `theme/eldy/style.css.php`                                       |         110 |
| `theme/custom.css.php`                                           |          81 |
| `core/ajax/ajaxtooltip.php`                                      |          66 |
| `core/js/lib_head.js.php`                                        |          44 |
| `custom/revolutionpro/js/revolutionpro.js.php`                   |          44 |
| `core/js/lib_foot.js.php`                                        |          40 |
| `theme/manifest.json.php`                                        |          24 |
| `core/ajax/constantonoff.php`                                    |          16 |
| `custom/informes/lib/consulta_dinamica_ajax.php`                 |          14 |
| `product/ajax/products.php`                                      |           9 |
| `core/ajax/security.php`                                         |           8 |
| `core/ajax/fileupload.php`                                       |           5 |
| `core/ajax/ziptown.php`                                          |           5 |
| `custom/precios/ajax/get_product_impuestos.php`                  |           5 |
| `variants/ajax/getCombinations.php`                              |           5 |
| `custom/integros/js/facturas/formularios/ordenTabulacion.js.php` |           4 |
| `custom/informes/lib/notificaciones_ajax.php`                    |           2 |
| `custom/integrostime/registros_list_ajax.php`                    |           2 |
| `core/ajax/box.php`                                              |           1 |
| `custom/integros/ajax/acerca_de.php`                             |           1 |
| `custom/integros/ajax/pdf_factura.php`                           |           1 |
| `custom/integrospos/class/impresionEtiquetas.php`                |           1 |
| `custom/integrostime/dispositivo_list_ajax.php`                  |           1 |

## Menús de los módulos propios (`llx_menu`)

| Módulo            | Tipo | Título                                                                              | URL                                                                                                            | Solicitudes |
| ----------------- | ---- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------: |
| agenda            | top  | TMenuAgenda                                                                         | `/comm/action/index.php`                                                                                       |           0 |
| agenda            | left | Actions                                                                             | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda`                                                   |           0 |
| agenda            | left | NewAction                                                                           | `/comm/action/card.php?mainmenu=agenda&amp;leftmenu=agenda&action=create`                                      |           0 |
| agenda            | left | List                                                                                | `/comm/action/list.php?mode=show_list&amp;mainmenu=agenda&amp;leftmenu=agenda`                                 |           1 |
| agenda            | left | MenuToDoMyActions                                                                   | `/comm/action/list.php?mode=show_list&amp;mainmenu=agenda&amp;leftmenu=agenda&amp;status=todo&amp;filter=mine` |           1 |
| agenda            | left | MenuDoneMyActions                                                                   | `/comm/action/list.php?mode=show_list&amp;mainmenu=agenda&amp;leftmenu=agenda&amp;status=done&amp;filter=mine` |           1 |
| agenda            | left | MenuToDoActions                                                                     | `/comm/action/list.php?mode=show_list&amp;mainmenu=agenda&amp;leftmenu=agenda&amp;status=todo&amp;filtert=-1`  |           1 |
| agenda            | left | MenuDoneActions                                                                     | `/comm/action/list.php?mode=show_list&amp;mainmenu=agenda&amp;leftmenu=agenda&amp;status=done&amp;filtert=-1`  |           1 |
| agenda            | left | Calendar                                                                            | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda`                                                   |           0 |
| agenda            | left | MenuToDoMyActions                                                                   | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda&amp;status=todo&amp;filter=mine`                   |           0 |
| agenda            | left | MenuDoneMyActions                                                                   | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda&amp;status=done&amp;filter=mine`                   |           0 |
| agenda            | left | MenuToDoActions                                                                     | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda&amp;status=todo&amp;filtert=-1`                    |           0 |
| agenda            | left | MenuDoneActions                                                                     | `/comm/action/index.php?mainmenu=agenda&amp;leftmenu=agenda&amp;status=done&amp;filtert=-1`                    |           0 |
| agenda            | left | Reportings                                                                          | `/comm/action/rapport/index.php?mainmenu=agenda&amp;leftmenu=agenda`                                           |           0 |
| agenda            | left | Categories                                                                          | `/categories/categorie_list.php?mainmenu=agenda&amp;leftmenu=agenda&type=10`                                   |           9 |
| api               | left | ApiExplorer                                                                         | `/api/index.php/explorer`                                                                                      |           0 |
| gastosviaticos    | top  | Gastos Viaticos                                                                     | `/gastosviaticos/src/viaticos/viaticos_list.php?action=list`                                                   |           0 |
| gastosviaticos    | left | Solicitud de viaticos                                                               | `/gastosviaticos/src/viaticos/viaticos_list.php?action=list`                                                   |           0 |
| informes          | top  | ModuleInformesName                                                                  | `/informes/informesindex.php`                                                                                  |           0 |
| informes          | left | <i class="fa fa-cube"></i> Informes personalizados                                  | ``                                                                                                             |           0 |
| informes          | left | Generador de informes                                                               | `/custom/informes/consulta_dinamica.php`                                                                       |           1 |
| informes          | left | Dashboard dinámico                                                                  | `/custom/informes/dashboard_dinamico.php`                                                                      |           0 |
| informes          | left | Informes dinámicos                                                                  | `/custom/informes/informe_dinamico.php`                                                                        |           0 |
| informes          | left | <i class="fa fa-bolt"></i> Informes Dinámico                                        | `#`                                                                                                            |           0 |
| informes          | left | <i class="fa fa-boxes"></i> Inventarios                                             | ``                                                                                                             |           0 |
| informes          | left | Inventario                                                                          | `/custom/informes/src/informes/inventario.php`                                                                 |           0 |
| informes          | left | Mercancía agotada                                                                   | `/custom/informes/src/informes/mercancia_agotada.php`                                                          |           0 |
| informes          | left | Reabastecimiento                                                                    | `/custom/informes/src/informes/reabastecimiento.php`                                                           |           0 |
| informes          | left | Ajustes de salida                                                                   | `/custom/informes/src/informes/ajustes_salida.php`                                                             |           0 |
| informes          | left | <i class="fa fa-shopping-cart"></i> Ventas                                          | ``                                                                                                             |           0 |
| informes          | left | Ventas de productos                                                                 | `/custom/informes/src/informes/ventas_productos.php`                                                           |           0 |
| informes          | left | Ventas de productos por mes                                                         | `/custom/informes/src/informes/ventas_productos_por_mes.php`                                                   |           0 |
| informes          | left | Ventas por cliente                                                                  | `/custom/informes/src/informes/ventas_cliente.php`                                                             |           0 |
| informes          | left | Ventas mensuales por cliente                                                        | `/custom/informes/src/informes/ventas_mensuales_cliente.php`                                                   |           0 |
| informes          | left | Resumen de ventas                                                                   | `/custom/informes/src/informes/resumen_ventas.php`                                                             |           0 |
| informes          | left | Comparativo de ventas año vs año                                                    | `/custom/informes/src/informes/comparativo_ventas_anual.php`                                                   |           0 |
| informes          | left | Margen por producto                                                                 | `/custom/informes/src/informes/margen_producto.php`                                                            |           0 |
| informes          | left | Utilidad real por factura                                                           | `/custom/informes/src/informes/utilidad_factura.php`                                                           |           0 |
| informes          | left | Ingresos por cliente                                                                | `/custom/informes/src/informes/ingresos_cliente.php`                                                           |           0 |
| informes          | left | Balance de caja                                                                     | `/custom/informes/src/informes/balance_caja.php`                                                               |           0 |
| informes          | left | <i class="fa fa-truck"></i> Compras                                                 | ``                                                                                                             |           0 |
| informes          | left | Resumen de compras                                                                  | `/custom/informes/src/informes/resumen_compras.php`                                                            |           0 |
| informes          | left | Compras por proveedor                                                               | `/custom/informes/src/informes/compras_proveedor.php`                                                          |           0 |
| informes          | left | Compras mensuales por proveedor                                                     | `/custom/informes/src/informes/compras_mensuales_proveedor.php`                                                |           0 |
| informes          | left | Comparativo de compras año vs año                                                   | `/custom/informes/src/informes/comparativo_compras_anual.php`                                                  |           0 |
| informes          | left | <i class="fa fa-book"></i> Contabilidad                                             | ``                                                                                                             |           0 |
| informes          | left | Libro auxiliar                                                                      | `/custom/informes/src/informes/libro_auxiliar.php`                                                             |           0 |
| informes          | left | Balance de prueba                                                                   | `/custom/informes/src/informes/balance_prueba.php`                                                             |           0 |
| informes          | left | Estado de resultados                                                                | `/custom/informes/src/informes/estado_resultados.php`                                                          |           0 |
| informes          | left | Situación financiera                                                                | `/custom/informes/src/informes/situacion_financiera.php`                                                       |           0 |
| informes          | left | Impuestos detallados (contable)                                                     | `/custom/informes/src/informes/impuestos_contables.php`                                                        |           0 |
| informes          | left | Certificado de retenciones                                                          | `/custom/informes/src/informes/certificado_retenciones.php`                                                    |           0 |
| informes          | left | Edades por cliente                                                                  | `/custom/informes/src/informes/edades_clientes.php`                                                            |           0 |
| informes          | left | Edades por proveedor                                                                | `/custom/informes/src/informes/edades_proveedores.php`                                                         |           0 |
| informes          | left | Depreciación de activos                                                             | `/custom/informes/src/informes/depreciacion_activos.php`                                                       |           0 |
| informes          | left | <i class="fa fa-folder-open"></i> Impuestos                                         | ``                                                                                                             |           0 |
| informes          | left | Borrador 350 Retención en la fuente                                                 | `/custom/informes/src/informes/borrador_formulario.php?f=350`                                                  |           0 |
| informes          | left | Borrador 300 IVA                                                                    | `/custom/informes/src/informes/borrador_formulario.php?f=300`                                                  |           0 |
| informes          | left | Borrador ReteICA                                                                    | `/custom/informes/src/informes/borrador_formulario.php?f=reteica`                                              |           0 |
| informes          | left | Borrador declaración ICA                                                            | `/custom/informes/src/informes/borrador_formulario.php?f=ica`                                                  |           0 |
| informes          | left | Configuración de formularios                                                        | `/custom/informes/src/informes/borrador_configuracion.php`                                                     |           0 |
| informes          | left | <i class="fa fa-folder-open"></i> Formatos Exógena                                  | ``                                                                                                             |           0 |
| informes          | left | Reporte exógena                                                                     | `/custom/informes/src/informes/exogena_reporte.php`                                                            |           0 |
| informes          | left | Configuración exógena                                                               | `/custom/informes/src/informes/exogena_configuracion.php`                                                      |           0 |
| informes          | left | <i class="fa fa-folder-open"></i> Auditoría                                         | ``                                                                                                             |           0 |
| informes          | left | Documentos                                                                          | `/custom/informes/src/informes/documentos.php`                                                                 |           0 |
| informes          | left | Plantillas contables por producto                                                   | `/custom/informes/src/informes/plantillas_contables_producto.php`                                              |           0 |
| informes          | left | <i class="fa fa-users"></i> Nómina                                                  | ``                                                                                                             |           0 |
| informes          | left | <i class="fa fa-balance-scale"></i> Anomalías contables                             | `/custom/informes/informe_dinamico.php?consulta=1`                                                             |           0 |
| informes          | left | <i class="fa fa-hand-holding-usd"></i> Comprobantes de Egreso – Cartera Proveedores | `/custom/informes/informe_dinamico.php?consulta=2`                                                             |           0 |
| informes          | left | <i class="fa fa-balance-scale"></i> Conciliación bancaria                           | `/custom/informes/informe_dinamico.php?consulta=3`                                                             |           0 |
| informes          | left | <i class="fa fa-tasks"></i> Entradas y salidas por conciliar                        | `/custom/informes/informe_dinamico.php?consulta=4`                                                             |           0 |
| informes          | left | <i class="fa fa-hand-holding-usd"></i> Egresos: Medios de Pago                      | `/custom/informes/informe_dinamico.php?consulta=5`                                                             |           0 |
| informes          | left | <i class="fa fa-boxes"></i> Movimientos diarios                                     | `/custom/informes/informe_dinamico.php?consulta=6`                                                             |           0 |
| informes          | left | <i class="fa fa-user-clock"></i> Resumen por empleado                               | `/custom/informes/informe_dinamico.php?consulta=7`                                                             |           0 |
| informes          | left | <i class="fa fa-hand-holding-usd"></i> Recibos de Caja: Medios de Pago              | `/custom/informes/informe_dinamico.php?consulta=8`                                                             |           0 |
| informes          | left | <i class="fa fa-hand-holding-usd"></i> Reporte de relación de ventas y cobros       | `/custom/informes/informe_dinamico.php?consulta=9`                                                             |           0 |
| informes          | left | <i class="fa fa-hand-holding-usd"></i> Resumen de ventas                            | `/custom/informes/informe_dinamico.php?consulta=10`                                                            |           0 |
| integros          | top  | Movimientos del Sistema                                                             | `/integros/src/movimientos/movimientos_sistema.php?mainmenu=movimientos`                                       |           1 |
| integros          | top  | ModuleIntegrosName                                                                  | `/integros/src/activosFijos/activosfijos_list.php?action=activosFijos`                                         |           0 |
| integros          | left | Generador de pagos                                                                  | `/custom/integros/src/bancos/pagosBancarios_list.php?action=listLotes`                                         |           0 |
| integros          | left | Generar archivo de pagos                                                            | `/custom/integros/src/bancos/pagosBancarios_list.php?action=listLotes`                                         |           0 |
| integros          | left | Provisionales eliminadas                                                            | `/integros/src/facturas/provisionales_eliminadas.php`                                                          |           0 |
| integros          | left | Cargar facturas                                                                     | `/integros/src/cargarFacturas/cargar_facturas.php`                                                             |           0 |
| integros          | left | No contabilizadas                                                                   | `/integros/src/facturas/facturas_no_contabilizadas.php`                                                        |           0 |
| integros          | 0    | Pendientes (Productos)                                                              | `/integros/src/ordenes/venta/productos_pendientes.php`                                                         |           1 |
| integros          | 0    | PreOrdenes Generar Compra                                                           | `/integros/src/ordenes/venta/clientes_pendientes.php`                                                          |           1 |
| integros          | 0    | Listado pre ordenes                                                                 | `/integros/src/preordenes/clientes/orderList.php`                                                              |           2 |
| integros          | 0    | PreOrdenes - Generar Venta                                                          | `/integros/src/preordenes/clientes/resumen.php`                                                                |           1 |
| integros          | left | Compras Sugeridas                                                                   | `/custom/integros/src/commande/comprasSugeridas.php`                                                           |           0 |
| integros          | left | Auditoría                                                                           | `/custom/integros/src/auditoria/auditoria.php?mainmenu=home&leftmenu=integros_auditoria`                       |           0 |
| integros          | left | Asistente                                                                           | `/custom/integros/src/asistente/asistente_historial.php?mainmenu=home&leftmenu=integros_asistente_ia`          |           0 |
| integros          | left | Mesa de ayuda                                                                       | `/custom/integros/src/mesaayuda/mesa_ayuda.php?mainmenu=home&leftmenu=mesaayuda`                               |           0 |
| integros          | left | Mesa de ayuda                                                                       | `/custom/integros/src/mesaayuda/mesa_ayuda.php?mainmenu=home&leftmenu=setup`                                   |           0 |
| integros          | left | <i class="fa fa-cube"></i> ACTIVOS FIJOS                                            | `/custom/integros/src/activosFijos/activosfijos_list.php?action=activosFijos`                                  |           0 |
| integros          | left | Activos Fijos                                                                       | `/custom/integros/src/activosFijos/activosfijos_list.php?action=activosFijos`                                  |           0 |
| integros          | left | - Inmuebles                                                                         | `/custom/integros/src/activosFijos/activosfijos_list.php?action=activosFijosInmuebles`                         |           0 |
| integros          | left | - Vehiculos                                                                         | `/custom/integros/src/activosFijos/activosfijos_list.php?action=activosFijosVehiculos`                         |           0 |
| integros          | left | - Polizas                                                                           | `/custom/integros/src/activosFijos/activosfijos_list.php?action=activosFijosPolizas`                           |           0 |
| integros          | left | <i class="fa fa-cog"></i> CONFIGURACIÓN                                             | `/custom/integros/src/configuracion/integros_global_conf.php`                                                  |           3 |
| integros          | left | General                                                                             | `/custom/integros/src/configuracion/integros_global_conf.php`                                                  |           3 |
| integros          | left | Información tributaria                                                              | `/custom/integros/src/configuracion/integros_global_conf_tributaria.php`                                       |           2 |
| integros          | left | Plantillas                                                                          | `/custom/integros/src/configuracion/plantillas_conf.php`                                                       |           1 |
| integros          | left | PUC                                                                                 | `/custom/integros/src/configuracion/puc_conf.php`                                                              |           1 |
| integros          | left | Bloqueos                                                                            | `/custom/integros/src/configuracion/bloqueos_conf.php`                                                         |           1 |
| integros          | left | <i class="fa fa-donate"></i> CONTABILIDAD                                           | `/custom/integros/src/contabilidad/contabilidad_list.php?action=registrosContables&listado=unitario`           |           0 |
| integros          | left | Registros contables                                                                 | `/custom/integros/src/contabilidad/contabilidad_list.php?action=registrosContables&listado=unitario`           |           0 |
| integros          | left | Notas                                                                               | `/custom/integros/src/contabilidad/contabilidad_list.php?action=notas`                                         |           0 |
| integros          | left | Comprobantes egresos                                                                | `/custom/integros/src/contabilidad/contabilidad_list.php?action=egresos`                                       |           0 |
| integros          | left | Recibos de caja                                                                     | `/custom/integros/src/contabilidad/contabilidad_list.php?action=recibosCaja`                                   |           0 |
| integros          | left | Cierre fiscal                                                                       | `/custom/integros/src/contabilidad/cierreFiscal.php`                                                           |           0 |
| integros          | left | Retenciones que me practicaron                                                      | `/custom/integros/src/contabilidad/retencionesRecibidas.php`                                                   |           0 |
| integros          | left | <i class="fa fa-paper-plane"></i> DIAN                                              | `/custom/integros/src/dian/documentos_electronicos.php`                                                        |           1 |
| integros          | left | Documentos Electrónicos                                                             | `/custom/integros/src/dian/documentos_electronicos.php`                                                        |           1 |
| integros          | left | Plan de envío                                                                       | `/custom/integros/src/dian/plan_envio.php`                                                                     |           1 |
| integros          | left | <i class="fa fa-shopping-cart"></i> PREÓRDENES WEB                                  | `/custom/integros/src/preordenes/clientes/orderList.php`                                                       |           2 |
| integros          | left | Listado de preórdenes                                                               | `/custom/integros/src/preordenes/clientes/orderList.php`                                                       |           2 |
| integros          | left | Generar venta                                                                       | `/custom/integros/src/preordenes/clientes/resumen.php`                                                         |           1 |
| integros          | left | Resumen de pendientes                                                               | `/integros/src/movimientos/movimientos_sistema.php?mainmenu=movimientos&leftmenu=movimientos_resumen`          |           1 |
| integros          | left | Verificador de precios                                                              | `/integros/src/precios/verificador_precios.php`                                                                |           0 |
| integros          | 0    | Promociones                                                                         | `/integros/src/promociones/list_promociones.php`                                                               |          26 |
| integros          | left | Toma física                                                                         | `/integros/src/almacenes/tomaFisica.php`                                                                       |           2 |
| integros          | left | Historial de Toma Física                                                            | `/integros/src/almacenes/tomaFisicaHistorial.php`                                                              |           1 |
| integros          | left | Traslado interno                                                                    | `/integros/src/almacenes/trasladoInterno.php`                                                                  |           1 |
| integros          | left | Historial de Traslados                                                              | `/integros/src/almacenes/trasladoInternoHistorial.php`                                                         |           0 |
| integros          | left | Devoluciones                                                                        | `/custom/integros/src/devoluciones/list.php`                                                                   |           0 |
| integros          | left | Listado                                                                             | `/custom/integros/src/devoluciones/list.php`                                                                   |           0 |
| integrosecommerce | left | Tienda en línea                                                                     | `/integrosecommerce/productos.php`                                                                             |           0 |
| integrosecommerce | left | Productos a sincronizar                                                             | `/integrosecommerce/productos.php`                                                                             |           0 |
| integrosecommerce | left | Clientes                                                                            | `/integrosecommerce/clientes.php`                                                                              |           0 |
| integrosecommerce | left | Promociones                                                                         | `/integrosecommerce/promociones.php`                                                                           |           0 |
| integrosecommerce | left | Categorías de la tienda                                                             | `/integrosecommerce/admin/categorias.php`                                                                      |           0 |
| integrosewm       | left | Bodega                                                                              | `/integrosewm/src/pasillos/pasillosform.php`                                                                   |           0 |
| integrosewm       | left | Informe existencias                                                                 | `integrosewm/src/bodega/listado_existencias.php`                                                               |           0 |
| integrosewm       | left | Inventario                                                                          | `integrosewm/src/inventario/listado_inventarios.php`                                                           |           0 |
| integrosewm       | left | Movimientos                                                                         | `integrosewm/src/movimientos/listado_movimientos.php`                                                          |           0 |
| integrosewm       | left | Recepciones                                                                         | `integrosewm/src/bodega/listado_recepciones.php`                                                               |           0 |
| integrosewm       | left | Almacenados                                                                         | `integrosewm/src/bodega/listado_almacenados.php`                                                               |           0 |
| integrosewm       | left | Salidas                                                                             | `integrosewm/src/bodega/listado_salidas.php`                                                                   |           0 |
| integrosewm       | left | Remisiones Entrada                                                                  | `integrosewm/src/remisionesFourn/listado_remisiones.php`                                                       |           1 |
| integrosewm       | left | Remisiones Salida                                                                   | `integrosewm/src/remisiones/listado_remisiones.php`                                                            |           0 |
| integrosewm       | left | Cargar remisiones                                                                   | `integrosewm/src/bodega/cargar_remisiones.php`                                                                 |           0 |
| integrospos       | top  | Integros POS                                                                        | `/integrospos/backend/liste.php`                                                                               |           0 |
| integrospos       | left | <i class="fas fa-file-invoice-dollar"></i> FACTURAS                                 | `/integrospos/backend/facturas/list_facturasClientesAG2.php`                                                   |           2 |
| integrospos       | left | <i class="fas fa-exchange-alt"></i> APERTURAS Y CIERRES                             | `/integrospos/backend/cierres/cierres.php`                                                                     |           2 |
| integrospos       | left | <i class="fas fa-motorcycle"></i> DOMICILIOS                                        | `/integrospos/class/domicilios.php`                                                                            |           0 |
| integrospos       | left | <i class="fas fa-map-marked-alt"></i> DOMICILIOS ASIGNADOS                          | `/integrospos/class/domicilios.php?asignados=1`                                                                |           0 |
| integrospos       | left | <i class="fas fa-gift"></i> REDIMIR PUNTOS                                          | `/integrospos/backend/fidelizacion/puntos_fidelizacion.php`                                                    |           0 |
| integrospos       | left | <i class="fas fa-gifts"></i> PRODUCTOS REDIMIDOS                                    | `/integrospos/backend/fidelizacion/productos_redimidos.php`                                                    |           0 |
| integrospos       | left | <i class="fas fa-barcode"></i> CODIGOS OPERATIVOS CALCULADOS                        | `/integrospos/backend/codigosoperativos/codigos_operativos.php`                                                |           0 |
| integrospos       | left | <i class="fas fa-desktop"></i> VENTAS POR TERMINAL                                  | `/integrospos/class/listadoVentas.php`                                                                         |           0 |
| integrospos       | left | <i class="fa fa-user-check"></i> ACTIVIDAD DE USUARIOS                              | `/integrospos/backend/actividad/actividadUsuarios.php`                                                         |           4 |
| integrospos       | left | <i class="fa fa-trophy"></i> SORTEOS                                                | `/integrospos/class/listadoSorteos.php`                                                                        |           0 |
| integrospos       | left | <i class="fa fa-hand-holding-usd"></i> ENTRADAS SALIDAS                             | `/integrospos/class/listadoEntradasSalidas.php`                                                                |           0 |
| integrospos       | left | <i class="fa fa-percent"></i> DESCUENTOS POS                                        | `/integrospos/class/descuentosPos.php`                                                                         |           0 |
| integrospos       | left | <i class="fa fa-user-check"></i> TRANSACCIONES DATAFONO                             | `/integrospos/backend/facturas/logTransacciones.php`                                                           |           1 |
| integrospos       | left | <i class="fa fa-signal integrospos-connecting-icon"></i> EN LINEA                   | `/integrospos/backend/enLinea/enLinea.php`                                                                     |           1 |
| integrospos       | left | <i class="fa fa-print"></i> IMPRESIÓN DE ETIQUETAS                                  | `/integrospos/class/impresionEtiquetas.php`                                                                    |           1 |
| integrospos       | left | <i class="fa fa-tags"></i> PLANTILLA DE ETIQUETAS                                   | `/integrospos/backend/etiquetas/test_client.php`                                                               |           2 |
| integrospos       | left | <i class="fa fa-sync"></i> SINCRONIZACION POS                                       | `/integrospos/backend/sincronizacion/index.php`                                                                |           3 |
| integrospos       | left | <i class="fa fa-sync"></i> TICKET DE IMPRESION                                      | `/integrospos/backend/ticket/index.php`                                                                        |           3 |
| integrostime      | top  | Control Tiempo                                                                      | `/integrostime/index.php`                                                                                      |           3 |
| integrostime      | left | Mi Jornada                                                                          | `/integrostime/index.php`                                                                                      |           3 |
| integrostime      | left | Registros                                                                           | `/integrostime/registros_list.php`                                                                             |           2 |
| integrostime      | left | Estado de Horarios                                                                  | `/integrostime/horarios_list.php`                                                                              |           0 |
| integrostime      | left | Alertas Incumplimiento                                                              | `/integrostime/alertas_list.php`                                                                               |           0 |
| integrostime      | left | Lector Biométrico                                                                   | `/integrostime/dispositivo_list.php`                                                                           |           1 |
| nomina            | top  | Nómina                                                                              | `/nomina/liquidador_list.php`                                                                                  |           0 |
| nomina            | left | Listado de Nómina                                                                   | `/nomina/liquidador_list.php`                                                                                  |           0 |
| nomina            | left | Listado de Novedades                                                                | `/nomina/inasistencias_list.php`                                                                               |           0 |
| nomina            | left | Provisiones de Nómina                                                               | `/nomina/provisiones_list.php`                                                                                 |           0 |
| nomina            | left | Historial de Acciones                                                               | `/nomina/logs_list.php`                                                                                        |           0 |
| nomina            | left | Liquidar Vacaciones                                                                 | `/nomina/vacaciones_card.php`                                                                                  |           0 |
| nomina            | left | Liquidar Cesantías                                                                  | `nomina/cesantias_card.php`                                                                                    |           0 |
| nomina            | left | Liquidar Prima                                                                      | `/nomina/prima_card.php`                                                                                       |           0 |
| nomina            | left | Registrar Novedades                                                                 | `/nomina/inasistencias_registro.php`                                                                           |           0 |
| nomina            | left | <i class="fas fa-users-cog"></i> Configuraciones                                    | `/nomina/configuracion.php`                                                                                    |           0 |
| nomina            | left | <i class="fas fa-business-time"></i> Turnos                                         | `/nomina/turnos.php`                                                                                           |           0 |
| nomina            | left | <i class="fas fa-hourglass-half"></i> Horas extra pendientes                        | `/nomina/horas_extra.php`                                                                                      |           0 |
| precios           | left | Precios                                                                             | `/custom/precios/src/configuracion/conf_precios.php?`                                                          |           2 |

## Catálogo completo de páginas sin uso, por módulo

<details><summary>Inicio y administración (`GENERAL`): 193 páginas</summary>

- `cp.php`
- `cpOld.php`
- `document.php`
- `filefunc.inc.php`
- `main.inc.php`
- `master.inc.php`
- `version.inc.php`
- `waf.inc.php`
- `admin/accounting.php`
- `admin/agenda.php`
- `admin/agenda_extrafields.php`
- `admin/agenda_extsites.php`
- `admin/agenda_other.php`
- `admin/agenda_reminder.php`
- `admin/agenda_xcal.php`
- `admin/bank.php`
- `admin/bank_extrafields.php`
- `admin/bank_payments_extrafields.php`
- `admin/bank_various_payment_extrafields.php`
- `admin/bankline_extrafields.php`
- `admin/barcode.php`
- `admin/bom.php`
- `admin/bom_extrafields.php`
- `admin/bomline_extrafields.php`
- `admin/boxes.php`
- `admin/chequereceipts.php`
- `admin/clicktodial.php`
- `admin/company_socialnetworks.php`
- `admin/compta.php`
- `admin/contract.php`
- `admin/dav.php`
- `admin/debugbar.php`
- `admin/defaultvalues.php`
- `admin/delais.php`
- `admin/delivery.php`
- `admin/delivery_extrafields.php`
- `admin/deliverydet_extrafields.php`
- `admin/dict.php`
- `admin/ecm.php`
- `admin/ecm_directories_extrafields.php`
- `admin/ecm_files_extrafields.php`
- `admin/emailcollector_card.php`
- `admin/emailcollector_list.php`
- `admin/eventorganization.php`
- `admin/eventorganization_confbooth_extrafields.php`
- `admin/eventorganization_confboothattendee_extrafields.php`
- `admin/eventorganization_public.php`
- `admin/events.php`
- `admin/expedition.php`
- `admin/expedition_extrafields.php`
- `admin/expeditiondet_extrafields.php`
- `admin/expensereport.php`
- `admin/expensereport_extrafields.php`
- `admin/expensereport_ik.php`
- `admin/expensereport_rules.php`
- `admin/export.php`
- `admin/external_rss.php`
- `admin/fckeditor.php`
- `admin/fediverse.php`
- `admin/fichinter.php`
- `admin/fichinter_xcal.php`
- `admin/geoipmaxmind.php`
- `admin/holiday.php`
- `admin/holiday_extrafields.php`
- `admin/hrm.php`
- `admin/ihm.php`
- `admin/import.php`
- `admin/invoice.php`
- `admin/invoice_situation.php`
- `admin/knowledgemanagement.php`
- `admin/knowledgerecord_extrafields.php`
- `admin/ldap.php`
- `admin/ldap_contacts.php`
- `admin/ldap_groups.php`
- `admin/ldap_members.php`
- `admin/ldap_members_types.php`
- `admin/ldap_users.php`
- `admin/limits.php`
- `admin/loan.php`
- `admin/mailing.php`
- `admin/mailman.php`
- `admin/mails.php`
- `admin/mails_emailing.php`
- `admin/mails_ingoing.php`
- `admin/mails_passwordreset.php`
- `admin/mails_senderprofile_list.php`
- `admin/mails_templates.php`
- `admin/mails_ticket.php`
- `admin/menus.php`
- `admin/menus/edit.php`
- `admin/menus/index.php`
- `admin/modulehelp.php`
- `admin/mrp.php`
- `admin/mrp_extrafields.php`
- `admin/mrp_production_extrafields.php`
- `admin/multicurrency.php`
- `admin/notification.php`
- `admin/oauth.php`
- `admin/oauthlogintokens.php`
- `admin/openid_connect.php`
- `admin/openinghours.php`
- `admin/order.php`
- `admin/order_extrafields.php`
- `admin/orderdet_extrafields.php`
- `admin/payment.php`
- `admin/paymentbybanktransfer.php`
- `admin/pdf.php`
- `admin/pdf_other.php`
- `admin/perms.php`
- `admin/prelevement.php`
- `admin/propal.php`
- `admin/proxy.php`
- `admin/receiptprinter.php`
- `admin/reception_extrafields.php`
- `admin/reception_setup.php`
- `admin/receptiondet_batch_extrafields.php`
- `admin/resource.php`
- `admin/resource_extrafields.php`
- `admin/security.php`
- `admin/security_captcha.php`
- `admin/security_file.php`
- `admin/security_headers_http.php`
- `admin/security_other.php`
- `admin/sms.php`
- `admin/spip.php`
- `admin/stock.php`
- `admin/stocktransfer.php`
- `admin/subcontractors.php`
- `admin/subtotals.php`
- `admin/syslog.php`
- `admin/system/about.php`
- `admin/system/browser.php`
- `admin/system/constall.php`
- `admin/system/database-tables.php`
- `admin/system/database.php`
- `admin/system/dbtable.php`
- `admin/system/dolibarr.php`
- `admin/system/modules.php`
- `admin/system/os.php`
- `admin/system/perf.php`
- `admin/system/phpinfo.php`
- `admin/system/security.php`
- `admin/system/web.php`
- `admin/system/xcache.php`
- `admin/system/xdebug.php`
- `admin/taxes.php`
- `admin/ticket.php`
- `admin/ticket_extrafields.php`
- `admin/ticket_public.php`
- `admin/tools/dolibarr_export.php`
- `admin/tools/dolibarr_import.php`
- `admin/tools/export.php`
- `admin/tools/export_files.php`
- `admin/tools/listevents.php`
- `admin/tools/listsessions.php`
- `admin/tools/purge.php`
- `admin/tools/ui/components/badges.php`
- `admin/tools/ui/components/buttons.php`
- `admin/tools/ui/components/event-message.php`
- `admin/tools/ui/components/icons.php`
- `admin/tools/ui/components/index.php`
- `admin/tools/ui/components/inputs.php`
- `admin/tools/ui/components/progress-bars.php`
- `admin/tools/ui/components/test_arrays.php`
- `admin/tools/ui/components/test_buttons.php`
- `admin/tools/ui/components/test_forms.php`
- `admin/tools/ui/content/freeze-tooltip.php`
- `admin/tools/ui/content/index.php`
- `admin/tools/ui/content/input-feedback.php`
- `admin/tools/ui/content/intuitive-table-row-select.php`
- `admin/tools/ui/content/tables.php`
- `admin/tools/ui/content/titles.php`
- `admin/tools/ui/dolibarr-context/inc_seteventmessage.php`
- `admin/tools/ui/dolibarr-context/index.php`
- `admin/tools/ui/dolibarr-context/knows-hooks.php`
- `admin/tools/ui/dolibarr-context/langs-tool.php`
- `admin/tools/ui/experimental/index.php`
- `admin/tools/ui/experimental/tooltip-themes/index.php`
- `admin/tools/ui/index.php`
- `admin/tools/ui/resources/contributing.php`
- `admin/tools/ui/resources/index.php`
- `admin/tools/ui/template/documentation_page.php`
- `admin/tools/update.php`
- `admin/translation.php`
- `admin/triggers.php`
- `admin/user.php`
- `admin/usergroup.php`
- `admin/webhook.php`
- `admin/website.php`
- `admin/website_options.php`
- `admin/workflow.php`
- `admin/workstation.php`
- `admin/workstation_extrafields.php`

</details>

<details><summary>integrospos (`INTEGROSPOS`): 138 páginas</summary>

- `custom/integrospos/admin/about.php`
- `custom/integrospos/admin/cajas.php`
- `custom/integrospos/admin/carruselPos.php`
- `custom/integrospos/admin/comisionMetodo.php`
- `custom/integrospos/admin/comisiones.php`
- `custom/integrospos/admin/domicilios.php`
- `custom/integrospos/admin/setup.php`
- `custom/integrospos/admin/turnosPos.php`
- `custom/integrospos/backend/cierres/newCierre.php`
- `custom/integrospos/backend/cierres/recuperarCaja.php`
- `custom/integrospos/backend/codigosoperativos/codigos_operativos.php`
- `custom/integrospos/backend/etiquetas/configuracion.php`
- `custom/integrospos/backend/etiquetas/imprimir_etiqueta.php`
- `custom/integrospos/backend/etiquetas/print_labels.php`
- `custom/integrospos/backend/fidelizacion/productos_redimidos.php`
- `custom/integrospos/backend/fidelizacion/puntos_fidelizacion.php`
- `custom/integrospos/backend/liste.php`
- `custom/integrospos/backend/listefac.php`
- `custom/integrospos/backend/numerotation/numerotation_closecash/mod_closecash_fideua.php`
- `custom/integrospos/backend/numerotation/numerotation_closecash/modules_closecash.php`
- `custom/integrospos/backend/pos.lib.php`
- `custom/integrospos/backend/probarPosDeb.php`
- `custom/integrospos/backend/probarWss.php`
- `custom/integrospos/backend/setPosConfig.php`
- `custom/integrospos/backend/sincronizacion/solicitarTirilla.php`
- `custom/integrospos/backend/sincronizacion/syncConfig.php`
- `custom/integrospos/backend/terminal/cash.php`
- `custom/integrospos/backend/ticket/ticket_ia.php`
- `custom/integrospos/integrosposindex.php`
- `custom/integrospos/login.php`
- `custom/integrospos/nota.php`
- `custom/integrospos/ordencompra/_dhl_respuesta_awb.php`
- `custom/integrospos/ordencompra/_tmp_busca.php`
- `custom/integrospos/ordencompra/admin/about.php`
- `custom/integrospos/ordencompra/admin/dhl_config.php`
- `custom/integrospos/ordencompra/admin/myobject_extrafields.php`
- `custom/integrospos/ordencompra/admin/setup.php`
- `custom/integrospos/ordencompra/bitacoras/bitacoras.php`
- `custom/integrospos/ordencompra/bitacoras/template.php`
- `custom/integrospos/ordencompra/dhl_actualizar_contacto.php`
- `custom/integrospos/ordencompra/dhl_buscar_ciudades.php`
- `custom/integrospos/ordencompra/dhl_buscar_contactos.php`
- `custom/integrospos/ordencompra/dhl_buscar_contactos_guardados.php`
- `custom/integrospos/ordencompra/dhl_buscar_historial.php`
- `custom/integrospos/ordencompra/dhl_buscar_recolecciones.php`
- `custom/integrospos/ordencompra/dhl_buscar_societes.php`
- `custom/integrospos/ordencompra/dhl_cancelar_ame.php`
- `custom/integrospos/ordencompra/dhl_cancelar_guia.php`
- `custom/integrospos/ordencompra/dhl_cargar_empresa_datos.php`
- `custom/integrospos/ordencompra/dhl_cotizar.php`
- `custom/integrospos/ordencompra/dhl_crear_contacto.php`
- `custom/integrospos/ordencompra/dhl_eliminar_guia.php`
- `custom/integrospos/ordencompra/dhl_errores_log.php`
- `custom/integrospos/ordencompra/dhl_generar_ame.php`
- `custom/integrospos/ordencompra/dhl_generar_guia.php`
- `custom/integrospos/ordencompra/dhl_guardar_empresa_datos.php`
- `custom/integrospos/ordencompra/dhl_guardar_temporal.php`
- `custom/integrospos/ordencompra/dhl_rastrear_guia.php`
- `custom/integrospos/ordencompra/dhl_ver_pdf_guia.php`
- `custom/integrospos/ordencompra/dhl_verificar_cancelacion.php`
- `custom/integrospos/ordencompra/ensambles.php`
- `custom/integrospos/ordencompra/fix_email_logistica.php`
- `custom/integrospos/ordencompra/generar_excel_recoleccion.php`
- `custom/integrospos/ordencompra/imagenes_diarias.php`
- `custom/integrospos/ordencompra/install_dhl_const.php`
- `custom/integrospos/ordencompra/liquidacion_card.php`
- `custom/integrospos/ordencompra/liquidacion_cards.php`
- `custom/integrospos/ordencompra/listado_logistica_envios.php`
- `custom/integrospos/ordencompra/listado_logistica_pendientes.php`
- `custom/integrospos/ordencompra/migration_costos_adicionales.php`
- `custom/integrospos/ordencompra/orden_agenda.php`
- `custom/integrospos/ordencompra/orden_card.php`
- `custom/integrospos/ordencompra/orden_card_respaldo.php`
- `custom/integrospos/ordencompra/orden_costos_card.php`
- `custom/integrospos/ordencompra/orden_desembolso_detalle_card.php`
- `custom/integrospos/ordencompra/orden_diligencia.php`
- `custom/integrospos/ordencompra/orden_diligencia_appi.php`
- `custom/integrospos/ordencompra/orden_document.php`
- `custom/integrospos/ordencompra/orden_list.php`
- `custom/integrospos/ordencompra/orden_listAg.php`
- `custom/integrospos/ordencompra/orden_list_costos.php`
- `custom/integrospos/ordencompra/orden_list_costosAg.php`
- `custom/integrospos/ordencompra/orden_list_tipo_pagos.php`
- `custom/integrospos/ordencompra/orden_note.php`
- `custom/integrospos/ordencompra/orden_pagos_card.php`
- `custom/integrospos/ordencompra/orden_recoleccion_card.php`
- `custom/integrospos/ordencompra/orden_reporteGuiasAg.php`
- `custom/integrospos/ordencompra/ordencompra_seguimiento.php`
- `custom/integrospos/ordencompra/ordencompra_seguimientoFortest.php`
- `custom/integrospos/ordencompra/ordencompra_seguimiento_interno.php`
- `custom/integrospos/ordencompra/ordencompra_seguimiento_interno.twig.php`
- `custom/integrospos/ordencompra/ordencompraindex.php`
- `custom/integrospos/ordencompra/order_list_approved.php`
- `custom/integrospos/ordencompra/order_list_approvedAg.php`
- `custom/integrospos/ordencompra/order_list_pendiente_desembolso.php`
- `custom/integrospos/ordencompra/order_list_pendiente_desembolsoAg.php`
- `custom/integrospos/ordencompra/order_list_pendiente_desembolso_movimientos.php`
- `custom/integrospos/ordencompra/order_list_pendiente_desembolso_movimientosAg.php`
- `custom/integrospos/ordencompra/order_list_pendiente_liquidacion.php`
- `custom/integrospos/ordencompra/order_list_pendiente_liquidacionAg.php`
- `custom/integrospos/ordencompra/order_list_pendiente_liquidacion_tdAg.php`
- `custom/integrospos/ordencompra/order_list_pendiente_pago.php`
- `custom/integrospos/ordencompra/order_list_pendiente_pagoAg.php`
- `custom/integrospos/ordencompra/remisiones.php`
- `custom/integrospos/ordencompra/save_file.php`
- `custom/integrospos/ordencompra/terceros.test.php`
- `custom/integrospos/ordencompra/test.php`
- `custom/integrospos/ordencompra/tmp_seed_birthdays.php`
- `custom/integrospos/ordencompra/tmp_seed_diligencias.php`
- `custom/integrospos/ordencompra/transportadora_crud.php`
- `custom/integrospos/services/wss_broadcast.services.php`
- `custom/integrospos/templates_cache/05/05034a21c55810746fa8156c2b16438e.php`
- `custom/integrospos/templates_cache/14/143cce35708e59202e0885ba8395c8de.php`
- `custom/integrospos/templates_cache/1f/1f4c6c82444e4939e15232290681b95c.php`
- `custom/integrospos/templates_cache/20/207ce6cc6b3771233cec61533bb29e85.php`
- `custom/integrospos/templates_cache/28/2883039c50757e03e38c733feb778e69.php`
- `custom/integrospos/templates_cache/28/28eb800e3517ce75854c3acb510ae172.php`
- `custom/integrospos/templates_cache/2b/2bbaa91628b72477ae9ff64b0ca735e4.php`
- `custom/integrospos/templates_cache/2f/2f9c8bdd2ba295d1726c3ba1fc5bf961.php`
- `custom/integrospos/templates_cache/30/306e457d2042b225a0cb1af225bfdf36.php`
- `custom/integrospos/templates_cache/3b/3b21d995e53442f30c35203007d3d137.php`
- `custom/integrospos/templates_cache/3c/3c7c62f3ed70c20de33c09d481ccd9f3.php`
- `custom/integrospos/templates_cache/49/4927cc887aef1de05b3d295cec6e37f2.php`
- `custom/integrospos/templates_cache/4a/4a670aa3f4d35c93145734410438b5f3.php`
- `custom/integrospos/templates_cache/54/546c96b064b90775349cfd096a132b2f.php`
- `custom/integrospos/templates_cache/66/66f79c9fb633909a7a857ccd331cf94b.php`
- `custom/integrospos/templates_cache/7b/7b5aae7e91fbf542b4c1c5ab8191a8ac.php`
- `custom/integrospos/templates_cache/7c/7c27c7a38d76246b2ceaaafef2535f3e.php`
- `custom/integrospos/templates_cache/83/83db0e7fec329a05b8ff40749f216925.php`
- `custom/integrospos/templates_cache/8a/8a5844220db5d87df26b6d318d38dbf2.php`
- `custom/integrospos/templates_cache/91/9165aa5c620bd7ec828e74ef8e701102.php`
- `custom/integrospos/templates_cache/98/984a720b1a615d13d38d565ba47ddae2.php`
- `custom/integrospos/templates_cache/9b/9bc89b9cb754e51c94e5ffe32cb51dda.php`
- `custom/integrospos/templates_cache/a5/a5ef6ac623a4c80201107c853275fb33.php`
- `custom/integrospos/templates_cache/a9/a9bd28dc37f72f94bb178821211805f6.php`
- `custom/integrospos/templates_cache/b1/b1cdcf7698ae9fd0a4119b3fd8cbdf96.php`
- `custom/integrospos/templates_cache/bc/bc75be6e1ccbc0d76f039e73176e6542.php`
- `custom/integrospos/templates_cache/fd/fdaa4db43405460a1930b941f4ab771e.php`

</details>

<details><summary>Productos y servicios (`PRODUCT`): 41 páginas</summary>

- `product/admin/dynamic_prices.php`
- `product/admin/inventory_extrafields.php`
- `product/admin/price_rules.php`
- `product/admin/product.php`
- `product/admin/product_customer_extrafields.php`
- `product/admin/product_extrafields.php`
- `product/admin/product_lang_extrafields.php`
- `product/admin/product_lot.php`
- `product/admin/product_lot_extrafields.php`
- `product/admin/product_price_extrafields.php`
- `product/admin/product_supplier_extrafields.php`
- `product/admin/product_tools.php`
- `product/admin/stock_extrafields.php`
- `product/admin/stock_mouvement_extrafields.php`
- `product/agenda.php`
- `product/canvas/product/actions_card_product.class.php`
- `product/canvas/service/actions_card_service.class.php`
- `product/composition/card.php`
- `product/contact.php`
- `product/dynamic_price/editor.php`
- `product/index.php`
- `product/messaging.php`
- `product/note.php`
- `product/price_suppliers.php`
- `product/reassort.php`
- `product/reassortlot.php`
- `product/stats/bom.php`
- `product/stats/commande.php`
- `product/stats/commande_fournisseur.php`
- `product/stats/contrat.php`
- `product/stats/expedition.php`
- `product/stats/facture.php`
- `product/stats/facture_fournisseur.php`
- `product/stats/facturerec.php`
- `product/stats/index.php`
- `product/stats/mo.php`
- `product/stats/popuprop.php`
- `product/stats/propal.php`
- `product/stats/reception.php`
- `product/stats/supplier_proposal.php`
- `product/traduction.php`

</details>

<details><summary>Usuarios y grupos (`USER`): 19 páginas</summary>

- `user/admin/group_extrafields.php`
- `user/admin/user_extrafields.php`
- `user/agenda_extsites.php`
- `user/api_token/card.php`
- `user/api_token/list.php`
- `user/bank.php`
- `user/clicktodial.php`
- `user/credentials.php`
- `user/document.php`
- `user/group/ldap.php`
- `user/hierarchy.php`
- `user/ldap.php`
- `user/messaging.php`
- `user/note.php`
- `user/notify/card.php`
- `user/param_ihm.php`
- `user/passwordforgotten.php`
- `user/vcard.php`
- `user/virtualcard.php`

</details>

<details><summary>integros (`INTEGROS`): 242 páginas</summary>

- `custom/integros/admin/about.php`
- `custom/integros/admin/activosfijos_extrafields.php`
- `custom/integros/admin/activosfijosinmuebles_extrafields.php`
- `custom/integros/admin/activosfijosvehiculos_extrafields.php`
- `custom/integros/admin/contabilidad.php`
- `custom/integros/admin/fletes.php`
- `custom/integros/admin/formatos.php`
- `custom/integros/admin/licencias.php`
- `custom/integros/admin/polizas_extrafields.php`
- `custom/integros/admin/series_config.php`
- `custom/integros/admin/setup.php`
- `custom/integros/admin/stock.php`
- `custom/integros/admin/tabulacion.php`
- `custom/integros/ayuda/documentos_electronicos.php`
- `custom/integros/ayuda/facturas_no_contabilizadas.php`
- `custom/integros/ayuda/promociones.php`
- `custom/integros/ayuda/verificador_precios.php`
- `custom/integros/bank/card.php`
- `custom/integros/bank/line.php`
- `custom/integros/bom/bom_card.php`
- `custom/integros/comm/card.php`
- `custom/integros/comm/multiprix.php`
- `custom/integros/comm/remise.php`
- `custom/integros/comm/remx.php`
- `custom/integros/composer-setup.php`
- `custom/integros/contact/card.php`
- `custom/integros/dol_wa_api_dian/creditNoteIndex.php`
- `custom/integros/dol_wa_api_dian/index.php`
- `custom/integros/dol_wa_api_dian/invoicevalidations.php`
- `custom/integros/dol_wa_api_dian/traits/companytrait.php`
- `custom/integros/dol_wa_api_dian/traits/creditnotetrait.php`
- `custom/integros/dol_wa_api_dian/traits/customertrait.php`
- `custom/integros/dol_wa_api_dian/traits/invoicetrait.php`
- `custom/integros/facture/auditoria.php`
- `custom/integros/facture/card.php`
- `custom/integros/facture/paiement copy.php`
- `custom/integros/facture/paiement.php`
- `custom/integros/fourn/card.php`
- `custom/integros/fourn/card2.php`
- `custom/integros/fourn/commande/card.php`
- `custom/integros/fourn/commande/dispatch.php`
- `custom/integros/fourn/commande/list.php`
- `custom/integros/fourn/paiement.php`
- `custom/integros/integrosindex.php`
- `custom/integros/nota.php`
- `custom/integros/product/agenda.php`
- `custom/integros/product/card.php`
- `custom/integros/product/packs.php`
- `custom/integros/product/stock/card.php`
- `custom/integros/public/aprobar_cotizacion.php`
- `custom/integros/services/asientos_contables.services.php`
- `custom/integros/services/contabilidad_pagos.services.php`
- `custom/integros/services/documentos.services.php`
- `custom/integros/services/movimientos_error.services.php`
- `custom/integros/services/plantillas.services.php`
- `custom/integros/societe/agenda.php`
- `custom/integros/societe/card.php`
- `custom/integros/src/activosFijos/activosfijos_form.php`
- `custom/integros/src/activosFijos/activosfijos_list.php`
- `custom/integros/src/activosFijos/activosfijosinmueble_form.php`
- `custom/integros/src/activosFijos/activosfijosvehiculos_form.php`
- `custom/integros/src/activosFijos/polizas_form.php`
- `custom/integros/src/almacenes/almacen_card.php`
- `custom/integros/src/almacenes/listAlmacenes.php`
- `custom/integros/src/almacenes/trasladoInternoHistorial.php`
- `custom/integros/src/asistente/asistente_historial.php`
- `custom/integros/src/auditoria/auditoria.php`
- `custom/integros/src/auditoria/validaFacturaContabilizacion.php`
- `custom/integros/src/banco/conciliacion_upload.php`
- `custom/integros/src/banco/listBanco.php`
- `custom/integros/src/bancos/pagosBancarios_list.php`
- `custom/integros/src/cargarFacturas/cargar_facturas.php`
- `custom/integros/src/commande/card.php`
- `custom/integros/src/commande/comprasSugeridas.php`
- `custom/integros/src/commande/list.php`
- `custom/integros/src/configuracion/cargarArchivo.php`
- `custom/integros/src/configuracion/centrosCostos_conf.php`
- `custom/integros/src/configuracion/cuentas_defecto_conf.php`
- `custom/integros/src/configuracion/plantillas_form.php`
- `custom/integros/src/configuracion/puc_form.php`
- `custom/integros/src/contabilidad/cierreFiscal.php`
- `custom/integros/src/contabilidad/contabilidad_list.php`
- `custom/integros/src/contabilidad/egresos_form.php`
- `custom/integros/src/contabilidad/notasContables_form.php`
- `custom/integros/src/contabilidad/recibosCaja_form.php`
- `custom/integros/src/contabilidad/retencionesRecibidas.php`
- `custom/integros/src/cotizaciones/card.php`
- `custom/integros/src/cotizaciones/listSF.php`
- `custom/integros/src/devoluciones/list.php`
- `custom/integros/src/facturaElectronica/facturas_reportadas_list.php`
- `custom/integros/src/facturaElectronica/facturas_reportadas_listAG.php`
- `custom/integros/src/facturaElectronica/nota_credito_list.php`
- `custom/integros/src/facturaElectronica/nota_credito_listAG.php`
- `custom/integros/src/facturaElectronica/nota_debito_list.php`
- `custom/integros/src/facturaElectronica/test_generate_xml.php`
- `custom/integros/src/facturas/facturas_no_contabilizadas.php`
- `custom/integros/src/facturas/list_facturasClientesAG.php`
- `custom/integros/src/facturas/list_facturasProveedoresAg.php`
- `custom/integros/src/facturas/listar_cuentasDeCobro.php`
- `custom/integros/src/facturas/provisionales_eliminadas.php`
- `custom/integros/src/libroMayor/libroMayorAgrupado_list.php`
- `custom/integros/src/libroMayor/libroMayorUnitario_list.php`
- `custom/integros/src/mesaayuda/mesa_ayuda.php`
- `custom/integros/src/movimientos/movimientos_exportar.php`
- `custom/integros/src/ordenes/venta/ayuda.php`
- `custom/integros/src/ordenes/venta/confirmProducts.php`
- `custom/integros/src/ordenes/venta/formFacture.php`
- `custom/integros/src/ordenes/venta/orderList.php`
- `custom/integros/src/precios/verificador_precios.php`
- `custom/integros/src/preordenes/clientes/ayuda.php`
- `custom/integros/src/preordenes/clientes/exportPdf.php`
- `custom/integros/src/productos/list_productos.php`
- `custom/integros/src/promociones/export_promociones_activas.php`
- `custom/integros/src/skuproveedor/skuproveedor.php`
- `custom/integros/src/societe/list_societeAG.php`
- `custom/integros/templates_cache/01/01584138abd3c8646b56ab5b758491c6.php`
- `custom/integros/templates_cache/01/01dbe08bda23e35a0bf4be36d9cbe96a.php`
- `custom/integros/templates_cache/03/0340ea9246c8e8720743426df754ab64.php`
- `custom/integros/templates_cache/03/03412342ed1cda9dbd03001bdb056953.php`
- `custom/integros/templates_cache/04/044cd3bd7a32257c00416052e8d11e0f.php`
- `custom/integros/templates_cache/05/05b63c625cb9007290e978382e311f81.php`
- `custom/integros/templates_cache/06/0633f7e4aaf8d90d871ed26d6ee26bf7.php`
- `custom/integros/templates_cache/08/08673dcee466cce742ad4fda63d7d8bc.php`
- `custom/integros/templates_cache/0b/0b137ae40cbefba74a92bfd91bdd63e3.php`
- `custom/integros/templates_cache/0c/0c1031e0c106cdc4cfa93ef0881874ef.php`
- `custom/integros/templates_cache/0e/0e67b4f535d2f0f6140dae1219ce36b2.php`
- `custom/integros/templates_cache/11/11a3e337f04c351e7dff381b39715960.php`
- `custom/integros/templates_cache/13/134128467e0af289c613d882b9f1648f.php`
- `custom/integros/templates_cache/13/13c6743f5581d5345af49dc3b3875ba4.php`
- `custom/integros/templates_cache/15/159c1776b217122a02b97b2886c2c5f4.php`
- `custom/integros/templates_cache/18/181a08b7e2eb5fd7a6f756c5ae7ae1bc.php`
- `custom/integros/templates_cache/18/18d0d1bcd971fc495293902064a3a5f9.php`
- `custom/integros/templates_cache/19/192a57c4cf954cb41b4717f49f3ecd27.php`
- `custom/integros/templates_cache/1b/1ba6cdb3e895b0e02b6a38ebb682bf96.php`
- `custom/integros/templates_cache/1f/1fe2a5e8afd9706e8e77fcda9d193ee6.php`
- `custom/integros/templates_cache/26/263020ccddcd9a3a065bca2b5b8e8d8f.php`
- `custom/integros/templates_cache/26/26ded4f44920c6672bebf234d580f705.php`
- `custom/integros/templates_cache/27/270e7fa984dff56b895ed143b48a15fb.php`
- `custom/integros/templates_cache/28/289fed3924b919f41aabf6c3a634aec9.php`
- `custom/integros/templates_cache/2b/2b579efd6155fc15525f1edf93e28edd.php`
- `custom/integros/templates_cache/2f/2f75563a5561fc4746c095b995b39fc8.php`
- `custom/integros/templates_cache/32/326b6752bb84b350cb987f5260add95f.php`
- `custom/integros/templates_cache/32/32d863022e06d86ed9dd29f38c0ac299.php`
- `custom/integros/templates_cache/36/360e2956cd030127c44cb8a68c91c39e.php`
- `custom/integros/templates_cache/37/3749b1e6ce76919b6b5b511460560a8b.php`
- `custom/integros/templates_cache/38/3824ac341419b44be07b905408bad980.php`
- `custom/integros/templates_cache/3b/3b9986878618a1034d693523384d3bd2.php`
- `custom/integros/templates_cache/40/40e63ef1eaa44f59cda41b00ceb9eb76.php`
- `custom/integros/templates_cache/41/41850fe61b5bdd7edcd802a71bf45af0.php`
- `custom/integros/templates_cache/41/41a4e462c52f267f949d51e7143cc54a.php`
- `custom/integros/templates_cache/43/439492e54a773d6976d6650b399327bc.php`
- `custom/integros/templates_cache/43/43b2212e9341d2254d2737ce0372b2a4.php`
- `custom/integros/templates_cache/44/44d8c7b52500e564ae4391e50cad4685.php`
- `custom/integros/templates_cache/44/44ed80a13d3373f1535ef524e3d407a7.php`
- `custom/integros/templates_cache/45/4561cd8ee542dc042cfb59e2aaff2656.php`
- `custom/integros/templates_cache/46/46f8c68b3a0428123d236a967477f8b1.php`
- `custom/integros/templates_cache/47/4743f8750100c49fd248f73e6072dcea.php`
- `custom/integros/templates_cache/48/482cd859ca5a06a43fdcc67f4b1acfc6.php`
- `custom/integros/templates_cache/4b/4b3d5284d76b9b07ae8f89c34c7f427b.php`
- `custom/integros/templates_cache/4b/4bdf50220eee5369372607b075d01582.php`
- `custom/integros/templates_cache/4d/4dafe22488fc0541ea6232c171405bb2.php`
- `custom/integros/templates_cache/4f/4f5d26af670deb29a3203836b6daf4e2.php`
- `custom/integros/templates_cache/50/500447f143ff8fa1a59cb95bcb0fd03a.php`
- `custom/integros/templates_cache/50/5083bed83505f4e7967627d744e778ef.php`
- `custom/integros/templates_cache/51/5139441108e83edefd89723342b21411.php`
- `custom/integros/templates_cache/56/56493630280d74f57ec05c66af0f5483.php`
- `custom/integros/templates_cache/58/58cfa7ca1bead92d2a48e2b339732791.php`
- `custom/integros/templates_cache/59/59c45f9cd133af25f5cac40fde351663.php`
- `custom/integros/templates_cache/59/59e9849b10357f8d8d3afc01c92d1352.php`
- `custom/integros/templates_cache/5b/5bb8dad5ac381b79beb5448dd8528a61.php`
- `custom/integros/templates_cache/63/63330f47124ec2457d063db37de00f94.php`
- `custom/integros/templates_cache/66/666686a88a61b319731dd1803a550c61.php`
- `custom/integros/templates_cache/67/67fa711aa689a88c242acc462fd0b664.php`
- `custom/integros/templates_cache/76/76f598d67ab2540e057c2812aaeda622.php`
- `custom/integros/templates_cache/77/779fb04d2b86f00041b28cffb1f2ae34.php`
- `custom/integros/templates_cache/7b/7b171888c8d7800cc2ea4e25a7dce06b.php`
- `custom/integros/templates_cache/7b/7b93d21c262aa0a9948ac81d07e76e3d.php`
- `custom/integros/templates_cache/7f/7f126107d6b4cff9e3c363655ccb1ee0.php`
- `custom/integros/templates_cache/7f/7f260f9576da248d160360947271abed.php`
- `custom/integros/templates_cache/81/8153cbb55b7d4b438cea4ed07e93f151.php`
- `custom/integros/templates_cache/83/830b0ac56ded76f3e98f0cf5fda155cc.php`
- `custom/integros/templates_cache/84/841907406d0eb850b5c90eee49151995.php`
- `custom/integros/templates_cache/87/87af0eb137b8599941817173c0a9ed47.php`
- `custom/integros/templates_cache/8e/8e4698bb1649f8bc3a9aa2b4639acac5.php`
- `custom/integros/templates_cache/8f/8f59578b279881975dc834aad709ae38.php`
- `custom/integros/templates_cache/90/9002446afaea20ceb803362ffe8550a8.php`
- `custom/integros/templates_cache/90/90da76ba131c98995164656347684e35.php`
- `custom/integros/templates_cache/90/90dbc9c821f1d2779d99485488ae1b92.php`
- `custom/integros/templates_cache/92/92680c7b8ac6181ab1d29204e61ef98e.php`
- `custom/integros/templates_cache/93/934fc6c4ffc8f514968784ef8afec91c.php`
- `custom/integros/templates_cache/95/9522e816dd3cdc8eb5b9df3ad812b809.php`
- `custom/integros/templates_cache/98/98492bc34f004a9f08494b705be4b373.php`
- `custom/integros/templates_cache/99/99d0c9f15f4533f08c09c46e95493350.php`
- `custom/integros/templates_cache/9b/9b8b2133285525f8d2e97140b291836f.php`
- `custom/integros/templates_cache/9e/9e20952e70bc5958aa3a2490541497c8.php`
- `custom/integros/templates_cache/9f/9fb3fc187ced8ad49b6ece4b5a7fa356.php`
- `custom/integros/templates_cache/a2/a20413dabd9c435cb218b99d4a952d4e.php`
- `custom/integros/templates_cache/a2/a2935c9b8a5a4ae01ed1aa52af477c9d.php`
- `custom/integros/templates_cache/a7/a71a6a4e02cf81c88d20644f98610260.php`
- `custom/integros/templates_cache/a7/a72bc369e984ca40981067b61d2115d2.php`
- `custom/integros/templates_cache/a7/a73f392f18844524f82016a89f02d9c3.php`
- `custom/integros/templates_cache/ad/adcc8b226b1d67ffa3f96c28a35aa46d.php`
- `custom/integros/templates_cache/b0/b01e26252788714665285ad636026efc.php`
- `custom/integros/templates_cache/b0/b084f6b64744d675ac8fb037031452a4.php`
- `custom/integros/templates_cache/b1/b1eeb91fcd817c89754b04bc65bb4496.php`
- `custom/integros/templates_cache/b9/b98d43d92a6c7aad569dff40ab5c2fe5.php`
- `custom/integros/templates_cache/bb/bbeb2fcb82748bf31189449329a141d1.php`
- `custom/integros/templates_cache/bc/bc47a3a044b98e80a362c39dc1462b29.php`
- `custom/integros/templates_cache/bd/bd739c8a364a2dd534fdc9eee6776975.php`
- `custom/integros/templates_cache/bf/bf7ddeab809ac00f5a7dc9a255b1f7f6.php`
- `custom/integros/templates_cache/c0/c08877ddaf4fd6c6481b7d46fa5cb3fd.php`
- `custom/integros/templates_cache/c1/c1075449c50df900a860e1cdd6c915a9.php`
- `custom/integros/templates_cache/c2/c2c1970a3dc6b57559606bd58324724e.php`
- `custom/integros/templates_cache/c3/c3d581335b266de1cc7f506e0045867d.php`
- `custom/integros/templates_cache/c8/c88c91531732472086b28eb58581a6c6.php`
- `custom/integros/templates_cache/cb/cbe229b2d0372e03151e59577b462ea2.php`
- `custom/integros/templates_cache/cd/cd0062a0c660a717381f383250127b43.php`
- `custom/integros/templates_cache/cf/cf42bccbc5a94a9bf05df5b45d236e8e.php`
- `custom/integros/templates_cache/cf/cff2f110a413221f45505cc82eb1183b.php`
- `custom/integros/templates_cache/d0/d059587c23d99240ba59b422e3292e1b.php`
- `custom/integros/templates_cache/d1/d169e4876be2fd5d73febd2533c8c84b.php`
- `custom/integros/templates_cache/d3/d32ed51c4bf85ccd61e856750afc6d11.php`
- `custom/integros/templates_cache/d9/d93b821b1bdcfe57f284270fb596767a.php`
- `custom/integros/templates_cache/d9/d98d71098beaf9607973c1b9f1d74508.php`
- `custom/integros/templates_cache/d9/d9bb88dd13f79f70ba91cef29e07f2ff.php`
- `custom/integros/templates_cache/db/dbca94cf4aa025b86b8ef075fd69c90d.php`
- `custom/integros/templates_cache/dd/dd04692f47e841707dadb27e2feba36d.php`
- `custom/integros/templates_cache/e5/e533dffe1a828987d5c1793c035f7653.php`
- `custom/integros/templates_cache/e6/e661015cd800ff8b5544542d47950801.php`
- `custom/integros/templates_cache/e8/e8174c451365d2ff7c3bebc42cd80f0d.php`
- `custom/integros/templates_cache/eb/eb0e1c25c33b3d1201156ea00165ee3a.php`
- `custom/integros/templates_cache/ed/edab832175fb93a5f8188c173f38b5b3.php`
- `custom/integros/templates_cache/ed/edba8ce2ae18cab3735e0692d7cd5c40.php`
- `custom/integros/templates_cache/f0/f08d5bc4105a9e1fd89dab8f0a51f564.php`
- `custom/integros/templates_cache/f1/f103e815b2081180b519a0f9129b77e2.php`
- `custom/integros/templates_cache/f2/f20b163305dd4c4fd6684aad77d65d69.php`
- `custom/integros/templates_cache/fb/fb15a81c6cc8fedfdae5b61e86a1ac35.php`
- `custom/integros/templates_cache/fc/fc58fa89ee6e18c0550c31bfeece254c.php`
- `custom/integros/templates_cache/fd/fd11ad2d9aa56ea17a854f8e48abb5a6.php`
- `custom/integros/templates_cache/ff/ffec4fdddabcc4b5a7e2f3c96966374d.php`
- `custom/integros/user/group/card.php`
- `custom/integros/wss_ping.php`

</details>

<details><summary>Facturas de venta (`FACTURE`): 25 páginas</summary>

- `compta/facture/admin/invoice_cust_extrafields.php`
- `compta/facture/admin/invoice_rec_cust_extrafields.php`
- `compta/facture/admin/invoicedet_cust_extrafields.php`
- `compta/facture/admin/invoicedet_rec_cust_extrafields.php`
- `compta/facture/agenda-rec.php`
- `compta/facture/card-rec.php`
- `compta/facture/contact.php`
- `compta/facture/document.php`
- `compta/facture/index.php`
- `compta/facture/invoicetemplate_list.php`
- `compta/facture/messaging.php`
- `compta/facture/note-rec.php`
- `compta/facture/note.php`
- `compta/facture/prelevement.php`
- `compta/facture/stats/index.php`
- `compta/paiement/card.php`
- `compta/paiement/cheque/card.php`
- `compta/paiement/cheque/index.php`
- `compta/paiement/cheque/list.php`
- `compta/paiement/document.php`
- `compta/paiement/index.php`
- `compta/paiement/info.php`
- `compta/paiement/list.php`
- `compta/paiement/rapport.php`
- `compta/paiement/tovalidate.php`

</details>

<details><summary>Bancos y cajas (`BANQUE`): 17 páginas</summary>

- `compta/bank/account_statement_document.php`
- `compta/bank/annuel.php`
- `compta/bank/bankentries_list.php`
- `compta/bank/bilan.php`
- `compta/bank/budget.php`
- `compta/bank/categ.php`
- `compta/bank/document.php`
- `compta/bank/graph.php`
- `compta/bank/info.php`
- `compta/bank/line.php`
- `compta/bank/releve.php`
- `compta/bank/transfer.php`
- `compta/bank/treso.php`
- `compta/bank/various_payment/card.php`
- `compta/bank/various_payment/document.php`
- `compta/bank/various_payment/info.php`
- `compta/bank/various_payment/list.php`

</details>

<details><summary>Categorías (`CATEGORIE`): 8 páginas</summary>

- `categories/admin/categorie.php`
- `categories/admin/categorie_extrafields.php`
- `categories/admin/categorie_lang_extrafields.php`
- `categories/edit.php`
- `categories/info.php`
- `categories/photos.php`
- `categories/traduction.php`
- `categories/viewcat.php`

</details>

<details><summary>integrostime (`INTEGROSTIME`): 20 páginas</summary>

- `custom/integrostime/admin/about.php`
- `custom/integrostime/admin/tipos_marcacion.php`
- `custom/integrostime/admin/turnos_info.php`
- `custom/integrostime/agente/config.example.php`
- `custom/integrostime/agente/hikvision_agente_comandos.php`
- `custom/integrostime/agente/hikvision_agente_eventos.php`
- `custom/integrostime/agente/lib_agente.php`
- `custom/integrostime/alertas_list.php`
- `custom/integrostime/dispositivo_comandos_list.php`
- `custom/integrostime/horarios_list.php`
- `custom/integrostime/registros_list_pdf.php`
- `custom/integrostime/templates_cache/11/119045e8cec5ec13a02196dee585d5d8.php`
- `custom/integrostime/templates_cache/4f/4f0f8363ff87db188621afc6162fda24.php`
- `custom/integrostime/templates_cache/52/5211e2689e4e587b14779d77d97da484.php`
- `custom/integrostime/templates_cache/ac/ac31f5f4d2b8bce5ceaf2f7e0f95d64d.php`
- `custom/integrostime/templates_cache/ca/cae495b5d76455a729ad535a83338c43.php`
- `custom/integrostime/templates_cache/cb/cb2437fc454d938b4bd0000721b33aa9.php`
- `custom/integrostime/templates_cache/d1/d1407a3be3aa365d6357256d5d51325d.php`
- `custom/integrostime/templates_cache/e3/e3c02c3ad99c3d83233d10a1ce52737e.php`
- `custom/integrostime/templates_cache/ed/ed5a866c65844a56a3cf984bedede706.php`

</details>

<details><summary>integrosecommerce (`INTEGROSECOMMERCE`): 5 páginas</summary>

- `custom/integrosecommerce/admin/about.php`
- `custom/integrosecommerce/admin/categorias.php`
- `custom/integrosecommerce/clientes.php`
- `custom/integrosecommerce/productos.php`
- `custom/integrosecommerce/promociones.php`

</details>

<details><summary>Terceros y contactos (`SOCIETE`): 36 páginas</summary>

- `societe/admin/contact_extrafields.php`
- `societe/admin/public_interface.php`
- `societe/admin/societe.php`
- `societe/admin/societe_extrafields.php`
- `societe/agenda.php`
- `societe/canvas/actions_card_common.class.php`
- `societe/canvas/company/actions_card_company.class.php`
- `societe/canvas/individual/actions_card_individual.class.php`
- `societe/checkvat/checkVatGr.php`
- `societe/checkvat/checkVatPopup.php`
- `societe/consumption.php`
- `societe/contact.php`
- `societe/document.php`
- `societe/index.php`
- `societe/note.php`
- `societe/notify/card.php`
- `societe/paymentmodes.php`
- `societe/price.php`
- `societe/project.php`
- `societe/societecontact.php`
- `societe/vcard.php`
- `societe/website.php`
- `contact/agenda.php`
- `contact/canvas/actions_contactcard_common.class.php`
- `contact/canvas/default/actions_contactcard_default.class.php`
- `contact/card.php`
- `contact/consumption.php`
- `contact/document.php`
- `contact/info.php`
- `contact/ldap.php`
- `contact/list.php`
- `contact/messaging.php`
- `contact/note.php`
- `contact/perso.php`
- `contact/project.php`
- `contact/vcard.php`

</details>

<details><summary>nomina (`NOMINA`): 61 páginas</summary>

- `custom/nomina/CrearColillaXls.php`
- `custom/nomina/admin/about.php`
- `custom/nomina/admin/anualValues.php`
- `custom/nomina/admin/backfill_provisiones.php`
- `custom/nomina/admin/coloresyfuentes.php`
- `custom/nomina/admin/corregir_dias_vacaciones.php`
- `custom/nomina/admin/perfil_nominacopy.php`
- `custom/nomina/admin/setup.php`
- `custom/nomina/admin/turnos_info.php`
- `custom/nomina/cesantias_card.php`
- `custom/nomina/cesantias_cardcopy.php`
- `custom/nomina/configuracion.php`
- `custom/nomina/configuracioncopy.php`
- `custom/nomina/contactos_agenda.php`
- `custom/nomina/contactos_card.php`
- `custom/nomina/contactos_document.php`
- `custom/nomina/contactos_list.php`
- `custom/nomina/contactos_note.php`
- `custom/nomina/empleados_agenda.php`
- `custom/nomina/empleados_card.php`
- `custom/nomina/empleados_contactos.php`
- `custom/nomina/empleados_document.php`
- `custom/nomina/empleados_ficha_medica.php`
- `custom/nomina/empleados_list.php`
- `custom/nomina/empleados_memorandos.php`
- `custom/nomina/empleados_note.php`
- `custom/nomina/empleados_permisos.php`
- `custom/nomina/horas_extra.php`
- `custom/nomina/inasistencias_list.php`
- `custom/nomina/inasistencias_registro.php`
- `custom/nomina/inasistencias_registrocopy.php`
- `custom/nomina/liquidador_card2.php`
- `custom/nomina/liquidador_cardAg.php`
- `custom/nomina/liquidador_document.php`
- `custom/nomina/liquidador_list.php`
- `custom/nomina/liquidador_listcopy.php`
- `custom/nomina/liquidador_listcopy2.php`
- `custom/nomina/logs_list.php`
- `custom/nomina/manage_temp_files.php`
- `custom/nomina/nominaindex.php`
- `custom/nomina/paginador.php`
- `custom/nomina/prima_card.php`
- `custom/nomina/prima_cardcopy.php`
- `custom/nomina/provisiones_card.php`
- `custom/nomina/provisiones_list.php`
- `custom/nomina/provisiones_listcopy.php`
- `custom/nomina/save_file.php`
- `custom/nomina/services/Certificado220.service.php`
- `custom/nomina/services/NominaContable.service.php`
- `custom/nomina/services/PilaArchivo.service.php`
- `custom/nomina/services/ProvisionesNomina.service.php`
- `custom/nomina/services/ProvisionesPagosEntidades.service.php`
- `custom/nomina/templates_cache/06/06f2fe1669d5e98824eca42ba80b6f2c.php`
- `custom/nomina/templates_cache/38/387d85ebee0581fafb06e04e8385b679.php`
- `custom/nomina/templates_cache/5c/5cbd8672f519b2aea5c555e54e2a70df.php`
- `custom/nomina/templates_cache/8c/8c1722371d810feeb68b34944d91639c.php`
- `custom/nomina/templates_cache/f0/f0e909b39ad800e3138a58d9cb3b0d01.php`
- `custom/nomina/turnos.php`
- `custom/nomina/vacaciones_card.php`
- `custom/nomina/vacaciones_cardcopy.php`
- `custom/nomina/vacaciones_hist_list.php`

</details>

<details><summary>Stock y almacenes (`STOCK`): 27 páginas</summary>

- `product/stock/card.php`
- `product/stock/fiche-valo.php`
- `product/stock/index.php`
- `product/stock/info.php`
- `product/stock/list.php`
- `product/stock/massstockmove.php`
- `product/stock/productlot_card.php`
- `product/stock/productlot_document.php`
- `product/stock/productlot_list.php`
- `product/stock/productlot_note.php`
- `product/stock/replenish.php`
- `product/stock/replenishorders.php`
- `product/stock/stats/commande_fournisseur.php`
- `product/stock/stats/expedition.php`
- `product/stock/stats/mo.php`
- `product/stock/stats/reception.php`
- `product/stock/stockatdate.php`
- `product/stock/stocktransfer/stocktransfer_agenda.php`
- `product/stock/stocktransfer/stocktransfer_card.php`
- `product/stock/stocktransfer/stocktransfer_contact.php`
- `product/stock/stocktransfer/stocktransfer_document.php`
- `product/stock/stocktransfer/stocktransfer_list.php`
- `product/stock/stocktransfer/stocktransfer_note.php`
- `product/stock/valo.php`
- `product/inventory/card.php`
- `product/inventory/inventory.php`
- `product/inventory/list.php`

</details>

<details><summary>Proveedores (pedidos y facturas) (`FOURNISSEUR`): 31 páginas</summary>

- `fourn/card.php`
- `fourn/commande/card.php`
- `fourn/commande/contact.php`
- `fourn/commande/dispatch.php`
- `fourn/commande/document.php`
- `fourn/commande/index.php`
- `fourn/commande/info.php`
- `fourn/commande/messaging.php`
- `fourn/commande/note.php`
- `fourn/contact.php`
- `fourn/facture/agenda.php`
- `fourn/facture/card-rec.php`
- `fourn/facture/card.php`
- `fourn/facture/contact.php`
- `fourn/facture/document.php`
- `fourn/facture/index.php`
- `fourn/facture/info.php`
- `fourn/facture/list-rec.php`
- `fourn/facture/list.php`
- `fourn/facture/messaging.php`
- `fourn/facture/note-rec.php`
- `fourn/facture/note.php`
- `fourn/facture/paiement.php`
- `fourn/facture/rapport.php`
- `fourn/index.php`
- `fourn/paiement/card.php`
- `fourn/paiement/document.php`
- `fourn/paiement/info.php`
- `fourn/paiement/list.php`
- `fourn/product/list.php`
- `fourn/recap-fourn.php`

</details>

<details><summary>integrosewm (`INTEGROSEWM`): 34 páginas</summary>

- `custom/integrosewm/admin/about.php`
- `custom/integrosewm/admin/batchConfiguration.php`
- `custom/integrosewm/admin/remisionConfiguration.php`
- `custom/integrosewm/admin/setup.php`
- `custom/integrosewm/integrosewmindex.php`
- `custom/integrosewm/src/bodega/cargar_remisiones.php`
- `custom/integrosewm/src/bodega/listado_almacenados.php`
- `custom/integrosewm/src/bodega/listado_existencias.php`
- `custom/integrosewm/src/bodega/listado_recepciones.php`
- `custom/integrosewm/src/bodega/listado_salidas.php`
- `custom/integrosewm/src/inventario/listado_inventarios.php`
- `custom/integrosewm/src/inventario/new_inventario.php`
- `custom/integrosewm/src/movimientos/listado_movimientos.php`
- `custom/integrosewm/src/pasillos/pasillosform.php`
- `custom/integrosewm/src/productos/product.php`
- `custom/integrosewm/src/productos/stockcorrection.tpl.php`
- `custom/integrosewm/src/productos/stocktransfer.tpl.php`
- `custom/integrosewm/src/remisiones/card.php`
- `custom/integrosewm/src/remisiones/listado_remisiones.php`
- `custom/integrosewm/templates_cache/0e/0e4f3988f4191bbf85abcfcdce9e09d4.php`
- `custom/integrosewm/templates_cache/17/172126f169d5217f19878951d605d490.php`
- `custom/integrosewm/templates_cache/22/22a6678b9d0fde40a0cd872064e991f6.php`
- `custom/integrosewm/templates_cache/3e/3e4ff3fc0137436785356123dd0cc64c.php`
- `custom/integrosewm/templates_cache/43/4343ebc6c2c108a5a28ff97260feb725.php`
- `custom/integrosewm/templates_cache/66/66fcca4dc94a077c598e106ce7b22bd7.php`
- `custom/integrosewm/templates_cache/79/79029d7f06f34be49cbbac5d960ed8db.php`
- `custom/integrosewm/templates_cache/94/94522ef6c1502136e0119a9db4895939.php`
- `custom/integrosewm/templates_cache/98/982e6b7241cb4b136a3ec49c2268bc0e.php`
- `custom/integrosewm/templates_cache/ac/ac21e068d8fae056fa1a48ed43df445e.php`
- `custom/integrosewm/templates_cache/c3/c304666aed65a4d59ae5a6de975cb707.php`
- `custom/integrosewm/templates_cache/c3/c35e493929d3d9a98d6e31db6a2ed08e.php`
- `custom/integrosewm/templates_cache/e3/e3656e287e1149b258e72dbf83de7995.php`
- `custom/integrosewm/templates_cache/ef/efb4ee15d111a65d3d8dd3d1414670ee.php`
- `custom/integrosewm/templates_cache/f3/f38335166802a2b4d514ab5cfcd5d931.php`

</details>

<details><summary>precios (`PRECIOS`): 11 páginas</summary>

- `custom/precios/admin/setup.php`
- `custom/precios/product/price.php`
- `custom/precios/product/price_aumentos.php`
- `custom/precios/product/price_suppliers.php`
- `custom/precios/templates_cache/0c/0c2bb2a7381158e10c97927ab867cf12.php`
- `custom/precios/templates_cache/2b/2bc1cfebf1697847546edf8e27083086.php`
- `custom/precios/templates_cache/42/4296c8eb273b038a65a92f23a1b91ed8.php`
- `custom/precios/templates_cache/43/43ad980e5aabf2919d8394c079d4f186.php`
- `custom/precios/templates_cache/58/58af3c46341913ed920335607a25d1df.php`
- `custom/precios/templates_cache/74/742680e7936c87543acfa658513728f4.php`
- `custom/precios/templates_cache/cf/cf9cac44cbc574df06244377ebb197c1.php`

</details>

<details><summary>Pedidos de venta (`COMMANDE`): 10 páginas</summary>

- `commande/agenda.php`
- `commande/card.php`
- `commande/contact.php`
- `commande/customer.php`
- `commande/document.php`
- `commande/index.php`
- `commande/list_det.php`
- `commande/messaging.php`
- `commande/note.php`
- `commande/stats/index.php`

</details>

<details><summary>Presupuestos (`PROPALE`): 8 páginas</summary>

- `comm/propal/agenda.php`
- `comm/propal/card.php`
- `comm/propal/contact.php`
- `comm/propal/document.php`
- `comm/propal/index.php`
- `comm/propal/messaging.php`
- `comm/propal/note.php`
- `comm/propal/stats/index.php`

</details>

<details><summary>informes (`INFORMES`): 64 páginas</summary>

- `custom/informes/admin/about.php`
- `custom/informes/admin/background_jobs.php`
- `custom/informes/admin/entrenamiento_ia.php`
- `custom/informes/admin/exogena_diagnostico.php`
- `custom/informes/admin/ia_config.php`
- `custom/informes/admin/setup.php`
- `custom/informes/admin/setupProductosServicios.php`
- `custom/informes/backup_comprasPendientes_20260527/api_compraspendientes.class.php`
- `custom/informes/backup_comprasPendientes_20260527/comprasPendientes.php`
- `custom/informes/backup_highcharts_20260618/dashboard_dinamico.php`
- `custom/informes/backup_highcharts_20260618/dashboard_editar.php`
- `custom/informes/cargar_consultas_apk.php`
- `custom/informes/cargar_dashboard_apk.php`
- `custom/informes/cargar_ejemplos_apk.php`
- `custom/informes/cargar_ejemplos_reales.php`
- `custom/informes/cargar_relaciones_reales.php`
- `custom/informes/dashboard_dinamico.php`
- `custom/informes/dashboard_editar.php`
- `custom/informes/diagnostico/diag_export.php`
- `custom/informes/generar_diccionario.php`
- `custom/informes/informe_dinamico.php`
- `custom/informes/informesindex.php`
- `custom/informes/src/informes/ajustes_salida.php`
- `custom/informes/src/informes/balance_caja.php`
- `custom/informes/src/informes/balance_prueba.php`
- `custom/informes/src/informes/borrador_configuracion.php`
- `custom/informes/src/informes/borrador_formulario.php`
- `custom/informes/src/informes/borrador_pdf.php`
- `custom/informes/src/informes/certificado_retenciones.php`
- `custom/informes/src/informes/comparativo_compras_anual.php`
- `custom/informes/src/informes/comparativo_ventas_anual.php`
- `custom/informes/src/informes/compras_mensuales_proveedor.php`
- `custom/informes/src/informes/compras_proveedor.php`
- `custom/informes/src/informes/depreciacion_activos.php`
- `custom/informes/src/informes/documentos.php`
- `custom/informes/src/informes/edades_clientes.php`
- `custom/informes/src/informes/edades_proveedores.php`
- `custom/informes/src/informes/ejecutarInformes.php`
- `custom/informes/src/informes/estado_resultados.php`
- `custom/informes/src/informes/exogena_configuracion.php`
- `custom/informes/src/informes/exogena_reporte.php`
- `custom/informes/src/informes/impuestos_contables.php`
- `custom/informes/src/informes/impuestos_detallados.php`
- `custom/informes/src/informes/informes_form.php`
- `custom/informes/src/informes/informes_list.php`
- `custom/informes/src/informes/ingresos_cliente.php`
- `custom/informes/src/informes/inventario.php`
- `custom/informes/src/informes/libro_auxiliar.php`
- `custom/informes/src/informes/margen_producto.php`
- `custom/informes/src/informes/mercancia_agotada.php`
- `custom/informes/src/informes/plantillas_contables_producto.php`
- `custom/informes/src/informes/reabastecimiento.php`
- `custom/informes/src/informes/resumen_compras.php`
- `custom/informes/src/informes/resumen_ventas.php`
- `custom/informes/src/informes/situacion_financiera.php`
- `custom/informes/src/informes/utilidad_factura.php`
- `custom/informes/src/informes/ventas_cliente.php`
- `custom/informes/src/informes/ventas_mensuales_cliente.php`
- `custom/informes/src/informes/ventas_productos.php`
- `custom/informes/src/informes/ventas_productos_por_mes.php`
- `custom/informes/src/productos/productos_list.php`
- `custom/informes/src/productos/stock_list.php`
- `custom/informes/templates_cache/15/15b195ede6315990d0f9d1dcc7e38f69.php`
- `custom/informes/templates_cache/6f/6fe69b1282157ffbd4063238ded435b3.php`

</details>

<details><summary>Agenda (`AGENDA`): 7 páginas</summary>

- `comm/action/card.php`
- `comm/action/document.php`
- `comm/action/index.php`
- `comm/action/info.php`
- `comm/action/pertype.php`
- `comm/action/peruser.php`
- `comm/action/rapport/index.php`

</details>

<details><summary>gastosviaticos (`GASTOSVIATICOS`): 29 páginas</summary>

- `custom/gastosviaticos/admin/about.php`
- `custom/gastosviaticos/admin/permisos.php`
- `custom/gastosviaticos/admin/setup.php`
- `custom/gastosviaticos/gastosviaticosindex.php`
- `custom/gastosviaticos/src/formularios/viaticos_form.php`
- `custom/gastosviaticos/src/viaticos/detalle_viatico.php`
- `custom/gastosviaticos/src/viaticos/viaticos_list.php`
- `custom/gastosviaticos/templates_cache/07/0728c3369f11cae2e3d25e39f72bfdf1.php`
- `custom/gastosviaticos/templates_cache/2d/2db13e16907a5aff9c155df1fc0d47fc.php`
- `custom/gastosviaticos/templates_cache/3a/3aa8c18fc89453feb1f30d516fd27ee0.php`
- `custom/gastosviaticos/templates_cache/3b/3b47544ed8bc2e68a16db7c38ab00ea1.php`
- `custom/gastosviaticos/templates_cache/54/54c20acc5dc7b48f2ab74ebc9d773f68.php`
- `custom/gastosviaticos/templates_cache/5e/5e1875f51ec66a0391cbaab378fd42a3.php`
- `custom/gastosviaticos/templates_cache/60/6043ef8082a7575fa58300b8efc90837.php`
- `custom/gastosviaticos/templates_cache/61/61189ebd80abcce0390612471700b497.php`
- `custom/gastosviaticos/templates_cache/65/6535efb73ae29228d5b77d2c8cb2ae13.php`
- `custom/gastosviaticos/templates_cache/6b/6bc0d40ea8c1f94de0c0dac5a07668b4.php`
- `custom/gastosviaticos/templates_cache/8a/8aa9be74b80b3af686dc0aa52abb36ba.php`
- `custom/gastosviaticos/templates_cache/9f/9f4c07cee00a4d41d05c0186ec29bb8a.php`
- `custom/gastosviaticos/templates_cache/a4/a48ef72e18040f87610571ed20a5a4b5.php`
- `custom/gastosviaticos/templates_cache/d7/d7771be430f73c2d98902aef87cfc116.php`
- `custom/gastosviaticos/templates_cache/d9/d9144b1a97be7646e0382dd3e6d206ab.php`
- `custom/gastosviaticos/templates_cache/e5/e5482748c7d6396d7ce5fe144c1a65b5.php`
- `custom/gastosviaticos/templates_cache/e7/e773860fd00ed23d3cadf17fb9b3927a.php`
- `custom/gastosviaticos/templates_cache/f0/f08e56f0248b2da205049bbda6aca25f.php`
- `custom/gastosviaticos/templates_cache/f1/f1446165e796163042de857b1c61b444.php`
- `custom/gastosviaticos/templates_cache/f7/f7d1ebcfd338cfbc7e535cdd19a47096.php`
- `custom/gastosviaticos/templates_cache/fc/fc17a6ceafcb0119fde5b29fde43d9ae.php`
- `custom/gastosviaticos/templates_cache/ff/ffce556e7e48fe594a2bb4c75f0bd698.php`

</details>

<details><summary>Salarios (`SALARIES`): 11 páginas</summary>

- `salaries/admin/salaries.php`
- `salaries/admin/salaries_extrafields.php`
- `salaries/card.php`
- `salaries/document.php`
- `salaries/info.php`
- `salaries/list.php`
- `salaries/payment_salary.php`
- `salaries/payment_salary/card.php`
- `salaries/payments.php`
- `salaries/stats/index.php`
- `salaries/virement_request.php`

</details>

<details><summary>Fabricación (MRP) (`MRP`): 8 páginas</summary>

- `mrp/index.php`
- `mrp/mo_agenda.php`
- `mrp/mo_card.php`
- `mrp/mo_document.php`
- `mrp/mo_list.php`
- `mrp/mo_movements.php`
- `mrp/mo_note.php`
- `mrp/mo_production.php`

</details>

<details><summary>Variantes de producto (`VARIANTS`): 6 páginas</summary>

- `variants/admin/admin.php`
- `variants/admin/product_attribute_extrafields.php`
- `variants/admin/product_attribute_value_extrafields.php`
- `variants/card.php`
- `variants/combinations.php`
- `variants/list.php`

</details>

<details><summary>Listas de materiales (`BOM`): 6 páginas</summary>

- `bom/bom_agenda.php`
- `bom/bom_card.php`
- `bom/bom_document.php`
- `bom/bom_list.php`
- `bom/bom_net_needs.php`
- `bom/bom_note.php`

</details>

<details><summary>revolutionpro (`REVOLUTIONPRO`): 4 páginas</summary>

- `custom/revolutionpro/admin/admin.php`
- `custom/revolutionpro/admin/lang.php`
- `custom/revolutionpro/admin/setup.php`
- `custom/revolutionpro/index.php`

</details>

<details><summary>Importaciones (`IMPORT`): 3 páginas</summary>

- `imports/emptyexample.php`
- `imports/import.php`
- `imports/index.php`

</details>

<details><summary>Exportaciones (`EXPORT`): 1 páginas</summary>

- `exports/export.php`

</details>
