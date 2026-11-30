import { mbSubstr, phpString, phpTrim } from '@erp/shared';
import { stripTags } from './envio-dian-json.js';

/**
 * Lógica pura del envío de un documento al facturador electrónico: port de
 * enviarFactura(), obtenerFacturas() e integrosAprobarLogProcesadoAnterior() de Dolibarr
 * (custom/integros/lib/facturacion_dian.lib.php) y de integrosDianConstanciaEnvio()
 * (lib/auditoria_fallas.lib.php). Sin base de datos ni HTTP, para probarla sola.
 */

export const TABLA_CUENTA_COBRO = 'llx_facturacione_config_cuenta_cobro_transaccion_dian';

/** Tipo de documento → número (tipo_factura del log) y endpoint del facturador (obtenerFacturas). */
const TIPOS_DOCUMENTO: Record<string, { numero: number; endpoint: string }> = {
  fv: { numero: 1, endpoint: 'enviofactura' },
  nc: { numero: 2, endpoint: 'envioNCF' },
  ds: { numero: 3, endpoint: 'enviofacturapos' },
  ncs: { numero: 4, endpoint: 'envioNCF_POS' },
  dss: { numero: 6, endpoint: 'enviofacturaDs' },
};

/**
 * Tipo y endpoint de una transacción. Las cuentas de cobro (documento soporte) son siempre
 * "dss". Corrige Dolibarr: un type_code desconocido enviaba al endpoint vacío (la raíz del
 * facturador) con tipo_factura 0; aquí devuelve null y el documento no se envía.
 */
export function tipoDocumento(
  tabla: string,
  typeCode: string | null,
): { numero: number; endpoint: string } | null {
  if (tabla === TABLA_CUENTA_COBRO) return TIPOS_DOCUMENTO.dss;
  return (typeCode !== null && TIPOS_DOCUMENTO[typeCode]) || null;
}

/** Resultado del envío como lo escribe la constancia de la auditoría. */
export type ResultadoEnvio =
  | 'Aceptado'
  | 'Procesado anteriormente'
  | 'En proceso (se reintenta)'
  | 'Rechazado'
  | 'Error de conexión con el facturador'
  | `Error HTTP ${number}`
  | 'Respuesta no válida del facturador'
  | 'No enviado';

/** Lo que hay que guardar en la transacción DIAN tras una respuesta 200 del facturador. */
export interface ActualizacionTransaccion {
  estado: 1 | 0 | -1;
  responseDian: string;
  estadoDescripcion: string;
  estadoMensaje: string;
  fileName: string;
  /** request_factura_dian, o request_cc_dian en las cuentas de cobro. */
  requestDian: string;
  adFileName: string | null;
  /** CUFE/CUDE que devolvió la DIAN (XmlDocumentKey), en minúsculas, y dónde va. */
  clave: { campo: 'cufe' | 'cude'; valor: string } | null;
}

/** Interpretación de la respuesta del facturador (rama HTTP 200 de enviarFactura). */
export interface RespuestaInterpretada {
  /** status de enviarFactura: 1 enviado (o ya estaba en la DIAN), 0 no. */
  status: 0 | 1;
  mensaje: string;
  resultado: ResultadoEnvio;
  actualizacion: ActualizacionTransaccion;
  /** Aceptado: se borran los logs de error anteriores del documento. */
  borrarLogsDeError: boolean;
  /** Regla 90: se aprueba el log del envío que la DIAN sí aceptó. */
  procesadoAntes: boolean;
  /** Texto del log (responseDianLog o el mensaje). */
  logTexto: string;
  /** Estado del log en llx_facturacione_log_dian. */
  logEstado: 0 | 1;
}

const RE_XML_KEY = /<(?:\w+:)?XmlDocumentKey>\s*([0-9a-fA-F]{40,})\s*<\//;

/** XmlDocumentKey (CUFE/CUDE) de un texto de la DIAN, tal cual; null si no tiene. */
export function claveDocumentoDian(texto: string): string | null {
  return RE_XML_KEY.exec(texto)?.[1] ?? null;
}

/** stripos($texto, 'procesado anteriormente') !== false. */
export const esProcesadoAnteriormente = (texto: string) =>
  texto.toLowerCase().includes('procesado anteriormente');

/** `$x == 1` de PHP 8 para un valor de json_decode. */
function igualUno(v: unknown): boolean {
  if (v === true) return true;
  if (typeof v === 'number') return v === 1;
  if (typeof v === 'string') {
    const t = v.trim();
    return t !== '' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) && Number(t) === 1;
  }
  return false;
}

/**
 * (string) de un campo de la respuesta, para guardarlo. Los objetos/arreglos (que PHP no
 * podía escapar: la excepción dejaba el documento sin actualizar) se guardan como JSON.
 */
function campo(v: unknown): string {
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return phpString(v);
}

/** Recorta al largo de la columna (en modo estricto MySQL rechaza el UPDATE entero). */
const recortar = (s: string, largo: number) => mbSubstr(s, largo);

/**
 * Rama HTTP 200 de enviarFactura(): aceptado, regla 90 "procesado anteriormente",
 * código 98 "intente más tarde" (queda pendiente) o rechazado.
 *
 * @param res   cuerpo JSON ya decodificado (un objeto)
 * @param tabla tabla de la transacción
 * @param tipo  número del tipo de documento (2 y 4 son notas crédito: guardan el CUDE)
 */
export function interpretarRespuestaDian(
  res: Record<string, unknown>,
  tabla: string,
  tipo: number,
): RespuestaInterpretada {
  const textoDian = `${campo(res.responseDian)} ${campo(res.statusDescription)} ${campo(res.message)}`;
  const procesadoAntes = esProcesadoAnteriormente(textoDian);
  const intenteMasTarde =
    !procesadoAntes &&
    (campo(res.statusCode) === '98' ||
      /intente\s+m(a|á)s\s+tarde/iu.test(textoDian) ||
      /<(?:\w+:)?StatusCode>98<\//.test(textoDian));

  let status: 0 | 1;
  let mensaje: string;
  let estado: 1 | 0 | -1;
  let resultado: ResultadoEnvio;
  let logEstado: 0 | 1 | null = null;
  let adFileName: string | null = null;
  let borrarLogsDeError = false;

  if (igualUno(res.status)) {
    status = 1;
    mensaje = campo(res.message);
    estado = 1;
    resultado = 'Aceptado';
    adFileName = recortar(campo(res.fileNameAd), 100);
    borrarLogsDeError = true;
  } else if (procesadoAntes) {
    status = 1;
    mensaje =
      'La DIAN indica que el documento fue procesado anteriormente: se marca como procesado.';
    estado = 1;
    logEstado = 0; // el log queda como rechazo (regla 90) para revisar qué CUFE quedó en la DIAN
    resultado = 'Procesado anteriormente';
  } else if (intenteMasTarde) {
    status = 0;
    mensaje =
      'DIAN: intente más tarde (documento en proceso). Queda pendiente para el próximo envío.';
    estado = -1;
    resultado = 'En proceso (se reintenta)';
  } else {
    status = 0;
    mensaje = campo(res.message);
    estado = 0;
    resultado = 'Rechazado';
  }

  // Aceptado: el CUFE/CUDE es el que devolvió la DIAN; las notas crédito (2 y 4) lo guardan en cude.
  let clave: ActualizacionTransaccion['clave'] = null;
  if (estado === 1 && !procesadoAntes && tabla !== TABLA_CUENTA_COBRO) {
    const k = claveDocumentoDian(`${campo(res.responseDianLog)} ${campo(res.responseDian)}`);
    if (k !== null)
      clave = { campo: tipo === 2 || tipo === 4 ? 'cude' : 'cufe', valor: k.toLowerCase() };
  }

  // isset($resDian['responseDianLog']) ? … : $response['msg']
  const logTexto =
    res.responseDianLog !== null && res.responseDianLog !== undefined
      ? campo(res.responseDianLog)
      : mensaje;

  return {
    status,
    mensaje,
    resultado,
    actualizacion: {
      estado,
      responseDian: campo(res.responseDian),
      estadoDescripcion: recortar(campo(res.statusCode), 130),
      estadoMensaje: recortar(campo(res.statusDescription), 130),
      fileName: recortar(campo(res.fileNameXml), 100),
      requestDian: campo(res.invoiceDian),
      adFileName,
      clave,
    },
    borrarLogsDeError,
    procesadoAntes,
    logTexto,
    logEstado: logEstado ?? status,
  };
}

/** Fila de llx_facturacione_log_dian (más reciente primero). */
export interface LogDian {
  rowid: number;
  logTxt: string;
}

/**
 * Regla 90 (integrosAprobarLogProcesadoAnterior): qué log aprobar y su CUFE. Con los logs del
 * documento del más reciente al más antiguo (hasta 200): el rechazo es la regla 90 más reciente
 * y el aprobado, el primer log anterior a él con XmlDocumentKey que no sea otra regla 90; si no
 * hay, el del propio rechazo. null si no aplica (sin regla 90 o sin XmlDocumentKey).
 * (Si ya hay un log aprobado, quien llama no debe llamar.)
 */
export function logAAprobar(logs: LogDian[]): { rowid: number; cufe: string } | null {
  let rechazo: LogDian | null = null;
  let anterior: LogDian | null = null;
  for (const log of logs) {
    const regla90 = esProcesadoAnteriormente(log.logTxt);
    if (!rechazo) {
      if (regla90) rechazo = log;
      continue;
    }
    if (!regla90 && claveDocumentoDian(log.logTxt) !== null) {
      anterior = log;
      break;
    }
  }
  if (!rechazo) return null;
  const elegido = anterior ?? rechazo;
  const cufe = claveDocumentoDian(elegido.logTxt);
  return cufe === null ? null : { rowid: elegido.rowid, cufe };
}

/** Origen de los envíos de erp-node en la constancia ("Resultado · Origen · Documento · Mensaje"). */
export const ORIGEN_LOTE_ERP = 'Lote automático (erp-node)';
/** Página con la que quedan las constancias del lote (la misma que usa el lote de Dolibarr). */
export const CARD_LOTE_DIAN = '/scripts/dian/enviarFacturasDian.php';

/** Constancia de la auditoría de un envío (integrosDianConstanciaEnvio + integrosAuditoriaConstanciaSistema). */
export function constanciaEnvio(
  tabla: string,
  fkFactura: number,
  idDian: string | null,
  resultado: ResultadoEnvio,
  mensaje: string,
): {
  modulo: string;
  elementtype: string;
  fkElemento: number;
  card: string;
  cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
} | null {
  if (fkFactura <= 0) return null;
  const soporte = tabla.includes('cuenta_cobro');
  const msg = phpTrim(stripTags(mensaje));
  const valor =
    `${resultado} · ${ORIGEN_LOTE_ERP}` +
    (idDian !== null && idDian !== '' && idDian !== '0' ? ` · ${idDian}` : '') +
    (msg !== '' ? ` · ${msg}` : '');
  return {
    modulo: soporte ? 'facturas_proveedor' : 'dian_facturas',
    elementtype: soporte ? 'invoice_supplier' : 'invoice',
    fkElemento: fkFactura,
    card: soporte ? '/fourn/facture/card.php#dian' : CARD_LOTE_DIAN,
    cambios: [
      {
        campo: 'envio_dian',
        etiqueta: 'Envío a la DIAN',
        antes: '',
        despues: mbSubstr(valor, 1000),
      },
    ],
  };
}
