import { describe, expect, it } from 'vitest';
import {
  cantidadDolibarr,
  precioDolibarr,
  sustituirCorreo,
  tablaLineasHtml,
  urlFirmaPresupuesto,
} from './presupuesto-correo.js';

// Vectores del PHP real (price, price2num 'MS' y dol_hash 'hash' con un token inventado).
describe('precioDolibarr (price en es_CO)', () => {
  it.each([
    ['15771.00000000', '15.771,00'],
    ['4201.68067000', '4.201,68067'],
    ['0', '0,00'],
    ['1234567.5', '1.234.567,50'],
    ['-900.10000000', '-900,10'],
    ['0.123456789', '0,12345679'],
  ])('%s → %s', (v, esperado) => expect(precioDolibarr(v)).toBe(esperado));
});

describe('cantidadDolibarr (price2num MS)', () => {
  it.each([
    ['3.00000000', '3'],
    ['2.50000000', '2.5'],
    ['1', '1'],
  ])('%s → %s', (v, esperado) => expect(cantidadDolibarr(v)).toBe(esperado));
});

describe('urlFirmaPresupuesto', () => {
  const base = { raiz: 'https://erp.ejemplo.co', token: 'tokenFalso123', instancia: 'x' };
  it('md5 con MAIN_SECURITY_HASH_ALGO password_hash', () => {
    expect(
      urlFirmaPresupuesto({ ...base, ref: 'PR2612-0001', algoritmo: 'password_hash', sal: '' }),
    ).toBe(
      'https://erp.ejemplo.co/public/onlinesign/newonlinesign.php?source=proposal&ref=PR2612-0001&securekey=4562748f085f4a59839c0ab58be2a2e3',
    );
  });
  it('con MAIN_SECURITY_SALT delante', () => {
    expect(
      urlFirmaPresupuesto({ ...base, ref: 'PR2612-0001', algoritmo: 'password_hash', sal: 'sal' }),
    ).toContain('securekey=8d54864ea9eff20bd1853df189598662');
  });
  it('sha1 y la ref con urlencode de PHP', () => {
    expect(urlFirmaPresupuesto({ ...base, ref: 'PR 1/2', algoritmo: 'sha1', sal: '' })).toBe(
      'https://erp.ejemplo.co/public/onlinesign/newonlinesign.php?source=proposal&ref=PR+1%2F2&securekey=3774aa8e264ff0f489531b42975eefa7c4dd15d8',
    );
  });
});

describe('tablaLineasHtml', () => {
  const linea = {
    tipo: 0,
    producto: 'Café <fino>',
    descripcion: null,
    ref: 'P1',
    cantidad: '2.50000000',
    precio: '1000',
    descuento: '0',
    subtotal: '2500',
  };
  it('salta títulos (tipo 9), escapa como Dolibarr y suma los totales', () => {
    const html = tablaLineasHtml([linea, { ...linea, tipo: 9, producto: 'Título' }], {
      sinIva: '2500',
      iva: '475',
      total: '2975',
    });
    expect(html).toContain('<strong>Caf&eacute; &lt;fino&gt;</strong>');
    expect(html).not.toContain('Título');
    expect(html).toContain('>2.5<');
    expect(html).toContain('$ 2.975,00');
  });
  it('sin líneas, vacía', () => {
    expect(tablaLineasHtml([], { sinIva: '0', iva: '0', total: '0' })).toBe('');
  });
});

describe('sustituirCorreo', () => {
  it('reemplaza en orden y avisa las que quedan', () => {
    const r = sustituirCorreo(
      'Hola __THIRDPARTY_NAME__ (__REF__) __AMOUNT_TEXT__',
      new Map([
        ['__REF__', 'PR1'],
        ['__THIRDPARTY_NAME__', 'Ana'],
      ]),
    );
    expect(r.texto).toBe('Hola Ana (PR1) __AMOUNT_TEXT__');
    expect(r.sinReemplazar).toEqual(['__AMOUNT_TEXT__']);
  });
});
