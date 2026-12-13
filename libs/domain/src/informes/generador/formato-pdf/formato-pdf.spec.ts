import { HttpException } from '@nestjs/common';
import {
  hojaDelFormato,
  letraTabla,
  pdfConFormato,
  slugVariable,
  sustituirVariables,
} from './formato-pdf.js';
import { FormatoPdfInformesService } from './formato-pdf.service.js';
import { formatoEstandar, formatoVacio, normalizarFormato } from './normalizar-formato.js';

const paginas = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

const empresa = {
  nombre: 'Mercaboy',
  direccion: 'Calle 1',
  nit: '900',
  correo: 'a@b.co',
  logo: null,
};

const datos = (filas: number, formato: unknown = {}) => ({
  titulo: 'Ventas',
  columnas: [
    { nombre: 'mes', titulo: 'Mes', alinea: 'L' as const },
    { nombre: 'total', titulo: 'Total', alinea: 'R' as const },
  ],
  filas: Array.from({ length: filas }, (_, i) => [`Mes ${i}`, `$ ${i}.000`]),
  totales: ['', '$ 99'],
  estilos: [{ fila: 0, columna: 1, fondo: '#ff0000', texto: '#ffffff' }],
  variables: { filtros_aplicados: 'Desde: 01/12/2026' },
  formato: normalizarFormato(formato),
});

function servicio(valores: Record<string, string> = {}, raiz = '') {
  const constantes = {
    valores: vi.fn(
      async (n: string[]) => new Map(n.filter((k) => k in valores).map((k) => [k, valores[k]])),
    ),
  };
  return new FormatoPdfInformesService(
    constantes as never,
    { dolibarrDocumentsRoot: raiz } as never,
  );
}

describe('Formato PDF del generador', () => {
  it('variables: slug sin tildes y sustitución que deja las desconocidas', () => {
    expect(slugVariable('Valor Neto (año)')).toBe('valor_neto_ano');
    expect(slugVariable('***')).toBe('var');
    expect(
      sustituirVariables('Pág. $_pagina de $_PAGINAS $_otra', { pagina: '1', paginas: '3' }),
    ).toBe('Pág. 1 de 3 $_otra');
  });

  it('hoja: «auto» es A4 (carta con fondo) y horizontal con más de 7 columnas', () => {
    const f = normalizarFormato({});
    expect(hojaDelFormato(f, 3)).toEqual({ ancho: 210, alto: 297 });
    expect(hojaDelFormato(f, 8)).toEqual({ ancho: 297, alto: 210 });
    const fondo = normalizarFormato({ fondoModo: 'todas', fondoPrimera: 'builtin:clasico' });
    expect(hojaDelFormato(fondo, 3)).toEqual({ ancho: 215.9, alto: 279.4 });
    expect(
      hojaDelFormato(normalizarFormato({ pagina: 'oficio', orientacion: 'vertical' }), 20),
    ).toEqual({
      ancho: 216,
      alto: 330,
    });
    expect([letraTabla(5), letraTabla(8), letraTabla(10), letraTabla(13)]).toEqual([8, 7, 6, 5.5]);
  });

  it('normaliza un formato dañado: sin tabla fuera del cuerpo, límites y valores por defecto', () => {
    const f = normalizarFormato({
      margen: 999,
      pagina: 'x',
      regiones: {
        header: {
          alto: 20,
          elementos: [{ tipo: 'tabla' }, { tipo: 'texto', x: 'a' }, { tipo: 'raro' }],
        },
        body: { elementos: [{ tipo: 'tabla', colorHeaderBg: 'rojo', columnas: ['a', 3] }] },
      },
    });
    expect(f.margen).toBe(50);
    expect(f.pagina).toBe('auto');
    expect(f.regiones.header.elementos).toHaveLength(1);
    expect(f.regiones.header.elementos[0]).toMatchObject({
      tipo: 'texto',
      x: 5,
      fontSize: 10,
      align: 'L',
    });
    expect(f.regiones.body.elementos[0]).toMatchObject({
      colorHeaderBg: '#1e40af',
      columnas: ['a'],
    });
    expect(f.regiones.footer).toEqual({ alto: 15, elementos: [] });
    expect(formatoVacio(normalizarFormato(null))).toBe(true);
  });

  it('formato estándar: empresa, título, página, filtros y la tabla del ancho útil', () => {
    const f = formatoEstandar(normalizarFormato({}), 'Ventas', 3);
    expect(f.regiones.header.alto).toBe(32);
    expect(f.regiones.header.elementos.map((e) => e.tipo)).toEqual([
      'empresa',
      'texto',
      'texto',
      'texto',
    ]);
    expect(f.regiones.header.elementos[1].texto).toBe('Ventas');
    expect(f.regiones.body.elementos[0]).toMatchObject({ tipo: 'tabla', w: 190 });
    expect(f.regiones.footer.elementos).toEqual([]);
  });

  it('pagina la tabla y repite encabezado y pie en cada hoja', async () => {
    const f = formatoEstandar(normalizarFormato({}), 'Ventas', 2);
    f.regiones.footer = {
      alto: 10,
      elementos: [{ id: 'p', tipo: 'texto', x: 0, y: 0, w: 100, h: 8, texto: '$_empresa_nombre' }],
    };
    const corta = await pdfConFormato({ ...datos(3), formato: f }, empresa, new Map());
    expect(corta.subarray(0, 5).toString()).toBe('%PDF-');
    expect(paginas(corta)).toBe(1);
    const larga = await pdfConFormato({ ...datos(400), formato: f }, empresa, new Map());
    expect(paginas(larga)).toBeGreaterThan(5);
  });

  it('el servicio usa el formato estándar si el lienzo está vacío y pone el fondo incluido', async () => {
    const s = servicio({ MAIN_INFO_SOCIETE_NOM: 'Mercaboy' });
    const r = await s.pdf({
      ...datos(5, { fondoModo: 'todas', fondoPrimera: 'builtin:moderno' }),
      formato: { fondoModo: 'todas', fondoPrimera: 'builtin:moderno' },
    });
    expect(r.contenido.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.contenido.toString('latin1')).toContain('/Subtype /Image');
    expect(r.nombre).toMatch(/^informe_consulta_\d{4}-\d{2}-\d{2}_\d{4}\.pdf$/);
  });

  it('rechaza un cuerpo inválido con 400', async () => {
    const s = servicio();
    const e = await s.pdf({ ...datos(1), filas: [['solo uno']] }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HttpException);
    expect((e as HttpException).getStatus()).toBe(400);
  });

  it('fondos: los tres incluidos; sin carpeta de documentos no se puede subir', async () => {
    const s = servicio();
    const f = await s.fondos();
    expect(f.map((x) => x.valor)).toEqual([
      'builtin:clasico',
      'builtin:moderno',
      'builtin:corporativo',
    ]);
    expect(f[0].imagen.startsWith('data:image/png;base64,')).toBe(true);
    const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
    await expect(s.subir('imagen', png)).rejects.toMatchObject({ status: 503 });
    await expect(s.subir('fondo', Buffer.from('ffd8ff00', 'hex'))).rejects.toMatchObject({
      status: 400,
    });
    expect(await s.imagen('img:../../etc/passwd')).toBeNull();
  });
});

describe('Anexo de gráficas del PDF', () => {
  // PNG 1×1 válido.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  it('lee las medidas del PNG y agrega hojas para las gráficas', async () => {
    const { medidasPng } = await import('./formato-pdf.js');
    expect(medidasPng(png)).toEqual({ ancho: 1, alto: 1 });
    expect(medidasPng(Buffer.from('nada'))).toBeNull();
    const f = formatoEstandar(normalizarFormato({}), 'Ventas', 2);
    const sin = await pdfConFormato({ ...datos(3), formato: f }, empresa, new Map());
    const con = await pdfConFormato(
      { ...datos(3), formato: f, graficas: [1, 2, 3].map((n) => ({ titulo: `G${n}`, png })) },
      empresa,
      new Map(),
    );
    expect(paginas(sin)).toBe(1);
    expect(paginas(con)).toBe(3);
  });

  it('el servicio rechaza una gráfica que no es PNG', async () => {
    const s = servicio();
    const e = await s
      .pdf({ ...datos(1), graficas: [{ titulo: 'x', imagen: 'data:text/html;base64,AAAA' }] })
      .catch((x: unknown) => x);
    expect((e as HttpException).getStatus()).toBe(400);
  });
});
