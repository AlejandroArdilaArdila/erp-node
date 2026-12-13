/**
 * «Formato PDF» de una consulta (payload.formato, el mismo que guardaban las consultas antes):
 * tres regiones fijas con elementos libres medidos en mm desde la esquina de su región. Lo
 * normaliza igual que el servidor (normalizar-formato.ts de @erp/domain/informes).
 */

export type RegionFormato = 'header' | 'body' | 'footer';
export type TipoElemento = 'texto' | 'campo' | 'imagen' | 'linea' | 'empresa' | 'tabla';

export interface ElementoFormato {
  id: string;
  tipo: TipoElemento;
  x: number;
  y: number;
  w: number;
  h: number;
  texto?: string;
  variable?: string;
  fontSize?: number | null;
  align?: 'L' | 'C' | 'R';
  bold?: boolean;
  italic?: boolean;
  archivo?: string;
  marcaAgua?: boolean;
  grosor?: number;
  estilo?: 'solido' | 'discontinuo' | 'punteado';
  header?: { logo: boolean; nombre: boolean; direccion: boolean; nit: boolean; correo: boolean };
  columnas?: string[] | null;
  colorHeaderBg?: string;
  colorHeaderTxt?: string;
  colorFilaAlt?: string;
  colorBorde?: string;
  grosorBorde?: number;
  fontSizeHeader?: number | null;
}

export interface FormatoCompleto {
  pagina: 'auto' | 'carta' | 'a4' | 'oficio';
  orientacion: 'auto' | 'vertical' | 'horizontal';
  margen: number;
  fondoModo: '' | 'primera' | 'todas' | 'ultima';
  fondoPrimera: string;
  fondoResto: string;
  regiones: Record<RegionFormato, { alto: number; elementos: ElementoFormato[] }>;
}

export const REGIONES: Array<{ clave: RegionFormato; titulo: string }> = [
  { clave: 'header', titulo: 'Encabezado' },
  { clave: 'body', titulo: 'Cuerpo' },
  { clave: 'footer', titulo: 'Pie' },
];

export const TIPOS_ELEMENTO: Array<{ tipo: TipoElemento; texto: string; icono: string }> = [
  { tipo: 'texto', texto: 'Texto', icono: 'title' },
  { tipo: 'campo', texto: 'Campo', icono: 'sell' },
  { tipo: 'imagen', texto: 'Imagen', icono: 'image' },
  { tipo: 'linea', texto: 'Línea', icono: 'horizontal_rule' },
  { tipo: 'empresa', texto: 'Empresa', icono: 'business' },
  { tipo: 'tabla', texto: 'Tabla', icono: 'table_chart' },
];

export const TAMANOS: Record<'carta' | 'a4' | 'oficio', [number, number]> = {
  carta: [215.9, 279.4],
  a4: [210, 297],
  oficio: [216, 330],
};

/** Variables que siempre existen (las de entradas y totales dependen de la consulta). */
export const VARIABLES_BASE = [
  '$_empresa_nombre',
  '$_empresa_direccion',
  '$_empresa_nit',
  '$_empresa_correo',
  '$_pagina',
  '$_paginas',
  '$_filtros_aplicados',
];

/** Slug de las variables ($_total_<slug>, $_<slug entrada>): sin tildes, a-z0-9 y "_". */
export function slugVariable(s: string): string {
  const r = s
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return r === '' ? 'var' : r;
}

const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown, d: number, min = -1e4, max = 1e4): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d;
const numONulo = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : null;
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const color = (v: unknown, d: string): string =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d;

let contador = 0;
export function nuevoId(): string {
  contador++;
  return `el_${Date.now().toString(36)}${contador}`;
}

export function normalizarElemento(x: unknown, region: RegionFormato): ElementoFormato | null {
  const e = obj(x);
  const tipo = e['tipo'] as TipoElemento;
  if (!TIPOS_ELEMENTO.some((t) => t.tipo === tipo)) return null;
  if (tipo === 'tabla' && region !== 'body') return null;
  const base: ElementoFormato = {
    id: str(e['id'], 60) || nuevoId(),
    tipo,
    x: num(e['x'], 5, 0, 500),
    y: num(e['y'], 5, 0, 500),
    w: num(e['w'], 60, 1, 500),
    h: num(e['h'], 15, 1, 500),
  };
  if (tipo === 'texto') {
    base.texto = str(e['texto']);
    base.fontSize = num(e['fontSize'], 10, 6, 36);
    base.align = e['align'] === 'C' || e['align'] === 'R' ? e['align'] : 'L';
    base.bold = e['bold'] === true;
    base.italic = e['italic'] === true;
  } else if (tipo === 'campo') {
    base.variable = str(e['variable'], 120);
    base.fontSize = num(e['fontSize'], 10, 6, 36);
    base.bold = e['bold'] === true;
    base.italic = e['italic'] === true;
  } else if (tipo === 'imagen') {
    base.archivo = str(e['archivo'], 120);
    base.marcaAgua = e['marcaAgua'] === true;
  } else if (tipo === 'linea') {
    base.grosor = num(e['grosor'], 0.3, 0.1, 5);
    base.estilo =
      e['estilo'] === 'discontinuo' || e['estilo'] === 'punteado' ? e['estilo'] : 'solido';
  } else if (tipo === 'empresa') {
    const h = obj(e['header']);
    const si = (k: string) => h[k] !== false;
    base.header = {
      logo: si('logo'),
      nombre: si('nombre'),
      direccion: si('direccion'),
      nit: si('nit'),
      correo: si('correo'),
    };
  } else {
    base.columnas = Array.isArray(e['columnas'])
      ? (e['columnas'] as unknown[]).filter((c): c is string => typeof c === 'string')
      : null;
    base.colorHeaderBg = color(e['colorHeaderBg'], '#1e40af');
    base.colorHeaderTxt = color(e['colorHeaderTxt'], '#ffffff');
    base.colorFilaAlt = color(e['colorFilaAlt'], '#f8fafc');
    base.colorBorde = color(e['colorBorde'], '#cbd5e1');
    base.grosorBorde = num(e['grosorBorde'], 0.2, 0.1, 2);
    base.fontSize = numONulo(e['fontSize'], 4, 20);
    base.fontSizeHeader = numONulo(e['fontSizeHeader'], 5, 20);
  }
  return base;
}

export function normalizarFormato(x: unknown): FormatoCompleto {
  const f = obj(x);
  const r = obj(f['regiones']);
  const region = (k: RegionFormato, alto: number) => {
    const g = obj(r[k]);
    const elementos = (Array.isArray(g['elementos']) ? (g['elementos'] as unknown[]) : [])
      .map((e) => normalizarElemento(e, k))
      .filter((e): e is ElementoFormato => e !== null);
    return { alto: num(g['alto'], alto, 0, 300), elementos };
  };
  const p = f['pagina'];
  const o = f['orientacion'];
  const m = f['fondoModo'];
  return {
    pagina: p === 'carta' || p === 'a4' || p === 'oficio' ? p : 'auto',
    orientacion: o === 'vertical' || o === 'horizontal' ? o : 'auto',
    margen: num(f['margen'], 10, 0, 50),
    fondoModo: m === 'primera' || m === 'todas' || m === 'ultima' ? m : '',
    fondoPrimera: str(f['fondoPrimera'], 120),
    fondoResto: str(f['fondoResto'], 120),
    regiones: {
      header: region('header', 25),
      body: region('body', 0),
      footer: region('footer', 15),
    },
  };
}

export function formatoVacio(f: FormatoCompleto): boolean {
  return REGIONES.every((r) => f.regiones[r.clave].elementos.length === 0);
}

/** Hoja real en mm: «auto» es A4 (carta con fondo) y horizontal con más de 7 columnas. */
export function hojaDe(f: FormatoCompleto, columnas: number): { ancho: number; alto: number } {
  const conFondo = f.fondoModo !== '' && f.fondoPrimera !== '';
  const [w, h] = TAMANOS[f.pagina === 'auto' ? (conFondo ? 'carta' : 'a4') : f.pagina];
  const horizontal = f.orientacion === 'auto' ? columnas > 7 : f.orientacion === 'horizontal';
  return horizontal ? { ancho: h, alto: w } : { ancho: w, alto: h };
}

/** Alto del cuerpo: la hoja menos márgenes, encabezado y pie. */
export function altoCuerpo(f: FormatoCompleto, columnas: number): number {
  const hoja = hojaDe(f, columnas);
  return Math.max(20, hoja.alto - 2 * f.margen - f.regiones.header.alto - f.regiones.footer.alto);
}

/** Un elemento nuevo con su tamaño por defecto, corrido un poco para que no se encimen. */
export function nuevoElemento(
  tipo: TipoElemento,
  region: RegionFormato,
  anchoUtil: number,
  alto: number,
): ElementoFormato {
  const tam: Record<TipoElemento, [number, number]> = {
    texto: [80, 14],
    campo: [55, 8],
    imagen: [40, 20],
    linea: [anchoUtil, 6],
    empresa: [anchoUtil, 22],
    tabla: [anchoUtil, alto],
  };
  const desplazamiento = tipo === 'tabla' ? 0 : 4 + (contador % 5) * 4;
  const [w, h] = tam[tipo];
  return normalizarElemento(
    {
      id: nuevoId(),
      tipo,
      x: tipo === 'linea' || tipo === 'empresa' ? 0 : desplazamiento,
      y: desplazamiento,
      w,
      h,
      texto: tipo === 'texto' ? 'Texto' : undefined,
    },
    region,
  )!;
}

/** «Formato estándar»: empresa, nombre del informe, página, filtros aplicados y la tabla. */
export function formatoEstandar(
  f: FormatoCompleto,
  titulo: string,
  columnas: number,
): FormatoCompleto {
  const hoja = hojaDe(f, columnas);
  const ancho = Math.max(20, hoja.ancho - 2 * f.margen);
  const alto = Math.max(20, hoja.alto - 2 * f.margen);
  const anchoEmpresa = Math.round(ancho * 0.55);
  const anchoDer = Math.max(30, ancho - anchoEmpresa - 4);
  const xDer = anchoEmpresa + 4;
  const el = (tipo: TipoElemento, extra: Partial<ElementoFormato>) =>
    normalizarElemento({ id: nuevoId(), tipo, ...extra }, tipo === 'tabla' ? 'body' : 'header')!;
  return {
    ...f,
    regiones: {
      header: {
        alto: 32,
        elementos: [
          el('empresa', { x: 0, y: 0, w: anchoEmpresa, h: 26 }),
          el('texto', {
            x: xDer,
            y: 0,
            w: anchoDer,
            h: 10,
            texto: titulo || 'Informe',
            fontSize: 15,
            align: 'R',
            bold: true,
          }),
          el('texto', {
            x: xDer,
            y: 11,
            w: anchoDer,
            h: 6,
            texto: 'Página $_pagina de $_paginas',
            fontSize: 8,
            align: 'R',
            italic: true,
          }),
          el('texto', {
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
        elementos: [el('tabla', { x: 0, y: 0, w: ancho, h: Math.max(20, alto - 32) })],
      },
      footer: { alto: 0, elementos: [] },
    },
  };
}
