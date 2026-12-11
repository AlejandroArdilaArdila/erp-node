-- =============================================================================
-- erp-node · Correo CO3: plantillas de correo por tipo de documento.
-- Usa la tabla del ERP clásico llx_c_email_templates (sus «Plantillas de correo»): erp-node
-- crea, edita, marca la predeterminada y elimina plantillas desde Administración › Plantillas de
-- correo. No cambia el esquema. Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de
-- CADA cliente, ANTES de publicar la versión de erp-node que lo usa. Revisado: 2026-12-11.
-- Reemplace `mercaboy` por la base del cliente.
-- =============================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_email_templates` TO 'erp_node'@'127.0.0.1';
