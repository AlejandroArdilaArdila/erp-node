import { mesesAntes } from './dotacion.js';
import {
  fechasSugeridas,
  proximaFechaLimite,
  validarConfig,
  contratosConDerecho,
  leerConfig,
} from './dotacion-config.reglas.js';

describe('dotación: fechas', () => {
  it('mesesAntes ajusta al último día del mes (Dolibarr se desbordaba al mes siguiente)', () => {
    expect(mesesAntes('2026-05-31', 3)).toBe('2026-02-28');
    expect(mesesAntes('2026-03-15', 3)).toBe('2025-12-15');
    expect(mesesAntes('2024-05-31', 3)).toBe('2024-02-29');
  });

  it('próxima fecha límite y fechas sugeridas sin las ya abiertas ni las muy viejas', () => {
    expect(proximaFechaLimite(['04-30', '08-31', '12-20'], '2026-09-01')).toBe('2026-12-20');
    expect(proximaFechaLimite(['04-30', '08-31', '12-20'], '2026-12-21')).toBe('2027-04-30');
    const s = fechasSugeridas(['04-30', '08-31', '12-20'], ['2026-08-31'], '2026-09-10');
    expect(s.map((x) => x.fecha)).toEqual(['2026-12-20', '2027-04-30', '2027-08-31', '2027-12-20']);
  });
});

describe('dotación: configuración', () => {
  it('lee las constantes con los valores por defecto de Dolibarr', () => {
    const c = leerConfig(new Map());
    expect(c).toMatchObject({
      activa: 0,
      forma: 'TARJETA',
      tope_smmlv: '2',
      meses_minimos: 3,
      fechas: ['04-30', '08-31', '12-20'],
      contratos: null,
      moduloStock: false,
      contabilizarAuto: false,
    });
    const c2 = leerConfig(
      new Map([
        ['NOMINA_DOTACION_ACTIVA', '1'],
        ['NOMINA_DOTACION_FORMA', 'FISICA'],
        ['NOMINA_DOTACION_CONTRATOS', '1,3'],
        ['MAIN_MODULE_STOCK', '1'],
        ['INTEGROS_STOCK_CONTABILIZAR_AUTO', '1'],
      ]),
    );
    expect(c2).toMatchObject({
      activa: 1,
      forma: 'FISICA',
      contratos: [1, 3],
      contabilizarAuto: true,
    });
  });

  it('contratos con derecho: por defecto todos menos prestación, honorarios y aprendizaje', () => {
    const filas = [
      { id: 1, descripcion: 'Término indefinido' },
      { id: 2, descripcion: 'Prestación de servicios' },
      { id: 3, descripcion: 'Contrato de aprendizaje' },
    ];
    expect(contratosConDerecho(filas, null).map((c) => c.aplica)).toEqual([true, false, false]);
    expect(contratosConDerecho(filas, [2]).map((c) => c.aplica)).toEqual([false, true, false]);
  });

  it('validarConfig rechaza una forma inválida sin escribir nada', () => {
    const r = validarConfig({ activa: 1, forma: 'EFECTIVO' });
    expect(r.ok).toBe(false);
  });
});
