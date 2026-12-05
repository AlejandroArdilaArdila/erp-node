import {
  PhpDecimal,
  type PhpJson,
  phpHtmlEntityDecode,
  phpJsonDecode,
  phpJsonEncode,
  phpNumberFormat,
  phpRound,
} from '@erp/shared';

import { type DatosSustitucion, sustituir } from './envio-dian-sustituciones.js';

/**
 * JSON que se manda al facturador electrónico al enviar un documento a la DIAN:
 * port de integrosJsonDianParaEnvio() de Dolibarr (custom/integros/lib/facturacion_dian.lib.php)
 * y de lo que llama (integrosCompletarJsonFacturador, integrosCompletarJsonPdf,
 * integrosRetencionesJsonPdf, getPesoPdf, pdf_simple::observaciones…).
 *
 * Completa el json_dian de la transacción con los datos de la representación gráfica
 * (nota de facturación, embalaje, orden de compra, peso, observaciones, retenciones y neto)
 * y lo devuelve como lo escribe json_encode(…, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES).
 *
 * Variables de sustitución en la nota pública y en el texto libre (INVOICE_FREE_TEXT), como
 * __METODO_PAGO__ o __MYCOMPANY_NAME__: envio-dian-sustituciones.ts. Las que todavía no están
 * portadas dan `noSoportado` y el documento no se envía (nunca sale una factura con
 * observaciones distintas a las de Dolibarr).
 */

/** Datos de la factura que usa el completado (lo que cargan fetch(), fetch_optionals() y fetch_lines()). */
export interface FacturaParaEnvio {
  id: number;
  /** 0 factura, 2 nota crédito… */
  type: number;
  totalHt: unknown;
  totalTva: unknown;
  totalTtc: unknown;
  refClient: string | null;
  notePublic: string | null;
  /** ref y título del proyecto, si la factura tiene uno que existe. */
  proyecto: { ref: string; title: string | null } | null;
  /** array_options de la factura (sin el prefijo options_). */
  extras: {
    nota_facturacion: unknown;
    orden_compra: unknown;
    retefuente: unknown;
    reteiva: unknown;
    reteica: unknown;
  };
  /** Líneas (fetch_lines): producto, cantidad y unidades de peso del producto. */
  lineas: Array<{ fkProduct: unknown; qty: unknown; unidadPeso: unknown; unidadMedida: unknown }>;
  /** Líneas con sus retenciones (facturedet ⋈ facturedet_extrafields). */
  retencionesLineas: Array<{
    total_ht: unknown;
    total_tva: unknown;
    retefuente: unknown;
    reteiva: unknown;
    ica: unknown;
  }>;
  /** INVOICE_FREE_TEXT ('' si no está configurado). */
  textoLibre: string;
  /** Datos de las variables de sustitución; solo se cargan si la nota o el texto libre las usan. */
  sustitucion?: DatosSustitucion | null;
}

/** Embalaje (extrafield unidad_embalaje) por ref de producto, ya recortado; null si no tiene. */
export type BuscarEmbalaje = (ref: string) => Promise<string | null>;

export type ResultadoJsonEnvio =
  { ok: true; json: string; cambio: boolean } | { ok: false; noSoportado: string };

type Arr = Map<number | string, PhpJson>;
const esArr = (v: unknown): v is Arr => v instanceof Map;

/** (float) de PHP sobre un valor de la base o del JSON. */
function flotante(v: unknown): number {
  if (v instanceof PhpDecimal) return v.valor;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const m = /^[ \t\n\r\v\f]*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/.exec(v);
  return m ? Number(m[1]) : 0;
}

/** trim() de PHP (espacio, \t, \n, \r, \0, \x0B). */
export const trimPhp = (s: string) => trimChars(s, ' \t\n\r\0\u000b');
/** (string) de PHP para valores escalares de la base o del JSON. */
function texto(v: unknown): string {
  if (v === null || v === undefined || v === false) return '';
  if (v === true) return '1';
  if (v instanceof PhpDecimal) return phpJsonEncode(v);
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return '';
}
/** empty() de PHP para valores escalares. */
const vacio = (v: unknown) =>
  v === null || v === undefined || v === false || v === '' || v === '0' || v === 0 || v === 0n;

/**
 * integrosJsonDianParaEnvio($factura): JSON completado para enviar. Si el json_dian no es
 * un documento ({"dataFactura": {...}}) se devuelve tal cual, como Dolibarr.
 */
export async function jsonDianParaEnvio(
  original: string,
  factura: FacturaParaEnvio | null,
  buscarEmbalaje: BuscarEmbalaje,
): Promise<ResultadoJsonEnvio> {
  if (original === '' || factura === null) return { ok: true, json: original, cambio: false };
  const data = phpJsonDecode(original);
  if (!esArr(data) || !esArr(data.get('dataFactura'))) {
    return { ok: true, json: original, cambio: false };
  }
  const completado = await completarJsonFacturador(data, factura, buscarEmbalaje);
  if ('noSoportado' in completado) return { ok: false, noSoportado: completado.noSoportado };
  // Como JSON_UNESCAPED_UNICODE: PHP igual escapa U+2028 y U+2029.
  const json = phpJsonEncode(completado.data).replace(/[\u2028\u2029]/g, (c) =>
    c === '\u2028' ? '\\u2028' : '\\u2029',
  );
  return { ok: true, json, cambio: json !== original };
}

/** integrosCompletarJsonFacturador($data, $factura). */
async function completarJsonFacturador(
  data: Arr,
  factura: FacturaParaEnvio,
  buscarEmbalaje: BuscarEmbalaje,
): Promise<{ data: Arr } | { noSoportado: string }> {
  notaFacturacion(data, factura);
  const df = data.get('dataFactura') as Arr;
  // Embalaje del producto en "um" si el JSON lo trae vacío.
  const lineas = df.get('invoice_lines');
  if (esArr(lineas)) {
    for (const [i, ln] of lineas) {
      if (!esArr(ln)) continue;
      const um = ln.get('um');
      if (!ln.has('um') || um === null || um === '') {
        ln.set('um', await buscarEmbalaje(trimPhp(texto(ln.get('ref') ?? ''))));
        lineas.set(i, ln);
      }
    }
  }
  df.set('ordenCompra', trimPhp(texto(factura.extras.orden_compra ?? '')));
  df.set('peso', peso(factura));
  return completarJsonPdf(data, factura);
}

/** integrosNotaFacturacionJsonPdf: la nota de facturación (datáfono) en notaFacturacion y en note. */
function notaFacturacion(data: Arr, factura: FacturaParaEnvio): void {
  const df = data.get('dataFactura') as Arr;
  if (trimPhp(texto(df.get('notaFacturacion') ?? '')) !== '') return;
  const nota = trimPhp(texto(factura.extras.nota_facturacion ?? ''));
  if (nota === '') return;
  df.set('notaFacturacion', nota);
  const note = trimPhp(texto(df.get('note') ?? ''));
  if (note === '') df.set('note', nota);
  else if (!note.toLocaleLowerCase('es').includes(nota.toLocaleLowerCase('es'))) {
    df.set('note', `${note} | ${nota}`);
  }
}

/** getPesoPdf($object): peso de la mercancía en gramos y unidades, con el HTML del PDF. */
function peso(factura: FacturaParaEnvio): string {
  let gramos = 0;
  let unidades = 0;
  for (const l of factura.lineas) {
    if (vacio(l.fkProduct) || l.unidadPeso === undefined) continue;
    const unidadPeso = l.unidadPeso;
    const embalaje = flotante(l.unidadMedida);
    if (unidadPeso === null) continue;
    if (texto(unidadPeso) === 'GRAMOS' && embalaje > 0) gramos += embalaje * flotante(l.qty);
    else if (texto(unidadPeso) === 'UNIDAD' && embalaje > 0) unidades += embalaje * flotante(l.qty);
  }
  return (
    `PESO MERCANCÍA <span style="color:red;">${phpNumberFormat(gramos, 0, ',', '.')} (Gm)</span>` +
    ` más <span style="color:red;">${phpNumberFormat(unidades, 0, ',', '.')} (Unidades)</span>`
  );
}

/** integrosCompletarJsonPdf: observaciones, retenciones, total de retenciones y neto a pagar. */
function completarJsonPdf(
  data: Arr,
  factura: FacturaParaEnvio,
): { data: Arr } | { noSoportado: string } {
  const df = data.get('dataFactura') as Arr;
  const r = retenciones(factura);
  const obs = observaciones(factura);
  if (typeof obs !== 'string') return obs;
  if (obs !== '') df.set('observaciones', obs);
  df.set(
    'with_holding_tax_total',
    new Map(r.retenciones.map((x, i): [number, PhpJson] => [i, new Map(Object.entries(x)) as Arr])),
  );
  df.set('total_retenciones', phpNumberFormat(r.total, 2, '.', ''));
  df.set('neto_a_pagar', phpNumberFormat(Math.abs(flotante(factura.totalTtc)), 2, '.', ''));
  return { data };
}

/** integrosRetencionesJsonPdf($object): una fila por tipo y tarifa (ReteICA por mil). */
function retenciones(factura: FacturaParaEnvio) {
  const res = { retenciones: [] as Array<Record<string, PhpJson>>, total: 0 };
  const totalHT = Math.abs(flotante(factura.totalHt));
  const totalIva = Math.abs(flotante(factura.totalTva));
  const fmt = (v: number) => phpNumberFormat(v, 2, '.', '');
  const tarifa = (v: number) => fmt(v).replace(/0+$/, '').replace(/\.+$/, '');
  const retes: Array<
    [
      keyof FacturaParaEnvio['extras'],
      string,
      number,
      boolean,
      'retefuente' | 'reteiva' | 'ica',
      'total_ht' | 'total_tva',
    ]
  > = [
    ['retefuente', 'Retefuente', totalHT, false, 'retefuente', 'total_ht'],
    ['reteiva', 'ReteIVA', totalIva, false, 'reteiva', 'total_tva'],
    ['reteica', 'ReteICA', totalHT, true, 'ica', 'total_ht'],
  ];
  for (const [clave, nombre, base, porMil, colRet, colBase] of retes) {
    const valor = Math.abs(flotante(factura.extras[clave] ?? 0));
    if (valor === 0) continue;
    const factor = porMil ? 1000 : 100;
    // Agrupar las líneas por porcentaje (claves como las de un array de PHP: (string) del float).
    const grupos = new Map<string, { pct: number; base: number; valor: number }>();
    let sumaLineas = 0;
    for (const l of factura.retencionesLineas) {
      const rv = Math.abs(flotante(l[colRet]));
      const b = Math.abs(flotante(l[colBase]));
      if (rv === 0 || b === 0) continue;
      const pct = phpRound((rv / b) * factor, 2);
      const k = texto(new PhpDecimal(pct));
      const g = grupos.get(k) ?? { pct, base: 0, valor: 0 };
      g.base += b;
      g.valor += rv;
      grupos.set(k, g);
      sumaLineas += rv;
    }
    if (grupos.size > 0 && Math.abs(sumaLineas - valor) <= Math.max(1.0, grupos.size)) {
      // ksort(SORT_NUMERIC) + array_reverse: de mayor a menor tarifa.
      const lista = [...grupos.values()].sort((a, b) => a.pct - b.pct).reverse();
      let iMayor = 0;
      lista.forEach((g, i) => {
        if (g.valor > lista[iMayor].valor) iMayor = i;
      });
      lista[iMayor].valor += valor - sumaLineas;
      for (const g of lista) {
        res.retenciones.push({
          tax_name: nombre,
          percent: tarifa(g.pct),
          per_mil: porMil,
          taxable_amount: fmt(g.base),
          tax_amount: fmt(g.valor),
        });
      }
    } else {
      const pct = base !== 0 ? phpRound((valor / base) * factor, 2) : 0;
      res.retenciones.push({
        tax_name: nombre,
        percent: tarifa(pct),
        per_mil: porMil,
        taxable_amount: fmt(base),
        tax_amount: fmt(valor),
      });
    }
    res.total += valor;
  }
  return res;
}

/**
 * pdf_simple::observaciones($object, …) con $cualquierModelo = true: referencia del cliente,
 * proyecto, nota pública y texto libre (este último no en notas crédito).
 */
function observaciones(factura: FacturaParaEnvio): string | { noSoportado: string } {
  const esNC = factura.type === 2;
  const partes: string[] = [];
  const nota = factura.notePublic ?? '';
  const refCliente = factura.refClient ?? '';
  const proyecto = factura.proyecto
    ? trimChars(`${factura.proyecto.ref} - ${factura.proyecto.title ?? ''}`, ' -')
    : '';
  if (refCliente !== '' && !nota.includes('__REF_CLIENTE__'))
    partes.push(`Referencia cliente: ${refCliente}`);
  if (proyecto !== '' && !nota.includes('__PROYECTO__')) partes.push(`Proyecto: ${proyecto}`);
  const opciones = { esHtml: dolTextIsHtml };
  const sNota = sustituirEn(nota, factura, { ...opciones, propias: true }, 'nota pública');
  if (!sNota.ok) return sNota;
  const notaPublica = htmlATextoPlano(sNota.texto);
  if (notaPublica !== '') partes.push(notaPublica);
  if (!esNC && factura.textoLibre !== '') {
    const sLibre = sustituirEn(
      factura.textoLibre,
      factura,
      { ...opciones, propias: false },
      'texto libre de las facturas (INVOICE_FREE_TEXT)',
    );
    if (!sLibre.ok) return sLibre;
    const libre = htmlATextoPlano(sLibre.texto);
    if (libre !== '') partes.push(libre);
  }
  return partes.join('\n');
}

/** integros_pdf_sustituir (nota, con las variables propias) o make_substitutions (texto libre). */
function sustituirEn(
  texto: string,
  factura: FacturaParaEnvio,
  opciones: { propias: boolean; esHtml: (s: string) => boolean },
  donde: string,
): { ok: true; texto: string } | { ok: false; noSoportado: string } {
  if (!texto.includes('__')) return { ok: true, texto };
  if (!factura.sustitucion) {
    return { ok: false, noSoportado: `La ${donde} usa variables y no se cargaron sus datos.` };
  }
  const r = sustituir(texto, factura.sustitucion, opciones);
  return r.ok ? r : { ok: false, noSoportado: `La ${donde} usa ${r.noSoportado}.` };
}

/** trim($s, $caracteres) de PHP. */
function trimChars(s: string, caracteres: string): string {
  let i = 0;
  let j = s.length;
  while (i < j && caracteres.includes(s[i])) i++;
  while (j > i && caracteres.includes(s[j - 1])) j--;
  return s.slice(i, j);
}

/** pdf_simple::htmlATextoPlano: texto de CKEditor a texto plano conservando los saltos de línea. */
export function htmlATextoPlano(html: string): string {
  let txt = html.replace(/\r\n|\r/g, '\n');
  if (dolTextIsHtml(txt)) {
    txt = txt.replace(/\n/g, ' ');
    txt = txt.replace(/<br\s*\/?>/gi, '\n');
    txt = txt.replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
    txt = decodificarEntidadesHtml5(stripTags(txt));
  }
  const lineas = txt.split('\n').map(trimPhp);
  return trimPhp(lineas.join('\n').replace(/\n{3,}/g, '\n\n'));
}

/** dol_textishtml($msg, 0) de Dolibarr (core/lib/functions.lib.php). */
export function dolTextIsHtml(original: string): boolean {
  // Sin las URL: 'http://aa?b=1&amp;c=2' no debe contar como HTML.
  const msg = original.replace(/https?:\/\/[^"'\s]+/gi, '');
  return [
    /<(html|link|script|body)/i,
    /<\/textarea/i,
    /<(b|em|i|u)(\s+[^>]+)?>/i,
    /<(br|hr)\/>/i,
    /<(br|hr|div|font|li|p|span|strong|table)>/i,
    /<(br|hr|div|font|li|p|span|strong|table)\s+[^<>/]*\/?>/i,
    /<img\s+[^<>]*src[^<>]*>/i,
    /<a\s+[^<>]*href[^<>]*>/i,
    /<h[0-9]>/i,
    /&[A-Z0-9]{1,6};/i,
    /&#[0-9]{2,3};/i,
    /&#x[a-f0-9][a-f0-9];/i,
  ].some((re) => re.test(msg));
}

/**
 * dol_html_entity_decode(…, ENT_QUOTES | ENT_HTML5): el de HTML 4.01 más &apos;, la única
 * entidad que usa el editor de Dolibarr fuera de HTML 4.01.
 */
function decodificarEntidadesHtml5(t: string): string {
  return phpHtmlEntityDecode(t).replace(/&apos;/g, "'");
}

/** strip_tags() de PHP sin etiquetas permitidas (etiquetas, comentarios y <?php ?>). */
export function stripTags(s: string): string {
  return s
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<\?[\s\S]*?(\?>|$)/g, '')
    .replace(/<\/?[a-zA-Z!][^>]*(>|$)/g, '');
}
