import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import type { RespuestaInforme } from './informes-def';

interface Opcion {
  id: number;
  texto: string;
}

/** `GET /api/web/informes/opciones`. */
export interface OpcionesInformes {
  usuarios: Opcion[];
  categoriasProducto: Opcion[];
  categoriasProveedor: Opcion[];
  centrosCosto: Opcion[];
  centroCostoActivo: boolean;
}

/**
 * Acceso genérico a `/api/web/informes/*` (cada informe define sus rutas). Las consultas son
 * `POST` con la grilla (`desde`, `cantidad`, `orden`, `filtros`) y los `parametros` del informe.
 */
@Injectable({ providedIn: 'root' })
export class InformesApi {
  private readonly http = inject(HttpClient);

  consultar(
    ruta: string,
    q: ConsultaServidor,
    parametros: Record<string, unknown> | null,
  ): Promise<RespuestaInforme> {
    return firstValueFrom(
      this.http.post<RespuestaInforme>(ruta, parametros ? { ...q, parametros } : q),
    );
  }

  get<T>(ruta: string, query?: Record<string, string | number | boolean | null | undefined>) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== null && v !== undefined && v !== '') params = params.set(k, String(v));
    }
    return firstValueFrom(this.http.get<T>(ruta, { params }));
  }

  private opcionesComunes: Promise<OpcionesInformes> | null = null;

  /** Usuarios, categorías y centros de costo (una vez por sesión de la página). */
  opciones(): Promise<OpcionesInformes> {
    this.opcionesComunes ??= this.get<OpcionesInformes>('/api/web/informes/opciones').catch((e) => {
      this.opcionesComunes = null;
      throw e;
    });
    return this.opcionesComunes;
  }

  post<T>(ruta: string, cuerpo: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(ruta, cuerpo));
  }
}
