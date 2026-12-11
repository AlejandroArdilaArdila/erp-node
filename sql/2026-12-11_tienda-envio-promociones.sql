-- Tienda en línea · EN2 envío de clientes y promociones desde erp-node (reemplaza el envío de
-- EcommerceSync::syncPromotion y deletePromotion del módulo integrosecommerce): el resultado de
-- cada promoción se guarda en llx_integrosecommerce_promotion (borrarla de la tienda la deja como
-- «borrado» en esa fila, no la quita). La cola de clientes (llx_integrosecommerce_customer) ya tiene INSERT y UPDATE.
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT, UPDATE ON `mercaboy`.`llx_integrosecommerce_promotion` TO 'erp_node'@'127.0.0.1';
