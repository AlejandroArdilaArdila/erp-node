-- Solicitud de certificados de retención por correo desde erp-node
-- (Contabilidad › Retenciones que me practicaron › Solicitar certificados), fase 2b.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- El ajuste de diferencias (nota contable) y el cargue de certificados desde Excel no necesitan
-- permisos nuevos: usan las tablas de notas, del libro y de certificados, que ya los tienen.
GRANT INSERT ON `mercaboy`.`llx_integros_ret_solicitud` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
