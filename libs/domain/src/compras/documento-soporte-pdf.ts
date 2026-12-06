import { Decimal, phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { htmlATextoPlano } from './orden-compra-pdf.js';

/** Datos del documento soporte (o de su nota de ajuste) para el PDF. */
export interface DatosDocumentoSoportePdf {
  /** Nota de ajuste (type 2). */
  nota: boolean;
  ref: string;
  /** Borrador: "No validado" en lugar del número. */
  borrador: boolean;
  /** 'AAAA-MM-DD'. */
  fecha: string | null;
  vencimiento: string | null;
  refProveedor: string | null;
  empresa: {
    nombre: string;
    nit: string;
    clasificacion: string | null;
    direccion: string;
    ciudad: string;
    telefono: string;
    correo: string;
    web: string;
    /** LEGAL_MENTIONS: una línea por renglón. */
    menciones: string[];
  };
  proveedor: {
    nombre: string;
    nit: string | null;
    clasificacion: string | null;
    direccion: string | null;
    ciudad: string | null;
    telefono: string | null;
    correo: string | null;
  };
  /** Ya traducidos como en Dolibarr. */
  condicionPago: string | null;
  medioPago: string | null;
  moneda: string;
  lineas: Array<{
    ref: string | null;
    nombre: string | null;
    descripcion: string | null;
    cantidad: string;
    /** Precio unitario sin IVA. */
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
  }>;
  subtotal: string;
  inc: string;
  retenciones: { retefuente: string | null; reteiva: string | null; reteica: string | null };
  /** total_ttc: lo que se paga (ya sin las retenciones). */
  total: string;
  notaPublica: string | null;
  /** Transacción DIAN del documento: CUDS, QR y fecha en que se generó. */
  dian: { cuds: string | null; qr: string | null; fecha: string | null } | null;
  /** Resolución con que se numeró. */
  resolucion: {
    numero: string;
    prefijo: string;
    desde: string;
    hasta: string;
    fechaDesde: string;
    fechaHasta: string;
  } | null;
  /** Nota de ajuste: el documento soporte que corrige. */
  origen: { ref: string; cuds: string | null } | null;
}

/** Lo que dice el PDF (sin posiciones). */
export interface ContenidoDocumentoSoportePdf {
  titulo: string;
  numero: string;
  /** LEGAL_MENTIONS bajo el nombre de la empresa. */
  menciones: string[];
  cuds: string | null;
  autorizacion: string[];
  datos: Array<[string, string]>;
  emisor: { nombre: string; lineas: string[] };
  proveedor: { nombre: string; lineas: string[] };
  descuentos: boolean;
  filas: string[][];
  totales: Array<[string, string]>;
  condiciones: string[];
  pie: string[];
  qr: string | null;
}

const d = (v: string | null | undefined) => Decimal.desdeValorPhp(v ?? '0');
const esCero = (v: Decimal) => v.aNumero() === 0;
/** price() de Dolibarr en es_CO sin ",00" (como el formato de integros). */
const pesos = (v: Decimal | string) =>
  phpNumberFormat(Number((typeof v === 'string' ? d(v) : v).toString()), 2, ',', '.').replace(
    /,00$/,
    '',
  );
const tarifa = (v: string) =>
  phpNumberFormat(Number(v), 3, ',', '').replace(/0+$/, '').replace(/,$/, '');
/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
const dia = (f: string | null) =>
  f && /^\d{4}-\d{2}-\d{2}/.test(f) ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';

/** Enlace público del documento en el catálogo de la DIAN. */
export const urlCatalogoDian = (cuds: string) =>
  `https://catalogo-vpfe.dian.gov.co/Document/ShowDocumentToPublic/${cuds}`;

/**
 * Contenido del PDF de pdf_wapp_documento_soporte (integros).
 *
 * Corrige integros: la nota de ajuste se titula "Nota de ajuste del documento soporte" (decía "Nota
 * Crédito") y muestra su propio CUDS (mostraba el del documento soporte) y la ref. del documento
 * soporte que corrige (la buscaba entre las facturas de venta); las retenciones van en los totales,
 * así el total que se paga cuadra con el subtotal y el IVA (integros mostraba el total neto debajo
 * del IVA sin las retenciones).
 */
export function contenidoDocumentoSoporte(
  o: DatosDocumentoSoportePdf,
): ContenidoDocumentoSoportePdf {
  const titulo = o.nota
    ? 'Nota de ajuste del documento soporte'
    : 'Documento soporte en adquisiciones efectuadas a sujetos no obligados a expedir factura';
  const numero = `No. ${o.borrador ? 'No validado' : o.ref}`;
  const autorizacion: string[] = [];
  if (o.resolucion) {
    const r = o.resolucion;
    autorizacion.push(
      o.nota
        ? 'Autorización nota de ajuste del documento soporte'
        : 'Autorización documento soporte',
      `No ${r.numero} de ${r.fechaDesde} - ${r.fechaHasta} autoriza ${r.prefijo}-${r.desde} a ${r.prefijo}-${r.hasta}`,
    );
  }
  const datos: Array<[string, string]> = [];
  if (o.nota && o.origen) {
    datos.push(['Documento soporte asociado', o.origen.ref]);
    if (o.origen.cuds) datos.push(['CUDS asociado', o.origen.cuds]);
  }
  datos.push(['Fecha', dia(o.fecha)]);
  if (!o.nota) datos.push(['Vencimiento', dia(o.vencimiento)]);
  if (o.dian?.fecha) {
    datos.push(['Generación CUDS', `${dia(o.dian.fecha)} ${o.dian.fecha.slice(11, 16)}`]);
  }
  if (o.refProveedor) datos.push(['Ref. del proveedor', o.refProveedor]);
  if (o.medioPago) datos.push(['Medio de pago', o.medioPago]);
  datos.push(['Moneda', o.moneda]);

  const e = o.empresa;
  const emisor = [
    `NIT: ${e.nit}`,
    ...(e.clasificacion ? [`Obligación: ${e.clasificacion}`] : []),
    `Dirección: ${[e.direccion, e.ciudad].filter((x) => x.trim() !== '').join(', ')}`,
    ...(e.telefono ? [`Teléfono: ${e.telefono}`] : []),
    ...(e.correo ? [`Correo: ${e.correo}`] : []),
    ...(e.web ? [`Web: ${e.web}`] : []),
  ];
  const p = o.proveedor;
  const proveedor = [
    `NIT: ${p.nit ?? ''}`,
    ...(p.clasificacion ? [`Obligación: ${p.clasificacion}`] : []),
    `Dirección: ${[p.direccion ?? '', p.ciudad ?? ''].filter((x) => x.trim() !== '').join(', ')}`,
    ...(p.telefono ? [`Teléfono: ${p.telefono}`] : []),
    ...(p.correo ? [`Correo: ${p.correo}`] : []),
  ];

  const descuentos = o.lineas.some((l) => !esCero(d(l.descuento)));
  // En la nota los montos se guardan negativos: el documento los muestra en positivo.
  const abs = (v: string) => d(v).absoluto();
  const filas = o.lineas.map((l) => {
    const nombre = [l.ref, l.nombre].filter((x) => x && x.trim() !== '').join(' - ');
    const descripcion = l.descripcion ? htmlATextoPlano(l.descripcion) : '';
    const texto =
      nombre && descripcion && descripcion !== l.nombre
        ? `${nombre}\n${descripcion}`
        : nombre || descripcion;
    return [
      texto,
      `${tarifa(l.iva)}%`,
      pesos(abs(l.precio)),
      phpNumberFormat(Number(abs(l.cantidad).toString()), 2, ',', '.').replace(/,00$/, ''),
      ...(descuentos ? [esCero(d(l.descuento)) ? '' : `${tarifa(l.descuento)}%`] : []),
      pesos(abs(l.subtotal)),
    ];
  });

  const totales: Array<[string, string]> = [['Subtotal', pesos(abs(o.subtotal))]];
  const porTarifa = new Map<string, Decimal>();
  for (const l of o.lineas) {
    const t = tarifa(l.iva);
    if (esCero(d(l.iva))) continue;
    porTarifa.set(t, (porTarifa.get(t) ?? Decimal.CERO).sumar(abs(l.totalIva)));
  }
  for (const [t, v] of porTarifa) totales.push([`IVA ${t}%`, pesos(v)]);
  if (!esCero(d(o.inc))) totales.push(['INC', pesos(abs(o.inc))]);
  const retenciones: Array<[string, string | null]> = [
    ['Retención en la fuente', o.retenciones.retefuente],
    ['ReteIVA', o.retenciones.reteiva],
    ['ReteICA', o.retenciones.reteica],
  ];
  for (const [etiqueta, v] of retenciones) {
    if (v !== null && !esCero(d(v))) totales.push([etiqueta, `-${pesos(abs(v))}`]);
  }
  totales.push([o.nota ? 'Total de la nota' : 'Total a pagar', pesos(abs(o.total))]);

  const condiciones: string[] = [];
  if (o.condicionPago) condiciones.push(`Condiciones de pago: ${o.condicionPago}`);
  if (o.medioPago) condiciones.push(`Forma de pago: ${o.medioPago}`);
  const nota = o.notaPublica ? htmlATextoPlano(o.notaPublica) : '';
  if (nota !== '') condiciones.push(nota);

  const pie = [
    [e.nombre, [e.direccion, e.ciudad].filter((x) => x.trim() !== '').join(', ')]
      .filter((x) => x !== '')
      .join(' - '),
    [e.telefono ? `Teléfono: ${e.telefono}` : '', e.web, e.correo]
      .filter((x) => x !== '')
      .join(' - '),
    e.nit ? `NIT: ${e.nit}` : '',
  ].filter((x) => x !== '');

  return {
    titulo,
    numero,
    menciones: e.menciones,
    cuds: o.dian?.cuds ?? null,
    autorizacion,
    datos,
    emisor: { nombre: e.nombre, lineas: emisor },
    proveedor: { nombre: p.nombre, lineas: proveedor },
    descuentos,
    filas,
    totales,
    condiciones,
    pie,
    qr: o.dian?.qr ?? null,
  };
}

export interface OpcionesPdfSoporte {
  papel: 'A4' | 'LETTER';
  logo: Buffer | null;
}

const MM = 72 / 25.4;
const AZUL = '#00003c';

/**
 * Documento soporte en PDF con el diseño de pdf_wapp_documento_soporte: logo y empresa a la
 * izquierda, título, número, CUDS, autorización y datos a la derecha con el QR, las cajas emisor y
 * proveedor, la tabla de líneas, los totales y, en el pie, la empresa, el CUDS y la página.
 */
export async function dibujarDocumentoSoporte(
  c: ContenidoDocumentoSoportePdf,
  op: OpcionesPdfSoporte,
): Promise<Buffer> {
  const qr = c.qr
    ? await QRCode.toBuffer(c.qr, { errorCorrectionLevel: 'H', margin: 0, width: 300 })
    : null;
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: op.papel,
      margin: 0,
      bufferPages: true,
      info: { Title: textoPdf(c.numero), Subject: c.titulo, Creator: 'erp-node' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const pageW = pdf.page.width / MM;
    const pageH = pdf.page.height / MM;
    const izq = 10;
    const der = pageW - 10;
    const util = der - izq;
    const finCuerpo = pageH - 26;
    const tam = 8;
    const fuente = (negrita = false, t = tam) =>
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(t);
    const alto = (t: string, w: number) =>
      pdf.heightOfString(textoPdf(t), { width: w * MM, lineGap: 0.5 }) / MM;
    const texto = (
      t: string,
      x: number,
      y: number,
      w: number,
      o: { align?: 'left' | 'right' | 'center'; link?: string } = {},
    ) => {
      pdf.text(textoPdf(t), x * MM, y * MM, {
        width: w * MM,
        align: o.align ?? 'left',
        lineGap: 0.5,
        ...(o.link ? { link: o.link, underline: false } : {}),
      });
    };

    // Columnas: descripción, IVA, P.U., cantidad, [descuento], total.
    const anchos = c.descuentos ? [88, 16, 24, 18, 14, 30] : [102, 16, 24, 18, 30];
    const k = util / anchos.reduce((a, b) => a + b, 0);
    const cols = anchos.map((w) => w * k);
    const titulos = c.descuentos
      ? ['Descripción', 'IVA', 'P.U. sin IVA', 'Cant.', 'Desc.', 'Total sin IVA']
      : ['Descripción', 'IVA', 'P.U. sin IVA', 'Cant.', 'Total sin IVA'];

    const encabezado = (primera: boolean): number => {
      pdf.fillColor(AZUL);
      let y = 10;
      if (op.logo) {
        try {
          const img = (
            pdf as unknown as { openImage(b: Buffer): { width: number; height: number } }
          ).openImage(op.logo);
          let w = 70;
          let h = (w * img.height) / img.width;
          if (h > 22) {
            h = 22;
            w = (h * img.width) / img.height;
          }
          pdf.image(img as never, izq * MM, y * MM, { width: w * MM, height: h * MM });
          y += h + 1;
        } catch {
          /* logo ilegible: sin logo */
        }
      }
      y = Math.max(y, 32);
      fuente(false, 7);
      texto(
        `${c.emisor.nombre} NIT ${c.emisor.lineas[0]?.replace(/^NIT: /, '') ?? ''}`,
        izq,
        y,
        105,
      );
      y += 3.5;
      fuente(false, 6);
      for (const m of c.menciones) {
        texto(m, izq, y, 105);
        y += alto(m, 105);
      }

      // Bloque derecho: título, número, CUDS, autorización, datos y QR.
      const qrW = 30;
      const bx = der - 110;
      const bw = 110 - qrW - 2;
      let by = 9;
      fuente(true, 10);
      texto(`${c.titulo} ${c.numero}`, bx - 10, by, 120, { align: 'right' });
      by += alto(`${c.titulo} ${c.numero}`, 120) + 1;
      if (c.cuds) {
        fuente(false, 6);
        texto(`CUDS: ${c.cuds}`, bx - 10, by, 120, {
          align: 'right',
          link: urlCatalogoDian(c.cuds),
        });
        by += alto(`CUDS: ${c.cuds}`, 120) + 1;
      }
      const qrY = by;
      fuente(false, 6.5);
      for (const a of c.autorizacion) {
        texto(a, bx, by, bw);
        by += alto(a, bw) + 0.3;
      }
      by += 1;
      for (const [etiqueta, valor] of c.datos) {
        fuente(false, 7);
        const h = Math.max(alto(valor, bw / 2), 3.3);
        texto(`${etiqueta}:`, bx, by, bw / 2);
        texto(valor, bx + bw / 2, by, bw / 2, { align: 'right' });
        by += h;
      }
      if (qr) pdf.image(qr, (der - qrW) * MM, qrY * MM, { width: qrW * MM, height: qrW * MM });
      by = Math.max(by, qr ? qrY + qrW : by);
      if (!primera) return Math.max(by, y) + 4;

      // Cajas emisor (gris) y proveedor (con borde).
      let cy = Math.max(by, y) + 7;
      const ew = 82;
      const pw = util - ew - 4;
      const px = der - pw;
      fuente(true, tam);
      const he =
        8 +
        alto(c.emisor.nombre, ew - 4) +
        c.emisor.lineas.reduce((s, l) => s + (fuente(false, tam - 1), alto(l, ew - 4)), 0);
      fuente(true, tam);
      const hp =
        8 +
        alto(c.proveedor.nombre, pw - 4) +
        c.proveedor.lineas.reduce((s, l) => s + (fuente(false, tam - 1), alto(l, pw - 4)), 0);
      const hc = Math.max(28, he, hp);
      pdf.fillColor('black');
      fuente(false, tam - 1);
      texto('Emisor:', izq, cy - 4.5, ew);
      texto('Proveedor:', px + 2, cy - 4.5, pw);
      pdf.rect(izq * MM, cy * MM, ew * MM, hc * MM).fill('#e6e6e6');
      pdf.lineWidth(0.2 * MM).strokeColor('#000000');
      pdf.rect(px * MM, cy * MM, pw * MM, hc * MM).stroke();
      const caja = (x: number, w: number, nombre: string, lineas: string[]) => {
        let yy = cy + 3;
        pdf.fillColor(AZUL);
        fuente(true, tam);
        texto(nombre, x + 2, yy, w - 4);
        yy += alto(nombre, w - 4) + 0.5;
        fuente(false, tam - 1);
        for (const l of lineas) {
          texto(l, x + 2, yy, w - 4);
          yy += alto(l, w - 4);
        }
      };
      caja(izq, ew, c.emisor.nombre, c.emisor.lineas);
      caja(px, pw, c.proveedor.nombre, c.proveedor.lineas);
      cy += hc + 6;
      return cy;
    };

    const cabezaTabla = (y: number): number => {
      const h = 6;
      pdf
        .fillColor('black')
        .lineWidth(0.2 * MM)
        .strokeColor('#808080');
      pdf.rect(izq * MM, y * MM, util * MM, h * MM).stroke();
      fuente(true, tam - 0.5);
      let x = izq;
      titulos.forEach((t, i) => {
        texto(t, x + 1, y + 1.6, cols[i] - 2, { align: i === 0 ? 'left' : 'center' });
        x += cols[i];
      });
      return y + h + 1;
    };

    let y = cabezaTabla(encabezado(true));
    for (const fila of c.filas) {
      fuente(false, tam - 0.5);
      const h = Math.max(...fila.map((celda, i) => alto(celda, cols[i] - 2))) + 1.5;
      if (y + h > finCuerpo) {
        pdf.addPage({ size: op.papel, margin: 0 });
        y = cabezaTabla(encabezado(false));
        fuente(false, tam - 0.5);
      }
      let x = izq;
      pdf.fillColor('black');
      fila.forEach((celda, i) => {
        texto(celda, x + 1, y, cols[i] - 2, { align: i === 0 ? 'left' : 'right' });
        x += cols[i];
      });
      y += h;
      pdf
        .lineWidth(0.1 * MM)
        .strokeColor('#d0d0d0')
        .moveTo(izq * MM, (y - 0.5) * MM)
        .lineTo(der * MM, (y - 0.5) * MM)
        .stroke();
    }

    // Condiciones a la izquierda y totales a la derecha.
    fuente(false, tam - 0.5);
    const cw = util - 80;
    const altoCond = c.condiciones.reduce((s, l) => s + alto(l, cw) + 1, 0);
    const altoTot = c.totales.length * 5;
    let ry = y + 4;
    if (ry + Math.max(altoCond, altoTot) > finCuerpo) {
      pdf.addPage({ size: op.papel, margin: 0 });
      ry = encabezado(false);
    }
    let cy = ry;
    pdf.fillColor('black');
    for (const l of c.condiciones) {
      texto(l, izq, cy, cw);
      cy += alto(l, cw) + 1;
    }
    const tx = der - 76;
    c.totales.forEach(([etiqueta, valor], i) => {
      const ultima = i === c.totales.length - 1;
      const yy = ry + i * 5;
      if (ultima) pdf.rect(tx * MM, (yy - 0.5) * MM, 76 * MM, 5 * MM).fill('#e6e6e6');
      pdf.fillColor('black');
      fuente(ultima, tam);
      texto(etiqueta, tx + 1, yy + 0.6, 44);
      texto(valor, tx + 45, yy + 0.6, 30, { align: 'right' });
    });

    // Pie de cada hoja: empresa, CUDS con su enlace, quién lo desarrolla y la página.
    const rango = pdf.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      pdf.switchToPage(rango.start + i);
      let py = pageH - 22;
      pdf.fillColor(AZUL);
      fuente(false, 6.5);
      for (const l of c.pie) {
        texto(l, izq, py, util, { align: 'center' });
        py += 3;
      }
      if (c.cuds) {
        texto(`CUDS: ${c.cuds}`, izq, py, util, { align: 'center', link: urlCatalogoDian(c.cuds) });
        py += 3;
      }
      texto('Desarrollado por Waplicaciones SAS', izq, py, util - 20, { align: 'center' });
      texto(`${i + 1}/${rango.count}`, der - 20, py, 20, { align: 'right' });
    }
    pdf.end();
  });
}
