import {
  errorPartidaDobleEgreso,
  movimientosEgreso,
  repartirAbonoProveedor,
} from './asiento-egreso.js';

const banco = (cuenta: string, valor: string) => ({
  cuenta,
  nombre: `Banco ${cuenta}`,
  grupo: 2,
  valor,
});

describe('asiento del comprobante de egreso', () => {
  it('crédito a cada banco y débito a la cuenta por pagar del asiento de la factura', () => {
    const m = movimientosEgreso({
      idEgreso: 148,
      codigoTercero: null,
      medios: [banco('11100503', '7872119.78')],
      facturas: [
        {
          id: 52,
          ref: 'SI2610-0036',
          tipo: 0,
          subtotal: '7000000',
          centroCostos: null,
          valor: '7872119.78',
          cuentas: [
            { codigo: '22050101', nombre: 'Proveedores', grupo: 12, neto: '7872119.78000000' },
          ],
        },
      ],
    });
    // El mismo asiento que dejó integros en mercaboy (CE1226-0000099).
    expect(m).toEqual([
      expect.objectContaining({
        cuenta: '11100503',
        naturaleza: 'C',
        valor: '7872119.78',
        fkDoc: 148,
        amarreRef: null,
        subcuenta: null,
      }),
      expect.objectContaining({
        cuenta: '22050101',
        naturaleza: 'D',
        valor: '7872119.78',
        fkDoc: 52,
        amarreRef: 'SI2610-0036',
        amarreTipo: 'supplier_invoice',
        base: '0',
      }),
    ]);
    expect(errorPartidaDobleEgreso(m)).toBeNull();
  });

  it('varias cuentas por pagar: el abono en proporción al saldo, la última con el residuo', () => {
    const partes = repartirAbonoProveedor('100', [
      { codigo: 'A', nombre: null, grupo: 12, neto: '200' },
      { codigo: 'B', nombre: null, grupo: 12, neto: '100' },
    ]);
    expect(partes.map(([c, v]) => [c.codigo, v])).toEqual([
      ['A', '66.67'],
      ['B', '33.33'],
    ]);
  });

  it('el código del proveedor va como subcuenta en la cuenta por pagar, no en los bancos', () => {
    const m = movimientosEgreso({
      idEgreso: 1,
      codigoTercero: 'SU001',
      medios: [banco('110505', '10'), banco('111005', '5')],
      facturas: [
        {
          id: 9,
          ref: 'F9',
          tipo: 0,
          subtotal: '15',
          centroCostos: 4,
          valor: '15',
          cuentas: [{ codigo: '220501', nombre: null, grupo: null, neto: null }],
        },
      ],
    });
    expect(m.map((x) => [x.cuenta, x.subcuenta, x.naturaleza, x.centroCostos])).toEqual([
      ['110505', null, 'C', null],
      ['111005', null, 'C', null],
      ['220501', 'SU001', 'D', 4],
    ]);
    // Sin nombre de cuenta: el de integros.
    expect(m[2].nombre).toBe('Proveedores nacionales');
  });

  it('agrupa como setAsientosContables: grupo, cuenta y centro de costo en orden de aparición', () => {
    const cxp = (id: number, cc: number | null) => ({
      id,
      ref: `F${id}`,
      tipo: 0,
      subtotal: '1',
      centroCostos: cc,
      valor: '1',
      cuentas: [{ codigo: id === 2 ? '220502' : '220501', nombre: null, grupo: 12, neto: '1' }],
    });
    const m = movimientosEgreso({
      idEgreso: 1,
      codigoTercero: null,
      medios: [banco('110505', '4')],
      facturas: [cxp(1, 7), cxp(2, null), cxp(3, null), cxp(4, 7)],
    });
    expect(m.map((x) => x.fkDoc)).toEqual([1, 1, 4, 3, 2]);
  });

  it('partida doble: sin crédito o descuadrado, el mensaje de integros', () => {
    const d = (valor: string, naturaleza: 'D' | 'C') =>
      ({ valor, naturaleza }) as Parameters<typeof errorPartidaDobleEgreso>[0][number];
    expect(errorPartidaDobleEgreso([d('10', 'D')])).toBe(
      'Error. No hay partida doble en el registro del documento [Debito: 10.00][Credito: 0.00]',
    );
    expect(errorPartidaDobleEgreso([d('10', 'D'), d('9.98', 'C')])).toMatch(
      /^Error\. No hay partida doble en el registro del documento\. /,
    );
    expect(errorPartidaDobleEgreso([d('10', 'D'), d('9.99', 'C')])).toBeNull();
  });
});
