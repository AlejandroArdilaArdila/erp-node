-- ===================================================================
-- Permisos de erp-node para la ficha de terceros de la aplicación web (/api/web/terceros/:id),
-- con las mismas escrituras que custom/integros/societe/card.php, Societe::create/update/delete
-- y sus triggers (agenda, auditoría de integros, integrosecommerce):
--  - llx_societe, llx_societe_extrafields: crear, editar y eliminar (INSERT y UPDATE ya estaban).
--  - llx_societe_ciiu, llx_societe_commerciaux: CIIU y comerciales del tercero.
--  - llx_categorie_societe, llx_categorie_fournisseur: se desvinculan al eliminar.
--  - llx_actioncomm (+ resources, extrafields): agenda del tercero, que se borra con él.
--  - llx_integros_auditoria_cambios: detalle de cambios del módulo de auditoría de integros.
--  - llx_integrosecommerce_customer: cola de la tienda en línea.
--  - llx_integrospos_wss_events: aviso TerceroCambiado en cola para los POS no conectados
--    (también lo da sql/2026-12-01_terminal-pos-web.sql).
-- Pestaña Contactos (Contact::create/update/delete):
--  - llx_socpeople, llx_socpeople_extrafields, llx_societe_contacts (roles);
--  - llx_categorie_contact, llx_notify_def, llx_user_alert: se limpian al eliminar.
-- Pestaña Cliente (comm/card.php, comm/remise.php):
--  - llx_societe (UPDATE, arriba) y llx_societe_remise: historial del descuento relativo.
-- Pestañas Notas y Documentos:
--  - llx_ecm_files: índice de los documentos (documents/societe/<id>). Ya lo da
--    sql/2026-12-01_grupos-permisos-web.sql para usuarios; se repite para que el script sea completo.
-- erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_societe` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_societe_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_societe_ciiu` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_societe_commerciaux` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_societe` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_fournisseur` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_actioncomm_resources` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_actioncomm_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_auditoria_cambios` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integrosecommerce_customer` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integrospos_wss_events` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_socpeople` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_socpeople_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_societe_contacts` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_contact` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_notify_def` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_user_alert` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_societe_remise` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_ecm_files` TO 'erp_node'@'127.0.0.1';
