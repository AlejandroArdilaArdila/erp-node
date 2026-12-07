import { describe, expect, it, vi } from 'vitest';
import {
  type DatosNotaContablePdf,
  maquetarNotaContable,
  medidaLogo,
} from './nota-contable-pdf.js';
import { NotaContablePdfService } from './nota-contable-pdf.service.js';

const datos: DatosNotaContablePdf = {
  ref: 'NC2612-0001',
  fecha: '2026-12-31',
  observacion: 'Cierre del año',
  empresa: {
    nombre: 'EMPRESA',
    nit: '900',
    direccion: 'Calle 1',
    departamento: 'Bogotá',
    pais: 'Colombia',
  },
  movimientos: [
    {
      cuenta: '4135',
      nombreCuenta: 'COMERCIO',
      tercero: 'Ana',
      detalle: '',
      debito: 1000.5,
      credito: 0,
    },
    {
      cuenta: '9999',
      nombreCuenta: null,
      tercero: '',
      detalle: 'libre',
      debito: 0,
      credito: 1000.5,
    },
  ],
};
const op = {
  papel: 'LETTER' as const,
  copias: 1 as const,
  mostrarCuenta: true,
  mostrarDetalle: false,
  logo: null,
};
const textos = (o = op) => maquetarNotaContable(datos, o).celdas.map((c) => c.texto);

describe('maquetarNotaContable', () => {
  it('cabecera, tabla con totales y observaciones', () => {
    const t = textos();
    expect(t).toEqual(
      expect.arrayContaining([
        'EMPRESA',
        'NIT 900',
        'Bogotá - Colombia',
        'Nota contable No',
        'NC2612-0001',
        'Fecha de elaboración',
        '2026-12-31',
        'Notas Contables',
        'Cuenta',
        'SIN CUENTA',
        '$ 1,001',
        'Total',
      ]),
    );
    expect(t).not.toContain('Detalle');
    expect(t[t.length - 1]).toBe('Observaciones: <br>Cierre del año');
  });

  it('sin la columna cuenta y con la de detalle', () => {
    const t = textos({ ...op, mostrarCuenta: false, mostrarDetalle: true });
    expect(t).not.toContain('Cuenta');
    expect(t).toEqual(expect.arrayContaining(['Detalle', 'libre']));
  });

  it('Corrige integros: la segunda copia lleva su ref y su fecha en su cabecera', () => {
    const c = maquetarNotaContable(datos, { ...op, copias: 2 }).celdas;
    const refs = c.filter((x) => x.texto === 'NC2612-0001');
    expect(refs).toHaveLength(2);
    // integros las dibujaba las dos en y = 26.
    expect(refs[1].y).toBeGreaterThan(refs[0].y + 50);
  });
});

describe('medidaLogo (integros_pdf_getLogoSize)', () => {
  it('cabe en 40 × 22 conservando la proporción', () => {
    expect(medidaLogo({ ancho: 400, alto: 100 }, 40, 22)).toEqual({ w: 40, h: 10 });
    expect(medidaLogo({ ancho: 100, alto: 100 }, 40, 22)).toEqual({ w: 22, h: 22 });
  });
});

describe('NotaContablePdfService', () => {
  const servicio = (tipoNota: string | null) =>
    new NotaContablePdfService(
      {
        datosPdf: vi.fn(() =>
          Promise.resolve({
            ref: 'NC2612-0001',
            fecha: '2026-12-31',
            observacion: null,
            tipoNota,
            movimientos: datos.movimientos,
          }),
        ),
      } as never,
      { valores: () => Promise.resolve(new Map([['MAIN_INFO_SOCIETE_NOM', 'EMPRESA']])) } as never,
      { dolibarrDocumentsRoot: '' } as never,
    );

  it('genera el PDF con su nombre', async () => {
    const r = await servicio(null).pdf(5, { papel: 'LEGAL', copias: '2' });
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.nombre).toBe('Nota_contable_NC2612-0001.pdf');
  });

  it('desde el cierre fiscal solo abre notas de cierre', async () => {
    await expect(servicio(null).pdf(5, {}, true)).rejects.toMatchObject({ status: 404 });
    expect((await servicio('cierre_fiscal').pdf(5, {}, true)).nombre).toBe(
      'Cierre_fiscal_NC2612-0001.pdf',
    );
  });

  it('opciones fuera de la lista: 400', async () => {
    await expect(servicio(null).pdf(5, { papel: 'A3' })).rejects.toMatchObject({ status: 400 });
  });
});
