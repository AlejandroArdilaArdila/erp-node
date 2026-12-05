-- =============================================================================
-- erp-node · S13: permiso "Enviar facturas al cliente (correo / WhatsApp)"
-- (integrospos → enviarFactura → write, id 4000106). También quedó declarado en
-- custom/integrospos/core/modules/modIntegrospos.class.php: al reactivar el
-- módulo Dolibarr lo crea solo; este script lo crea sin reactivar.
-- Después se asigna a cada usuario en su ficha (pestaña Permisos) del ERP.
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
INSERT IGNORE INTO llx_rights_def (id, entity, libelle, module, module_origin, module_position, family, family_position, perms, subperms, type, bydefault, enabled)
SELECT 4000106, e.entity, 'Enviar facturas al cliente (correo / WhatsApp)', 'integrospos', e.module_origin, e.module_position,
       e.family, e.family_position, 'enviarFactura', 'write', 'w', 0, e.enabled
FROM llx_rights_def e WHERE e.id = 4000105;
