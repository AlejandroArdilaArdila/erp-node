-- ===================================================================
-- Índice único en llx_integrospos_terminal_aperturacierre.ref_local
-- (idempotencia de la apertura de caja, ADR 0004 regla 5)
--
-- erp-node ya serializa la apertura por usuario con un candado con nombre,
-- pero el índice es la garantía definitiva, también frente a apipos y a
-- cualquier otro proceso que inserte aperturas.
--
-- PROPUESTA: revisar y ejecutar a mano en la base de cada cliente, con respaldo.
-- erp-node nunca hace ALTER desde código (CLAUDE.md).
-- ===================================================================

-- 1. apipos guarda '' cuando la apertura no trae ref_local; erp-node guarda NULL.
--    Un índice único admite muchos NULL pero solo un ''.
SELECT COUNT(*) AS aperturas_con_ref_vacio
FROM llx_integrospos_terminal_aperturacierre
WHERE ref_local = '';

-- 2. Duplicados que impedirían crear el índice (deben quedar en 0 filas).
SELECT ref_local, COUNT(*) AS veces, GROUP_CONCAT(rowid ORDER BY rowid) AS rowids
FROM llx_integrospos_terminal_aperturacierre
WHERE ref_local IS NOT NULL AND ref_local <> ''
GROUP BY ref_local
HAVING COUNT(*) > 1;
-- Si hay duplicados: decidir con el equipo cuál conservar (las ventas apuntan a
-- la apertura por llx_facture_extrafields.fk_apertura) antes de seguir.

-- 3. Con 0 duplicados:
-- UPDATE llx_integrospos_terminal_aperturacierre SET ref_local = NULL WHERE ref_local = '';
-- ALTER TABLE llx_integrospos_terminal_aperturacierre
--   ADD UNIQUE INDEX uk_aperturacierre_ref_local (ref_local);

-- 4. Antes del paso 3, apipos también debe guardar NULL en vez de '' (si no, la
--    segunda apertura sin ref_local fallará con error de clave duplicada):
--    en AperturaCierreService::entradaCaja, `$apertura->ref_local = $refLocal !== '' ? $refLocal : null;`

-- =============================================================================
-- APLICADO en mercaboy (localhost) el 2026-11-29, con otra forma: un índice único
-- FUNCIONAL que trata '' como NULL, así no hace falta cambiar apipos ni Dolibarr
-- (custom/integrospos/class/api_cashcontrol.class.php también guarda ''):
--
--   ALTER TABLE llx_integrospos_terminal_aperturacierre
--     ADD UNIQUE INDEX uk_aperturacierre_ref_local ((NULLIF(ref_local, '')));
--
-- Requiere MySQL 8.0.13 o superior. Probado: '' y NULL repetidos entran; un
-- ref_local repetido da 1062 (erp-node responde con la apertura existente).
-- =============================================================================
