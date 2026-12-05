import {
  diferencia,
  egresoListo,
  totalCreditos,
  totalDebitos,
  valorLineaValido,
} from './egreso-libre-logica';

const l = (debito: string, credito = '', cuenta = '51953001') => ({
  cuenta,
  detalle: 'x',
  descripcion: 'x',
  debito,
  credito,
});

describe('egreso libre', () => {
  it('cada línea lleva débito o crédito, solo uno', () => {
    expect(valorLineaValido(l('100'))).toBe(true);
    expect(valorLineaValido(l('', '25,5'))).toBe(true);
    expect(valorLineaValido(l('100', '25'))).toBe(false);
    expect(valorLineaValido(l('', ''))).toBe(false);
    expect(valorLineaValido(l('abc'))).toBe(false);
  });

  it('débitos = créditos de las líneas + lo que sale de los bancos', () => {
    const lineas = [l('1000'), l('', '25')];
    const medios = [{ idCuenta: 5, valor: '975' }];
    expect(totalDebitos(lineas)).toBe(100000);
    expect(totalCreditos(lineas, medios)).toBe(100000);
    expect(diferencia(lineas, medios)).toBe(0);
    expect(diferencia(lineas, [{ idCuenta: 5, valor: '974' }])).toBe(100);
  });

  it('listo: tercero, fecha, líneas completas, medios sin repetir y cuadra al centavo', () => {
    const lineas = [l('1000'), l('', '25')];
    const medios = [{ idCuenta: 5, valor: '975' }];
    expect(egresoListo(139, '2026-12-05', lineas, medios)).toBe(true);
    expect(egresoListo(null, '2026-12-05', lineas, medios)).toBe(false);
    expect(egresoListo(139, '2026-12-05', lineas, [{ idCuenta: 5, valor: '974.99' }])).toBe(false);
    expect(
      egresoListo(139, '2026-12-05', [{ ...l('1000'), detalle: ' ' }, l('', '25')], medios),
    ).toBe(false);
    expect(
      egresoListo(
        139,
        '2026-12-05',
        [l('1000')],
        [
          { idCuenta: 5, valor: '500' },
          { idCuenta: 5, valor: '500' },
        ],
      ),
    ).toBe(false);
    // Sin medios de pago (reclasificación): solo cuadran las líneas.
    expect(egresoListo(139, '2026-12-05', [l('10'), l('', '10')], [])).toBe(true);
  });
});
