import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { TipoDocumento } from '../../nucleo/apariencia/color';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

export type EstadoFactura = 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
export type EstadoDian = 'aceptada' | 'rechazada' | 'pendiente' | 'sin';

/** Fila de `POST /api/web/facturas/consulta`. Montos: texto decimal. */
export interface ResumenPago {
  principal: string | null;
  venta: Array<{ metodo: string; valor: string }>;
  pagos: Array<{ metodo: string; valor: string; fecha: string | null }>;
  efectivo: { recibido: string; cambio: string } | null;
  credito: { solicitado: string; pagado: string; pendiente: string } | null;
}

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
  /** Métodos de la venta, pagos aplicados, efectivo / cambio y crédito. */
  resumenPago?: ResumenPago;
}

export interface FichaFactura extends FacturaFila {
  condicionPago: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idFacturaOrigen: number | null;
  facturaOrigen: string | null;
  validada: string | null;
  validadaPor: string | null;
  /** Cuenta bancaria de la factura (la que se propone al pagar). */
  cuentaBancaria?: string | null;
  /** Otros campos extra de la factura con valor (los de integros que no tienen lugar propio). */
  otrosDatos?: Array<{ etiqueta: string; valor: string; tipo: string }>;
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
    /** Códigos de barras del producto, separados por ", ". */
    codigoBarras?: string | null;
    descripcion: string | null;
    cantidad: string;
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
    total: string;
    servicio: boolean;
    /** Impuestos especiales de la línea (null si no aplican). */
    impuestoConsumo?: string | null;
    icui?: string | null;
    ibua?: string | null;
    icl?: string | null;
    adv?: string | null;
    otrosImpuestos?: string | null;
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

/** Envío a la DIAN (`GET /api/web/facturas/:id/dian/envios`) con la respuesta leída. */
export interface EnvioDianFactura {
  id: number;
  fecha: string | null;
  documento: string;
  aprobado: boolean;
  detalle: {
    valido: boolean | null;
    codigo: string | null;
    descripcion: string | null;
    mensaje: string | null;
    clave: string | null;
    archivo: string | null;
    errores: string[];
    esXml: boolean;
  };
  /** Respuesta completa tal como quedó guardada (solo en el detalle de un envío). */
  texto?: string;
}

/** Columna del listado además de las de siempre (otra de Dolibarr o un campo extra `ex_*`). */
export interface ColumnaListadoFactura {
  campo: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'lista';
  visible: boolean;
  moneda?: boolean;
  /** Tipo del campo extra en Dolibarr (double, price, select…). */
  tipoDolibarr?: string;
  opciones?: Array<{ valor: string; texto: string }>;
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
/** Color de documento (Apariencia) de un tipo de factura de venta. */
export function tipoDocumentoVenta(tipo: number): TipoDocumento {
  if (tipo === 2) return 'nota-credito';
  if (tipo === 3) return 'anticipo';
  return 'factura-venta';
}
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

/** Línea de la factura para la nota crédito, con lo ya devuelto. */
export interface LineaNotaCredito {
  id: number;
  idProducto: number | null;
  tipoProducto: number;
  ref: string | null;
  etiqueta: string | null;
  descripcion: string | null;
  cantidad: string;
  subprecio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  devuelta: string;
  conLote: boolean;
}

export interface OpcionesNotaCredito {
  bloqueo: string | null;
  lineas: LineaNotaCredito[];
  bodegas: Array<{ id: number; nombre: string }>;
  bodega: number | null;
  pendiente: string;
  notas: string;
  total: string;
  devuelveInventario: boolean;
}

export interface NotaCreditoRegistrada {
  idNota: number;
  ref: string;
  total: string;
  estadoAsiento: number;
  mensajeAsiento: string | null;
  cruce: 'cruzada' | 'saldo_a_favor' | 'reembolso_pendiente';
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
    idTipo: number;
    idLinea: number | null;
    idEmpleado: number | null;
    idCentro: number | null;
    tipoHora: string | null;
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

/** Catálogos para registrar costos (api_costosfactura /catalogos). */
export interface CatalogosCostos {
  tipos: Array<{ id: number; nombre: string; porHoras: boolean; activo: boolean }>;
  empleados: Array<{ id: number; nombre: string }>;
  centros: Array<{ id: number; nombre: string }>;
  lineas: Array<{ id: number; texto: string }>;
  tiposHora: Array<{ codigo: string; texto: string }>;
  permisos: { escribir: boolean; verSalario: boolean };
}

export interface DatosCosto {
  idTipo: number | null;
  idLinea: number | null;
  idEmpleado: number | null;
  idCentro: number | null;
  tipoHora: string | null;
  fecha: string;
  descripcion: string;
  cantidad: string;
  valorUnitario: string;
  valorTotal: string;
}

export interface TipoCosto {
  id: number;
  codigo: string;
  nombre: string;
  porHoras: boolean;
  posicion: number;
  activo: boolean;
  usos: number;
}

export interface PermisosTiposCosto {
  crear: boolean;
  editar: boolean;
  estado: boolean;
  eliminar: boolean;
}

const BASE = '/api/web/facturas';

@Injectable({ providedIn: 'root' })
export class FacturasApi {
  private readonly http = inject(HttpClient);

  columnas(): Promise<ColumnaListadoFactura[]> {
    return firstValueFrom(this.http.get<ColumnaListadoFactura[]>(`${BASE}/columnas`));
  }

  consultar(c: ConsultaServidor): Promise<{ filas: FacturaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: FacturaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  /** Indicadores (KPI) con los mismos filtros de la consulta. */
  resumen(c: ConsultaServidor): Promise<ResumenFacturasVenta> {
    return firstValueFrom(this.http.post<ResumenFacturasVenta>(`${BASE}/consulta/resumen`, c));
  }

  ficha(id: number): Promise<FichaFactura> {
    return firstValueFrom(this.http.get<FichaFactura>(`${BASE}/${id}`));
  }

  enviosDian(id: number): Promise<EnvioDianFactura[]> {
    return firstValueFrom(this.http.get<EnvioDianFactura[]>(`${BASE}/${id}/dian/envios`));
  }

  envioDian(id: number, envio: number): Promise<EnvioDianFactura> {
    return firstValueFrom(this.http.get<EnvioDianFactura>(`${BASE}/${id}/dian/envios/${envio}`));
  }

  movimientosContables(id: number): Promise<MovimientosFactura> {
    return firstValueFrom(this.http.get<MovimientosFactura>(`${BASE}/${id}/movimientos-contables`));
  }

  costos(id: number): Promise<CostosUtilidadFactura> {
    return firstValueFrom(this.http.get<CostosUtilidadFactura>(`${BASE}/${id}/costos`));
  }

  catalogosCostos(id: number): Promise<CatalogosCostos> {
    return firstValueFrom(this.http.get<CatalogosCostos>(`${BASE}/${id}/costos/catalogos`));
  }

  calcularHoras(
    id: number,
    c: { idCosto: number | null; idEmpleado: number; tipoHora: string; horas: string },
  ): Promise<{
    total: string;
    recargo: string;
    salario?: string;
    horasMes?: string;
    valorHora?: string;
  }> {
    return firstValueFrom(
      this.http.post<{
        total: string;
        recargo: string;
        salario?: string;
        horasMes?: string;
        valorHora?: string;
      }>(`${BASE}/${id}/costos/calcular-horas`, c),
    );
  }

  guardarCosto(id: number, idCosto: number | null, d: DatosCosto): Promise<{ id: number }> {
    return firstValueFrom(
      idCosto
        ? this.http.put<{ id: number }>(`${BASE}/${id}/costos/${idCosto}`, d)
        : this.http.post<{ id: number }>(`${BASE}/${id}/costos`, d),
    );
  }

  eliminarCosto(id: number, idCosto: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/${id}/costos/${idCosto}`));
  }

  tiposCosto(): Promise<{ tipos: TipoCosto[]; permisos: PermisosTiposCosto }> {
    return firstValueFrom(
      this.http.get<{ tipos: TipoCosto[]; permisos: PermisosTiposCosto }>(`${BASE}/costos/tipos`),
    );
  }

  guardarTipoCosto(
    id: number | null,
    t: { nombre: string; porHoras: boolean; posicion: number },
  ): Promise<{ id: number }> {
    return firstValueFrom(
      id
        ? this.http.put<{ id: number }>(`${BASE}/costos/tipos/${id}`, t)
        : this.http.post<{ id: number }>(`${BASE}/costos/tipos`, t),
    );
  }

  estadoTipoCosto(id: number, activo: boolean): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${BASE}/costos/tipos/${id}/${activo ? 'activar' : 'desactivar'}`, {}),
    );
  }

  eliminarTipoCosto(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/costos/tipos/${id}`));
  }

  opcionesNotaCredito(id: number): Promise<OpcionesNotaCredito> {
    return firstValueFrom(this.http.get<OpcionesNotaCredito>(`${BASE}/${id}/nota-credito`));
  }

  crearNotaCredito(
    id: number,
    n: { lineas: Array<{ idLinea: number; cantidad: string }>; bodega: number; motivo: string },
  ): Promise<NotaCreditoRegistrada> {
    return firstValueFrom(this.http.post<NotaCreditoRegistrada>(`${BASE}/${id}/nota-credito`, n));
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

/** Indicadores (KPI) del listado con los filtros de la grilla (`POST …/consulta/resumen`). */
export interface ResumenFacturasVenta {
  documentos: number;
  borradores: number;
  /** Total de las validadas (las notas crédito restan). Texto decimal. */
  total: string;
  pendiente: string;
  porCobrar: number;
  vencido: string;
  /** Total (negativo) y cantidad de las notas crédito validadas. */
  notasCredito: string;
  cantidadNotas: number;
}
