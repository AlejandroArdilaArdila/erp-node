import { describe, expect, it } from 'vitest';
import { type DatosComprobantePdf, maquetarComprobante } from './comprobante-pdf.js';
import { ComprobantePdfService } from './comprobante-pdf.service.js';

const datos: DatosComprobantePdf = {
  ref: 'CE2612-0007',
  fecha: '2026-12-10',
  valor: '1250000.00000000',
  observacion: 'Pago &amp; abono',
  tercero: {
    nombre: 'Proveedor SAS',
    nit: '900123',
    telefono: '3001234567',
    direccion: 'Calle 1',
    ciudad: 'Cali',
  },
  mediosPago: ['Bancolombia', 'Caja general'],
  movimientos: [
    {
      cuenta: '220505',
      nombreCuenta: 'PROVEEDORES',
      tercero: '',
      facturas: 'FP-88',
      detalle: '',
      debito: 1250000,
      credito: 0,
    },
    {
      cuenta: '111005',
      nombreCuenta: 'BANCOS',
      tercero: '',
      facturas: '',
      detalle: 'Transferencia',
      debito: 0,
      credito: 1250000,
    },
  ],
  empresa: {
    nombre: 'EMPRESA',
    nit: '900',
    direccion: 'Calle 2',
    departamento: 'Valle',
    pais: 'Colombia',
  },
};
const op = {
  papel: 'LETTER' as const,
  copias: 1 as const,
  mostrarCuenta: true,
  mostrarDetalle: false,
  logo: null,
};
const textos = (tipo: 'recibo' | 'egreso', o = op) =>
  maquetarComprobante(tipo, datos, o).celdas.map((c) => c.texto);

describe('maquetarComprobante', () => {
  it('egreso: cabecera, tercero, valor en letras, formas de pago, tabla y firmas', () => {
    const t = textos('egreso');
    expect(t).toEqual(
      expect.arrayContaining([
        'EMPRESA',
        'NIT 900',
        'Valle - Colombia',
        'Comprobante No',
        'CE2612-0007',
        'Pagamos a',
        'Proveedor SAS',
        '2026-12-10',
        'Un millón doscientos cincuenta mil',
        '$ 1,250,000',
        'Forma de pago',
        'Bancolombia',
        'Caja general',
        'FP-88',
        'Firma Elaborado',
        'Firma Recibido',
      ]),
    );
    expect(t.some((x) => x.includes('Observaciones: <br>Pago & abono'))).toBe(true);
  });

  it('recibo: «Recibo No» y «Recibimos de»', () => {
    const t = textos('recibo');
    expect(t).toEqual(expect.arrayContaining(['Recibo No', 'Recibimos de']));
    expect(t).not.toContain('Pagamos a');
  });

  it('dos copias repiten el documento debajo, en la misma hoja', () => {
    const una = maquetarComprobante('egreso', datos, op);
    const dos = maquetarComprobante('egreso', datos, { ...op, copias: 2 });
    const refs = dos.celdas.filter((c) => c.texto === 'CE2612-0007');
    expect(refs.map((c) => c.pagina)).toEqual([1, 1]);
    expect(refs[1].y).toBeGreaterThan(refs[0].y + 100);
    expect(dos.celdas.length).toBeGreaterThan(una.celdas.length * 1.8);
  });

  it('cada forma de pago lleva su marco (Rect)', () => {
    const l = maquetarComprobante('egreso', datos, op);
    expect(l.celdas.filter((c) => c.tipo === 'Rect')).toHaveLength(2);
  });
});

describe('ComprobantePdfService.opciones', () => {
  it('valores por defecto: carta, 1 copia, con cuenta, sin detalle, referencia externa', () => {
    expect(ComprobantePdfService.opciones({})).toEqual({
      papel: 'LETTER',
      copias: '1',
      detalle: '0',
      cuenta: '1',
      referencia: 'externa',
    });
  });
  it('rechaza valores desconocidos', () => {
    expect(() => ComprobantePdfService.opciones({ papel: 'A4' })).toThrow();
  });
});
