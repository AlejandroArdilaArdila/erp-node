import { textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import type { ContenidoDesprendible } from './desprendible.js';

/** Datos de la empresa del encabezado (Header() del generador de Dolibarr: $mysoc). */
export interface EmpresaDesprendible {
  nombre: string;
  email: string;
  web: string;
  telefono: string;
  /** PNG o JPEG del logo (logoEmpresaPdf), o null. */
  logo: Buffer | null;
}

const MM = 72 / 25.4;
/** Márgenes de TCPDF (PDF_MARGIN_LEFT / RIGHT) en A4. */
const IZQ = 15;
const ANCHO = 180;
/** Cajas de devengado y deducciones: 120 mm desde x = 45. */
const CAJA_X = 45;
const COL = 60;
const BORDE = '#D6CFCD';

/**
 * PDF del desprendible de pago (writeFilePayroll de pdf_generator_liquidador.modules.php): mismo
 * orden, tamaños y fuente (Times) que el de Dolibarr, en A4. Se genera en memoria: Dolibarr lo
 * escribía en documents/nomina/liquidador/<usuario>/.
 */
export function dibujarDesprendible(
  c: ContenidoDesprendible,
  empresa: EmpresaDesprendible,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 0,
      bufferPages: true,
      info: {
        Title: textoPdf(`Desprendible ${c.ref} ${c.empleado}`.trim()),
        Subject: 'Desprendible de pago',
        Creator: 'erp-node',
      },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const altoPagina = pdf.page.height / MM;
    const anchoPagina = pdf.page.width / MM;
    const finCuerpo = altoPagina - 25;

    const fuente = (negrita: boolean, t: number) =>
      pdf.font(negrita ? 'Times-Bold' : 'Times-Roman').fontSize(t);
    const alto = (t: string, w: number) =>
      pdf.heightOfString(textoPdf(t), { width: (w - 2) * MM }) / MM;
    /** Cell() de TCPDF: caja (con borde si `borde`) y el texto centrado en vertical. */
    const celda = (
      t: string,
      x: number,
      y: number,
      w: number,
      h: number,
      align: 'left' | 'right' | 'center',
      borde = true,
    ) => {
      if (borde)
        pdf
          .lineWidth(0.2 * MM)
          .strokeColor(BORDE)
          .rect(x * MM, y * MM, w * MM, h * MM)
          .stroke();
      const yy = y + Math.max(0, (h - alto(t, w)) / 2);
      pdf.fillColor('black').text(textoPdf(t), (x + 1) * MM, yy * MM, {
        width: (w - 2) * MM,
        align,
        lineBreak: false,
      });
    };

    /** Header(): nombre, correo, web y teléfono de la empresa; el logo arriba a la derecha. */
    const encabezado = (): number => {
      if (empresa.logo) {
        try {
          // openImage existe en pdfkit pero @types/pdfkit no lo declara.
          const img = (
            pdf as unknown as { openImage(b: Buffer): { width: number; height: number } }
          ).openImage(empresa.logo);
          const w = 25;
          const h = Math.min((w * img.height) / img.width, 20);
          pdf.image(img as never, (anchoPagina - w - 10) * MM, 5 * MM, {
            fit: [w * MM, h * MM],
          });
        } catch {
          /* logo ilegible: sin logo */
        }
      }
      let y = 10;
      fuente(true, 13);
      celda(empresa.nombre || 'EMPRESA', 25, y, 120, 8, 'left', false);
      y += 8;
      fuente(false, 10);
      for (const l of [empresa.email, empresa.web, empresa.telefono]) {
        if (!l) continue;
        celda(l, 25, y, 120, 5, 'left', false);
        y += 5;
      }
      y += 1;
      pdf
        .lineWidth(0.3 * MM)
        .strokeColor('black')
        .moveTo(IZQ * MM, y * MM)
        .lineTo((IZQ + ANCHO) * MM, y * MM)
        .stroke();
      return y + 2;
    };

    let y = Math.max(24, encabezado());
    /** Salta de hoja si lo que sigue (h mm) no cabe. */
    const espacio = (h: number) => {
      if (y + h <= finCuerpo) return;
      pdf.addPage({ size: 'A4', margin: 0 });
      y = Math.max(24, encabezado());
    };
    const fila = (etiqueta: string, valor: string, negrita: boolean) => {
      espacio(5);
      fuente(negrita, negrita ? 10 : 9);
      celda(etiqueta, CAJA_X, y, COL, 5, 'left');
      fuente(false, 9);
      celda(valor, CAJA_X + COL, y, COL, 5, 'right');
      y += 5;
    };

    fuente(true, 12);
    celda('DESPRENDIBLE DE PAGO', IZQ, y, ANCHO, 10, 'center', false);
    y += 10;
    fuente(true, 10);
    ['Empleado', 'Cédula', 'Periodo de pago'].forEach((t, i) =>
      celda(t, IZQ + i * COL, y, COL, 7, 'center'),
    );
    y += 7;
    fuente(false, 9);
    [c.empleado, c.cedula, c.periodo].forEach((t, i) =>
      celda(t, IZQ + i * COL, y, COL, 10, 'center'),
    );
    y += 10;
    fuente(true, 10);
    celda('RESUMEN DE PAGO', IZQ, y, ANCHO, 10, 'center');
    y += 13;

    fuente(true, 10);
    celda('DEVENGADO', CAJA_X, y, COL * 2, 7, 'center');
    y += 7;
    for (const [etiqueta, valor] of c.devengado) fila(etiqueta, valor, true);
    y += 3;

    espacio(12);
    fuente(true, 10);
    celda('DEDUCCIONES', CAJA_X, y, COL * 2, 7, 'center');
    y += 7;
    celda('Concepto', CAJA_X, y, COL, 5, 'left');
    celda('Valor', CAJA_X + COL, y, COL, 5, 'right');
    y += 5;
    for (const [etiqueta, valor] of c.deducciones) fila(etiqueta, valor, false);
    fila('Total deducciones', c.totalDeducciones, true);
    if (c.interesesCesantias !== null) fila('Interés de cesantías', c.interesesCesantias, true);
    y += 3;

    espacio(5);
    fuente(true, 10);
    celda('TOTAL NETO A PAGAR', IZQ, y, ANCHO / 2, 5, 'left');
    fuente(false, 9);
    celda(c.totalNeto, IZQ + ANCHO / 2, y, ANCHO / 2, 5, 'right');
    y += 5;

    if (c.observaciones) {
      y += 3;
      fuente(false, 9);
      const h = alto(c.observaciones, ANCHO) + 2;
      espacio(5 + h);
      fuente(true, 9);
      celda('Observaciones:', IZQ, y, ANCHO, 5, 'left', false);
      y += 5;
      fuente(false, 9);
      pdf
        .lineWidth(0.2 * MM)
        .strokeColor(BORDE)
        .rect(IZQ * MM, y * MM, ANCHO * MM, h * MM)
        .stroke();
      pdf.fillColor('black').text(textoPdf(c.observaciones), (IZQ + 1) * MM, (y + 1) * MM, {
        width: (ANCHO - 2) * MM,
      });
      y += h;
    }

    // Firmas
    y += 10;
    espacio(30);
    y += 10;
    fuente(false, 9);
    const firmas: Array<[string, string]> = [
      ['____________________________________', '____________________________________'],
      [' Firma del empleado', ' Firma del empleador'],
      [' CC:', ' CC:'],
      [' NOMBRE:', ' NOMBRE:'],
    ];
    for (const [a, b] of firmas) {
      celda(a, IZQ, y, ANCHO / 2, 5, 'left', false);
      celda(b, IZQ + ANCHO / 2, y, ANCHO / 2, 5, 'left', false);
      y += 5;
    }

    // Footer(): línea y "Página x/y" en cada hoja.
    const rango = pdf.bufferedPageRange();
    for (let p = 0; p < rango.count; p++) {
      pdf.switchToPage(rango.start + p);
      const yPie = altoPagina - 15;
      pdf
        .lineWidth(0.2 * MM)
        .strokeColor('black')
        .moveTo(IZQ * MM, yPie * MM)
        .lineTo((IZQ + ANCHO) * MM, yPie * MM)
        .stroke();
      fuente(false, 8);
      celda(`Página ${p + 1}/${rango.count}`, IZQ, yPie + 1, ANCHO, 5, 'right', false);
    }
    pdf.end();
  });
}
