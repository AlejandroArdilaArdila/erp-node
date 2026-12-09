import { createHash } from 'node:crypto';
import { escaparHtmlDolibarr as escaparHtml } from '@erp/dolibarr';
import { phpNumberFormat } from '@erp/shared';
import { urlencodePhp } from './envio-dian-sustituciones.js';

/**
 * El correo del presupuesto como lo arma la ficha de cotizaciones de integros: plantilla
 * propal_send, variables comunes de Dolibarr (getCommonSubstitutionArray) que usan las
 * plantillas de ventas, las propias de integros (functions_integros.lib.php: enlace y botón de
 * aprobación, totales con formato y tabla de productos) y la clave del enlace de firma en línea
 * (getOnlineSignatureUrl).
 */

/** Constantes que afectan los valores (las de Dolibarr con sus valores por defecto de conf.class). */
export interface ConfigCorreoPresupuesto {
  /** MAIN_MAX_DECIMALS_UNIT / _TOT / _SHOWN (5, 2 y 8 si no están). */
  decimalesUnidad: number;
  decimalesTotal: number;
  decimalesMostrados: string;
}

export const CONFIG_CORREO_DEFECTO: ConfigCorreoPresupuesto = {
  decimalesUnidad: 5,
  decimalesTotal: 2,
  decimalesMostrados: '8',
};

/**
 * price($monto) de Dolibarr en es_CO (decimal «,» y miles «.»): los decimales de
 * min(MAIN_MAX_DECIMALS_UNIT, MAIN_MAX_DECIMALS_TOT), o los que traiga el valor, hasta
 * MAIN_MAX_DECIMALS_SHOWN.
 */
export function precioDolibarr(
  monto: string | null | undefined,
  cfg: ConfigCorreoPresupuesto = CONFIG_CORREO_DEFECTO,
): string {
  let valor = (monto ?? '').trim().replace(',', '.');
  if (valor === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(valor)) valor = '0';
  let decimales = Math.min(cfg.decimalesUnidad, cfg.decimalesTotal);
  const parte = (valor.split('.')[1] ?? '').replace(/0+$/, '');
  if (parte.length > decimales) decimales = parte.length;
  const mostrados = Math.trunc(Number(cfg.decimalesMostrados.replace('...', ''))) || 0;
  let fin = '';
  if (decimales > mostrados) {
    decimales = mostrados;
    if (cfg.decimalesMostrados.includes('...')) fin = '...';
  }
  return phpNumberFormat(Number(valor), decimales, ',', '.') + fin;
}

/** price2num($v, 'MS'): la cantidad sin ceros de más (hasta MAIN_MAX_DECIMALS_STOCK = 5). */
export function cantidadDolibarr(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return phpNumberFormat(n, 5, '.', '').replace(/0+$/, '').replace(/\.$/, '');
}

const md5 = (t: string) => createHash('md5').update(t, 'utf8').digest('hex');
const sha1 = (t: string) => createHash('sha1').update(t, 'utf8').digest('hex');
const sha256 = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');

/**
 * dol_hash($cadena, 'hash'): el tipo 'hash' no tiene rama propia, así que usa
 * MAIN_SECURITY_HASH_ALGO solo si es sha1 o sha1md5 y si no md5, con MAIN_SECURITY_SALT delante.
 */
function hashDolibarr(cadena: string, algoritmo: string, sal: string): string {
  const t = sal + cadena;
  if (algoritmo === 'sha1') return sha1(t);
  if (algoritmo === 'sha1md5') return sha1(md5(t));
  return md5(t);
}

/**
 * Enlace de firma en línea del presupuesto (getOnlineSignatureUrl(0, 'proposal', ref, 1)): la
 * página pública de Dolibarr con la clave hash(semilla + 'proposal' + ref). Sin
 * PROPOSAL_ONLINE_SIGNATURE_SECURITY_TOKEN la semilla sale de la instancia, como en Dolibarr.
 */
export function urlFirmaPresupuesto(e: {
  raiz: string;
  ref: string;
  token: string;
  algoritmo: string;
  sal: string;
  instancia: string;
}): string {
  const semilla = e.token !== '' ? e.token : sha256(e.sal + 'dolibarr' + e.instancia).slice(0, 32);
  const clave = hashDolibarr(semilla + 'proposal' + e.ref, e.algoritmo, e.sal);
  return (
    `${e.raiz.trim()}/public/onlinesign/newonlinesign.php?source=proposal` +
    `&ref=${urlencodePhp(e.ref)}&securekey=${urlencodePhp(clave)}`
  );
}

/** Línea del presupuesto para la tabla del correo. */
export interface LineaCorreoPresupuesto {
  /** product_type (9 = título o subtotal, no va). */
  tipo: number;
  /** Etiqueta del producto (product_label). */
  producto: string | null;
  descripcion: string | null;
  /** Referencia del producto. */
  ref: string | null;
  cantidad: string;
  precio: string;
  descuento: string;
  subtotal: string;
}

/** dol_string_nohtmltag: sin etiquetas ni entidades. */
function sinEtiquetas(t: string): string {
  return t
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .trim();
}

/** integros_propalLinesTableHtml: tabla de productos con subtotal, IVA y total (en pesos). */
export function tablaLineasHtml(
  lineas: LineaCorreoPresupuesto[],
  totales: { sinIva: string; iva: string; total: string },
  cfg: ConfigCorreoPresupuesto = CONFIG_CORREO_DEFECTO,
): string {
  if (lineas.length === 0) return '';
  const sim = '$ ';
  const th =
    'padding:8px 6px;background:#f3f4f6;color:#374151;font-weight:600;border-bottom:2px solid #e5e7eb';
  const td = 'padding:8px 6px;border-bottom:1px solid #e5e7eb;vertical-align:top';
  const precio = (v: string) => precioDolibarr(v, cfg);
  let html = '<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px">';
  html +=
    '<thead><tr>' +
    `<th style="${th};text-align:left">Producto</th>` +
    `<th style="${th};text-align:right">Cant.</th>` +
    `<th style="${th};text-align:right">Vr. unitario</th>` +
    `<th style="${th};text-align:right">Desc.</th>` +
    `<th style="${th};text-align:right">Total</th>` +
    '</tr></thead><tbody>';
  for (const l of lineas) {
    if (l.tipo === 9) continue;
    const etiqueta = l.producto ? l.producto : sinEtiquetas(l.descripcion ?? '');
    let desc = `<strong>${escaparHtml(etiqueta)}</strong>`;
    if (l.ref) desc = `<span style="color:#6b7280">${escaparHtml(l.ref)}</span><br>${desc}`;
    const descuento = Number(l.descuento) !== 0 ? `${cantidadDolibarr(l.descuento)}%` : '';
    html +=
      '<tr>' +
      `<td style="${td}">${desc}</td>` +
      `<td style="${td};text-align:right">${cantidadDolibarr(l.cantidad)}</td>` +
      `<td style="${td};text-align:right;white-space:nowrap">${sim}${precio(l.precio)}</td>` +
      `<td style="${td};text-align:right">${descuento}</td>` +
      `<td style="${td};text-align:right;white-space:nowrap">${sim}${precio(l.subtotal)}</td>` +
      '</tr>';
  }
  const tf = 'padding:6px;text-align:right';
  html +=
    '</tbody><tfoot>' +
    `<tr><td colspan="4" style="${tf};color:#6b7280">Subtotal</td><td style="${tf};white-space:nowrap">${sim}${precio(totales.sinIva)}</td></tr>` +
    `<tr><td colspan="4" style="${tf};color:#6b7280">IVA</td><td style="${tf};white-space:nowrap">${sim}${precio(totales.iva)}</td></tr>` +
    `<tr><td colspan="4" style="${tf};font-weight:700">Total</td><td style="${tf};font-weight:700;color:#0f5fa6;font-size:15px;white-space:nowrap">${sim}${precio(totales.total)}</td></tr>`;
  html += '</tfoot></table>';
  return html;
}

/** Lo que usan las variables del correo. */
export interface DatosCorreoPresupuesto {
  ref: string;
  refCliente: string | null;
  /** datec y date_livraison ('AAAA-MM-DD…'). */
  fechaCreacion: string | null;
  entrega: string | null;
  cliente: { nombre: string; alias: string | null; correo: string | null };
  totales: { sinIva: string; iva: string; total: string };
  lineas: LineaCorreoPresupuesto[];
  usuario: { nombre: string; correo: string; firma: string };
  empresa: { nombre: string; correo: string };
  /** Enlace de firma en línea; null: no se puede armar (falta la URL pública del ERP). */
  urlFirma: string | null;
}

/** dol_print_date($fecha, 'day') en es_CO: %d/%m/%Y. */
const fechaCorta = (f: string | null) =>
  f && /^\d{4}-\d{2}-\d{2}/.test(f) ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';

/**
 * Valores de las variables, en el orden en que Dolibarr las reemplaza (las comunes y después las
 * de integros). Las del enlace quedan fuera si no hay enlace.
 */
export function variablesCorreo(
  d: DatosCorreoPresupuesto,
  cfg: ConfigCorreoPresupuesto = CONFIG_CORREO_DEFECTO,
): Map<string, string> {
  const v = new Map<string, string>([
    ['__USER_SIGNATURE__', d.usuario.firma],
    ['__USER_EMAIL__', d.usuario.correo],
    ['__USER_FULLNAME__', d.usuario.nombre],
    ['__MYCOMPANY_NAME__', d.empresa.nombre],
    ['__MYCOMPANY_EMAIL__', d.empresa.correo],
    ['__REF__', d.ref],
    ['__REF_CLIENT__', d.refCliente ?? ''],
    ['__DATE_CREATION__', fechaCorta(d.fechaCreacion)],
    ['__DATE_DELIVERY__', fechaCorta(d.entrega)],
    ['__THIRDPARTY_NAME__', d.cliente.nombre],
    ['__THIRDPARTY_NAME_ALIAS__', d.cliente.alias ?? ''],
    ['__THIRDPARTY_EMAIL__', d.cliente.correo ?? ''],
    ['__SENDEREMAIL_SIGNATURE__', d.usuario.firma],
    ['__CHECK_READ__', ''],
  ]);
  if (d.urlFirma !== null) {
    v.set('__ONLINE_SIGN_URL__', d.urlFirma);
    v.set(
      '__ONLINE_SIGN_BUTTON__',
      `<a href="${d.urlFirma}" target="_blank" ` +
        'style="display:inline-block;background-color:#1a7f37;color:#ffffff;text-decoration:none;' +
        'padding:12px 28px;border-radius:6px;font-weight:bold;font-size:15px">' +
        'Ver y aprobar cotización</a>',
    );
  }
  v.set('__TOTAL_TTC_FMT__', precioDolibarr(d.totales.total, cfg));
  v.set('__TOTAL_HT_FMT__', precioDolibarr(d.totales.sinIva, cfg));
  v.set('__PROPAL_LINES_TABLE__', tablaLineasHtml(d.lineas, d.totales, cfg));
  return v;
}

/**
 * make_substitutions($texto, $valores): reemplaza en orden. Devuelve además las variables
 * __X__ que quedaron sin reemplazar (las que Dolibarr sí conoce y erp-node todavía no, o las que
 * no existen), para avisarle al usuario antes de enviar.
 */
export function sustituirCorreo(
  texto: string,
  valores: Map<string, string>,
): { texto: string; sinReemplazar: string[] } {
  let salida = texto;
  for (const [clave, valor] of valores) {
    if (salida.includes(clave)) salida = salida.split(clave).join(valor);
  }
  const sinReemplazar = [...new Set(salida.match(/__[A-Z][A-Z0-9_]*__/g) ?? [])];
  return { texto: salida, sinReemplazar };
}
