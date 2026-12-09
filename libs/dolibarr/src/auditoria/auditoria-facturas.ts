/**
 * Foto de auditoría de las facturas de cliente y de proveedor como la de integros
 * (custom/integros/lib/factura_tabs_cambios.lib.php, integrosFacturaTabsFoto con sus dos tipos) y el
 * título del evento según lo que cambió (integrosFacturaTabsTituloEvento).
 *
 * Sin los archivos de la carpeta de documentos: erp-node no genera el PDF y, cuando la factura los
 * tiene, son los mismos antes y después (ver docs/pendientes-equipo.md).
 */

import {
  type CambioAuditoria,
  type DefinicionExtra,
  dineroAuditoria,
  fechaAuditoria,
  fechaHoraAuditoria,
  type FilaExtra,
  type FotoAuditoria,
  fotoExtrasAuditoria,
  numeroAuditoria,
  ponerEnFoto,
  recortarAuditoria,
  textoAuditoria,
} from './auditoria-ventas.js';

const TIPOS: Record<number, string> = {
  0: 'Estándar',
  1: 'Reemplazo',
  2: 'Nota crédito',
  3: 'Anticipo',
  5: 'Situación',
};
const ESTADOS: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Pagada',
  3: 'Abandonada',
};

export interface DatosFotoFactura {
  ref: string;
  /** ref_supplier (proveedor) o ref_client (cliente). */
  refProveedor: string | null;
  /** libelle: solo la factura de proveedor. */
  etiqueta: string | null;
  /** El tercero (nom). */
  proveedor: string;
  tipo: number;
  estado: number;
  pagada: boolean;
  codigoCierre: string | null;
  notaCierre: string | null;
  fecha: string | null;
  vencimiento: string | null;
  condicionPago: string;
  modoPago: string;
  cuenta: string;
  proyecto: string;
  facturaOrigen: string;
  /** vat_reverse_charge: solo la factura de proveedor (la de cliente no tiene la columna). */
  autoliquidacionIva: boolean;
  /** fk_input_reason (origen): solo la factura de cliente. */
  origen?: string;
  incoterms: string;
  modoTransporte: string;
  moneda: string | null;
  tasaMoneda: string | null;
  modeloPdf: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  totalSinIva: string | null;
  totalIva: string | null;
  totalConIva: string | null;
  extras: FilaExtra | null;
  lineas: Array<{
    id: number;
    rang: number;
    refProducto: string | null;
    nombreProducto: string | null;
    descripcion: string | null;
    cantidad: string | null;
    precio: string | null;
    descuento: string | null;
    iva: string | null;
    totalSinIva: string | null;
    totalConIva: string | null;
    /** fk_warehouse y batch: solo las líneas de la factura de cliente. */
    bodega?: string;
    lote?: string | null;
    extras: FilaExtra | null;
  }>;
  pagos: Array<{
    id: number;
    ref: string;
    fecha: string | null;
    monto: string;
    modo: string | null;
  }>;
  descuentos: Array<{ id: number; monto: string; descripcion: string | null; aplicado: boolean }>;
  movimientosStock: Array<{
    id: number;
    producto: string | null;
    bodega: string | null;
    valor: string;
    lote: string | null;
  }>;
  notasCredito: Array<{ id: number; ref: string; total: string }>;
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

export function fotoFacturaAuditoria(
  d: DatosFotoFactura | null,
  extras: { cabecera: DefinicionExtra[]; linea: DefinicionExtra[] },
  tipo: 'cliente' | 'proveedor' = 'proveedor',
): FotoAuditoria {
  const f: FotoAuditoria = new Map();
  if (!d) return f;
  const cliente = tipo === 'cliente';
  ponerEnFoto(f, 'ref', 'Referencia', d.ref);
  if (cliente) ponerEnFoto(f, 'ref_client', 'Ref. cliente', d.refProveedor);
  else {
    ponerEnFoto(f, 'ref_supplier', 'Ref. proveedor', d.refProveedor);
    ponerEnFoto(f, 'libelle', 'Etiqueta', d.etiqueta);
  }
  ponerEnFoto(f, 'fk_soc', cliente ? 'Cliente' : 'Proveedor', d.proveedor);
  ponerEnFoto(f, 'type', 'Tipo', TIPOS[d.tipo] ?? String(d.tipo));
  ponerEnFoto(f, 'fk_statut', 'Estado', ESTADOS[d.estado] ?? String(d.estado));
  ponerEnFoto(f, 'paye', 'Pagada', d.pagada ? 'Sí' : 'No');
  ponerEnFoto(f, 'close_code', 'Motivo de cierre', d.codigoCierre);
  ponerEnFoto(f, 'close_note', 'Nota de cierre', d.notaCierre);
  ponerEnFoto(f, 'datef', 'Fecha de facturación', fechaAuditoria(d.fecha));
  ponerEnFoto(f, 'date_lim_reglement', 'Fecha límite de pago', fechaAuditoria(d.vencimiento));
  ponerEnFoto(f, 'fk_cond_reglement', 'Condiciones de pago', d.condicionPago);
  ponerEnFoto(f, 'fk_mode_reglement', 'Forma de pago', d.modoPago);
  ponerEnFoto(f, 'fk_account', 'Cuenta bancaria', d.cuenta);
  ponerEnFoto(f, 'fk_projet', 'Proyecto', d.proyecto);
  ponerEnFoto(f, 'fk_facture_source', 'Factura origen', d.facturaOrigen);
  if (!cliente)
    ponerEnFoto(
      f,
      'vat_reverse_charge',
      'Autoliquidación de IVA',
      d.autoliquidacionIva ? 'Sí' : 'No',
    );
  if (cliente) ponerEnFoto(f, 'fk_input_reason', 'Origen', d.origen ?? '');
  ponerEnFoto(f, 'incoterms', 'Incoterms', d.incoterms);
  ponerEnFoto(f, 'fk_transport_mode', 'Modo de transporte', d.modoTransporte);
  ponerEnFoto(f, 'multicurrency_code', 'Moneda', d.moneda);
  ponerEnFoto(f, 'multicurrency_tx', 'Tasa de cambio', numeroAuditoria(d.tasaMoneda));
  ponerEnFoto(f, 'model_pdf', 'Modelo de documento', d.modeloPdf);
  ponerEnFoto(f, 'note_public', 'Nota pública', textoAuditoria(d.notaPublica));
  ponerEnFoto(f, 'note_private', 'Nota privada', textoAuditoria(d.notaPrivada));
  ponerEnFoto(f, 'total_ht', 'Total sin IVA', dineroAuditoria(d.totalSinIva));
  ponerEnFoto(f, 'total_tva', 'Total IVA', dineroAuditoria(d.totalIva));
  ponerEnFoto(f, 'total_ttc', 'Total con IVA', dineroAuditoria(d.totalConIva));
  fotoExtrasAuditoria(f, extras.cabecera, d.extras, 'options_');
  for (const l of d.lineas) {
    const k = `linea_${l.id}_`;
    const conProducto = l.refProducto !== null;
    const pre = `Línea ${l.rang}${conProducto ? ` (${l.refProducto})` : ''} - `;
    const producto = conProducto
      ? `${l.refProducto} - ${l.nombreProducto ?? ''}`
      : recortarAuditoria(textoAuditoria(l.descripcion), 60);
    ponerEnFoto(f, `${k}producto`, `${pre}Producto`, producto);
    if (conProducto)
      ponerEnFoto(f, `${k}descripcion`, `${pre}Descripción`, textoAuditoria(l.descripcion));
    ponerEnFoto(f, `${k}qty`, `${pre}Cantidad`, numeroAuditoria(l.cantidad));
    ponerEnFoto(f, `${k}pu_ht`, `${pre}Precio unitario`, dineroAuditoria(l.precio));
    ponerEnFoto(f, `${k}remise_percent`, `${pre}Descuento %`, numeroAuditoria(l.descuento));
    ponerEnFoto(f, `${k}tva_tx`, `${pre}IVA %`, numeroAuditoria(l.iva));
    ponerEnFoto(f, `${k}total_ht`, `${pre}Total sin IVA`, dineroAuditoria(l.totalSinIva));
    ponerEnFoto(f, `${k}total_ttc`, `${pre}Total con IVA`, dineroAuditoria(l.totalConIva));
    ponerEnFoto(f, `${k}rang`, `${pre}Posición`, String(l.rang));
    if (cliente) {
      ponerEnFoto(f, `${k}fk_warehouse`, `${pre}Bodega`, l.bodega ?? '');
      ponerEnFoto(f, `${k}batch`, `${pre}Lote / serie`, l.lote);
    }
    fotoExtrasAuditoria(f, extras.linea, l.extras, `${k}options_`, pre);
  }
  for (const p of d.pagos) {
    ponerEnFoto(
      f,
      `pago_${p.id}`,
      `Pago ${p.ref}`,
      `${dineroAuditoria(p.monto)} - ${fechaAuditoria(p.fecha)}${p.modo ? ` - ${p.modo}` : ''}`,
    );
  }
  for (const r of d.descuentos) {
    ponerEnFoto(
      f,
      `descuento_${r.id}`,
      `${r.aplicado ? 'Descuento aplicado' : 'Descuento generado por esta factura'} #${r.id}`,
      `${dineroAuditoria(r.monto)}${r.descripcion ? ` - ${textoAuditoria(r.descripcion)}` : ''}`,
    );
  }
  for (const m of d.movimientosStock) {
    ponerEnFoto(
      f,
      `stock_${m.id}`,
      `Movimiento de stock #${m.id}`,
      `${m.producto ?? ''} - ${m.bodega ?? ''}: ${numeroAuditoria(m.valor)}${m.lote ? ` (lote/serie ${m.lote})` : ''}`,
    );
  }
  for (const n of d.notasCredito) {
    ponerEnFoto(
      f,
      `nota_credito_${n.id}`,
      'Nota crédito',
      `${n.ref} - ${dineroAuditoria(n.total)}`,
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

/** integrosFacturaTabsTituloEvento: '' = el genérico "creada" / "modificada". */
export function tituloEventoFactura(cambios: CambioAuditoria[]): string {
  const hay = (patron: RegExp, como?: 'agregado' | 'quitado') =>
    cambios.find(
      (c) =>
        patron.test(c.campo) &&
        !(como === 'agregado' && (c.antes !== '' || c.despues === '')) &&
        !(como === 'quitado' && (c.despues !== '' || c.antes === '')),
    );
  if (hay(/^ref$/, 'agregado')) return '';
  let c = hay(/^pago_/, 'agregado');
  if (c) return `pago registrado (${c.despues.replace(/ - .*$/, '')})`;
  if (hay(/^pago_/, 'quitado')) return 'pago eliminado';
  c = hay(/^nota_credito_/, 'agregado');
  if (c) return `nota crédito ${c.despues.replace(/ - .*$/, '')} creada`;
  c = hay(/^fk_statut$/);
  const estados: Record<string, string> = {
    Validada: 'validada',
    Abandonada: 'anulada',
    Pagada: 'pagada',
    Borrador: 'devuelta a borrador',
  };
  if (c && estados[c.despues]) return estados[c.despues];
  if (hay(/^descuento_/, 'agregado')) return 'descuento aplicado';
  if (hay(/^correo_/, 'agregado')) return 'enviada por correo';
  c = hay(/^archivo_/, 'agregado');
  if (c) return `documento agregado (${c.despues.replace(/ \(.*$/, '')})`;
  c = hay(/^archivo_/, 'quitado');
  if (c) return `documento eliminado (${c.antes.replace(/ \(.*$/, '')})`;
  c = hay(/^archivo_/);
  if (c) return `documento generado de nuevo (${c.despues.replace(/ \(.*$/, '')})`;
  if (hay(/^linea_\d+_producto$/, 'agregado')) return 'línea agregada';
  if (hay(/^linea_\d+_producto$/, 'quitado')) return 'línea eliminada';
  if (hay(/^linea_/)) return 'línea editada';
  return '';
}
