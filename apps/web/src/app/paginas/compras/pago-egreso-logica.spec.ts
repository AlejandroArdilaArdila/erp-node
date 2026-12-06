import {
  anticipoValido,
  centavos,
  diasParaVencer,
  estadoVencimiento,
  pagoListo,
  porRepartir,
  textoCentavos,
  totalAPagar,
  valorValido,
} from './pago-egreso-logica';

const f = (id: number, pendiente: string, valor: string, marcada = true) => ({
  id,
  pendiente,
  valor,
  marcada,
});

describe('pago con egreso', () => {
  it('centavos exactos (coma o punto decimal)', () => {
    expect(centavos('1250,5')).toBe(125050);
    expect(centavos('0.1')).toBe(10);
    expect(centavos('7872119.78')).toBe(787211978);
    expect(centavos('1.234,5')).toBeNull();
    expect(centavos('abc')).toBeNull();
    expect(textoCentavos(125050)).toBe('1250.50');
    expect(textoCentavos(5)).toBe('0.05');
  });

  it('el valor a pagar no supera lo pendiente', () => {
    expect(valorValido(f(1, '100.00', '100'))).toBe(true);
    expect(valorValido(f(1, '100.00', '100.01'))).toBe(false);
    expect(valorValido(f(1, '100.00', '0'))).toBe(false);
  });

  it('total de lo marcado y lo que falta repartir entre los medios', () => {
    const facturas = [f(1, '100', '60'), f(2, '50', '50'), f(3, '10', '10', false)];
    expect(totalAPagar(facturas)).toBe(11000);
    expect(porRepartir(facturas, [{ idCuenta: 5, valor: '100' }])).toBe(1000);
    expect(porRepartir(facturas, [{ idCuenta: 5, valor: '120' }])).toBe(-1000);
  });

  it('listo: medios con cuenta distinta que suman lo pagado', () => {
    const facturas = [f(1, '100', '100')];
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '100' }], '2026-12-05')).toBe(true);
    expect(
      pagoListo(
        facturas,
        [
          { idCuenta: 5, valor: '60' },
          { idCuenta: 3, valor: '40' },
        ],
        '2026-12-05',
      ),
    ).toBe(true);
    expect(
      pagoListo(
        facturas,
        [
          { idCuenta: 5, valor: '60' },
          { idCuenta: 5, valor: '40' },
        ],
        '2026-12-05',
      ),
    ).toBe(false);
    expect(pagoListo(facturas, [{ idCuenta: null, valor: '100' }], '2026-12-05')).toBe(false);
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '99' }], '2026-12-05')).toBe(false);
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '100' }], '')).toBe(false);
    expect(pagoListo([f(1, '100', '100', false)], [{ idCuenta: 5, valor: '100' }], '2026-12-05')).toBe(
      false,
    );
  });

  it('anticipos: dentro del saldo, cuentan en el cuadre y permiten pagar sin medios', () => {
    const facturas = [f(1, '1000', '1000')];
    const a = (valor: string, saldo = '500') => ({ id: 60, saldo, valor });
    expect(anticipoValido(a(''))).toBe(true);
    expect(anticipoValido(a('500'))).toBe(true);
    expect(anticipoValido(a('500.01'))).toBe(false);
    expect(porRepartir(facturas, [{ idCuenta: 5, valor: '600' }], [a('400')])).toBe(0);
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '600' }], '2026-12-05', [a('400')])).toBe(true);
    expect(pagoListo([f(1, '400', '400')], [], '2026-12-05', [a('400')])).toBe(true);
    expect(pagoListo([f(1, '400', '400')], [], '2026-12-05', [a('')])).toBe(false);
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '400' }], '2026-12-05', [a('600', '600.00')])).toBe(true);
    expect(pagoListo(facturas, [{ idCuenta: 5, valor: '400' }], '2026-12-05', [a('600')])).toBe(false);
  });
});

describe('vencimiento', () => {
  it('rojo si vence hoy o ya pasó, naranja a 5 días o menos, verde si falta más', () => {
    expect(estadoVencimiento('2026-12-01', '2026-12-06')).toBe('vencida');
    expect(estadoVencimiento('2026-12-06', '2026-12-06')).toBe('vencida');
    expect(estadoVencimiento('2026-12-07', '2026-12-06')).toBe('por-vencer');
    expect(estadoVencimiento('2026-12-11', '2026-12-06')).toBe('por-vencer');
    expect(estadoVencimiento('2026-12-12', '2026-12-06')).toBe('al-dia');
    expect(estadoVencimiento(null, '2026-12-06')).toBeNull();
  });

  it('cuenta días de calendario, también entre meses y años', () => {
    expect(diasParaVencer('2027-01-02', '2026-12-30')).toBe(3);
    expect(diasParaVencer('2026-11-30', '2026-12-01')).toBe(-1);
  });
});
