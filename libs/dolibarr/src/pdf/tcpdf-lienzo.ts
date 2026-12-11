import { textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import {
  ANCHO_FALTANTE_HELVETICA,
  ANCHO_FALTANTE_HELVETICA_NEGRITA,
  ANCHOS_HELVETICA,
  ANCHOS_HELVETICA_NEGRITA,
} from './tcpdf-helvetica.js';

/**
 * Imitación de la maquetación de TCPDF (la librería de PDF de Dolibarr) para los documentos de
 * integros que se dibujan con Cell/MultiCell: medidas de Helvetica carácter por carácter con la tabla
 * de TCPDF (sin kerning), el corte de líneas de getNumLines y un cursor con los márgenes, el relleno de
 * celda y el salto de página automático del constructor de TCPDF (unidad mm). Lo que produce es una
 * lista de celdas con página, posición, tamaño y texto: el comparador la confronta con lo que el
 * TCPDF real dibuja y pdfkit la pinta.
 */

/** Factor de escala de TCPDF en mm (puntos por unidad). */
const K = 72 / 25.4;
/** K_CELL_HEIGHT_RATIO. */
const RAZON_ALTO = 1.25;

export type FuenteTcpdf = 'helvetica' | 'helveticaB';

export const PAPELES_TCPDF = {
  LETTER: { ancho: 215.9, alto: 279.4 },
  LEGAL: { ancho: 215.9, alto: 355.6 },
} as const;
export type PapelTcpdf = keyof typeof PAPELES_TCPDF;

let medidor: PDFKit.PDFDocument | null = null;

/** getRawCharWidth de TCPDF: la tabla cw de la fuente, dw si no está, 0 el guion suave. */
function anchoCaracter(c: string, fuente: FuenteTcpdf): number {
  const codigo = c.codePointAt(0) ?? 0;
  if (codigo === 173) return 0;
  const negrita = fuente === 'helveticaB';
  return (
    (negrita ? ANCHOS_HELVETICA_NEGRITA : ANCHOS_HELVETICA)[codigo] ??
    (negrita ? ANCHO_FALTANTE_HELVETICA_NEGRITA : ANCHO_FALTANTE_HELVETICA)
  );
}

/** GetStringWidth: ancho en mm de un texto a un tamaño en puntos. */
export function anchoTextoTcpdf(texto: string, fuente: FuenteTcpdf, puntos: number): number {
  let s = 0;
  for (const c of texto) s += anchoCaracter(c, fuente);
  return (s * puntos) / 1000 / K;
}

/** Alto de una línea (getCellHeight sin relleno vertical). */
export const altoLineaTcpdf = (puntos: number) => (puntos / K) * RAZON_ALTO;

const SEPARADOR = /[^\S\u00a0]/u;
const LETRA = /\p{L}/u;

/**
 * Las líneas en que TCPDF parte un texto en un ancho de celda (getNumLines, con el relleno
 * horizontal de 1 mm a cada lado): corta en el último espacio (o guion entre letras, o guion suave)
 * y, si no hay, en el carácter que no cabe. La cantidad es la de getNumLines.
 */
export function lineasTcpdf(
  texto: string,
  ancho: number,
  fuente: FuenteTcpdf,
  puntos: number,
  relleno = 1,
): string[] {
  if (texto === '') return [''];
  const c = [...texto];
  const max = ancho - 2 * relleno;
  const unidad = puntos / 1000 / K;
  const lineas: string[] = [];
  let inicio = 0;
  let suma = 0;
  let separador = -1;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    const w = anchoCaracter(ch, fuente) * unidad;
    if (
      ch !== '\u00a0' &&
      (ch === '\u00ad' ||
        SEPARADOR.test(ch) ||
        (ch === '-' && i > 0 && i < c.length - 1 && LETRA.test(c[i - 1]) && LETRA.test(c[i + 1])))
    ) {
      separador = i;
    }
    if (suma + w > max || ch === '\n') {
      if (ch === '\n') {
        lineas.push(c.slice(inicio, i).join(''));
        inicio = i + 1;
        separador = -1;
        suma = 0;
      } else if (separador !== -1) {
        lineas.push(c.slice(inicio, separador + 1).join(''));
        i = separador;
        inicio = separador + 1;
        separador = -1;
        suma = 0;
      } else {
        lineas.push(c.slice(inicio, i).join(''));
        inicio = i;
        suma = w;
      }
    } else {
      suma += w;
    }
  }
  if (c[c.length - 1] !== '\n') lineas.push(c.slice(inicio).join(''));
  return lineas;
}

/** Una línea de una celda HTML: su texto y si lleva negrita. */
export interface LineaHtmlTcpdf {
  texto: string;
  negrita: boolean;
  /** Después de la negrita sigue texto normal en la misma línea (p. ej. «a <b>b</b> c»). */
  sigueNormal?: boolean;
}

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};
const decodificar = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e.toLowerCase()] ?? m;
  });

/**
 * Las líneas que writeHTML de TCPDF arma con un HTML sencillo: <br> termina la línea (al final deja
 * una vacía), <p> es un párrafo con una línea en blanco antes y después (sin repetirlas), los
 * espacios y saltos se juntan en uno, las demás etiquetas se quitan y se marca la negrita
 * (<b>/<strong>). Cada línea se parte luego en el ancho de la celda.
 */
export function lineasHtmlTcpdf(
  html: string,
  ancho: number,
  fuente: FuenteTcpdf,
  puntos: number,
): LineaHtmlTcpdf[] {
  const logicas: LineaHtmlTcpdf[] = [];
  let actual = '';
  let negrita = false;
  let sigueNormal = false;
  let enNegrita = 0;
  let parrafoPendiente = false;
  let ultimaFueBr = false;
  const cerrar = () => {
    logicas.push({ texto: actual.trim(), negrita, ...(sigueNormal ? { sigueNormal } : {}) });
    actual = '';
    negrita = false;
    sigueNormal = false;
  };
  const parrafo = () => {
    if (actual.trim() !== '') cerrar();
    const ultima = logicas[logicas.length - 1];
    if (logicas.length > 0 && ultima?.texto !== '') {
      logicas.push({ texto: '', negrita: false });
    }
    actual = '';
    parrafoPendiente = false;
  };
  for (const parte of html.split(/(<[^>]*>)/)) {
    if (parte.startsWith('<')) {
      const m = /^<\s*(\/?)\s*([a-z0-9]+)/i.exec(parte);
      const nombre = (m?.[2] ?? '').toLowerCase();
      const cierra = m?.[1] === '/';
      ultimaFueBr = nombre === 'br';
      if (nombre === 'br') {
        if (parrafoPendiente) parrafo();
        cerrar();
      } else if (nombre === 'p' || nombre === 'div') {
        parrafo();
        if (cierra) parrafoPendiente = true;
      } else if (nombre === 'b' || nombre === 'strong') {
        enNegrita = Math.max(0, enNegrita + (cierra ? -1 : 1));
      }
      continue;
    }
    const texto = decodificar(parte).replace(/[ \t\r\n\f\v]+/g, ' ');
    if (texto.trim() === '') {
      if (actual !== '' && !actual.endsWith(' ')) actual += texto === '' ? '' : ' ';
      continue;
    }
    ultimaFueBr = false;
    if (parrafoPendiente) parrafo();
    actual += actual === '' ? texto.replace(/^ +/, '') : texto;
    if (enNegrita > 0) negrita = true;
    else if (negrita) sigueNormal = true;
  }
  if (parrafoPendiente) parrafo();
  // Un <br> al final deja una línea vacía.
  if (actual.trim() !== '' || ultimaFueBr || logicas.length === 0) cerrar();
  return logicas.flatMap((l) => {
    const partes = lineasTcpdf(l.texto, ancho, fuente, puntos);
    return partes.map((t, i) => ({
      texto: t,
      negrita: l.negrita,
      ...(l.sigueNormal && i === partes.length - 1 ? { sigueNormal: true } : {}),
    }));
  });
}

/**
 * Alto de una celda HTML de TCPDF: líneas, 0.1 mm de relleno y 0.0395 mm por línea en negrita que
 * no es la última o tras cuya negrita sigue texto normal (medido con TCPDF real).
 */
export function altoHtmlTcpdf(lineas: LineaHtmlTcpdf[], puntos: number): number {
  const negritas = lineas.filter(
    (l, i) => l.negrita && (i < lineas.length - 1 || l.sigueNormal === true),
  ).length;
  return lineas.length * altoLineaTcpdf(puntos) + 0.1 + negritas * 0.039511;
}

/** Una celda dibujada (lo que el comparador confronta con TCPDF). */
export interface CeldaTcpdf {
  /** 'Rect': solo el marco (TCPDF Rect; el comparador no lo anota). */
  tipo: 'Cell' | 'MultiCell' | 'HTML' | 'Image' | 'Rect';
  pagina: number;
  x: number;
  y: number;
  w: number;
  h: number;
  texto: string;
  fuente: FuenteTcpdf;
  puntos: number;
  /** '' sin borde, '1' marco, o lados ('T'…). */
  borde: string;
  alinea: 'L' | 'C' | 'R' | '';
  relleno: boolean;
  /** Color de relleno (gris) cuando `relleno`. */
  colorRelleno?: [number, number, number];
  /** Las líneas del texto ya cortadas (MultiCell y HTML). */
  lineas?: string[];
  /** MultiCell: alineación vertical al medio dentro de `h`. */
  alMedio?: boolean;
}

/**
 * Cursor de TCPDF con lo que usa integros: márgenes de 10 mm (28.35 / k), salto automático a
 * 20 mm del borde inferior, relleno de celda de 1 mm a los lados.
 */
export class LienzoTcpdf {
  readonly celdas: CeldaTcpdf[] = [];
  readonly ancho: number;
  readonly alto: number;
  readonly margenIzq = 10;
  readonly margenDer = 10;
  readonly margenSup = 10;
  readonly margenInf = 20;
  pagina = 1;
  paginas = 1;
  x = 10;
  y = 10;
  fuente: FuenteTcpdf = 'helvetica';
  puntos = 12;
  colorRelleno: [number, number, number] = [255, 255, 255];
  private ultimoAlto = 0;

  constructor(papel: PapelTcpdf) {
    this.ancho = PAPELES_TCPDF[papel].ancho;
    this.alto = PAPELES_TCPDF[papel].alto;
  }

  get limite(): number {
    return this.alto - this.margenInf;
  }

  setFont(fuente: FuenteTcpdf, puntos: number): void {
    this.fuente = fuente;
    this.puntos = puntos;
  }

  setY(y: number): void {
    this.x = this.margenIzq;
    this.y = y;
  }

  setXY(x: number, y: number): void {
    this.setY(y);
    this.x = x;
  }

  addPage(): void {
    this.pagina = ++this.paginas;
    this.x = this.margenIzq;
    this.y = this.margenSup;
  }

  ln(): void {
    this.x = this.margenIzq;
    this.y += this.ultimoAlto;
  }

  anchoTexto(t: string): number {
    return anchoTextoTcpdf(t, this.fuente, this.puntos);
  }

  /** getStringHeight: líneas × alto de línea. */
  altoTexto(w: number, t: string): number {
    return lineasTcpdf(t, w, this.fuente, this.puntos).length * altoLineaTcpdf(this.puntos);
  }

  private saltoSiHaceFalta(h: number): void {
    if (this.y + h > this.limite) {
      const x = this.x;
      this.addPage();
      this.x = x;
    }
  }

  cell(
    w: number,
    h: number,
    texto: string,
    borde: string | number = 0,
    ln: 0 | 1 = 0,
    alinea: 'L' | 'C' | 'R' | '' = '',
    relleno = false,
  ): void {
    const alto = Math.max(h, altoLineaTcpdf(this.puntos));
    this.saltoSiHaceFalta(alto);
    const ancho = w === 0 ? this.ancho - this.margenDer - this.x : w;
    this.anotar({
      tipo: 'Cell',
      x: this.x,
      y: this.y,
      w: ancho,
      h: alto,
      texto,
      borde: borde === 0 ? '' : String(borde),
      alinea,
      relleno,
    });
    this.ultimoAlto = alto;
    if (ln === 1) {
      this.x = this.margenIzq;
      this.y += alto;
    } else {
      this.x += ancho;
    }
  }

  /** MultiCell de alto fijo, en (x, y), con el texto centrado verticalmente (maxh = h, 'M'). */
  multiCellMedio(
    w: number,
    h: number,
    texto: string,
    alinea: 'L' | 'R',
    x: number,
    y: number,
  ): void {
    this.anotar({
      tipo: 'MultiCell',
      x,
      y,
      w,
      h,
      texto,
      borde: '1',
      alinea,
      relleno: false,
      lineas: lineasTcpdf(texto, w, this.fuente, this.puntos),
      alMedio: true,
    });
    this.ultimoAlto = h;
    this.x = this.margenIzq;
    this.y = y + h;
  }

  /**
   * MultiCell sin marco en (x, y) con el texto arriba (valign 'T'), ln = 1: el alto es el mayor
   * entre `h` y el de sus líneas; deja el cursor en el margen izquierdo, debajo.
   */
  multiCellArriba(w: number, h: number, texto: string, alinea: 'L' | 'R', x: number, y: number) {
    const lineas = lineasTcpdf(texto, w, this.fuente, this.puntos);
    const alto = Math.max(h, lineas.length * altoLineaTcpdf(this.puntos));
    this.anotar({
      tipo: 'MultiCell',
      x,
      y,
      w,
      h,
      texto,
      borde: '0',
      alinea,
      relleno: false,
      lineas,
      alMedio: false,
    });
    this.ultimoAlto = alto;
    this.x = this.margenIzq;
    this.y = y + alto;
  }

  /** Rect de TCPDF: un marco, sin texto ni cursor. */
  rect(x: number, y: number, w: number, h: number): void {
    this.anotar({
      tipo: 'Rect',
      x,
      y,
      w,
      h,
      texto: '',
      borde: '1',
      alinea: '',
      relleno: false,
    });
  }

  /**
   * writeHTMLCell con marco, en la posición actual: el alto sale de las líneas del HTML
   * (lineasHtmlTcpdf).
   */
  celdaHtml(w: number, html: string): void {
    const partes = lineasHtmlTcpdf(html, w, this.fuente, this.puntos);
    const alto = altoHtmlTcpdf(partes, this.puntos);
    this.anotar({
      tipo: 'HTML',
      x: this.x,
      y: this.y,
      w,
      h: alto,
      texto: html,
      borde: '1',
      alinea: 'L',
      relleno: false,
      lineas: partes.map((p) => p.texto),
    });
    this.ultimoAlto = alto;
    this.x = this.margenIzq;
    this.y += alto;
  }

  imagen(x: number, y: number, w: number, h: number): void {
    this.anotar({
      tipo: 'Image',
      x,
      y,
      w,
      h,
      texto: '',
      borde: '',
      alinea: '',
      relleno: false,
    });
  }

  private anotar(c: Omit<CeldaTcpdf, 'pagina' | 'fuente' | 'puntos' | 'colorRelleno'>): void {
    this.celdas.push({
      ...c,
      pagina: this.pagina,
      fuente: this.fuente,
      puntos: this.puntos,
      ...(c.relleno ? { colorRelleno: this.colorRelleno } : {}),
    });
  }
}

const MM = K;

/** Ancho y alto en píxeles de un PNG o JPEG (null si no se puede leer). */
export function medidasImagenPdf(imagen: Buffer): { ancho: number; alto: number } | null {
  try {
    medidor ??= new PDFDocument({ autoFirstPage: false });
    // openImage existe en pdfkit pero @types/pdfkit no lo declara.
    const i = (
      medidor as unknown as { openImage(b: Buffer): { width: number; height: number } }
    ).openImage(imagen);
    return i.width > 0 && i.height > 0 ? { ancho: i.width, alto: i.height } : null;
  } catch {
    return null;
  }
}

/**
 * Pinta con pdfkit las celdas de un LienzoTcpdf: bordes de 0.1 mm gris claro (SetLineStyle de
 * integros), relleno, texto en sus líneas con el relleno de 1 mm y centrado vertical como TCPDF.
 */
export function pintarLienzoTcpdf(
  lienzo: LienzoTcpdf,
  opciones: { titulo: string; logo: Buffer | null; papel: PapelTcpdf },
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: opciones.papel,
      margin: 0,
      bufferPages: true,
      info: { Title: textoPdf(opciones.titulo), Creator: 'erp-node' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (b: Buffer) => partes.push(b));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);
    for (let p = 2; p <= lienzo.paginas; p++) pdf.addPage({ size: opciones.papel, margin: 0 });
    for (const c of lienzo.celdas) {
      pdf.switchToPage(c.pagina - 1);
      if (c.tipo === 'Image') {
        if (opciones.logo) {
          try {
            pdf.image(opciones.logo, c.x * MM, c.y * MM, { width: c.w * MM, height: c.h * MM });
          } catch {
            /* Logo dañado: sin logo, como integros cuando no lo puede leer. */
          }
        }
        continue;
      }
      pdf.lineWidth(0.1 * MM).strokeColor([195, 195, 195]);
      if (c.relleno && c.colorRelleno) {
        pdf.rect(c.x * MM, c.y * MM, c.w * MM, c.h * MM).fill(c.colorRelleno);
      }
      if (c.borde === '1') pdf.rect(c.x * MM, c.y * MM, c.w * MM, c.h * MM).stroke();
      else if (c.borde.includes('T')) {
        pdf
          .moveTo(c.x * MM, c.y * MM)
          .lineTo((c.x + c.w) * MM, c.y * MM)
          .stroke();
      }
      if (c.texto === '') continue;
      pdf
        .fillColor('black')
        .font(c.fuente === 'helveticaB' ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(c.puntos);
      const linea = altoLineaTcpdf(c.puntos);
      const lineas = (c.lineas ?? [c.texto]).map((l) => l.replace(/\s+$/u, ''));
      const altoTexto = lineas.length * linea;
      let y =
        c.tipo === 'HTML' || c.alMedio === false ? c.y : c.y + Math.max(0, (c.h - altoTexto) / 2);
      for (const l of lineas) {
        const ancho = c.w - 2;
        // Base de la línea como TCPDF: el texto ocupa el alto de línea con su ascenso centrado.
        pdf.text(textoPdf(l), (c.x + 1) * MM, (y + (linea - c.puntos / MM) / 2) * MM, {
          width: ancho * MM,
          align: c.alinea === 'R' ? 'right' : c.alinea === 'C' ? 'center' : 'left',
          lineBreak: false,
        });
        y += linea;
      }
    }
    pdf.end();
  });
}
