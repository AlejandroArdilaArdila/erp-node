import { htmlATextoPlano, sinHtml, sustituirVariables } from '@erp/dolibarr';
import { Decimal, phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/** Datos del presupuesto para el PDF (pdf_cotizacion_simple de integros). */
export interface DatosPresupuestoPdf {
  ref: string;
  /** fk_statut de Dolibarr (0 = borrador: lleva la marca de agua si está configurada). */
  estadoDolibarr: number;
  /** 'AAAA-MM-DD' (datep). */
  fecha: string;
  finValidez: string | null;
  cliente: { nombre: string; nit: string | null };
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
    /** special_code 104777: títulos y subtotales de módulos externos (no van en la tabla). */
    especial: boolean;
    /** label de la línea o, si no tiene, la etiqueta del producto. */
    nombre: string | null;
    descripcion: string | null;
    /** Referencia del producto. */
    ref: string | null;
    cantidad: string;
    /** subprice (sin IVA). */
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    total: string;
  }>;
  /** total_ttc del presupuesto. */
  total: string;
  /** Variables propias de integros (integros_pdf_variablesDocumento), ya traducidas. */
  variables: VariablesPresupuesto;
  notaPublica: string | null;
  /** Textos configurables del formato (INTEGROS_FMT_COTIZACION_INTRO / _CIERRE). */
  intro: string;
  cierre: string;
  /** Comercial (contacto interno SALESREPFOLL o el autor); null: sin firma. */
  comercial: { nombre: string; correo: string | null; telefono: string | null } | null;
}

export interface VariablesPresupuesto {
  __METODO_PAGO__: string;
  __CONDICION_PAGO__: string;
  __TIEMPO_ENTREGA__: string;
  __FECHA_ENTREGA__: string;
  __VALIDA_HASTA__: string;
  __REF_CLIENTE__: string;
  __REF_PROVEEDOR__: string;
  __PROYECTO__: string;
  __CUENTA_BANCARIA__: string;
  __METODO_ENVIO__: string;
  __ORIGEN__: string;
}

/** Lo que dice el PDF (sin posiciones): lo que se compara con integros. */
export interface ContenidoPresupuestoPdf {
  empresa: string[];
  caja: Array<[string, string]>;
  moneda: string;
  intro: string;
  filas: string[][];
  totales: Array<[string, string]>;
  /** Párrafos de condiciones, nota pública y cierre, en texto plano. */
  condiciones: string[];
  firma: string[];
}

const CERO = Decimal.CERO;
const d = (v: string | null | undefined) => Decimal.desdeValorPhp(v ?? '0');
/** number_format($v, 2, '.', ','). */
const fmt = (v: Decimal) => phpNumberFormat(Number(v.toString()), 2, '.', ',');
/** Tarifa de IVA sin ceros de más: 19.000 → "19", 5.5 → "5.5". */
const tarifa = (v: string) =>
  phpNumberFormat(Number(v), 2, '.', '').replace(/0+$/, '').replace(/\.$/, '');

const NOMBRES_MONEDA: Record<string, string> = {
  COP: 'Peso colombiano',
  USD: 'Dólar estadounidense',
  EUR: 'Euro',
};

/** Etiquetas de las condiciones, en el orden de condicionesHtml. */
const CONDICIONES: Array<[keyof VariablesPresupuesto, string]> = [
  ['__CONDICION_PAGO__', 'Forma de pago'],
  ['__METODO_PAGO__', 'Método de pago'],
  ['__TIEMPO_ENTREGA__', 'Tiempo de entrega'],
  ['__FECHA_ENTREGA__', 'Fecha de entrega'],
  ['__METODO_ENVIO__', 'Método de envío'],
  ['__ORIGEN__', 'Origen'],
  ['__REF_CLIENTE__', 'Referencia cliente'],
  ['__PROYECTO__', 'Proyecto'],
];

/** Párrafos de un texto HTML o plano, sin los vacíos. */
const parrafos = (t: string) =>
  htmlATextoPlano(t)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '');

/**
 * Contenido del PDF como lo arma pdf_cotizacion_simple: empresa, caja Para/Nit/Fecha/Válida
 * hasta, introducción, moneda, filas (Ítem, Código, Descripción, Cantidad, Vr. Unitario, Valor
 * desc., Vr. Bruto), totales (bruto, descuentos si hay, subtotal, IVA por tarifa y total a
 * pagar), condiciones llenas que la nota o el cierre no usen como variable, nota pública, cierre y
 * firma del comercial.
 */
export function contenidoPresupuesto(p: DatosPresupuestoPdf): ContenidoPresupuestoPdf {
  const e = p.empresa;
  const empresa = [e.nombre];
  if (e.nit) empresa.push(`NIT ${e.nit}`);
  if (e.direccion) empresa.push(e.direccion.replace(/\r\n|\n/g, ' '));
  if (e.telefono) empresa.push(`Tel: ${e.telefono}`);
  const ciudad = `${e.ciudad}${e.pais ? ` - ${e.pais}` : ''}`.replace(/^[\s-]+|[\s-]+$/g, '');
  if (ciudad) empresa.push(ciudad);

  const caja: Array<[string, string]> = [
    ['Para :', p.cliente.nombre],
    ['Nit :', p.cliente.nit ?? ''],
    ['Fecha :', p.fecha],
  ];
  if (p.finValidez) caja.push(['Válida hasta :', p.finValidez]);

  let bruto = CERO;
  let descuentos = CERO;
  let subtotal = CERO;
  const ivas = new Map<string, Decimal>();
  const filas: string[][] = [];
  for (const l of p.lineas) {
    if (l.especial) continue;
    // Corrige integros: conserva los saltos de línea de la descripción (sin líneas vacías).
    const lineasDe = (t: string) =>
      sinHtml(t)
        .split('\n')
        .map((x) => x.trim())
        .filter((x) => x !== '')
        .join('\n');
    const etiqueta = lineasDe(l.nombre ?? '');
    const extra = lineasDe(l.descripcion ?? '');
    let desc = etiqueta;
    if (extra !== '' && etiqueta.trim().toLowerCase() !== extra.trim().toLowerCase()) {
      desc = etiqueta !== '' ? `${etiqueta}\n${extra}` : extra;
    }
    const pu = d(l.precio);
    const ht = d(l.subtotal);
    // El bruto se reconstruye desde el neto real de la línea: Total Bruto − Descuentos = Subtotal.
    const conDescuento = d(l.descuento).mayorQue(CERO);
    const b = conDescuento ? pu.multiplicar(d(l.cantidad)).redondear(2) : ht;
    const ds = conDescuento ? b.restar(ht).redondear(2) : CERO;
    bruto = bruto.sumar(b);
    descuentos = descuentos.sumar(ds);
    subtotal = subtotal.sumar(ht);
    const iva = d(l.total).restar(ht);
    if (Number(l.iva) > 0 || iva.absoluto().mayorQue(Decimal.desdeTexto('0.004'))) {
      const tx = tarifa(l.iva);
      ivas.set(tx, (ivas.get(tx) ?? CERO).sumar(iva));
    }
    filas.push([
      String(filas.length + 1),
      l.ref ?? '',
      desc,
      fmt(d(l.cantidad)),
      fmt(pu),
      fmt(ds),
      fmt(ht),
    ]);
  }

  const totales: Array<[string, string]> = [['Total Bruto', fmt(bruto)]];
  if (descuentos.absoluto().mayorQue(CERO)) totales.push(['Descuentos', fmt(descuentos)]);
  totales.push(['Subtotal', fmt(subtotal)]);
  for (const [tx, monto] of [...ivas].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    totales.push([`IVA ${tx}%`, fmt(monto)]);
  }
  totales.push([`Total a Pagar ${p.moneda}`, fmt(d(p.total))]);

  const vars = p.variables as unknown as Record<string, string>;
  const nota = p.notaPublica ?? '';
  const conVariables = nota + p.cierre;
  const condiciones: string[] = [];
  for (const [v, etiqueta] of CONDICIONES) {
    if (vars[v].trim() === '' || conVariables.includes(v)) continue;
    condiciones.push(`${etiqueta}: ${vars[v]}.`);
  }
  if (nota.trim() !== '') condiciones.push(...parrafos(sustituirVariables(nota, vars)));
  if (sinHtml(p.cierre) !== '') condiciones.push(...parrafos(sustituirVariables(p.cierre, vars)));

  const firma: string[] = [];
  if (p.comercial && p.comercial.nombre !== '') {
    firma.push(p.comercial.nombre);
    if (p.comercial.correo) firma.push(p.comercial.correo);
    if (p.comercial.telefono) firma.push(p.comercial.telefono);
  }

  return {
    empresa,
    caja,
    moneda: `${NOMBRES_MONEDA[p.moneda] ?? p.moneda} (${p.moneda})`,
    intro: sinHtml(p.intro) !== '' ? htmlATextoPlano(sustituirVariables(p.intro, vars)) : '',
    filas,
    totales,
    condiciones,
    firma,
  };
}

// ── Dibujo ──

const MM = 72 / 25.4;
const DISENO_W = 178;
const FILA_TOT_H = 5.8;
const GRIS_BORDE = '#d7d7d7';
const GRIS_MARCO = '#c8c8c8';
const GRIS_FONDO = '#e8e8e8';
const ANCHOS = [9, 27, 68, 15, 19, 18, 22];
const TITULOS = [
  'Ítem',
  'Código',
  'Descripción',
  'Cantidad',
  'Vr. Unitario',
  'Valor desc.',
  'Vr. Bruto',
];

export interface OpcionesPdfPresupuesto {
  /** 'A4' o 'LETTER' (MAIN_PDF_FORMAT). */
  papel: 'A4' | 'LETTER';
  /** Logo de la empresa (PNG o JPEG); null: sin logo. */
  logo: Buffer | null;
  /** Imagen de partners del formato (INTEGROS_FMT_COTIZACION_IMAGEN); null: sin imagen. */
  imagen: Buffer | null;
  /** Texto de la marca de agua del borrador (PROPALE_DRAFT_WATERMARK); null: sin marca. */
  marcaAgua: string | null;
}

interface ImagenPdf {
  width: number;
  height: number;
}

/**
 * Presupuesto en PDF con el diseño de pdf_cotizacion_simple (integros): logo y empresa a la
 * izquierda, «Cotización Cliente» y número con la caja Para/Nit/Fecha a la derecha, introducción,
 * imagen de partners, moneda, tabla en rejilla con cabecera gris, totales con el total a pagar
 * resaltado, condiciones, firma del comercial, y marco, «Elaborado por» vertical y paginación en
 * cada hoja. Medidas en mm sobre 178 mm de diseño escalados al papel. Fuente Helvetica (el
 * original incrusta FreeSans, su clon). Los textos HTML configurables se escriben como texto.
 */
export function dibujarPresupuesto(
  c: ContenidoPresupuestoPdf,
  p: Pick<DatosPresupuestoPdf, 'ref' | 'estadoDolibarr'>,
  op: OpcionesPdfPresupuesto,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: op.papel,
      margin: 0,
      bufferPages: true,
      info: { Title: textoPdf(p.ref), Subject: 'Propuesta comercial', Creator: 'erp-node' },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (x: Buffer) => partes.push(x));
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
    const finCuerpo = pageH - margenInf - 5;
    const tam = 8.5;

    const fuente = (negrita = false, t = tam) =>
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(t);
    /** Alto en mm de un texto en un ancho (mm). */
    const alto = (t: string, w: number) =>
      pdf.heightOfString(textoPdf(t), { width: w * MM, lineGap: 0.6 }) / MM;
    const texto = (
      t: string,
      x: number,
      y: number,
      w: number,
      opciones: { align?: 'left' | 'right' | 'center' | 'justify'; h?: number } = {},
    ) => {
      let yy = y;
      if (opciones.h !== undefined) yy = y + Math.max(0, (opciones.h - alto(t, w)) / 2);
      pdf.text(textoPdf(t), x * MM, yy * MM, {
        width: w * MM,
        align: opciones.align ?? 'left',
        lineGap: 0.6,
      });
    };
    const linea = (color: string) => pdf.lineWidth(0.2 * MM).strokeColor(color);
    const abrir = (b: Buffer | null): ImagenPdf | null => {
      if (!b) return null;
      try {
        // openImage existe en pdfkit pero @types/pdfkit no lo declara.
        return (pdf as unknown as { openImage(b: Buffer): ImagenPdf }).openImage(b);
      } catch {
        return null;
      }
    };
    /** integros_pdf_getLogoSize: cabe en maxW × maxH conservando la proporción. */
    const medida = (img: ImagenPdf, maxW: number, maxH: number) => {
      let w = maxW;
      let h = (w * img.height) / img.width;
      if (h > maxH) {
        h = maxH;
        w = (h * img.width) / img.height;
      }
      return { w, h };
    };

    /** Hoja de continuación: título y número a la derecha. */
    const nuevaPagina = (): number => {
      pdf.addPage({ size: op.papel, margin: 0 });
      fuente(true, 11).fillColor('black');
      texto(`Cotización Cliente No. ${p.ref}`, margenIzq, margenSup + 4, util, { align: 'right' });
      return margenSup + 14;
    };
    const asegurar = (y: number, h: number) => (y + h > finCuerpo ? nuevaPagina() : y);

    // ── Encabezado de la primera hoja ──
    const zonaX = X(20);
    const zonaW = W(98);
    let finLogo = 20;
    const logo = abrir(op.logo);
    if (logo) {
      const { w, h } = medida(logo, W(58), 20);
      pdf.image(logo as never, (zonaX + (zonaW - w) / 2) * MM, 20 * MM, {
        width: w * MM,
        height: h * MM,
      });
      finLogo = 20 + h;
    }
    let y = finLogo + 1.5;
    c.empresa.forEach((l, i) => {
      fuente(i === 0, i === 0 ? 10 : 8);
      texto(l, zonaX, y, zonaW, { align: 'center' });
      y += alto(l, zonaW);
    });
    const finEmpresa = y;

    const tx = X(124);
    const tw = derecha - tx;
    fuente(true, 15);
    texto('Cotización Cliente', tx, 22, tw, { align: 'right' });
    fuente(false, 11);
    texto(`No. ${p.ref}`, tx, 28.5, tw, { align: 'right' });
    const etiquetaW = W(24);
    const valorW = tw - etiquetaW - 1.5;
    const cajaY = 38.5;
    let yy = cajaY + 0.8;
    for (const [etiqueta, valor] of c.caja) {
      fuente(false, 8);
      const h = Math.max(4.4, alto(valor, valorW));
      fuente(true, 8);
      texto(etiqueta, tx, yy, etiquetaW, { align: 'right', h });
      fuente(false, 8);
      texto(valor, tx + etiquetaW, yy, valorW, { align: 'right', h });
      yy += h;
    }
    const finCaja = yy + 0.8;
    linea(GRIS_MARCO);
    pdf.rect(tx * MM, cajaY * MM, tw * MM, (finCaja - cajaY) * MM).stroke();
    y = Math.max(finEmpresa, finCaja);

    // ── Introducción e imagen de partners ──
    if (c.intro !== '') {
      fuente();
      y = asegurar(y + 4, Math.min(alto(c.intro, util), 40));
      texto(c.intro, margenIzq, y, util, { align: 'justify' });
      y += alto(c.intro, util);
    }
    const imagen = abrir(op.imagen);
    if (imagen) {
      const { w, h } = medida(imagen, W(140), 40);
      y = asegurar(y + 3, h);
      pdf.image(imagen as never, (margenIzq + (util - w) / 2) * MM, y * MM, {
        width: w * MM,
        height: h * MM,
      });
      y += h;
    }

    // ── Moneda y tabla ──
    y = asegurar(y + 3, 6 + 10 + 8);
    fuente(false, 10);
    texto(c.moneda, margenIzq, y, util, { align: 'right' });
    y += 7;
    const cabezaTabla = (y0: number): number => {
      const h = 6.5;
      linea(GRIS_BORDE);
      fuente(true);
      let x = margenIzq;
      TITULOS.forEach((t, i) => {
        pdf.rect(x * MM, y0 * MM, anchos[i] * MM, h * MM).fillAndStroke(GRIS_FONDO, GRIS_BORDE);
        pdf.fillColor('black');
        texto(t, x, y0, anchos[i], { align: 'center', h });
        x += anchos[i];
      });
      return y0 + h;
    };
    y = cabezaTabla(y);
    const padV = 1.3;
    for (const fila of c.filas) {
      fuente();
      const textoH = Math.max(...fila.map((celda, i) => alto(celda, anchos[i] - 2)));
      const filaH = Math.max(textoH + 2 * padV, 6.5);
      if (y + filaH > finCuerpo) y = cabezaTabla(nuevaPagina());
      let x = margenIzq;
      linea(GRIS_BORDE);
      fila.forEach((celda, i) => {
        const w = anchos[i];
        pdf.rect(x * MM, y * MM, w * MM, filaH * MM).stroke();
        fuente();
        if (i === 2) texto(celda, x + 1, y + padV, w - 2);
        else {
          const align = i === 0 ? 'center' : i === 1 ? 'left' : 'right';
          texto(celda, x + (i === 1 ? 1 : 0.5), y, w - 1.5, { align, h: filaH });
        }
        x += w;
      });
      y += filaH;
    }

    // ── Totales ──
    y = asegurar(y + 4, c.totales.length * FILA_TOT_H);
    const fondoX = X(134);
    const totEtiquetaW = W(33);
    const valX = fondoX + totEtiquetaW;
    const totValorW = derecha - 2 - valX;
    c.totales.forEach(([etiqueta, valor], i) => {
      const ry = y + i * FILA_TOT_H;
      if (i === c.totales.length - 1) {
        pdf.rect(fondoX * MM, ry * MM, (derecha - fondoX) * MM, FILA_TOT_H * MM).fill(GRIS_FONDO);
        pdf.fillColor('black');
      }
      fuente(true);
      texto(etiqueta, fondoX, ry, totEtiquetaW, { align: 'right', h: FILA_TOT_H });
      fuente();
      texto(valor, valX, ry, totValorW, { align: 'right', h: FILA_TOT_H });
    });
    y += c.totales.length * FILA_TOT_H;

    // ── Condiciones, nota y cierre ──
    if (c.condiciones.length > 0) {
      y += 7;
      fuente();
      for (const parrafo of c.condiciones) {
        const h = alto(parrafo, util);
        y = asegurar(y, h);
        texto(parrafo, margenIzq, y, util);
        y += h + 1.6;
      }
    }

    // ── Firma del comercial ──
    if (c.firma.length > 0) {
      fuente();
      const h = c.firma.reduce((s, l) => s + alto(l, W(90)), 0) + 2;
      y = asegurar(y + 8, h);
      c.firma.forEach((l, i) => {
        fuente(i === 0);
        texto(l, margenIzq, y, W(90));
        y += alto(l, W(90));
      });
    }

    // ── Marco, texto vertical, paginación y marca de agua en cada hoja ──
    const rango = pdf.bufferedPageRange();
    const total = rango.count;
    const marcoX = margenIzq - 2;
    const marcoY = margenSup + 1.5;
    const marcoW = derecha + 6 - marcoX;
    const marcoH = pageH - margenInf - marcoY;
    for (let i = 0; i < total; i++) {
      pdf.switchToPage(rango.start + i);
      linea(GRIS_MARCO);
      pdf.roundedRect(marcoX * MM, marcoY * MM, marcoW * MM, marcoH * MM, 2.2 * MM).stroke();
      const vx = derecha + 3.2;
      const vy = 165;
      pdf.save();
      pdf.rotate(-90, { origin: [vx * MM, vy * MM] });
      fuente(true, 6.5).fillColor('#3c3c3c');
      pdf.text('Elaborado por: Integros365 S.A.S.', vx * MM, (vy - 2.3) * MM, { lineBreak: false });
      pdf.restore();
      pdf.fillColor('black');
      if (total > 1) {
        fuente(false, 6.5);
        texto(`Página ${i + 1} / ${total}`, margenIzq, pageH - margenInf - 4.5, util, {
          align: 'right',
        });
      }
      if (op.marcaAgua && p.estadoDolibarr === 0) {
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
