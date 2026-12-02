import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Resolucion {
  id: number;
  prefijo: string;
  resolucion: string;
  tieneClaveTecnica: boolean;
  tipoFactura: number;
  desde: number;
  hasta: number;
  fechaDesde: string | null;
  fechaHasta: string | null;
  infoQr: string | null;
  activa: boolean;
}

export interface TipoResolucion {
  id: number;
  nombre: string;
  claveTecnica: boolean;
  fechas: boolean;
  fechasOpcionales: boolean;
  infoQr: boolean;
  resoluciones: Resolucion[];
}

export interface GrupoResoluciones {
  grupo: string;
  constante: string | null;
  tipos: TipoResolucion[];
}

export interface DatosResolucion {
  prefijo: string;
  resolucion: string;
  /** Vacía al editar = se conserva la guardada. */
  claveTecnica: string;
  tipoFactura: number;
  desde: number | null;
  hasta: number | null;
  fechaDesde: string;
  fechaHasta: string;
  infoQr: string;
}

const BASE = '/api/web/resoluciones';
const POS = '/api/web/configuracion-pos/facturacion';

@Injectable({ providedIn: 'root' })
export class ResolucionesApi {
  private readonly http = inject(HttpClient);

  listar(): Promise<GrupoResoluciones[]> {
    return firstValueFrom(this.http.get<GrupoResoluciones[]>(BASE));
  }

  crear(tipo: number, d: DatosResolucion): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${BASE}/${tipo}`, d));
  }

  editar(tipo: number, id: number, d: DatosResolucion): Promise<{ id: number }> {
    return firstValueFrom(this.http.put<{ id: number }>(`${BASE}/${tipo}/${id}`, d));
  }

  activar(tipo: number, id: number, activa: boolean): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${BASE}/${tipo}/${id}/${activa ? 'activar' : 'desactivar'}`, {}),
    );
  }

  eliminar(tipo: number, id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/${tipo}/${id}`));
  }

  /** Interruptor y color del POS por tipo de facturación. */
  facturacion(): Promise<Record<string, { activo: boolean; color: string }>> {
    return firstValueFrom(this.http.get<Record<string, { activo: boolean; color: string }>>(POS));
  }

  guardarFacturacion(constante: string, activo: boolean, color: string): Promise<unknown> {
    return firstValueFrom(this.http.put(POS, { constante, activo, color }));
  }
}
