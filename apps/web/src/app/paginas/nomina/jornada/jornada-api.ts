import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

/** Jornada horaria del empleado (web/nomina/jornada/:idUsuario); cada cambio devuelve la completa. */
export interface JornadaEmpleado {
  jornada: {
    rowid: number;
    fk_user: number;
    fk_iac_profile: number | null;
    profile_label: string | null;
    active: number;
  } | null;
  segments: Array<{ rowid: number; day_of_week: number; time_start: string; time_end: string }>;
  profiles: Array<{ rowid: number; label: string }>;
  fcEvents: Array<{
    daysOfWeek: number[];
    startTime: string;
    endTime: string;
    color: string;
    title: string;
    extendedProps: { rowid: number } | { esDescanso: true };
  }>;
  allowedDays: number[];
  schedule_config: {
    semana_habil: number | null;
    semana_habil_label: string;
    dia_descanso: number | null;
    dia_descanso_label: string | null;
  };
}

export interface DatosFranja {
  day_of_week: number;
  time_start: string;
  time_end: string;
}

/** Llamadas a la API de nómina: jornada horaria (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaJornadaApi {
  private readonly http = inject(HttpClient);


  // Jornada horaria del empleado
  jornada(idUsuario: number): Promise<JornadaEmpleado> {
    return firstValueFrom(this.http.get<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}`));
  }

  agregarFranja(idUsuario: number, f: DatosFranja): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.post<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas`, f),
    );
  }

  modificarFranja(idUsuario: number, idFranja: number, f: DatosFranja): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas/${idFranja}`, f),
    );
  }

  eliminarFranja(idUsuario: number, idFranja: number): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.delete<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas/${idFranja}`),
    );
  }

  asignarPerfilHorario(idUsuario: number, idPerfil: number | null): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/perfil-horario`, {
        profile_id: idPerfil,
      }),
    );
  }

  activarJornada(idUsuario: number, activa: boolean): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/activa`, { active: activa }),
    );
  }

  reiniciarJornada(idUsuario: number): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.post<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/reiniciar`, {}),
    );
  }
}
