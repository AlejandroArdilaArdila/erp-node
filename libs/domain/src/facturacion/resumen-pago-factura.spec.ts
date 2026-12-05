import { resumenPagoFactura } from './resumen-pago-factura.js';

const cuentas = new Map([
  [3, { label: 'Efectivo', ref: 'LIQ' }],
  [8, { label: 'NEQUI (WOMPI)', ref: 'WOMPI_NEQUI' }],
  [20, { label: 'CRÉDITO', ref: 'CREDITO' }],
]);
const base = { cuentas, modoPagoCodigo: null, modoPagoLibelle: null, efectivo: 0, regreso: 0 };

describe('resumenPagoFactura (listFacturas de integros)', () => {
  it('pago sin cuenta bancaria de una venta con un solo método: ese método; cambio en efectivo', () => {
    // MBOY100009: venta de 11.500 pagada con 20.000, cambio 8.500; el pago quedó sin cuenta (PRE).
    const r = resumenPagoFactura({
      ...base,
      metodoPagoJson: '[{"dian": "0", "valor": 20000, "metodo": "Efectivo", "idMetodo": 3}]',
      pagos: [
        {
          valor: '20000.00000000',
          fecha: '2026-11-27 18:12:00',
          codigo: 'PRE',
          libelle: 'Direct Debit',
          cuentaRef: null,
          cuentaLabel: null,
        },
      ],
      regreso: '8500',
    });
    expect(r).toEqual({
      principal: 'Efectivo',
      venta: [{ metodo: 'Efectivo', valor: '20000' }],
      pagos: [{ metodo: 'Efectivo', valor: '20000', fecha: '2026-11-27 18:12:00' }],
      efectivo: { recibido: '20000', cambio: '8500' },
      credito: null,
    });
  });

  it('venta a crédito: solicitado, pagado y pendiente; varios métodos sin cuenta → tipo traducido', () => {
    const r = resumenPagoFactura({
      ...base,
      metodoPagoJson: '[{"valor": 50000, "idMetodo": 20}, {"valor": 10000, "idMetodo": 8}]',
      pagos: [
        {
          valor: '15000',
          fecha: '2026-12-01 10:00:00',
          codigo: 'LIQ',
          libelle: 'Cash',
          cuentaRef: null,
          cuentaLabel: null,
        },
      ],
    });
    expect(r.principal).toBe('CRÉDITO, NEQUI (WOMPI)');
    expect(r.pagos[0].metodo).toBe('Efectivo');
    expect(r.credito).toEqual({ solicitado: '50000', pagado: '15000', pendiente: '35000' });
    expect(r.efectivo).toBeNull();
  });

  it('sin JSON: el modo de pago de la factura (traducido) o los pagos', () => {
    expect(
      resumenPagoFactura({
        ...base,
        metodoPagoJson: null,
        pagos: [],
        modoPagoCodigo: 'VIR',
        modoPagoLibelle: 'Transfer',
      }).principal,
    ).toBe('Transferencia bancaria');
    expect(
      resumenPagoFactura({ ...base, metodoPagoJson: 'no es json', pagos: [] }).principal,
    ).toBeNull();
  });
});
