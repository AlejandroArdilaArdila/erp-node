import { phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import type { FilaDesprendible, NovedadDesprendible } from './documentos-nomina.repositorio.js';

export interface EmpresaPdf {
  nombre: string;
  nit: string;
  logo: Buffer | null;
}

const BORDE = '#d6cfcd';
const TEXTO = '#222222';
const GRIS = '#666666';

/** price() de Dolibarr: miles con punto, sin decimales si son cero. */
export function pesos(v: string | number): string {
  const n = Number(v) || 0;
  return phpNumberFormat(n, Number.isInteger(n) ? 0 : 2, ',', '.');
}
const fecha = (iso: string) =>
  iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '';
const fechaBarra = (iso: string) =>
  iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';

/** "Novedades del periodo: Incapacidad (Origen Común): 3 días (01/04/2026 - 03/04/2026) | …." */
export function observacionesNovedades(novedades: NovedadDesprendible[]): string {
  const lineas = novedades.map((n) => {
    const dias = `${n.dias} ${n.dias === 1 ? 'día' : 'días'} (${fechaBarra(n.desde)} - ${fechaBarra(n.hasta)})`;
    if (n.tipo === 'incapacidad') {
      return `Incapacidad (${n.detalle === '1' ? 'Origen Común' : 'Origen Laboral'}): ${dias}`;
    }
    const tipo = n.detalle || (n.tipo === 'licencia' ? 'Licencia' : 'Inasistencia');
    return `${tipo}: ${dias}`;
  });
  return lineas.length ? `Novedades del periodo: ${lineas.join(' | ')}.` : '';
}

/**
 * Desprendible de pago de un empleado en PDF A4 (PdfGenerator::writeFilePayroll de custom/nomina):
 * empleado, cédula y período; devengado; deducciones; neto; observaciones de novedades y firmas.
 *
 * Corrige Dolibarr: el "Salario Básico Mensual" era el salario de hoy del usuario (no el de la
 * nómina) y los intereses de cesantías solo salían en la segunda quincena de enero por una
 * comparación que siempre era verdadera; aquí, el básico guardado y los intereses de la fila.
 */
export function desprendiblePdf(
  f: FilaDesprendible,
  empresa: EmpresaPdf,
  observaciones: string,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const margen = mm(15);
    const nombre = `${f.nombres} ${f.apellidos}`.trim();
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: margen, bottom: margen, left: margen, right: margen },
      info: {
        Title: textoPdf(`Desprendible de pago - ${nombre}`),
        Author: textoPdf(empresa.nombre),
        Creator: 'Integros',
      },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const izq = margen;
    const ancho = pdf.page.width - 2 * margen;
    let y = margen;

    // Encabezado de la empresa.
    if (empresa.logo) {
      try {
        pdf.image(empresa.logo, izq, y, { fit: [mm(30), mm(14)] });
      } catch {
        // Logo ilegible: sin logo.
      }
    }
    pdf.font('Helvetica-Bold').fontSize(11).fillColor(TEXTO);
    pdf.text(textoPdf(empresa.nombre), izq, y, { width: ancho, align: 'right' });
    pdf.font('Helvetica').fontSize(9).fillColor(GRIS);
    if (empresa.nit)
      pdf.text(textoPdf(`NIT ${empresa.nit}`), izq, y + 14, { width: ancho, align: 'right' });
    y += mm(18);

    pdf.font('Helvetica-Bold').fontSize(12).fillColor(TEXTO);
    pdf.text('DESPRENDIBLE DE PAGO', izq, y, { width: ancho, align: 'center' });
    y += mm(9);

    /** Celdas de una fila con borde; cada una [texto, ancho, alineación, negrita]. */
    const fila = (
      celdas: Array<[string, number, 'left' | 'right' | 'center', boolean?]>,
      x0: number,
      alto: number,
      tamano = 9,
    ) => {
      let x = x0;
      for (const [txt, w, alinea, negrita] of celdas) {
        pdf.lineWidth(0.5).strokeColor(BORDE).rect(x, y, w, alto).stroke();
        pdf
          .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(tamano)
          .fillColor(TEXTO);
        const t = textoPdf(txt);
        const alt = pdf.heightOfString(t, { width: w - 6 });
        pdf.text(t, x + 3, y + Math.max(1.5, (alto - alt) / 2), { width: w - 6, align: alinea });
        x += w;
      }
      y += alto;
    };

    const tercio = ancho / 3;
    fila(
      [
        ['Empleado', tercio, 'center', true],
        ['Cédula', tercio, 'center', true],
        ['Periodo de pago', tercio, 'center', true],
      ],
      izq,
      mm(7),
      10,
    );
    fila(
      [
        [nombre, tercio, 'center'],
        [f.cedula, tercio, 'center'],
        [`${fecha(f.inicio)}  A  ${fecha(f.fin)}`, tercio, 'center'],
      ],
      izq,
      mm(10),
    );
    fila([['RESUMEN DE PAGO', ancho, 'center', true]], izq, mm(10), 10);
    y += mm(3);

    // Tabla central de dos columnas (como SetX(45) en Dolibarr).
    const anchoTabla = mm(120);
    const x0 = izq + (ancho - anchoTabla) / 2;
    const mitad = anchoTabla / 2;
    const titulo = (txt: string) => fila([[txt, anchoTabla, 'center', true]], x0, mm(7), 10);
    const linea = (etiqueta: string, valor: string, negrita = true) =>
      fila(
        [
          [etiqueta, mitad, 'left', negrita],
          [valor, mitad, 'right'],
        ],
        x0,
        mm(5.5),
      );

    titulo('DEVENGADO');
    linea('Salario Básico Mensual', pesos(f.basico));
    linea('Días Trabajados', String(Number(f.diasTrabajados)));
    if (f.diasVacacionesCal > 0) {
      linea('Vacaciones', `${f.diasVacacionesCal} (${f.diasVacaciones} hábiles)`);
      if (f.diasDescansoVacaciones > 0) {
        linea('Descanso remunerado en vacaciones', String(f.diasDescansoVacaciones));
      }
    }
    linea('Salario devengado', pesos(f.salarioDevengado));
    linea('Horas Extras Total', pesos(f.horasExtras));
    linea('Bonificaciones', pesos(f.bono));
    linea('Bonificación ocasional', pesos(f.bonoOcasional));
    linea('Subsidio de transporte', pesos(f.auxilioTransporte));
    if (Number(f.interesesCesantias) > 0)
      linea('Intereses de cesantías', pesos(f.interesesCesantias));
    linea('Total devengado', pesos(f.totalDevengado));
    y += mm(3);

    titulo('DEDUCCIONES');
    fila(
      [
        ['Concepto', mitad, 'left', true],
        ['Valor', mitad, 'right', true],
      ],
      x0,
      mm(5.5),
    );
    const deduccion = (etiqueta: string, valor: string) =>
      linea(etiqueta, `$ ${pesos(valor)}`, false);
    deduccion('Salud', f.salud);
    deduccion('Pensión', f.pension);
    deduccion('Fondo de solidaridad pensional', f.fondoSolidaridad);
    deduccion('Retención en la fuente', f.retencion);
    deduccion('Otras deducciones', f.otrasDeducciones);
    for (const [etiqueta, valor] of [
      ['Libranzas', f.libranzas],
      ['Deducción ocasional', f.deduccionOcasional],
      ['Sanciones', f.sanciones],
      ['Anticipos descontados', f.anticipos],
    ] as const) {
      if (Number(valor) > 0) deduccion(etiqueta, valor);
    }
    linea('Total deducciones', `$ ${pesos(f.totalDeducido)}`);
    y += mm(3);

    fila(
      [
        ['TOTAL NETO A PAGAR', ancho / 2, 'left', true],
        [pesos(f.totalNeto), ancho / 2, 'right', true],
      ],
      izq,
      mm(6),
      10,
    );

    if (observaciones) {
      y += mm(3);
      pdf.font('Helvetica-Bold').fontSize(9).fillColor(TEXTO).text('Observaciones:', izq, y);
      y += mm(5);
      const t = textoPdf(observaciones);
      const alto =
        pdf
          .font('Helvetica')
          .fontSize(9)
          .heightOfString(t, { width: ancho - 6 }) + 6;
      pdf.lineWidth(0.5).strokeColor(BORDE).rect(izq, y, ancho, alto).stroke();
      pdf.text(t, izq + 3, y + 3, { width: ancho - 6 });
      y += alto;
    }

    // Firmas.
    y += mm(18);
    const firma = (x: number, quien: string) => {
      pdf
        .lineWidth(0.5)
        .strokeColor(TEXTO)
        .moveTo(x, y)
        .lineTo(x + mm(70), y)
        .stroke();
      pdf.font('Helvetica').fontSize(9).fillColor(TEXTO);
      pdf
        .text(quien, x, y + 3)
        .text('CC:', x, y + 15)
        .text('NOMBRE:', x, y + 27);
    };
    firma(izq, 'Firma del empleado');
    firma(izq + ancho / 2, 'Firma del empleador');

    pdf.end();
  });
}
