import { BadRequestException } from '@nestjs/common';
import { anchosColumnas, puntosTabla, tablaInformePdf } from './tabla-informe-pdf.js';
import { PdfInformesService } from './pdf-informes.service.js';

const paginas = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

const base = {
  nombre: 'informe-ventas-resumen',
  titulo: 'Resumen de ventas',
  subtitulo: 'Facturas validadas por mes',
  condiciones: ['Desde: 01/12/2026', 'Hasta: 08/12/2026'],
  columnas: [
    { titulo: 'Mes', alinea: 'izquierda' as const, ancho: 140 },
    { titulo: 'Facturas', alinea: 'derecha' as const, ancho: 100 },
    { titulo: 'Total facturado', alinea: 'derecha' as const, ancho: 160 },
  ],
  filas: [
    ['Noviembre', '57', '$ 11.129.326'],
    ['Diciembre', '279', '-$ 2.700'],
  ],
  totales: [{ titulo: 'Total', valor: '$ 11.126.626' }],
  totalFilas: 2,
};

function servicio(valores: Record<string, string> = {}) {
  const config = {
    valores: vi.fn(
      async (nombres: string[]) =>
        new Map(nombres.filter((n) => n in valores).map((n) => [n, valores[n]])),
    ),
  };
  return new PdfInformesService(config as never, { dolibarrDocumentsRoot: '' } as never);
}

describe('PDF de la grilla de un informe', () => {
  it('anchos proporcionales al ancho útil de A4 horizontal y letra según las columnas', () => {
    const a = anchosColumnas([100, 300]);
    expect(a[0]! + a[1]!).toBeCloseTo(277);
    expect(a[1]! / a[0]!).toBeCloseTo(3);
    expect(puntosTabla(10)).toBe(7.5);
    expect(puntosTabla(15)).toBe(6.5);
    expect(puntosTabla(25)).toBe(5.5);
  });

  it('una tabla corta cabe en una página; muchas filas pasan a varias', async () => {
    const e = { nombre: 'Mercaboy', nit: '900', logo: null, generado: 'Generado' };
    const corta = await tablaInformePdf({ ...base }, e);
    expect(corta.subarray(0, 5).toString()).toBe('%PDF-');
    expect(paginas(corta)).toBe(1);
    const filas = Array.from({ length: 300 }, (_, i) => [`Mes ${i}`, String(i), '$ 1.000']);
    const larga = await tablaInformePdf({ ...base, filas, totalFilas: 900 }, e);
    expect(paginas(larga)).toBeGreaterThan(5);
  });

  it('el servicio arma el PDF con la empresa y nombra el archivo con el día', async () => {
    const s = servicio({ MAIN_INFO_SOCIETE_NOM: 'Mercaboy', MAIN_INFO_SIREN: '900123' });
    const r = await s.pdf(base, 'ana', new Date(2026, 11, 8, 10, 30));
    expect(r.nombre).toBe('informe-ventas-resumen-20261208.pdf');
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('rechaza un cuerpo inválido con 400', async () => {
    const s = servicio();
    await expect(s.pdf({ ...base, nombre: '../x' }, 'ana')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const error = await s.pdf({ ...base, filas: [['solo uno']] }, 'ana').catch((e: unknown) => e);
    expect((error as BadRequestException).getResponse()).toEqual({
      error: 'PDF inválido (cuerpo: cada fila lleva un valor por columna).',
    });
    await expect(s.pdf({ ...base, columnas: [] }, 'ana')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(s.pdf({ ...base, sql: 'x' }, 'ana')).rejects.toBeInstanceOf(BadRequestException);
  });
});
