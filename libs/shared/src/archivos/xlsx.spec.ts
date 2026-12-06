import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crearXlsx, leerPrimeraHojaXlsx, letraColumna } from './xlsx.js';
import { crearZip, leerZip } from './zip.js';

describe('zip', () => {
  it('lo que se crea se vuelve a leer igual', () => {
    const datos = Buffer.from('Ñandú '.repeat(1000));
    const zip = crearZip([
      { nombre: 'a.txt', datos },
      { nombre: 'carpeta/vacío.txt', datos: Buffer.alloc(0) },
    ]);
    const entradas = leerZip(zip);
    expect(entradas.map((e) => e.nombre)).toEqual(['a.txt', 'carpeta/vacío.txt']);
    expect(entradas[0]?.leer().equals(datos)).toBe(true);
    expect(entradas[1]?.leer().length).toBe(0);
  });

  it('rechaza lo que no es un zip', () => {
    expect(() => leerZip(Buffer.from('hola, no soy un zip, de verdad que no lo soy'))).toThrow();
  });
});

describe('xlsx', () => {
  it('letras de columna', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(letraColumna)).toEqual([
      'A',
      'Z',
      'AA',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });

  it('lee un libro escrito por PhpSpreadsheet igual que toArray(null, false, false, false)', () => {
    // Vector: vectores/phpspreadsheet.xlsx, generado y leído con el PhpSpreadsheet de integros
    const libro = readFileSync(new URL('./vectores/phpspreadsheet.xlsx', import.meta.url));
    expect(leerPrimeraHojaXlsx(libro)).toEqual([
      ['Listado DIAN', null, null, null, null],
      [null, null, null, null, null],
      ['CUFE/CUDE', 'Folio', 'Fecha Emisión', 'Total', 'NIT Receptor'],
      ['ABC1', 2989, 46027, 1234.5, '900123456-7'],
      ['def&<2>', null, '05/01/2026', null, 900123456],
      [null, null, 'Ñandú "x"', null, null],
    ]);
  });

  it('lo que escribe se vuelve a leer (textos, números, vacíos y filas combinadas)', () => {
    const libro = crearXlsx([
      {
        nombre: 'Saldos: por/cuenta [2026] con un nombre larguísimo',
        anchos: [10, 20],
        fijarFila: 3,
        filas: [
          {
            celdas: [{ v: 'Empresa & Cía <S.A.S.>', estilo: 'titulo' }],
            combinarHasta: 1,
            alto: 22,
          },
          { celdas: [] },
          {
            celdas: [
              { v: '110505', estilo: 'normal' },
              { v: -1234.56, estilo: 'moneda' },
              { v: null },
              { v: 'fin\u0001' },
            ],
          },
        ],
      },
      { nombre: 'Otra', filas: [{ celdas: [{ v: 1 }] }] },
    ]);
    expect(leerPrimeraHojaXlsx(libro)).toEqual([
      ['Empresa & Cía <S.A.S.>', null, null, null],
      [null, null, null, null],
      ['110505', -1234.56, null, 'fin'],
    ]);
    const xml = leerZip(libro)
      .find((e) => e.nombre === 'xl/workbook.xml')
      ?.leer()
      .toString();
    expect(xml).toContain('name="Saldos  por cuenta  2026  con u"');
  });

  it('estilos a la medida: se reutilizan, van después de los fijos y combinan rangos', () => {
    const rojo = { negrita: true, color: 'FFFFFF', fondo: 'D03030', horizontal: 'centro' } as const;
    const libro = crearXlsx([
      {
        nombre: 'A',
        filas: [
          {
            celdas: [{ v: 'x' }, { v: 'GRUPO', estilo: rojo }, { v: null, estilo: rojo }],
            combinar: [[1, 2]],
          },
          {
            celdas: [
              { v: 0.125, estilo: { formato: 'porcentaje', color: 'C00000' } },
              { v: 'n', estilo: 'negrita' },
            ],
          },
        ],
      },
    ]);
    const archivos = new Map(leerZip(libro).map((e) => [e.nombre, e.leer().toString('utf8')]));
    const estilos = archivos.get('xl/styles.xml')!;
    expect(estilos).toContain('<cellXfs count="10">');
    expect(estilos).toContain('<fgColor rgb="FFD03030"/>');
    expect(estilos).toContain('<xf numFmtId="10" fontId="5" fillId="0"');
    const hoja = archivos.get('xl/worksheets/sheet1.xml')!;
    expect(hoja).toContain('<c r="B1" s="8"');
    expect(hoja).toContain('<c r="C1" s="8"/>');
    expect(hoja).toContain('<c r="A2" s="9"><v>0.125</v>');
    expect(hoja).toContain('<c r="B2" s="3"');
    expect(hoja).toContain('<mergeCell ref="B1:C1"/>');
    expect(leerPrimeraHojaXlsx(libro)).toEqual([
      ['x', 'GRUPO', null],
      [0.125, 'n', null],
    ]);
  });
});
