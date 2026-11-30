import { describe, expect, it } from 'vitest';
import { aTexto8, decimal8, PARAMETROS_VALIDAR_FACTURA_POS } from './venta-pos-nativa.js';

describe('VentaPosNativa: DECIMAL(24,8) exacto', () => {
  it('convierte texto de MySQL a entero de 1e-8 y de vuelta, sin flotantes', () => {
    expect(decimal8('115450.00000000')).toBe(11545000000000n);
    expect(decimal8('-10.5')).toBe(-1050000000n);
    expect(decimal8(null)).toBe(0n);
    expect(aTexto8(decimal8('115450.00000000') - decimal8('10.00000000'))).toBe('115440.00000000');
    expect(aTexto8(decimal8('0.1') + decimal8('0.2'))).toBe('0.30000000');
    expect(aTexto8(-1000000n)).toBe('-0.01000000');
  });

  it('los 50 parámetros de sp_pos_validar_factura_pos, en el orden de la base', () => {
    expect(PARAMETROS_VALIDAR_FACTURA_POS).toHaveLength(50);
    expect(PARAMETROS_VALIDAR_FACTURA_POS[0]).toBe('fk_facture');
    expect(PARAMETROS_VALIDAR_FACTURA_POS[49]).toBe('nota_facturacion');
  });
});
