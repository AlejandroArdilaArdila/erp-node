import { crearXlsx } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  fechaArchivo,
  filasCertificados,
  leerFilasArchivo,
  nitBase,
  normalizar,
  numeroArchivo,
  tipoArchivo,
} from './retenciones-archivos.reglas.js';

const num = (v: Parameters<typeof numeroArchivo>[0]) => numeroArchivo(v)?.toString() ?? null;

describe('lectura de archivos de retenciones', () => {
  it('normaliza encabezados', () => {
    expect(normalizar('  Número_del  Certificado ')).toBe('numero del certificado');
    expect(normalizar('N.I.T.')).toBe('nit');
  });

  it('fechas: serie de Excel, aaaa-mm-dd y dd/mm/aaaa', () => {
    expect(fechaArchivo(46023)).toBe('2026-01-01');
    expect(fechaArchivo('2026-2-28')).toBe('2026-02-28');
    expect(fechaArchivo('31/12/2026')).toBe('2026-12-31');
    expect(fechaArchivo('31/02/2026')).toBe('');
    expect(fechaArchivo('hola')).toBe('');
    expect(fechaArchivo(null)).toBe('');
  });

  it('números en las formas de integros, exactos', () => {
    expect(num('1.234.567,89')).toBe('1234567.89');
    expect(num('1,234,567.89')).toBe('1234567.89');
    expect(num('285.000')).toBe('285000');
    expect(num('2,5')).toBe('2.5');
    expect(num('$ -1.000')).toBe('-1000');
    expect(num('(1.000)')).toBe('-1000');
    expect(num(0.1 + 0.2)).toBe('0.3');
    expect(num('')).toBeNull();
    expect(num('abc')).toBeNull();
  });

  it('tipo y NIT', () => {
    expect(tipoArchivo('ReteIVA')).toBe('iva');
    expect(tipoArchivo('Industria y comercio')).toBe('ica');
    expect(tipoArchivo('Retención en la fuente')).toBe('renta');
    expect(tipoArchivo('otro')).toBe('');
    expect(nitBase('900.123.456-7')).toBe('900123456');
    expect(nitBase(900123456)).toBe('900123456');
  });

  it('CSV con punto y coma, comillas y BOM; xlsx', () => {
    const csv = Buffer.from('﻿NIT;Valor\n"900;1";"1.000,50"\r\n800;2\n', 'utf8');
    expect(leerFilasArchivo(csv, 'a.csv')).toEqual([
      ['NIT', 'Valor'],
      ['900;1', '1.000,50'],
      ['800', '2'],
    ]);
    const latin = Buffer.from('Nit,Raz\xf3n\n', 'latin1');
    expect(leerFilasArchivo(latin, 'a.txt')[0]).toEqual(['Nit', 'Razón']);
    const xlsx = crearXlsx([{ nombre: 'H', filas: [{ celdas: [{ v: 'NIT' }, { v: 12.5 }] }] }]);
    expect(leerFilasArchivo(xlsx, 'a.xlsx')).toEqual([['NIT', 12.5]]);
    expect(() => leerFilasArchivo(Buffer.from('x'), 'a.pdf')).toThrow(/Excel/);
    expect(() => leerFilasArchivo(Buffer.from('x'), 'a.xlsx')).toThrow(/libro de Excel/);
  });

  it('encabezado: la primera fila con NIT y Valor; filas vacías fuera', () => {
    const f = filasCertificados([
      ['Certificados 2026'],
      ['NIT', 'Tipo', 'Valor retenido', 'Valor'],
      ['900', 'Renta', 100, 7],
      [null, '', null, null],
      ['800', 'IVA', 50, null],
    ]);
    expect(f).toEqual([
      { fila: 3, campos: { nit: '900', tipo: 'Renta', valor: 100 } },
      { fila: 5, campos: { nit: '800', tipo: 'IVA', valor: 50 } },
    ]);
    expect(() => filasCertificados([['Tipo', 'Valor']])).toThrow(/encabezado/);
  });
});
