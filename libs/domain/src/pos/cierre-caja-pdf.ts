import { existsSync } from 'node:fs';
import { Decimal, phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import {
  type CierreInforme,
  type Color,
  colorDiferencia,
  diaCorto,
  type DatosCierrePdf,
  type DocumentoCierre,
  etiquetaImpuesto,
  facturasPendientesOrdenadas,
  type FilaResumenCierre,
  type ResumenesCierre,
  fmt,
  fmtNeg,
  fmtSigno,
  franjaFechas,
  resumenCierre,
  type ResumenGeneral,
  textoObservacion,
} from './cierre-caja-pdf.reglas.js';

/**
 * PDF del cierre de caja con el diseño de PDFexport (PDFAperturaCierre.class.php de integrospos):
 * hoja carta, paleta púrpura, encabezado con la empresa y el logo, pie con número de página y la
 * marca de agua «NO VÁLIDO» si la caja está abierta o el cuadre falta o no se ha cerrado. Mismo
 * contenido y orden que renderCierreFila (layout estándar); no es el mismo archivo.
 *
 * Las medidas van en mm como en TCPDF; Hoja imita Cell/MultiCell/Ln sobre pdfkit.
 */

type RGB = [number, number, number];
const C = {
  oscuro: [60, 52, 137] as RGB,
  medio: [83, 74, 183] as RGB,
  claro: [175, 169, 236] as RGB,
  fondo: [238, 237, 254] as RGB,
  fila: [247, 246, 254] as RGB,
  alterna: [250, 250, 254] as RGB,
  borde: [206, 203, 246] as RGB,
  texto: [44, 44, 42] as RGB,
  apagado: [136, 135, 128] as RGB,
  blanco: [255, 255, 255] as RGB,
  rojo: [180, 30, 30] as RGB,
  verde: [30, 130, 60] as RGB,
};
const ANCHO = 188;
const K = 72 / 25.4;
const CARTA = { ancho: 215.9, alto: 279.4 };
const MARGEN = { izq: 14, sup: 38, der: 14, inf: 14 };
const RELLENO_CELDA = 1;

const DEJAVU = '/usr/share/fonts/dejavu-sans-fonts';
type Estilo = '' | 'B' | 'I';

/** Sin DejaVu (otro servidor), Helvetica y los símbolos que no tiene, en texto. */
const SIMBOLOS: Array<[RegExp, string]> = [
  [/✓/g, 'OK'],
  [/⚠/g, '!'],
  [/→/g, '->'],
];

interface Pagina {
  marcaAgua: string;
  marcaAguaSub: string;
}

/** Cursor y celdas al estilo de TCPDF (mm, origen arriba a la izquierda) sobre pdfkit. */
class Hoja {
  readonly pdf: PDFKit.PDFDocument;
  x = MARGEN.izq;
  y = MARGEN.sup;
  private readonly limite = CARTA.alto - MARGEN.inf;
  private estilo: Estilo = '';
  private tam = 8;
  private relleno: RGB = C.blanco;
  private trazo: RGB = C.borde;
  private tinta: RGB = C.texto;
  private grosor = 0.2;
  private readonly dejavu: boolean;
  readonly paginas: Pagina[] = [];
  marcaAgua = '';
  marcaAguaSub = '';

  constructor(
    titulo: string,
    private registro: string[] | null,
    private readonly posiciones: Array<[number, number]> | null = null,
  ) {
    this.pdf = new PDFDocument({
      size: 'LETTER',
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      info: { Title: textoPdf(titulo), Creator: 'Integros' },
    });
    this.dejavu = existsSync(`${DEJAVU}/DejaVuSans.ttf`);
    if (this.dejavu) {
      this.pdf.registerFont('dv', `${DEJAVU}/DejaVuSans.ttf`);
      this.pdf.registerFont('dvB', `${DEJAVU}/DejaVuSans-Bold.ttf`);
      this.pdf.registerFont('dvI', `${DEJAVU}/DejaVuSans-Oblique.ttf`);
    }
  }

  get vacia(): boolean {
    return this.y <= MARGEN.sup + 0.5;
  }

  addPage(): void {
    this.pdf.addPage({ size: 'LETTER', margin: 0 });
    this.paginas.push({ marcaAgua: this.marcaAgua, marcaAguaSub: this.marcaAguaSub });
    this.x = MARGEN.izq;
    this.y = MARGEN.sup;
  }

  /** La marca de agua es la de la sesión que se está pintando (TCPDF la pone al cerrar la hoja). */
  fijarMarca(texto: string, sub: string): void {
    this.marcaAgua = texto;
    this.marcaAguaSub = sub;
    const p = this.paginas[this.paginas.length - 1];
    if (p) {
      p.marcaAgua = texto;
      p.marcaAguaSub = sub;
    }
  }

  /** hojaNuevaSiNoCabe: hoja nueva solo si no caben `alto` mm (nunca deja una hoja en blanco). */
  nuevaSiNoCabe(alto: number): void {
    if (this.vacia) return;
    if (this.y + alto > this.limite) this.addPage();
  }

  cabeNoCabe(alto: number): boolean {
    return this.y + alto > this.limite;
  }

  font(estilo: Estilo, tam: number): void {
    this.estilo = estilo;
    this.tam = tam;
  }
  fill(c: RGB): void {
    this.relleno = c;
  }
  draw(c: RGB): void {
    this.trazo = c;
  }
  color(c: RGB): void {
    this.tinta = c;
  }
  lineWidth(w: number): void {
    this.grosor = w;
  }

  private texto(t: string): string {
    if (this.dejavu) return t;
    let r = t;
    for (const [re, s] of SIMBOLOS) r = r.replace(re, s);
    return textoPdf(r);
  }

  private aplicarFuente(tam = this.tam): void {
    const nombre = this.dejavu
      ? this.estilo === 'B'
        ? 'dvB'
        : this.estilo === 'I'
          ? 'dvI'
          : 'dv'
      : this.estilo === 'B'
        ? 'Helvetica-Bold'
        : this.estilo === 'I'
          ? 'Helvetica-Oblique'
          : 'Helvetica';
    this.pdf.font(nombre).fontSize(tam);
  }

  /** Ancho en mm del texto con la fuente actual. */
  ancho(t: string): number {
    this.aplicarFuente();
    return this.pdf.widthOfString(this.texto(t)) / K;
  }

  /** Líneas del texto en un ancho (getNumLines/MultiCell): por palabras, cortando las largas. */
  lineas(t: string, w: number): string[] {
    const util = w - 2 * RELLENO_CELDA;
    const r: string[] = [];
    for (const parrafo of t.split('\n')) {
      let linea = '';
      for (const palabra of parrafo.split(/(\s+)/)) {
        const prueba = linea + palabra;
        if (linea !== '' && this.ancho(prueba.trimEnd()) > util) {
          r.push(linea.trimEnd());
          linea = palabra.trimStart();
        } else linea = prueba;
        while (this.ancho(linea) > util && linea.length > 1) {
          let corte = linea.length - 1;
          while (corte > 1 && this.ancho(linea.slice(0, corte)) > util) corte--;
          r.push(linea.slice(0, corte));
          linea = linea.slice(corte);
        }
      }
      r.push(linea.trimEnd());
    }
    return r;
  }

  private rect(x: number, y: number, w: number, h: number, borde: boolean, rellenar: boolean) {
    if (!borde && !rellenar) return;
    const p = this.pdf;
    p.lineWidth(this.grosor * K);
    p.rect(x * K, y * K, w * K, h * K);
    if (borde && rellenar) p.fillAndStroke(this.relleno, this.trazo);
    else if (rellenar) p.fill(this.relleno);
    else p.stroke(this.trazo);
  }

  /** Texto de una línea en la caja (x, y, w, h), centrado en vertical. */
  private escribir(
    t: string,
    x: number,
    y: number,
    w: number,
    h: number,
    alin: 'L' | 'C' | 'R',
    ajustar: boolean,
  ) {
    if (t === '') return;
    const s = this.texto(t);
    let tam = this.tam;
    this.aplicarFuente(tam);
    const util = w - 2 * RELLENO_CELDA;
    // Cell(..., stretch=1) de TCPDF: si no cabe, se comprime en horizontal.
    let escala = 100;
    const anchoT = this.pdf.widthOfString(s) / K;
    if (ajustar && anchoT > util && util > 0) escala = (util / anchoT) * 100;
    else if (!ajustar && anchoT > util && tam > 4 && alin !== 'L') {
      tam = Math.max(4, (tam * util) / anchoT);
      this.aplicarFuente(tam);
    }
    const anchoFinal = ((this.pdf.widthOfString(s) / K) * escala) / 100;
    const altoT = this.pdf.currentLineHeight(false) / K;
    const px =
      alin === 'L'
        ? x + RELLENO_CELDA
        : alin === 'R'
          ? x + w - RELLENO_CELDA - anchoFinal
          : x + (w - anchoFinal) / 2;
    const py = y + (h - altoT) / 2;
    this.pdf
      .fillColor(this.tinta)
      // horizontalScaling existe en pdfkit pero no en sus tipos.
      .text(s, px * K, py * K, {
        lineBreak: false,
        horizontalScaling: escala,
      } as PDFKit.Mixins.TextOptions);
  }

  /** Cell de TCPDF (borde 1/0, ln 0: a la derecha, 1: siguiente línea). */
  cell(
    w: number,
    h: number,
    t: string,
    borde: 0 | 1,
    ln: 0 | 1,
    alin: 'L' | 'C' | 'R' = 'L',
    rellenar = false,
    ajustar = false,
  ): void {
    if (this.y + h > this.limite && !this.vacia) {
      const x = this.x;
      this.addPage();
      this.x = x;
    }
    this.rect(this.x, this.y, w, h, borde === 1, rellenar);
    this.escribir(t, this.x, this.y, w, h, alin, ajustar);
    this.registrar(t);
    if (ln === 1) {
      this.x = MARGEN.izq;
      this.y += h;
    } else this.x += w;
  }

  private registrar(t: string): void {
    if (t === '' || !this.registro) return;
    this.registro.push(t);
    this.posiciones?.push([this.paginas.length, Math.round(this.y * 10) / 10]);
  }

  /**
   * MultiCell de TCPDF: las líneas van con el alto de la fuente (tamaño × 1,25) y el bloque mide
   * al menos `h`. Sin `maxh` sigue en la hoja siguiente las líneas que no caben (como TCPDF); con
   * `maxh` (celda de una fila de tabla) el texto va arriba y el bloque mide eso.
   */
  multiCell(w: number, h: number, t: string, borde: 0 | 1, rellenar: boolean, ln: 0 | 1, maxh = 0) {
    let lineas = this.lineas(t, w);
    const x = this.x;
    const lh = (this.tam / K) * 1.25;
    // adjustCellPadding: con borde, medio grosor de línea arriba y abajo.
    const pad = borde === 1 ? this.grosor / 2 : 0;
    this.registrar(t);
    if (maxh > 0) {
      lineas = lineas.slice(0, Math.max(1, Math.floor(maxh / lh)));
      this.rect(x, this.y, w, maxh, borde === 1, rellenar);
      lineas.forEach((l, i) => this.escribir(l, x, this.y + pad + i * lh, w, lh, 'L', false));
      if (ln === 1) this.ln(maxh);
      else this.x += w;
      return;
    }
    let inicio = this.y;
    let tramo: string[] = [];
    let y = this.y + pad;
    const pintarTramo = (alto: number) => {
      this.rect(x, inicio, w, alto, borde === 1, rellenar);
      tramo.forEach((l, i) => this.escribir(l, x, inicio + pad + i * lh, w, lh, 'L', false));
    };
    for (const l of lineas) {
      if (y + lh > this.limite && tramo.length > 0) {
        pintarTramo(y - inicio);
        this.addPage();
        inicio = this.y;
        y = this.y + pad;
        tramo = [];
      }
      tramo.push(l);
      y += lh;
    }
    const alto = Math.max(h, y + pad - inicio);
    pintarTramo(alto);
    if (ln === 1) this.ln(alto);
    else {
      this.x = x + w;
      this.y = inicio;
    }
  }

  /** Line de TCPDF con el grosor y el color de trazo actuales. */
  linea(x1: number, y1: number, x2: number, y2: number): void {
    this.pdf
      .lineWidth(this.grosor * K)
      .moveTo(x1 * K, y1 * K)
      .lineTo(x2 * K, y2 * K)
      .stroke(this.trazo);
  }

  ln(h: number): void {
    this.x = MARGEN.izq;
    this.y += h;
  }

  setXY(x: number, y: number): void {
    this.x = x;
    this.y = y;
  }

  /** Encabezado, marca de agua y pie de cada hoja, al final (para «Página X de Y»). */
  terminar(o: { empresa: string; titulo: string; generado: string; logo: Buffer | null }) {
    const rango = this.pdf.bufferedPageRange();
    const total = rango.count;
    for (let i = 0; i < total; i++) {
      this.pdf.switchToPage(rango.start + i);
      const reg = this.registro;
      // El encabezado y el pie no van en el registro (se comparan solo los cuerpos).
      this.registro = null;
      if (o.logo) {
        try {
          this.pdf.image(o.logo, 170 * K, 5 * K, { fit: [30 * K, 19 * K], align: 'center' });
        } catch {
          // logo ilegible: sin logo
        }
      }
      const pag = this.paginas[i] ?? { marcaAgua: '', marcaAguaSub: '' };
      this.font('B', 13);
      this.color(C.oscuro);
      this.setXY(14, 8);
      this.cell(120, 6, o.empresa, 0, 0, 'L');
      this.font('B', 9);
      this.color(C.medio);
      this.setXY(14, 15);
      this.cell(120, 5, o.titulo.toLocaleUpperCase('es'), 0, 0, 'L');
      this.font('', 7);
      this.color(C.claro);
      this.setXY(14, 20);
      this.cell(120, 4, `Cierre de caja — ${o.generado}`, 0, 0, 'L');
      this.pdf
        .lineWidth(0.5 * K)
        .moveTo(14 * K, 26 * K)
        .lineTo(202 * K, 26 * K)
        .stroke(C.claro);

      if (pag.marcaAgua !== '') this.marca(pag.marcaAgua, pag.marcaAguaSub);

      this.setXY(MARGEN.izq, CARTA.alto - 12);
      this.font('B', 7);
      this.color(C.medio);
      this.escribirPie(63, 'Intégros365', 'L');
      this.font('', 7);
      this.color(C.apagado);
      this.escribirPie(62, `Generado: ${o.generado}`, 'C');
      this.escribirPie(63, `Página ${i + 1} de ${total}`, 'R');
      this.registro = reg;
    }
  }

  private escribirPie(w: number, t: string, alin: 'L' | 'C' | 'R') {
    this.escribir(t, this.x, this.y, w, 5, alin, false);
    this.x += w;
  }

  private marca(texto: string, sub: string) {
    const cx = (CARTA.ancho / 2) * K;
    const cy = (CARTA.alto / 2) * K;
    const p = this.pdf;
    p.save();
    p.opacity(0.13);
    p.rotate(-50, { origin: [cx, cy] });
    this.font('B', 84);
    this.aplicarFuente();
    const t = this.texto(texto);
    let w = p.widthOfString(t);
    p.fillColor([200, 30, 30]).text(t, cx - w / 2, cy - 15 * K - p.currentLineHeight(false) * 0.8, {
      lineBreak: false,
    });
    if (sub !== '') {
      this.font('B', 16);
      this.aplicarFuente();
      const s = this.texto(sub);
      w = p.widthOfString(s);
      p.text(s, cx - w / 2, cy + 17 * K - p.currentLineHeight(false) * 0.8, { lineBreak: false });
    }
    p.restore();
  }

  fin(): Promise<Buffer> {
    return new Promise((resolver, rechazar) => {
      const partes: Buffer[] = [];
      this.pdf.on('data', (p: Buffer) => partes.push(p));
      this.pdf.on('end', () => resolver(Buffer.concat(partes)));
      this.pdf.on('error', rechazar);
      this.pdf.end();
    });
  }
}

const cant = (v: string) =>
  phpNumberFormat(Decimal.desdeTexto(v).redondear(0).aNumero(), 0, ',', '.');
const COLORES: Record<Exclude<Color, null>, RGB> = {
  verde: C.verde,
  rojo: C.rojo,
  gris: C.apagado,
};

/** renderCierreFila: una sesión (o las sesiones unidas de un día) en la hoja actual. */
function pintarCierre(h: Hoja, d: DatosCierrePdf, opciones: { sucursales: boolean }): void {
  const r = resumenCierre(d);
  const rh = 6;
  const lbl = 65;
  const val = 123;
  const wCuadre = 40;
  const gap = 3;
  const CUA_CAB: RGB = [190, 230, 208];
  const CUA_FONDO: RGB = [240, 249, 244];
  const CUA_TEXTO: RGB = [20, 100, 60];
  const conCuadre = r.columnaCuadre;
  const sinCuadreCol = conCuadre && !r.hayCuadre;
  const valR = conCuadre ? val - wCuadre - gap : val;

  h.fijarMarca(r.motivos.length > 0 ? 'NO VÁLIDO' : '', r.motivos.map(([, m]) => m).join(' · '));
  h.lineWidth(0.2);
  h.draw(C.borde);

  /** Celda de la columna CUADRE (cierra la fila); sin valor, panel vacío. */
  const celdaCuadre = (
    valor = '',
    sub = '',
    colorSub: RGB | null = null,
    negrita = false,
    colorValor: RGB | null = null,
  ) => {
    h.fill(C.fondo);
    h.cell(gap, rh, '', 0, 0, 'C', true);
    const x = h.x;
    const y = h.y;
    h.fill(valor === '' ? CUA_FONDO : C.blanco);
    h.font(negrita ? 'B' : '', 8);
    h.color(colorValor ?? C.texto);
    h.cell(wCuadre, rh, valor, 1, 0, 'R', true);
    if (sub !== '') {
      h.setXY(x + 1, y);
      h.font('B', sub === '✓' ? 7 : 5.5);
      h.color(colorSub ?? C.apagado);
      h.cell(wCuadre * 0.45, rh, sub, 0, 0, 'L');
    }
    h.color(C.texto);
    h.ln(rh);
  };
  const cabeceraCuadre = () => {
    h.fill(C.fondo);
    h.cell(gap, rh, '', 0, 0, 'C', true);
    h.fill(sinCuadreCol ? [253, 228, 228] : CUA_CAB);
    h.color(sinCuadreCol ? C.rojo : CUA_TEXTO);
    h.font('B', 8);
    h.cell(
      wCuadre,
      rh,
      sinCuadreCol ? 'SIN CUADRE' : d.cuadreCerrado ? 'CUADRE ✓' : 'CUADRE',
      1,
      1,
      'C',
      true,
    );
    h.color(C.texto);
  };

  // ── Encabezado del cajero (badge) ──
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 11);
  h.cell(ANCHO - 75, 9, d.usuario.toLocaleUpperCase('es'), 1, 0, 'L', true);
  h.fill(C.claro);
  h.color([38, 33, 92]);
  h.font('B', 7);
  h.cell(75, 9, franjaFechas(d.fechaApertura, d.fechaCierre), 1, 1, 'C', true);
  h.color(C.texto);
  if (r.motivos.length > 0) {
    h.fill([253, 228, 228]);
    h.draw([235, 160, 160]);
    h.color(C.rojo);
    h.font('B', 8);
    h.cell(
      ANCHO,
      7,
      `⚠  Documento NO VÁLIDO como cierre: ${r.motivos.map(([m]) => m).join(' y ')}.`,
      1,
      1,
      'C',
      true,
      true,
    );
    h.draw(C.borde);
    h.color(C.texto);
  }
  h.ln(2);

  const fila = (
    etiqueta: string,
    valor: string,
    negrita = false,
    cua: Parameters<typeof celdaCuadre> = [],
  ) => {
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lbl, rh, etiqueta, 1, 0, 'L', true, true);
    h.fill(C.blanco);
    h.font(negrita ? 'B' : '', 8);
    h.color(C.texto);
    h.cell(valR, rh, valor, 1, conCuadre ? 0 : 1, 'R', true);
    if (conCuadre) celdaCuadre(...cua);
  };
  const filaRoja = (etiqueta: string, valor: string) => {
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lbl, rh, etiqueta, 1, 0, 'L', true, true);
    h.fill(C.blanco);
    h.font('B', 8);
    h.color(C.rojo);
    h.cell(valR, rh, valor, 1, conCuadre ? 0 : 1, 'R', true);
    h.color(C.texto);
    if (conCuadre) celdaCuadre();
  };
  const seccion = (titulo: string, fondo: RGB, tinta: RGB) => {
    h.fill(fondo);
    h.draw(C.borde);
    h.font('B', 7);
    h.color(tinta);
    h.cell(ANCHO, rh, titulo, 1, 1, 'L', true);
    h.color(C.texto);
  };
  const filaTotal = (etiqueta: string, valor: string, fondo: RGB, tinta: RGB, tam: number) => {
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lbl, rh, etiqueta, 1, 0, 'L', true);
    h.fill(fondo);
    h.font('B', tam);
    h.color(tinta);
    h.cell(valR, rh, valor, 1, conCuadre ? 0 : 1, 'R', true);
    h.color(C.texto);
  };

  // ── RESUMEN DE CIERRE ──
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 9);
  h.cell(ANCHO, 7, 'RESUMEN DE CIERRE', 1, 1, 'L', true);
  h.color(C.texto);

  const filaDato = (etiqueta: string, valor: string) => {
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lbl, rh, etiqueta, 1, 0, 'L', true);
    h.fill(C.blanco);
    h.font('', 7);
    h.color(C.texto);
    h.cell(val, rh, valor || '—', 1, 1, 'L', true);
  };
  if (d.dispositivoApertura) filaDato('Caja apertura:', d.dispositivoApertura);
  if (d.dispositivoCierre) filaDato('Caja cierre:', d.dispositivoCierre);
  const sucursal = opciones.sucursales ? d.sucursal : null;
  const almacen = opciones.sucursales ? d.almacen : null;
  if (almacen) filaDato('Almacén:', almacen);
  if (d.turno && sucursal) {
    const wTurno = 40;
    const lblSuc = 30;
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lbl, rh, 'Turno:', 1, 0, 'L', true);
    h.fill(C.blanco);
    h.font('', 7);
    h.color(C.texto);
    h.cell(wTurno, rh, d.turno, 1, 0, 'L', true, true);
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(lblSuc, rh, 'Sucursal:', 1, 0, 'L', true);
    h.fill(C.blanco);
    h.font('', 7);
    h.color(C.texto);
    h.cell(val - wTurno - lblSuc, rh, sucursal, 1, 1, 'L', true, true);
  } else if (d.turno) filaDato('Turno:', d.turno);
  else if (sucursal) filaDato('Sucursal:', sucursal);

  if (conCuadre) {
    h.fill(C.claro);
    h.draw(C.borde);
    h.color(C.oscuro);
    h.font('B', 8);
    h.cell(lbl + valR, rh, 'ERP', 1, 0, 'C', true);
    cabeceraCuadre();
  }
  const totalCuadre = r.hayCuadre ? fmt(r.totalCuadre) : '—';

  seccion('ENTRADAS', [220, 240, 220], [20, 100, 40]);
  if (r.base.mayorQue(Decimal.CERO)) fila('  Saldo apertura:', fmt(r.base));
  for (const m of r.metodos) {
    fila(`  ${m.metodo}:`, m.valor, false, [
      m.cuadre,
      m.diferencia,
      m.colorDiferencia ? COLORES[m.colorDiferencia] : null,
    ]);
  }
  if (r.entradasCaja.mayorQue(Decimal.CERO)) fila('  Entradas caja:', fmt(r.entradasCaja));
  filaTotal('TOTAL ENTRADAS:', fmt(r.totalEntradas), C.fondo, [20, 100, 40], 8);
  if (conCuadre)
    celdaCuadre(totalCuadre, r.hayCuadre ? 'CONTADO' : '', CUA_TEXTO, true, [20, 100, 40]);

  seccion('SALIDAS', [250, 220, 220], [150, 30, 30]);
  if (r.notas.mayorQue(Decimal.CERO)) filaRoja('  Notas crédito:', fmtNeg(r.notas));
  if (r.salidasCaja.mayorQue(Decimal.CERO)) filaRoja('  Salidas caja:', fmtNeg(r.salidasCaja));
  filaTotal('TOTAL SALIDAS:', fmtNeg(r.totalSalidas), C.blanco, C.rojo, 8);
  if (conCuadre) celdaCuadre();

  filaTotal('SISTEMA (E - S):', fmt(r.sistema), C.fondo, C.oscuro, 8.5);
  if (conCuadre) celdaCuadre();

  if (r.sistemaNoSincronizado.toString() !== '0') {
    h.fill([255, 235, 210]);
    h.font('B', 7);
    h.color([160, 80, 20]);
    h.cell(lbl, rh, 'SISTEMA (no sincronizado):', 1, 0, 'L', true);
    h.fill([255, 245, 230]);
    h.font('B', 8);
    h.cell(valR, rh, fmt(r.sistemaNoSincronizado), 1, conCuadre ? 0 : 1, 'R', true);
    h.color(C.texto);
    if (conCuadre) celdaCuadre();
  }

  filaTotal('CAJERO:', r.contado !== null ? fmt(r.contado) : '—', C.fondo, C.oscuro, 8.5);
  if (conCuadre) celdaCuadre(totalCuadre, '', null, true, C.oscuro);

  h.fill(C.fila);
  h.font('B', 7);
  h.color(C.medio);
  h.cell(lbl, rh, 'DIFERENCIA:', 1, 0, 'L', true);
  h.fill(C.blanco);
  h.font('B', 8);
  h.color(
    r.diferencia === null
      ? C.apagado
      : Decimal.CERO.mayorQue(r.diferencia)
        ? C.rojo
        : r.diferencia.mayorQue(Decimal.CERO)
          ? C.verde
          : C.apagado,
  );
  h.cell(
    valR,
    rh,
    r.diferencia === null ? '—' : fmtSigno(r.diferencia),
    1,
    conCuadre ? 0 : 1,
    'R',
    true,
  );
  h.color(C.texto);
  if (sinCuadreCol) celdaCuadre('—');
  else if (conCuadre) {
    celdaCuadre(
      fmtSigno(r.diferenciaCuadre),
      'VS ERP',
      CUA_TEXTO,
      true,
      COLORES[colorDiferencia(r.diferenciaCuadre)!],
    );
  }

  if (sinCuadreCol) {
    h.fill([253, 240, 240]);
    h.font('I', 6.5);
    h.color(C.rojo);
    h.cell(
      ANCHO,
      5,
      '* CUADRE: el usuario aún no ha realizado el cuadre de caja. El documento será válido cuando se registre y cierre el cuadre.',
      0,
      1,
      'L',
      true,
      true,
    );
    h.color(C.texto);
  } else if (conCuadre) {
    h.fill(CUA_FONDO);
    h.font('I', 6.5);
    h.color(CUA_TEXTO);
    h.cell(
      ANCHO,
      5,
      `* CUADRE: lo contado por el usuario${d.cuadreCerrado ? ' (cuadre cerrado ✓).' : ' (cuadre abierto, aún editable).'} Junto a cada método: diferencia frente a lo esperado (✓ = cuadra).`,
      0,
      1,
      'L',
      true,
      true,
    );
    h.color(C.texto);
  }
  h.ln(5);

  // ── RESUMEN GENERAL ──
  const cantVentas = d.facturasPos.length + d.facturasElec.length + d.facturasBorrador.length;
  const cantDev = d.devoluciones.length;
  const brutas = Decimal.desdeTexto(d.totalPos)
    .sumar(Decimal.desdeTexto(d.totalElec))
    .sumar(Decimal.desdeTexto(d.totalBorrador));
  const totalDev = Decimal.desdeTexto(d.totalDev);
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 9);
  h.cell(ANCHO, 7, 'RESUMEN GENERAL', 1, 1, 'L', true);
  h.color(C.texto);
  h.fill(C.fila);
  h.font('B', 7);
  h.color(C.medio);
  h.cell(110, 6, 'CONCEPTO', 1, 0, 'L', true);
  h.cell(35, 6, 'CANTIDAD', 1, 0, 'C', true);
  h.cell(43, 6, 'VALOR', 1, 1, 'R', true);
  h.color(C.texto);
  const filaGeneral = (etiqueta: string, n: string, valor: string, tinta: RGB | null = null) => {
    h.fill(C.blanco);
    h.draw(C.borde);
    h.font('', 8);
    h.color(C.texto);
    h.cell(110, 6, etiqueta, 1, 0, 'L', true);
    h.cell(35, 6, n, 1, 0, 'C', true);
    h.font('', 8);
    h.color(tinta ?? C.texto);
    h.cell(43, 6, valor, 1, 1, 'R', true);
    h.color(C.texto);
  };
  filaGeneral('Transacciones de venta', String(cantVentas), fmt(brutas));
  filaGeneral(
    'Devoluciones',
    String(cantDev),
    totalDev.mayorQue(Decimal.CERO) ? fmtNeg(totalDev) : fmt('0'),
    C.rojo,
  );
  h.fill(C.fila);
  h.font('B', 8);
  h.color(C.medio);
  h.cell(110, 6, 'Ventas netas', 1, 0, 'L', true);
  h.cell(35, 6, String(cantVentas - cantDev), 1, 0, 'C', true);
  h.font('B', 9);
  h.color(C.oscuro);
  h.cell(43, 6, fmt(brutas.restar(totalDev)), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(5);

  // ── Resúmenes por producto externo y por categoría ──
  pintarResumenes(h, d.resumenes, 5);

  // ── IMPUESTOS ──
  if (d.impuestos.length > 0) {
    h.nuevaSiNoCabe(7 + 6 + 6 * d.impuestos.length + 6);
    h.fill(C.fondo);
    h.draw(C.borde);
    h.color(C.oscuro);
    h.font('B', 9);
    h.cell(ANCHO, 7, 'IMPUESTOS', 1, 1, 'L', true);
    h.color(C.texto);
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(80, 6, 'IMPUESTO', 1, 0, 'L', true);
    h.cell(54, 6, 'BASE', 1, 0, 'R', true);
    h.cell(54, 6, 'VALOR', 1, 1, 'R', true);
    h.color(C.texto);
    let alterna = false;
    let tb = Decimal.CERO;
    let tv = Decimal.CERO;
    for (const i of d.impuestos) {
      h.fill(alterna ? C.alterna : C.blanco);
      h.font('B', 8);
      h.color(C.medio);
      h.cell(80, 6, etiquetaImpuesto(i.tasa), 1, 0, 'L', true);
      h.font('', 8);
      h.color(C.texto);
      h.cell(54, 6, fmt(i.base), 1, 0, 'R', true);
      h.font('B', 8);
      h.cell(54, 6, fmt(i.valor), 1, 1, 'R', true);
      tb = tb.sumar(Decimal.desdeTexto(i.base));
      tv = tv.sumar(Decimal.desdeTexto(i.valor));
      alterna = !alterna;
    }
    h.fill(C.fila);
    h.font('B', 8);
    h.color(C.medio);
    h.cell(80, 6, 'Total', 1, 0, 'L', true);
    h.color(C.oscuro);
    h.cell(54, 6, fmt(tb), 1, 0, 'R', true);
    h.cell(54, 6, fmt(tv), 1, 1, 'R', true);
    h.color(C.texto);
    h.ln(5);
  }

  // ── OBSERVACIONES ──
  const obs = textoObservacion(d.observacion);
  if (obs !== '') {
    h.nuevaSiNoCabe(7 + 12);
    h.fill(C.fondo);
    h.draw(C.borde);
    h.color(C.oscuro);
    h.font('B', 9);
    h.cell(ANCHO, 7, 'OBSERVACIONES', 1, 1, 'L', true);
    h.fill(C.blanco);
    h.font('', 9);
    h.color(C.texto);
    h.multiCell(ANCHO, 6, obs, 1, true, 1);
    h.ln(3);
  }

  h.nuevaSiNoCabe(8 + 6 + 6 * 4);

  const pend = d.pendientes;
  const badge = (n: number, etiqueta: string) => `${n} ${etiqueta}`;
  if (d.facturasPos.length > 0) {
    tablaDocumentos(h, 'POS', badge(d.facturasPos.length, 'factura(s)'), d.facturasPos, d.totalPos);
  }
  if (d.facturasElec.length > 0) {
    tablaDocumentos(
      h,
      'FACTURAS ELECTRÓNICAS',
      badge(d.facturasElec.length, 'factura(s)'),
      d.facturasElec,
      d.totalElec,
    );
  }
  if (d.facturasBorrador.length > 0) {
    tablaDocumentos(
      h,
      'FACTURAS BORRADOR',
      badge(d.facturasBorrador.length, 'factura(s)'),
      d.facturasBorrador,
      d.totalBorrador,
    );
  }
  if (d.devoluciones.length > 0) {
    tablaDocumentos(
      h,
      'DEVOLUCIONES',
      badge(d.devoluciones.length, 'nota(s)'),
      d.devoluciones,
      d.totalDev,
    );
  }

  // ── ENTRADAS Y SALIDAS DE CAJA (ERP + pendientes del POS en rojo) ──
  if (d.movimientos.length > 0 || pend.movimientos.length > 0) {
    h.ln(3);
    h.fill(C.fondo);
    h.draw(C.borde);
    h.color(C.oscuro);
    h.font('B', 9);
    h.cell(ANCHO - 40, 8, 'ENTRADAS Y SALIDAS DE CAJA', 1, 0, 'L', true);
    h.fill(C.claro);
    h.font('B', 8);
    h.cell(40, 8, `${d.movimientos.length} movimiento(s)`, 1, 1, 'C', true);
    h.color(C.texto);
    const wMonto = ANCHO - 160;
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    h.cell(40, 6, 'FECHA', 1, 0, 'C', true);
    h.cell(60, 6, 'TIPO', 1, 0, 'C', true);
    h.cell(60, 6, 'DESCRIPCIÓN', 1, 0, 'C', true);
    h.cell(wMonto, 6, 'MONTO', 1, 1, 'R', true);
    h.color(C.texto);
    const verdeES: RGB = [20, 100, 40];
    const rojoES: RGB = [160, 20, 20];
    let alterna = false;
    let ent = Decimal.CERO;
    let sal = Decimal.CERO;
    const monto = (entrada: boolean, v: Decimal) => `${entrada ? '+' : '-'}${fmt(v)}`;
    for (const m of d.movimientos) {
      const v = Decimal.desdeTexto(m.monto);
      h.fill(alterna ? C.alterna : C.blanco);
      h.font('', 8);
      h.cell(40, 6, m.fecha ?? '', 1, 0, 'C', true);
      h.font('B', 8);
      h.color(m.entrada ? verdeES : rojoES);
      h.cell(
        60,
        6,
        `${m.entrada ? 'Entrada Caja' : 'Salida Caja'}${m.metodo !== '' ? ` - ${m.metodo}` : ''}`,
        1,
        0,
        'L',
        true,
      );
      h.color(C.texto);
      h.font('', 8);
      h.cell(60, 6, m.descripcion, 1, 0, 'L', true);
      h.font('B', 8);
      h.color(m.entrada ? verdeES : rojoES);
      h.cell(wMonto, 6, monto(m.entrada, v), 1, 1, 'R', true);
      h.color(C.texto);
      if (m.entrada) ent = ent.sumar(v);
      else sal = sal.sumar(v);
      alterna = !alterna;
    }
    for (const m of pend.movimientos) {
      const v = Decimal.desdeTexto(m.monto);
      h.fill([255, 200, 200]);
      h.draw(C.borde);
      h.font('B', 8);
      h.color(rojoES);
      h.cell(40, 6, m.fecha ?? '', 1, 0, 'C', true);
      h.cell(60, 6, `${m.entrada ? 'Entrada Caja' : 'Salida Caja'} ⚠`, 1, 0, 'L', true);
      h.cell(60, 6, m.descripcion, 1, 0, 'L', true);
      h.cell(wMonto, 6, monto(m.entrada, v), 1, 1, 'R', true);
      h.color(C.texto);
      if (m.entrada) ent = ent.sumar(v);
      else sal = sal.sumar(v);
    }
    h.fill(C.fila);
    h.font('B', 8);
    h.color(C.medio);
    h.cell(160, 6, 'Total entradas:', 1, 0, 'R', true);
    h.color(verdeES);
    h.cell(wMonto, 6, `+${fmt(ent)}`, 1, 1, 'R', true);
    h.fill(C.fila);
    h.color(C.medio);
    h.cell(160, 6, 'Total salidas:', 1, 0, 'R', true);
    h.color(rojoES);
    h.cell(wMonto, 6, `-${fmt(sal)}`, 1, 1, 'R', true);
    h.fill(C.fondo);
    h.color(C.oscuro);
    h.cell(160, 6, 'NETO (E - S):', 1, 0, 'R', true);
    h.cell(wMonto, 6, fmt(ent.restar(sal)), 1, 1, 'R', true);
    h.color(C.texto);
    h.ln(4);
  }

  pintarNoSincronizados(h, d);
}

/** Tabla de facturas o notas: FECHA | # FACTURA | MÉTODO DE PAGO | VALOR, con su total. */
function tablaDocumentos(
  h: Hoja,
  titulo: string,
  badge: string,
  filas: DocumentoCierre[],
  total: string,
): void {
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 9);
  h.cell(ANCHO - 40, 8, titulo, 1, 0, 'L', true);
  h.fill(C.claro);
  h.color([38, 33, 92]);
  h.font('B', 8);
  h.cell(40, 8, badge, 1, 1, 'C', true);
  h.color(C.texto);
  const cabecera = () => {
    h.fill(C.fila);
    h.color(C.medio);
    h.font('B', 7);
    h.cell(35, 6, 'FECHA', 1, 0, 'C', true);
    h.cell(65, 6, '# FACTURA', 1, 0, 'C', true);
    h.cell(60, 6, 'MÉTODO DE PAGO', 1, 0, 'C', true);
    h.cell(28, 6, 'VALOR', 1, 1, 'R', true);
    h.color(C.texto);
  };
  cabecera();
  let alterna = false;
  for (const f of filas) {
    h.font('', 8);
    const metodo = f.metodo || '—';
    const n = h.lineas(metodo, 60).length;
    const alto = Math.max(6, n * 6);
    if (h.cabeNoCabe(alto)) {
      h.addPage();
      cabecera();
    }
    h.draw(C.borde);
    h.fill(alterna ? C.alterna : C.blanco);
    h.font('B', 8);
    h.color(C.medio);
    h.cell(35, alto, f.fecha || '—', 1, 0, 'L', true);
    h.font('', 8);
    h.color(C.texto);
    h.cell(65, alto, f.ref || '—', 1, 0, 'L', true);
    if (n <= 1) h.cell(60, alto, metodo, 1, 0, 'L', true);
    else h.multiCell(60, 6, metodo, 1, true, 0, alto);
    h.font('B', 8);
    h.color(C.texto);
    h.cell(28, alto, fmt(Decimal.desdeTexto(f.total).absoluto()), 1, 1, 'R', true);
    alterna = !alterna;
  }
  h.fill(C.fila);
  h.font('', 8);
  h.color(C.medio);
  h.cell(ANCHO - 28, 6, 'Total', 1, 0, 'R', true);
  h.font('B', 9);
  h.color(C.oscuro);
  h.cell(28, 6, fmt(total), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(4);
}

/** renderTablaResumenCierre: etiqueta | cant. vendida | vendido | cant. devuelta | devuelto | neto. */
/** renderResumenesCierre: productos externos y categorías (cada una se omite si está vacía). */
function pintarResumenes(h: Hoja, r: ResumenesCierre, lnDespues: number): void {
  tablaResumen(
    h,
    'RESUMEN POR PRODUCTOS O SERVICIOS EXTERNOS',
    'Solo productos o servicios marcados para "Resumen cierre caja". No suma a los totales del cierre.',
    'PRODUCTO / SERVICIO',
    r.externos,
    lnDespues,
  );
  tablaResumen(
    h,
    'RESUMEN POR CATEGORÍA',
    'Ventas por categoría principal, sin los productos o servicios externos (van en su tabla). No suma a los totales del cierre.',
    'CATEGORÍA',
    r.categorias,
    lnDespues,
  );
}

function tablaResumen(
  h: Hoja,
  titulo: string,
  nota: string,
  columna: string,
  filas: FilaResumenCierre[],
  lnDespues: number,
): void {
  if (filas.length === 0) return;
  h.nuevaSiNoCabe(8 + 5 + 1 + 6 + 6 * Math.min(3, filas.length));
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 10);
  h.cell(ANCHO, 8, titulo, 1, 1, 'L', true);
  h.fill(C.blanco);
  h.font('I', 7);
  h.color(C.apagado);
  h.cell(ANCHO, 5, nota, 1, 1, 'L', true);
  h.color(C.texto);
  h.ln(1);
  const w = [48, 23, 30, 23, 30, ANCHO - 154];
  h.fill(C.fila);
  h.font('B', 7);
  h.color(C.medio);
  h.cell(w[0], 6, columna, 1, 0, 'L', true);
  h.cell(w[1], 6, 'CANT. VEND.', 1, 0, 'C', true);
  h.cell(w[2], 6, 'VALOR VENDIDO', 1, 0, 'R', true);
  h.cell(w[3], 6, 'CANT. DEV.', 1, 0, 'C', true);
  h.cell(w[4], 6, 'VALOR DEVUELTO', 1, 0, 'R', true);
  h.cell(w[5], 6, 'NETO', 1, 1, 'R', true);
  h.color(C.texto);
  let alterna = false;
  let tv = Decimal.CERO;
  let td = Decimal.CERO;
  let tn = Decimal.CERO;
  for (const f of filas) {
    const devuelto = Decimal.desdeTexto(f.valorDevuelto);
    const neto = Decimal.desdeTexto(f.neto);
    h.fill(alterna ? C.alterna : C.blanco);
    h.font('', 8);
    h.color(C.texto);
    // mb_strimwidth($etiqueta, 0, 30, '…')
    const e = [...f.etiqueta];
    h.cell(w[0], 6, e.length > 30 ? `${e.slice(0, 29).join('')}…` : f.etiqueta, 1, 0, 'L', true);
    h.cell(w[1], 6, cant(f.cantidadVendida), 1, 0, 'C', true);
    h.cell(w[2], 6, fmt(f.valorVendido), 1, 0, 'R', true);
    h.cell(w[3], 6, cant(f.cantidadDevuelta), 1, 0, 'C', true);
    h.color(C.rojo);
    h.cell(w[4], 6, devuelto.mayorQue(Decimal.CERO) ? fmt(devuelto) : '—', 1, 0, 'R', true);
    h.font('B', 8);
    h.color(Decimal.CERO.mayorQue(neto) ? C.rojo : [20, 100, 40]);
    h.cell(w[5], 6, fmt(neto), 1, 1, 'R', true);
    h.color(C.texto);
    tv = tv.sumar(Decimal.desdeTexto(f.valorVendido));
    td = td.sumar(devuelto);
    tn = tn.sumar(neto);
    alterna = !alterna;
  }
  h.fill(C.fila);
  h.font('B', 8);
  h.color(C.medio);
  h.cell(w[0] + w[1], 6, 'Total', 1, 0, 'R', true);
  h.color(C.oscuro);
  h.cell(w[2], 6, fmt(tv), 1, 0, 'R', true);
  h.cell(w[3], 6, '', 1, 0, 'C', true);
  h.cell(w[4], 6, fmt(td), 1, 0, 'R', true);
  h.cell(w[5], 6, fmt(tn), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(lnDespues);
}

/** DATOS NO SINCRONIZADOS: lo que el POS reportó y no llegó al ERP. */
function pintarNoSincronizados(h: Hoja, d: DatosCierrePdf): void {
  const p = d.pendientes;
  const facturas = facturasPendientesOrdenadas(p);
  if (facturas.length === 0 && p.notas.length === 0 && p.movimientos.length === 0) return;
  const ROJO: RGB = [140, 20, 20];
  const ROSA: RGB = [255, 200, 200];
  const ROSA_CAB: RGB = [255, 220, 220];
  h.ln(3);
  h.fill([255, 235, 235]);
  h.draw([200, 80, 80]);
  h.lineWidth(0.4);
  h.font('B', 9);
  h.color(ROJO);
  h.cell(ANCHO - 50, 8, 'DATOS NO SINCRONIZADOS (pendientes en POS)', 1, 0, 'L', true);
  h.fill(ROSA);
  h.font('B', 8);
  h.cell(
    50,
    8,
    `${facturas.length + p.notas.length + p.movimientos.length} registro(s) ⚠`,
    1,
    1,
    'C',
    true,
  );
  h.lineWidth(0.2);
  h.draw(C.borde);
  h.fill([255, 245, 245]);
  h.font('I', 7);
  h.color([160, 60, 60]);
  h.cell(
    ANCHO,
    5,
    'Los siguientes registros existen en el POS pero aún no han sido sincronizados con el ERP.',
    1,
    1,
    'L',
    true,
  );
  h.color(C.texto);
  h.ln(2);

  const titulo = (t: string, badge: string) => {
    h.fill([255, 235, 235]);
    h.draw([200, 80, 80]);
    h.lineWidth(0.3);
    h.font('B', 8);
    h.color(ROJO);
    h.cell(ANCHO - 40, 7, t, 1, 0, 'L', true);
    h.fill(ROSA);
    h.font('B', 7);
    h.cell(40, 7, badge, 1, 1, 'C', true);
    h.lineWidth(0.2);
    h.draw(C.borde);
  };
  const cabecera = (cols: Array<[number, string, 'C' | 'R']>) => () => {
    h.fill(ROSA_CAB);
    h.font('B', 7);
    h.color(ROJO);
    cols.forEach(([w, t, a], i) => h.cell(w, 6, t, 1, i === cols.length - 1 ? 1 : 0, a, true));
    h.color(C.texto);
  };
  const filaRoja = (cab: () => void, celdas: () => void) => {
    if (h.cabeNoCabe(6)) {
      h.addPage();
      cab();
    }
    h.fill(ROSA);
    celdas();
    h.color(C.texto);
  };
  const totalRojo = (t: string, v: string) => {
    h.fill(ROSA_CAB);
    h.font('B', 8);
    h.color(ROJO);
    h.cell(ANCHO - 28, 6, t, 1, 0, 'R', true);
    h.cell(28, 6, v, 1, 1, 'R', true);
  };

  if (facturas.length > 0) {
    titulo('FACTURAS NO SINCRONIZADAS', `${facturas.length} factura(s)`);
    const cab = cabecera([
      [35, 'FECHA', 'C'],
      [55, 'REFERENCIA', 'C'],
      [25, 'TIPO', 'C'],
      [45, 'MÉTODO DE PAGO', 'C'],
      [28, 'VALOR', 'R'],
    ]);
    cab();
    let total = Decimal.CERO;
    for (const f of facturas) {
      const v = Decimal.desdeTexto(f.valor);
      total = total.sumar(v);
      filaRoja(cab, () => {
        h.font('', 8);
        h.color(ROJO);
        h.cell(35, 6, f.fecha ?? '—', 1, 0, 'L', true);
        h.cell(55, 6, f.ref ?? '—', 1, 0, 'L', true);
        h.cell(25, 6, f.tipo.toUpperCase(), 1, 0, 'C', true);
        h.cell(45, 6, f.metodo ?? '—', 1, 0, 'L', true);
        h.font('B', 8);
        h.cell(28, 6, fmt(v), 1, 1, 'R', true);
      });
    }
    totalRojo('Total facturas pendientes:', fmt(total));
    h.color(C.texto);
    h.ln(3);
  }

  if (p.notas.length > 0) {
    titulo('NOTAS CRÉDITO / DEVOLUCIONES NO SINCRONIZADAS', `${p.notas.length} nota(s)`);
    const cab = cabecera([
      [35, 'FECHA', 'C'],
      [125, 'REFERENCIA', 'C'],
      [28, 'VALOR', 'R'],
    ]);
    cab();
    let total = Decimal.CERO;
    for (const n of p.notas) {
      const v = Decimal.desdeTexto(n.valor);
      total = total.sumar(v);
      filaRoja(cab, () => {
        h.font('', 8);
        h.color(ROJO);
        h.cell(35, 6, n.fecha ?? '—', 1, 0, 'L', true);
        h.cell(125, 6, n.ref ?? '—', 1, 0, 'L', true);
        h.font('B', 8);
        h.cell(28, 6, fmtNeg(v), 1, 1, 'R', true);
      });
    }
    totalRojo('Total devoluciones pendientes:', fmtNeg(total));
    h.color(C.texto);
    h.ln(3);
  }

  if (p.movimientos.length > 0) {
    titulo('ENTRADAS Y SALIDAS NO SINCRONIZADAS', `${p.movimientos.length} movimiento(s)`);
    const cab = cabecera([
      [45, 'FECHA', 'C'],
      [28, 'TIPO', 'C'],
      [87, 'DESCRIPCIÓN', 'C'],
      [28, 'MONTO', 'R'],
    ]);
    cab();
    let ent = Decimal.CERO;
    let sal = Decimal.CERO;
    for (const m of p.movimientos) {
      const v = Decimal.desdeTexto(m.monto);
      if (m.entrada) ent = ent.sumar(v);
      else sal = sal.sumar(v);
      filaRoja(cab, () => {
        h.font('B', 8);
        h.color(ROJO);
        h.cell(45, 6, m.fecha ?? '—', 1, 0, 'L', true);
        h.cell(28, 6, `${m.entrada ? 'ENTRADA' : 'SALIDA'} ⚠`, 1, 0, 'C', true);
        h.font('', 8);
        h.cell(87, 6, m.descripcion, 1, 0, 'L', true);
        h.font('B', 8);
        h.cell(28, 6, `${m.entrada ? '+' : '-'}${fmt(v)}`, 1, 1, 'R', true);
      });
    }
    h.fill(ROSA_CAB);
    h.font('B', 8);
    h.color(ROJO);
    if (ent.mayorQue(Decimal.CERO)) totalRojo('Total entradas pendientes:', `+${fmt(ent)}`);
    if (sal.mayorQue(Decimal.CERO)) totalRojo('Total salidas pendientes:', `-${fmt(sal)}`);
    h.color(C.texto);
    h.ln(3);
  }
}

export interface OpcionesPdfCierre {
  /** MAIN_INFO_SOCIETE_NOM. */
  empresa: string;
  logo: Buffer | null;
  /** Variable global SUCURSALES: muestra almacén y sucursal. */
  sucursales: boolean;
  /** 'd/m/Y H:i' (hora local) de «Generado». */
  generado: string;
  /** Si se pasa, recibe los textos del cuerpo en orden (comparador y pruebas). */
  registro?: string[];
  /** Con `registro`: hoja y posición vertical (mm) de cada texto. */
  posiciones?: Array<[number, number]>;
}

/**
 * Una hoja por sesión (generarCierreFila con una; generarCierreFilasMultiples con varias). El
 * título del encabezado es el cajero con una sesión y «Cierres de caja» con varias.
 */
export async function pdfCierreCaja(
  sesiones: DatosCierrePdf[],
  titulo: string,
  o: OpcionesPdfCierre,
): Promise<Buffer> {
  const h = new Hoja(titulo, o.registro ?? null, o.posiciones ?? null);
  for (const s of sesiones) {
    h.marcaAgua = '';
    h.marcaAguaSub = '';
    h.addPage();
    pintarCierre(h, s, { sucursales: o.sucursales });
  }
  h.terminar({ empresa: o.empresa, titulo, generado: o.generado, logo: o.logo });
  return h.fin();
}

type Alin = 'L' | 'C' | 'R';

/** Título de sección: tamaño 10 centrado y alto 9; si no, alto 7 a la izquierda. */
function tituloSeccion(h: Hoja, texto: string, tam = 9): void {
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', tam);
  h.cell(ANCHO, tam >= 10 ? 9 : 7, texto, 1, 1, tam >= 10 ? 'C' : 'L', true);
  h.color(C.texto);
}

/**
 * Tabla del resumen general: las cortas (hasta 8 filas) van completas en una hoja; las largas,
 * con al menos 3 filas. La última fila baja junto con el total.
 */
function tablaGeneral(
  h: Hoja,
  titulo: string,
  cols: Array<[number, string, Alin]>,
  filas: string[][],
  total: string[] | null,
): void {
  if (filas.length === 0) return;
  const cabecera = () => {
    h.fill(C.fila);
    h.font('B', 7);
    h.color(C.medio);
    cols.forEach((c, i) => h.cell(c[0], 6, c[1], 1, i === cols.length - 1 ? 1 : 0, c[2], true));
    h.color(C.texto);
  };
  const n = filas.length;
  h.nuevaSiNoCabe(7 + 6 + (n <= 8 ? 6 * n + (total ? 7 : 0) : 18));
  tituloSeccion(h, titulo);
  cabecera();
  let alterna = false;
  filas.forEach((f, idx) => {
    const alto = idx === n - 1 && total ? 13 : 6;
    if (h.cabeNoCabe(alto)) {
      h.addPage();
      cabecera();
    }
    h.fill(alterna ? C.alterna : C.blanco);
    h.font('', 8);
    cols.forEach((c, i) => h.cell(c[0], 6, f[i], 1, i === cols.length - 1 ? 1 : 0, c[2], true));
    alterna = !alterna;
  });
  if (total) {
    h.fill(C.fondo);
    h.font('B', 8);
    h.color(C.oscuro);
    cols.forEach((c, i) => h.cell(c[0], 7, total[i], 1, i === cols.length - 1 ? 1 : 0, c[2], true));
    h.color(C.texto);
  }
  h.ln(4);
}

/** renderResumenGeneralVentas: el consolidado de todas las cajas del informe. */
function pintarResumenGeneral(h: Hoja, r: ResumenGeneral): void {
  h.lineWidth(0.2);
  h.draw(C.borde);
  const periodo =
    r.desde !== '' && r.desde === r.hasta
      ? diaCorto(r.desde)
      : `${diaCorto(r.desde)} al ${diaCorto(r.hasta)}`;
  tituloSeccion(h, 'RESUMEN GENERAL DE VENTAS', 10);
  const etiqueta = (w: number, t: string) => {
    h.font('B', 8);
    h.fill(C.fila);
    h.color(C.medio);
    h.cell(w, 8, t, 1, 0, 'L', true);
  };
  etiqueta(40, 'PERIODO');
  h.font('', 9);
  h.fill(C.blanco);
  h.color(C.texto);
  h.cell(54, 8, periodo, 1, 0, 'L', true);
  etiqueta(34, 'TOTAL VENTAS');
  h.font('B', 10);
  h.fill(C.blanco);
  h.color(C.oscuro);
  h.cell(60, 8, fmt(r.totalVentas), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(4);

  const sesiones = String(r.porCajero.reduce((n, f) => n + f.sesiones, 0));
  const totalCajeros = fmt(
    r.porCajero.reduce((a, f) => a.sumar(Decimal.desdeTexto(f.total)), Decimal.CERO),
  );
  const porNombre = (f: { nombre: string; sesiones: number; total: string }, nombre: string) => [
    nombre,
    String(f.sesiones),
    fmt(f.total),
  ];
  tablaGeneral(
    h,
    'VENTAS POR CAJERO',
    [
      [108, 'CAJERO', 'L'],
      [30, 'CIERRES', 'C'],
      [50, 'TOTAL VENTAS', 'R'],
    ],
    r.porCajero.map((f) => porNombre(f, f.nombre)),
    ['Total', sesiones, totalCajeros],
  );
  if (r.porDia.length > 1) {
    tablaGeneral(
      h,
      'VENTAS POR DÍA',
      [
        [108, 'DÍA', 'L'],
        [30, 'CIERRES', 'C'],
        [50, 'TOTAL VENTAS', 'R'],
      ],
      r.porDia.map((f) => porNombre(f, diaCorto(f.nombre))),
      ['Total', sesiones, totalCajeros],
    );
  }
  tablaGeneral(
    h,
    'MEDIOS DE PAGO',
    [
      [138, 'MEDIO DE PAGO', 'L'],
      [50, 'VALOR', 'R'],
    ],
    r.medios.map(([k, v]) => [k, fmt(v)]),
    [
      'Total medios de pago',
      fmt(r.medios.reduce((a, [, v]) => a.sumar(Decimal.desdeTexto(v)), Decimal.CERO)),
    ],
  );
  const brutas = Decimal.desdeTexto(r.ventasBrutas);
  const dev = Decimal.desdeTexto(r.totalDev);
  tablaGeneral(
    h,
    'TRANSACCIONES',
    [
      [110, 'CONCEPTO', 'L'],
      [35, 'CANTIDAD', 'C'],
      [43, 'VALOR', 'R'],
    ],
    [
      ['Transacciones de venta', String(r.transacciones), fmt(brutas)],
      ['Devoluciones', String(r.devoluciones), dev.mayorQue(Decimal.CERO) ? fmtNeg(dev) : fmt('0')],
    ],
    ['Ventas netas', String(r.transacciones - r.devoluciones), fmt(brutas.restar(dev))],
  );
  const suma = (k: 'base' | 'valor') =>
    fmt(r.impuestos.reduce((a, i) => a.sumar(Decimal.desdeTexto(i[k])), Decimal.CERO));
  tablaGeneral(
    h,
    'IMPUESTOS',
    [
      [80, 'IMPUESTO', 'L'],
      [54, 'BASE', 'R'],
      [54, 'VALOR', 'R'],
    ],
    r.impuestos.map((i) => [etiquetaImpuesto(i.tasa), fmt(i.base), fmt(i.valor)]),
    ['Total', suma('base'), suma('valor')],
  );
  pintarResumenes(h, r.resumenes, 4);
}

/** RESUMEN GENERAL de un bloque comprimido: transacciones, devoluciones y ventas netas. */
function resumenBloque(h: Hoja, c: CierreInforme): void {
  const brutas = Decimal.desdeTexto(c.ventasBrutas);
  const dev = Decimal.desdeTexto(c.totalDev);
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 9);
  h.cell(ANCHO, 7, 'RESUMEN GENERAL', 1, 1, 'L', true);
  h.color(C.texto);
  h.fill(C.fila);
  h.font('B', 7);
  h.color(C.medio);
  h.cell(110, 6, 'CONCEPTO', 1, 0, 'L', true);
  h.cell(35, 6, 'CANTIDAD', 1, 0, 'C', true);
  h.cell(43, 6, 'VALOR', 1, 1, 'R', true);
  h.fill(C.blanco);
  h.font('', 8);
  h.color(C.texto);
  h.cell(110, 6, 'Transacciones de venta', 1, 0, 'L', true);
  h.cell(35, 6, String(c.transacciones), 1, 0, 'C', true);
  h.cell(43, 6, fmt(brutas), 1, 1, 'R', true);
  h.cell(110, 6, 'Devoluciones', 1, 0, 'L', true);
  h.cell(35, 6, String(c.devoluciones), 1, 0, 'C', true);
  h.color(C.rojo);
  h.cell(43, 6, dev.mayorQue(Decimal.CERO) ? fmtNeg(dev) : fmt('0'), 1, 1, 'R', true);
  h.fill(C.fila);
  h.font('B', 8);
  h.color(C.medio);
  h.cell(110, 6, 'Ventas netas', 1, 0, 'L', true);
  h.cell(35, 6, String(c.transacciones - c.devoluciones), 1, 0, 'C', true);
  h.font('B', 9);
  h.color(C.oscuro);
  h.cell(43, 6, fmt(brutas.restar(dev)), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(4);
}

/** IMPUESTOS de un bloque comprimido. */
function impuestosBloque(h: Hoja, impuestos: CierreInforme['impuestos']): void {
  if (impuestos.length === 0) return;
  h.nuevaSiNoCabe(7 + 6 + 6 * impuestos.length + 6);
  h.fill(C.fondo);
  h.draw(C.borde);
  h.color(C.oscuro);
  h.font('B', 9);
  h.cell(ANCHO, 7, 'IMPUESTOS', 1, 1, 'L', true);
  h.fill(C.fila);
  h.font('B', 7);
  h.color(C.medio);
  h.cell(80, 6, 'IMPUESTO', 1, 0, 'L', true);
  h.cell(54, 6, 'BASE', 1, 0, 'R', true);
  h.cell(54, 6, 'VALOR', 1, 1, 'R', true);
  h.color(C.texto);
  let alterna = false;
  let base = Decimal.CERO;
  let valor = Decimal.CERO;
  for (const i of impuestos) {
    h.fill(alterna ? C.alterna : C.blanco);
    h.font('B', 8);
    h.color(C.medio);
    h.cell(80, 6, etiquetaImpuesto(i.tasa), 1, 0, 'L', true);
    h.font('', 8);
    h.color(C.texto);
    h.cell(54, 6, fmt(i.base), 1, 0, 'R', true);
    h.font('B', 8);
    h.cell(54, 6, fmt(i.valor), 1, 1, 'R', true);
    base = base.sumar(Decimal.desdeTexto(i.base));
    valor = valor.sumar(Decimal.desdeTexto(i.valor));
    alterna = !alterna;
  }
  h.fill(C.fila);
  h.font('B', 8);
  h.color(C.medio);
  h.cell(80, 6, 'Total', 1, 0, 'L', true);
  h.color(C.oscuro);
  h.cell(54, 6, fmt(base), 1, 0, 'R', true);
  h.cell(54, 6, fmt(valor), 1, 1, 'R', true);
  h.color(C.texto);
  h.ln(4);
}

/** renderCierreMulti en modo comprimido (sin el consolidado final: va el resumen al comienzo). */
function pintarCierresComprimidos(h: Hoja, cierres: CierreInforme[]): void {
  h.lineWidth(0.2);
  h.draw(C.borde);
  const etiqueta = (w: number, t: string) => {
    h.font('B', 8);
    h.fill(C.fila);
    h.color(C.medio);
    h.cell(w, 8, t, 1, 0, 'L', true);
  };
  const valor = (w: number, t: string, ln: 0 | 1, alin: Alin) => {
    h.font('', 9);
    h.fill(C.blanco);
    h.color(C.texto);
    h.cell(w, 8, t, 1, ln, alin, true);
  };
  for (const c of cierres) {
    h.fill(C.fondo);
    h.draw(C.borde);
    h.color(C.oscuro);
    h.font('B', 10);
    h.cell(ANCHO, 9, c.usuario.toLocaleUpperCase('es'), 1, 1, 'L', true);
    h.color(C.texto);
    etiqueta(40, 'BASE');
    valor(54, fmt(c.base), 0, 'R');
    etiqueta(34, 'ESTADO');
    valor(60, c.abierta ? 'Abierto' : 'Cerrado', 1, 'L');
    etiqueta(40, 'FECHA APERTURA');
    valor(54, c.fechaApertura || '—', 0, 'L');
    etiqueta(34, 'FECHA CIERRE');
    valor(60, c.fechaCierre ?? '—', 1, 'L');
    etiqueta(40, 'TOTAL VENTAS');
    h.font('B', 10);
    h.fill(C.blanco);
    h.color(C.oscuro);
    h.cell(148, 8, fmt(c.totalVentas), 1, 1, 'R', true);
    h.color(C.texto);
    if (c.medios.length > 0) {
      h.font('B', 8);
      h.fill(C.fila);
      h.color(C.medio);
      h.cell(94, 6, 'MEDIO DE PAGO', 1, 0, 'L', true);
      h.cell(94, 6, 'VALOR', 1, 1, 'R', true);
      h.color(C.texto);
      let alterna = false;
      for (const [tipo, v] of c.medios) {
        h.font('', 8);
        h.fill(alterna ? C.alterna : C.blanco);
        h.color(C.texto);
        h.cell(94, 6, tipo, 1, 0, 'L', true);
        h.cell(94, 6, fmt(v), 1, 1, 'R', true);
        alterna = !alterna;
      }
    }
    h.ln(2);
    resumenBloque(h, c);
    pintarResumenes(h, c.resumenes, 4);
    impuestosBloque(h, c.impuestos);
    // Separador entre cierres.
    h.ln(3);
    h.draw(C.claro);
    h.lineWidth(0.6);
    h.linea(MARGEN.izq, h.y, MARGEN.izq + ANCHO, h.y);
    h.lineWidth(0.2);
    h.draw(C.borde);
    h.ln(6);
  }
}

/**
 * Informe de cierres de un rango (downloadPdf de CierresApi): el resumen general de ventas y luego,
 * «comprimido», un bloque por cajero y día (generarCierreMulti, título «Informe de Cierres»), o,
 * «detallado», una hoja por sesión como el PDF de la sesión (generarCierreFilasMultiples, título
 * «Cierres de caja»).
 */
export async function pdfInformeCierres(
  resumen: ResumenGeneral,
  contenido:
    | { modo: 'comprimido'; cierres: CierreInforme[] }
    | { modo: 'detallado'; sesiones: DatosCierrePdf[] },
  o: OpcionesPdfCierre,
): Promise<Buffer> {
  const titulo = contenido.modo === 'comprimido' ? 'Informe de Cierres' : 'Cierres de caja';
  const h = new Hoja(titulo, o.registro ?? null, o.posiciones ?? null);
  h.addPage();
  pintarResumenGeneral(h, resumen);
  if (contenido.modo === 'comprimido') {
    h.nuevaSiNoCabe(60);
    pintarCierresComprimidos(h, contenido.cierres);
  } else {
    for (const s of contenido.sesiones) {
      h.marcaAgua = '';
      h.marcaAguaSub = '';
      h.addPage();
      pintarCierre(h, s, { sucursales: o.sucursales });
    }
  }
  h.terminar({ empresa: o.empresa, titulo, generado: o.generado, logo: o.logo });
  return h.fin();
}
