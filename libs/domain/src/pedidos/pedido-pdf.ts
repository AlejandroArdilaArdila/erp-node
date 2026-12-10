import { htmlATextoPlano, sinHtml, sustituirVariables } from '@erp/dolibarr';
import { Decimal, phpNumberFormat, textoPdf } from '@erp/shared';
import PDFDocument from 'pdfkit';

/** Variables propias de integros (integros_pdf_variablesDocumento), ya traducidas. */
export interface VariablesPedido {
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

/** Datos del pedido para el PDF (pdf_orden_venta_simple de integros). */
export interface DatosPedidoPdf {
  ref: string;
  /** date_commande 'AAAA-MM-DD'. */
  fecha: string | null;
  /** date_creation 'AAAA-MM-DD HH:MM:SS'. */
  creacion: string | null;
  /** date_livraison 'AAAA-MM-DD'. */
  entrega: string | null;
  empresa: {
    nombre: string;
    nit: string;
    direccion: string;
    telefono: string;
    ciudad: string;
    pais: string;
    correo: string;
    /** LEGAL_MENTIONS, una entrada por renglón. */
    menciones: string[];
  };
  cliente: {
    nombre: string;
    nit: string | null;
    telefono: string | null;
    direccion: string | null;
    /** Nombre de la ciudad (el town numérico ya resuelto en c_ciudades_fe). */
    ciudad: string | null;
    pais: string | null;
  };
  lineas: Array<{
    ref: string | null;
    /** label de la línea o, si no tiene, el del producto. */
    nombre: string | null;
    descripcion: string | null;
    /** special_code (99: regalo de una promoción). */
    especial: number;
    cantidad: string;
    /** subprice (sin IVA). */
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
    /** total_localtax1 (INC). */
    inc: string;
  }>;
  totalSinIva: string;
  total: string;
  /** Forma de pago (condición) y medio de pago, ya traducidos como en Dolibarr. */
  formaPago: string;
  medioPago: string;
  variables: VariablesPedido;
  notaPublica: string | null;
  /** ORDER_FREE_TEXT (Configuración → Pedidos). */
  textoLibre: string;
}

/** Lo que dice el PDF (sin posiciones): lo que se compara con integros. */
export interface ContenidoPedidoPdf {
  titulo: string;
  numero: string;
  empresa: string[];
  fechas: Array<[string, string]>;
  /** [etiqueta, valor] o [etiqueta, valor, etiqueta 2, valor 2]. */
  cliente: string[][];
  filas: string[][];
  /** [etiqueta, valor, resaltado]. */
  totales: Array<[string, string]>;
  letras: string;
  forma: string;
  medio: string;
  observaciones: string;
  menciones: string[];
}

const CERO = Decimal.CERO;
const d = (v: string | null | undefined) => Decimal.desdeValorPhp(v ?? '0');
/** number_format($v, 2, '.', ','). */
const fmt = (v: Decimal) => phpNumberFormat(v.aNumero(), 2, '.', ',');
/** fmtTarifa: tarifa sin ceros de más (19.000 → "19", 5.5 → "5.5"). */
const tarifa = (v: string) =>
  phpNumberFormat(Number(v), 2, '.', '').replace(/0+$/, '').replace(/\.$/, '');
/** 'AAAA-MM-DD…' → 'DD/MM/AAAA'. */
const dma = (f: string | null) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '');
/** 'AAAA-MM-DD HH:MM…' → 'DD/MM/AAAA, HH:MM'. */
const dmaHora = (f: string | null) => (f ? `${dma(f)}, ${f.slice(11, 16) || '00:00'}` : '');
const sinSaltos = (t: string) => t.replace(/\r\n|\n/g, ' ');

/**
 * Texto de una línea sin HTML. Corrige integros: conserva los saltos de línea de la
 * descripción (sin líneas vacías); integros los juntaba en una sola línea.
 */
const textoLinea = (t: string) =>
  sinHtml(t)
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x !== '')
    .join('\n');

/**
 * Contenido del PDF como lo arma pdf_orden_venta_simple: encabezado de la empresa, caja
 * «Orden de Venta» con el número, fechas (fecha, generación, entrega), cliente, filas (Ítem,
 * Código, Descripción, Cantidad, Vr. Unitario, Valor desc., Vr. Bruto, Vr. Total), totales
 * (bruto, IVA por tarifa, INC y total), valor en letras, forma y medio de pago y
 * observaciones (referencia del cliente, método de pago, proyecto, nota pública y el texto libre
 * de los pedidos). Las retenciones e impuestos de los campos adicionales del pedido no están en
 * mercaboy (llx_commande_extrafields no los tiene), así que no se muestran.
 */
export function contenidoPedido(p: DatosPedidoPdf): ContenidoPedidoPdf {
  const e = p.empresa;
  const empresa = [e.nombre];
  if (e.nit) empresa.push(`NIT ${e.nit}`);
  if (e.direccion) empresa.push(sinSaltos(e.direccion));
  if (e.telefono) empresa.push(`Tel: ${e.telefono}`);
  const ciudad = `${e.ciudad}${e.pais ? ` - ${e.pais}` : ''}`.replace(/^[\s-]+|[\s-]+$/g, '');
  if (ciudad) empresa.push(ciudad);
  if (e.correo) empresa.push(e.correo);

  const fechas: Array<[string, string]> = [
    ['Fecha', dma(p.fecha)],
    ['Generación', dmaHora(p.creacion ?? p.fecha)],
  ];
  if (p.entrega) fechas.push(['Entrega', dma(p.entrega)]);

  const c = p.cliente;
  const ciudadCliente = `${c.ciudad ?? ''}${c.pais ? ` - ${c.pais}` : ''}`.replace(
    /^[\s-]+|[\s-]+$/g,
    '',
  );
  const cliente = [
    ['Señores', c.nombre],
    ['NIT', c.nit ?? '', 'Teléfono', c.telefono ?? ''],
    ['Dirección', sinSaltos(c.direccion ?? ''), 'Ciudad', ciudadCliente],
  ];

  const ivas = new Map<string, Decimal>();
  let inc = CERO;
  const filas: string[][] = [];
  for (const l of p.lineas) {
    const etiqueta = textoLinea(l.nombre ?? '');
    const extra = textoLinea(l.descripcion ?? '');
    let desc =
      etiqueta !== '' && extra !== '' && etiqueta.toLowerCase() !== extra.toLowerCase()
        ? `${etiqueta}. ${extra}`
        : etiqueta || extra;
    if (l.especial === 99) desc = `REGALO PROMO: ${desc}`;
    const pu = d(l.precio);
    const bruto = d(l.subtotal);
    // Descuento a partir del % (restar total_ht de subprice*qty deja residuos de redondeo).
    const descuento = pu
      .multiplicar(d(l.cantidad))
      .multiplicar(d(l.descuento))
      .dividir(Decimal.desdeTexto('100'))
      .redondear(2);
    const iva = d(l.totalIva);
    const incLinea = d(l.inc);
    if (Number(l.iva) > 0 || iva.aNumero() !== 0) {
      const tx = tarifa(l.iva);
      ivas.set(tx, (ivas.get(tx) ?? CERO).sumar(iva));
    }
    inc = inc.sumar(incLinea);
    filas.push([
      String(filas.length + 1),
      l.ref ?? '',
      desc,
      fmt(d(l.cantidad)),
      fmt(pu),
      fmt(descuento),
      fmt(bruto),
      fmt(bruto.sumar(iva).sumar(incLinea)),
    ]);
  }

  const totales: Array<[string, string]> = [['Total Bruto', fmt(d(p.totalSinIva))]];
  for (const [tx, monto] of [...ivas].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    totales.push([`IVA ${tx}%`, fmt(monto)]);
  }
  if (ivas.size === 0) totales.push(['IVA', fmt(CERO)]);
  if (inc.aNumero() !== 0) totales.push(['INC', fmt(inc)]);
  totales.push(['Total', fmt(d(p.total))]);

  // Observaciones: lo que la nota pública no use ya como variable, la nota y el texto libre.
  const v = p.variables;
  const nota = p.notaPublica ?? '';
  const obs: string[] = [];
  if (v.__REF_CLIENTE__ !== '' && !nota.includes('__REF_CLIENTE__')) {
    obs.push(`Referencia cliente: ${v.__REF_CLIENTE__}`);
  }
  if (
    v.__METODO_PAGO__ !== '' &&
    !p.medioPago.toLowerCase().includes(v.__METODO_PAGO__.toLowerCase()) &&
    !nota.includes('__METODO_PAGO__')
  ) {
    obs.push(`Método de pago: ${v.__METODO_PAGO__}`);
  }
  if (v.__PROYECTO__ !== '' && !nota.includes('__PROYECTO__')) {
    obs.push(`Proyecto: ${v.__PROYECTO__}`);
  }
  const vars = v as unknown as Record<string, string>;
  const notaTexto = htmlATextoPlano(sustituirVariables(nota, vars));
  if (notaTexto !== '') obs.push(notaTexto);
  if (p.textoLibre.trim() !== '') {
    // Como integros: el texto libre lleva las variables de Dolibarr (aquí el remitente), no las
    // propias del formato.
    const libre = htmlATextoPlano(
      sustituirVariables(p.textoLibre, { __FROM_NAME__: e.nombre, __FROM_EMAIL__: e.correo }),
    );
    if (libre !== '') obs.push(libre);
  }

  return {
    titulo: 'Orden de Venta',
    numero: `No. ${p.ref}`,
    empresa,
    fechas,
    cliente,
    filas,
    totales,
    letras: valorEnLetras(d(p.total)),
    forma: p.formaPago,
    medio: p.medioPago,
    observaciones: obs.join('\n'),
    menciones: e.menciones,
  };
}

// ── Valor en letras ──

const UNIDADES = [
  '',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
  'once',
  'doce',
  'trece',
  'catorce',
  'quince',
  'dieciséis',
  'diecisiete',
  'dieciocho',
  'diecinueve',
  'veinte',
  'veintiuno',
  'veintidós',
  'veintitrés',
  'veinticuatro',
  'veinticinco',
  'veintiséis',
  'veintisiete',
  'veintiocho',
  'veintinueve',
];
const DECENAS: Record<number, string> = {
  3: 'treinta',
  4: 'cuarenta',
  5: 'cincuenta',
  6: 'sesenta',
  7: 'setenta',
  8: 'ochenta',
  9: 'noventa',
};
const CENTENAS = [
  '',
  'ciento',
  'doscientos',
  'trescientos',
  'cuatrocientos',
  'quinientos',
  'seiscientos',
  'setecientos',
  'ochocientos',
  'novecientos',
];

/** «veintiuno mil» → «veintiún mil», «ciento uno millones» → «ciento un millones». */
const apocope = (t: string) => t.replace(/veintiuno$/u, 'veintiún').replace(/(^|\s)uno$/u, '$1un');

function tresCifras(n: number): string {
  if (n === 100) return 'cien';
  const out: string[] = [];
  let r = n;
  if (r >= 100) {
    out.push(CENTENAS[Math.floor(r / 100)]);
    r %= 100;
  }
  if (r >= 30) out.push(`${DECENAS[Math.floor(r / 10)]}${r % 10 ? ` y ${UNIDADES[r % 10]}` : ''}`);
  else if (r > 0) out.push(UNIDADES[r]);
  return out.join(' ');
}

function enteroALetras(n: number): string {
  if (n === 0) return 'cero';
  const grupo = (divisor: number, uno: string, varios: string, resto: (r: number) => string) => {
    const m = Math.floor(n / divisor);
    const r = n % divisor;
    return `${m === 1 ? uno : `${apocope(enteroALetras(m))} ${varios}`}${r ? ` ${resto(r)}` : ''}`;
  };
  if (n >= 1e12) return grupo(1e12, 'un billón', 'billones', enteroALetras);
  if (n >= 1e6) return grupo(1e6, 'un millón', 'millones', enteroALetras);
  if (n >= 1000) {
    const m = Math.floor(n / 1000);
    const r = n % 1000;
    return `${m === 1 ? 'mil' : `${apocope(tresCifras(m))} mil`}${r ? ` ${tresCifras(r)}` : ''}`;
  }
  return tresCifras(n);
}

/** «Un millón quinientos mil pesos m/cte con sesenta y cuatro cent.» (valorEnLetras). */
export function valorEnLetras(monto: Decimal): string {
  const m = monto.absoluto().redondear(2);
  const entero = Math.floor(m.aNumero());
  const centavos = Math.round(m.restar(Decimal.desdeTexto(String(entero))).aNumero() * 100);
  let t = apocope(enteroALetras(entero));
  // Corrige integros: «un billón de pesos», no «un billón pesos».
  t += ` ${/(millón|millones|billón|billones)$/u.test(t) ? 'de ' : ''}pesos m/cte`;
  if (centavos > 0) t += ` con ${apocope(enteroALetras(centavos))} cent.`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// ── Dibujo ──

const MM = 72 / 25.4;
const DISENO_W = 178;
const COL_DER_X = 134.5;
const FILA_TOT_H = 5.6;
const ANCHOS = [7, 24, 71, 12, 16, 15, 16.5, 16.5];
const TITULOS = [
  'Ítem',
  'Código',
  'Descripción',
  'Cantidad',
  'Vr. Unitario',
  'Valor desc.',
  'Vr. Bruto',
  'Vr. Total',
];
/** Alineación y si va arriba (true) o centrada en el alto de la fila, por columna. */
const COLUMNAS: Array<['left' | 'center' | 'right', boolean]> = [
  ['center', false],
  ['left', true],
  ['left', true],
  ['right', true],
  ['right', false],
  ['right', false],
  ['right', false],
  ['right', false],
];
const GRIS_190 = '#bebebe';
const GRIS_200 = '#c8c8c8';
const GRIS_210 = '#d2d2d2';
const GRIS_215 = '#d7d7d7';

export interface OpcionesPdfPedido {
  /** 'A4' o 'LETTER' (MAIN_PDF_FORMAT). */
  papel: 'A4' | 'LETTER';
  /** Logo de la empresa (PNG o JPEG); null: sin logo. */
  logo: Buffer | null;
}

interface ImagenPdf {
  width: number;
  height: number;
}

/**
 * Pedido en PDF con el diseño de pdf_orden_venta_simple (integros): logo, empresa centrada y
 * caja «Orden de Venta» con el número; caja del cliente y caja de fechas; tabla de líneas con
 * columnas separadas; resumen anclado sobre el pie (total de ítems, valor en letras, forma y
 * medio de pago, observaciones y totales en rejilla); menciones legales, marco redondeado,
 * «Elaborado por» vertical y paginación en cada hoja. Medidas en mm sobre 178 mm de diseño
 * escaladas al papel. Fuente Helvetica (el original incrusta FreeSans, su clon).
 */
export function dibujarPedido(
  c: ContenidoPedidoPdf,
  p: Pick<DatosPedidoPdf, 'ref'>,
  op: OpcionesPdfPedido,
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const pdf = new PDFDocument({
      size: op.papel,
      margin: 0,
      bufferPages: true,
      info: { Title: textoPdf(p.ref), Subject: 'Pedido', Creator: 'erp-node' },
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
    const finTabla = margenIzq + anchos.reduce((s, w) => s + w, 0);

    const fuente = (negrita: boolean, t: number) =>
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(t);
    const alto = (t: string, w: number) =>
      pdf.heightOfString(textoPdf(t), { width: w * MM, lineGap: 0.4 }) / MM;
    const texto = (
      t: string,
      x: number,
      y: number,
      w: number,
      o: { align?: 'left' | 'right' | 'center'; h?: number; unaLinea?: boolean } = {},
    ) => {
      const yy = o.h !== undefined ? y + Math.max(0, (o.h - alto(o.unaLinea ? 'X' : t, w)) / 2) : y;
      pdf.text(textoPdf(t), x * MM, yy * MM, {
        width: w * MM,
        align: o.align ?? 'left',
        lineGap: 0.4,
        ...(o.unaLinea ? { lineBreak: false, ellipsis: true, height: alto('X', w) * MM } : {}),
      });
    };
    const trazo = (color: string, ancho = 0.2) => pdf.lineWidth(ancho * MM).strokeColor(color);
    const recta = (x1: number, y1: number, x2: number, y2: number) =>
      pdf
        .moveTo(x1 * MM, y1 * MM)
        .lineTo(x2 * MM, y2 * MM)
        .stroke();

    let logo: ImagenPdf | null = null;
    if (op.logo) {
      try {
        // openImage existe en pdfkit pero @types/pdfkit no lo declara.
        logo = (pdf as unknown as { openImage(b: Buffer): ImagenPdf }).openImage(op.logo);
      } catch {
        logo = null;
      }
    }

    // Pie: menciones legales centradas, pegadas al borde inferior del marco.
    const legalW = W(166);
    fuente(false, 6);
    const legal = c.menciones.join('\n');
    const legalH = legal !== '' ? alto(legal, legalW) : 0;
    const legalY = pageH - margenInf - 3 - legalH;
    const finCuerpo = legalY - 8;

    /** Encabezado de cada hoja; devuelve la Y donde empieza la tabla. */
    const encabezado = (): number => {
      const colX = X(COL_DER_X);
      const colW = derecha - colX;
      pdf.fillColor('black');
      if (logo) {
        const zonaW = W(36);
        let w = zonaW;
        let h = (w * logo.height) / logo.width;
        if (h > 20) {
          h = 20;
          w = (h * logo.width) / logo.height;
        }
        pdf.image(logo as never, (X(16) + (zonaW - w) / 2) * MM, (16 + (20 - h) / 2) * MM, {
          width: w * MM,
          height: h * MM,
        });
      }
      let y = 16.5;
      c.empresa.forEach((l, i) => {
        fuente(i === 0, 7.5);
        texto(l, X(50), y, W(56), { align: 'center' });
        y += alto(l, W(56));
      });

      // Caja del número
      trazo(GRIS_190);
      pdf.rect(colX * MM, 21.8 * MM, colW * MM, 12.4 * MM).stroke();
      fuente(false, 9.5);
      texto(c.titulo, colX, 23.6, colW, { align: 'center', h: 4.4 });
      fuente(true, 8.5);
      texto(c.numero, colX, 28, colW, { align: 'center', h: 4 });

      // Caja de fechas
      const fy = 42.4;
      const etiquetaW = W(19);
      const cabezaH = 4.6;
      const filaH = 4.9;
      const fh = cabezaH + c.fechas.length * filaH;
      trazo(GRIS_190);
      pdf.rect(colX * MM, fy * MM, colW * MM, fh * MM).stroke();
      recta(colX, fy + cabezaH, colX + colW, fy + cabezaH);
      recta(colX + etiquetaW, fy + cabezaH, colX + etiquetaW, fy + fh);
      fuente(true, 7);
      texto('Fecha Orden de Venta', colX, fy, colW, { align: 'center', h: cabezaH });
      c.fechas.forEach(([etiqueta, valor], i) => {
        const ry = fy + cabezaH + i * filaH;
        fuente(true, 7);
        texto(etiqueta, colX, ry, etiquetaW, { align: 'center', h: filaH });
        fuente(false, 7);
        texto(valor, colX + etiquetaW, ry, colW - etiquetaW, { align: 'center', h: filaH });
      });

      // Caja del cliente
      const cx = margenIzq;
      const cy = 46.4;
      const cw = W(112);
      const rh = 4.1;
      const valX = cx + W(21.7);
      const etiqueta2X = cx + W(58);
      const val2X = cx + W(79);
      trazo(GRIS_190);
      pdf.rect(cx * MM, cy * MM, cw * MM, (c.cliente.length * rh + 0.6) * MM).stroke();
      c.cliente.forEach((f, i) => {
        const ry = cy + 0.3 + i * rh;
        fuente(true, 7.5);
        texto(f[0], cx + 1, ry, valX - cx - 1, { h: rh, unaLinea: true });
        fuente(false, 7.5);
        if (f.length === 2) {
          texto(f[1], valX, ry, cx + cw - valX - 1, { h: rh, unaLinea: true });
        } else {
          texto(f[1], valX, ry, etiqueta2X - valX - 1, { h: rh, unaLinea: true });
          fuente(true, 7.5);
          texto(f[2], etiqueta2X, ry, val2X - etiqueta2X, { h: rh, unaLinea: true });
          fuente(false, 7.5);
          texto(f[3], val2X, ry, cx + cw - val2X - 1, { h: rh, unaLinea: true });
        }
        // Subrayado bajo los valores, no bajo las etiquetas.
        if (i < c.cliente.length - 1) {
          const ly = ry + rh;
          if (f.length > 2 && c.cliente[i + 1].length > 2) {
            recta(valX, ly, etiqueta2X - 1, ly);
            recta(val2X - 1, ly, cx + cw - 1, ly);
          } else {
            recta(valX, ly, cx + cw - 1, ly);
          }
        }
      });
      return Math.max(fy + fh, cy + c.cliente.length * rh + 0.6) + 6.5;
    };

    const cabezaTabla = (y: number): number => {
      const h = 4.6;
      fuente(true, 7);
      let x = margenIzq;
      TITULOS.forEach((t, i) => {
        texto(t, x, y, anchos[i], { align: 'center', h });
        x += anchos[i];
      });
      trazo(GRIS_215, 0.5);
      recta(margenIzq, y, finTabla, y);
      trazo(GRIS_190);
      recta(margenIzq, y + h, finTabla, y + h);
      return y + h;
    };
    const lineasColumnas = (arriba: number, abajo: number) => {
      trazo(GRIS_190);
      let x = margenIzq;
      recta(x, arriba, x, abajo);
      for (const w of anchos) {
        x += w;
        recta(x, arriba, x, abajo);
      }
      recta(margenIzq, abajo, finTabla, abajo);
    };

    // Medida del resumen (bloques de texto a la izquierda, totales a la derecha).
    const textoW = W(116);
    const bloques: Array<[string, string, number, number]> = [
      ['Valor en Letras:', c.letras, 6.5, 3],
      ['Forma de pago:', c.forma || '-', 8.5, 2],
      ['Medio de pago:', c.medio || '-', 6.5, 3],
      ['Observaciones:', c.observaciones, 6.5, 1.5],
    ];
    let resumenH = 6.5;
    for (const [, valor, tam, sangria] of bloques) {
      fuente(false, tam);
      resumenH += 4.8 + alto(valor || ' ', textoW - sangria) + 1.5;
    }
    resumenH = Math.max(resumenH, c.totales.length * FILA_TOT_H) + 1;

    // ── Primera hoja y líneas ──
    let arriba = encabezado();
    let y = cabezaTabla(arriba);
    const padV = 1.2;
    for (const fila of c.filas) {
      fuente(false, 7);
      const textoH = Math.max(...fila.map((celda, i) => alto(celda, anchos[i])));
      const filaH = Math.max(textoH + 2 * padV, 6);
      if (y + filaH > finCuerpo) {
        lineasColumnas(arriba, finCuerpo);
        pdf.addPage({ size: op.papel, margin: 0 });
        arriba = encabezado();
        y = cabezaTabla(arriba);
      }
      let x = margenIzq;
      fuente(false, 7);
      fila.forEach((celda, i) => {
        const [align, alInicio] = COLUMNAS[i];
        if (alInicio) texto(celda, x, y + padV, anchos[i], { align });
        else texto(celda, x, y, anchos[i], { align, h: filaH });
        x += anchos[i];
      });
      trazo(GRIS_210);
      recta(margenIzq, y + filaH, finTabla, y + filaH);
      y += filaH;
    }

    // El resumen se ancla sobre el pie; si no cabe bajo las líneas va a una hoja nueva.
    let resumenY = finCuerpo - resumenH;
    const finLineas = resumenY - 2.5;
    if (y > finLineas) {
      lineasColumnas(arriba, y);
      pdf.addPage({ size: op.papel, margin: 0 });
      resumenY = encabezado();
    } else {
      lineasColumnas(arriba, finLineas);
    }

    // ── Resumen ──
    pdf.fillColor('black');
    fuente(true, 9.5);
    const etiquetaItems = 'Total items: ';
    texto(etiquetaItems, margenIzq, resumenY + 0.5, util);
    const anchoEtiqueta = pdf.widthOfString(etiquetaItems) / MM + 0.5;
    fuente(false, 9.5);
    texto(String(c.filas.length), margenIzq + anchoEtiqueta, resumenY + 0.5, 20);
    let by = resumenY + 6.5;
    for (const [etiqueta, valor, tam, sangria] of bloques) {
      fuente(true, 9.5);
      texto(etiqueta, margenIzq, by, textoW);
      by += 4.8;
      fuente(false, tam);
      texto(valor, margenIzq + sangria, by, textoW - sangria);
      by += alto(valor || ' ', textoW - sangria) + 1.5;
    }
    const tx = X(COL_DER_X);
    const tw = derecha - tx;
    const etiquetaTotW = W(28.5);
    trazo(GRIS_200);
    c.totales.forEach(([etiqueta, valor], i) => {
      const ry = resumenY + i * FILA_TOT_H;
      pdf.rect(tx * MM, ry * MM, etiquetaTotW * MM, FILA_TOT_H * MM).stroke();
      pdf
        .rect((tx + etiquetaTotW) * MM, ry * MM, (tw - etiquetaTotW) * MM, FILA_TOT_H * MM)
        .stroke();
      fuente(i === 0 || i === c.totales.length - 1, 7);
      texto(etiqueta, tx + 1, ry, etiquetaTotW - 2, { h: FILA_TOT_H });
      fuente(false, 7);
      texto(valor, tx + etiquetaTotW + 1, ry, tw - etiquetaTotW - 2, {
        align: 'right',
        h: FILA_TOT_H,
      });
    });

    // ── Pie, marco, texto vertical y paginación en cada hoja ──
    const rango = pdf.bufferedPageRange();
    const total = rango.count;
    const marcoX = margenIzq - 3;
    const marcoY = margenSup - 0.5;
    const marcoW = derecha + 7 - marcoX;
    const marcoH = pageH - margenInf - marcoY;
    for (let i = 0; i < total; i++) {
      pdf.switchToPage(rango.start + i);
      pdf.fillColor('black');
      if (legal !== '') {
        fuente(false, 6);
        texto(legal, X(20), legalY, legalW, { align: 'center' });
      }
      trazo(GRIS_200);
      pdf.roundedRect(marcoX * MM, marcoY * MM, marcoW * MM, marcoH * MM, 2.2 * MM).stroke();
      const vx = derecha + 3.8;
      const vy = 190;
      pdf.save();
      pdf.rotate(-90, { origin: [vx * MM, vy * MM] });
      fuente(false, 5).fillColor('#505050');
      pdf.text('Elaborado por: Integros365 S.A.S.', vx * MM, (vy - 1.8) * MM, { lineBreak: false });
      pdf.restore();
      pdf.fillColor('black');
      if (total > 1) {
        fuente(false, 6);
        texto(`Página ${i + 1} / ${total}`, margenIzq, pageH - margenInf - 3.2, util, {
          align: 'right',
        });
      }
    }
    pdf.end();
  });
}
