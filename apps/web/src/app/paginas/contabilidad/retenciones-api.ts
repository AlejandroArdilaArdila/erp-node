import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type TipoRetencion = 'renta' | 'iva' | 'ica';
export type Agrupar = 'periodo' | 'anio';

export const TIPOS_RETENCION: Record<TipoRetencion, string> = {
  renta: 'Renta (retefuente)',
  iva: 'ReteIVA',
  ica: 'ReteICA',
};

export const ESTADOS_CONCILIACION: Record<string, string> = {
  conciliada: 'Conciliada',
  sin_certificado: 'Sin certificado',
  certificada_sin_registrar: 'Certificada sin registrar',
  diferencia: 'Diferencia',
  soportada_factura: 'Soportada con factura',
  reclamada: 'Reclamada al agente',
  aceptada: 'Diferencia aceptada',
};

export const ESTADOS_MANUALES = ['soportada_factura', 'reclamada', 'aceptada'] as const;

export interface FilaConciliacion {
  clave: string;
  idTercero: number;
  tercero: string;
  nit: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  periodo: string;
  periodoTexto: string;
  registrado: string;
  baseRegistrada: string;
  certificado: string;
  baseCertificada: string;
  diferencia: string;
  certificados: number;
  estadoAuto: string;
  estado: string;
  nota: string;
  consolidado: string;
  disponible: string;
  solicitado: string;
  marcable: boolean;
}

export interface Certificado {
  id: number;
  idTercero: number;
  tercero: string;
  nit: string;
  tipo: TipoRetencion;
  idCiudad: number;
  municipio: string;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string | null;
  fechaExpedicion: string | null;
  fechaRecibido: string | null;
  origen: string;
  archivo: string | null;
  nota: string | null;
}

export interface MovimientoRetencion {
  id: number;
  fecha: string;
  docType: string;
  docRef: string;
  cuenta: string;
  nombreCuenta: string;
  valor: string;
  base: string;
  detalle: string;
}

export interface EntradaCertificado {
  idTercero: number;
  tipo: TipoRetencion;
  idCiudad: number | null;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string;
  fechaExpedicion: string;
  fechaRecibido: string;
  nota: string;
}

const BASE = '/api/web/contabilidad/retenciones';

/** Retenciones que me practicaron (`/api/web/contabilidad/retenciones`). */
@Injectable({ providedIn: 'root' })
export class RetencionesApi {
  private readonly http = inject(HttpClient);

  inicio(): Promise<{
    anios: number[];
    periodicidad: { iva: string; ica: string };
  }> {
    return firstValueFrom(
      this.http.get<{ anios: number[]; periodicidad: { iva: string; ica: string } }>(BASE),
    );
  }

  conciliacion(anio: number, agrupar: Agrupar, tipo: string): Promise<FilaConciliacion[]> {
    return firstValueFrom(
      this.http.get<FilaConciliacion[]>(`${BASE}/conciliacion`, {
        params: { anio, agrupar, tipo },
      }),
    );
  }

  detalle(
    anio: number,
    agrupar: Agrupar,
    f: Pick<FilaConciliacion, 'idTercero' | 'tipo' | 'idCiudad' | 'periodo'>,
  ): Promise<{ movimientos: MovimientoRetencion[]; certificados: Certificado[] }> {
    return firstValueFrom(
      this.http.get<{ movimientos: MovimientoRetencion[]; certificados: Certificado[] }>(
        `${BASE}/detalle`,
        {
          params: {
            anio,
            agrupar,
            idTercero: f.idTercero,
            tipo: f.tipo,
            idCiudad: f.idCiudad,
            periodo: f.periodo,
          },
        },
      ),
    );
  }

  certificados(anio: number): Promise<Certificado[]> {
    return firstValueFrom(
      this.http.get<Certificado[]>(`${BASE}/certificados`, { params: { anio } }),
    );
  }

  terceros(q: string): Promise<Array<{ id: number; nombre: string; nit: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string; nit: string }>>(`${BASE}/terceros`, {
        params: { q },
      }),
    );
  }

  ciudades(q: string): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${BASE}/ciudades`, { params: { q } }),
    );
  }

  guardarCertificado(
    id: number | null,
    d: EntradaCertificado,
    archivo: File | null,
  ): Promise<Certificado> {
    const form = new FormData();
    for (const [k, v] of Object.entries(d)) form.append(k, v === null ? '' : String(v));
    if (archivo) form.append('archivo', archivo, archivo.name);
    return firstValueFrom(
      id === null
        ? this.http.post<Certificado>(`${BASE}/certificados`, form)
        : this.http.put<Certificado>(`${BASE}/certificados/${id}`, form),
    );
  }

  eliminarCertificado(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/certificados/${id}`));
  }

  urlSoporte(id: number): string {
    return `${BASE}/certificados/${id}/soporte?ver=1`;
  }

  marcarEstado(
    f: Pick<FilaConciliacion, 'idTercero' | 'tipo' | 'idCiudad' | 'periodo'>,
    agrupar: Agrupar,
    estado: string,
    nota: string,
  ): Promise<void> {
    return firstValueFrom(
      this.http.put<void>(`${BASE}/estado`, {
        idTercero: f.idTercero,
        tipo: f.tipo,
        idCiudad: f.idCiudad,
        periodo: f.periodo,
        agrupar,
        estado,
        nota,
      }),
    );
  }
}
