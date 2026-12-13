import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { TipoDocumento } from '../../nucleo/apariencia/color';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import type { TendenciaCompra, UrgenciaCompra } from './compras-sugeridas-api';

export type EstadoFacturaProveedor = 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
export type TipoFacturaProveedor =
  'factura' | 'soporte' | 'reemplazo' | 'nota_credito' | 'nota_ajuste' | 'anticipo';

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

/** Qué puede hacer el usuario con la factura (botones de la ficha). */
export interface AccionesFacturaProveedor {
  editar: boolean;
  eliminar: boolean;
  /** Agregar, cambiar y quitar líneas y recalcular las retenciones (borrador estándar o nota crédito). */
  lineas: boolean;
  /** Crear una nota crédito de la factura (de compra, validada o pagada). */
  notaCredito: boolean;
  /** Anular con nota crédito ("Anular" de integros). */
  anularConNota: boolean;
  /** Validar el borrador (factura estándar, con permiso de validar). */
  validar: boolean;
  /** Pagar con comprobante de egreso (validada con saldo, con permiso). */
  pagar: boolean;
  /** Anular sus egresos validados (permiso de pagar; el servidor rechaza los que tienen cruces). */
  anularEgreso: boolean;
  /** Anular la nota crédito validada (confirm_canceled de integros). */
  anularNota: boolean;
  /** Abandonar la factura de compra validada sin pagar ("Abandonar" de integros). */
  abandonar: boolean;
  /** Reabrir la factura abandonada (se valida de nuevo). */
  reabrir: boolean;
  /** Documento soporte validado que la DIAN no ha aceptado: enviarlo ya. */
  enviarDian: boolean;
}

/** Respuesta de "Enviar a la DIAN" del documento soporte. */
export interface ResultadoEnvioSoporte {
  ok: true;
  aceptado: boolean;
  resultado: string;
  mensaje: string;
}

/** Factura del proveedor con saldo, para el pago con egreso. */
export interface FacturaPendienteEgreso {
  id: number;
  ref: string;
  refProveedor: string | null;
  fecha: string | null;
  vencimiento: string | null;
  total: string;
  pagado: string;
  pendiente: string;
  /**
   * Descuento global de las órdenes de compra de la factura: no cambió el costo, se aplica en el
   * egreso. Sugerido: descuento antes de IVA (subtotal × %); null si las órdenes tienen % distintos.
   */
  descuentoOrden?: {
    ordenes: Array<{ ref: string; porcentaje: string; nota: string | null }>;
    sugerido: string | null;
  } | null;
}

export interface OpcionesPagoEgreso {
  facturas: FacturaPendienteEgreso[];
  cuentas: Array<{
    id: number;
    nombre: string;
    cuentaContable: string | null;
    conCuentaContable: boolean;
  }>;
  /** Por qué no se puede pagar (p. ej. sin numeración de egresos). */
  motivo: string | null;
  hoy: string;
  /** Hay cuenta configurada para el descuento por pronto pago. */
  descuento: boolean;
  /** Anticipos del proveedor con saldo (para aplicarlos en el pago). */
  anticipos: Array<{ id: number; ref: string; fecha: string | null; total: string; saldo: string }>;
  /** Notas crédito del proveedor con saldo (restan del pago). */
  notas?: Array<{
    id: number;
    ref: string;
    refProveedor: string | null;
    fecha: string | null;
    /** Ref. de la factura que corrige. */
    origen: string | null;
    total: string;
    saldo: string;
  }>;
}

/** Lo que el descuento le baja a la factura (con IVA y retenciones) y lo que falta pagar. */
export interface DescuentoPagoEgreso {
  ajuste: string;
  valor: string;
}

export interface PagoEgreso {
  idProveedor: number;
  /** Facturas y notas crédito (estas restan) con lo que se paga o aplica de cada una. */
  facturas: Array<{ id: number; valor: string; descuento?: string }>;
  medios: Array<{ idCuenta: number; valor: string }>;
  anticipos?: Array<{ id: number; valor: string }>;
  fecha: string;
  observacion: string;
}

export interface EgresoAnulado {
  idEgreso: number;
  ref: string;
  /** Facturas que volvieron a quedar pendientes. */
  reabiertas: number[];
  mensaje: string;
}

export interface EgresoRegistrado {
  idEgreso: number;
  ref: string;
  /** Facturas que quedaron pagadas del todo. */
  pagadas: number[];
}

/** Respuesta de validar: la ref definitiva y los avisos del tercero (no impiden validar). */
export interface ResultadoValidacionFactura {
  ok: true;
  ref: string;
  avisos: string[];
  /** Documento soporte: si quedó listo para la DIAN. */
  dian?: { listo: boolean; mensaje: string };
}

/** Resolución de documento soporte vigente, con la ref que daría. */
export interface ResolucionSoporte {
  id: number;
  prefijo: string;
  resolucion: string;
  desde: number;
  hasta: number;
  fechaDesde: string;
  fechaHasta: string;
  siguiente: string;
}

/** Línea nueva de una factura de proveedor (sin producto: línea libre con descripción). */
export interface LineaNuevaFactura {
  idProducto: number | null;
  /** Línea libre: 0 producto, 1 servicio. */
  tipo?: 0 | 1;
  cantidad: string;
  /** Precio unitario sin IVA. */
  precio: string;
  descuento?: string;
  iva: string;
  descripcion?: string;
}

/** Cambios de una línea: lo que no llega se conserva. */
export type CambiosLineaFactura = Partial<
  Pick<LineaNuevaFactura, 'cantidad' | 'precio' | 'descuento' | 'iva' | 'descripcion'>
>;

export interface OpcionesPagoFactura {
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  cuentas: Array<{ id: number; nombre: string }>;
}

/** Cabecera editable del borrador (ids, no nombres). */
export interface CabeceraFacturaProveedor {
  refProveedor: string;
  etiqueta: string;
  fecha: string | null;
  vencimiento: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  cuenta: number | null;
  notaPublica: string;
  notaPrivada: string;
  /** CIIU aplicado ('' = sin elegir: el principal del proveedor). */
  ciiu: string;
}

/** `GET desde-orden/:idOrden`: lo que se propone facturar de la orden. */
export interface PropuestaFacturaOrden extends OpcionesPagoFactura {
  idOrden: number;
  ref: string;
  proveedor: string;
  /** La orden no tiene recepciones: se propone lo pedido. */
  sinRecepciones: boolean;
  cabecera: {
    refProveedor: string;
    fecha: string;
    condicionPago: number | null;
    modoPago: number | null;
    cuenta: number | null;
  };
  ciius: string[];
  lineas: Array<{
    idLinea: number;
    ref: string | null;
    producto: string;
    pedido: string;
    recibido: string;
    facturado: string;
    /** Lo recibido aún sin facturar (sin recepciones: lo pedido sin facturar). */
    propuesta: string;
    precio: string;
    descuento: string;
    iva: string;
  }>;
}

export interface FacturaDesdeOrden {
  refProveedor: string;
  etiqueta?: string;
  fecha: string;
  vencimiento?: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  cuenta: number | null;
  notaPublica?: string;
  notaPrivada?: string;
  ciiu?: string | null;
  lineas: Array<{ idLinea: number; cantidad: string }>;
}

/** `GET nueva?proveedor=`: el formulario de la factura sin orden. */
export interface PropuestaFacturaSinOrden extends OpcionesPagoFactura {
  idProveedor: number;
  proveedor: string;
  cabecera: PropuestaFacturaOrden['cabecera'];
  ciius: string[];
}

export type FacturaSinOrden = Omit<FacturaDesdeOrden, 'lineas'> & {
  idProveedor: number;
  /** Línea (categoría de proveedor) con que se eligió el proveedor: la grilla de la ficha la usa. */
  idLinea?: number | null;
};

/** Factura que admite nota crédito (origen elegible desde el listado). */
export interface OrigenNota {
  id: number;
  ref: string;
  refProveedor: string | null;
  fecha: string | null;
  total: string;
  /** Documento soporte: la nota será su nota de ajuste. */
  soporte: boolean;
}

/** `GET :id/nota-credito`: la nota crédito de una factura, con lo que queda por acreditar. */
export interface PropuestaNotaCredito extends OpcionesPagoFactura {
  idOrigen: number;
  ref: string;
  /** El origen es un documento soporte: la nota es su nota de ajuste ante la DIAN. */
  soporte: boolean;
  refProveedor: string;
  idProveedor: number;
  proveedor: string;
  cabecera: PropuestaFacturaOrden['cabecera'];
  lineas: Array<{
    idLinea: number;
    ref: string | null;
    producto: string;
    cantidad: string;
    restante: string;
    precio: string;
    descuento: string;
    iva: string;
  }>;
}

/** Nota crédito nueva: de una factura (idOrigen, con líneas) o sin origen (idProveedor, vacía). */
export type NotaCreditoNueva = Omit<FacturaDesdeOrden, 'lineas'> & {
  idOrigen?: number | null;
  idProveedor?: number | null;
  lineas?: Array<{ idLinea: number; cantidad: string }>;
};

export interface FichaFacturaProveedor extends FacturaProveedorFila {
  acciones: AccionesFacturaProveedor;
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
    /** Códigos de barras del producto, separados por ", ". */
    codigoBarras?: string | null;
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
    /** Impuestos especiales de la línea (null si no aplican). */
    impuestoConsumo?: string | null;
    icui?: string | null;
    ibua?: string | null;
    icl?: string | null;
    adv?: string | null;
    otrosImpuestos?: string | null;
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
  nota_ajuste: 'Nota de ajuste (DS)',
  anticipo: 'Anticipo',
};
/** Color de documento (Apariencia) de un tipo de factura de proveedor. */
export function tipoDocumentoCompra(tipo: TipoFacturaProveedor): TipoDocumento {
  switch (tipo) {
    case 'soporte':
      return 'documento-soporte';
    case 'nota_credito':
    case 'nota_ajuste':
      return 'nota-credito';
    case 'anticipo':
      return 'anticipo';
    default:
      return 'factura-compra';
  }
}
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

/** Producto emparejado con una línea del XML de la DIAN y de dónde salió. */
export interface ProductoEmparejadoXml {
  id: number;
  ref: string;
  nombre: string;
  iva: string;
  tipo: number;
  fuente: 'homologacion' | 'proveedor' | 'referencia' | 'codigo_barras';
}

/** Línea del XML (montos en texto decimal) con el producto propuesto. */
export interface LineaXmlCompra {
  indice: number;
  codigo: string;
  descripcion: string;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  neto: string;
  otrosImpuestos: string;
  regalo: boolean;
  producto: ProductoEmparejadoXml | null;
}

/** `POST /api/web/compras/facturas/xml/leer`. */
export interface LecturaXmlCompra {
  factura: {
    numero: string;
    fecha: string;
    vencimiento: string | null;
    cufe: string | null;
    moneda: string;
    nit: string;
    proveedor: string;
    totales: {
      neto: string;
      sinImpuestos: string;
      iva: string;
      otrosImpuestos: string;
      retenciones: string;
      descuentoCabecera: string;
      cargos: string;
      aPagar: string;
    };
  };
  lineas: LineaXmlCompra[];
  proveedor: { id: number; nombre: string; esProveedor: boolean; activo: boolean } | null;
  duplicadas: Array<{ id: number; ref: string }>;
  bloqueos: string[];
  avisos: string[];
}

export interface EleccionLineaXml {
  indice: number;
  idProducto: number | null;
  tipo: 0 | 1;
  incluir: boolean;
}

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

  /** Indicadores (KPI) con los mismos filtros de la consulta. */
  resumen(c: ConsultaServidor): Promise<ResumenFacturasProveedor> {
    return firstValueFrom(this.http.post<ResumenFacturasProveedor>(`${BASE}/consulta/resumen`, c));
  }

  /** Lee el XML o ZIP de la DIAN (no crea nada). */
  leerXml(archivo: File): Promise<LecturaXmlCompra> {
    const datos = new FormData();
    datos.append('archivo', archivo);
    return firstValueFrom(this.http.post<LecturaXmlCompra>(`${BASE}/xml/leer`, datos));
  }

  /** Crea el borrador desde el mismo archivo con lo elegido por línea. */
  crearDesdeXml(
    archivo: File,
    lineas: EleccionLineaXml[],
  ): Promise<{ id: number; ref: string; lineas: number; avisos: string[] }> {
    const datos = new FormData();
    datos.append('archivo', archivo);
    datos.append('elecciones', JSON.stringify({ lineas }));
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; lineas: number; avisos: string[] }>(
        `${BASE}/xml/crear`,
        datos,
      ),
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

  propuestaDesdeOrden(idOrden: number): Promise<PropuestaFacturaOrden> {
    return firstValueFrom(this.http.get<PropuestaFacturaOrden>(`${BASE}/desde-orden/${idOrden}`));
  }

  crearDesdeOrden(idOrden: number, f: FacturaDesdeOrden): Promise<{ id: number; ref: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string }>(`${BASE}/desde-orden/${idOrden}`, f),
    );
  }

  proveedores(q: string): Promise<ProveedorCompra[]> {
    return firstValueFrom(
      this.http.get<ProveedorCompra[]>(`${BASE}/proveedores`, { params: { q } }),
    );
  }

  nueva(idProveedor: number): Promise<PropuestaFacturaSinOrden> {
    return firstValueFrom(
      this.http.get<PropuestaFacturaSinOrden>(`${BASE}/nueva`, {
        params: { proveedor: String(idProveedor) },
      }),
    );
  }

  crear(f: FacturaSinOrden): Promise<{ id: number; ref: string }> {
    return firstValueFrom(this.http.post<{ id: number; ref: string }>(BASE, f));
  }

  /** Facturas del proveedor que admiten nota crédito (para elegir el origen). */
  origenesNota(idProveedor: number): Promise<OrigenNota[]> {
    return firstValueFrom(
      this.http.get<OrigenNota[]>(`${BASE}/nota-credito/origenes`, {
        params: { proveedor: idProveedor },
      }),
    );
  }

  propuestaNotaCredito(id: number): Promise<PropuestaNotaCredito> {
    return firstValueFrom(this.http.get<PropuestaNotaCredito>(`${BASE}/${id}/nota-credito`));
  }

  /** Abandonar la factura: borra su asiento y queda abandonada con su motivo. */
  abandonar(
    id: number,
    d: { motivo: 'badsupplier' | 'abandon'; comentario: string },
  ): Promise<{ ok: true; ref: string }> {
    return firstValueFrom(this.http.post<{ ok: true; ref: string }>(`${BASE}/${id}/abandonar`, d));
  }

  /** Reabrir la factura abandonada: se valida de nuevo. */
  reabrir(id: number): Promise<{ ok: true; ref: string; avisos: string[] }> {
    return firstValueFrom(
      this.http.post<{ ok: true; ref: string; avisos: string[] }>(`${BASE}/${id}/reabrir`, {}),
    );
  }

  /** Anular la nota crédito: asiento contrario de hoy y abandonada con su motivo. */
  anularNota(
    id: number,
    d: { motivo: 'badsupplier' | 'abandon'; comentario: string },
  ): Promise<{ ok: true; ref: string }> {
    return firstValueFrom(
      this.http.post<{ ok: true; ref: string }>(`${BASE}/${id}/anular-nota`, d),
    );
  }

  /** "Anular" de integros: la nota de anulación en borrador por lo que falta devolver. */
  anularConNota(id: number): Promise<{ id: number; ref: string; parcial: boolean }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; parcial: boolean }>(
        `${BASE}/${id}/anular-con-nota`,
        {},
      ),
    );
  }

  crearNotaCredito(n: NotaCreditoNueva): Promise<{ id: number; ref: string }> {
    return firstValueFrom(this.http.post<{ id: number; ref: string }>(`${BASE}/nota-credito`, n));
  }

  lineasProveedor(q: string): Promise<LineaProveedor[]> {
    return firstValueFrom(
      this.http.get<LineaProveedor[]>(`${BASE}/lineas-proveedor`, { params: { q } }),
    );
  }

  proveedoresDeLinea(idLinea: number): Promise<ProveedorCompra[]> {
    return firstValueFrom(
      this.http.get<ProveedorCompra[]>(`${BASE}/lineas-proveedor/${idLinea}/proveedores`),
    );
  }

  /** Grilla de productos de la factura (la misma de la orden de compra). */
  pedidoLinea(id: number): Promise<ProductosOrdenLinea> {
    return firstValueFrom(this.http.get<ProductosOrdenLinea>(`${BASE}/${id}/pedido-linea`));
  }

  productoPedidoLinea(id: number, idProducto: number): Promise<FilaProductoOrden> {
    return firstValueFrom(
      this.http.get<FilaProductoOrden>(`${BASE}/${id}/pedido-linea/producto/${idProducto}`),
    );
  }

  /** precioNegociado es el precio de la factura del proveedor (sin IVA). */
  guardarPedidoLinea(id: number, lineas: LineaPedidoOrden[]): Promise<ResultadoPedidoLinea> {
    return firstValueFrom(
      this.http.put<ResultadoPedidoLinea>(`${BASE}/${id}/pedido-linea`, { lineas }),
    );
  }

  edicion(
    id: number,
  ): Promise<OpcionesPagoFactura & { valores: CabeceraFacturaProveedor; ciius: string[] }> {
    return firstValueFrom(
      this.http.get<OpcionesPagoFactura & { valores: CabeceraFacturaProveedor; ciius: string[] }>(
        `${BASE}/${id}/edicion`,
      ),
    );
  }

  editar(
    id: number,
    cambios: Partial<CabeceraFacturaProveedor>,
  ): Promise<{ id: number; ref: string }> {
    return firstValueFrom(this.http.patch<{ id: number; ref: string }>(`${BASE}/${id}`, cambios));
  }

  borrar(id: number): Promise<{ ok: true; ref: string }> {
    return firstValueFrom(this.http.delete<{ ok: true; ref: string }>(`${BASE}/${id}`));
  }

  productos(id: number, q: string): Promise<ProductoCompra[]> {
    return firstValueFrom(
      this.http.get<ProductoCompra[]>(`${BASE}/${id}/productos`, { params: { q } }),
    );
  }

  agregarLinea(id: number, l: LineaNuevaFactura): Promise<{ idLinea: number }> {
    return firstValueFrom(this.http.post<{ idLinea: number }>(`${BASE}/${id}/lineas`, l));
  }

  editarLinea(id: number, idLinea: number, c: CambiosLineaFactura): Promise<{ idLinea: number }> {
    return firstValueFrom(
      this.http.patch<{ idLinea: number }>(`${BASE}/${id}/lineas/${idLinea}`, c),
    );
  }

  quitarLinea(id: number, idLinea: number): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`${BASE}/${id}/lineas/${idLinea}`));
  }

  recalcularRetenciones(id: number): Promise<{ ok: true }> {
    return firstValueFrom(this.http.post<{ ok: true }>(`${BASE}/${id}/retenciones`, {}));
  }

  validar(id: number, resolucion?: number): Promise<ResultadoValidacionFactura> {
    return firstValueFrom(
      this.http.post<ResultadoValidacionFactura>(
        `${BASE}/${id}/validar`,
        resolucion === undefined ? {} : { resolucion },
      ),
    );
  }

  enviarDian(id: number): Promise<ResultadoEnvioSoporte> {
    return firstValueFrom(this.http.post<ResultadoEnvioSoporte>(`${BASE}/${id}/enviar-dian`, {}));
  }

  resolucionesSoporte(id: number): Promise<ResolucionSoporte[]> {
    return firstValueFrom(this.http.get<ResolucionSoporte[]>(`${BASE}/${id}/resoluciones-soporte`));
  }

  opcionesPagoEgreso(idProveedor: number): Promise<OpcionesPagoEgreso> {
    return firstValueFrom(
      this.http.get<OpcionesPagoEgreso>(`${BASE}/pago/opciones`, {
        params: { proveedor: idProveedor },
      }),
    );
  }

  descuentoPagoEgreso(idFactura: number, descuento: string): Promise<DescuentoPagoEgreso> {
    return firstValueFrom(
      this.http.get<DescuentoPagoEgreso>(`${BASE}/pago/descuento`, {
        params: { factura: idFactura, descuento },
      }),
    );
  }

  pagarConEgreso(pago: PagoEgreso): Promise<EgresoRegistrado> {
    return firstValueFrom(this.http.post<EgresoRegistrado>(`${BASE}/pago`, pago));
  }

  anularEgreso(idEgreso: number): Promise<EgresoAnulado> {
    return firstValueFrom(this.http.post<EgresoAnulado>(`${BASE}/egresos/${idEgreso}/anular`, {}));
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
  idCondicionPago: number | null;
  modoPago: string | null;
  idModoPago: number | null;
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
    /** Códigos de barras del producto, separados por ", ". */
    codigoBarras?: string | null;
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
  /** Lo recibido sin recepción de Dolibarr (una fila por línea y bodega), lo más reciente primero. */
  despachos: Array<{
    id: number;
    idLinea: number;
    fecha: string | null;
    ref: string | null;
    nombre: string | null;
    cantidad: string;
    bodega: string | null;
    usuario: string | null;
    comentario: string | null;
    estado: number;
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
  acciones: AccionesOrdenCompra;
  /** Línea (categoría de proveedor) con que se creó la orden. */
  idLinea: number | null;
  linea: string | null;
  codigoLinea: string | null;
  /** Descuento global % informativo (se aplica al hacer el egreso); null: sin descuento. */
  descuentoGlobal: string | null;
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

/** Indicadores (KPI) del listado de órdenes con los filtros de la grilla. Montos: texto decimal. */
export interface ResumenOrdenesCompra {
  ordenes: number;
  borradores: number;
  /** Validadas a recibidas (sin borradores, canceladas ni rechazadas). */
  total: string;
  porAprobar: number;
  montoPorAprobar: string;
  /** Aprobadas, pedidas o recibidas en parte. */
  porRecibir: number;
  montoPorRecibir: string;
  /** Recibidas sin facturar; el monto es lo que falta facturar. */
  porFacturar: number;
  montoPorFacturar: string;
}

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

  resumen(c: ConsultaServidor): Promise<ResumenOrdenesCompra> {
    return firstValueFrom(
      this.http.post<ResumenOrdenesCompra>(`${BASE_ORDENES}/consulta/resumen`, c),
    );
  }

  ficha(id: number): Promise<FichaOrdenCompra> {
    return firstValueFrom(this.http.get<FichaOrdenCompra>(`${BASE_ORDENES}/${id}`));
  }

  // ── Edición ──

  opciones(): Promise<OpcionesOrdenCompra> {
    return firstValueFrom(this.http.get<OpcionesOrdenCompra>(`${BASE_ORDENES}/opciones`));
  }

  proveedores(q: string): Promise<ProveedorCompra[]> {
    return firstValueFrom(
      this.http.get<ProveedorCompra[]>(`${BASE_ORDENES}/proveedores`, { params: { q } }),
    );
  }

  productos(q: string, proveedor: number): Promise<ProductoCompra[]> {
    return firstValueFrom(
      this.http.get<ProductoCompra[]>(`${BASE_ORDENES}/productos`, {
        params: { q, proveedor: String(proveedor) },
      }),
    );
  }

  crear(datos: NuevaOrdenCompra): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(this.http.post<ResultadoOrdenCompra>(BASE_ORDENES, datos));
  }

  editar(id: number, datos: Partial<CabeceraOrdenCompra>): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(this.http.patch<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}`, datos));
  }

  agregarLinea(id: number, l: LineaNuevaOrden): Promise<{ idLinea: number }> {
    return firstValueFrom(this.http.post<{ idLinea: number }>(`${BASE_ORDENES}/${id}/lineas`, l));
  }

  editarLinea(
    id: number,
    idLinea: number,
    l: Omit<LineaNuevaOrden, 'idProducto'>,
  ): Promise<{ idLinea: number }> {
    return firstValueFrom(
      this.http.patch<{ idLinea: number }>(`${BASE_ORDENES}/${id}/lineas/${idLinea}`, l),
    );
  }

  // ── Orden por línea ──

  lineasProveedor(q: string): Promise<LineaProveedor[]> {
    return firstValueFrom(
      this.http.get<LineaProveedor[]>(`${BASE_ORDENES}/lineas-proveedor`, { params: { q } }),
    );
  }

  proveedoresDeLinea(idLinea: number): Promise<ProveedorCompra[]> {
    return firstValueFrom(
      this.http.get<ProveedorCompra[]>(`${BASE_ORDENES}/lineas-proveedor/${idLinea}/proveedores`),
    );
  }

  pedidoLinea(id: number): Promise<ProductosOrdenLinea> {
    return firstValueFrom(this.http.get<ProductosOrdenLinea>(`${BASE_ORDENES}/${id}/pedido-linea`));
  }

  productoPedidoLinea(id: number, idProducto: number): Promise<FilaProductoOrden> {
    return firstValueFrom(
      this.http.get<FilaProductoOrden>(`${BASE_ORDENES}/${id}/pedido-linea/producto/${idProducto}`),
    );
  }

  guardarPedidoLinea(id: number, lineas: LineaPedidoOrden[]): Promise<ResultadoPedidoLinea> {
    return firstValueFrom(
      this.http.put<ResultadoPedidoLinea>(`${BASE_ORDENES}/${id}/pedido-linea`, { lineas }),
    );
  }

  borrarLinea(id: number, idLinea: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE_ORDENES}/${id}/lineas/${idLinea}`));
  }

  validar(id: number, aprobar = false): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/validar`, { aprobar }),
    );
  }

  aprobar(id: number, nivel: 1 | 2 = 1): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/aprobar`, { nivel }),
    );
  }

  rechazar(id: number, motivo: string | null): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/rechazar`, { motivo }),
    );
  }

  aBorrador(id: number): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/borrador`, {}),
    );
  }

  borrar(id: number): Promise<{ ok: boolean; ref: string }> {
    return firstValueFrom(this.http.delete<{ ok: boolean; ref: string }>(`${BASE_ORDENES}/${id}`));
  }

  // ── Pedir, recibir y clasificar ──

  metodosPedido(): Promise<MetodosPedido> {
    return firstValueFrom(this.http.get<MetodosPedido>(`${BASE_ORDENES}/metodos-pedido`));
  }

  pedir(id: number, p: PedidoOrdenCompra): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/pedir`, p));
  }

  cancelar(id: number, motivo: string | null): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(
        `${BASE_ORDENES}/${id}/cancelar`,
        motivo ? { motivo } : {},
      ),
    );
  }

  reabrir(id: number): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/reabrir`, {}),
    );
  }

  porRecibir(id: number): Promise<PorRecibirOrden> {
    return firstValueFrom(this.http.get<PorRecibirOrden>(`${BASE_ORDENES}/${id}/recepcion`));
  }

  recibir(id: number, r: RecepcionOrdenCompra): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/recepcion`, r),
    );
  }

  deshacerRecepcion(id: number, idDespacho: number): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.delete<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/recepcion/${idDespacho}`),
    );
  }

  clasificarRecibido(id: number, c: ClasificacionRecibido): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/clasificar-recibido`, c),
    );
  }

  clasificarFacturada(id: number): Promise<ResultadoOrdenCompra> {
    return firstValueFrom(
      this.http.post<ResultadoOrdenCompra>(`${BASE_ORDENES}/${id}/facturada`, {}),
    );
  }
}

export interface MetodosPedido {
  obligatorio: boolean;
  metodos: Array<{ id: number; nombre: string }>;
}

export interface PedidoOrdenCompra {
  fecha?: string;
  idMetodo?: number | null;
  comentario?: string;
}

export interface PorRecibirOrden {
  /** La recepción sube el inventario (si no, solo registra lo recibido). */
  mueveStock: boolean;
  /** Se acepta recibir más de lo pedido (SUPPLIER_ORDER_MORE_THAN_WISHED). */
  masDeLoPedido: boolean;
  almacenes: Array<{ id: number; nombre: string }>;
  lineas: Array<{
    idLinea: number;
    ref: string | null;
    cantidad: string;
    recibido: string;
    pendiente: string;
    idAlmacen: number | null;
  }>;
}

export interface RecepcionOrdenCompra {
  lineas: Array<{ idLinea: number; cantidad: string; idAlmacen: number }>;
  comentario?: string;
  cerrar: boolean;
}

export type TipoRecibido = 'total' | 'parcial' | 'nunca' | 'cancelada';

export interface ClasificacionRecibido {
  tipo: TipoRecibido;
  fecha?: string;
  comentario?: string;
}

/** Qué puede hacer el usuario con la orden (botones de la ficha). */
export interface AccionesOrdenCompra {
  editar: boolean;
  editarNotas: boolean;
  validar: boolean;
  validarYAprobar: boolean;
  aprobar: boolean;
  aprobar2: boolean;
  rechazar: boolean;
  aBorrador: boolean;
  borrar: boolean;
  dobleAprobacion: boolean;
  pedir: boolean;
  cancelar: boolean;
  reabrir: boolean;
  recibir: boolean;
  clasificarRecibido: boolean;
  clasificarFacturada: boolean;
  deshacerRecepcion: boolean;
  /** Crear la factura de proveedor desde la orden. */
  crearFactura: boolean;
}

export interface OpcionesOrdenCompra {
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  almacenes: Array<{ id: number; nombre: string }>;
  almacenObligatorio: boolean;
  almacenPorDefecto: number | null;
}

export interface ProveedorCompra {
  id: number;
  nombre: string;
  alias: string | null;
  documento: string | null;
  condicionPago: number | null;
  modoPago: number | null;
}

export interface ProductoCompra {
  id: number;
  ref: string;
  nombre: string;
  codigoBarras: string | null;
  servicio: boolean;
  iva: string;
  tarifa: {
    precio: string;
    descuento: string;
    refProveedor: string | null;
    cantidadMinima: string;
  } | null;
}

export interface CabeceraOrdenCompra {
  refProveedor: string | null;
  entrega: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idAlmacen: number | null;
  /** Descuento global % informativo; con descuento la nota pública es obligatoria. */
  descuentoGlobal: string | null;
}

/** Línea (categoría de proveedor) para crear la orden. */
export interface LineaProveedor {
  id: number;
  nombre: string;
  codigo: string | null;
  idPadre: number | null;
  proveedores: number;
}

export interface PrecioOtroProveedor {
  idProveedor: number;
  proveedor: string;
  precio: string;
  fuente: 'factura' | 'tarifa';
  fecha: string | null;
  cantidadMinima: string | null;
}

/** Fila de la grilla de productos de la orden. Cantidades y montos: texto decimal. */
export interface FilaProductoOrden {
  id: number;
  ref: string;
  nombre: string;
  codigosBarras: string[];
  enLinea: boolean;
  delProveedor: boolean;
  seCompra: boolean;
  rotacion: string;
  tendencia: TendenciaCompra | null;
  urgencia: UrgenciaCompra | null;
  diasStock: number | null;
  stock: string;
  enCamino: string;
  sugerida: string;
  ventaSinIva: string;
  ventaConIva: string;
  iva: string;
  especiales: string;
  precioCompra: string | null;
  fuentePrecio: 'factura' | 'tarifa' | 'otros' | null;
  fechaPrecio: string | null;
  cantidadMinima: string | null;
  otrosProveedores: PrecioOtroProveedor[];
  margen: string | null;
  enOrden: { idLinea: number; cantidad: string; precio: string } | null;
}

export interface ProductosOrdenLinea {
  idProveedor: number;
  linea: { id: number; nombre: string; codigo: string | null } | null;
  tipoMargen: 'rentabilidad' | 'utilidad';
  editable: boolean;
  truncado: boolean;
  filas: FilaProductoOrden[];
}

export interface LineaPedidoOrden {
  idProducto: number;
  /** 0 quita el producto de la orden. */
  cantidad: string;
  /** Solo para esta orden; sin él, el precio de compra. */
  precioNegociado?: string | null;
}

export interface ResultadoPedidoLinea {
  agregadas: number;
  cambiadas: number;
  quitadas: number;
  tarifasNuevas: number;
}

export interface LineaNuevaOrden {
  idProducto: number;
  cantidad: string;
  /** Sin precio: el de la lista del proveedor. */
  precio?: string | null;
  precioIncluyeIva?: boolean;
  descuento?: string | null;
  iva?: string | null;
  descripcion?: string | null;
}

export interface NuevaOrdenCompra extends Partial<CabeceraOrdenCompra> {
  idProveedor: number;
  /** Línea (categoría de proveedor) de la orden; el proveedor debe estar en ella. */
  idLinea?: number | null;
  lineas: LineaNuevaOrden[];
}

export interface ResultadoOrdenCompra {
  id: number;
  ref: string;
  estado: EstadoOrdenCompra;
}

/** Indicadores (KPI) del listado con los filtros de la grilla (`POST …/consulta/resumen`). */
export interface ResumenFacturasProveedor {
  documentos: number;
  borradores: number;
  /** Total de las validadas (las notas crédito restan). Texto decimal. */
  total: string;
  pendiente: string;
  porPagar: number;
  vencido: string;
  /** Total (negativo) y cantidad de las notas crédito validadas. */
  notasCredito: string;
  cantidadNotas: number;
}
