import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ProveedorCorreo = 'smtp' | 'graph' | 'google';

export interface CuentaCorreo {
  id: number;
  nombre: string;
  proveedor: ProveedorCorreo;
  proveedorNombre: string;
  remitente: string;
  nombreRemitente: string;
  responderA: string;
  porDefecto: boolean;
  activa: boolean;
  ultimaPrueba: string | null;
  pruebaOk: boolean | null;
  ultimoError: string;
  conexion: {
    servidor?: string;
    puerto?: number;
    seguridad?: string;
    usuario?: string;
    tieneClave?: boolean;
    tenant?: string;
    clienteId?: string;
    tieneSecreto?: boolean;
    cuentaServicio?: string;
    tieneLlave?: boolean;
  };
  tipos: string[];
}

export interface EstadoCorreo {
  instalado: boolean;
  script: string;
  cuentas: CuentaCorreo[];
  tipos: Array<{ tipo: string; nombre: string; idCuenta: number | null }>;
  limitesMb: Record<ProveedorCorreo, number>;
}

type Mensaje = { mensaje: string };

export interface VariableCorreo {
  clave: string;
  descripcion: string;
  ejemplo: string;
  html?: boolean;
}

export interface PlantillaCorreo {
  id: number;
  tipo: string;
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
  predeterminada: boolean;
  activa: boolean;
  privada: boolean;
  global: boolean;
}

export interface EstadoPlantillas {
  tipos: Array<{
    tipo: string;
    nombre: string;
    plantillas: Array<PlantillaCorreo & { previa: string }>;
    variables: VariableCorreo[];
  }>;
}

export interface DatosPlantilla {
  tipo: string;
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
  activa: boolean;
  privada: boolean;
  predeterminada: boolean;
}

/** Íconos de cada tipo de documento (los mismos en cuentas, envíos y plantillas). */
export const ICONOS_TIPO: Record<string, string> = {
  factura: 'receipt_long',
  nota_credito: 'assignment_return',
  recibo_caja: 'point_of_sale',
  egreso: 'payments',
  orden_compra: 'shopping_cart',
  documento_soporte: 'description',
  pedido: 'inventory_2',
  presupuesto: 'request_quote',
  nomina: 'badge',
  general: 'campaign',
  todos: 'select_all',
};

export type EstadoEnvio = 'pendiente' | 'enviando' | 'enviado' | 'fallido' | 'cancelado';

export interface EnvioCorreo {
  id: number;
  tipo: string;
  tipoNombre: string;
  idDocumento: number | null;
  refDocumento: string;
  remitente: string;
  para: string;
  cc: string;
  cco: string;
  asunto: string;
  adjuntos: Array<{ nombre: string; bytes: number }>;
  estado: EstadoEnvio;
  intentos: number;
  proximoIntento: string | null;
  ultimoError: string;
  lote: string;
  usuario: string;
  creado: string;
  enviado: string | null;
}

export interface ListadoEnvios {
  instalado: boolean;
  filas: EnvioCorreo[];
  conteos: Record<string, number>;
  total: number;
  tipos: Array<{ tipo: string; nombre: string }>;
}

export const ESTADOS_ENVIO: Record<EstadoEnvio, string> = {
  pendiente: 'En cola',
  enviando: 'Enviando',
  enviado: 'Enviado',
  fallido: 'Falló',
  cancelado: 'Cancelado',
};

/** Administración → Correo (/api/web/correo). */
@Injectable({ providedIn: 'root' })
export class CorreoApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/correo';

  estado(): Promise<EstadoCorreo> {
    return firstValueFrom(this.http.get<EstadoCorreo>(`${this.base}/cuentas`));
  }

  crear(d: Record<string, unknown>): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(`${this.base}/cuentas`, d));
  }

  editar(id: number, d: Record<string, unknown>): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/cuentas/${id}`, d));
  }

  eliminar(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.delete<Mensaje>(`${this.base}/cuentas/${id}`));
  }

  porDefecto(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/cuentas/${id}/por-defecto`, {}));
  }

  probar(id: number, para: string): Promise<{ ok: boolean; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ ok: boolean; mensaje: string }>(`${this.base}/cuentas/${id}/probar`, { para }),
    );
  }

  asignarUso(tipo: string, idCuenta: number | null): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/usos`, { tipo, idCuenta }));
  }

  envios(f: { desde: string; hasta: string; estado: string; tipo: string }): Promise<ListadoEnvios> {
    const params: Record<string, string> = { desde: f.desde, hasta: f.hasta };
    if (f.estado) params['estado'] = f.estado;
    if (f.tipo) params['tipo'] = f.tipo;
    return firstValueFrom(this.http.get<ListadoEnvios>(`${this.base}/envios`, { params }));
  }

  envio(id: number): Promise<EnvioCorreo & { html: string }> {
    return firstValueFrom(this.http.get<EnvioCorreo & { html: string }>(`${this.base}/envios/${id}`));
  }

  urlAdjunto(id: number, indice: number): string {
    return `${this.base}/envios/${id}/adjuntos/${indice}`;
  }

  adjunto(id: number, indice: number): Promise<Blob> {
    return firstValueFrom(this.http.get(this.urlAdjunto(id, indice), { responseType: 'blob' }));
  }

  nuevoEnvio(d: { para: string; cc: string; asunto: string; mensaje: string }): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(`${this.base}/envios`, d));
  }

  reenviar(id: number): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(`${this.base}/envios/${id}/reenviar`, {}));
  }

  cancelar(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.post<Mensaje>(`${this.base}/envios/${id}/cancelar`, {}));
  }

  plantillas(): Promise<EstadoPlantillas> {
    return firstValueFrom(this.http.get<EstadoPlantillas>(`${this.base}/plantillas`));
  }

  sugerida(tipo: string): Promise<{ nombre: string; asunto: string; contenido: string; adjuntar: boolean }> {
    return firstValueFrom(
      this.http.get<{ nombre: string; asunto: string; contenido: string; adjuntar: boolean }>(
        `${this.base}/plantillas/sugerida/${tipo}`,
      ),
    );
  }

  vistaPrevia(d: {
    tipo: string;
    asunto: string;
    contenido: string;
  }): Promise<{ asunto: string; html: string; desconocidas: string[] }> {
    return firstValueFrom(
      this.http.post<{ asunto: string; html: string; desconocidas: string[] }>(
        `${this.base}/plantillas/vista-previa`,
        d,
      ),
    );
  }

  crearPlantilla(d: DatosPlantilla): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(`${this.base}/plantillas`, d));
  }

  editarPlantilla(id: number, d: DatosPlantilla): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/plantillas/${id}`, d));
  }

  eliminarPlantilla(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.delete<Mensaje>(`${this.base}/plantillas/${id}`));
  }
}
