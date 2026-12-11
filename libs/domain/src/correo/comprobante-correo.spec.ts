import { describe, expect, it } from 'vitest';
import { documentoCorreoComprobante } from './comprobante-correo.js';

const base = {
  ref: 'RC2612-0003',
  fecha: '2026-12-10',
  valor: '1250000.5',
  observacion: '<p>Abono&nbsp;de <b>diciembre</b> &amp; otros</p>',
  email: 'cliente@ejemplo.co',
  tercero: { nombre: 'Cliente SAS', nit: '900123' },
  mediosPago: ['Bancolombia', '', 'Caja'],
  movimientos: [
    { facturas: 'FV-1' },
    { facturas: ' FV-1 ' },
    { facturas: '' },
    { facturas: 'FV-2' },
  ],
};

describe('documentoCorreoComprobante', () => {
  it('recibo: destinatario, variables y el PDF adjunto', () => {
    const d = documentoCorreoComprobante('recibo_caja', 3, base, 'EMPRESA');
    expect(d).toMatchObject({
      tipo: 'recibo_caja',
      idDocumento: 3,
      refDocumento: 'RC2612-0003',
      para: ['cliente@ejemplo.co'],
      adjuntos: [{ clave: 'pdf', nombre: 'recibo_caja_RC2612-0003.pdf', marcado: true }],
    });
    expect(d.valores).toMatchObject({
      EMPRESA: 'EMPRESA',
      TERCERO: 'Cliente SAS',
      TERCERO_NIT: '900123',
      CONCEPTO: 'Abono de FV-1, FV-2',
      MEDIO_PAGO: 'Bancolombia, Caja',
    });
    expect(d.valores.TOTAL).toContain('1.250.000,50');
  });

  it('egreso sin documentos: el concepto es la observación en texto plano', () => {
    const d = documentoCorreoComprobante(
      'egreso',
      9,
      { ...base, email: '', movimientos: [] },
      'EMPRESA',
    );
    expect(d.para).toEqual([]);
    expect(d.valores.CONCEPTO).toBe('Abono de diciembre & otros');
    expect(d.adjuntos[0].nombre).toBe('comprobante_egreso_RC2612-0003.pdf');
  });
});
