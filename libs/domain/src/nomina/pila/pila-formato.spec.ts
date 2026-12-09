import { describe, expect, it } from 'vitest';
import { dec } from '../prestaciones/redondeo.js';
import {
  ANCHOS_DETALLE,
  dv,
  LARGO_DETALLE,
  nitSinDv,
  nombreArchivo,
  num,
  partirNombre,
  tarifa,
  TIPO_DOC,
  txt,
} from './pila-formato.js';

// Vectores generados con PilaArchivo del PHP real (php83 -r ... PilaArchivo::txt / num / tarifa / dv)
describe('formato del archivo plano PILA', () => {
  it('los 98 campos del registro 02 suman 693 posiciones', () => {
    expect(ANCHOS_DETALLE).toHaveLength(98);
    expect(ANCHOS_DETALLE.reduce((a, b) => a + b, 0)).toBe(LARGO_DETALLE);
  });

  it.each([
    ['Peña Núñez', 10, 'PENA NUNEZ'],
    ["josé-maría o'brien", 12, 'JOSE-MARIA O'],
    ['ABC/123.x', 5, 'ABC12'],
    ['ç Straße', 8, ' STRAE  '],
  ])('txt(%j, %i) = %j', (s, ancho, esperado) => {
    expect(txt(s, ancho)).toBe(esperado);
  });

  it.each([
    [1234.5, 9, '000001235'],
    [-3, 5, '00000'],
    [1234567, 3, '567'],
    [0.49, 2, '00'],
    ['99.5', 4, '0100'],
  ])('num(%j, %i) = %j', (n, ancho, esperado) => {
    expect(num(dec(n), ancho)).toBe(esperado);
  });

  it.each([
    ['0.16', 7, 5, false, '0.16000'],
    ['0.00522', 9, 7, true, '0.0052200'],
    ['0', 7, 5, true, '0000000'],
    ['0', 7, 5, false, '0.00000'],
    ['0.085', 7, 5, false, '0.08500'],
    ['0.04', 7, 5, true, '0.04000'],
    ['0.0435', 9, 7, true, '0.0435000'],
  ])('tarifa(%s, %i, %i, %s) = %j', (t, ancho, decimales, cero, esperado) => {
    expect(tarifa(dec(t), ancho, decimales, cero)).toBe(esperado);
  });

  it.each([
    ['830075637', '4'],
    ['900123456', '8'],
    ['1010203041', '1'],
    ['8600', '6'],
    ['', ' '],
    ['800197268', '4'],
  ])('dv(%j) = %j', (nit, esperado) => {
    expect(dv(nit)).toBe(esperado);
  });

  it('parte apellidos y nombres: lo que sobra va en el segundo', () => {
    expect(partirNombre(' Quintero  Arbelaez Gómez ')).toEqual(['Quintero', 'Arbelaez Gómez']);
    expect(partirNombre('Ana')).toEqual(['Ana', '']);
    expect(partirNombre('')).toEqual(['', '']);
  });

  it('NIT sin dígito de verificación solo si viene con guion', () => {
    expect(nitSinDv('830075637-4')).toBe('830075637');
    expect(nitSinDv('830.075.637')).toBe('830075637');
    expect(nitSinDv('8300756374')).toBe('8300756374');
  });

  it('nombre del archivo como el del PHP', () => {
    expect(nombreArchivo(2026, 2, 'JOSE MARÍA S.A.S.')).toBe('Febrero_2026_JOSEMARIASAS_Pila.txt');
    expect(nombreArchivo(2026, 12, '')).toBe('Diciembre_2026_EMPRESA_Pila.txt');
  });

  it('Corrige Dolibarr: el PPT (48) es PT; un tipo desconocido no está (sale CC)', () => {
    expect(TIPO_DOC[48]).toBe('PT');
    expect(TIPO_DOC[13]).toBe('CC');
    expect(TIPO_DOC[0]).toBeUndefined();
  });
});
