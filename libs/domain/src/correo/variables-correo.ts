import { escaparHtml } from './cuentas-correo.service.js';
import type { TipoCorreo } from './tipos-correo.js';

/** Una variable que se puede usar en el asunto o el contenido de una plantilla. */
export interface VariableCorreo {
  clave: string;
  descripcion: string;
  ejemplo: string;
  /** El valor ya es HTML (una tabla, un botón): no se escapa. */
  html?: boolean;
}

const v = (clave: string, descripcion: string, ejemplo: string, html = false): VariableCorreo => ({
  clave,
  descripcion,
  ejemplo,
  ...(html ? { html } : {}),
});

const COMUNES: VariableCorreo[] = [
  v('EMPRESA', 'Nombre de la empresa', 'Empresa de prueba S.A.S.'),
  v('USER_FULLNAME', 'Nombre de quien envía', 'Laura Gómez'),
  v('USER_EMAIL', 'Correo de quien envía', 'laura@empresa.com'),
  v('FECHA_HOY', 'Fecha de hoy', '11/12/2026'),
];

const DOCUMENTO: VariableCorreo[] = [
  v('REF', 'Número del documento', 'FE-1001'),
  v('TERCERO', 'Nombre del cliente o proveedor', 'Comercializadora Andina S.A.S.'),
  v('TERCERO_NIT', 'NIT o documento del tercero', '900.123.456-7'),
  v('FECHA', 'Fecha del documento', '11/12/2026'),
  v('TOTAL', 'Valor total, con signo', '$ 1.250.000'),
];

/** Variables propias de cada tipo de documento (además de las comunes). */
const PROPIAS: Record<TipoCorreo, VariableCorreo[]> = {
  factura: [
    ...DOCUMENTO,
    v('VENCE', 'Fecha de vencimiento', '10/01/2027'),
    v('SALDO', 'Saldo pendiente', '$ 1.250.000'),
    v('CUFE', 'CUFE de la DIAN', 'a1b2c3d4e5f6…'),
  ],
  nota_credito: [
    ...DOCUMENTO,
    v('FACTURA_AFECTADA', 'Factura que corrige', 'FE-0990'),
    v('CUFE', 'CUDE de la DIAN', 'a1b2c3d4e5f6…'),
  ],
  recibo_caja: [
    ...DOCUMENTO,
    v('CONCEPTO', 'Concepto del pago', 'Abono a la factura FE-1001'),
    v('MEDIO_PAGO', 'Medio de pago', 'Transferencia'),
  ],
  egreso: [
    ...DOCUMENTO,
    v('CONCEPTO', 'Concepto del pago', 'Pago de la factura FP-552'),
    v('MEDIO_PAGO', 'Medio de pago', 'Transferencia'),
  ],
  orden_compra: [...DOCUMENTO, v('FECHA_ENTREGA', 'Fecha de entrega esperada', '18/12/2026')],
  documento_soporte: [...DOCUMENTO, v('CUFE', 'CUDS de la DIAN', 'a1b2c3d4e5f6…')],
  pedido: [...DOCUMENTO, v('FECHA_ENTREGA', 'Fecha de entrega', '18/12/2026')],
  presupuesto: [
    ...DOCUMENTO,
    v('VALIDA_HASTA', 'Válido hasta', '26/12/2026'),
    v('REF_CLIENTE', 'Referencia del cliente', 'COT-552'),
    v('FECHA_ENTREGA', 'Fecha de entrega', '18/12/2026'),
    v(
      'PROPAL_LINES_TABLE',
      'Tabla con el detalle',
      '<table style="width:100%;border-collapse:collapse;font-size:13px"><tr><td style="padding:4px 0">Producto de ejemplo × 2</td><td style="text-align:right">$ 1.250.000</td></tr></table>',
      true,
    ),
    v(
      'ONLINE_SIGN_BUTTON',
      'Botón para aprobar en línea (vacío si no hay enlace)',
      '<a href="#" style="background:#0f5fa6;color:#fff;padding:12px 28px;text-decoration:none;font-weight:700">Aprobar o rechazar</a>',
      true,
    ),
    v('ONLINE_SIGN_URL', 'Enlace para aprobar en línea', 'https://erp.ejemplo.com/firma'),
    v('USER_SIGNATURE', 'Firma de quien envía', '<p>Laura Gómez<br>Ventas</p>', true),
  ],
  nomina: [
    v('NOMINA_REF', 'Referencia de la nómina', 'NOM-2026-23'),
    v('EMPLEADO_NOMBRE', 'Nombre del empleado', 'Carlos Pérez'),
    v('EMPLEADO_CEDULA', 'Cédula del empleado', '1.020.304.050'),
    v('PERIODO_INICIO', 'Inicio del período', '01/12/2026'),
    v('PERIODO_FIN', 'Fin del período', '15/12/2026'),
    v('FECHA_PAGO', 'Fecha de pago', '15/12/2026'),
  ],
  general: [v('TERCERO', 'Nombre del destinatario', 'Comercializadora Andina S.A.S.')],
};

/**
 * Nombres que usan las plantillas del ERP clásico y que equivalen a una variable nuestra:
 * las de Dolibarr (__THIRDPARTY_NAME__…) y las de la plantilla de factura de integros (_VALOR_…).
 */
const ALIAS: Record<string, string> = {
  THIRDPARTY_NAME: 'TERCERO',
  '[MAIN_INFO_SOCIETE_NOM]': 'EMPRESA',
  MYCOMPANY_NAME: 'EMPRESA',
  DATE_CREATION: 'FECHA',
  DATE_YMD: 'FECHA',
  DATE_DUE_YMD: 'VENCE',
  TOTAL_TTC: 'TOTAL_NUMERO',
  TOTAL_TTC_FMT: 'TOTAL_NUMERO',
  REF_CLIENT: 'REF_CLIENTE',
  DATE_DELIVERY: 'FECHA_ENTREGA',
  SENDEREMAIL_SIGNATURE: 'USER_SIGNATURE',
  EMPRESA_NOMBRE: 'EMPRESA',
  // Plantilla PLANTILLA_FACTURA de integros (con un solo guion bajo).
  _EMISOR_: 'EMPRESA',
  _NAME_RECEPTOR_: 'TERCERO',
  _NUMERO_FACTURA_: 'REF',
  _FECHA_FACTURA_: 'FECHA',
  _VALOR_: 'TOTAL',
};

/** Variables de un tipo de documento: las comunes primero. */
export function variablesDe(tipo: TipoCorreo): VariableCorreo[] {
  return [...COMUNES, ...(PROPIAS[tipo] ?? [])];
}

/** Valores de ejemplo (para la vista previa). */
export function ejemplosDe(tipo: TipoCorreo): Record<string, string> {
  const out: Record<string, string> = {};
  for (const x of variablesDe(tipo)) out[x.clave] = x.ejemplo;
  if (out['TOTAL']) out['TOTAL_NUMERO'] = out['TOTAL'].replace(/^\$\s*/, '');
  return out;
}

const PATRON =
  /__(\[[A-Z0-9_]+\]|[A-Z][A-Z0-9_]*)__|_(EMISOR|NAME_RECEPTOR|NUMERO_FACTURA|FECHA_FACTURA|VALOR)_/g;

/** Las variables HTML (tablas, botones) de todos los tipos. */
const CLAVES_HTML = new Set(
  Object.values(PROPIAS)
    .flat()
    .filter((x) => x.html)
    .map((x) => x.clave),
);

/**
 * Reemplaza las variables (`__REF__`, `__THIRDPARTY_NAME__`, `_VALOR_`…) con sus valores. En el
 * contenido (`html`) los valores se escapan, salvo las variables que ya son HTML. Las variables que
 * no tienen valor se dejan como están, para que se note al revisar.
 */
export function aplicarVariables(
  texto: string,
  valores: Record<string, string>,
  modo: 'texto' | 'html',
): string {
  return texto.replace(PATRON, (todo: string, larga?: string, corta?: string) => {
    const nombre = larga ?? `_${corta}_`;
    const clave = ALIAS[nombre] ?? nombre;
    const valor = valores[clave];
    if (valor === undefined) return todo;
    if (modo === 'texto') return valor.replace(/[\r\n]+/g, ' ');
    return CLAVES_HTML.has(clave) ? valor : escaparHtml(valor);
  });
}

/** Variables que el texto usa y no están en `valores` (para avisar en el editor). */
export function variablesSinValor(texto: string, valores: Record<string, string>): string[] {
  const faltan = new Set<string>();
  for (const m of texto.matchAll(PATRON)) {
    const nombre = m[1] ?? `_${m[2]}_`;
    const clave = ALIAS[nombre] ?? nombre;
    if (valores[clave] === undefined) faltan.add(m[0]);
  }
  return [...faltan];
}
