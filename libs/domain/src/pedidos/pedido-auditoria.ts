/**
 * Foto de auditoría del pedido de venta como la de integros (custom/integros/lib/
 * ventas_tabs_cambios.lib.php, tipo 'pedido'): cabecera, líneas, contactos, movimientos de stock,
 * vínculos, correos y enlaces. Los archivos de la carpeta no entran (como en la del presupuesto).
 */

import {
  type CambioAuditoria,
  type DefinicionExtra,
  dineroAuditoria,
  type FilaExtra,
  type FotoAuditoria,
  fechaAuditoria,
  fechaHoraAuditoria,
  fotoExtrasAuditoria,
  numeroAuditoria,
  ponerEnFoto,
  recortarAuditoria,
  textoAuditoria,
  tituloVentas,
} from '@erp/dolibarr';

export interface DatosFotoPedido {
  ref: string;
  refCliente: string | null;
  cliente: string;
  estado: number;
  facturado: boolean;
  fecha: string | null;
  entrega: string | null;
  condicionPago: string;
  modoPago: string;
  cuenta: string;
  anticipo: string | null;
  disponibilidad: string;
  metodoEnvio: string;
  almacen: string;
  origen: string;
  proyecto: string;
  incoterms: string;
  moneda: string | null;
  tasaMoneda: string | null;
  descuentoGlobal: string | null;
  modeloPdf: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  totalSinIva: string | null;
  totalIva: string | null;
  totalConIva: string | null;
  totalDivisa: string | null;
  extras: FilaExtra | null;
  lineas: Array<{
    id: number;
    rang: number;
    refProducto: string | null;
    nombreProducto: string | null;
    descripcion: string | null;
    cantidad: string | null;
    precio: string | null;
    precioDivisa: string | null;
    descuento: string | null;
    iva: string | null;
    totalSinIva: string | null;
    totalConIva: string | null;
    extras: FilaExtra | null;
  }>;
  contactos: Array<{ id: number; codigo: string; rol: string; persona: string }>;
  stock: Array<{
    id: number;
    valor: string | null;
    lote: string | null;
    producto: string;
    bodega: string;
  }>;
  vinculos: Array<{ id: number; texto: string }>;
  correos: Array<{
    id: number;
    fecha: string | null;
    para: string | null;
    copia: string | null;
    asunto: string | null;
  }>;
  enlaces: Array<{ id: number; url: string; etiqueta: string }>;
}

const ROLES: Record<string, string> = {
  BILLING: 'Contacto de facturación',
  CUSTOMER: 'Contacto de seguimiento',
  SHIPPING: 'Contacto de entrega',
  SALESREPFOLL: 'Comercial responsable',
  DELIVERY: 'Lugar de entrega',
};

const ESTADOS_PEDIDO: Record<number, string> = {
  [-1]: 'Anulado',
  0: 'Borrador',
  1: 'Validado',
  2: 'En proceso',
  3: 'Entregado',
};
const TITULOS_PEDIDO: Record<string, string> = {
  Validado: 'validado',
  Borrador: 'devuelto a borrador',
  Anulado: 'anulado',
  'En proceso': 'en proceso',
  Entregado: 'clasificado como entregado',
};

/** integrosVentasTabsFoto('pedido'). */
export function fotoPedido(
  d: DatosFotoPedido | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
  monedaEmpresa: string,
): FotoAuditoria {
  const f: FotoAuditoria = new Map();
  if (!d) return f;
  const enDivisa = !!d.moneda && d.moneda !== monedaEmpresa;
  ponerEnFoto(f, 'ref', 'Referencia', d.ref);
  ponerEnFoto(f, 'ref_client', 'Ref. cliente', d.refCliente);
  ponerEnFoto(f, 'fk_soc', 'Cliente', d.cliente);
  ponerEnFoto(f, 'fk_statut', 'Estado', ESTADOS_PEDIDO[d.estado] ?? String(d.estado));
  ponerEnFoto(f, 'facturado', 'Facturado', d.facturado ? 'Sí' : 'No');
  ponerEnFoto(f, 'date_commande', 'Fecha del pedido', fechaAuditoria(d.fecha));
  ponerEnFoto(f, 'date_livraison', 'Fecha de entrega', fechaAuditoria(d.entrega));
  ponerEnFoto(f, 'fk_cond_reglement', 'Condiciones de pago', d.condicionPago);
  ponerEnFoto(f, 'fk_mode_reglement', 'Forma de pago', d.modoPago);
  ponerEnFoto(f, 'fk_account', 'Cuenta bancaria', d.cuenta);
  ponerEnFoto(f, 'deposit_percent', 'Anticipo %', numeroAuditoria(d.anticipo));
  ponerEnFoto(f, 'fk_availability', 'Tiempo de entrega', d.disponibilidad);
  ponerEnFoto(f, 'fk_shipping_method', 'Método de envío', d.metodoEnvio);
  ponerEnFoto(f, 'fk_warehouse', 'Almacén', d.almacen);
  ponerEnFoto(f, 'fk_input_reason', 'Origen', d.origen);
  ponerEnFoto(f, 'fk_projet', 'Proyecto', d.proyecto);
  ponerEnFoto(f, 'incoterms', 'Incoterms', d.incoterms);
  ponerEnFoto(f, 'multicurrency_code', 'Moneda', d.moneda);
  ponerEnFoto(f, 'multicurrency_tx', 'Tasa de cambio', numeroAuditoria(d.tasaMoneda));
  ponerEnFoto(
    f,
    'remise_percent',
    'Descuento global %',
    d.descuentoGlobal !== null && Number(d.descuentoGlobal) !== 0
      ? numeroAuditoria(d.descuentoGlobal)
      : '',
  );
  ponerEnFoto(f, 'model_pdf', 'Modelo de documento', d.modeloPdf);
  ponerEnFoto(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  ponerEnFoto(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  ponerEnFoto(f, 'total_ht', 'Total sin IVA', dineroAuditoria(d.totalSinIva));
  ponerEnFoto(f, 'total_tva', 'Total IVA', dineroAuditoria(d.totalIva));
  ponerEnFoto(f, 'total_ttc', 'Total con IVA', dineroAuditoria(d.totalConIva));
  if (enDivisa) {
    ponerEnFoto(
      f,
      'multicurrency_total_ttc',
      `Total con IVA (${d.moneda ?? ''})`,
      numeroAuditoria(d.totalDivisa),
    );
  }
  fotoExtrasAuditoria(f, extras.cabecera, d.extras, 'options_');
  for (const l of d.lineas) {
    const k = `linea_${l.id}_`;
    const conProducto = l.refProducto !== null;
    const pre = `Línea ${l.rang}${conProducto ? ` (${l.refProducto})` : ''} - `;
    ponerEnFoto(
      f,
      `${k}producto`,
      `${pre}Producto`,
      conProducto
        ? `${l.refProducto} - ${l.nombreProducto ?? ''}`
        : recortarAuditoria(textoAuditoria(l.descripcion), 60),
    );
    if (conProducto)
      ponerEnFoto(f, `${k}descripcion`, `${pre}Descripción`, textoAuditoria(l.descripcion));
    ponerEnFoto(f, `${k}qty`, `${pre}Cantidad`, numeroAuditoria(l.cantidad));
    ponerEnFoto(f, `${k}pu_ht`, `${pre}Precio unitario`, dineroAuditoria(l.precio));
    if (enDivisa) {
      ponerEnFoto(
        f,
        `${k}pu_divisa`,
        `${pre}Precio unitario (${d.moneda ?? ''})`,
        numeroAuditoria(l.precioDivisa),
      );
    }
    ponerEnFoto(f, `${k}remise_percent`, `${pre}Descuento %`, numeroAuditoria(l.descuento));
    ponerEnFoto(f, `${k}tva_tx`, `${pre}IVA %`, numeroAuditoria(l.iva));
    ponerEnFoto(f, `${k}total_ht`, `${pre}Total sin IVA`, dineroAuditoria(l.totalSinIva));
    ponerEnFoto(f, `${k}total_ttc`, `${pre}Total con IVA`, dineroAuditoria(l.totalConIva));
    ponerEnFoto(f, `${k}rang`, `${pre}Posición`, String(l.rang));
    fotoExtrasAuditoria(f, extras.linea, l.extras, `${k}options_`, pre);
  }
  for (const c of d.contactos) {
    ponerEnFoto(f, `contacto_${c.id}`, ROLES[c.codigo] ?? c.rol, c.persona);
  }
  for (const m of d.stock) {
    ponerEnFoto(
      f,
      `stock_${m.id}`,
      `Movimiento de stock #${m.id}`,
      `${m.producto} - ${m.bodega}: ${numeroAuditoria(m.valor)}${m.lote ? ` (lote/serie ${m.lote})` : ''}`,
    );
  }
  for (const v of d.vinculos) ponerEnFoto(f, `vinculo_${v.id}`, 'Documento vinculado', v.texto);
  for (const c of d.correos) {
    ponerEnFoto(
      f,
      `correo_${c.id}`,
      'Correo enviado',
      `${fechaHoraAuditoria(c.fecha)} - para: ${c.para ?? ''}${c.copia ? ` - copia: ${c.copia}` : ''}${c.asunto ? ` - ${c.asunto}` : ''}`,
    );
  }
  for (const e of d.enlaces) {
    ponerEnFoto(
      f,
      `enlace_${e.id}`,
      'Enlace',
      `${e.etiqueta !== '' ? `${e.etiqueta} - ` : ''}${e.url}`,
    );
  }
  return f;
}

/** integrosAuditoriaTabsEvento del pedido: "Pedido REF: título" y el detalle de los cambios. */
export function textoEventoPedido(
  pedido: { ref: string; refCliente: string | null },
  cambios: CambioAuditoria[],
  nuevo: boolean,
  pestana = 'Pedido',
): { etiqueta: string; nota: string } {
  const titulo = tituloVentas(cambios, { titulos: TITULOS_PEDIDO, femenino: false });
  const etiqueta = recortarAuditoria(
    `Pedido ${pedido.ref}${titulo !== '' ? `: ${titulo}` : ` ${nuevo ? 'creado' : 'modificado'} (${pestana})`}`,
    250,
  );
  const detalle = [
    `Pedido ${pedido.ref}${pedido.refCliente ? ` - ${pedido.refCliente}` : ''}`,
    `Pestaña: ${pestana}`,
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortarAuditoria(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortarAuditoria(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}
