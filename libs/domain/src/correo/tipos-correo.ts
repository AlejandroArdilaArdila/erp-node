/** Tipos de documento que se envían por correo; a cada uno se le puede asignar una cuenta. */
export const TIPOS_CORREO = [
  { tipo: 'factura', nombre: 'Facturas de venta' },
  { tipo: 'nota_credito', nombre: 'Notas crédito' },
  { tipo: 'recibo_caja', nombre: 'Recibos de caja' },
  { tipo: 'egreso', nombre: 'Egresos' },
  { tipo: 'orden_compra', nombre: 'Órdenes de compra' },
  { tipo: 'documento_soporte', nombre: 'Documento soporte y facturas de proveedor' },
  { tipo: 'pedido', nombre: 'Pedidos de venta' },
  { tipo: 'presupuesto', nombre: 'Presupuestos' },
  { tipo: 'nomina', nombre: 'Nómina (desprendibles y documentos)' },
  { tipo: 'general', nombre: 'Otros avisos (retenciones, dotación, pedidos a terceros)' },
] as const;

export type TipoCorreo = (typeof TIPOS_CORREO)[number]['tipo'];

export const esTipoCorreo = (t: string): t is TipoCorreo => TIPOS_CORREO.some((x) => x.tipo === t);

export type ProveedorCorreo = 'smtp' | 'graph' | 'google';

export const NOMBRE_PROVEEDOR: Record<ProveedorCorreo, string> = {
  smtp: 'SMTP',
  graph: 'Microsoft 365',
  google: 'Google Workspace',
};

/** Correo válido para destinatario o remitente (sin nombres, sin listas). */
export const correoValido = (c: string) =>
  c.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(c);
