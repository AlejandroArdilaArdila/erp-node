import type { DocumentoCorreo } from './envio-documento.service.js';
import { fechaCorreo, pesosCorreo } from './formatos-correo.js';
import type { TipoCorreo } from './tipos-correo.js';

/** Lo que recibos y egresos tienen en común para su correo. */
export interface ComprobanteParaCorreo {
  ref: string;
  fecha: string;
  valor: string;
  observacion: string | null;
  email: string;
  tercero: { nombre: string; nit: string };
  mediosPago: string[];
  movimientos: Array<{ facturas: string }>;
}

/** Texto plano de la observación (es HTML del editor del ERP clásico). */
const textoPlano = (html: string | null) =>
  (html ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * El correo de un recibo de caja o un comprobante de egreso: el tercero como destinatario, sus
 * variables (CONCEPTO: los documentos que paga o, si no hay, la observación) y el PDF adjunto.
 */
export function documentoCorreoComprobante(
  tipo: Extract<TipoCorreo, 'recibo_caja' | 'egreso'>,
  id: number,
  d: ComprobanteParaCorreo,
  empresa: string,
): DocumentoCorreo {
  const documentos = [...new Set(d.movimientos.map((m) => m.facturas.trim()).filter(Boolean))];
  const concepto = documentos.length
    ? `${tipo === 'egreso' ? 'Pago' : 'Abono'} de ${documentos.join(', ')}`
    : textoPlano(d.observacion);
  return {
    tipo,
    idDocumento: id,
    refDocumento: d.ref,
    para: d.email ? [d.email] : [],
    valores: {
      EMPRESA: empresa,
      REF: d.ref,
      TERCERO: d.tercero.nombre,
      TERCERO_NIT: d.tercero.nit,
      FECHA: fechaCorreo(d.fecha),
      TOTAL: pesosCorreo(d.valor),
      CONCEPTO: concepto,
      MEDIO_PAGO: d.mediosPago.filter(Boolean).join(', '),
    },
    adjuntos: [
      {
        clave: 'pdf',
        nombre: `${tipo === 'egreso' ? 'comprobante_egreso_' : 'recibo_caja_'}${d.ref}.pdf`,
        marcado: true,
      },
    ],
  };
}
