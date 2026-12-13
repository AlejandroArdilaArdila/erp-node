import { existsSync } from 'node:fs';
import { textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/** Lo que se guarda en el historial y se imprime (analisis_json de Dolibarr). */
export interface ReporteIa {
  titulo: string;
  tipoNombre: string;
  modelo: string;
  analisis: Array<{ titulo: string; observacion: string; recomendaciones: string[] }>;
}

export interface EmpresaReporteIa {
  nombre: string;
  nit: string;
  logo: Buffer | null;
}

const K = 72 / 25.4;
const DEJAVU = '/usr/share/fonts/dejavu-sans-fonts';
const VERDE = '#16a34a';
const VERDE_OSCURO = '#166534';
const GRIS = '#475569';
const TINTA = '#1e293b';
const LINEA = '#e2e8f0';

/**
 * PDF «Reporte Inteligente» (cd_reporte_ia_pdf de consulta_dinamica_ajax.php): encabezado con la
 * empresa, cada análisis con su observación y recomendaciones numeradas y, al final, las
 * gráficas asociadas de dos en dos. A4 vertical, márgenes de 10 mm.
 */
export function pdfReporteIa(
  r: ReporteIa,
  empresa: EmpresaReporteIa,
  graficas: Array<{ titulo: string; png: Buffer }>,
  generado: Date,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const dejavu = existsSync(`${DEJAVU}/DejaVuSans.ttf`);
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: 10 * K, bottom: 12 * K, left: 10 * K, right: 10 * K },
      bufferPages: true,
      info: { Title: textoPdf(`Reporte Inteligente · ${r.titulo}`), Creator: 'erp-node' },
    });
    if (dejavu) {
      pdf.registerFont('dv', `${DEJAVU}/DejaVuSans.ttf`);
      pdf.registerFont('dvB', `${DEJAVU}/DejaVuSans-Bold.ttf`);
    }
    const t = (s: string) => (dejavu ? s : textoPdf(s));
    const fuente = (pt: number, negrita = false) =>
      pdf
        .font(dejavu ? (negrita ? 'dvB' : 'dv') : negrita ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(pt);
    const partes: Buffer[] = [];
    pdf.on('data', (b: Buffer) => partes.push(b));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    try {
      const x = 10 * K;
      const ancho = 190 * K;
      const altoUtil = () => pdf.page.height - pdf.page.margins.bottom;
      const linea = (color: string, grosor: number) => {
        pdf
          .moveTo(x, pdf.y)
          .lineTo(x + ancho, pdf.y)
          .lineWidth(grosor)
          .strokeColor(color)
          .stroke();
      };

      // Encabezado
      const y0 = pdf.y;
      if (empresa.logo) {
        try {
          pdf.image(empresa.logo, x, y0, { fit: [38 * K, 22 * K] });
        } catch {
          // Logo dañado: sin logo.
        }
      }
      pdf.y = y0 + 2 * K;
      const dos = (n: number) => String(n).padStart(2, '0');
      const fecha = `${dos(generado.getDate())}/${dos(generado.getMonth() + 1)}/${generado.getFullYear()} ${dos(generado.getHours())}:${dos(generado.getMinutes())}`;
      const filas: Array<[string, number, boolean, string]> = [
        [
          [empresa.nombre, empresa.nit ? `NIT: ${empresa.nit}` : ''].filter(Boolean).join(' · '),
          14,
          true,
          '#1e1e1e',
        ],
        ['Reporte Inteligente', 13, true, VERDE],
        [[r.titulo || '—', r.tipoNombre].filter(Boolean).join(' · '), 10, false, GRIS],
        [`Generado: ${fecha}${r.modelo ? ` · Modelo IA: ${r.modelo}` : ''}`, 10, false, GRIS],
      ];
      for (const [texto, pt, negrita, color] of filas) {
        if (!texto) continue;
        fuente(pt, negrita).fillColor(color);
        pdf.text(t(texto), x + 40 * K, pdf.y, { width: ancho - 80 * K, align: 'center' });
      }
      pdf.y = Math.max(pdf.y + 2 * K, y0 + 26 * K);
      linea(VERDE, 0.4 * K);
      pdf.y += 5 * K;

      // Análisis
      r.analisis.forEach((a, i) => {
        if (pdf.y + 40 * K > altoUtil()) pdf.addPage();
        fuente(13, true).fillColor(VERDE_OSCURO);
        pdf.text(t(`${i + 1}. ${a.titulo || r.titulo}`), x, pdf.y, { width: ancho });
        pdf.y += 1 * K;
        fuente(10, true).fillColor(VERDE_OSCURO);
        pdf.text(t('Observación:'), x, pdf.y, { width: ancho });
        fuente(10).fillColor(TINTA);
        pdf.text(t(a.observacion || '—'), x, pdf.y, { width: ancho, lineGap: 1.5 });
        pdf.y += 1 * K;
        if (a.recomendaciones.length) {
          fuente(10, true).fillColor(VERDE_OSCURO);
          pdf.text(t('Recomendaciones:'), x, pdf.y, { width: ancho });
          fuente(10).fillColor(TINTA);
          a.recomendaciones.forEach((rec, j) => {
            pdf.text(t(`${j + 1}. ${rec}`), x, pdf.y, { width: ancho, lineGap: 1.5 });
          });
        }
        pdf.y += 3 * K;
        if (pdf.y < altoUtil()) linea(LINEA, 0.2 * K);
        pdf.y += 3 * K;
      });

      // Gráficas asociadas: dos por fila (90 mm cada una, 10 mm entre ellas), 65 mm de alto.
      if (graficas.length) {
        if (pdf.y + 80 * K > altoUtil()) pdf.addPage();
        fuente(13, true).fillColor(VERDE);
        pdf.text(t('Gráficas asociadas'), x, pdf.y, { width: ancho });
        linea(VERDE, 0.3 * K);
        pdf.y += 3 * K;
        const w = 90 * K;
        const h = 65 * K;
        for (let i = 0; i < graficas.length; i += 2) {
          if (pdf.y + h + 8 * K > altoUtil()) {
            pdf.addPage();
          }
          const y = pdf.y;
          for (const [j, g] of graficas.slice(i, i + 2).entries()) {
            const gx = x + j * (w + 10 * K);
            fuente(9, true).fillColor(TINTA);
            pdf.text(t(g.titulo), gx, y, { width: w, ellipsis: true, lineBreak: false });
            try {
              pdf.image(g.png, gx, y + 5 * K, { fit: [w, h], align: 'center' });
            } catch {
              // PNG dañado: queda el título.
            }
          }
          pdf.y = y + h + 8 * K;
        }
      }

      // Pie: página n de m.
      const rango = pdf.bufferedPageRange();
      for (let i = 0; i < rango.count; i++) {
        pdf.switchToPage(rango.start + i);
        const yPie = pdf.page.height - 8 * K;
        const margen = pdf.page.margins.bottom;
        pdf.page.margins.bottom = 0;
        fuente(8).fillColor(GRIS);
        pdf.text(t(`Página ${i + 1} de ${rango.count}`), x, yPie, {
          width: ancho,
          align: 'center',
          lineBreak: false,
        });
        pdf.page.margins.bottom = margen;
      }
      pdf.end();
    } catch (e) {
      rechazar(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
