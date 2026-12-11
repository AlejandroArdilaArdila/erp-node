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
}
