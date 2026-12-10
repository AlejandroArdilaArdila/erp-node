-- ===================================================================
-- Permisos de erp-node para el desembolso y el pago del exceso de viáticos (Gastos y viáticos
-- GV3a): desembolsar y anular el desembolso, pagar el exceso y anularlo
-- (ViaticosContabilidad: desembolsar, anularDesembolso, pagarExceso, anularExceso).
--
-- Lo que escriben:
--  - llx_gastosviaticos_historial (INSERT): la constancia de cada acción en el historial del
--    viático (registrarHistorial).
--  - llx_gastosviaticos_solicitud_viaticos (UPDATE): estado, egreso y fecha de entrega; ya lo
--    tiene (sql/2026-12-10_viaticos-solicitudes.sql).
--  - Los comprobantes de egreso, su asiento y el banco: los escribe el motor de egresos que ya
--    usan Compras y Nómina, con los permisos que ya tiene.
-- La lectura ya la cubre el SELECT general de erp_node.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_gastosviaticos_historial` TO 'erp_node'@'127.0.0.1';
