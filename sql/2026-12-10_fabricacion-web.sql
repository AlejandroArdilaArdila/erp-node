-- ===================================================================
-- Permisos de erp-node para el área Product Manager / fabricación de la aplicación web
-- (docs/product-manager.md). Tablas de los módulos BOM, MRP y Workstation del ERP clásico:
--  - llx_bom_bom, llx_bom_bomline: listas de materiales (fase 2a lectura, 2b edición).
--  - llx_workstation_workstation (+ _usergroup, _resource): puestos de trabajo (fase 3).
--  - llx_mrp_mo, llx_mrp_production: órdenes de fabricación (fase 4a sin stock, 4b con stock).
--  - llx_c_units: unidades de las líneas (fk_unit) y de la duración de los servicios.
--
-- Fase 0: solo SELECT (la fase 2b agrega las escrituras de las listas de materiales, la fase 3
-- las de los puestos de trabajo y la fase 4a las de las órdenes de fabricación). erp_node ya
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

-- ── Fase 4a: órdenes de fabricación sin stock (crear, editar, líneas, estados, clonar, eliminar)
-- Cabecera y líneas planeadas (a consumir / a producir). Al regenerar las líneas, eliminar una
-- línea o la orden se borran también sus extracampos (las tablas existen aunque no haya
-- extracampos definidos) y, al eliminar la orden, sus vínculos en llx_element_element.
-- Validar, volver a borrador, cancelar, reabrir y cada cambio registran el evento de agenda
-- (llx_actioncomm + llx_actioncomm_resources) y la auditoría de integros (concedidos en la fase
-- 2b). Validar renombra la carpeta de documentos ((PROVn) → MOaamm-nnnn) y eliminar la borra
-- (llx_ecm_files, concedido en la fase 2b).
-- Solo se leen: llx_bom_bom, llx_bom_bomline, llx_product, llx_product_association (kits),
-- llx_entrepot, llx_societe, llx_projet, llx_c_units, llx_workstation_workstation,
-- llx_user, llx_const e information_schema.tables (cubiertos por el SELECT
-- general). Ningún movimiento de stock: consumir y producir es la fase 4b.
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_mrp_mo` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_mrp_production` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_mrp_mo_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_mrp_production_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, DELETE ON `mercaboy`.`llx_element_element` TO 'erp_node'@'127.0.0.1';
-- Solo si la base tiene llx_categorie_mo (mercavil no la tiene: el servicio la salta):
-- GRANT SELECT, DELETE ON `mercaboy`.`llx_categorie_mo` TO 'erp_node'@'127.0.0.1';

-- ── Fase 4b: consumir y producir (mueve stock) ───────────────────────────────────────────────
-- Consumir / producir: una fila consumed / produced en llx_mrp_production (INSERT, concedido en
-- 4a) y, si el producto mueve stock, un movimiento con MovimientosStockService.registrar:
-- llx_stock_mouvement (INSERT), llx_product_stock (INSERT / UPDATE / DELETE de la fila en 0),
-- llx_product (UPDATE de pmp y stock) y la cola de la tienda llx_integrosecommerce_product. Esos
-- permisos ya los dan sql/2026-11-29_productos-pos.sql y sql/2026-12-01_ficha-productos-web.sql
-- (toma física, traslados, compras); se repiten por si se ejecuta solo este script.
-- Anular un consumo o producción, eliminar líneas desde la producción y cancelar devolviendo el
-- stock: movimiento contrario con registrar y DELETE en llx_mrp_production (+ _extrafields,
-- concedidos en 4a). Cambio de estado (en curso / producida / cancelada): UPDATE llx_mrp_mo (4a).
-- Evento de agenda y auditoría de integros: concedidos en la fase 2b.
-- Sin contabilidad (como el ERP clásico) y sin lotes: no escribe llx_product_lot ni
-- llx_product_batch (los productos por lotes se rechazan con 409).
-- Solo se leen: llx_stock_mouvement (para revertir), llx_product_association (kits),
-- llx_entrepot y llx_const (cubiertos por el SELECT general). El candado con nombre (GET_LOCK)
-- no necesita permiso.
GRANT INSERT ON `mercaboy`.`llx_stock_mouvement` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_stock_mouvement_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_product_stock` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_product` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integrosecommerce_product` TO 'erp_node'@'127.0.0.1';
