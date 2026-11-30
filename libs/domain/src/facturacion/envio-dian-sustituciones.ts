import { phpNumberFormat, phpTrim } from '@erp/shared';
import { SUSTITUCIONES_DOLIBARR } from './sustituciones-dolibarr.datos.js';

/**
 * Variables de sustitución en las observaciones del JSON de envío a la DIAN: port de
 * make_substitutions(), de la parte de getCommonSubstitutionArray() que aplica a una factura en
 * el lote (CLI, sin usuario, idioma MAIN_LANG_DEFAULT) y de integros_pdf_sustituir() /
 * integros_pdf_variablesDocumento() (variables propias de Integros: __METODO_PAGO__…).
 *
 * Conservador: se porta un conjunto de variables verificado contra el PHP real
 * (sql/diagnostico/comparar-json-dian.mts). Si el texto usa una variable que Dolibarr sí
 * reemplaza y erp-node todavía no (montos en letras, teléfonos con formato, URLs de pago, campos
 * extra, traducciones __(…)__…), devuelve `noSoportado` y el documento no se envía: nunca sale
 * una factura con observaciones distintas a las de Dolibarr. Una variable que Dolibarr no conoce
 * queda tal cual, como en Dolibarr.
 *
 * El orden de las claves y las traducciones vienen de la instantánea
 * (sustituciones-dolibarr.datos.ts, generada con el PHP real): make_substitutions reemplaza en
 * ese orden y un valor puede traer otra variable.
 */

/** Datos que usan las variables (lo que cargan Facture::fetch, fetch_thirdparty y setMysoc). */
export interface DatosSustitucion {
  factura: {
    id: number;
    ref: string;
    refClient: string | null;
    notePublic: string | null;
    notePrivate: string | null;
    /** Fechas de la base ('YYYY-MM-DD' o 'YYYY-MM-DD HH:MM:SS'), hora local. */
    datef: string | null;
    dateLimReglement: string | null;
    datec: string | null;
    dateValid: string | null;
    tms: string | null;
    /** Montos tal cual vienen de la base (DECIMAL como texto). */
    totalHt: string | null;
    totalTva: string | null;
    totalTtc: string | null;
    localtax1: string | null;
    localtax2: string | null;
    multicurrencyCode: string | null;
    multicurrencyTotalTtc: string | null;
    fkModeReglement: string | null;
    modoPagoCodigo: string | null;
    modoPagoEtiqueta: string | null;
    fkCondReglement: string | null;
    condPagoCodigo: string | null;
    condPagoEtiqueta: string | null;
    condPagoDoc: string | null;
    /** Cuenta bancaria (fk_account > 0) y proyecto ('REF - título'). */
    cuenta: { label: string | null; bank: string | null; number: string | null } | null;
    proyecto: string;
  };
  tercero: {
    id: number;
    nom: string | null;
    nameAlias: string | null;
    codeClient: string | null;
    codeFournisseur: string | null;
    email: string | null;
    phone: string | null;
    fax: string | null;
    address: string | null;
    zip: string | null;
    town: string | null;
    fkPays: number;
    paisCodigo: string | null;
    idprof: Array<string | null>; // 1 a 6
    tvaIntra: string | null;
  } | null;
  /** llx_const (las de la empresa, decimales, idioma y las que pida __[…]__). */
  constantes: ReadonlyMap<string, string>;
  /** llx_overwrite_trans del idioma (traducciones cambiadas desde la configuración). */
  traduccionesPropias: ReadonlyMap<string, string>;
  ahora: Date;
}

export type ResultadoSustitucion = { ok: true; texto: string } | { ok: false; noSoportado: string };

/** Valor de una clave: texto, null (Dolibarr no la reemplaza) o NO (erp-node no la porta). */
const NO = Symbol('no soportada');
type Valor = string | null | typeof NO;

const C = SUSTITUCIONES_DOLIBARR;

/** $langs->transnoentities($clave) en el idioma de la instantánea (o la clave si no existe). */
function traducir(d: DatosSustitucion, clave: string): string {
  const propia = d.traduccionesPropias.get(clave);
  if (propia !== undefined) return propia;
  const t = (C.traducciones as Record<string, string>)[clave];
  return t ?? clave;
}

const vacioPhp = (v: unknown) =>
  v === null || v === undefined || v === '' || v === '0' || v === 0 || v === false;

/** dol_print_date($fecha, 'day') con FormatDateShort (solo %d, %m, %Y); null si el formato es otro. */
function fechaCorta(d: DatosSustitucion, fecha: string | null): string | null {
  if (fecha === null || fecha === '') return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (!m) return '';
  const formato = traducir(d, 'FormatDateShort');
  if (/%[^dmY%]/.test(formato)) return null;
  return formato.replace(/%d/g, m[3]).replace(/%m/g, m[2]).replace(/%Y/g, m[1]);
}

/** getDolGlobalString. */
const constante = (d: DatosSustitucion, nombre: string) => d.constantes.get(nombre) ?? '';

/**
 * price($monto, 0, $langs, 0, -1, -1, $moneda). null si la configuración de decimales no permite
 * calcularlo igual que PHP (se marca no soportado).
 */
export function precioDolibarr(
  d: DatosSustitucion,
  monto: string | null,
  moneda: string,
): string | null {
  const unidad = constante(d, 'MAIN_MAX_DECIMALS_UNIT');
  const total = constante(d, 'MAIN_MAX_DECIMALS_TOT');
  if (!/^\d+$/.test(unidad) || !/^\d+$/.test(total)) return null;
  let decimales = Math.min(Number(unidad), Number(total));
  let valor = monto ?? '';
  if (valor === '' || valor === '0') valor = '0';
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(valor.trim())) valor = '0';
  const decPart = (valor.split('.')[1] ?? '').replace(/0+$/, '');
  if (decPart.length > decimales) decimales = decPart.length;
  let sep = traducir(d, 'SeparatorDecimal');
  if (sep === 'SeparatorDecimal') sep = ',';
  let miles = traducir(d, 'SeparatorThousand');
  if (miles === 'SeparatorThousand') miles = ' ';
  if (miles === 'None') miles = '';
  else if (miles === 'Space') miles = ' ';
  const salida = phpNumberFormat(Number(valor), decimales, sep, miles);
  if (!moneda) return salida;
  const simbolo = (C.simbolos as Record<string, string>)[moneda] ?? moneda;
  const antes = [
    'AUD',
    'CAD',
    'CNY',
    'COP',
    'CLP',
    'GBP',
    'HKD',
    'MXN',
    'PEN',
    'USD',
    'CRC',
    'ZAR',
  ];
  if (antes.includes(moneda)) return simbolo + salida;
  return `${salida} ${simbolo === moneda ? ` ${simbolo}` : simbolo}`;
}

/** urlencode() de PHP. */
export function urlencodePhp(s: string): string {
  return Array.from(new TextEncoder().encode(s))
    .map((b) => {
      const c = String.fromCharCode(b);
      if (/[A-Za-z0-9_.-]/.test(c)) return c;
      if (c === ' ') return '+';
      return `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');
}

/** PHP: valor de un texto que puede no estar (`?? ''`). */
const t = (v: string | null | undefined) => v ?? '';

/** Valor que Dolibarr asigna a cada clave de pdf_getSubstitutionArray para una factura. */
function valoresComunes(d: DatosSustitucion, libre: boolean): Map<string, Valor> {
  const f = d.factura;
  const v = new Map<string, Valor>();
  const moneda = constante(d, 'MAIN_MONNAIE');
  // Usuario: el lote corre sin sesión (usuario vacío, id 0).
  for (const k of [
    '__SENDEREMAIL_SIGNATURE__',
    '__USER_SIGNATURE__',
    '__USER_LOGIN__',
    '__USER_EMAIL__',
    '__USER_PHONE__',
    '__USER_PHONEPRO__',
    '__USER_PHONEMOBILE__',
    '__USER_FAX__',
    '__USER_LASTNAME__',
    '__USER_FIRSTNAME__',
    '__USER_FULLNAME__',
    '__USER_JOB__',
    '__USER_REMOTE_IP__',
  ])
    v.set(k, '');
  v.set('__USER_ID__', '0');
  v.set('__USER_SUPERVISOR_ID__', '0');
  // Empresa (setMysoc).
  const telefono = (nombre: string): Valor => (constante(d, nombre) === '' ? '' : NO);
  const pais = constante(d, 'MAIN_INFO_SOCIETE_COUNTRY').split(':');
  const paisId = /^\d+$/.test(pais[0] ?? '') ? String(Number(pais[0])) : '0';
  const paisCodigo = pais[1] && pais[2] ? pais[1] : paisId !== '0' ? NO : '';
  v.set('__MYCOMPANY_NAME__', constante(d, 'MAIN_INFO_SOCIETE_NOM'));
  v.set('__MYCOMPANY_EMAIL__', constante(d, 'MAIN_INFO_SOCIETE_MAIL'));
  v.set('__MYCOMPANY_URL__', constante(d, 'MAIN_INFO_SOCIETE_WEB'));
  v.set('__MYCOMPANY_PHONE__', telefono('MAIN_INFO_SOCIETE_TEL'));
  v.set('__MYCOMPANY_PHONEMOBILE__', telefono('MAIN_INFO_SOCIETE_MOBILE'));
  v.set('__MYCOMPANY_FAX__', telefono('MAIN_INFO_SOCIETE_FAX'));
  const profids = ['MAIN_INFO_SIREN', 'MAIN_INFO_SIRET', 'MAIN_INFO_APE', 'MAIN_INFO_RCS'];
  for (let i = 1; i <= 10; i++) {
    v.set(`__MYCOMPANY_PROFID${i}__`, constante(d, profids[i - 1] ?? `MAIN_INFO_PROFID${i}`));
  }
  v.set('__MYCOMPANY_CAPITAL__', constante(d, 'MAIN_INFO_CAPITAL') === '' ? null : NO);
  v.set('__MYCOMPANY_ADDRESS__', constante(d, 'MAIN_INFO_SOCIETE_ADDRESS'));
  v.set('__MYCOMPANY_VATNUMBER__', constante(d, 'MAIN_INFO_TVAINTRA'));
  v.set('__MYCOMPANY_ZIP__', constante(d, 'MAIN_INFO_SOCIETE_ZIP'));
  v.set('__MYCOMPANY_TOWN__', constante(d, 'MAIN_INFO_SOCIETE_TOWN'));
  v.set('__MYCOMPANY_COUNTRY_ID__', paisId);
  v.set('__MYCOMPANY_COUNTRY_CODE__', paisCodigo);
  v.set('__MYCOMPANY_CURRENCY_CODE__', moneda);
  // Documento.
  v.set('__ID__', String(f.id));
  v.set('__REF__', f.ref);
  for (const k of ['__NEWREF__', '__LABEL__', '__REF_SUPPLIER__', '__REFSUPPLIER__'])
    v.set(k, null);
  v.set('__REF_CLIENT__', f.refClient);
  v.set('__REFCLIENT__', f.refClient);
  v.set('__NOTE_PUBLIC__', f.notePublic);
  v.set('__NOTE_PRIVATE__', f.notePrivate);
  v.set('__DATE_CREATION__', fechaCorta(d, f.datec) ?? NO);
  // tms es TIMESTAMP: su fecha depende de la zona horaria de la sesión MySQL; no se porta.
  v.set('__DATE_MODIFICATION__', NO);
  v.set('__DATE_VALIDATION__', fechaCorta(d, f.dateValid) ?? NO);
  // Facture no carga fecha de entrega, vencimiento de oferta ni tiempo de entrega.
  for (const k of [
    '__DATE_DELIVERY__',
    '__DATE_DELIVERY_DAY__',
    '__DATE_DELIVERY_DAY_TEXT__',
    '__DATE_DELIVERY_MON__',
    '__DATE_DELIVERY_MON_TEXT__',
    '__DATE_DELIVERY_YEAR__',
    '__DATE_DELIVERY_HH__',
    '__DATE_DELIVERY_MM__',
    '__DATE_DELIVERY_SS__',
    '__SUPPLIER_ORDER_DATE_DELIVERY__',
    '__SUPPLIER_ORDER_DELAY_DELIVERY__',
    '__EXPIRATION_DATE__',
  ])
    v.set(k, '');
  // Tercero.
  const s = d.tercero;
  if (s) {
    const tel = (x: string | null): Valor => (t(x) === '' ? '' : NO);
    v.set('__THIRDPARTY_ID__', String(s.id));
    v.set('__THIRDPARTY_NAME__', t(s.nom));
    v.set('__THIRDPARTY_NAME_ALIAS__', t(s.nameAlias));
    v.set('__THIRDPARTY_CODE_CLIENT__', t(s.codeClient));
    v.set('__THIRDPARTY_CODE_FOURNISSEUR__', t(s.codeFournisseur));
    v.set('__THIRDPARTY_EMAIL__', t(s.email));
    v.set('__THIRDPARTY_EMAIL_URLENCODED__', urlencodePhp(t(s.email)));
    v.set('__THIRDPARTY_PHONE__', tel(s.phone));
    v.set('__THIRDPARTY_FAX__', tel(s.fax));
    v.set('__THIRDPARTY_ADDRESS__', t(s.address));
    v.set('__THIRDPARTY_ZIP__', t(s.zip));
    v.set('__THIRDPARTY_TOWN__', t(s.town));
    v.set('__THIRDPARTY_COUNTRY_ID__', s.fkPays > 0 ? String(s.fkPays) : '');
    v.set('__THIRDPARTY_COUNTRY_CODE__', t(s.paisCodigo));
    for (let i = 1; i <= 6; i++) v.set(`__THIRDPARTY_IDPROF${i}__`, t(s.idprof[i - 1]));
    v.set('__THIRDPARTY_TVAINTRA__', t(s.tvaIntra));
  }
  // Montos.
  // isset($object->date): jdate() de una fecha vacía da '' (definida), así que nunca es null.
  v.set('__DATE_YMD__', fechaCorta(d, f.datef) ?? NO);
  v.set('__DATE_DUE_YMD__', fechaCorta(d, f.dateLimReglement) ?? NO);
  v.set('__AMOUNT_EXCL_TAX__', f.totalHt);
  v.set('__AMOUNT__', f.totalTtc);
  v.set('__AMOUNT_VAT__', f.totalTva);
  v.set('__AMOUNT_TAX2__', f.localtax1);
  v.set('__AMOUNT_TAX3__', f.localtax2);
  // `$x ? price($x) : null` (en PHP '0.00000000' es verdadero; '' y '0' no).
  const formato = (x: string | null, siempre = false): Valor => {
    if (!siempre && vacioPhp(x)) return null;
    return precioDolibarr(d, x, moneda) ?? NO;
  };
  v.set('__AMOUNT_EXCL_TAX_FORMATTED__', formato(f.totalHt));
  v.set('__AMOUNT_FORMATTED__', formato(f.totalTtc));
  v.set('__AMOUNT_VAT_FORMATTED__', formato(f.totalTva, true));
  v.set('__AMOUNT_TAX2_FORMATTED__', formato(f.localtax1));
  v.set('__AMOUNT_TAX3_FORMATTED__', formato(f.localtax2));
  v.set('__AMOUNT_EXCL_TAX_FORMATED__', v.get('__AMOUNT_EXCL_TAX_FORMATTED__')!);
  v.set('__AMOUNT_FORMATED__', v.get('__AMOUNT_FORMATTED__')!);
  v.set('__AMOUNT_VAT_FORMATED__', v.get('__AMOUNT_VAT_FORMATTED__')!);
  v.set('__AMOUNT_MULTICURRENCY__', t(f.multicurrencyTotalTtc));
  v.set(
    '__AMOUNT_MULTICURRENCY_FORMATED__',
    f.multicurrencyTotalTtc === null
      ? ''
      : (precioDolibarr(d, f.multicurrencyTotalTtc, t(f.multicurrencyCode)) ?? NO),
  );
  v.set('__MULTICURRENCY_CODE__', t(f.multicurrencyCode));
  v.set('__TOTAL_TTC__', f.totalTtc);
  v.set('__TOTAL_HT__', f.totalHt);
  v.set('__TOTAL_VAT__', f.totalTva);
  // Fecha actual (hora local del proceso, como dol_now() del lote).
  const a = d.ahora;
  const anio = a.getFullYear();
  const mes = a.getMonth() + 1;
  const ayer = new Date(anio, a.getMonth(), a.getDate() - 1);
  const manana = new Date(anio, a.getMonth(), a.getDate() + 1);
  const mesAnt = mes === 1 ? { m: 12, y: anio - 1 } : { m: mes - 1, y: anio };
  const mesSig = mes === 12 ? { m: 1, y: anio + 1 } : { m: mes + 1, y: anio };
  const mm = (n: number) => String(n).padStart(2, '0');
  const hoy = `${anio}-${mm(mes)}-${mm(a.getDate())}`;
  v.set('__NOW_TMS__', String(Math.floor(a.getTime() / 1000)));
  v.set('__NOW_TMS_YMD__', fechaCorta(d, hoy) ?? NO);
  v.set('__DAY__', String(a.getDate()));
  v.set('__MONTH__', String(mes));
  v.set('__MONTH_TEXT__', traducir(d, `Month${mm(mes)}`));
  v.set('__MONTH_TEXT_SHORT__', traducir(d, `MonthShort${mm(mes)}`));
  v.set('__YEAR__', String(anio));
  v.set('__YEAR_PREVIOUS_MONTH__', String(mesAnt.y));
  v.set('__YEAR_NEXT_MONTH__', String(mesSig.y));
  v.set('__PREVIOUS_DAY__', String(ayer.getDate()));
  v.set('__PREVIOUS_MONTH__', String(mesAnt.m));
  v.set('__PREVIOUS_MONTH_TEXT__', traducir(d, `Month${mm(mesAnt.m)}`));
  v.set('__PREVIOUS_MONTH_TEXT_SHORT__', traducir(d, `MonthShort${mm(mesAnt.m)}`));
  v.set('__PREVIOUS_YEAR__', String(anio - 1));
  v.set('__NEXT_DAY__', String(manana.getDate()));
  v.set('__NEXT_MONTH__', String(mesSig.m));
  v.set('__NEXT_MONTH_TEXT__', traducir(d, `Month${mm(mesSig.m)}`));
  v.set('__NEXT_MONTH_TEXT_SHORT__', traducir(d, `MonthShort${mm(mesSig.m)}`));
  v.set('__NEXT_YEAR__', String(anio + 1));
  // pdf_getSubstitutionArray deja __FROM_NAME__ / __FROM_EMAIL__ como están; el texto libre los
  // llena con el emisor ($mysoc).
  v.set('__FROM_NAME__', libre ? constante(d, 'MAIN_INFO_SOCIETE_NOM') : '__FROM_NAME__');
  v.set('__FROM_EMAIL__', libre ? constante(d, 'MAIN_INFO_SOCIETE_MAIL') : '__FROM_EMAIL__');
  return v;
}

/** integros_pdf_variablesDocumento() para una factura. */
export function variablesPropias(d: DatosSustitucion): Map<string, string> {
  const f = d.factura;
  const trad = (prefijo: string, code: string, respaldo: string) => {
    if (vacioPhp(code)) return respaldo;
    const tr = traducir(d, prefijo + code);
    return tr !== prefijo + code ? tr : vacioPhp(respaldo) ? code : respaldo;
  };
  const cuenta = f.cuenta;
  const banco = cuenta ? (vacioPhp(cuenta.bank) ? t(cuenta.label) : t(cuenta.bank)) : '';
  return new Map([
    [
      '__METODO_PAGO__',
      !vacioPhp(f.modoPagoCodigo) || !vacioPhp(f.fkModeReglement)
        ? trad('PaymentType', t(f.modoPagoCodigo), t(f.modoPagoEtiqueta))
        : '',
    ],
    [
      '__CONDICION_PAGO__',
      !vacioPhp(f.condPagoCodigo) || !vacioPhp(f.fkCondReglement)
        ? trad(
            'PaymentCondition',
            t(f.condPagoCodigo),
            vacioPhp(f.condPagoDoc) ? t(f.condPagoEtiqueta) : t(f.condPagoDoc),
          )
        : '',
    ],
    ['__TIEMPO_ENTREGA__', ''],
    ['__FECHA_ENTREGA__', ''],
    ['__VALIDA_HASTA__', ''],
    ['__REF_CLIENTE__', t(f.refClient)],
    ['__REF_PROVEEDOR__', ''],
    ['__PROYECTO__', f.proyecto],
    [
      '__CUENTA_BANCARIA__',
      cuenta ? phpTrim(banco + (vacioPhp(cuenta.number) ? '' : ` No. ${t(cuenta.number)}`)) : '',
    ],
    ['__METODO_ENVIO__', ''],
    // Facture carga demand_reason_id pero no su código ni etiqueta: siempre vacío.
    ['__ORIGEN__', ''],
  ]);
}

const RE_TOKEN = /__[A-Za-z0-9_]+__/g;
const SECRETA =
  /(_pass|password|_pw|_key|securekey|serverkey|secret\d?|p12key|exportkey|_PW_[a-z]+|token)$/i;
/**
 * Corrige Dolibarr (S23): isASecretKey solo reconoce nombres en inglés, así que
 * __[FACTURACIONE_API_CLAVE]__ imprimía la clave del facturador en la factura. Aquí también
 * se ocultan los nombres en español y cualquier valor cifrado (dolcrypt:).
 */
const SECRETA_ES = /(clave|contrase(n|ñ)a|secreto|apikey|api_key|_pin|llave(_privada)?)$/i;
const esSecreta = (nombre: string, valor: string) =>
  SECRETA.test(nombre) || SECRETA_ES.test(nombre) || /^(dolcrypt|crypted):/.test(valor);

/** Constantes que pide un texto con __[NOMBRE]__ (para cargarlas antes de sustituir). */
export function constantesReferidas(texto: string): string[] {
  return [...texto.matchAll(/__\[([^\]]+)\]__/g)].map((m) => m[1].replace(/\|urlencode$/, ''));
}

/**
 * make_substitutions($texto, $arreglo) con el arreglo de Dolibarr (y, en la nota pública, las
 * variables propias de Integros con su quita de líneas vacías).
 *
 * @param esHtml dol_textishtml($texto) (la nota se escapa como HTML si lo es)
 */
export function sustituir(
  texto: string,
  d: DatosSustitucion,
  opciones: { propias: boolean; esHtml: (s: string) => boolean },
): ResultadoSustitucion {
  if (texto === '' || !texto.includes('__')) return { ok: true, texto };
  if (constante(d, 'MAIN_LANG_DEFAULT') !== C.idioma) {
    return noSoportado(texto, `idioma ${constante(d, 'MAIN_LANG_DEFAULT') || 'sin definir'}`);
  }
  let x = texto;
  const propias = opciones.propias ? variablesPropias(d) : new Map<string, string>();

  // integros_pdf_sustituir: la línea que usa una variable propia vacía se quita completa.
  const vacias = [...propias].filter(([, v]) => phpTrim(v) === '').map(([k]) => k);
  if (vacias.length > 0) {
    const partes = x.split(/(<\/p>|<\/li>|<br\s*\/?>|\n)/i);
    let salida = '';
    for (let i = 0; i < partes.length; i += 2) {
      const seg = partes[i] ?? '';
      const sep = partes[i + 1] ?? '';
      if (vacias.some((k) => seg.includes(k))) {
        salida += (seg.match(/<[^>]+>/g) ?? []).join('').replace(/<(p|li)\b[^>]*>/gi, '');
        continue;
      }
      salida += seg + sep;
    }
    x = salida;
  }

  const html = opciones.esHtml(x);
  // 1. Traducciones __(Clave)__: no portadas.
  if (/__\(([^)]+)\)__/.test(x)) return noSoportado(x, 'traducciones __(…)__');
  // 2. Constantes __[NOMBRE]__.
  for (let m = /__\[([^\]]+)\]__/.exec(x); m; m = /__\[([^\]]+)\]__/.exec(x)) {
    const original = m[1];
    const nombre = original.replace(/\|urlencode$/, '');
    let valor = constante(d, nombre);
    if (esSecreta(nombre, valor)) valor = '*****forbidden*****';
    if (/\|urlencode$/.test(original)) valor = urlencodePhp(valor);
    // dol_htmlentitiesbr en un texto HTML: solo si no cambia el valor.
    if (html && /[&<>"'\n\r]|[^\x20-\x7e]/.test(valor)) {
      return noSoportado(x, `constante ${nombre} con caracteres especiales en texto HTML`);
    }
    x = x.split(`__[${original}]__`).join(valor);
  }
  // 3. El arreglo, en el orden de Dolibarr; después las propias.
  const comunes = valoresComunes(d, !opciones.propias);
  for (const clave of C.claves) {
    if (clave === '__EXTRAFIELD__') {
      if (x.includes('__EXTRAFIELD_')) return noSoportado(x, 'campos extra __EXTRAFIELD_…__');
      continue;
    }
    if (!x.includes(clave)) continue;
    const valor = comunes.has(clave) ? comunes.get(clave)! : NO;
    if (valor === NO) return noSoportado(x, clave);
    if (valor === null) continue; // Dolibarr no reemplaza las claves con valor null
    x = x.split(clave).join(valor);
  }
  for (const [clave, valor] of propias) {
    if (!x.includes(clave)) continue;
    // dol_escape_htmltag($v, 0, 1) en una nota HTML: las letras con tilde pasan a entidades que
    // htmlATextoPlano vuelve a decodificar (mismo texto final); & < > " ' y las entidades tienen
    // reglas propias que no se portan.
    if (html && /[&<>"']/.test(valor)) {
      return noSoportado(x, `${clave} con caracteres especiales en una nota HTML`);
    }
    x = x.split(clave).join(valor);
  }
  return { ok: true, texto: x };
}

function noSoportado(texto: string, motivo: string): ResultadoSustitucion {
  const vars = [...new Set(texto.match(RE_TOKEN) ?? [])].slice(0, 8);
  return {
    ok: false,
    noSoportado: `variables que erp-node todavía no arma (${motivo}${vars.length ? `; en el texto: ${vars.join(', ')}` : ''})`,
  };
}
