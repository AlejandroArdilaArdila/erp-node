import { describe, expect, it } from 'vitest';
import { dolTextIsHtml } from './envio-dian-json.js';
import {
  type DatosSustitucion,
  precioDolibarr,
  sustituir,
  urlencodePhp,
  variablesPropias,
} from './envio-dian-sustituciones.js';
import { SUSTITUCIONES_DOLIBARR } from './sustituciones-dolibarr.datos.js';

const datos = (o: Partial<DatosSustitucion['factura']> = {}): DatosSustitucion => ({
  factura: {
    id: 10,
    ref: 'MBOY100010',
    refClient: null,
    notePublic: null,
    notePrivate: 'PEDIDO DE PRUEBA',
    datef: '2026-11-27',
    dateLimReglement: '2026-12-27',
    datec: '2026-11-27 20:18:10',
    dateValid: '2026-11-27 20:18:11',
    tms: '2026-11-30 07:00:00',
    totalHt: '272611.00000000',
    totalTva: '34639.00000000',
    totalTtc: '307250.00000000',
    localtax1: '0.00000000',
    localtax2: '0.00000000',
    multicurrencyCode: 'COP',
    multicurrencyTotalTtc: '307250.00000000',
    fkModeReglement: '4',
    modoPagoCodigo: 'LIQ',
    modoPagoEtiqueta: 'Cash',
    fkCondReglement: '1',
    condPagoCodigo: 'RECEP',
    condPagoEtiqueta: 'Due upon receipt',
    condPagoDoc: 'Due upon receipt',
    cuenta: null,
    proyecto: '',
    ...o,
  },
  tercero: {
    id: 2,
    nom: 'CONSUMIDOR FINAL',
    nameAlias: null,
    codeClient: 'CU2611-00001',
    codeFournisseur: null,
    email: 'a.b@c.co',
    phone: null,
    fax: '',
    address: 'SAN MATEO',
    zip: '11001',
    town: 'BOGOTA',
    fkPays: 70,
    paisCodigo: 'CO',
    idprof: ['222222222222', 'NIT', null, null, null, null],
    tvaIntra: null,
  },
  constantes: new Map([
    ['MAIN_LANG_DEFAULT', 'es_CO'],
    ['MAIN_MONNAIE', 'COP'],
    ['MAIN_MAX_DECIMALS_UNIT', '5'],
    ['MAIN_MAX_DECIMALS_TOT', '2'],
    ['MAIN_INFO_SOCIETE_NOM', 'JOSE MARIA S.A.S.'],
    ['MAIN_INFO_SOCIETE_COUNTRY', '70:CO:Colombia'],
    ['MAIN_INFO_SOCIETE_TEL', '601 555'],
    ['FACTURACIONE_API_CLAVE', 'no-sale'],
    ['INTEGROS_BANCO', 'Bancolombia'],
  ]),
  traduccionesPropias: new Map(),
  ahora: new Date(2026, 10, 30, 9, 0, 0),
});
const nota = { propias: true, esHtml: dolTextIsHtml };
const libre = { propias: false, esHtml: dolTextIsHtml };

describe('instantánea de Dolibarr', () => {
  it('es la del lote en es_CO', () => {
    expect(SUSTITUCIONES_DOLIBARR.idioma).toBe('es_CO');
    expect(SUSTITUCIONES_DOLIBARR.claves).toContain('__AMOUNT_FORMATTED__');
    expect(SUSTITUCIONES_DOLIBARR.claves).toContain('__EXTRAFIELD__');
  });
});

describe('variables propias de Integros (integros_pdf_variablesDocumento)', () => {
  it('método y condición de pago traducidos en es_CO; cuenta bancaria', () => {
    const v = variablesPropias({
      ...datos({ cuenta: { label: 'Cta', bank: 'Bancolombia', number: '123' } }),
    });
    expect(v.get('__METODO_PAGO__')).toBe('Efectivo');
    expect(v.get('__CONDICION_PAGO__')).toBe('A la recepción');
    expect(v.get('__CUENTA_BANCARIA__')).toBe('Bancolombia No. 123');
  });

  it('código sin traducción: la etiqueta; traducción cambiada desde la configuración gana', () => {
    const d = datos({ modoPagoCodigo: 'ZZZ', modoPagoEtiqueta: 'Bono' });
    expect(variablesPropias(d).get('__METODO_PAGO__')).toBe('Bono');
    d.traduccionesPropias = new Map([['PaymentTypeZZZ', 'Bono regalo']]);
    expect(variablesPropias(d).get('__METODO_PAGO__')).toBe('Bono regalo');
  });
});

describe('sustituir (make_substitutions + integros_pdf_sustituir)', () => {
  it('reemplaza propias y comunes', () => {
    expect(
      sustituir('Pago: __METODO_PAGO__ · __REF__ · __THIRDPARTY_NAME__', datos(), nota),
    ).toEqual({
      ok: true,
      texto: 'Pago: Efectivo · MBOY100010 · CONSUMIDOR FINAL',
    });
  });

  it('quita la línea de una variable propia vacía (texto y HTML)', () => {
    expect(sustituir('A\nCuenta: __CUENTA_BANCARIA__\nB', datos(), nota)).toEqual({
      ok: true,
      texto: 'A\nB',
    });
    expect(sustituir('<p>A</p><p>Cuenta: __CUENTA_BANCARIA__</p><p>B</p>', datos(), nota)).toEqual({
      ok: true,
      texto: '<p>A</p><p>B</p>',
    });
  });

  it('en el texto libre las propias no existen (quedan tal cual) y __FROM_NAME__ es la empresa', () => {
    expect(sustituir('__METODO_PAGO__ __FROM_NAME__', datos(), libre)).toEqual({
      ok: true,
      texto: '__METODO_PAGO__ JOSE MARIA S.A.S.',
    });
    expect(sustituir('__FROM_NAME__', datos(), nota)).toEqual({ ok: true, texto: '__FROM_NAME__' });
  });

  it('montos crudos y con formato es_CO; fechas d/m/Y', () => {
    expect(
      sustituir(
        '__AMOUNT__|__AMOUNT_FORMATTED__|__AMOUNT_VAT_FORMATED__|__DATE_YMD__|__DATE_DUE_YMD__',
        datos(),
        nota,
      ),
    ).toEqual({
      ok: true,
      texto: '307250.00000000|$307.250,00|$34.639,00|27/11/2026|27/12/2026',
    });
  });

  it('valor null: Dolibarr deja la variable tal cual', () => {
    expect(sustituir('Ref: __REF_CLIENT__', datos(), nota)).toEqual({
      ok: true,
      texto: 'Ref: __REF_CLIENT__',
    });
  });

  it('regresión S23: constantes secretas en español o cifradas no salen en la factura', () => {
    const d = datos();
    (d.constantes as Map<string, string>).set('INTEGROS_X', 'dolcrypt:AES-256-CTR:abc');
    expect(sustituir('__[FACTURACIONE_API_CLAVE]__ __[INTEGROS_X]__', d, libre)).toEqual({
      ok: true,
      texto: '*****forbidden***** *****forbidden*****',
    });
  });

  it('constantes __[…]__ (las secretas no salen) y variables desconocidas quedan', () => {
    expect(
      sustituir('__[INTEGROS_BANCO]__ __[FACTURACIONE_API_CLAVE]__ __NO_EXISTE__', datos(), libre),
    ).toEqual({ ok: true, texto: 'Bancolombia *****forbidden***** __NO_EXISTE__' });
  });

  it('fecha actual: día, mes y año en es_CO', () => {
    expect(sustituir('__DAY__/__MONTH__/__YEAR__ __MONTH_TEXT__', datos(), nota)).toEqual({
      ok: true,
      texto: '30/11/2026 noviembre',
    });
  });

  it('no soportadas: montos en letras, teléfonos con valor, campos extra, traducciones', () => {
    for (const t of [
      '__AMOUNT_TEXT__',
      '__MYCOMPANY_PHONE__',
      '__EXTRAFIELD_REF_LOCAL__',
      '__(Invoice)__',
      '__ONLINE_PAYMENT_URL__',
    ]) {
      expect(sustituir(`x ${t}`, datos(), nota).ok).toBe(false);
    }
    // Teléfono vacío: Dolibarr da '' y sí se porta.
    expect(sustituir('[__THIRDPARTY_FAX__]', datos(), nota)).toEqual({ ok: true, texto: '[]' });
  });

  it('otro idioma: no soportado', () => {
    const d = datos();
    (d.constantes as Map<string, string>).set('MAIN_LANG_DEFAULT', 'en_US');
    expect(sustituir('__REF__', d, nota).ok).toBe(false);
  });
});

describe('price() y urlencode() de PHP', () => {
  it('formato con símbolo antes (COP) y decimales mínimos', () => {
    const d = datos();
    expect(precioDolibarr(d, '1234.5', 'COP')).toBe('$1.234,50');
    expect(precioDolibarr(d, '-1234.567', 'COP')).toBe('$-1.234,567');
    expect(precioDolibarr(d, '0', '')).toBe('0,00');
  });
  it('urlencode', () => {
    expect(urlencodePhp('a b@c.co~ñ')).toBe('a+b%40c.co%7E%C3%B1');
  });
});
