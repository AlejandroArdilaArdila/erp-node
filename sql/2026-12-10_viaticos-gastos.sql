-- ===================================================================
-- Permisos de erp-node para los gastos de viáticos (Gastos y viáticos GV2b): registrar, editar y
-- eliminar gastos, y agregar o quitar sus soportes (gastosviaticos.lib.php: saveGasto,
-- updateGasto, deleteGasto y deleteEvidencia).
--
-- Lo que escriben: llx_gastosviaticos_gastos (INSERT, UPDATE, DELETE). El monto gastado de
-- llx_gastosviaticos_solicitud_viaticos ya tiene UPDATE (sql/2026-12-10_viaticos-solicitudes.sql).
-- La lectura ya la cubre el SELECT general de erp_node.
--
-- Los archivos de soporte van a htdocs/custom/gastosviaticos/documentos_anexos, la misma carpeta
-- del ERP actual (erp-node corre como root y deja el archivo con el dueño de la carpeta).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_gastosviaticos_gastos` TO 'erp_node'@'127.0.0.1';
