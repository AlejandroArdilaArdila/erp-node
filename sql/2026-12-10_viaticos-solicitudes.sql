-- ===================================================================
-- Permisos de erp-node para las solicitudes de viáticos (Gastos y viáticos GV2a): crear, editar,
-- solicitar, aprobar, anular y eliminar (gastosviaticos.lib.php: newViatico, updateViatico,
-- deleteViatico).
--
-- Lo que escriben: llx_gastosviaticos_solicitud_viaticos (INSERT, UPDATE, DELETE).
-- La lectura ya la cubre el SELECT general de erp_node.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_gastosviaticos_solicitud_viaticos` TO 'erp_node'@'127.0.0.1';
