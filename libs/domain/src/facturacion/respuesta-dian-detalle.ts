/**
 * Lectura de la respuesta de la DIAN que guarda cada envío de una factura
 * (llx_facturacione_log_dian.log_txt: el responseDianLog del facturador, la respuesta SOAP de
 * SendBillSync / GetStatus con su DianResponse, o el mensaje del facturador si no hubo respuesta).
 * Sin base de datos, para probarla sola.
 */

export interface DetalleRespuestaDian {
  /** IsValid de la DIAN; null si el texto no trae la respuesta. */
  valido: boolean | null;
  /** StatusCode (00 procesado correctamente, 66 / 90 / 99 rechazos…). */
  codigo: string | null;
  descripcion: string | null;
  mensaje: string | null;
  /** XmlDocumentKey: CUFE / CUDE que quedó en la DIAN. */
  clave: string | null;
  archivo: string | null;
  /** Reglas incumplidas (ErrorMessage), rechazos y notificaciones. */
  errores: string[];
  /** El texto es la respuesta XML de la DIAN (si no, es el mensaje del facturador). */
  esXml: boolean;
}

/** Entidades XML básicas (la respuesta trae &lt; &gt; &amp; &quot; &apos; y numéricas). */
function desescapar(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/** Contenido del primer elemento con ese nombre (con o sin prefijo de espacio de nombres). */
function elemento(xml: string, nombre: string): string | null {
  const m = new RegExp(
    `<(?:[\\w-]+:)?${nombre}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${nombre}>`,
  ).exec(xml);
  if (!m) return null;
  const v = desescapar(m[1]).trim();
  return v === '' ? null : v;
}

export function detalleRespuestaDian(texto: string): DetalleRespuestaDian {
  // Algunos facturadores guardan el XML escapado dentro de un JSON o de otro XML
  const xml = /&lt;(?:[\w-]+:)?(?:IsValid|StatusCode|DianResponse)/.test(texto)
    ? desescapar(texto)
    : texto;
  const esXml = /<(?:[\w-]+:)?(?:IsValid|StatusCode|DianResponse)\b/.test(xml);
  if (!esXml) {
    const limpio = texto.trim();
    return {
      valido: null,
      codigo: null,
      descripcion: null,
      mensaje: limpio === '' ? null : limpio,
      clave: null,
      archivo: null,
      errores: [],
      esXml: false,
    };
  }
  const valido = elemento(xml, 'IsValid');
  const lista = elemento(xml, 'ErrorMessage') ?? '';
  const errores = [
    ...lista.matchAll(/<(?:[\w-]+:)?string(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?string>/g),
  ]
    .map((m) => desescapar(m[1]).trim())
    .filter((e) => e !== '');
  return {
    valido: valido === null ? null : valido.toLowerCase() === 'true',
    codigo: elemento(xml, 'StatusCode'),
    descripcion: elemento(xml, 'StatusDescription'),
    mensaje: elemento(xml, 'StatusMessage'),
    clave: elemento(xml, 'XmlDocumentKey'),
    archivo: elemento(xml, 'XmlFileName'),
    errores,
    esXml: true,
  };
}

/** Nombre del documento según tipo_factura del log (TIPOS_DOCUMENTO de envio-dian-respuesta). */
export const TIPOS_ENVIO_DIAN: Record<number, string> = {
  1: 'Factura electrónica',
  2: 'Nota crédito',
  3: 'Documento equivalente POS',
  4: 'Nota crédito POS',
  6: 'Documento soporte',
};
