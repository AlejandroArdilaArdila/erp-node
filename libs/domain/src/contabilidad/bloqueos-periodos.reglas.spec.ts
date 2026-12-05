import {
  accionLegible,
  cuentasRevisionTercero,
  describirBloqueo,
  describirRango,
  diaCierreAutomatico,
  diasAvisoCierre,
  maxHorasReapertura,
} from './bloqueos-periodos.reglas.js';

describe('reglas de bloqueos de periodos', () => {
  // Vectores de integrosPeriodoDescribirRango (PHP real, sql/diagnostico/php/bloqueos-periodos-copia.php)
  it.each([
    ['2026-09-01', '2026-09-30', 'septiembre de 2026'],
    ['2025-12-01', '2026-02-28', 'diciembre de 2025 a febrero de 2026'],
    ['2026-08-01', '2026-09-30', 'agosto a septiembre de 2026'],
    ['1900-01-01', '2026-09-30', 'el periodo hasta el 30/09/2026'],
    ['2026-09-05', '2026-09-20', 'el periodo del 05/09/2026 al 20/09/2026'],
    ['2024-02-01', '2024-02-29', 'febrero de 2024'],
  ])('describe %s a %s como integros', (desde, hasta, texto) => {
    expect(describirRango(desde, hasta)).toBe(texto);
  });

  it('el periodo 13 es el cierre anual del año', () => {
    expect(describirBloqueo({ modo: 'periodo13', desde: '2025-01-01', hasta: '2025-12-31' })).toBe(
      'periodo 13 (cierre anual) de 2025',
    );
  });

  it('acciones conocidas con nombre y las desconocidas tal cual', () => {
    expect(accionLegible('reapertura')).toBe('Reapertura');
    expect(accionLegible('accion_nueva')).toBe('accion_nueva');
  });

  it('cuentas por tercero: por defecto 13,22,23,2805; "-" es ninguna', () => {
    expect(cuentasRevisionTercero(undefined)).toEqual(['13', '22', '23', '2805']);
    expect(cuentasRevisionTercero(' 13, x ,2805')).toEqual(['13', '2805']);
    expect(cuentasRevisionTercero('-')).toEqual([]);
  });

  it('valores fuera de rango vuelven al valor por defecto', () => {
    expect(maxHorasReapertura('30')).toBe(5);
    expect(maxHorasReapertura('8')).toBe(8);
    expect(diaCierreAutomatico('0')).toBe(8);
    expect(diaCierreAutomatico('28')).toBe(28);
    expect(diasAvisoCierre('11')).toBe(3);
    expect(diasAvisoCierre('0')).toBe(0);
  });
});
