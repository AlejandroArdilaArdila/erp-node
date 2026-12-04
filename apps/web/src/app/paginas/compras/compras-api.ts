import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

export type EstadoFacturaProveedor = 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
export type TipoFacturaProveedor =
  'factura' | 'soporte' | 'reemplazo' | 'nota_credito' | 'anticipo';

/** Fila de `POST /api/web/compras/facturas/consulta`. Montos: texto decimal. */
export interface FacturaProveedorFila {
  id: number;
  ref: string;
  refProveedor: string | null;
  tipo: TipoFacturaProveedor;
  etiqueta: string | null;
  fecha: string | null;
  vencimiento: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  subtotal: string;
  iva: string;
  inc: string;
  total: string;
  /** Egresos validados más notas crédito y anticipos aplicados. */
  pagado: string;
  pendiente: string;
  estado: EstadoFacturaProveedor;
  modoPago: string | null;
  usuario: string | null;
  creada: string | null;
}

export interface FichaFacturaProveedor extends FacturaProveedorFila {
  tipoDolibarr: number;
  condicionPago: string | null;
  cuentaBancaria: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idFacturaOrigen: number | null;
  facturaOrigen: string | null;
  validada: string | null;
  validadaPor: string | null;
  modificada: string | null;
  cierre: string | null;
  proyectoRef: string | null;
  proyecto: string | null;
  moneda: string | null;
  tasaMoneda: string | null;
  almacen: string | null;
  idAlmacen: number | null;
  centroCostos: string | null;
  cufe: string | null;
  flete: string | null;
  ciiu: string | null;
  retenciones: Record<'retefuente' | 'reteiva' | 'reteica', string | null>;
  impuestos: Record<
    'ibua' | 'icui' | 'icl' | 'adv' | 'impuestoConsumo' | 'incBolsas' | 'otros',
    string | null
  >;
  lineas: Array<{
    id: number;
    idProducto: number | null;
    ref: string | null;
    nombre: string | null;
    descripcion: string | null;
    cantidad: string;
    precio: string;
    precioConImpuestos: string;
    precioAnterior: string | null;
    descuento: string;
    descuentoMonto: string | null;
    regalo: boolean;
    iva: string;
    inc: string | null;
    subtotal: string;
    totalIva: string;
    totalInc: string;
    total: string;
    flete: string | null;
    centroCostos: string | null;
    servicio: boolean;
  }>;
  egresos: Array<{
    id: number;
    ref: string;
    fecha: string | null;
    estado: 'validado' | 'anulado' | 'borrador';
    valor: string;
    totalEgreso: string;
    observacion: string | null;
    medios: string | null;
  }>;
  creditos: Array<{
    id: number;
    descripcion: string | null;
    valor: string;
    idOrigen: number | null;
    origen: string | null;
  }>;
  relacionadas: Array<{
    id: number;
    ref: string;
    tipo: number;
    fecha: string | null;
    total: string;
    estado: number;
  }>;
  ordenes: Array<{ id: number; ref: string; fecha: string | null; total: string; estado: number }>;
  soporte: {
    estado: 'aceptado' | 'rechazado' | 'pendiente';
    cufe: string | null;
    descripcion: string | null;
    mensaje: string | null;
    archivo: string | null;
    fecha: string | null;
  } | null;
  radian: {
    id: number;
    cufe: string;
    tipo: string;
    prefijo: string;
    folio: string;
    fecha: string;
    nit: string;
    emisor: string;
    total: string;
    estadoDian: string;
    revisado: boolean;
    motivoRevision: string | null;
  } | null;
}

export interface MovimientoFacturaProveedor {
  id: number;
  comprobante: number;
  fecha: string | null;
  diario: string | null;
  cuenta: string;
  nombreCuenta: string | null;
  detalle: string | null;
  tercero: string | null;
  debito: string;
  credito: string;
  base: string | null;
  centroCostos: string | null;
}

/** Columna del listado además de las de siempre (otra fija o un campo extra `ex_*`). */
export interface ColumnaListadoCompras {
  campo: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'lista';
  visible: boolean;
  moneda?: boolean;
  tipoDolibarr?: string;
  opciones?: Array<{ valor: string; texto: string }>;
}

export const ORDENABLES_FACTURA_PROVEEDOR = [
  'id',
  'ref',
  'refProveedor',
  'tipo',
  'etiqueta',
  'fecha',
  'vencimiento',
  'tercero',
  'documento',
  'subtotal',
  'iva',
  'inc',
  'total',
  'pagado',
  'pendiente',
  'estado',
  'modoPago',
  'usuario',
  'creada',
] as const;

export const TIPOS_FACTURA_PROVEEDOR: Record<TipoFacturaProveedor, string> = {
  factura: 'Factura',
  soporte: 'Documento soporte',
  reemplazo: 'Reemplazo',
  nota_credito: 'Nota crédito',
  anticipo: 'Anticipo',
};
/** Tipo de Dolibarr (documentos relacionados). */
export const TIPOS_DOLIBARR: Record<number, string> = {
  0: 'Factura',
  1: 'Reemplazo',
  2: 'Nota crédito',
  3: 'Anticipo',
};
export const ESTADOS_FACTURA_PROVEEDOR: Record<EstadoFacturaProveedor, string> = {
  borrador: 'Borrador',
  pendiente: 'Pendiente de pago',
  parcial: 'Pagada parcialmente',
  pagada: 'Pagada',
  abandonada: 'Abandonada',
};

const BASE = '/api/web/compras/facturas';

@Injectable({ providedIn: 'root' })
export class ComprasApi {
  private readonly http = inject(HttpClient);

  columnas(): Promise<ColumnaListadoCompras[]> {
    return firstValueFrom(this.http.get<ColumnaListadoCompras[]>(`${BASE}/columnas`));
  }

  consultar(c: ConsultaServidor): Promise<{ filas: FacturaProveedorFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: FacturaProveedorFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  ficha(id: number): Promise<FichaFacturaProveedor> {
    return firstValueFrom(this.http.get<FichaFacturaProveedor>(`${BASE}/${id}`));
  }

  movimientos(id: number): Promise<MovimientoFacturaProveedor[]> {
    return firstValueFrom(
      this.http.get<MovimientoFacturaProveedor[]>(`${BASE}/${id}/movimientos-contables`),
    );
  }
}

// ── Órdenes de compra ───────────────────────────────────────────────────────────────────

export type EstadoOrdenCompra =
  | 'borrador'
  | 'validada'
  | 'aprobada'
  | 'pedida'
  | 'recibida_parcial'
  | 'recibida'
  | 'cancelada'
  | 'rechazada';

/** Fila de `POST /api/web/compras/ordenes/consulta`. Montos: texto decimal. */
export interface OrdenCompraFila {
  id: number;
  ref: string;
  refProveedor: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  fecha: string | null;
  entrega: string | null;
  subtotal: string;
  iva: string;
  total: string;
  /** Total de las facturas de proveedor hechas desde la orden. */
  facturado: string;
  facturada: boolean;
  /** Porcentaje recibido de las unidades de producto. */
  recepcion: number;
  estado: EstadoOrdenCompra;
  estadoDolibarr: number;
  almacen: string | null;
  usuario: string | null;
  creada: string | null;
}

export interface FichaOrdenCompra extends OrdenCompraFila {
  condicionPago: string | null;
  modoPago: string | null;
  metodoPedido: string | null;
  cuentaBancaria: string | null;
  proyectoRef: string | null;
  proyecto: string | null;
  moneda: string | null;
  tasaMoneda: string | null;
  almacenDestino: string | null;
  idAlmacen: number | null;
  centroCostos: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  validada: string | null;
  validadaPor: string | null;
  aprobada: string | null;
  aprobadaPor: string | null;
  aprobada2: string | null;
  aprobada2Por: string | null;
  modificada: string | null;
  recibidaEl: string | null;
  lineas: Array<{
    id: number;
    idProducto: number | null;
    ref: string | null;
    nombre: string | null;
    descripcion: string | null;
    cantidad: string;
    recibido: string;
    precio: string;
    precioConImpuestos: string;
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
    total: string;
    servicio: boolean;
    precomandas: Array<{ ref: string; cliente: string | null; cantidad: string }>;
  }>;
  recepciones: Array<{
    id: number;
    ref: string;
    estado: 'borrador' | 'validada' | 'cerrada';
    fecha: string | null;
    cantidad: string;
    bodegas: string | null;
    usuario: string | null;
  }>;
  facturas: Array<{
    id: number;
    ref: string;
    refProveedor: string | null;
    fecha: string | null;
    total: string;
    estado: 'borrador' | 'pendiente' | 'pagada' | 'abandonada';
  }>;
  ordenesVenta: Array<{
    id: number;
    ref: string;
    fecha: string | null;
    cliente: string | null;
    total: string;
  }>;
  historial: Array<{
    id: number;
    fecha: string | null;
    estadoDolibarr: number;
    comentario: string | null;
    usuario: string | null;
  }>;
}

export const ORDENABLES_ORDEN_COMPRA = [
  'id',
  'ref',
  'refProveedor',
  'tercero',
  'documento',
  'fecha',
  'entrega',
  'subtotal',
  'iva',
  'total',
  'facturado',
  'facturada',
  'recepcion',
  'estado',
  'almacen',
  'usuario',
  'creada',
] as const;

export const ESTADOS_ORDEN_COMPRA: Record<EstadoOrdenCompra, string> = {
  borrador: 'Borrador',
  validada: 'Validada',
  aprobada: 'Aprobada',
  pedida: 'Pedida al proveedor',
  recibida_parcial: 'Recibida parcialmente',
  recibida: 'Recibida',
  cancelada: 'Cancelada',
  rechazada: 'Rechazada',
};
/** Estados de Dolibarr (historial). */
export const ESTADOS_ORDEN_DOLIBARR: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Aprobada',
  3: 'Pedida al proveedor',
  4: 'Recibida parcialmente',
  5: 'Recibida',
  6: 'Cancelada',
  7: 'Cancelada',
  9: 'Rechazada',
};

const BASE_ORDENES = '/api/web/compras/ordenes';

@Injectable({ providedIn: 'root' })
export class OrdenesCompraApi {
  private readonly http = inject(HttpClient);

  columnas(): Promise<ColumnaListadoCompras[]> {
    return firstValueFrom(this.http.get<ColumnaListadoCompras[]>(`${BASE_ORDENES}/columnas`));
  }

  consultar(c: ConsultaServidor): Promise<{ filas: OrdenCompraFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: OrdenCompraFila[]; total: number }>(`${BASE_ORDENES}/consulta`, c),
    );
  }

  ficha(id: number): Promise<FichaOrdenCompra> {
    return firstValueFrom(this.http.get<FichaOrdenCompra>(`${BASE_ORDENES}/${id}`));
  }
}
