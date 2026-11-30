import { describe, expect, it } from 'vitest';
import {
  dolTextIsHtml,
  type FacturaParaEnvio,
  htmlATextoPlano,
  jsonDianParaEnvio,
} from './envio-dian-json.js';

const factura = (o: Partial<FacturaParaEnvio> = {}): FacturaParaEnvio => ({
  id: 1,
  type: 0,
  totalHt: '1000',
  totalTva: '190',
  totalTtc: '1190.00000000',
  refClient: null,
  notePublic: null,
  proyecto: null,
  extras: {
    nota_facturacion: null,
    orden_compra: null,
    retefuente: null,
    reteiva: null,
    reteica: null,
  },
  lineas: [],
  retencionesLineas: [],
  textoLibre: '',
  ...o,
});
const sinEmbalaje = () => Promise.resolve(null);

describe('jsonDianParaEnvio (port de integrosJsonDianParaEnvio de Dolibarr)', () => {
  it('un json_dian que no es documento se envía tal cual', async () => {
    await expect(jsonDianParaEnvio('{}', factura(), sinEmbalaje)).resolves.toEqual({
      ok: true,
      json: '{}',
      cambio: false,
    });
    await expect(jsonDianParaEnvio('{"a":1}', null, sinEmbalaje)).resolves.toMatchObject({
      json: '{"a":1}',
    });
  });

  // PHP 8.3 (serialize_precision -1) vuelve a escribir 1190.0 como 1190 y {} como [].
  it('completa orden de compra, peso, observaciones, retenciones y neto conservando el orden y los tipos', async () => {
    const r = await jsonDianParaEnvio(
      '{"dataFactura":{"peso":null,"total":1190.0,"invoice_lines":[{"ref":"P1","um":null}],"extra":{}}}',
      factura({
        refClient: 'OC-1',
        notePublic: '<p>Hola&nbsp;&amp; adiós</p>',
        extras: {
          nota_facturacion: 'VISA',
          orden_compra: ' X ',
          retefuente: '25',
          reteiva: null,
          reteica: null,
        },
        lineas: [{ fkProduct: '7', qty: '2', unidadPeso: 'GRAMOS', unidadMedida: '1500.5' }],
        retencionesLineas: [
          { total_ht: '1000', total_tva: '190', retefuente: '25', reteiva: '0', ica: '0' },
        ],
      }),
      (ref) => Promise.resolve(ref === 'P1' ? 'CAJA' : null),
    );
    expect(r).toMatchObject({ ok: true, cambio: true });
    const json = (r as { json: string }).json;
    expect(json).toBe(
      '{"dataFactura":{"peso":"PESO MERCANCÍA <span style=\\"color:red;\\">3.001 (Gm)</span> más <span style=\\"color:red;\\">0 (Unidades)</span>",' +
        '"total":1190,"invoice_lines":[{"ref":"P1","um":"CAJA"}],"extra":[],"notaFacturacion":"VISA","note":"VISA","ordenCompra":"X",' +
        '"observaciones":"Referencia cliente: OC-1\\nHola\u00a0& adiós",' + // &nbsp; → U+00A0, como PHP
        '"with_holding_tax_total":[{"tax_name":"Retefuente","percent":"2.5","per_mil":false,"taxable_amount":"1000.00","tax_amount":"25.00"}],' +
        '"total_retenciones":"25.00","neto_a_pagar":"1190.00"}}',
    );
  });

  it('una nota con variables sin sus datos cargados no se arma: el documento no se envía', async () => {
    const r = await jsonDianParaEnvio(
      '{"dataFactura":{}}',
      factura({ notePublic: 'Pago: __METODO_PAGO__' }),
      sinEmbalaje,
    );
    expect(r).toEqual({ ok: false, noSoportado: expect.stringContaining('nota pública') });
  });
});

describe('texto de la nota (pdf_simple::htmlATextoPlano y dol_textishtml)', () => {
  it('convierte HTML a texto con saltos y deja el texto plano igual', () => {
    expect(htmlATextoPlano('<p>Uno</p><p>Dos<br/>Tres</p>')).toBe('Uno\nDos\nTres');
    expect(htmlATextoPlano('  línea 1 \r\n línea 2  ')).toBe('línea 1\nlínea 2');
    expect(dolTextIsHtml('ver https://x.co/?a=1&amp;b=2')).toBe(false);
    expect(dolTextIsHtml('A &amp; B')).toBe(true);
  });
});
