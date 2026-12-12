import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Columna guardada: el orden del arreglo es el orden en pantalla. */
export interface ColumnaGuardada {
  campo: string;
  visible: boolean;
  ancho: number | null;
  fijar: 'izquierda' | 'derecha' | null;
}

export interface ConfigGrilla {
  columnas: ColumnaGuardada[];
  tamanoPagina: number | null;
  /** ¿Ver los indicadores (KPI) del listado? null o ausente = sí. */
  indicadores?: boolean | null;
}

export interface VistaConfigGrilla {
  predeterminada: ConfigGrilla | null;
  usuario: ConfigGrilla | null;
  puedeAdministrar: boolean;
}

/** Configuración de grillas (contrato de /api/web/grillas/:clave). */
@Injectable({ providedIn: 'root' })
export class GrillasApi {
  private readonly http = inject(HttpClient);
  private readonly base = (clave: string) => `/api/web/grillas/${encodeURIComponent(clave)}`;

  leer(clave: string): Promise<VistaConfigGrilla> {
    return firstValueFrom(this.http.get<VistaConfigGrilla>(this.base(clave)));
  }

  guardarUsuario(clave: string, config: ConfigGrilla): Promise<VistaConfigGrilla> {
    return firstValueFrom(this.http.put<VistaConfigGrilla>(`${this.base(clave)}/usuario`, config));
  }

  borrarUsuario(clave: string): Promise<VistaConfigGrilla> {
    return firstValueFrom(this.http.delete<VistaConfigGrilla>(`${this.base(clave)}/usuario`));
  }

  guardarPredeterminada(clave: string, config: ConfigGrilla): Promise<VistaConfigGrilla> {
    return firstValueFrom(
      this.http.put<VistaConfigGrilla>(`${this.base(clave)}/predeterminada`, config),
    );
  }

  borrarPredeterminada(clave: string): Promise<VistaConfigGrilla> {
    return firstValueFrom(
      this.http.delete<VistaConfigGrilla>(`${this.base(clave)}/predeterminada`),
    );
  }
}
