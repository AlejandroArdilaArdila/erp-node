import {
  contenidoDocumentoSoporte,
  type DatosDocumentoSoportePdf,
  dibujarDocumentoSoporte,
} from './documento-soporte-pdf.js';

const DATOS: DatosDocumentoSoportePdf = {
  nota: false,
  ref: 'DS12',
  borrador: false,
  fecha: '2026-12-02',
  vencimiento: '2026-12-31',
  refProveedor: 'CC-7',
  empresa: {
    nombre: 'Mercaboy SAS',
    nit: '900123456',
    clasificacion: 'Responsable IVA',
    direccion: 'Calle 1 # 2-3',
    ciudad: '111511 Bogotá',
    telefono: '601 555',
    correo: 'info@mercaboy.com',
    web: 'mercaboy.com',
    menciones: ['Somos agentes retenedores'],
  },
  proveedor: {
    nombre: 'Juan Pérez',
    nit: '1020304',
    clasificacion: 'No responsable IVA',
    direccion: 'Vereda La Paz',
    ciudad: 'Chía',
    telefono: null,
    correo: 'juan@correo.co',
  },
  condicionPago: 'A 30 días',
  medioPago: 'Transferencia',
  moneda: 'COP',
  lineas: [
    {
      ref: 'P40',
      nombre: 'Papa',
      descripcion: null,
      cantidad: '10.0000',
      precio: '5256.0000',
      descuento: '0.00',
      iva: '0.000',
      subtotal: '52560.00',
      totalIva: '0.00',
    },
    {
      ref: 'P41',
      nombre: 'Flete',
      descripcion: '<p>Transporte &amp; cargue</p>',
      cantidad: '1.0000',
      precio: '10000.0000',
      descuento: '10.00',
      iva: '19.000',
      subtotal: '9000.00',
      totalIva: '1710.00',
    },
  ],
  subtotal: '61560.00',
  inc: '0.00',
  retenciones: { retefuente: '1539.00', reteiva: null, reteica: '0.00' },
  total: '61731.00',
  notaPublica: null,
  dian: { cuds: 'abc123', qr: 'https://catalogo-vpfe.dian.gov.co/x', fecha: '2026-12-02 15:04:05' },
  resolucion: {
    numero: '18760000001',
    prefijo: 'DS',
    desde: '1',
    hasta: '100',
    fechaDesde: '2026-01-01',
    fechaHasta: '2027-12-31',
  },
  origen: null,
};

describe('PDF del documento soporte', () => {
  it('título, número, CUDS, autorización y datos del documento soporte', () => {
    const c = contenidoDocumentoSoporte(DATOS);
    expect(c.titulo).toMatch(/^Documento soporte en adquisiciones/);
    expect(c.numero).toBe('No. DS12');
    expect(c.cuds).toBe('abc123');
    expect(c.autorizacion).toEqual([
      'Autorización documento soporte',
      'No 18760000001 de 2026-01-01 - 2027-12-31 autoriza DS-1 a DS-100',
    ]);
    expect(c.datos).toEqual([
      ['Fecha', '02/12/2026'],
      ['Vencimiento', '31/12/2026'],
      ['Generación CUDS', '02/12/2026 15:04'],
      ['Ref. del proveedor', 'CC-7'],
      ['Medio de pago', 'Transferencia'],
      ['Moneda', 'COP'],
    ]);
    expect(c.proveedor.lineas).toEqual([
      'NIT: 1020304',
      'Obligación: No responsable IVA',
      'Dirección: Vereda La Paz, Chía',
      'Correo: juan@correo.co',
    ]);
    expect(c.menciones).toEqual(['Somos agentes retenedores']);
  });

  it('líneas con columna de descuento y totales con las retenciones (cuadran con lo que se paga)', () => {
    const c = contenidoDocumentoSoporte(DATOS);
    expect(c.descuentos).toBe(true);
    expect(c.filas).toEqual([
      ['P40 - Papa', '0%', '5.256', '10', '', '52.560'],
      ['P41 - Flete\nTransporte & cargue', '19%', '10.000', '1', '10%', '9.000'],
    ]);
    expect(c.totales).toEqual([
      ['Subtotal', '61.560'],
      ['IVA 19%', '1.710'],
      ['Retención en la fuente', '-1.539'],
      ['Total a pagar', '61.731'],
    ]);
  });

  it('nota de ajuste: su título, su CUDS, el documento soporte que corrige y montos en positivo', () => {
    const c = contenidoDocumentoSoporte({
      ...DATOS,
      nota: true,
      ref: 'NAS3',
      lineas: [{ ...DATOS.lineas[0], cantidad: '-2.0000', subtotal: '-10512.00' }],
      subtotal: '-10512.00',
      retenciones: { retefuente: '-262.80', reteiva: null, reteica: null },
      total: '-10249.20',
      origen: { ref: 'DS12', cuds: 'cudsorigen' },
    });
    expect(c.titulo).toBe('Nota de ajuste del documento soporte');
    expect(c.autorizacion[0]).toBe('Autorización nota de ajuste del documento soporte');
    expect(c.datos.slice(0, 2)).toEqual([
      ['Documento soporte asociado', 'DS12'],
      ['CUDS asociado', 'cudsorigen'],
    ]);
    expect(c.datos.map(([e]) => e)).not.toContain('Vencimiento');
    expect(c.cuds).toBe('abc123');
    expect(c.filas[0]).toEqual(['P40 - Papa', '0%', '5.256', '2', '10.512']);
    expect(c.totales).toEqual([
      ['Subtotal', '10.512'],
      ['Retención en la fuente', '-262,80'],
      ['Total de la nota', '10.249,20'],
    ]);
  });

  it('borrador sin transacción: "No validado", sin CUDS ni QR', async () => {
    const c = contenidoDocumentoSoporte({
      ...DATOS,
      borrador: true,
      dian: null,
      resolucion: null,
    });
    expect(c.numero).toBe('No. No validado');
    expect(c.cuds).toBeNull();
    expect(c.qr).toBeNull();
    expect(c.autorizacion).toEqual([]);
    const pdf = await dibujarDocumentoSoporte(c, { papel: 'A4', logo: null });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('dibuja varias hojas con el QR', async () => {
    const lineas = Array.from({ length: 60 }, (_, i) => ({
      ...DATOS.lineas[0],
      ref: `P${i}`,
    }));
    const pdf = await dibujarDocumentoSoporte(contenidoDocumentoSoporte({ ...DATOS, lineas }), {
      papel: 'LETTER',
      logo: null,
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
