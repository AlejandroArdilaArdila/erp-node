import { describe, expect, it } from 'vitest';
import {
  estadoRadian,
  fechaRadian,
  horaRecepcion,
  leerListadoRadian,
  normalizarEncabezado,
  normalizarNitRadian,
} from './radian.reglas.js';

// Vectores: integrosRadianNormalizarEncabezado / NormalizarNit / Fecha de integros con php83
describe('lectura del listado de la DIAN (vectores PHP)', () => {
  it('normaliza encabezados', () => {
    expect(
      [
        ' CUFE/CUDE ',
        'Fecha Emisión',
        'FECHA EMISIÓN',
        'NIT Receptor',
        'Divisa',
        null,
        'Fecha Recepción',
      ].map(normalizarEncabezado),
    ).toEqual([
      'cufe/cude',
      'fecha emision',
      'fecha emision',
      'nit receptor',
      'divisa',
      '',
      'fecha recepcion',
    ]);
  });

  it('normaliza el NIT', () => {
    expect(
      ['900.123.456-7', 900123456, 900123456.0, ' 800-1', 'abc', '', 9001234567890].map(
        normalizarNitRadian,
      ),
    ).toEqual(['900123456', '900123456', '900123456', '800', '', '', '9001234567890']);
  });

  it('lee la fecha: serial de Excel (con el 29 de febrero de 1900) o texto', () => {
    expect(
      [
        46027,
        46027.75,
        '46027',
        59,
        60,
        61,
        1,
        '2026-01-05',
        '2026-02-30',
        '5/1/2026',
        '05-01-2026 10:22',
        '31/02/2026',
        'x',
        '',
        null,
      ].map(fechaRadian),
    ).toEqual([
      '2026-01-05',
      '2026-01-05',
      '2026-01-05',
      '1900-02-28',
      '1900-02-28',
      '1900-03-01',
      '1900-01-01',
      '2026-01-05',
      '',
      '2026-01-05',
      '2026-01-05',
      '',
      '',
      '',
      '',
    ]);
  });
});

describe('horaRecepcion', () => {
  it('lee día/mes/año (regresión: strtotime lo tomaba como mes/día)', () => {
    expect(horaRecepcion('05/01/2026 10:22:11')).toBe('2026-01-05 10:22:11');
    expect(horaRecepcion('25/01/2026 08:00')).toBe('2026-01-25 08:00:00');
  });

  it('lee el serial de Excel con la hora (regresión: se perdía)', () => {
    expect(horaRecepcion(46027.75)).toBe('2026-01-05 18:00:00');
  });

  it('ISO, solo fecha, vacío o inválido', () => {
    expect(horaRecepcion('2026-01-05T07:05:09')).toBe('2026-01-05 07:05:09');
    expect(horaRecepcion('2026-01-05')).toBe('2026-01-05 00:00:00');
    expect(horaRecepcion('')).toBeNull();
    expect(horaRecepcion(null)).toBeNull();
    expect(horaRecepcion('mañana')).toBeNull();
    expect(horaRecepcion('2026-01-05 25:00')).toBeNull();
  });
});

const ENCABEZADO = [
  'Tipo de documento',
  'CUFE/CUDE',
  'Folio',
  'Prefijo',
  'Divisa',
  'Fecha Emisión',
  'Fecha Recepción',
  'NIT Emisor',
  'Nombre Emisor',
  'NIT Receptor',
  'Nombre Receptor',
  'IVA',
  'Total',
  'Estado',
  'Grupo',
];
const fila = (cufe: string, extra: Partial<Record<string, unknown>> = {}) => {
  const base: Record<string, unknown> = {
    'Tipo de documento': 'Factura electrónica',
    'CUFE/CUDE': cufe,
    Folio: 2989,
    Prefijo: 'FACT',
    Divisa: 'COP',
    'Fecha Emisión': '05-01-2026',
    'Fecha Recepción': '05/01/2026 10:00:00',
    'NIT Emisor': '800123456-1',
    'Nombre Emisor': 'Proveedor S.A.S.',
    'NIT Receptor': 900123456,
    'Nombre Receptor': 'Empresa',
    IVA: 190,
    Total: 1190.5,
    Estado: 'Aprobado',
    Grupo: 'Recibido',
    ...extra,
  };
  return ENCABEZADO.map((k) => base[k] as never);
};

describe('leerListadoRadian', () => {
  it('busca el encabezado en las primeras filas y lee los recibidos de la empresa', () => {
    const r = leerListadoRadian(
      [['Listado'], [], ENCABEZADO, fila('ABC'), fila(''), fila('def', { Folio: 12.6 })],
      '900123456',
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.registros).toEqual([
      {
        cufe: 'abc',
        tipo: 'Factura electrónica',
        prefijo: 'FACT',
        folio: '2989',
        divisa: 'COP',
        fecha: '2026-01-05',
        recepcion: '2026-01-05 10:00:00',
        nit: '800123456',
        nombre: 'Proveedor S.A.S.',
        iva: '190',
        total: '1190.5',
        estado: 'Aprobado',
      },
      expect.objectContaining({ cufe: 'def', folio: '13' }),
    ]);
  });

  it('el último CUFE repetido gana pero conserva su lugar', () => {
    const r = leerListadoRadian(
      [ENCABEZADO, fila('A', { Total: 1 }), fila('B'), fila('a', { Total: 2 })],
      '900123456',
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.registros.map((x) => [x.cufe, x.total])).toEqual([
      ['a', '2'],
      ['b', '1190.5'],
    ]);
  });

  it('cuenta los omitidos: otro grupo, fecha inválida y cada fila de otra empresa (regresión)', () => {
    const r = leerListadoRadian(
      [
        ENCABEZADO,
        fila('1', { Grupo: 'Emitido' }),
        fila('2', { 'Fecha Emisión': 'x' }),
        fila('3', { 'NIT Receptor': '800-1' }),
        fila('4', { 'NIT Receptor': '800-1' }),
      ],
      '900123456',
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.registros).toEqual([]);
    expect([r.otroGrupo, r.invalidas, [...r.otrosNit]]).toEqual([1, 1, [['800', 2]]]);
  });

  it('sin el encabezado o con columnas faltantes, dice cuáles', () => {
    expect(leerListadoRadian([['hola']], '1')).toEqual({
      error:
        'Este archivo no parece el listado de la DIAN. Faltan las columnas: cufe/cude, tipo de documento, folio, prefijo, fecha emision, nit emisor, nombre emisor, nit receptor, total, estado, grupo.',
    });
    expect(
      leerListadoRadian([ENCABEZADO.filter((c) => c !== 'Total' && c !== 'Grupo')], '1'),
    ).toEqual({
      error: 'Este archivo no parece el listado de la DIAN. Faltan las columnas: total, grupo.',
    });
  });
});

describe('estadoRadian', () => {
  it('rechazada por la DIAN, causada, revisada, borrador, anulada o faltante', () => {
    expect(estadoRadian('Rechazado', false, 1)).toBe('rechazada');
    expect(estadoRadian('Aprobado', true, 2)).toBe('causada');
    expect(estadoRadian('Aprobado', true, 0)).toBe('revisada');
    expect(estadoRadian('Aprobado', false, 0)).toBe('borrador');
    expect(estadoRadian('Aprobado', false, 3)).toBe('anulada');
    expect(estadoRadian('Aprobado', false, null)).toBe('faltante');
  });
});
