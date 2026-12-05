-- ===================================================================
-- Permisos de erp-node para el envío a la DIAN (fase 4, etapa 2: docs/envio-dian.md)
--
-- EnvioDianService registra el resultado de cada envío: actualiza la transacción
-- DIAN (estado, respuesta, CUFE/CUDE), guarda el log de la DIAN (y, al aceptarse,
-- borra los logs de error anteriores; con la regla 90 aprueba el log del envío
-- que la DIAN sí aceptó) y deja la constancia en la auditoría.
--
-- No hace falta mientras el envío siga en Dolibarr: nada llama al servicio hasta
-- la etapa 3 (cola). Aplicar con la etapa 3, en la base de cada cliente.
-- Cambiar `mercaboy` por la base y el host por el de erp-node (en este servidor,
-- 'localhost' y '127.0.0.1').
--
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

-- Ya concedidos antes (pdfDian / venta POS): UPDATE en las transacciones de facturas y POS.
GRANT UPDATE ON `mercaboy`.`llx_facturacione_config_factura_transaccion_dian` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_facturacione_config_factura_pos_transaccion_dian` TO 'erp_node'@'127.0.0.1';

-- Nuevos:
GRANT UPDATE ON `mercaboy`.`llx_facturacione_config_cuenta_cobro_transaccion_dian` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_log_dian` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_auditoria_cambios` TO 'erp_node'@'127.0.0.1';

-- Repetir las tres líneas "Nuevos" con 'erp_node'@'localhost' si existe ese usuario.
