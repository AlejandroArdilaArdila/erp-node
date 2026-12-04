-- ===================================================================
-- Permisos de erp-node para escribir órdenes de compra desde la aplicación web. Faltaban desde
-- órdenes de compra etapas 2 y 3 y compras sugeridas etapa 2: crear una orden fallaba con
-- "Error interno del servidor" porque erp_node no podía guardar su almacén.
--
-- Lo que escriben (OrdenesCompraEdicionService, OrdenesCompraRecepcionService,
-- ComprasSugeridasOrdenesService):
--  - llx_commande_fournisseur: la orden (INSERT y UPDATE ya concedidos; DELETE al eliminar el borrador).
--  - llx_commande_fournisseur_extrafields: almacén de compra y destino (INSERT … ON DUPLICATE KEY
--    UPDATE; DELETE al eliminar).
--  - llx_commande_fournisseurdet: las líneas (INSERT, UPDATE, DELETE).
--  - llx_commande_fournisseurdet_extrafields: DELETE al quitar una línea o eliminar la orden.
--  - llx_categorie_supplier_order, llx_integros_precommande_compra_link: DELETE al eliminar.
--  - llx_commandedet: UPDATE (soltar el vínculo de la línea de pedido de venta al quitarla).
--  - llx_receptiondet_batch: recepción (INSERT) y deshacerla (DELETE); su _extrafields: DELETE.
--  - llx_ecm_files: UPDATE (renombrar la carpeta de documentos al validar).
--  - llx_integros_compras_ordenes_historial: historial de órdenes desde compras sugeridas (INSERT).
--  - Ya concedidos: llx_actioncomm, llx_actioncomm_resources, llx_integros_auditoria_cambios,
--    llx_element_element (DELETE), llx_product, llx_product_stock, llx_stock_mouvement(_extrafields),
--    llx_product_fournisseur_price.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_commande_fournisseur` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_commande_fournisseur_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_commande_fournisseurdet` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_commande_fournisseurdet_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_supplier_order` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_precommande_compra_link` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_commandedet` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_receptiondet_batch` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_receptiondet_batch_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_ecm_files` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_compras_ordenes_historial` TO 'erp_node'@'127.0.0.1';
