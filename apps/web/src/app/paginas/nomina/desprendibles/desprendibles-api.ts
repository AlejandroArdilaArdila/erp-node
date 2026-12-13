import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NOMINAS } from '../comun/api-comun';

// ---- Desprendibles por correo ----

export interface PlantillaCorreoNomina {
  id: number;
  nombre: string;
  asunto: string;
  mensaje: string;
  propia: boolean;
}

export interface EmpleadoCorreoNomina {
  fk_user: number;
  rowid: number;
  nombre: string;
  cedula: string;
  email: string;
  emailValido: boolean;
  motivo: string;
}

export interface DatosCorreoNomina {
  status: 0 | 1;
  msg?: string;
  nomina?: { id: number; ref: string };
  remitentes?: Array<{ id: string; texto: string }>;
  remitente?: string;
  plantillas?: PlantillaCorreoNomina[];
  plantilla?: number;
  variables?: Record<string, string>;
  asunto?: string;
  mensaje?: string;
  asuntoDefecto?: string;
  mensajeDefecto?: string;
  empleados?: EmpleadoCorreoNomina[];
}

export interface RespuestaCorreoNomina {
  status: 0 | 1;
  msg: string;
  email?: string;
}

/** Llamadas a la API de nómina: envío de desprendibles (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaDesprendiblesApi {
  private readonly http = inject(HttpClient);


  // Desprendibles por correo
  datosCorreo(idNomina: number): Promise<DatosCorreoNomina> {
    return firstValueFrom(
      this.http.get<DatosCorreoNomina>(`${NOMINAS}/${idNomina}/desprendibles/correo`),
    );
  }
  enviarDesprendible(
    idNomina: number,
    cuerpo: {
      fk_user: number;
      fromtype: string;
      subject: string;
      message: string;
      sendto?: string;
      sendtocc?: string;
    },
  ): Promise<RespuestaCorreoNomina> {
    return firstValueFrom(
      this.http.post<RespuestaCorreoNomina>(`${NOMINAS}/${idNomina}/desprendibles/correo`, cuerpo),
    );
  }
}
