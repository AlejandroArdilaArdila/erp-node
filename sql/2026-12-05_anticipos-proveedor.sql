-- ===================================================================
-- Anticipos a proveedores (comprobante de egreso tipo 2) y su aplicación al pagar facturas
-- (compras etapa 4c, EgresosLibresService.registrarAnticipo y EgresosProveedorService.registrar con
-- `anticipos`).
--
-- Decisión del usuario (2026-12-05): subcuenta auxiliar 13300501 bajo 133005 "A PROVEEDORES"
-- (anticipos y avances), con la misma configuración que su cuenta madre, y la constante de integros
-- INTEGROS_CUENTA_ANTICIPO_EGRESO apuntando a ella (la que se configura en Integros › Configuración
-- › Contabilidad).
--
-- Solo inserta lo que no existe: si la subcuenta o la constante ya están, no las cambia.
-- Permiso nuevo: INSERT en llx_integros_comprobantes_egresos_anticipos (qué anticipo aplica cada
-- egreso que paga facturas).
--
-- Cambiar `mercaboy` y el host de erp_node si aplica. PROPUESTA: revisar y ejecutar a mano.
-- erp-node nunca hace ALTER/GRANT ni escribe configuración desde código.
-- ===================================================================

USE `mercaboy`;

INSERT INTO llx_cuentas_contables (codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta,
  fk_clasificacion, tercero, inflacion, oculto, moneda_extranjera, fk_impuesto, fk_tercero, base,
  porcentaje, estado, concepto_autorretencion)
SELECT '13300501', 'ANTICIPOS A PROVEEDORES', p.codigo,
  p.fk_tipo_cuenta, p.fk_grupo_cuenta, p.fk_clasificacion, p.tercero, p.inflacion, p.oculto,
  p.moneda_extranjera, p.fk_impuesto, p.fk_tercero, p.base, p.porcentaje, p.estado,
  p.concepto_autorretencion
FROM llx_cuentas_contables p
WHERE p.codigo = '133005'
  AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables c WHERE c.codigo = '13300501')
LIMIT 1;

INSERT INTO llx_const (name, entity, value, type, visible, note)
SELECT 'INTEGROS_CUENTA_ANTICIPO_EGRESO', 1, '13300501', 'chaine', 0,
  'Cuenta de los anticipos a proveedores (comprobante de egreso tipo anticipo)'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM llx_const
                   WHERE name = 'INTEGROS_CUENTA_ANTICIPO_EGRESO' AND entity = 1);

GRANT INSERT ON `mercaboy`.`llx_integros_comprobantes_egresos_anticipos` TO 'erp_node'@'127.0.0.1';

-- Verificación
SELECT codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta FROM llx_cuentas_contables
WHERE codigo IN ('133005', '13300501');
SELECT name, value FROM llx_const WHERE name = 'INTEGROS_CUENTA_ANTICIPO_EGRESO';
