import { describe, expect, it } from 'vitest';
import { totalesNota } from './notas-contables.reglas.js';
import {
  contenidoConcuerda,
  type CuentasRed,
  encabezadoLiquidacion,
  filasLiquidacion,
  gruposLiquidacion,
  lineasNotaTarjetas,
  mapeoParaGuardar,
  mapeoSugerido,
  observacionLiquidacion,
  type RedParaNota,
} from './retenciones-tarjetas.reglas.js';

const cuentas: CuentasRed = {
  cuentaPuente: '13809501',
  cuentaBanco: '11100501',
  cuentaComision: '53051501',
  cuentaIvaComision: '24081001',
  cuentaRetefuente: '13551501',
  cuentaReteiva: '13551701',
  cuentaReteica: '13551801',
};
const red: RedParaNota = {
  ...cuentas,
  nombre: 'Redeban',
  idTercero: 44,
  idBancoBanco: 3,
  idBancoPuente: 9,
  agrupar: 'mes',
};

const archivo = [
  ['Liquidación de abonos', null],
  ['Comercio 123', '', 'NIT 900'],
  [
    'Fecha abono',
    'Valor compra',
    'Comisión',
    'IVA comisión',
    'Rete fuente',
    'ReteIVA',
    'ReteICA',
    'IVA',
    'Neto abonado',
    'Autorización',
  ],
  ['2026-03-05', '100.000', '2.000', '380', '1.500', '0', '414', '15.966', '95.706', 'A1'],
  ['06/03/2026', 50000, 1000, 190, 750, 0, 207, 0, 47853, 'A2'],
  ['2026-04-02', '200000', '4000', '760', '3000', '0', '828', '0', '191412', 'A3'],
  ['', '', '', '', '', '', '', '', '', ''],
  ['Total', '350000', '', '', '', '', '', '', '', ''],
];

describe('encabezadoLiquidacion', () => {
  it('toma la fila con más textos entre las primeras 15', () => {
    const e = encabezadoLiquidacion(archivo);
    expect(e.indice).toBe(2);
    expect(e.columnas[0]).toEqual({ col: 0, texto: 'Fecha abono' });
    expect(e.columnas).toHaveLength(10);
  });

  it('sin fila de títulos, error', () => {
    expect(() =>
      encabezadoLiquidacion([
        ['2026-01-01', 100],
        [5, 'x'],
      ]),
    ).toThrow(/títulos/);
  });
});

describe('mapeoSugerido', () => {
  const { columnas } = encabezadoLiquidacion(archivo);

  it('por palabras clave, cada columna una vez (IVA comisión no es IVA de ventas)', () => {
    expect(mapeoSugerido(null, columnas)).toEqual({
      fecha: 0,
      bruto: 1,
      comision: 2,
      iva_comision: 3,
      retefuente: 4,
      reteiva: 5,
      reteica: 6,
      iva_ventas: 7,
      neto: 8,
      referencia: 9,
    });
  });

  it('el guardado de la red por texto del encabezado si reconoce dos o más', () => {
    const m = mapeoSugerido({ fecha: 'FECHA ABONO', bruto: 'Neto abonado', otro: 'x' }, columnas);
    expect(m).toEqual({ fecha: 0, bruto: 8 });
    expect(mapeoParaGuardar(m, columnas)).toEqual({ fecha: 'Fecha abono', bruto: 'Neto abonado' });
  });
});

describe('filasLiquidacion', () => {
  const { indice, columnas } = encabezadoLiquidacion(archivo);
  const mapeo = mapeoSugerido(null, columnas);

  it('lee montos exactos y salta vacías y totales', () => {
    const f = filasLiquidacion(archivo, indice, mapeo, cuentas, 2);
    expect(f.map((x) => x.fila)).toEqual([4, 5, 6]);
    expect(f[0]).toMatchObject({
      fecha: '2026-03-05',
      bruto: '100000.00',
      comision: '2000.00',
      neto: '95706.00',
      iva_ventas: '15966.00',
      referencia: 'A1',
      estado: 'ok',
      mensaje: '',
    });
    expect(f[1]).toMatchObject({ fecha: '2026-03-06', neto: '47853.00', estado: 'ok' });
  });

  it('sin columna de neto, el neto es bruto − descuentos', () => {
    const { neto: _n, ...sinNeto } = mapeo;
    const [f] = filasLiquidacion(archivo, indice, sinNeto, cuentas, 2);
    expect(f?.neto).toBe('95706.00');
  });

  it('una diferencia de hasta $1 se lleva a la comisión; más, es error', () => {
    const c = [
      archivo[2] ?? [],
      ['2026-03-05', '100000', '2000', '0', '0', '0', '0', '0', '97999.40', ''],
      ['2026-03-05', '100000', '2000', '0', '0', '0', '0', '0', '97990', ''],
    ];
    const [a, b] = filasLiquidacion(c, 0, mapeo, cuentas, 2);
    expect(a).toMatchObject({ estado: 'ok', comision: '2000.60' });
    expect(a?.mensaje).toMatch(/redondeo de 0,60 en la comisión/);
    expect(b).toMatchObject({ estado: 'error' });
    expect(b?.mensaje).toMatch(
      /no cuadra: bruto − descuentos = 98\.000,00 y el neto dice 97\.990,00/,
    );
  });

  it('sin cuenta de comisión, la diferencia de redondeo es error', () => {
    const c = [
      archivo[2] ?? [],
      ['2026-03-05', '100000', '2000', '0', '0', '0', '0', '0', '97999', ''],
    ];
    const [a] = filasLiquidacion(c, 0, mapeo, { ...cuentas, cuentaComision: '' }, 2);
    expect(a?.estado).toBe('error');
    expect(a?.mensaje).toMatch(/la red no tiene cuenta de comision/);
  });

  it('fecha mala, sin bruto y cuentas que faltan son errores', () => {
    const c = [
      archivo[2] ?? [],
      ['ayer', '1000', '10', '', '', '', '', '', '990', ''],
      ['2026-03-05', '0', '', '', '5', '', '', '', '', ''],
    ];
    const [a, b] = filasLiquidacion(c, 0, mapeo, { ...cuentas, cuentaRetefuente: '' }, 2);
    expect(a?.mensaje).toBe('fecha no válida');
    expect(b?.mensaje).toMatch(/sin valor bruto/);
    expect(b?.mensaje).toMatch(/no cuadra/);
    expect(b?.mensaje).toMatch(/la red no tiene cuenta de retefuente/);
  });

  it('sin decimales redondea cada monto a pesos', () => {
    const c = [archivo[2] ?? [], ['2026-03-05', '1000.6', '10.4', '', '', '', '', '', '', '']];
    const { neto: _n, ...sinNeto } = mapeo;
    const [a] = filasLiquidacion(c, 0, sinNeto, cuentas, 0);
    expect(a).toMatchObject({ bruto: '1001.00', comision: '10.00', neto: '991.00' });
  });
});

describe('notas de la liquidación', () => {
  const { indice, columnas } = encabezadoLiquidacion(archivo);
  const filas = filasLiquidacion(archivo, indice, mapeoSugerido(null, columnas), cuentas, 2);

  it('agrupa por mes (fecha = último abono) o por día', () => {
    const mes = gruposLiquidacion(filas, 'mes');
    expect(mes.map((g) => [g.clave, g.fecha, g.filas, g.bruto])).toEqual([
      ['2026-03', '2026-03-06', 2, '150000.00'],
      ['2026-04', '2026-04-02', 1, '200000.00'],
    ]);
    expect(gruposLiquidacion(filas, 'dia').map((g) => g.clave)).toEqual([
      '2026-03-05',
      '2026-03-06',
      '2026-04-02',
    ]);
  });

  it('líneas cuadradas con la red de tercero y el banco en el abono y la puente', () => {
    const [g] = gruposLiquidacion(filas, 'mes');
    if (!g) throw new Error('sin grupo');
    const l = lineasNotaTarjetas(red, g, new Map([['11100501', 'Bancolombia']]));
    expect(l.map((x) => [x.cuenta, x.debito, x.credito, x.base, x.idBanco])).toEqual([
      ['11100501', '143559.00', '0.00', '0.00', 3],
      ['53051501', '3000.00', '0.00', '150000.00', null],
      ['24081001', '570.00', '0.00', '3000.00', null],
      ['13551501', '2250.00', '0.00', '150000.00', null],
      ['13551801', '621.00', '0.00', '150000.00', null],
      ['13809501', '0.00', '150000.00', '0.00', 9],
    ]);
    expect(l.every((x) => x.idTercero === 44 && x.tipoTercero === 2)).toBe(true);
    expect(l[0]?.nombreCuenta).toBe('Bancolombia');
    expect(totalesNota(l).diferencia).toBe('0.00');
    expect(observacionLiquidacion(red, g, ' marzo ')).toBe(
      'Liquidación de tarjetas Redeban · 2026-03 · 2 abono(s) · marzo',
    );
    expect(observacionLiquidacion({ ...red, agrupar: 'dia' }, g, '')).toBe(
      'Liquidación de tarjetas Redeban · 06/03/2026 · 2 abono(s)',
    );
  });
});

describe('contenidoConcuerda', () => {
  it('revisa la firma del archivo según la extensión', () => {
    expect(contenidoConcuerda('pdf', Buffer.from('%PDF-1.4'))).toBe(true);
    expect(contenidoConcuerda('pdf', Buffer.from('MZ'))).toBe(false);
    expect(contenidoConcuerda('csv', Buffer.from('a;b\n1;2'))).toBe(true);
    expect(contenidoConcuerda('csv', Buffer.from([0x50, 0x4b, 0, 0]))).toBe(false);
    expect(contenidoConcuerda('exe', Buffer.from('x'))).toBe(false);
  });
});
