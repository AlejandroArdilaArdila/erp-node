import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/presupuestos';

export type EstadoPresupuesto = 'borrador' | 'validado' | 'firmado' | 'no_firmado' | 'facturado';

export const ESTADOS_PRESUPUESTO: Record<EstadoPresupuesto, string> = {
  borrador: 'Borrador',
  validado: 'Validado (abierto)',
  firmado: 'Firmado',
  no_firmado: 'No firmado',
  facturado: 'Facturado',
};

/** Valor de la columna estado en el servidor (fk_statut de Dolibarr). */
export const CODIGO_ESTADO: Record<EstadoPresupuesto, string> = {
  borrador: '0',
  validado: '1',
  firmado: '2',
  no_firmado: '3',
  facturado: '4',
};

/** Fila de `POST /api/web/presupuestos/consulta`. Montos: texto decimal. */
export interface PresupuestoFila {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  tercero: string | null;
  nit: string | null;
  fecha: string | null;
  finValidez: string | null;
  entrega: string | null;
  totalSinIva: string;
  iva: string;
  total: string;
  estado: EstadoPresupuesto;
  vencido: boolean;
  autor: string | null;
  fechaCreacion: string | null;
  fechaValidacion: string | null;
  fechaCierre: string | null;
}

export interface LineaPresupuesto {
  id: number;
  idProducto: number | null;
  ref: string | null;
  producto: string | null;
  descripcion: string | null;
  servicio: boolean;
  cantidad: string;
  precio: string;
  /** Precio con IVA digitado; null si la línea se digitó sin IVA. */
  precioConIva: string | null;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

export interface AccionesPresupuesto {
  editar: boolean;
  editarNotas: boolean;
  validar: boolean;
  aBorrador: boolean;
  borrar: boolean;
  cerrar: boolean;
  clasificarFacturado: boolean;
  reabrir: boolean;
  facturar: boolean;
}

/** Formulario de la factura desde el presupuesto firmado (GET /:id/factura). */
export interface FormularioFacturaPresupuesto {
  ref: string;
  cliente: string;
  fecha: string;
  condiciones: Array<{ id: number; etiqueta: string }>;
  condicionPago: number | null;
  cuentas: Array<{ id: number; etiqueta: string }>;
  cuenta: number | null;
  cuentaFija: boolean;
  contactos: Array<{ id: number; etiqueta: string }>;
  ciius: Array<{ codigo: string; etiqueta: string }>;
  ciiu: string | null;
  tipos: Array<{ clave: string; etiqueta: string }>;
  tipo: string | null;
  lineas: Array<{ id: number; descripcion: string; cantidad: string; totalSinIva: string }>;
}

export interface FacturaPresupuestoNueva {
  fecha: string;
  condicionPago: number;
  cuenta: number | null;
  contacto: number | null;
  lineas: number[];
  notaPublica: string;
  notaPrivada: string;
  ciiu: string | null;
  tipoFactura: string | null;
}

export interface PresupuestoFicha extends PresupuestoFila {
  idCondicionPago: number | null;
  condicionPago: string | null;
  idModoPago: number | null;
  modoPago: string | null;
  acciones: AccionesPresupuesto;
  notaPublica: string | null;
  notaPrivada: string | null;
  validador: string | null;
  cerrador: string | null;
  lineas: LineaPresupuesto[];
  facturas: Array<{ id: number; ref: string; estado: number; total: string }>;
}

export interface OpcionesPresupuesto {
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  diasValidez: number;
}

export interface ClientePresupuesto {
  id: number;
  nombre: string;
  alias: string | null;
  documento: string | null;
  condicionPago: number | null;
  modoPago: number | null;
}

export interface ProductoPresupuesto {
  id: number;
  ref: string;
  nombre: string;
  codigoBarras: string | null;
  servicio: boolean;
  iva: string;
  precio: string;
  precioConIva: string;
  base: 'HT' | 'TTC';
}

export interface NuevoPresupuesto {
  idCliente: number;
  fecha: string;
  diasValidez?: number | null;
  entrega?: string | null;
  refCliente?: string | null;
  condicionPago?: number | null;
  modoPago?: number | null;
  notaPublica?: string | null;
  notaPrivada?: string | null;
}

export interface CabeceraPresupuesto {
  fecha: string;
  finValidez: string | null;
  entrega: string | null;
  refCliente: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string | null;
  notaPrivada: string | null;
}

export interface LineaPresupuestoEntrada {
  cantidad?: string;
  precio?: string | null;
  precioIncluyeIva?: boolean;
  descuento?: string | null;
  descuentoMonto?: string | null;
  iva?: string | null;
  descripcion?: string | null;
}

export interface ResultadoPresupuesto {
  id: number;
  ref: string;
  estado: EstadoPresupuesto;
  /** Pedido de venta creado al cerrar como firmado. */
  pedido?: { id: number; ref: string };
}

/** Columnas por las que el servidor ordena (CAMPOS_PRESUPUESTO). */
export const ORDENABLES_PRESUPUESTO = [
  'id',
  'ref',
  'refCliente',
  'tercero',
  'nit',
  'fecha',
  'finValidez',
  'entrega',
  'totalSinIva',
  'iva',
  'total',
  'estado',
  'autor',
  'fechaCreacion',
  'fechaValidacion',
  'fechaCierre',
] as const;

/** Formulario del correo del presupuesto (GET :id/correo). */
export interface FormularioCorreoPresupuesto {
  remitentes: Array<{ tipo: 'user' | 'company' | 'robot'; etiqueta: string }>;
  remitente: 'user' | 'company' | 'robot' | null;
  destinatarios: Array<{ id: 'thirdparty' | number; etiqueta: string }>;
  seleccionados: Array<'thirdparty' | number>;
  plantillas: Array<{ id: number; etiqueta: string }>;
  plantilla: number | null;
  asunto: string;
  mensaje: string;
  adjunto: string | null;
  sinReemplazar: string[];
}

export interface EnvioCorreoPresupuesto {
  remitente: 'user' | 'company' | 'robot';
  destinatarios: Array<'thirdparty' | number>;
  paraLibre: string;
  copia: string;
  asunto: string;
  mensaje: string;
  adjuntar: boolean;
  plantilla: number | null;
}

@Injectable({ providedIn: 'root' })
export class PresupuestosApi {
  private readonly http = inject(HttpClient);

  consultar(
    c: ConsultaServidor,
  ): Promise<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }> {
    return firstValueFrom(
      this.http.post<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }>(
        `${BASE}/consulta`,
        c,
      ),
    );
  }

  ficha(id: number): Promise<PresupuestoFicha> {
    return firstValueFrom(this.http.get<PresupuestoFicha>(`${BASE}/${id}`));
  }

  opciones(): Promise<OpcionesPresupuesto> {
    return firstValueFrom(this.http.get<OpcionesPresupuesto>(`${BASE}/opciones`));
  }

  clientes(q: string): Promise<ClientePresupuesto[]> {
    return firstValueFrom(this.http.get<ClientePresupuesto[]>(`${BASE}/clientes`, { params: { q } }));
  }

  productos(q: string): Promise<ProductoPresupuesto[]> {
    return firstValueFrom(
      this.http.get<ProductoPresupuesto[]>(`${BASE}/productos`, { params: { q } }),
    );
  }

  crear(p: NuevoPresupuesto): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(BASE, p));
  }

  editar(id: number, c: Partial<CabeceraPresupuesto>): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.patch<ResultadoPresupuesto>(`${BASE}/${id}`, c));
  }

  borrar(id: number): Promise<{ ok: true; ref: string }> {
    return firstValueFrom(this.http.delete<{ ok: true; ref: string }>(`${BASE}/${id}`));
  }

  agregarLinea(
    id: number,
    l: LineaPresupuestoEntrada & { idProducto: number },
  ): Promise<{ idLinea: number }> {
    return firstValueFrom(this.http.post<{ idLinea: number }>(`${BASE}/${id}/lineas`, l));
  }

  editarLinea(id: number, idLinea: number, l: LineaPresupuestoEntrada): Promise<unknown> {
    return firstValueFrom(this.http.patch(`${BASE}/${id}/lineas/${idLinea}`, l));
  }

  borrarLinea(id: number, idLinea: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/${id}/lineas/${idLinea}`));
  }

  validar(id: number): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(`${BASE}/${id}/validar`, {}));
  }

  aBorrador(id: number): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(`${BASE}/${id}/borrador`, {}));
  }

  cerrar(
    id: number,
    c: { estado: 'firmado' | 'no_firmado'; nota: string | null },
  ): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(`${BASE}/${id}/cerrar`, c));
  }

  clasificarFacturado(id: number): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(`${BASE}/${id}/facturado`, {}));
  }

  reabrir(id: number): Promise<ResultadoPresupuesto> {
    return firstValueFrom(this.http.post<ResultadoPresupuesto>(`${BASE}/${id}/reabrir`, {}));
  }

  formularioCorreo(id: number, plantilla: number | null = null): Promise<FormularioCorreoPresupuesto> {
    return firstValueFrom(
      this.http.get<FormularioCorreoPresupuesto>(`${BASE}/${id}/correo`, {
        // null: la predeterminada; 0: sin plantilla.
        params: plantilla === null ? {} : { plantilla },
      }),
    );
  }

  enviarCorreo(id: number, c: EnvioCorreoPresupuesto): Promise<{ ok: true; para: string }> {
    return firstValueFrom(this.http.post<{ ok: true; para: string }>(`${BASE}/${id}/correo`, c));
  }

  formularioFactura(id: number): Promise<FormularioFacturaPresupuesto> {
    return firstValueFrom(this.http.get<FormularioFacturaPresupuesto>(`${BASE}/${id}/factura`));
  }

  crearFactura(id: number, f: FacturaPresupuestoNueva): Promise<{ id: number; ref: string }> {
    return firstValueFrom(this.http.post<{ id: number; ref: string }>(`${BASE}/${id}/factura`, f));
  }
}
