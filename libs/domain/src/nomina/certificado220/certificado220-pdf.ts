import { phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import { CERO } from '../prestaciones/redondeo.js';
import type { Casillas } from './certificado220.js';

/** Datos del formulario ya calculados (y ajustados en pantalla). */
export interface DatosCertificadoPdf {
  anio: number;
  numeroFormulario: string;
  retenedor: { nit: string; dv: string; razon_social: string };
  trabajador: {
    tipo_documento: string;
    documento: string;
    primer_apellido: string;
    segundo_apellido: string;
    primer_nombre: string;
    otros_nombres: string;
  };
  periodo: {
    desde: string;
    hasta: string;
    fecha_expedicion: string;
    lugar: string;
    cod_dpto: string;
    cod_ciudad: string;
  };
  casillas: Casillas;
}

export const CONCEPTOS_INGRESOS: Array<[number, string]> = [
  [36, 'Pagos por salarios'],
  [
    37,
    'Pagos realizados con bonos electrónicos o de papel de servicio, cheques, tarjetas, vales, etc.',
  ],
  [38, 'Valor del exceso de los pagos por alimentación mayores a 41 UVT, art. 387-1 E.T.'],
  [39, 'Pagos por honorarios'],
  [40, 'Pagos por servicios'],
  [41, 'Pagos por comisiones'],
  [42, 'Pagos por prestaciones sociales'],
  [43, 'Pagos por viáticos'],
  [44, 'Pagos por gastos de representación'],
  [45, 'Pagos por compensaciones por el trabajo asociado cooperativo'],
  [46, 'Otros pagos'],
  [47, 'Auxilio de cesantía e intereses efectivamente pagados al empleado'],
  [
    48,
    'Auxilio de cesantía reconocido a trabajadores del régimen tradicional del CST, contenido en el Capítulo VII, Título VIII Parte Primera',
  ],
  [49, 'Auxilio de cesantía consignado al fondo de cesantías'],
  [50, 'Pensiones de jubilación, vejez o invalidez'],
  [
    51,
    'Apoyos económicos educativos financiados con recursos públicos, no reembolsables o condonados',
  ],
];

export const CONCEPTOS_APORTES: Array<[number, string]> = [
  [53, 'Aportes obligatorios por salud a cargo del trabajador'],
  [54, 'Aportes obligatorios a fondos de pensiones y solidaridad pensional a cargo del trabajador'],
  [55, 'Cotizaciones voluntarias al régimen de ahorro individual con solidaridad - RAIS'],
  [56, 'Aportes voluntarios a fondos de pensiones'],
  [57, 'Aportes a cuentas AFC'],
  [58, 'Aportes a cuentas AVC'],
  [59, 'Ingreso laboral promedio de los últimos seis meses anteriores (numeral 4 art. 206 E.T.)'],
  [60, 'Valor de la retención en la fuente por ingresos laborales y de pensiones'],
];

const OTROS: Array<[number, number, string]> = [
  [61, 68, 'Arrendamientos'],
  [62, 69, 'Honorarios, comisiones y servicios'],
  [63, 70, 'Intereses y rendimientos financieros'],
  [64, 71, 'Enajenación de activos fijos'],
  [65, 72, 'Loterías, rifas, apuestas y similares'],
  [66, 73, 'Otros'],
  [67, 74, 'Totales: (Valor recibido: Sume 61 a 66), (Valor retenido: Sume 68 a 73)'],
];

const GRIS = '#e6e6e6';
const AZUL = '#1f4e79';
const BORDE = '#000000';
const TEXTO = '#000000';
const ETIQUETA = '#333333';

type Alinea = 'left' | 'right' | 'center';
interface Celda {
  /** Fracción del ancho (0–1). */
  w: number;
  txt?: string;
  /** Etiqueta pequeña arriba del valor (casillas del encabezado). */
  etq?: string;
  alinea?: Alinea;
  negrita?: boolean;
  fondo?: string;
  color?: string;
  tamano?: number;
}

/**
 * Formulario 220 en PDF carta (Certificado220::generarPdf de custom/nomina, que lo armaba con
 * TCPDF y HTML): encabezado DIAN, retenedor, empleado, período, ingresos 36–52, aportes 53–60,
 * datos a cargo del trabajador 61–75, bienes, dependiente y la certificación final.
 */
export function certificado220Pdf(d: DatosCertificadoPdf): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const pdf = new PDFDocument({
      size: 'LETTER',
      margins: { top: mm(6), bottom: mm(6), left: mm(10), right: mm(10) },
      info: {
        Title: `Certificado 220 - ${d.anio}`,
        Author: textoPdf(d.retenedor.razon_social),
        Creator: 'Integros',
      },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const izq = mm(10);
    const ancho = pdf.page.width - 2 * izq;
    const pad = 1.2;
    let y = mm(6);
    const valor = (n: number) =>
      phpNumberFormat(d.casillas.get(n)?.aNumero() ?? CERO.aNumero(), 0, ',', '.');

    /** Alto que necesita una celda. */
    const altoCelda = (c: Celda) => {
      const w = c.w * ancho - 2 * pad;
      let h = 0;
      if (c.etq !== undefined) {
        pdf.font('Helvetica').fontSize(6.5);
        h += pdf.heightOfString(textoPdf(c.etq), { width: w });
      }
      if (c.txt) {
        pdf.font(c.negrita || c.etq !== undefined ? 'Helvetica-Bold' : 'Helvetica');
        pdf.fontSize(c.tamano ?? (c.etq !== undefined ? 8 : 7));
        h += pdf.heightOfString(textoPdf(c.txt), { width: w });
      } else if (c.etq !== undefined) h += 9;
      return h + 2 * pad;
    };

    /** Fila de celdas con borde; el alto es el de la celda más alta (o `minimo`). */
    const fila = (celdas: Celda[], minimo = 0) => {
      const alto = Math.max(minimo, ...celdas.map(altoCelda));
      if (y + alto > pdf.page.height - mm(6)) {
        pdf.addPage();
        y = mm(6);
      }
      let x = izq;
      for (const c of celdas) {
        const w = c.w * ancho;
        if (c.fondo) pdf.rect(x, y, w, alto).fill(c.fondo);
        pdf.lineWidth(0.5).strokeColor(BORDE).rect(x, y, w, alto).stroke();
        let ty = y + pad;
        if (c.etq !== undefined) {
          pdf.font('Helvetica').fontSize(6.5).fillColor(ETIQUETA);
          const t = textoPdf(c.etq);
          pdf.text(t, x + pad, ty, { width: w - 2 * pad });
          ty += pdf.heightOfString(t, { width: w - 2 * pad });
        }
        if (c.txt) {
          const t = textoPdf(c.txt);
          pdf
            .font(c.negrita || c.etq !== undefined ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(c.tamano ?? (c.etq !== undefined ? 8 : 7))
            .fillColor(c.color ?? TEXTO);
          if (c.etq === undefined) {
            const h = pdf.heightOfString(t, { width: w - 2 * pad });
            ty = y + Math.max(pad, (alto - h) / 2);
          }
          pdf.text(t, x + pad, ty, { width: w - 2 * pad, align: c.alinea ?? 'left' });
        }
        x += w;
      }
      y += alto;
    };

    /** Fila "concepto | número de casilla | valor". */
    const filaValor = (n: number, txt: string, negrita = false) =>
      fila([
        { w: 0.8, txt, negrita },
        { w: 0.05, txt: String(n), alinea: 'center', fondo: GRIS, negrita },
        { w: 0.15, txt: valor(n), alinea: 'right', negrita },
      ]);
    const titulo = (celdas: Celda[]) =>
      fila(celdas.map((c) => ({ fondo: GRIS, negrita: true, ...c })));
    const fechaGuion = (f: string) => f.slice(0, 10);

    // Encabezado.
    fila([
      { w: 0.18, txt: 'DIAN', alinea: 'center', negrita: true, color: AZUL, tamano: 13 },
      {
        w: 0.64,
        txt: `Certificado de ingresos y retenciones por rentas de trabajo y de pensiones\nAño gravable ${d.anio}`,
        alinea: 'center',
        negrita: true,
        tamano: 8.5,
      },
      { w: 0.18, txt: '220', alinea: 'center', negrita: true, tamano: 16 },
    ]);
    fila([
      {
        w: 0.7,
        txt: 'Antes de diligenciar este formulario lea cuidadosamente las instrucciones',
        color: ETIQUETA,
        tamano: 6.5,
      },
      { w: 0.3, etq: '4. Número de formulario', txt: d.numeroFormulario },
    ]);

    // Retenedor y empleado: franja azul a la izquierda (8 % del ancho) que ocupa sus filas.
    const wLado = 0.08 * ancho;
    const lado = (txt: string, filas: () => void) => {
      const y0 = y;
      filas();
      const h = y - y0;
      pdf.rect(izq, y0, wLado, h).fill(AZUL);
      pdf.lineWidth(0.5).strokeColor(BORDE).rect(izq, y0, wLado, h).stroke();
      pdf.font('Helvetica-Bold').fontSize(6.5).fillColor('#ffffff');
      const th = pdf.heightOfString(txt, { width: wLado - 2 * pad });
      pdf.text(txt, izq + pad, y0 + (h - th) / 2, { width: wLado - 2 * pad, align: 'center' });
    };
    const filaLado = (celdas: Celda[]) => {
      // Las fracciones son del ancho total, como en el HTML de TCPDF.
      const alto = Math.max(...celdas.map(altoCelda));
      let x = izq + wLado;
      for (const c of celdas) {
        const w = c.w * ancho;
        pdf.lineWidth(0.5).strokeColor(BORDE).rect(x, y, w, alto).stroke();
        let ty = y + pad;
        if (c.etq !== undefined) {
          pdf.font('Helvetica').fontSize(6.5).fillColor(ETIQUETA);
          const t = textoPdf(c.etq);
          pdf.text(t, x + pad, ty, { width: w - 2 * pad });
          ty += pdf.heightOfString(t, { width: w - 2 * pad });
        }
        if (c.txt) {
          pdf.font('Helvetica-Bold').fontSize(8).fillColor(TEXTO);
          pdf.text(textoPdf(c.txt), x + pad, ty, { width: w - 2 * pad });
        }
        x += w;
      }
      y += alto;
    };

    const r = d.retenedor;
    lado('Retenedor', () => {
      filaLado([
        { w: 0.24, etq: '5. Número de Identificación Tributaria (NIT)', txt: r.nit },
        { w: 0.04, etq: '6. DV.', txt: r.dv },
        { w: 0.16, etq: '7. Primer apellido' },
        { w: 0.16, etq: '8. Segundo apellido' },
        { w: 0.16, etq: '9. Primer nombre' },
        { w: 0.16, etq: '10. Otros nombres' },
      ]);
      filaLado([{ w: 0.92, etq: '11. Razón social', txt: r.razon_social }]);
    });

    const e = d.trabajador;
    lado('Empleado', () => {
      filaLado([
        { w: 0.08, etq: '24. Tipo de documento', txt: e.tipo_documento },
        { w: 0.16, etq: '25. Número de Identificación', txt: e.documento },
        { w: 0.17, etq: '26. Primer apellido', txt: e.primer_apellido },
        { w: 0.17, etq: '27. Segundo apellido', txt: e.segundo_apellido },
        { w: 0.17, etq: '28. Primer nombre', txt: e.primer_nombre },
        { w: 0.17, etq: '29. Otros nombres', txt: e.otros_nombres },
      ]);
    });

    const p = d.periodo;
    fila([
      {
        w: 0.34,
        etq: 'Período de la certificación',
        txt: `30. DE: ${fechaGuion(p.desde)}   31. A: ${fechaGuion(p.hasta)}`,
      },
      { w: 0.16, etq: '32. Fecha de expedición', txt: fechaGuion(p.fecha_expedicion) },
      { w: 0.28, etq: '33. Lugar donde se practicó la retención', txt: p.lugar },
      { w: 0.1, etq: '34. Cód. Dpto.', txt: p.cod_dpto },
      { w: 0.12, etq: '35. Cód. Ciudad/Municipio', txt: p.cod_ciudad },
    ]);

    titulo([
      { w: 0.85, txt: 'Concepto de los ingresos' },
      { w: 0.15, txt: 'Valor', alinea: 'center' },
    ]);
    for (const [n, txt] of CONCEPTOS_INGRESOS) filaValor(n, txt);
    filaValor(52, 'Total de ingresos brutos (Sume 36 a 51)', true);

    titulo([
      { w: 0.85, txt: 'Concepto de los aportes' },
      { w: 0.15, txt: 'Valor', alinea: 'center' },
    ]);
    for (const [n, txt] of CONCEPTOS_APORTES) filaValor(n, txt, n === 60);
    fila([{ w: 1, etq: 'Nombre del pagador o agente retenedor', txt: r.razon_social }]);

    fila([
      {
        w: 1,
        txt: 'Datos a cargo del trabajador o pensionado',
        alinea: 'center',
        negrita: true,
        fondo: AZUL,
        color: '#ffffff',
      },
    ]);
    titulo([
      { w: 0.6, txt: 'Concepto de otros ingresos' },
      { w: 0.2, txt: 'Valor recibido', alinea: 'center' },
      { w: 0.2, txt: 'Valor retenido', alinea: 'center' },
    ]);
    for (const [a, b, txt] of OTROS) {
      const negrita = a === 67;
      fila([
        { w: 0.6, txt, negrita },
        { w: 0.05, txt: String(a), alinea: 'center', fondo: GRIS, negrita },
        { w: 0.15, txt: valor(a), alinea: 'right', negrita },
        { w: 0.05, txt: String(b), alinea: 'center', fondo: GRIS, negrita },
        { w: 0.15, txt: valor(b), alinea: 'right', negrita },
      ]);
    }
    filaValor(75, `Total retenciones año gravable ${d.anio} (Sume 60 + 74)`, true);
    titulo([
      { w: 0.06, txt: 'Ítem', alinea: 'center' },
      { w: 0.74, txt: '76. Identificación de los bienes poseídos' },
      { w: 0.2, txt: '77. Valor patrimonial', alinea: 'center' },
    ]);
    for (let i = 1; i <= 3; i++) {
      fila([{ w: 0.06, txt: String(i), alinea: 'center' }, { w: 0.74 }, { w: 0.2 }], 10);
    }
    fila([
      { w: 0.8, txt: `Deudas vigentes a 31 de diciembre de ${d.anio}` },
      { w: 0.05, txt: '78', alinea: 'center', fondo: GRIS },
      { w: 0.15 },
    ]);
    titulo([
      {
        w: 1,
        txt: 'Identificación del dependiente económico de acuerdo al parágrafo 2 del artículo 387 del Estatuto Tributario',
      },
    ]);
    fila([
      { w: 0.15, etq: '79. Tipo documento' },
      { w: 0.2, etq: '80. No. Documento' },
      { w: 0.45, etq: '81. Apellidos y Nombres' },
      { w: 0.2, etq: '82. Parentesco' },
    ]);
    fila([
      {
        w: 0.65,
        tamano: 6.5,
        txt:
          `Certifico que durante el año gravable ${d.anio}:\n` +
          '1. Mi patrimonio bruto no excedió de 4.500 UVT.\n' +
          '2. Mis ingresos brutos fueron inferiores a 1.400 UVT.\n' +
          '3. No fui responsable del impuesto sobre las ventas a 31 de diciembre del año gravable.\n' +
          '4. Mis consumos mediante tarjeta de crédito no excedieron la suma de 1.400 UVT.\n' +
          '5. Que el total de mis compras y consumos no superó la suma de 1.400 UVT.\n' +
          '6. Que el valor total de mis consignaciones bancarias, depósitos o inversiones financieras no excedió los 1.400 UVT.\n' +
          'Por lo tanto, manifiesto que no estoy obligado a presentar declaración de renta y complementario por el año gravable.',
      },
      {
        w: 0.35,
        txt: '\n\n\n______________________________\nFirma del Trabajador o Pensionado',
        alinea: 'center',
      },
    ]);
    fila([
      {
        w: 1,
        tamano: 6,
        txt: 'Nota: este certificado sustituye para todos los efectos legales la declaración de Renta y Complementario para el trabajador o pensionado que cumpla con lo establecido en el artículo 1.6.1.13.2.7. del Decreto 1625 de 2016 Único reglamentario en materia tributaria. Para aquellos trabajadores independientes contribuyentes del impuesto unificado deberán presentar la declaración anual consolidada del Régimen Simple de Tributación (SIMPLE).',
      },
    ]);
    pdf.end();
  });
}
