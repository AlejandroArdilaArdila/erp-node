-- ===================================================================
-- Descuento por pronto pago al pagar facturas de proveedor con comprobante de egreso
-- (compras etapa 4c, EgresosProveedorService.registrar con `descuento`).
--
-- Decisión del usuario (2026-12-05): subcuenta auxiliar 42104001 bajo 421040 "DESCUENTOS
-- COMERCIALES CONDICIONADOS" (ingreso financiero), con la misma configuración que su cuenta madre,
-- y la constante de integros INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR apuntando a ella (la misma
-- que se configura en Integros › Configuración › Contabilidad).
--
-- Solo inserta lo que no existe: si la subcuenta o la constante ya están, no las cambia.
-- Permisos: erp_node ya tiene INSERT en llx_integros_comprobantes_egresos_movimientos; no hace
-- falta GRANT nuevo.
--
-- Cambiar `mercaboy` si aplica. PROPUESTA: revisar y ejecutar a mano.
-- erp-node nunca hace ALTER/GRANT ni escribe configuración desde código.
-- ===================================================================

USE `mercaboy`;

INSERT INTO llx_cuentas_contables (codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta,
  fk_clasificacion, tercero, inflacion, oculto, moneda_extranjera, fk_impuesto, fk_tercero, base,
  porcentaje, estado, concepto_autorretencion)
SELECT '42104001', 'DESCUENTOS COMERCIALES CONDICIONADOS - PRONTO PAGO PROVEEDORES', p.codigo,
  p.fk_tipo_cuenta, p.fk_grupo_cuenta, p.fk_clasificacion, p.tercero, p.inflacion, p.oculto,
  p.moneda_extranjera, p.fk_impuesto, p.fk_tercero, p.base, p.porcentaje, p.estado,
  p.concepto_autorretencion
FROM llx_cuentas_contables p
WHERE p.codigo = '421040'
  AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables c WHERE c.codigo = '42104001')
LIMIT 1;

INSERT INTO llx_const (name, entity, value, type, visible, note)
SELECT 'INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR', 1, '42104001', 'chaine', 0,
  'Cuenta del descuento por pronto pago recibido de proveedores'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM llx_const
                   WHERE name = 'INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR' AND entity = 1);

-- Verificación
SELECT codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta FROM llx_cuentas_contables
WHERE codigo IN ('421040', '42104001');
SELECT name, value FROM llx_const WHERE name = 'INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR';
