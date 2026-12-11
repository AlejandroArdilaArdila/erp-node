-- ===================================================================
-- Permisos de erp-node para el área Product Manager / fabricación de la aplicación web
-- (docs/product-manager.md). Tablas de los módulos BOM, MRP y Workstation del ERP clásico:
--  - llx_bom_bom, llx_bom_bomline: listas de materiales (fase 2a lectura, 2b edición).
--  - llx_workstation_workstation (+ _usergroup, _resource): puestos de trabajo (fase 3).
--  - llx_mrp_mo, llx_mrp_production: órdenes de fabricación (fase 4a sin stock, 4b con stock).
--  - llx_c_units: unidades de las líneas (fk_unit) y de la duración de los servicios.
--
-- Fase 0: solo SELECT (la fase 2b agrega las escrituras de las listas de materiales y la fase 3
-- las de los puestos de trabajo). erp_node ya
-- tiene SELECT sobre toda la base (ver sql/2026-12-01_ficha-productos-web.sql); se declara explícito para que el área quede completa
-- si algún día se le quita ese permiso general. GRANT es idempotente.
--
-- Cambiar `mercaboy` y el host de erp_node.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT SELECT ON `mercaboy`.`llx_bom_bom` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_bom_bomline` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_mrp_mo` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_mrp_production` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_workstation_workstation` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_c_units` TO 'erp_node'@'127.0.0.1';

-- ── Fase 3: puestos de trabajo (crear, editar, activar / desactivar, eliminar) ───────────────
-- Grupos de usuarios y recursos (máquinas) del puesto: se reemplazan al editar y se borran con él.
-- Al eliminar también se borran sus vínculos en llx_element_element (DELETE ya concedido en
-- sql/2026-11-30_venta-nativa-permisos.sql; se repite por si se ejecuta solo este).
-- Solo se leen: llx_usergroup, llx_resource y, para no eliminar un puesto en uso, llx_product,
-- llx_bom_bomline y llx_mrp_production (cubiertos por el SELECT general).
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_workstation_workstation` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, DELETE ON `mercaboy`.`llx_workstation_workstation_usergroup` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, DELETE ON `mercaboy`.`llx_workstation_workstation_resource` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_element_element` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_resource` TO 'erp_node'@'127.0.0.1';

-- ── Fase 2b: listas de materiales (crear, editar, líneas, estados, clonar, eliminar) ─────────
-- Cabecera y líneas. Al eliminar una línea o la lista se borran también sus extracampos (las
-- tablas existen aunque no haya extracampos definidos) y los vínculos en llx_element_element.
-- Validar, volver a borrador, desactivar, reabrir, eliminar y cada cambio registran el evento de
-- agenda (llx_actioncomm + llx_actioncomm_resources) y la auditoría de integros, como el clásico.
-- Validar renombra la carpeta de documentos ((PROVn) → ref definitiva) y eliminar la borra:
-- se actualizan / borran sus filas de llx_ecm_files.
-- Solo se leen: llx_product, llx_entrepot, llx_c_units, llx_mrp_mo, llx_c_actioncomm y llx_const
-- (cubiertos por el SELECT general).
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_bom_bom` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_bom_bomline` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_bom_bom_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_bom_bomline_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `mercaboy`.`llx_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT ON `mercaboy`.`llx_actioncomm_resources` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_auditoria_cambios` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON `mercaboy`.`llx_ecm_files` TO 'erp_node'@'127.0.0.1';

-- ── PENDIENTE: escrituras, se agregan (y se descomentan) en la fase que las use ─────────────
-- Fase 4a (órdenes de fabricación sin stock):
-- GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_mrp_mo` TO 'erp_node'@'127.0.0.1';
-- GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_mrp_production` TO 'erp_node'@'127.0.0.1';
-- Fase 4b (consumir/producir): llx_stock_mouvement y llx_product_stock ya los da la toma física
-- y los traslados; revisar al publicar 4b si falta alguno (p. ej. llx_product_lot si hay lotes).
