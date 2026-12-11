-- Bodega (EWM) · Diseño de la bodega en erp-node (reemplaza
-- custom/integrosewm/src/pasillos/pasillosform.php): crear, cambiar, mover y eliminar pasillos
-- escribe en llx_ewm_pasillo; configurar racks (y borrar el de un lado que se quita) en
-- llx_ewm_rack; las categorías de rack (el diccionario) en llx_c_categorias_rack.
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_ewm_pasillo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_ewm_rack` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_c_categorias_rack` TO 'erp_node'@'127.0.0.1';
