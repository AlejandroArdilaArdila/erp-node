import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/pedidos';

export type EstadoPedido = 'anulado' | 'borrador' | 'validado' | 'en_proceso' | 'entregado';

export const ESTADOS_PEDIDO: Record<EstadoPedido, string> = {
  anulado: 'Anulado',
  borrador: 'Borrador',
  validado: 'Validado',
  en_proceso: 'En proceso',
  entregado: 'Entregado',
};

/** Valor de la columna estado en el servidor (fk_statut de Dolibarr). */
export const CODIGO_ESTADO_PEDIDO: Record<EstadoPedido, string> = {
  anulado: '-1',
  borrador: '0',
  validado: '1',
  en_proceso: '2',
  entregado: '3',
};

/** Estado con la marca de facturado, como Dolibarr («Validado - Facturado»). */
export const textoEstadoPedido = (estado: EstadoPedido, facturado: boolean): string =>
  ESTADOS_PEDIDO[estado] + (facturado ? ' · Facturado' : '');

/** Indicadores (KPI) del listado (`POST …/consulta/resumen`). Montos: texto decimal. */
export interface ResumenPedidos {
  pedidos: number;
  borradores: number;
  anulados: number;
  /** Validados, en proceso y entregados. */
  total: string;
  porEntregar: number;
  montoPorEntregar: string;
  /** Por entregar con la entrega prevista antes de hoy. */
  atrasados: number;
  montoAtrasado: string;
  porFacturar: number;
  montoPorFacturar: string;
}

/** Fila de `POST /api/web/pedidos/consulta`. Montos: texto decimal. */
export interface PedidoFila {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  tercero: string | null;
  nit: string | null;
  fecha: string | null;
  entrega: string | null;
  totalSinIva: string;
  iva: string;
  total: string;
  estado: EstadoPedido;
  facturado: boolean;
  origen: string | null;
  autor: string | null;
  fechaCreacion: string | null;
  fechaValidacion: string | null;
  fechaCierre: string | null;
}

export interface LineaPedido {
  id: number;
  idProducto: number | null;
  ref: string | null;
  producto: string | null;
  descripcion: string | null;
  servicio: boolean;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
  /** 0 = descuento en %, 1 = en pesos sin IVA (montoDescuento). */
  tipoDescuento: number;
  montoDescuento: string;
  /** Cantidad 0: la línea es una opción y no suma. */
  opcion: boolean;
}

/** Producto del buscador de la ficha (GET /api/web/pedidos/productos). */
export interface ProductoPedido {
  id: number;
  ref: string;
  nombre: string;
  codigoBarras: string | null;
  servicio: boolean;
  iva: string;
  precio: string;
  precioConIva: string;
  base: 'HT' | 'TTC';
  stock: string;
}

/** Cantidad, precio, descuento (% o en pesos), IVA y descripción de una línea. */
export interface LineaPedidoEntrada {
  cantidad?: string;
  precio?: string | null;
  precioIncluyeIva?: boolean;
  descuento?: string | null;
  descuentoMonto?: string | null;
  iva?: string | null;
  descripcion?: string | null;
}

export interface DocumentoVinculadoPedido {
  id: number;
  ref: string;
  estado: number;
  total: string;
}

export interface PedidoFicha extends PedidoFila {
  condicionPago: string | null;
  modoPago: string | null;
  idCondicionPago: number | null;
  idModoPago: number | null;
  idDisponibilidad: number | null;
  disponibilidad: string | null;
  idOrigenSolicitud: number | null;
  origenSolicitud: string | null;
  /** Fecha y hora de entrega (AAAA-MM-DD HH:MM). */
  entregaHora: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  validador: string | null;
  cerrador: string | null;
  lineas: LineaPedido[];
  facturas: DocumentoVinculadoPedido[];
  presupuestos: DocumentoVinculadoPedido[];
  /** Lo que el usuario puede hacer con el pedido en su estado. */
  acciones: AccionesPedido;
}

export interface AccionesPedido {
  validar: boolean;
  aBorrador: boolean;
  cerrar: boolean;
  anular: boolean;
  reabrir: boolean;
  facturado: boolean;
  noFacturado: boolean;
  eliminar: boolean;
  /** «Crear factura» en borrador con las líneas pendientes. */
  facturar: boolean;
  /** Cambiar la cabecera y las notas. */
  editar: boolean;
  /** Agregar, cambiar y quitar productos (borrador sin facturas). */
  lineas: boolean;
}

export interface OpcionPedido {
  id: number;
  nombre: string;
}

/** Listas del formulario (GET /api/web/pedidos/opciones). */
export interface OpcionesPedido {
  condicion: OpcionPedido[];
  modo: OpcionPedido[];
  disponibilidad: OpcionPedido[];
  origen: OpcionPedido[];
  /** Campos adicionales de lista que se piden al crear (p. ej. «Tipo de orden»). */
  extras: Array<{
    nombre: string;
    etiqueta: string;
    porDefecto: string | null;
    opciones: Array<{ valor: string; nombre: string }>;
  }>;
}

export interface ClientePedido {
  id: number;
  nombre: string;
  alias: string | null;
  documento: string | null;
  condicionPago: number | null;
  modoPago: number | null;
}

/** Cabecera editable (PATCH /api/web/pedidos/:id). Vacío (null) quita el valor. */
export interface CabeceraPedido {
  fecha: string;
  /** AAAA-MM-DD o AAAA-MM-DD HH:MM. */
  entrega: string | null;
  refCliente: string | null;
  disponibilidad: number | null;
  origen: number | null;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string | null;
  notaPrivada: string | null;
}

export interface PedidoNuevo extends Partial<Omit<CabeceraPedido, 'fecha'>> {
  idCliente: number;
  fecha: string;
  idContacto?: number | null;
  extras?: Record<string, string | null>;
}

export interface ResultadoPedido {
  id: number;
  ref: string;
  estado: string;
  facturado: boolean;
}

/** Lo que muestra «Crear factura» del pedido (GET /api/web/pedidos/:id/factura). */
export interface FormularioFacturaPedido {
  ref: string;
  cliente: string;
  fecha: string;
  condicionPago: string;
  modoPago: string;
  contacto: string | null;
  lineas: Array<{
    id: number;
    descripcion: string;
    cantidad: string;
    totalSinIva: string;
    facturada: boolean;
  }>;
}

/** Cambio de estado del pedido (rutas POST /api/web/pedidos/:id/<accion>). */
export type AccionPedido =
  'validar' | 'borrador' | 'cerrar' | 'anular' | 'reabrir' | 'facturado' | 'no-facturado';

export const ORDENABLES_PEDIDO = [
  'id',
  'ref',
  'refCliente',
  'tercero',
  'nit',
  'fecha',
  'entrega',
  'totalSinIva',
  'iva',
  'total',
  'estado',
  'facturado',
  'origen',
  'autor',
  'fechaCreacion',
  'fechaValidacion',
  'fechaCierre',
] as const;

@Injectable({ providedIn: 'root' })
export class PedidosApi {
  private readonly http = inject(HttpClient);

  consultar(
    c: ConsultaServidor,
  ): Promise<{ filas: PedidoFila[]; total: number; sinIva: string; conIva: string }> {
    return firstValueFrom(
      this.http.post<{ filas: PedidoFila[]; total: number; sinIva: string; conIva: string }>(
        `${BASE}/consulta`,
        c,
      ),
    );
  }

  resumen(c: ConsultaServidor): Promise<ResumenPedidos> {
    return firstValueFrom(this.http.post<ResumenPedidos>(`${BASE}/consulta/resumen`, c));
  }

  opciones(): Promise<OpcionesPedido> {
    return firstValueFrom(this.http.get<OpcionesPedido>(`${BASE}/opciones`));
  }

  clientes(q: string): Promise<ClientePedido[]> {
    return firstValueFrom(this.http.get<ClientePedido[]>(`${BASE}/clientes`, { params: { q } }));
  }

  contactos(idCliente: number): Promise<OpcionPedido[]> {
    return firstValueFrom(this.http.get<OpcionPedido[]>(`${BASE}/clientes/${idCliente}/contactos`));
  }

  crear(p: PedidoNuevo): Promise<ResultadoPedido> {
    return firstValueFrom(this.http.post<ResultadoPedido>(BASE, p));
  }

  editar(id: number, c: Partial<CabeceraPedido>): Promise<ResultadoPedido> {
    return firstValueFrom(this.http.patch<ResultadoPedido>(`${BASE}/${id}`, c));
  }

  ficha(id: number): Promise<PedidoFicha> {
    return firstValueFrom(this.http.get<PedidoFicha>(`${BASE}/${id}`));
  }

  accion(id: number, accion: AccionPedido): Promise<{ id: number; ref: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string }>(`${BASE}/${id}/${accion}`, {}),
    );
  }

  formularioFactura(id: number): Promise<FormularioFacturaPedido> {
    return firstValueFrom(this.http.get<FormularioFacturaPedido>(`${BASE}/${id}/factura`));
  }

  crearFactura(
    id: number,
    f: { fecha: string; lineas: number[] },
  ): Promise<{ id: number; ref: string }> {
    return firstValueFrom(this.http.post<{ id: number; ref: string }>(`${BASE}/${id}/factura`, f));
  }

  productos(q: string): Promise<ProductoPedido[]> {
    return firstValueFrom(this.http.get<ProductoPedido[]>(`${BASE}/productos`, { params: { q } }));
  }

  agregarLinea(id: number, l: LineaPedidoEntrada & { idProducto: number }): Promise<unknown> {
    return firstValueFrom(this.http.post(`${BASE}/${id}/lineas`, l));
  }

  editarLinea(id: number, idLinea: number, l: LineaPedidoEntrada): Promise<unknown> {
    return firstValueFrom(this.http.patch(`${BASE}/${id}/lineas/${idLinea}`, l));
  }

  borrarLinea(id: number, idLinea: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/${id}/lineas/${idLinea}`));
  }

  borrar(id: number): Promise<{ ok: true; ref: string }> {
    return firstValueFrom(this.http.delete<{ ok: true; ref: string }>(`${BASE}/${id}`));
  }
}
