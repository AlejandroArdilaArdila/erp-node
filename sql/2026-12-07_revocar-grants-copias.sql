-- Quita a erp_node los GRANT sobre copias de prueba de mercaboy que ya se borraron.
-- Lo aplica una persona (erp-node nunca hace GRANT/REVOKE desde el código). Idempotente
-- (REVOKE IF EXISTS, MySQL 8.0.30+). NO toca mercaboy ni mercaboy_prueba_esp (copia del usuario).
--
-- Al 2026-12-07 ninguna de estas bases existe. Los comparadores crean un usuario limitado propio y
-- lo borran al terminar; estos GRANT a erp_node quedaron de pruebas anteriores.
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_asp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_ats`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_bsp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_bts`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_csp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_cts`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_ets`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_gsp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_gts`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_jsp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_jts`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_nsp`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_nts`.* FROM 'erp_node'@'127.0.0.1';
REVOKE IF EXISTS ALL PRIVILEGES ON `mercaboy_prueba_sust`.* FROM 'erp_node'@'127.0.0.1';

-- Verificación: solo deben quedar mercaboy y mercaboy_prueba_esp.
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
