import { existsSync } from 'node:fs';
import { textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/**
 * PDF de una consulta del generador con su «Formato PDF» (pestaña Informe y PDF; imita
 * accion=consulta_pdf de consulta_dinamica_ajax.php): tres regiones fijas (encabezado, cuerpo y
 * pie) con elementos libres —texto, campo, imagen, línea, empresa y, solo en el cuerpo, la tabla
 * de resultados— medidos en mm desde la esquina de su región, más un fondo de página opcional.
 *
 * El encabezado, los elementos sueltos del cuerpo y el pie se repiten en cada página; la tabla
 * ocupa su rectángulo y sigue en la página siguiente con la cabecera de columnas repetida.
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
  header?: {
    logo?: boolean;
    nombre?: boolean;
    direccion?: boolean;
    nit?: boolean;
    correo?: boolean;
  };
  columnas?: string[] | null;
  colorHeaderBg?: string;
  colorHeaderTxt?: string;
  colorFilaAlt?: string;
  colorBorde?: string;
  grosorBorde?: number;
  fontSizeHeader?: number | null;
}

export interface FormatoPdf {
  pagina: 'auto' | 'carta' | 'a4' | 'oficio';
  orientacion: 'auto' | 'vertical' | 'horizontal';
  margen: number;
  fondoModo: '' | 'primera' | 'todas' | 'ultima';
  fondoPrimera: string;
  fondoResto: string;
  regiones: Record<RegionFormato, { alto: number; elementos: ElementoFormato[] }>;
}

export interface ColumnaPdf {
  /** Nombre de la columna en la consulta (el elemento tabla elige columnas por nombre). */
  nombre: string;
  titulo: string;
  alinea: 'L' | 'C' | 'R';
  /** Peso del ancho (proporción); sin él, según el contenido como en Dolibarr. */
  ancho?: number;
}

export interface EstiloCeldaPdf {
  fila: number;
  columna: number;
  fondo?: string;
  texto?: string;
}

export interface DatosFormatoPdf {
  titulo: string;
  columnas: ColumnaPdf[];
  filas: string[][];
  /** Texto del total por columna ('' sin total); sin totales, vacío. */
  totales: string[];
  estilos: EstiloCeldaPdf[];
  /** Variables $_xxx en minúsculas y sin "$_": empresa, entradas, totales, filtros aplicados. */
  variables: Record<string, string>;
  formato: FormatoPdf;
  /** Gráficas marcadas «Mostrar en informe» (PNG), en un anexo después de la tabla. */
  graficas?: Array<{ titulo: string; png: Buffer }>;
}

export interface EmpresaFormatoPdf {
  nombre: string;
  direccion: string;
  nit: string;
  correo: string;
  logo: Buffer | null;
}

/** Imágenes ya leídas: la clave es el valor guardado (`img:…`, `builtin:…`, `custom:…`). */
export type ImagenesFormato = ReadonlyMap<string, Buffer>;

type RGB = [number, number, number];
const K = 72 / 25.4;
export const TAMANOS_PAGINA: Record<'carta' | 'a4' | 'oficio', [number, number]> = {
  carta: [215.9, 279.4],
  a4: [210, 297],
  oficio: [216, 330],
};
const TINTA: RGB = [30, 30, 30];
const GRIS: RGB = [90, 90, 90];
const PADDING = 1;
const DEJAVU = '/usr/share/fonts/dejavu-sans-fonts';

/** «#1e40af» → RGB; inválido, el de reserva. */
export function colorHex(v: unknown, reserva: RGB): RGB {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) return reserva;
  return [1, 3, 5].map((i) => Number.parseInt(v.slice(i, i + 2), 16)) as RGB;
}

/** Mezcla con blanco (0 = igual, 1 = blanco). */
function tinte(c: RGB, f: number): RGB {
  return c.map((x) => Math.round(x + f * (255 - x))) as RGB;
}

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

/** Sustituye $_xxx por su valor (las que no existen quedan como están). */
export function sustituirVariables(texto: string, variables: Record<string, string>): string {
  return texto.replace(/\$_([a-zA-Z0-9_]+)/g, (m, k: string) => {
    const v = variables[k.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/** Tamaño de hoja y orientación reales: «auto» como Dolibarr (carta con fondo, horizontal > 7 col.). */
export function hojaDelFormato(f: FormatoPdf, columnas: number): { ancho: number; alto: number } {
  const conFondo = f.fondoModo !== '' && f.fondoPrimera !== '';
  const [w, h] = TAMANOS_PAGINA[f.pagina === 'auto' ? (conFondo ? 'carta' : 'a4') : f.pagina];
  const horizontal = f.orientacion === 'auto' ? columnas > 7 : f.orientacion === 'horizontal';
  return horizontal ? { ancho: h, alto: w } : { ancho: w, alto: h };
}

/** Letra de la tabla según las columnas (Dolibarr): 8, 7 desde 8, 6 desde 10, 5,5 desde 13. */
export function letraTabla(columnas: number): number {
  return columnas >= 13 ? 5.5 : columnas >= 10 ? 6 : columnas >= 8 ? 7 : 8;
}

/** Pesos de las columnas según el contenido más largo de las primeras 100 filas (3 a 50). */
export function pesosPorContenido(titulos: string[], filas: string[][]): number[] {
  const muestra = filas.slice(0, 100);
  return titulos.map((t, i) => {
    let max = t.length;
    for (const f of muestra) max = Math.max(max, (f[i] ?? '').length);
    return Math.max(3, Math.min(max, 50));
  });
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

class Lienzo {
  readonly pdf: PDFKit.PDFDocument;
  private readonly dejavu = existsSync(`${DEJAVU}/DejaVuSans.ttf`);

  constructor(titulo: string) {
    this.pdf = new PDFDocument({
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      info: { Title: textoPdf(titulo), Creator: 'erp-node' },
    });
    if (this.dejavu) {
      this.pdf.registerFont('dv', `${DEJAVU}/DejaVuSans.ttf`);
      this.pdf.registerFont('dvB', `${DEJAVU}/DejaVuSans-Bold.ttf`);
      this.pdf.registerFont('dvI', `${DEJAVU}/DejaVuSans-Oblique.ttf`);
      this.pdf.registerFont('dvBI', `${DEJAVU}/DejaVuSans-BoldOblique.ttf`);
    }
  }

  t(s: string): string {
    return this.dejavu ? s : textoPdf(s);
  }

  fuente(puntos: number, negrita = false, cursiva = false): void {
    const nombre = this.dejavu
      ? `dv${negrita ? 'B' : ''}${cursiva ? 'I' : ''}`
      : `Helvetica${negrita || cursiva ? '-' : ''}${negrita ? 'Bold' : ''}${cursiva ? 'Oblique' : ''}`;
    this.pdf.font(nombre).fontSize(puntos);
  }

  /** Alto en mm del texto envuelto en `w` mm con la fuente actual. */
  alto(s: string, w: number): number {
    return this.pdf.heightOfString(this.t(s), { width: Math.max(1, w * K), lineGap: 0 }) / K;
  }

  ancho(s: string): number {
    return this.pdf.widthOfString(this.t(s)) / K;
  }

  texto(
    s: string,
    r: Rect,
    o: { align?: 'L' | 'C' | 'R'; color?: RGB; abajo?: boolean; unaLinea?: boolean } = {},
  ): void {
    const align = o.align === 'C' ? 'center' : o.align === 'R' ? 'right' : 'left';
    const altoTexto = o.unaLinea ? this.pdf.currentLineHeight() / K : this.alto(s, r.w);
    const y = o.abajo ? r.y + Math.max(0, r.h - altoTexto) : r.y;
    this.pdf.fillColor(o.color ?? TINTA);
    this.pdf.text(this.t(s), r.x * K, y * K, {
      width: Math.max(1, r.w * K),
      height: Math.max(1, (r.y + r.h - y) * K + 0.5),
      align,
      lineBreak: !o.unaLinea,
      ellipsis: o.unaLinea ? true : undefined,
      lineGap: 0,
    });
  }
}

/** Cada página de la tabla: índices de las filas que lleva y si cierra con los totales. */
interface TrozoTabla {
  filas: number[];
  totales: boolean;
  /** false en las hojas que solo llevan gráficas del anexo. */
  tabla: boolean;
  /** Título «Anexo: Gráficas» en `y` (relativo a la tabla), o null. */
  anexo: number | null;
  graficas: Array<{ titulo: string; png: Buffer; y: number; w: number; h: number }>;
}

/** Ancho y alto en píxeles de un PNG (cabecera IHDR); null si no es PNG. */
export function medidasPng(b: Buffer): { ancho: number; alto: number } | null {
  if (b.length < 24 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  const ancho = b.readUInt32BE(16);
  const alto = b.readUInt32BE(20);
  return ancho > 0 && alto > 0 ? { ancho, alto } : null;
}

/**
 * Genera el PDF. Los datos ya vienen validados y normalizados (ver `normalizarFormato`); las
 * imágenes y el logo ya leídos del disco.
 */
export function pdfConFormato(
  d: DatosFormatoPdf,
  empresa: EmpresaFormatoPdf,
  imagenes: ImagenesFormato,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const l = new Lienzo(d.titulo);
    const pdf = l.pdf;
    const partes: Buffer[] = [];
    pdf.on('data', (b: Buffer) => partes.push(b));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);
    try {
      dibujar(l, d, empresa, imagenes);
      pdf.end();
    } catch (e) {
      rechazar(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

function dibujar(
  l: Lienzo,
  d: DatosFormatoPdf,
  empresa: EmpresaFormatoPdf,
  imagenes: ImagenesFormato,
): void {
  const pdf = l.pdf;
  const f = d.formato;
  const header = f.regiones.header.elementos;
  const body = f.regiones.body.elementos;
  const footer = f.regiones.footer.elementos;
  const tablaEl = body.find((e) => e.tipo === 'tabla') ?? null;
  const sueltos = body.filter((e) => e.tipo !== 'tabla');

  // Columnas: las que eligió el elemento tabla (en el orden de la consulta), o todas.
  let idx = d.columnas.map((_, i) => i);
  if (tablaEl?.columnas && tablaEl.columnas.length > 0) {
    const elegidas = new Set(tablaEl.columnas);
    const filtradas = idx.filter((i) => elegidas.has(d.columnas[i].nombre));
    if (filtradas.length > 0) idx = filtradas;
  }

  const hoja = hojaDelFormato(f, idx.length);
  const m = f.margen;
  const anchoUtil = hoja.ancho - 2 * m;
  const altoHeader = header.length > 0 ? Math.max(5, f.regiones.header.alto) : 0;
  const altoFooter = footer.length > 0 ? Math.max(5, f.regiones.footer.alto) : 0;
  const yBody = m + altoHeader;
  const yFooter = hoja.alto - m - altoFooter;

  // Rectángulo de la tabla: el del elemento (relativo al cuerpo, sin salirse) o todo el cuerpo.
  const altoBody = Math.max(20, yFooter - yBody);
  const rx = tablaEl ? Math.min(Math.max(0, tablaEl.x), anchoUtil - 20) : 0;
  const ry = tablaEl ? Math.min(Math.max(0, tablaEl.y), altoBody - 20) : 0;
  const tabla: Rect = {
    x: m + rx,
    y: yBody + ry,
    w: tablaEl ? Math.min(Math.max(20, tablaEl.w), anchoUtil - rx) : anchoUtil,
    h: tablaEl ? Math.min(Math.max(20, tablaEl.h), altoBody - ry) : altoBody,
  };

  // Estilo de la tabla (colores del elemento, como `estilo` de Dolibarr).
  const cBg = colorHex(tablaEl?.colorHeaderBg, [30, 64, 175]);
  const cTxt = colorHex(tablaEl?.colorHeaderTxt, [255, 255, 255]);
  const cAlt = colorHex(tablaEl?.colorFilaAlt, [248, 250, 252]);
  const cBorde = colorHex(tablaEl?.colorBorde, [203, 213, 225]);
  const grosor = Math.max(0.1, Math.min(2, tablaEl?.grosorBorde ?? 0.2));
  const letra = tablaEl?.fontSize ?? letraTabla(idx.length);
  const letraHeader = tablaEl?.fontSizeHeader ?? letra + 1;

  const pesos = idx.map((i) => d.columnas[i].ancho);
  const porContenido = pesosPorContenido(
    idx.map((i) => d.columnas[i].titulo),
    d.filas.map((r) => idx.map((i) => r[i] ?? '')),
  );
  const pesoFinal = pesos.map((p, k) => (p !== undefined && p > 0 ? p : porContenido[k]));
  const sumaPesos = pesoFinal.reduce((s, p) => s + p, 0) || 1;
  const anchos = pesoFinal.map((p) => (p / sumaPesos) * tabla.w);

  const estilos = new Map<string, EstiloCeldaPdf>();
  for (const e of d.estilos) estilos.set(`${e.fila}:${e.columna}`, e);

  const hayTotales = d.totales.some((t) => t !== '');
  const altoFila = (celdas: string[], puntos: number, negrita: boolean): number => {
    l.fuente(puntos, negrita);
    let max = l.pdf.currentLineHeight() / K;
    celdas.forEach((c, k) => (max = Math.max(max, l.alto(c, anchos[k] - 2 * PADDING))));
    return max + 2 * PADDING;
  };
  const titulos = idx.map((i) => d.columnas[i].titulo);
  const altoCabecera = altoFila(titulos, letraHeader, true);
  const altos = d.filas.map((r) =>
    altoFila(
      idx.map((i) => r[i] ?? ''),
      letra,
      false,
    ),
  );
  const totalesTabla = idx.map((i) => d.totales[i] ?? '');
  const altoTotales = hayTotales ? altoFila(totalesTabla, letra, true) : 0;

  // Paginación: filas que caben en el rectángulo de la tabla en cada página.
  const trozos: TrozoTabla[] = [];
  const nuevo = (tabla = true): TrozoTabla => ({
    filas: [],
    totales: false,
    tabla,
    anexo: null,
    graficas: [],
  });
  let actual = nuevo();
  let usado = altoCabecera;
  altos.forEach((a, i) => {
    if (actual.filas.length > 0 && usado + a > tabla.h) {
      trozos.push(actual);
      actual = nuevo();
      usado = altoCabecera;
    }
    actual.filas.push(i);
    usado += a;
  });
  if (hayTotales) {
    if (actual.filas.length > 0 && usado + altoTotales > tabla.h) {
      trozos.push(actual);
      actual = nuevo();
      usado = altoCabecera;
    }
    actual.totales = true;
    usado += altoTotales;
  }
  // Anexo de gráficas (como Dolibarr): título y cada gráfica a lo ancho, con hoja nueva si no cabe.
  const graficas = (d.graficas ?? []).filter((g) => medidasPng(g.png));
  if (graficas.length > 0) {
    let y = usado + 5;
    if (y + 8 + 6 + 40 > tabla.h) {
      trozos.push(actual);
      actual = nuevo(false);
      y = 0;
    }
    actual.anexo = y;
    y += 9;
    const w = Math.min(tabla.w, 180);
    for (const g of graficas) {
      const md = medidasPng(g.png)!;
      const h = Math.min(tabla.h - 7, (w * md.alto) / md.ancho);
      if (y + 7 + h > tabla.h) {
        trozos.push(actual);
        actual = nuevo(false);
        y = 0;
      }
      actual.graficas.push({ titulo: g.titulo, png: g.png, y: y + 7, w, h });
      y += 7 + h + 4;
    }
  }
  trozos.push(actual);
  const paginas = trozos.length;

  const fondoDe = (p: number): Buffer | undefined => {
    if (f.fondoModo === '' || f.fondoPrimera === '') return undefined;
    if (f.fondoModo === 'todas') return imagenes.get(f.fondoPrimera);
    if (f.fondoModo === 'ultima') return p === paginas ? imagenes.get(f.fondoPrimera) : undefined;
    return p === 1 ? imagenes.get(f.fondoPrimera) : imagenes.get(f.fondoResto);
  };

  trozos.forEach((trozo, n) => {
    const p = n + 1;
    pdf.addPage({ size: [hoja.ancho * K, hoja.alto * K], margin: 0 });
    const variables = { ...d.variables, pagina: String(p), paginas: String(paginas) };

    const fondo = fondoDe(p);
    if (fondo) {
      try {
        pdf.image(fondo, 0, 0, {
          cover: [hoja.ancho * K, hoja.alto * K],
          align: 'center',
          valign: 'center',
        });
      } catch {
        // Imagen dañada: la hoja sale sin fondo.
      }
    }

    const ctx = { l, variables, empresa, imagenes, cBg };
    for (const e of header) elemento(ctx, e, m, m, false);
    for (const e of sueltos) elemento(ctx, e, m, yBody, false);

    // Tabla
    let y = tabla.y;
    if (trozo.tabla)
      filaTabla(l, tabla.x, y, anchos, altoCabecera, titulos, {
        puntos: letraHeader,
        negrita: true,
        fondo: cBg,
        tinta: cTxt,
        borde: cBorde,
        grosor,
        alinea: idx.map((i) => d.columnas[i].alinea),
      });
    y += altoCabecera;
    for (const i of trozo.filas) {
      const fila = d.filas[i];
      const base = i % 2 === 1 ? cAlt : ([255, 255, 255] as RGB);
      filaTabla(
        l,
        tabla.x,
        y,
        anchos,
        altos[i],
        idx.map((c) => fila[c] ?? ''),
        {
          puntos: letra,
          negrita: false,
          fondo: base,
          tinta: TINTA,
          borde: cBorde,
          grosor,
          alinea: idx.map((c) => d.columnas[c].alinea),
          celda: (k) => estilos.get(`${i}:${idx[k]}`),
        },
      );
      y += altos[i];
    }
    if (trozo.totales) {
      filaTabla(l, tabla.x, y, anchos, altoTotales, totalesTabla, {
        puntos: letra,
        negrita: true,
        fondo: tinte(cBg, 0.85),
        tinta: TINTA,
        borde: cBorde,
        grosor,
        alinea: idx.map((i) => d.columnas[i].alinea),
      });
    }

    if (trozo.anexo !== null) {
      l.fuente(13, true);
      l.texto(
        'Anexo: Gráficas',
        { x: tabla.x, y: tabla.y + trozo.anexo, w: tabla.w, h: 8 },
        {
          color: [30, 64, 175],
          unaLinea: true,
        },
      );
    }
    for (const g of trozo.graficas) {
      l.fuente(11, true);
      l.texto(g.titulo, { x: tabla.x, y: tabla.y + g.y - 7, w: tabla.w, h: 6 }, { unaLinea: true });
      try {
        pdf.image(g.png, tabla.x * K, (tabla.y + g.y) * K, { fit: [g.w * K, g.h * K] });
      } catch {
        // Imagen dañada: se omite.
      }
    }

    // Pie: sus elementos pegados abajo de su caja, y el número de página (Dolibarr).
    if (footer.length > 0) {
      for (const e of footer) elemento(ctx, e, m, yFooter, true);
      l.fuente(7.5);
      l.texto(
        `Pag. ${p} / ${paginas}`,
        { x: m, y: hoja.alto - Math.max(6, m - 3), w: anchoUtil, h: 4 },
        { align: 'R', color: [120, 120, 120], unaLinea: true },
      );
    }
  });
}

interface OpcionesFila {
  puntos: number;
  negrita: boolean;
  fondo: RGB;
  tinta: RGB;
  borde: RGB;
  grosor: number;
  alinea: Array<'L' | 'C' | 'R'>;
  celda?: (k: number) => EstiloCeldaPdf | undefined;
}

function filaTabla(
  l: Lienzo,
  x0: number,
  y: number,
  anchos: number[],
  alto: number,
  celdas: string[],
  o: OpcionesFila,
): void {
  const pdf = l.pdf;
  let x = x0;
  celdas.forEach((c, k) => {
    const w = anchos[k];
    const est = o.celda?.(k);
    pdf.rect(x * K, y * K, w * K, alto * K);
    pdf.lineWidth(o.grosor * K);
    pdf.fillAndStroke(colorHex(est?.fondo, o.fondo), o.borde);
    l.fuente(o.puntos, o.negrita);
    l.texto(
      c,
      { x: x + PADDING, y: y + PADDING, w: w - 2 * PADDING, h: alto - 2 * PADDING + 1 },
      { align: o.alinea[k], color: colorHex(est?.texto, o.tinta) },
    );
    x += w;
  });
}

interface Contexto {
  l: Lienzo;
  variables: Record<string, string>;
  empresa: EmpresaFormatoPdf;
  imagenes: ImagenesFormato;
  cBg: RGB;
}

/** Un elemento del lienzo en su región (x/y relativos al origen de la región). */
function elemento(c: Contexto, e: ElementoFormato, x0: number, y0: number, pie: boolean): void {
  const { l } = c;
  const pdf = l.pdf;
  const r: Rect = { x: x0 + e.x, y: y0 + e.y, w: Math.max(5, e.w), h: Math.max(3, e.h) };
  const puntos = Math.max(6, Math.min(36, e.fontSize ?? 10));
  switch (e.tipo) {
    case 'texto': {
      const s = sustituirVariables(e.texto ?? '', c.variables);
      if (s.trim() === '') return;
      l.fuente(puntos, e.bold === true, e.italic === true);
      l.texto(s, r, { align: e.align ?? 'L', abajo: pie });
      return;
    }
    case 'campo': {
      const k = (e.variable ?? '').replace(/^\$_/, '').toLowerCase();
      const v = c.variables[k] ?? '';
      if (v === '') return;
      l.fuente(puntos, e.bold === true, e.italic === true);
      l.texto(v, r, { abajo: pie, unaLinea: true });
      return;
    }
    case 'imagen': {
      const img = c.imagenes.get(e.archivo ?? '');
      if (!img) return;
      pdf.save();
      if (e.marcaAgua) pdf.opacity(0.15);
      try {
        pdf.image(img, r.x * K, r.y * K, {
          fit: [r.w * K, r.h * K],
          align: 'center',
          valign: 'center',
        });
      } catch {
        // Imagen dañada: se omite.
      }
      pdf.restore();
      return;
    }
    case 'linea': {
      const grosor = Math.max(0.1, Math.min(5, e.grosor ?? 0.3));
      const yl = (r.y + r.h / 2) * K;
      pdf.save();
      pdf.lineWidth(grosor * K).lineCap('butt');
      if (e.estilo === 'discontinuo') pdf.dash(4 * K, { space: 2 * K });
      else if (e.estilo === 'punteado') pdf.dash(1 * K, { space: 1 * K });
      pdf
        .moveTo(r.x * K, yl)
        .lineTo((r.x + r.w) * K, yl)
        .stroke([100, 100, 100]);
      pdf.undash();
      pdf.restore();
      return;
    }
    case 'empresa': {
      const h = e.header ?? {};
      const emp = c.empresa;
      let wLogo = 0;
      if (h.logo && emp.logo) {
        try {
          pdf.image(emp.logo, r.x * K, r.y * K, {
            fit: [28 * K, Math.max(6, r.h - 5) * K],
          });
          wLogo = 28;
        } catch {
          // Logo dañado: sin logo.
        }
      }
      const xt = r.x + (wLogo ? wLogo + 4 : 0);
      const wt = Math.max(5, r.w - (wLogo ? wLogo + 4 : 0));
      const lineas: string[] = [];
      if (h.nombre && emp.nombre) lineas.push(emp.nombre);
      if (h.direccion && emp.direccion) lineas.push(emp.direccion);
      const extra: string[] = [];
      if (h.nit && emp.nit) extra.push(`NIT: ${emp.nit}`);
      if (h.correo && emp.correo) extra.push(emp.correo);
      if (extra.length > 0) lineas.push(extra.join('   •   '));
      lineas.forEach((s, i) => {
        if (i === 0) l.fuente(10, true);
        else l.fuente(8);
        l.texto(
          s,
          { x: xt, y: i === 0 ? r.y : r.y + 4.5 + (i - 1) * 4, w: wt, h: i === 0 ? 4.5 : 4 },
          { color: i === 0 ? c.cBg : GRIS, unaLinea: true },
        );
      });
      return;
    }
    case 'tabla':
      return;
  }
}
