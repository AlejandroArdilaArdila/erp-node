import { textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/** Alineación de una columna. */
export type AlineaColumnaPdf = 'izquierda' | 'derecha' | 'centro';

/** Lo que pinta el PDF de un informe: los valores ya vienen formateados (como en pantalla). */
export interface TablaInformePdf {
  titulo: string;
  subtitulo?: string;
  /** Parámetros y filtros aplicados ("Desde: 01/12/2026"), en el encabezado. */
  condiciones: string[];
  /** Columnas visibles en el orden de la vista; `ancho` en píxeles de la grilla (proporción). */
  columnas: Array<{ titulo: string; alinea: AlineaColumnaPdf; ancho: number }>;
  filas: string[][];
  totales: Array<{ titulo: string; valor: string }>;
  /** Filas que cumplen los filtros (si son más que `filas`, el PDF lo avisa). */
  totalFilas: number;
}

export interface EncabezadoEmpresaPdf {
  nombre: string;
  nit: string;
  logo: Buffer | null;
  /** "Generado el 08/12/2026 10:30 por ana". */
  generado: string;
}

type RGB = [number, number, number];
/** Colores del PDF general de los informes de Dolibarr (exportToGeneralPDF). */
const COLOR = {
  cabecera: [3, 160, 160] as RGB,
  blanco: [255, 255, 255] as RGB,
  alterna: [242, 242, 242] as RGB,
  borde: [180, 180, 180] as RGB,
  texto: [33, 33, 33] as RGB,
  apagado: [110, 110, 110] as RGB,
  totales: [225, 242, 242] as RGB,
};

const MM = 72 / 25.4;
/** A4 horizontal, en mm. */
const PAGINA = { ancho: 297, alto: 210 };
const MARGEN = 10;
const PIE = 8;
const RELLENO = 1.2;
const ANCHO_UTIL = PAGINA.ancho - 2 * MARGEN;

/** Tamaño de letra de la tabla según la cantidad de columnas. */
export function puntosTabla(columnas: number): number {
  return columnas > 20 ? 5.5 : columnas > 14 ? 6.5 : 7.5;
}

/** Anchos en mm: proporcionales a los de la grilla y ajustados al ancho de la hoja. */
export function anchosColumnas(anchos: number[]): number[] {
  const suma = anchos.reduce((s, a) => s + a, 0);
  return anchos.map((a) => (a / suma) * ANCHO_UTIL);
}

/**
 * PDF de la grilla de un informe, con el diseño del PDF general de los informes de Dolibarr: A4
 * horizontal, cabecera de columnas verde azulado con texto blanco repetida en cada página y filas
 * alternas. Arriba la empresa (logo, nombre y NIT), el título, el subtítulo y las condiciones; al
 * final los totales; en el pie el título y "Página X de Y".
 */
export function tablaInformePdf(t: TablaInformePdf, e: EncabezadoEmpresaPdf): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      info: { Title: textoPdf(t.titulo), Creator: 'erp-node' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (b: Buffer) => partes.push(b));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const puntos = puntosTabla(t.columnas.length);
    const anchos = anchosColumnas(t.columnas.map((c) => c.ancho));
    const limite = PAGINA.alto - MARGEN - PIE;
    const alinea = (a: AlineaColumnaPdf) =>
      a === 'derecha' ? 'right' : a === 'centro' ? 'center' : 'left';

    const fuente = (negrita: boolean, pt: number, color: RGB = COLOR.texto) =>
      pdf
        .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(pt)
        .fillColor(color);
    /** Alto en mm de un texto en un ancho (mm) con la fuente actual. */
    const alto = (texto: string, ancho: number) =>
      pdf.heightOfString(textoPdf(texto) || ' ', { width: (ancho - 2 * RELLENO) * MM }) / MM;
    const escribir = (texto: string, x: number, y: number, ancho: number, a = 'left') =>
      pdf.text(textoPdf(texto), (x + RELLENO) * MM, y * MM, {
        width: (ancho - 2 * RELLENO) * MM,
        align: a as 'left',
      });

    /** Encabezado de la empresa y del informe; devuelve la y donde empieza la tabla. */
    const encabezado = (primera: boolean): number => {
      let y = MARGEN;
      let x = MARGEN;
      if (e.logo) {
        try {
          pdf.image(e.logo, MARGEN * MM, y * MM, { fit: [32 * MM, 14 * MM] });
          x += 35;
        } catch {
          /* Logo dañado: sin logo. */
        }
      }
      fuente(true, 10);
      pdf.text(textoPdf(e.nombre), x * MM, y * MM, { width: 150 * MM, lineBreak: false });
      if (e.nit) {
        fuente(false, 8, COLOR.apagado);
        pdf.text(textoPdf(`NIT ${e.nit}`), x * MM, (y + 5) * MM, { lineBreak: false });
      }
      fuente(false, 7.5, COLOR.apagado);
      pdf.text(textoPdf(e.generado), MARGEN * MM, y * MM, {
        width: ANCHO_UTIL * MM,
        align: 'right',
        lineBreak: false,
      });
      y += 15;
      fuente(true, 12);
      pdf.text(textoPdf(t.titulo), MARGEN * MM, y * MM, { width: ANCHO_UTIL * MM });
      y = pdf.y / MM + 0.5;
      if (primera) {
        if (t.subtitulo) {
          fuente(false, 8, COLOR.apagado);
          pdf.text(textoPdf(t.subtitulo), MARGEN * MM, y * MM, { width: ANCHO_UTIL * MM });
          y = pdf.y / MM + 0.5;
        }
        if (t.condiciones.length) {
          fuente(false, 8);
          pdf.text(textoPdf(t.condiciones.join('   ·   ')), MARGEN * MM, y * MM, {
            width: ANCHO_UTIL * MM,
          });
          y = pdf.y / MM + 0.5;
        }
        if (t.filas.length < t.totalFilas) {
          fuente(true, 8, [180, 30, 30]);
          pdf.text(
            textoPdf(
              `Se muestran las primeras ${t.filas.length.toLocaleString('es-CO')} de ${t.totalFilas.toLocaleString('es-CO')} filas; para todas, exporte a Excel.`,
            ),
            MARGEN * MM,
            y * MM,
            { width: ANCHO_UTIL * MM },
          );
          y = pdf.y / MM + 0.5;
        }
      }
      return y + 2;
    };

    /** Cabecera de columnas; devuelve la y siguiente. */
    const cabecera = (y: number): number => {
      fuente(true, puntos, COLOR.blanco);
      const h = Math.max(...t.columnas.map((c, i) => alto(c.titulo, anchos[i] ?? 0))) + 2 * RELLENO;
      let x = MARGEN;
      t.columnas.forEach((c, i) => {
        const w = anchos[i] ?? 0;
        pdf.rect(x * MM, y * MM, w * MM, h * MM).fillAndStroke(COLOR.cabecera, COLOR.borde);
        fuente(true, puntos, COLOR.blanco);
        escribir(c.titulo, x, y + RELLENO, w, 'center');
        x += w;
      });
      return y + h;
    };

    pdf.addPage();
    pdf.lineWidth(0.1 * MM);
    let y = cabecera(encabezado(true));

    if (t.filas.length === 0) {
      fuente(false, 8, COLOR.apagado);
      pdf.text(textoPdf('Sin filas con estos parámetros y filtros.'), MARGEN * MM, (y + 2) * MM);
      y += 8;
    }
    t.filas.forEach((fila, n) => {
      fuente(false, puntos);
      const h =
        Math.max(...t.columnas.map((_, i) => alto(fila[i] ?? '', anchos[i] ?? 0))) + 2 * RELLENO;
      if (y + h > limite) {
        pdf.addPage();
        pdf.lineWidth(0.1 * MM);
        y = cabecera(encabezado(false));
        fuente(false, puntos);
      }
      let x = MARGEN;
      const fondo = n % 2 === 1 ? COLOR.alterna : COLOR.blanco;
      t.columnas.forEach((c, i) => {
        const w = anchos[i] ?? 0;
        pdf.rect(x * MM, y * MM, w * MM, h * MM).fillAndStroke(fondo, COLOR.borde);
        const valor = fila[i] ?? '';
        const negativo = c.alinea === 'derecha' && /^-/.test(valor.replace(/^\s*\$?\s*/, ''));
        fuente(false, puntos, negativo ? [180, 30, 30] : COLOR.texto);
        escribir(valor, x, y + RELLENO, w, alinea(c.alinea));
        x += w;
      });
      y += h;
    });

    if (t.totales.length) {
      // Totales en dos columnas de pares título-valor, a la derecha.
      const anchoTitulo = 45;
      const anchoValor = 40;
      const xTitulo = PAGINA.ancho - MARGEN - anchoTitulo - anchoValor;
      const altoFila = 5;
      y += 3;
      if (y + altoFila * 2 > limite) {
        pdf.addPage();
        pdf.lineWidth(0.1 * MM);
        y = encabezado(false);
      }
      fuente(true, 9);
      pdf.text('Totales', xTitulo * MM, y * MM);
      y += altoFila;
      for (const tot of t.totales) {
        if (y + altoFila > limite) {
          pdf.addPage();
          pdf.lineWidth(0.1 * MM);
          y = encabezado(false);
        }
        pdf
          .rect(xTitulo * MM, y * MM, (anchoTitulo + anchoValor) * MM, altoFila * MM)
          .fillAndStroke(COLOR.totales, COLOR.borde);
        fuente(false, 8);
        escribir(tot.titulo, xTitulo, y + 1, anchoTitulo);
        const negativo = /^-/.test(tot.valor.replace(/^\s*\$?\s*/, ''));
        fuente(true, 8, negativo ? [180, 30, 30] : COLOR.texto);
        escribir(tot.valor, xTitulo + anchoTitulo, y + 1, anchoValor, 'right');
        y += altoFila;
      }
    }

    // Pie de cada página: título y "Página X de Y".
    const { start, count } = pdf.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      pdf.switchToPage(i);
      const yPie = (PAGINA.alto - MARGEN - 3) * MM;
      fuente(false, 7, COLOR.apagado);
      pdf.text(textoPdf(t.titulo), MARGEN * MM, yPie, {
        width: (ANCHO_UTIL / 2) * MM,
        lineBreak: false,
      });
      pdf.text(textoPdf(`Página ${i - start + 1} de ${count}`), MARGEN * MM, yPie, {
        width: ANCHO_UTIL * MM,
        align: 'right',
        lineBreak: false,
      });
    }
    pdf.end();
  });
}
