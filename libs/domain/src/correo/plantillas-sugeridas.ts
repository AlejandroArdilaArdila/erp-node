import type { TipoCorreo } from './tipos-correo.js';

/** Plantilla lista para usar cuando el tipo de documento no tiene ninguna configurada. */
export interface PlantillaSugerida {
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
}

const COLOR: Record<TipoCorreo, string> = {
  factura: '#1b5e20',
  nota_credito: '#8a5200',
  recibo_caja: '#0f5fa6',
  egreso: '#0f5fa6',
  orden_compra: '#4a3a8c',
  documento_soporte: '#4a3a8c',
  pedido: '#1b5e20',
  presupuesto: '#0f5fa6',
  nomina: '#00695c',
  general: '#37474f',
};

const fila = (etiqueta: string, valor: string, destacado = false) =>
  `<tr style="border-top:1px solid #e5e7eb"><td style="padding:8px 0;color:#6b7280">${etiqueta}</td>` +
  `<td style="padding:8px 0;text-align:right;font-weight:${destacado ? '700' : '600'}${destacado ? ';font-size:16px' : ''}">${valor}</td></tr>`;

/** Diseño común: franja con el título, saludo, texto, tabla de datos y firma. */
function disenar(
  tipo: TipoCorreo,
  titulo: string,
  saludo: string,
  parrafos: string[],
  filas: string[],
): string {
  const color = COLOR[tipo];
  return [
    '<div style="max-width:600px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#1f2937">',
    `<div style="background:${color};padding:22px 32px;text-align:center">`,
    `<span style="color:#ffffff;font-size:20px;font-weight:700">${titulo}</span>`,
    '</div>',
    '<div style="background:#ffffff;padding:28px 32px;border:1px solid #e5e7eb;border-top:none">',
    `<p style="font-size:15px;margin-top:0">${saludo}</p>`,
    ...parrafos.map((p) => `<p style="font-size:15px;line-height:1.6">${p}</p>`),
    filas.length
      ? `<table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:14px">${filas.join('')}</table>`
      : '',
    '<p style="font-size:14px;margin-top:24px">Cordialmente,<br /><strong>__USER_FULLNAME__</strong><br />__EMPRESA__</p>',
    '</div>',
    '<div style="text-align:center;padding:14px;font-size:11px;color:#9ca3af">Mensaje enviado desde el ERP de __EMPRESA__.</div>',
    '</div>',
  ]
    .filter((x) => x !== '')
    .join('\n');
}

const DOC = (total = 'Valor total') => [
  fila('Número', '__REF__'),
  fila('Fecha', '__FECHA__'),
  fila(total, '__TOTAL__', true),
];

const SUGERIDAS: Record<TipoCorreo, PlantillaSugerida> = {
  factura: {
    nombre: 'Factura electrónica',
    asunto: 'Factura electrónica __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'factura',
      'Factura electrónica',
      'Hola <strong>__TERCERO__</strong>,',
      [
        'Adjuntamos la factura electrónica <strong>__REF__</strong> con su representación en PDF y el archivo de la DIAN.',
      ],
      [...DOC(), fila('Vence', '__VENCE__')],
    ),
  },
  nota_credito: {
    nombre: 'Nota crédito',
    asunto: 'Nota crédito __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'nota_credito',
      'Nota crédito',
      'Hola <strong>__TERCERO__</strong>,',
      [
        'Adjuntamos la nota crédito <strong>__REF__</strong>, que corrige la factura <strong>__FACTURA_AFECTADA__</strong>.',
      ],
      DOC(),
    ),
  },
  recibo_caja: {
    nombre: 'Recibo de caja',
    asunto: 'Recibo de caja __REF__ - __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'recibo_caja',
      'Recibimos tu pago',
      'Hola <strong>__TERCERO__</strong>,',
      ['Gracias por tu pago. Adjuntamos el recibo de caja <strong>__REF__</strong>.'],
      [
        fila('Recibo', '__REF__'),
        fila('Fecha', '__FECHA__'),
        fila('Concepto', '__CONCEPTO__'),
        fila('Medio de pago', '__MEDIO_PAGO__'),
        fila('Valor recibido', '__TOTAL__', true),
      ],
    ),
  },
  egreso: {
    nombre: 'Comprobante de egreso',
    asunto: 'Comprobante de pago __REF__ - __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'egreso',
      'Te realizamos un pago',
      'Hola <strong>__TERCERO__</strong>,',
      [
        'Te informamos que realizamos un pago a tu favor. Adjuntamos el comprobante de egreso <strong>__REF__</strong>.',
      ],
      [
        fila('Comprobante', '__REF__'),
        fila('Fecha', '__FECHA__'),
        fila('Concepto', '__CONCEPTO__'),
        fila('Medio de pago', '__MEDIO_PAGO__'),
        fila('Valor pagado', '__TOTAL__', true),
      ],
    ),
  },
  orden_compra: {
    nombre: 'Orden de compra',
    asunto: 'Orden de compra __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'orden_compra',
      'Orden de compra',
      'Hola <strong>__TERCERO__</strong>,',
      [
        'Adjuntamos la orden de compra <strong>__REF__</strong>. Por favor confírmanos la fecha de entrega.',
      ],
      [...DOC(), fila('Entrega esperada', '__FECHA_ENTREGA__')],
    ),
  },
  documento_soporte: {
    nombre: 'Documento soporte',
    asunto: 'Documento soporte __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'documento_soporte',
      'Documento soporte',
      'Hola <strong>__TERCERO__</strong>,',
      ['Adjuntamos el documento soporte <strong>__REF__</strong> de la compra que te hicimos.'],
      DOC(),
    ),
  },
  pedido: {
    nombre: 'Pedido de venta',
    asunto: 'Pedido __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'pedido',
      'Confirmación de pedido',
      'Hola <strong>__TERCERO__</strong>,',
      ['Recibimos tu pedido <strong>__REF__</strong>. Adjuntamos el detalle.'],
      [...DOC(), fila('Entrega', '__FECHA_ENTREGA__')],
    ),
  },
  presupuesto: {
    nombre: 'Presupuesto',
    asunto: 'Propuesta comercial __REF__ de __EMPRESA__',
    adjuntar: true,
    contenido: disenar(
      'presupuesto',
      'Nueva propuesta comercial',
      'Hola <strong>__TERCERO__</strong>,',
      [
        'Preparamos la propuesta comercial <strong>__REF__</strong> para tu revisión. El detalle completo va en el PDF adjunto.',
      ],
      [...DOC(), fila('Válida hasta', '__VALIDA_HASTA__')],
    ),
  },
  nomina: {
    nombre: 'Desprendible de nómina',
    asunto: 'Desprendible de pago __NOMINA_REF__',
    adjuntar: true,
    contenido: disenar(
      'nomina',
      'Tu desprendible de pago',
      'Hola <strong>__EMPLEADO_NOMBRE__</strong>,',
      ['Adjunto encontrarás tu desprendible de pago.'],
      [
        fila('Nómina', '__NOMINA_REF__'),
        fila('Período', '__PERIODO_INICIO__ al __PERIODO_FIN__'),
        fila('Fecha de pago', '__FECHA_PAGO__'),
      ],
    ),
  },
  general: {
    nombre: 'Aviso general',
    asunto: 'Mensaje de __EMPRESA__',
    adjuntar: false,
    contenido: disenar(
      'general',
      'Aviso',
      'Hola <strong>__TERCERO__</strong>,',
      ['Escriba aquí el mensaje.'],
      [],
    ),
  },
};

export const plantillaSugerida = (tipo: TipoCorreo): PlantillaSugerida => SUGERIDAS[tipo];
