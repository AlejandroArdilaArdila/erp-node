import { LienzoTcpdf, type PapelTcpdf } from '@erp/dolibarr';
import { phpNumberFormat, phpNumeroEnLetras } from '@erp/shared';
import {
  type FilaAsientoPdf,
  htmlObservacion,
  medidaLogo,
  tablaAsientosPdf,
} from './nota-contable-pdf.js';

/** Recibo de caja (dowloadPdf tipo 2) o comprobante de egreso (tipo 1) de integros. */
export type TipoComprobantePdf = 'recibo' | 'egreso';

export interface DatosComprobantePdf {
  ref: string;
  /** fecha_recibido, 'AAAA-MM-DD'. */
  fecha: string;
  /** amount del documento (texto decimal). */
  valor: string;
  observacion: string | null;
  tercero: {
    nombre: string;
    nit: string;
    telefono: string;
    direccion: string;
    /** Ciudad de c_ciudades_fe por el código postal del tercero. */
    ciudad: string;
  };
  /** Nombre de la cuenta (bank_account.label) de cada medio de pago, en orden. */
  mediosPago: string[];
  movimientos: FilaAsientoPdf[];
  empresa: {
    nombre: string;
    nit: string;
    direccion: string;
    departamento: string;
    pais: string;
  };
}

export interface OpcionesComprobantePdf {
  papel: PapelTcpdf;
  copias: 1 | 2;
  mostrarCuenta: boolean;
  mostrarDetalle: boolean;
  logo: { ancho: number; alto: number } | null;
}

const pesos = (v: string) => `$ ${phpNumberFormat(Number(v), 0, '.', ',')}`;

/**
 * Maqueta el PDF como Documentos::descargarDocumento (tipos 1 y 2) de integros: cabecera de la
 * empresa con el logo, «Recibo No» / «Comprobante No» y la ref, los datos del tercero y la fecha,
 * el valor en letras y en números, las formas de pago, la tabla del asiento, las observaciones y las
 * firmas. Con 2 copias, la segunda va debajo de la primera separada por una línea.
 */
export function maquetarComprobante(
  tipo: TipoComprobantePdf,
  d: DatosComprobantePdf,
  op: OpcionesComprobantePdf,
): LienzoTcpdf {
  const pdf = new LienzoTcpdf(op.papel);
  const egreso = tipo === 'egreso';
  for (let b = 1; b <= op.copias; b++) {
    let lugarImagen = 4;
    let lugarEmpresa = 8;
    let lugarNit = 12;
    let lugarDireccion = 16;
    let lugarCiudad = 20;
    let lugarRecibo = 18;
    let y = 30;
    if (b > 1) {
      const base = pdf.y;
      lugarImagen = base + 29;
      lugarEmpresa = base + 27;
      lugarNit = base + 31;
      lugarDireccion = base + 35;
      lugarCiudad = base + 39;
      lugarRecibo = base + 37;
      y = base + 49;
      pdf.setY(lugarImagen - 8);
      pdf.cell(0, 0, '', 'T', 1, 'L');
    }
    if (op.logo) {
      const m = medidaLogo(op.logo, 40, 22);
      pdf.imagen(30, lugarImagen, m.w, m.h);
    }
    pdf.setFont('helvetica', 9.7);
    for (const [yy, t] of [
      [lugarEmpresa, d.empresa.nombre],
      [lugarNit, `NIT ${d.empresa.nit}`],
      [lugarDireccion, d.empresa.direccion],
      [lugarCiudad, `${d.empresa.departamento} - ${d.empresa.pais}`],
    ] as const) {
      pdf.setY(yy);
      pdf.cell(185, 0, t, 0, 0, 'C');
    }

    pdf.setY(lugarRecibo);
    pdf.cell(195, 0, egreso ? 'Comprobante No' : 'Recibo No', 0, 0, 'R');
    pdf.setY(lugarRecibo + 4);
    pdf.cell(195, 0, d.ref, 0, 0, 'R');

    pdf.setY(y);
    pdf.setFont('helvetica', 8);
    pdf.colorRelleno = [230, 230, 230];
    pdf.cell(22, 0, egreso ? 'Pagamos a' : 'Recibimos de', 1, 0, 'L', true);
    pdf.cell(100, 0, d.tercero.nombre, 1, 0, 'L');
    pdf.setXY(155, y);
    pdf.cell(50, 0, 'Fecha recibo', 1, 0, 'C', true);

    y += 3.6;
    pdf.setY(y);
    pdf.cell(22, 0, 'NIT', 1, 0, 'L', true);
    pdf.cell(26, 0, d.tercero.nit, 1, 0, 'L');
    pdf.cell(15, 0, 'Teléfono', 1, 0, 'L', true);
    pdf.cell(22, 0, d.tercero.telefono, 1, 0, 'L');
    pdf.cell(12, 0, 'Ciudad', 1, 0, 'L', true);
    pdf.cell(25, 0, d.tercero.ciudad, 1, 0, 'L');
    pdf.setXY(155, y);
    pdf.cell(50, 5, d.fecha, 1, 0, 'C');

    y += 3.6;
    pdf.setY(y);
    pdf.cell(22, 0, 'Dirección', 1, 0, 'L', true);
    pdf.cell(100, 0, d.tercero.direccion, 1, 0, 'L');

    y += egreso ? 8 : 7;
    pdf.setY(y);
    pdf.setFont('helveticaB', 9);
    pdf.colorRelleno = [220, 235, 250];
    pdf.cell(24, 0, 'Valor de', 1, 0, 'L', true);
    pdf.cell(146, 0, phpNumeroEnLetras(d.valor), 1, 0, 'L', true);
    pdf.cell(25, 0, pesos(d.valor), 1, 0, 'R', true);
    pdf.setFont('helvetica', 8);

    y += 8;
    pdf.setY(y);
    pdf.colorRelleno = [230, 230, 230];
    pdf.cell(60, 6, 'Forma de pago', 1, 0, 'C', true);
    pdf.ln();
    let yFinal = pdf.y;
    for (const medio of d.mediosPago) {
      const x = pdf.x;
      const yMedio = pdf.y;
      pdf.rect(x, yMedio, 60, 5);
      pdf.multiCellArriba(60, 5, medio, 'L', x, yMedio);
      if (pdf.y - yMedio < 5) pdf.setY(yMedio + 5);
      yFinal = Math.max(yFinal, pdf.y);
    }
    y = yFinal + (egreso ? 6 : 2);
    pdf.setY(y);
    y = tablaAsientosPdf(pdf, d.movimientos, op, egreso ? y : y + 5, null);

    pdf.setFont('helvetica', 8);
    y += 5;
    pdf.setY(y);
    pdf.celdaHtml(195, htmlObservacion(d.observacion));

    const yFirmas = pdf.y + 10;
    pdf.setXY(35, yFirmas);
    pdf.cell(50, 5, 'Firma Elaborado', 'T', 0, 'C');
    pdf.setXY(134, yFirmas);
    pdf.cell(50, 5, 'Firma Recibido', 'T', 0, 'C');
  }
  return pdf;
}
