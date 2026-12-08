import { Decimal } from '@erp/shared';
import { calcularCesantias, type EmpleadoCesantias, refCesantia } from './cesantias.js';

const d = (s: string) => Decimal.desdeTexto(s);
const valores = { smmlv: d('1423500'), auxilio: d('200000') };

const empleado = (sobre: Partial<EmpleadoCesantias> = {}): EmpleadoCesantias => ({
  idUsuario: 3,
  ingreso: '2020-03-01',
  salario: d('2000000'),
  tipoContrato: 104,
  viveCerca: false,
  devengadoNeto: d('24000000'),
  diasLiquidados: 360,
  novedades: [],
  ...sobre,
});

describe('Cesantías: armado con la librería de prestaciones', () => {
  it('año completo: promedio de lo liquidado + auxilio, 360 días', () => {
    const c = calcularCesantias(empleado(), 2025, valores, '2026-01-15');
    expect(c.inicio).toBe('2025-01-01');
    expect(c.corte).toBe('2025-12-31');
    expect(c.dias).toBe(360);
    // promedio 24.000.000 / 360 × 30 = 2.000.000 + auxilio 200.000
    expect(c.base.toString()).toBe('2200000');
    expect(c.origenBase).toBe('promedio');
    expect(c.cesantias.toString()).toBe('2200000');
    // 2.200.000 × 360 × 12 % / 360
    expect(c.intereses.toString()).toBe('264000');
    expect(c.proyectado).toBe(false);
  });

  it('ingreso a mitad de año, novedades no computables y sin auxilio (vive cerca)', () => {
    const c = calcularCesantias(
      empleado({
        ingreso: '2025-07-01',
        viveCerca: true,
        devengadoNeto: d('12000000'),
        diasLiquidados: 180,
        novedades: [{ tipo: 'licencia_no_remunerada', desde: '2025-08-01', hasta: '2025-08-10' }],
      }),
      2025,
      valores,
      '2026-01-15',
    );
    expect(c.inicio).toBe('2025-07-01');
    expect(c.dias).toBe(170);
    expect(c.base.toString()).toBe('2000000');
    expect(c.auxilio.toString()).toBe('0');
    // 2.000.000 × 170 / 360 = 944.444,44 → 944.444
    expect(c.cesantias.toString()).toBe('944444');
    // 944.444 × 170 × 0,12 / 360 = 53.518,49 → 53.518
    expect(c.intereses.toString()).toBe('53518');
  });

  it('sin nóminas en el año usa el salario; salario > 2 SMMLV no lleva auxilio', () => {
    const c = calcularCesantias(
      empleado({ salario: d('3000000'), devengadoNeto: d('0'), diasLiquidados: 0 }),
      2025,
      valores,
      '2026-01-15',
    );
    expect(c.origenBase).toBe('ultimo');
    expect(c.base.toString()).toBe('3000000');
  });

  it('base corregida a mano y proyección del año en curso', () => {
    const c = calcularCesantias(empleado(), 2026, valores, '2026-12-08', d('1800000'));
    expect(c.origenBase).toBe('manual');
    expect(c.base.toString()).toBe('1800000');
    expect(c.cesantias.toString()).toBe('1800000');
    expect(c.proyectado).toBe(true);
  });

  it('contrato civil: sin cesantías', () => {
    const c = calcularCesantias(empleado({ tipoContrato: 106 }), 2025, valores, '2026-01-15');
    expect(c.cesantias.toString()).toBe('0');
    expect(c.intereses.toString()).toBe('0');
  });

  it('referencia visible', () => {
    expect(refCesantia(12)).toBe('CES-00012');
  });
});
