import { phpNumberFormat } from '@erp/shared';
import PDFDocument from 'pdfkit';

export interface DatosPdfPreorden {
  ref: string;
  referenciaPedido: string | null;
  empresa: {
    nombre: string;
    direccion: string;
    telefono: string;
    correo: string;
    web: string;
  };
  cliente: { nombre: string; direccion: string; telefono: string; correo: string };
  lineas: { descripcion: string; iva: number; precio: number; cantidad: number; total: number }[];
  etiquetaIva: string;
  totalSinIva: number;
  totalIva: number;
  total: number;
}

const fmt = (v: number) => phpNumberFormat(v, 2, ',', '.');

/**
 * Cantidad con sus decimales (hasta 3, sin ceros a la derecha): 3 → "3",
 * 2.5 → "2,5". Corrige apipos (B28): `number_format($qty, 0)` mostraba 2,5 como "3".
 */
export function cantidadConDecimales(v: number): string {
  return phpNumberFormat(v, 3, ',', '.').replace(/,?0+$/, '');
}
const AZUL = '#1F3B4D';
const VERDE = '#3BBFA8';

/**
 * PDF A4 de la preorden con el mismo contenido y orden que el HTML de
 * PreordenService::htmlPdfPreorden (apipos, dompdf): título, referencia del
 * pedido, cajas De/A, líneas y totales.
 */
export function dibujarPdfPreorden(d: DatosPdfPreorden): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const pdf = new PDFDocument({ size: 'A4', margin: mm(12) });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);
    const izq = mm(12);
    const ancho = pdf.page.width - mm(24);
    const limite = () => pdf.page.height - mm(12);
    let y = mm(12);

    pdf.rect(izq, y, ancho, 22).fill(AZUL);
    pdf
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text(`PRE-ORDEN DE VENTA — ${d.ref}`, izq, y + 6, { width: ancho, align: 'center' });
    y += 26;
    if (d.referenciaPedido) {
      pdf
        .fillColor('#555555')
        .font('Helvetica')
        .fontSize(7)
        .text(`Ref. pedido: ${d.referenciaPedido}`, izq, y, { width: ancho, align: 'center' });
      y += 12;
    }
    y += 4;

    // Cajas De / A
    const caja = (x: number, etiqueta: string, nombre: string, lineas: string[]) => {
      const w = ancho / 2;
      pdf.font('Helvetica').fontSize(8);
      const alto =
        18 +
        pdf.heightOfString(nombre, { width: w - 12 }) +
        lineas.reduce((t, l) => t + pdf.heightOfString(l || ' ', { width: w - 12 }), 0);
      return {
        w,
        alto,
        dibujar: (altoFinal: number) => {
          pdf.rect(x, y, w, altoFinal).fillAndStroke('#F5F5F5', '#CCCCCC');
          pdf
            .fillColor('#555555')
            .font('Helvetica-Bold')
            .fontSize(6.5)
            .text(etiqueta.toUpperCase(), x + 6, y + 6);
          pdf
            .fillColor('#282828')
            .font('Helvetica-Bold')
            .fontSize(8)
            .text(nombre, x + 6, y + 16, { width: w - 12 });
          pdf.font('Helvetica');
          for (const l of lineas) pdf.text(l || ' ', { width: w - 12 });
        },
      };
    };
    const e = d.empresa;
    const c = d.cliente;
    const de = caja(izq, 'De', e.nombre, [
      e.direccion,
      `Tel: ${e.telefono}`,
      `Correo: ${e.correo}`,
      e.web,
    ]);
    const a = caja(izq + ancho / 2, 'A', c.nombre, [
      c.direccion,
      `Tel: ${c.telefono}`,
      `Correo: ${c.correo}`,
    ]);
    const altoCajas = Math.max(de.alto, a.alto) + 6;
    de.dibujar(altoCajas);
    a.dibujar(altoCajas);
    y += altoCajas + 10;

    // Líneas
    const columnas = [
      { titulo: 'Descripción', w: ancho * 0.46, num: false },
      { titulo: 'IVA', w: ancho * 0.1, num: true },
      { titulo: 'P.U.', w: ancho * 0.15, num: true },
      { titulo: 'Cant.', w: ancho * 0.11, num: true },
      { titulo: 'Total (sin imp.)', w: ancho * 0.18, num: true },
    ];
    const fila = (valores: string[], encabezado: boolean) => {
      pdf.font(encabezado ? 'Helvetica-Bold' : 'Helvetica').fontSize(7);
      const alto =
        Math.max(...valores.map((v, i) => pdf.heightOfString(v, { width: columnas[i].w - 8 }))) + 8;
      if (y + alto > limite()) {
        pdf.addPage();
        y = mm(12);
      }
      let x = izq;
      valores.forEach((v, i) => {
        const col = columnas[i];
        if (encabezado) pdf.rect(x, y, col.w, alto).fillAndStroke(VERDE, '#999999');
        else pdf.rect(x, y, col.w, alto).stroke('#999999');
        pdf
          .fillColor(encabezado ? '#FFFFFF' : '#282828')
          .text(v, x + 4, y + 4, { width: col.w - 8, align: col.num ? 'right' : 'left' });
        x += col.w;
      });
      y += alto;
    };
    fila(
      columnas.map((col) => col.titulo),
      true,
    );
    for (const l of d.lineas) {
      fila(
        [
          l.descripcion,
          `${phpNumberFormat(l.iva, 0, ',', '.')}%`,
          fmt(l.precio),
          cantidadConDecimales(l.cantidad),
          fmt(l.total),
        ],
        false,
      );
    }

    // Totales
    y += 8;
    const xTot = izq + ancho * 0.55;
    const wTot = ancho * 0.45;
    const totales: [string, number][] = [
      ['Total (sin imp.)', d.totalSinIva],
      [d.etiquetaIva, d.totalIva],
      ['Total', d.total],
    ];
    totales.forEach(([etiqueta, valor], i) => {
      const final = i === totales.length - 1;
      if (y + 16 > limite()) {
        pdf.addPage();
        y = mm(12);
      }
      if (final) pdf.rect(xTot, y, wTot, 16).fill('#EFF5F4');
      pdf
        .font(final ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(final ? 9 : 7.5)
        .fillColor(final ? '#282828' : '#555555')
        .text(etiqueta, xTot + 4, y + 4, { width: wTot / 2 - 4 });
      pdf.fillColor('#282828').text(fmt(valor), xTot + wTot / 2, y + 4, {
        width: wTot / 2 - 4,
        align: 'right',
      });
      y += 16;
    });
    pdf.end();
  });
}
