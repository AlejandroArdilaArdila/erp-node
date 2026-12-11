-- ===================================================================
-- Línea base del área Product Manager (docs/product-manager.md, fase 0). SOLO LECTURA.
--
--   mysql -h <host> -u <usuario> <base> --table < sql/diagnostico/linea-base-pm.sql
--
-- Solo SELECT: no cambia datos ni esquema. Tope de 10 s por consulta. Anotar los resultados en
-- docs/product-manager.md (sección "Línea base") al correrlo antes y después de cada fase.
-- ===================================================================

SET SESSION max_execution_time = 10000;

-- (1) Productos cuyo stock total (llx_product.stock) no coincide con la suma por bodega
--     (llx_product_stock.reel). Resumen por tipo (0 producto, 1 servicio) y las 20 mayores.
SELECT d.tipo, COUNT(*) AS productos_descuadrados, ROUND(SUM(ABS(d.diferencia)), 2) AS diferencia_abs
FROM (
  SELECT p.rowid, p.fk_product_type AS tipo,
         COALESCE(p.stock, 0) - COALESCE((SELECT SUM(ps.reel) FROM llx_product_stock ps
                                          WHERE ps.fk_product = p.rowid), 0) AS diferencia
  FROM llx_product p
) d
WHERE ABS(d.diferencia) > 0.0001
GROUP BY d.tipo;

SELECT p.rowid, p.ref, p.fk_product_type AS tipo, p.stock AS stock_producto,
       COALESCE(SUM(ps.reel), 0) AS suma_bodegas
FROM llx_product p
LEFT JOIN llx_product_stock ps ON ps.fk_product = p.rowid
GROUP BY p.rowid, p.ref, p.fk_product_type, p.stock
HAVING ABS(COALESCE(p.stock, 0) - COALESCE(SUM(ps.reel), 0)) > 0.0001
ORDER BY ABS(COALESCE(p.stock, 0) - COALESCE(SUM(ps.reel), 0)) DESC
LIMIT 20;

-- (2) Servicios (fk_product_type = 1) con inventario: movimientos por tipo de origen (la venta POS
--     descuenta stock también de servicios: origintype 'facture') y filas de existencias.
SELECT COALESCE(m.origintype, '(sin origen)') AS origen, COUNT(*) AS movimientos,
       COUNT(DISTINCT m.fk_product) AS servicios, MIN(m.datem) AS primero, MAX(m.datem) AS ultimo
FROM llx_stock_mouvement m
JOIN llx_product p ON p.rowid = m.fk_product AND p.fk_product_type = 1
GROUP BY m.origintype
ORDER BY movimientos DESC;

SELECT COUNT(*) AS filas_existencias_servicios,
       SUM(ps.reel <> 0) AS filas_distintas_de_cero,
       SUM(ps.reel < 0) AS filas_negativas,
       COUNT(DISTINCT ps.fk_product) AS servicios
FROM llx_product_stock ps
JOIN llx_product p ON p.rowid = ps.fk_product AND p.fk_product_type = 1;

-- (3) Referencias repetidas de órdenes de fabricación (la ref debería ser única por entidad).
SELECT entity, ref, COUNT(*) AS veces
FROM llx_mrp_mo
GROUP BY entity, ref
HAVING COUNT(*) > 1;

SELECT status, COUNT(*) AS ordenes FROM llx_mrp_mo GROUP BY status;

-- (4) Integridad mrp_production <-> stock_mouvement (para las fases 4a/4b).
--  a) Consumos/producciones hechos sin movimiento de inventario o con un movimiento que no existe
--     (salvo las líneas con disable_stock_change = 1, que no mueven stock).
SELECT mp.role,
       SUM(mp.fk_stock_movement IS NULL AND COALESCE(mp.disable_stock_change, 0) = 0) AS sin_movimiento,
       SUM(mp.fk_stock_movement IS NOT NULL AND sm.rowid IS NULL) AS movimiento_inexistente,
       COUNT(*) AS lineas
FROM llx_mrp_production mp
LEFT JOIN llx_stock_mouvement sm ON sm.rowid = mp.fk_stock_movement
WHERE mp.role IN ('consumed', 'produced')
GROUP BY mp.role;

--  b) Movimientos con origen 'mo' cuya orden ya no existe, y movimientos de una orden que ninguna
--     línea de mrp_production referencia.
SELECT SUM(mo.rowid IS NULL) AS movimientos_orden_inexistente,
       SUM(mo.rowid IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM llx_mrp_production mp WHERE mp.fk_stock_movement = sm.rowid)) AS movimientos_sin_linea,
       COUNT(*) AS movimientos_mo
FROM llx_stock_mouvement sm
LEFT JOIN llx_mrp_mo mo ON mo.rowid = sm.fk_origin
WHERE sm.origintype = 'mo';

--  c) Cantidad de la línea distinta de la del movimiento (consumo negativo, producción positiva).
SELECT COUNT(*) AS lineas_con_cantidad_distinta
FROM llx_mrp_production mp
JOIN llx_stock_mouvement sm ON sm.rowid = mp.fk_stock_movement
WHERE mp.role IN ('consumed', 'produced')
  AND ABS(ABS(sm.value) - ABS(mp.qty)) > 0.0001;

-- (5) Contexto: listas de materiales y puestos de trabajo existentes.
SELECT status, bomtype, COUNT(*) AS listas FROM llx_bom_bom GROUP BY status, bomtype;
SELECT COUNT(*) AS lineas_bom, SUM(fk_bom_child IS NOT NULL) AS con_sublista FROM llx_bom_bomline;
SELECT COUNT(*) AS puestos_trabajo FROM llx_workstation_workstation;
