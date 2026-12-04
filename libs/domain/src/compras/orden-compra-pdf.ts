import { Decimal, phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/** Datos de la orden para el PDF (custom: pdf_orden_compra_simple de integros). */
export interface DatosOrdenCompraPdf {
  ref: string;
  /** Estado de Dolibarr (0 = borrador: lleva la marca de agua si está configurada). */
  estadoDolibarr: number;
  /** 'AAAA-MM-DD': date_commande o, si no se ha pedido, date_creation. */
  fecha: string;
  entrega: string | null;
  refProveedor: string | null;
  proveedor: { nombre: string; nit: string | null };
  empresa: {
    nombre: string;
    nit: string;
    direccion: string;
    telefono: string;
    ciudad: string;
    pais: string;
  };
  /** Código de la moneda (COP). */
  moneda: string;
  lineas: Array<{
    nombre: string | null;
    descripcion: string | null;
    cantidad: string;
    /** Precio unitario sin IVA (subprice). */
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    total: string;
  }>;
  /** total_ttc de la orden. */
  total: string;
  /** Ya traducidos como en Dolibarr; null: la orden no tiene el dato. */
  condicionPago: string | null;
  metodoPago: string | null;
  proyecto: string | null;
  cuentaBancaria: string | null;
  notaPublica: string | null;
  /** Descuento global informativo % (erp-node); null: sin descuento. */
  descuentoGlobal: string | null;
}

/** Lo que dice el PDF (sin posiciones): lo que se compara con integros. */
export interface ContenidoOrdenCompraPdf {
  empresa: string[];
  caja: Array<[string, string]>;
  moneda: string;
  filas: string[][];
  totales: Array<[string, string]>;
  observaciones: string;
}

const CERO = Decimal.CERO;
const d = (v: string | null | undefined) => Decimal.desdeValorPhp(v ?? '0');
/** number_format($v, 2, '.', ','). */
const fmt = (v: Decimal) => phpNumberFormat(Number(v.toString()), 2, '.', ',');
/** Tarifa de IVA sin ceros de más: 19.000 → "19", 5.5 → "5.5". */
const tarifa = (v: string) =>
  phpNumberFormat(Number(v), 2, '.', '').replace(/0+$/, '').replace(/\.$/, '');

const ETIQUETA_HTML =
  /<\/?(br|p|div|span|b|i|u|strong|em|ul|ol|li|table|tbody|tr|td|th|font|img|h[1-6]|a|html|body|hr|blockquote|pre|center|sup|sub|s|strike)\b[^>]*>/i;
const ENTIDAD = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;
/** dol_textishtml: el texto trae etiquetas o entidades HTML. */
export const esHtml = (t: string) => ETIQUETA_HTML.test(t) || ENTIDAD.test(t);

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  iexcl: '¡',
  iquest: '¿',
  deg: '°',
  ordm: 'º',
  ordf: 'ª',
  euro: '€',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
};
function decodificar(t: string): string {
  return t.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (todo, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : todo;
    }
    return ENTIDADES[e] ?? todo;
  });
}

/** htmlATextoPlano del formato: texto de CKEditor a texto plano, conservando los saltos. */
export function htmlATextoPlano(html: string): string {
  let t = html.replace(/\r\n|\r/g, '\n');
  if (esHtml(t)) {
    t = t
      .replace(/\n/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
    t = decodificar(t.replace(/<[^>]*>/g, ''));
  }
  const lineas = t.split('\n').map((l) => l.trim());
  return lineas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** dol_string_nohtmltag(texto, 1) de la etiqueta y la descripción de la línea. */
function sinHtml(t: string): string {
  if (!esHtml(t)) return t.trim();
  return decodificar(t.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim();
}

/** Variables propias de los formatos simples (integros_pdf_variablesDocumento) de una orden. */
export function variablesOrden(o: DatosOrdenCompraPdf): Record<string, string> {
  return {
    __METODO_PAGO__: o.metodoPago ?? '',
    __CONDICION_PAGO__: o.condicionPago ?? '',
    __TIEMPO_ENTREGA__: '',
    __FECHA_ENTREGA__: o.entrega ?? '',
    __VALIDA_HASTA__: '',
    __REF_CLIENTE__: '',
    __REF_PROVEEDOR__: o.refProveedor ?? '',
    __PROYECTO__: o.proyecto ?? '',
    __CUENTA_BANCARIA__: o.cuentaBancaria ?? '',
    __METODO_ENVIO__: '',
    __ORIGEN__: '',
  };
}

const escaparHtml = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * integros_pdf_sustituir: quita la línea o párrafo que usa una variable propia vacía y reemplaza
 * las propias. Las variables estándar de Dolibarr (__REF__, __MYCOMPANY_NAME__…) quedan como
 * están (pendiente en docs/pendientes-equipo.md).
 */
export function sustituirVariables(texto: string, vars: Record<string, string>): string {
  if (texto === '' || !texto.includes('__')) return texto;
  const vacias = Object.keys(vars).filter((k) => vars[k].trim() === '');
  let salida = texto;
  if (vacias.length) {
    const partes = texto.split(/(<\/p>|<\/li>|<br\s*\/?>|\n)/i);
    salida = '';
    for (let i = 0; i < partes.length; i += 2) {
      const seg = partes[i] ?? '';
      const sep = partes[i + 1] ?? '';
      if (vacias.some((k) => seg.includes(k))) {
        // Conserva las etiquetas que abren estructura (ej. <ol>), sin el <p>/<li> de la línea.
        salida += (seg.match(/<[^>]+>/g) ?? []).join('').replace(/<(p|li)\b[^>]*>/gi, '');
        continue;
      }
      salida += seg + sep;
    }
  }
  const html = esHtml(salida);
  for (const [k, v] of Object.entries(vars)) {
    salida = salida.split(k).join(html ? escaparHtml(v) : v);
  }
  return salida;
}

const NOMBRES_MONEDA: Record<string, string> = {
  COP: 'Peso colombiano',
  USD: 'Dólar estadounidense',
  EUR: 'Euro',
};

/**
 * Contenido del PDF como lo arma pdf_orden_compra_simple: datos de la empresa, caja
 * Para/Nit/Fecha, filas de la tabla, totales (bruto, descuentos, subtotal, IVA por tarifa y total
 * a pagar) y observaciones (forma y método de pago, proyecto y nota pública con sus variables).
 * Agrega el descuento global informativo de erp-node en las observaciones.
 */
export function contenidoOrdenCompra(o: DatosOrdenCompraPdf): ContenidoOrdenCompraPdf {
  const e = o.empresa;
  const empresa = [e.nombre];
  if (e.nit) empresa.push(`Nit ${e.nit}`);
  empresa.push('');
  if (e.direccion) empresa.push(e.direccion.replace(/\r\n|\n/g, ' '));
  if (e.telefono) empresa.push(`Tel: ${e.telefono}`);
  const ciudad = `${e.ciudad}${e.pais ? ` - ${e.pais}` : ''}`.replace(/^[\s-]+|[\s-]+$/g, '');
  if (ciudad) empresa.push(ciudad);

  const caja: Array<[string, string]> = [
    ['Para', o.proveedor.nombre],
    ['Nit', o.proveedor.nit ?? ''],
    ['Fecha', o.fecha],
  ];
  if (o.entrega) caja.push(['Fecha entrega', o.entrega]);
  if (o.refProveedor) caja.push(['Ref. proveedor', o.refProveedor]);

  let bruto = CERO;
  let descuentos = CERO;
  let subtotal = CERO;
  const ivas = new Map<string, Decimal>();
  const filas = o.lineas.map((l, i) => {
    const etiqueta = sinHtml(l.nombre ?? '');
    const extra = sinHtml(l.descripcion ?? '');
    let desc = etiqueta;
    if (extra !== '' && etiqueta.trim().toLowerCase() !== extra.trim().toLowerCase()) {
      desc = etiqueta !== '' ? `${etiqueta}\n${extra}` : extra;
    }
    const pu = d(l.precio);
    const ht = d(l.subtotal);
    const ttc = d(l.total);
    // El bruto se reconstruye desde el neto real de la línea: Total Bruto − Descuentos = Subtotal.
    const conDescuento = d(l.descuento).mayorQue(CERO);
    const b = conDescuento ? pu.multiplicar(d(l.cantidad)).redondear(2) : ht;
    const ds = conDescuento ? b.restar(ht).redondear(2) : CERO;
    bruto = bruto.sumar(b);
    descuentos = descuentos.sumar(ds);
    subtotal = subtotal.sumar(ht);
    const iva = ttc.restar(ht);
    const tx = tarifa(l.iva);
    if (Number(l.iva) > 0 || iva.absoluto().mayorQue(Decimal.desdeTexto('0.004'))) {
      ivas.set(tx, (ivas.get(tx) ?? CERO).sumar(iva));
    }
    return [
      String(i + 1),
      desc,
      fmt(d(l.cantidad)),
      fmt(pu),
      fmt(ds),
      `${tx} %`,
      // Las órdenes de compra no llevan retención: se calcula en la factura de compra.
      '0 %',
      fmt(ttc),
    ];
  });

  const totales: Array<[string, string]> = [
    ['Total Bruto', fmt(bruto)],
    ['Descuentos', fmt(descuentos)],
    ['Subtotal', fmt(subtotal)],
  ];
  for (const [tx, monto] of [...ivas].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    totales.push([`IVA ${tx}%`, fmt(monto)]);
  }
  totales.push([`Total a Pagar\n${o.moneda}`, fmt(d(o.total))]);

  const nota = o.notaPublica ?? '';
  const vars = variablesOrden(o);
  const partes: string[] = [];
  const datos: Array<[string, string]> = [
    ['__CONDICION_PAGO__', 'Forma de pago'],
    ['__METODO_PAGO__', 'Método de pago'],
    ['__PROYECTO__', 'Proyecto'],
  ];
  for (const [v, etiqueta] of datos) {
    if (vars[v] !== '' && !nota.includes(v)) partes.push(`${etiqueta}: ${vars[v]}`);
  }
  if (o.descuentoGlobal && d(o.descuentoGlobal).mayorQue(CERO)) {
    partes.push(
      `Descuento global: ${d(o.descuentoGlobal).toString()} % (se aplica en el pago, no en estos valores)`,
    );
  }
  const textoNota = htmlATextoPlano(sustituirVariables(nota, vars));
  if (textoNota !== '') partes.push(textoNota);

  return {
    empresa,
    caja,
    moneda: `${NOMBRES_MONEDA[o.moneda] ?? o.moneda} (${o.moneda})`,
    filas,
    totales,
    observaciones: partes.join('\n'),
  };
}

// ── Dibujo ──

const MM = 72 / 25.4;
const DISENO_W = 178;
const FILA_TOT_H = 7.5;
const GRIS_BORDE = '#d7d7d7';
const GRIS_MARCO = '#c8c8c8';
const ANCHOS = [9, 63, 16.5, 20.5, 15, 15, 15, 24];
const TITULOS = [
  'Ítem',
  'Descripción',
  'Cantidad',
  'Vr.\nUnitario',
  'Valor\ndesc.',
  'Impto.\nCargo',
  'Impto.\nRete.',
  'Vr. Total',
];

export interface OpcionesPdfOrden {
  /** 'A4' o 'LETTER' (MAIN_PDF_FORMAT). */
  papel: 'A4' | 'LETTER';
  /** Logo de la empresa (PNG o JPEG); null: sin logo. */
  logo: Buffer | null;
  /** Texto de la marca de agua del borrador (COMMANDE_DRAFT_WATERMARK); null: sin marca. */
  marcaAgua: string | null;
}

/**
 * Orden de compra en PDF con el diseño de pdf_orden_compra_simple (integros): logo y empresa
 * centrados, título y número con la caja Para/Nit/Fecha a la derecha, moneda, tabla en rejilla,
 * totales y observaciones, marco y "Elaborado por" vertical en cada hoja. Medidas en mm sobre un
 * ancho de diseño de 178 mm escalado al papel. Fuente Helvetica (el original incrusta FreeSans,
 * su clon).
 */
export function dibujarOrdenCompra(
  c: ContenidoOrdenCompraPdf,
  o: Pick<DatosOrdenCompraPdf, 'ref' | 'estadoDolibarr'>,
  op: OpcionesPdfOrden,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: op.papel,
      margin: 0,
      bufferPages: true,
      info: { Title: textoPdf(o.ref), Subject: 'Orden de compra', Creator: 'erp-node' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const pageW = pdf.page.width / MM;
    const pageH = pdf.page.height / MM;
    const margenIzq = 14;
    const margenDer = 18.5;
    const margenSup = 11;
    const margenInf = 10;
    const derecha = pageW - margenDer;
    const util = derecha - margenIzq;
    const k = util / DISENO_W;
    const X = (x: number) => margenIzq + (x - 14) * k;
    const W = (w: number) => w * k;
    const anchos = ANCHOS.map(W);
    const finCuerpo = pageH - margenInf - 8;
    const tam = 8.5;

    const fuente = (negrita = false, t = tam) =>
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(t);
    /** Alto en mm de un texto en un ancho (mm). */
    const alto = (t: string, w: number) =>
      pdf.heightOfString(textoPdf(t), { width: w * MM, lineGap: 0.6 }) / MM;
    /** Texto en una caja (mm), alineado y centrado vertical si `centrar`. */
    const texto = (
      t: string,
      x: number,
      y: number,
      w: number,
      opciones: { align?: 'left' | 'right' | 'center'; h?: number } = {},
    ) => {
      const s = textoPdf(t);
      let yy = y;
      if (opciones.h !== undefined) yy = y + Math.max(0, (opciones.h - alto(t, w)) / 2);
      pdf.text(s, x * MM, yy * MM, {
        width: w * MM,
        align: opciones.align ?? 'left',
        lineGap: 0.6,
      });
    };
    const linea = (color: string) => pdf.lineWidth(0.2 * MM).strokeColor(color);

    /** Encabezado de cada hoja; devuelve la Y donde empieza la tabla. */
    const encabezado = (): number => {
      pdf.fillColor('black');
      const zonaX = X(34);
      const zonaW = W(88);
      let finLogo = 14;
      if (op.logo) {
        try {
          // openImage existe en pdfkit pero @types/pdfkit no lo declara.
          const img = (
            pdf as unknown as { openImage(b: Buffer): { width: number; height: number } }
          ).openImage(op.logo);
          const maxW = W(66);
          const maxH = 22;
          let w = maxW;
          let h = (w * img.height) / img.width;
          if (h > maxH) {
            h = maxH;
            w = (h * img.width) / img.height;
          }
          pdf.image(img as never, (zonaX + (zonaW - w) / 2) * MM, 14 * MM, {
            width: w * MM,
            height: h * MM,
          });
          finLogo = 14 + h;
        } catch {
          /* logo ilegible: sin logo */
        }
      }
      let y = Math.max(finLogo + 1.5, 36);
      c.empresa.forEach((l, i) => {
        fuente(i === 0, i === 0 ? 10 : tam);
        const h = l === '' ? 3.6 : alto(l, zonaW);
        if (l !== '') texto(l, zonaX, y, zonaW, { align: 'center' });
        y += h;
      });
      const finEmpresa = y;

      const tx = X(113);
      const tw = derecha - tx;
      fuente(true, 16);
      texto('Orden de compra', tx, 19.5, tw, { align: 'right' });
      fuente(false, 11);
      texto(`No. ${o.ref}`, tx, 26.5, tw, { align: 'right' });

      const etiquetaW = W(31);
      const valorW = tw - etiquetaW - 1.5;
      const cajaY = 37;
      let yy = cajaY + 1;
      for (const [etiqueta, valor] of c.caja) {
        fuente();
        const h = Math.max(4.6, alto(valor, valorW));
        fuente(true);
        texto(etiqueta, tx, yy, etiquetaW, { align: 'right', h });
        fuente();
        texto(valor, tx + etiquetaW, yy, valorW, { align: 'right', h });
        yy += h;
      }
      const finCaja = yy + 1;
      linea(GRIS_MARCO);
      pdf.rect(tx * MM, cajaY * MM, tw * MM, (finCaja - cajaY) * MM).stroke();
      pdf
        .moveTo((tx + etiquetaW + 1.5) * MM, cajaY * MM)
        .lineTo((tx + etiquetaW + 1.5) * MM, finCaja * MM)
        .stroke();

      const finBloque = Math.max(finEmpresa, finCaja);
      fuente();
      texto(c.moneda, margenIzq, finBloque + 3.5, util, { align: 'right' });
      return finBloque + 13;
    };

    const cabezaTabla = (y: number): number => {
      const h = 10;
      linea(GRIS_BORDE);
      fuente(true);
      let x = margenIzq;
      TITULOS.forEach((t, i) => {
        pdf.rect(x * MM, y * MM, anchos[i] * MM, h * MM).stroke();
        texto(t, x, y, anchos[i], { align: 'center', h });
        x += anchos[i];
      });
      return y + h;
    };

    let y = cabezaTabla(encabezado());
    const padV = 1.8;
    for (const fila of c.filas) {
      fuente();
      const textoH = Math.max(...fila.map((celda, i) => alto(celda, anchos[i] - 2)));
      const filaH = Math.max(textoH + 2 * padV, 8);
      if (y + filaH > finCuerpo) {
        pdf.addPage({ size: op.papel, margin: 0 });
        y = cabezaTabla(encabezado());
      }
      let x = margenIzq;
      linea(GRIS_BORDE);
      fila.forEach((celda, i) => {
        const w = anchos[i];
        pdf.rect(x * MM, y * MM, w * MM, filaH * MM).stroke();
        fuente();
        if (i === 1) texto(celda, x + 1, y + padV, w - 2);
        else texto(celda, x + 0.5, y, w - 1.5, { align: i === 0 ? 'center' : 'right', h: filaH });
        x += w;
      });
      y += filaH;
    }

    // Totales y observaciones 7 mm bajo la tabla; si no caben, a una hoja nueva.
    fuente();
    const altoTotales = c.totales.length * FILA_TOT_H + 2;
    const altoObs = 10 + 5 + (c.observaciones !== '' ? alto(c.observaciones, W(100)) : 0);
    let yResumen = y + 7;
    if (yResumen + Math.max(altoTotales, altoObs) > finCuerpo) {
      pdf.addPage({ size: op.papel, margin: 0 });
      yResumen = encabezado();
    }
    const etiquetaX = X(120);
    const etiquetaW = W(44);
    const valorW = derecha - 2 - (etiquetaX + etiquetaW);
    c.totales.forEach(([etiqueta, valor], i) => {
      const ry = yResumen + i * FILA_TOT_H;
      fuente(true);
      texto(etiqueta, etiquetaX, ry, etiquetaW, { align: 'right', h: FILA_TOT_H });
      fuente();
      texto(valor, etiquetaX + etiquetaW, ry, valorW, { align: 'right', h: FILA_TOT_H });
    });
    let finContenido = yResumen + c.totales.length * FILA_TOT_H;
    if (c.observaciones !== '') {
      const oy = yResumen + 10;
      fuente(true);
      texto('Observaciones:', margenIzq, oy, W(100));
      fuente();
      texto(c.observaciones, margenIzq + 3, oy + 4.5, W(100) - 3);
      finContenido = Math.max(finContenido, oy + 4.5 + alto(c.observaciones, W(100) - 3));
    }

    // Marco, texto vertical, paginación y marca de agua en cada hoja.
    const rango = pdf.bufferedPageRange();
    const total = rango.count;
    const marcoX = margenIzq - 2;
    const marcoY = margenSup + 1.5;
    const marcoW = derecha + 6 - marcoX;
    for (let p = 0; p < total; p++) {
      pdf.switchToPage(rango.start + p);
      const ultima = p === total - 1;
      const marcoAbajo = ultima ? Math.min(finContenido + 6, pageH - margenInf) : pageH - margenInf;
      linea(GRIS_MARCO);
      pdf
        .roundedRect(marcoX * MM, marcoY * MM, marcoW * MM, (marcoAbajo - marcoY) * MM, 2.2 * MM)
        .stroke();
      const vx = derecha + 3.2;
      const vy = 112;
      pdf.save();
      pdf.rotate(-90, { origin: [vx * MM, vy * MM] });
      fuente(true, 6.5).fillColor('#3c3c3c');
      pdf.text('Elaborado por: Integros365 S.A.S.', vx * MM, (vy - 2.3) * MM, { lineBreak: false });
      pdf.restore();
      pdf.fillColor('black');
      if (total > 1) {
        fuente(false, 6.5);
        texto(`Página ${p + 1} / ${total}`, margenIzq, marcoAbajo - 4.5, util, { align: 'right' });
      }
      if (op.marcaAgua && o.estadoDolibarr === 0) {
        // pdf_watermark: rojo, 40 pt, semitransparente, inclinado sobre la diagonal.
        const angulo = (Math.atan(pageH / pageW) / 2) * (180 / Math.PI);
        pdf.save();
        pdf.rotate(-angulo, { origin: [(pageW / 2) * MM, (pageH / 3) * MM] });
        pdf.fillColor('red').fillOpacity(0.3).font('Helvetica-Bold').fontSize(40);
        pdf.text(textoPdf(op.marcaAgua), 0, (pageH / 3) * MM, {
          width: pageW * MM,
          align: 'center',
          lineBreak: false,
        });
        pdf.restore();
        pdf.fillOpacity(1).fillColor('black');
      }
    }
    pdf.end();
  });
}
