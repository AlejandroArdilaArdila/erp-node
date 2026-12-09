import { phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import { COLUMNAS_PDF, INDICE_DIAS, type NominaPdf } from './exportaciones.js';

const BORDE = '#9aa5ab';
const TEXTO = '#1f2a33';
const FONDO_ENCABEZADO = '#e9eef1';
const FONDO_TOTAL = '#f4f7f8';

/** number_format($v, 2) con '$' delante, como getPdfListPayRoll. */
export const monedaListado = (v: string) => `$${phpNumberFormat(Number(v), 2, '.', ',')}`;

/** Días: sin decimales sobrantes ("15", "7.5"). */
const dias = (v: string) => String(Number(v));

/**
 * PDF del listado de nómina (getPdfListPayRoll): página de 378 × 320,2 mm horizontal, título
 * "LIQUIDACIÓN DE NÓMINA {inicio} a {fin}", una fila por empleado y la fila "Consolidado". El
 * encabezado de la tabla se repite al cambiar de página.
 *
 * Recibe varias liquidaciones para exportMergeNominas: cada una empieza en página nueva, así el
 * PDF combinado es el mismo que salía de fusionar los PDF individuales con TCPDI.
 *
 * Corrige Dolibarr: las celdas del PHP medían 368 mm y no cabían en el ancho útil de la página
 * (se salían por la derecha); aquí los anchos se ajustan al ancho útil.
 */
export function dibujarListadoNomina(nominas: readonly NominaPdf[]): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const margen = mm(20);
    const pdf = new PDFDocument({
      size: [mm(378), mm(320.2)],
      margins: { top: margen, bottom: margen, left: margen, right: margen },
      autoFirstPage: false,
      bufferPages: true,
      info: { Title: 'Liquidación de nómina', Creator: 'Integros' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const pad = 2.5;
    const tamano = 7;
    let y = margen;
    const ancho = () => pdf.page.width - 2 * margen;
    const limite = () => pdf.page.height - margen;
    const sumaAnchos = COLUMNAS_PDF.reduce((s, c) => s + c.ancho, 0);
    const anchos = () => COLUMNAS_PDF.map((c) => (c.ancho / sumaAnchos) * ancho());
    const alinear = (i: number, tipo: 'encabezado' | 'normal' | 'total') => {
      if (tipo === 'encabezado') return 'center' as const;
      if (i < 2) return 'left' as const;
      return i - 2 === INDICE_DIAS ? ('center' as const) : ('right' as const);
    };

    const alto = (celdas: string[], negrita: boolean) => {
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamano);
      const w = anchos();
      return (
        Math.max(
          ...celdas.map((c, i) =>
            pdf.heightOfString(textoPdf(c) || ' ', { width: (w[i] ?? 0) - 2 * pad }),
          ),
        ) +
        2 * pad
      );
    };
    const fila = (celdas: string[], tipo: 'encabezado' | 'normal' | 'total') => {
      const negrita = tipo !== 'normal';
      const h = alto(celdas, negrita);
      const w = anchos();
      let x = margen;
      celdas.forEach((c, i) => {
        const wi = w[i] ?? 0;
        if (tipo !== 'normal') {
          pdf.rect(x, y, wi, h).fill(tipo === 'encabezado' ? FONDO_ENCABEZADO : FONDO_TOTAL);
        }
        pdf.lineWidth(0.5).rect(x, y, wi, h).stroke(BORDE);
        pdf
          .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(tamano)
          .fillColor(TEXTO)
          .text(textoPdf(c), x + pad, y + pad, { width: wi - 2 * pad, align: alinear(i, tipo) });
        x += wi;
      });
      y += h;
    };
    const valores = (v: string[]) =>
      v.map((x, i) => (i === INDICE_DIAS ? dias(x) : monedaListado(x)));
    const encabezado = COLUMNAS_PDF.map((c) => c.titulo);

    const titulo = (n: NominaPdf) => {
      const h = mm(10);
      pdf.lineWidth(0.5).rect(margen, y, ancho(), h).stroke(BORDE);
      pdf
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(TEXTO)
        .text(textoPdf(`LIQUIDACIÓN DE NÓMINA ${n.inicio} a ${n.fin}`), margen, y + h / 2 - 6, {
          width: ancho(),
          align: 'center',
        });
      y += h;
      if (n.ref !== '') {
        pdf
          .font('Helvetica')
          .fontSize(8)
          .text(textoPdf(n.ref), margen, y + 3, { width: ancho(), align: 'right' });
        y += 14;
      } else {
        y += 4;
      }
    };
    const nuevaPagina = () => {
      pdf.addPage();
      y = margen;
    };

    if (nominas.length === 0) nuevaPagina();
    for (const n of nominas) {
      nuevaPagina();
      titulo(n);
      fila(encabezado, 'encabezado');
      for (const f of n.filas) {
        const celdas = [f.nombre, f.cedula, ...valores(f.valores)];
        if (y + alto(celdas, false) > limite()) {
          nuevaPagina();
          fila(encabezado, 'encabezado');
        }
        fila(celdas, 'normal');
      }
      const total = ['Consolidado', '', ...valores(n.consolidado)];
      if (y + alto(total, true) > limite()) nuevaPagina();
      fila(total, 'total');
    }
    pdf.end();
  });
}
