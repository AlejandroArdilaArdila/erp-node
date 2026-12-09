/**
 * Traducción de los diccionarios de condiciones y medios de pago como la hace Dolibarr en la ficha
 * del tercero ($langs->trans('PaymentConditionShort' . code) / 'PaymentType' . code) con el idioma
 * es_CO: langs/es_CO/bills.lang y, lo que no esté ahí, langs/es_ES/bills.lang. Si no hay traducción
 * se usa el texto del diccionario (como el original).
 */
const CONDICIONES_ES_ES: Record<string, string> = {
  RECEP: 'Acuse de recibo',
  '30D': '30 días',
  '30DENDMONTH': '30 días a fin de mes',
  '60D': '60 días',
  '60DENDMONTH': '60 días fin de mes',
  PT_DELIVERY: 'A la entrega',
  PT_ORDER: 'Orden',
  PT_5050: '50/50',
  '10D': '10 días',
  '10DENDMONTH': '10 días fin de mes',
  '14D': '14 días',
  '14DENDMONTH': '14 días fin de mes',
  DEP30PCTDEL: '__DEPOSIT_PERCENT__% depósito',
};
const CONDICIONES_ES_CO: Record<string, string> = {
  RECEP: 'A la recepción',
  '30D': '30 dias',
  '30DENDMONTH': '30 días de fin de mes',
  '60DENDMONTH': '60 días de fin de mes',
  PT_DELIVERY: 'Entrega',
  '10DENDMONTH': '10 días de fin de mes',
  '14D': '14 dias',
  '14DENDMONTH': '14 días de fin de mes',
};

const MEDIOS_ES_ES: Record<string, string> = {
  VIR: 'Transferencia bancaria',
  PRE: 'Domiciliación',
  LIQ: 'Efectivo',
  CB: 'Tarjeta',
  CHQ: 'Cheque',
  TIP: 'TIP (Titulo interbancario de pago)',
  VAD: 'Pago en línea',
  TRA: 'Banco borrador',
  FAC: 'Factor',
  DC: 'Tarjeta de Débito/Crédito',
  PP: 'PayPal',
};
const MEDIOS_ES_CO: Record<string, string> = {
  VIR: 'transferencia bancaria',
  PRE: 'Orden de pago de domiciliación bancaria',
  CB: 'Tarjeta de crédito',
  CHQ: 'Verificar',
  TIP: 'TIP (Documentos contra pago)',
  TRA: 'giro bancario',
  DC: 'Tarjeta de crédito débito',
};

const CONDICIONES = { ...CONDICIONES_ES_ES, ...CONDICIONES_ES_CO };
const MEDIOS = { ...MEDIOS_ES_ES, ...MEDIOS_ES_CO };

const traducir = (mapa: Record<string, string>, codigo: string | null, texto: string | null) =>
  (codigo && Object.hasOwn(mapa, codigo) ? mapa[codigo] : undefined) ?? texto;

export const condicionPagoTraducida = (codigo: string | null, texto: string | null) =>
  traducir(CONDICIONES, codigo, texto);
export const medioPagoTraducido = (codigo: string | null, texto: string | null) =>
  traducir(MEDIOS, codigo, texto);
