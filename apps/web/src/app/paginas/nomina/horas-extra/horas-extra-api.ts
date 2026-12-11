import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

/** Solicitud de horas extra de integrostime (GET web/nomina/horas-extra/pendientes|historial). */
export interface SolicitudHorasExtra {
  id: number;
  fk_user: number;
  empleado: string;
  fecha: string;
  hora_desde: string;
  hora_hasta: string;
  /** Texto decimal ("2.5"). */
  horas_solicitadas: string;
  actividad: string | null;
  estado: 'pendiente' | 'aprobado' | 'rechazado' | string;
  horas_aprobadas: string | null;
  fk_user_aprobador: number | null;
  aprobador: string;
  fecha_aprobacion: string | null;
  comentario_aprobacion: string | null;
  date_creation: string | null;
}

/** Llamadas a la API de nómina: horas extra (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaHorasExtraApi {
  private readonly http = inject(HttpClient);


  // Horas extra (aprobación)
  horasExtra(
    vista: 'pendientes' | 'historial',
    inicio: string,
    fin: string,
  ): Promise<SolicitudHorasExtra[]> {
    const params: Record<string, string> = {};
    if (inicio) params['inicio'] = inicio;
    if (fin) params['fin'] = fin;
    return firstValueFrom(
      this.http.get<SolicitudHorasExtra[]>(`${BASE}/horas-extra/${vista}`, { params }),
    );
  }

  aprobarHorasExtra(id: number, horas: string, comentario: string): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.put<{ status: 'ok' }>(`${BASE}/horas-extra/${id}/aprobar`, {
        horas_aprobadas: horas,
        comentario,
      }),
    );
  }

  rechazarHorasExtra(id: number, comentario: string): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.put<{ status: 'ok' }>(`${BASE}/horas-extra/${id}/rechazar`, { comentario }),
    );
  }
}
