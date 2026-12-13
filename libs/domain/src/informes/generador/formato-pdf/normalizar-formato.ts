import {
  type ElementoFormato,
  type FormatoPdf,
  type RegionFormato,
  TAMANOS_PAGINA,
  type TipoElemento,
} from './formato-pdf.js';

const TIPOS: readonly TipoElemento[] = ['texto', 'campo', 'imagen', 'linea', 'empresa', 'tabla'];
/** Elementos por región como máximo (un formato guardado no puede hacer el PDF interminable). */
const MAX_ELEMENTOS = 60;

const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown, d: number, min = -1e4, max = 1e4): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d;
const numONulo = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : null;
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const color = (v: unknown, d: string): string =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d;

/** Un elemento del lienzo con sus valores por defecto (_cdFormatoNormalizarElemento). */
export function normalizarElemento(x: unknown, region: RegionFormato): ElementoFormato | null {
  const e = obj(x);
  const tipo = e.tipo as TipoElemento;
  if (!TIPOS.includes(tipo)) return null;
  // La tabla de resultados solo va en el cuerpo.
  if (tipo === 'tabla' && region !== 'body') return null;
  const base: ElementoFormato = {
    id: str(e.id, 60) || 'el',
    tipo,
    x: num(e.x, 5, 0, 500),
    y: num(e.y, 5, 0, 500),
    w: num(e.w, 60, 1, 500),
    h: num(e.h, 15, 1, 500),
  };
  if (tipo === 'texto') {
    base.texto = str(e.texto);
    base.fontSize = num(e.fontSize, 10, 6, 36);
    base.align = e.align === 'C' || e.align === 'R' ? e.align : 'L';
    base.bold = e.bold === true;
    base.italic = e.italic === true;
  } else if (tipo === 'campo') {
    base.variable = str(e.variable, 120);
    base.fontSize = num(e.fontSize, 10, 6, 36);
    base.bold = e.bold === true;
    base.italic = e.italic === true;
  } else if (tipo === 'imagen') {
    base.archivo = str(e.archivo, 120);
    base.marcaAgua = e.marcaAgua === true;
  } else if (tipo === 'linea') {
    base.grosor = num(e.grosor, 0.3, 0.1, 5);
    base.estilo = e.estilo === 'discontinuo' || e.estilo === 'punteado' ? e.estilo : 'solido';
  } else if (tipo === 'empresa') {
    const h = obj(e.header);
    const si = (k: string) => h[k] !== false;
    base.header = {
      logo: si('logo'),
      nombre: si('nombre'),
      direccion: si('direccion'),
      nit: si('nit'),
      correo: si('correo'),
    };
  } else {
    base.columnas = Array.isArray(e.columnas)
      ? e.columnas.filter((c): c is string => typeof c === 'string').slice(0, 200)
      : null;
    base.colorHeaderBg = color(e.colorHeaderBg, '#1e40af');
    base.colorHeaderTxt = color(e.colorHeaderTxt, '#ffffff');
    base.colorFilaAlt = color(e.colorFilaAlt, '#f8fafc');
    base.colorBorde = color(e.colorBorde, '#cbd5e1');
    base.grosorBorde = num(e.grosorBorde, 0.2, 0.1, 2);
    base.fontSize = numONulo(e.fontSize, 4, 20);
    base.fontSizeHeader = numONulo(e.fontSizeHeader, 5, 20);
  }
  return base;
}

/** El formato guardado (payload.formato) con todos sus campos, tolerante con lo viejo o dañado. */
export function normalizarFormato(x: unknown): FormatoPdf {
  const f = obj(x);
  const r = obj(f.regiones);
  const region = (k: RegionFormato, alto: number) => {
    const g = obj(r[k]);
    const elementos = (Array.isArray(g.elementos) ? g.elementos : [])
      .slice(0, MAX_ELEMENTOS)
      .map((e) => normalizarElemento(e, k))
      .filter((e): e is ElementoFormato => e !== null);
    return { alto: num(g.alto, alto, 0, 300), elementos };
  };
  const modo = f.fondoModo;
  return {
    pagina: f.pagina === 'carta' || f.pagina === 'a4' || f.pagina === 'oficio' ? f.pagina : 'auto',
    orientacion:
      f.orientacion === 'vertical' || f.orientacion === 'horizontal' ? f.orientacion : 'auto',
    margen: num(f.margen, 10, 0, 50),
    fondoModo: modo === 'primera' || modo === 'todas' || modo === 'ultima' ? modo : '',
    fondoPrimera: str(f.fondoPrimera, 120),
    fondoResto: str(f.fondoResto, 120),
    regiones: {
      header: region('header', 25),
      body: region('body', 0),
      footer: region('footer', 15),
    },
  };
}

/** ¿El usuario armó algo en el lienzo? Si no, el PDF usa el formato estándar. */
export function formatoVacio(f: FormatoPdf): boolean {
  return (['header', 'body', 'footer'] as const).every((k) => f.regiones[k].elementos.length === 0);
}

/**
 * «Formato estándar» (_cdFormatoConstruirEstandar): empresa a la izquierda, el nombre del informe
 * y «Página X de Y» a la derecha, los filtros aplicados debajo, la tabla completa y sin pie.
 */
export function formatoEstandar(f: FormatoPdf, titulo: string, columnas: number): FormatoPdf {
  const conFondo = f.fondoModo !== '' && f.fondoPrimera !== '';
  const [w, h] = TAMANOS_PAGINA[f.pagina === 'auto' ? (conFondo ? 'carta' : 'a4') : f.pagina];
  const horizontal = f.orientacion === 'auto' ? columnas > 7 : f.orientacion === 'horizontal';
  const ancho = Math.max(20, (horizontal ? h : w) - 2 * f.margen);
  const alto = Math.max(20, (horizontal ? w : h) - 2 * f.margen);
  const anchoEmpresa = Math.round(ancho * 0.55);
  const anchoDer = Math.max(30, ancho - anchoEmpresa - 4);
  const xDer = anchoEmpresa + 4;
  const el = (tipo: TipoElemento, n: number, extra: Partial<ElementoFormato>) =>
    normalizarElemento({ id: `el_std${n}`, tipo, ...extra }, tipo === 'tabla' ? 'body' : 'header')!;
  return {
    ...f,
    regiones: {
      header: {
        alto: 32,
        elementos: [
          el('empresa', 1, { x: 0, y: 0, w: anchoEmpresa, h: 26 }),
          el('texto', 2, {
            x: xDer,
            y: 0,
            w: anchoDer,
            h: 10,
            texto: titulo || 'Informe',
            fontSize: 15,
            align: 'R',
            bold: true,
          }),
          el('texto', 3, {
            x: xDer,
            y: 11,
            w: anchoDer,
            h: 6,
            texto: 'Página $_pagina de $_paginas',
            fontSize: 8,
            align: 'R',
            italic: true,
          }),
          el('texto', 4, {
            x: 0,
            y: 27,
            w: ancho,
            h: 5,
            texto: 'Filtros aplicados: $_filtros_aplicados',
            fontSize: 8,
          }),
        ],
      },
      body: {
        alto: 0,
        elementos: [el('tabla', 5, { x: 0, y: 0, w: ancho, h: Math.max(20, alto - 32) })],
      },
      footer: { alto: 0, elementos: [] },
    },
  };
}
