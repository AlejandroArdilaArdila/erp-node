import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

export type EstadoFactura = 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
export type EstadoDian = 'aceptada' | 'rechazada' | 'pendiente' | 'sin';

/** Fila de `POST /api/web/facturas/consulta`. Montos: texto decimal. */
export interface FacturaFila {
  id: number;
  ref: string;
  refCliente: string | null;
  /** 0 estándar, 1 reemplazo, 2 nota crédito, 3 anticipo, 5 situación. */
  tipo: number;
  /** tipo_fac de integros: '1' electrónica, '2' POS, '3' cuenta de cobro. */
  tipoFacturacion: string | null;
  fecha: string | null;
  vencimiento: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  subtotal: string;
  iva: string;
  total: string;
  pagado: string;
  pendiente: string;
  estado: EstadoFactura;
  estadoDian: EstadoDian;
  modoPago: string | null;
  usuario: string | null;
  creada: string | null;
}

export interface FichaFactura extends FacturaFila {
  condicionPago: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idFacturaOrigen: number | null;
  facturaOrigen: string | null;
  validada: string | null;
  validadaPor: string | null;
  extras: Record<
    | 'retefuente'
    | 'reteiva'
    | 'reteica'
    | 'autorretencion'
    | 'impuestoConsumo'
    | 'icui'
    | 'ibua'
    | 'icl'
    | 'adv'
    | 'otrosImpuestos'
    | 'ordenCompra'
    | 'notaFacturacion'
    | 'metodoPago'
    | 'errorContable'
    | 'comprobanteValidado',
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
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
    total: string;
    servicio: boolean;
  }>;
  pagos: Array<{
    id: number;
    ref: string | null;
    fecha: string | null;
    modo: string | null;
    numero: string | null;
    valor: string;
    cuenta: string | null;
  }>;
  creditos: Array<{ id: number; descripcion: string | null; valor: string; origen: string | null }>;
  relacionadas: Array<{
    id: number;
    ref: string;
    tipo: number;
    fecha: string | null;
    total: string;
    estado: number;
  }>;
  dian: {
    estado: 'aceptada' | 'rechazada' | 'pendiente';
    cufe: string | null;
    qr: string | null;
    descripcion: string | null;
    mensaje: string | null;
    archivo: string | null;
    fecha: string | null;
    pos: boolean;
  } | null;
}

export const ORDENABLES_FACTURA = [
  'id',
  'ref',
  'refCliente',
  'tipo',
  'tipoFacturacion',
  'fecha',
  'vencimiento',
  'tercero',
  'documento',
  'subtotal',
  'iva',
  'total',
  'pagado',
  'pendiente',
  'estado',
  'estadoDian',
  'modoPago',
  'usuario',
  'creada',
] as const;

export const TIPOS_FACTURA: Record<number, string> = {
  0: 'Factura',
  1: 'Reemplazo',
  2: 'Nota crédito',
  3: 'Anticipo',
  5: 'Situación',
};
export const TIPOS_FACTURACION: Record<string, string> = {
  '1': 'Electrónica',
  '2': 'POS',
  '3': 'Cuenta de cobro',
  '': 'Sin tipo',
};
export const ESTADOS_FACTURA: Record<EstadoFactura, string> = {
  borrador: 'Borrador',
  pendiente: 'Pendiente de pago',
  parcial: 'Pagada parcialmente',
  pagada: 'Pagada',
  abandonada: 'Abandonada',
};
export const ESTADOS_DIAN: Record<EstadoDian, string> = {
  aceptada: 'Aceptada',
  rechazada: 'Rechazada',
  pendiente: 'Pendiente',
  sin: 'No aplica',
};

export interface OpcionesPago {
  facturas: Array<{
    id: number;
    ref: string;
    fecha: string | null;
    vence: string | null;
    total: string;
    pendiente: string;
  }>;
  cuentas: Array<{
    id: number;
    nombre: string;
    cuentaContable: string | null;
    conCuentaContable: boolean;
  }>;
  modos: Array<{ id: number; codigo: string; nombre: string }>;
  contabilidadActiva: boolean;
  descuentoDisponible: boolean;
  motivo: string | null;
}

export interface PagoRegistrado {
  idPago: number;
  refPago: string;
  idRecibo: number;
  refRecibo: string;
  avisos: string[];
}

/** Un movimiento del asiento contable de la factura. */
export interface MovimientoContable {
  cuenta: string;
  nombreCuenta: string | null;
  idTercero: number | null;
  tercero: string | null;
  debito: string;
  credito: string;
}

/** Pestaña Movimientos contables (cuentasContables.php de integros). */
export interface MovimientosFactura {
  /** registrado: el asiento guardado; vista_previa: el que se generaría; error: no se puede. */
  estado: 'registrado' | 'vista_previa' | 'error';
  mensaje: string | null;
  errorContable: string | null;
  movimientos: MovimientoContable[];
  totalDebito: string;
  totalCredito: string;
}

/** Pestaña Costos y utilidad (facture/costos.php de integros), en consulta. */
export interface CostosUtilidadFactura {
  resumen: {
    venta: string;
    costoProductos: string;
    costosVinculados: string;
    costoTotal: string;
    utilidad: string;
    margen: string;
  };
  costos: Array<{
    id: number;
    tipo: string;
    manoObra: boolean;
    fecha: string | null;
    descripcion: string | null;
    empleado: string | null;
    tipoHoraTexto: string | null;
    cantidad: string;
    /** null: hora calculada sin permiso de ver salarios. */
    valorUnitario: string | null;
    total: string;
    centroCostos: string | null;
    linea: string | null;
    creadoPor: string | null;
  }>;
}

const BASE = '/api/web/facturas';

@Injectable({ providedIn: 'root' })
export class FacturasApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: FacturaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: FacturaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  ficha(id: number): Promise<FichaFactura> {
    return firstValueFrom(this.http.get<FichaFactura>(`${BASE}/${id}`));
  }

  movimientosContables(id: number): Promise<MovimientosFactura> {
    return firstValueFrom(this.http.get<MovimientosFactura>(`${BASE}/${id}/movimientos-contables`));
  }

  costos(id: number): Promise<CostosUtilidadFactura> {
    return firstValueFrom(this.http.get<CostosUtilidadFactura>(`${BASE}/${id}/costos`));
  }

  opcionesPago(idTercero: number): Promise<OpcionesPago> {
    return firstValueFrom(
      this.http.get<OpcionesPago>(`${BASE}/pagos/opciones`, { params: { tercero: idTercero } }),
    );
  }

  registrarPago(p: {
    facturas: Array<{ id: number; valor: string; descuento?: string }>;
    idCuenta: number;
    modo: string;
    fecha: string;
    numero: string;
    nota: string;
    conceptoDescuento?: string;
  }): Promise<PagoRegistrado> {
    return firstValueFrom(this.http.post<PagoRegistrado>(`${BASE}/pagos`, p));
  }
}
