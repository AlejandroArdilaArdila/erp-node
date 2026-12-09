import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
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

/** Cuerpo de `POST /api/web/informes/pdf`: lo que muestra la grilla, ya formateado. */
export interface CuerpoPdfInforme {
  nombre: string;
  titulo: string;
  subtitulo?: string;
  condiciones: string[];
  columnas: Array<{ titulo: string; alinea: 'izquierda' | 'derecha' | 'centro'; ancho: number }>;
  filas: string[][];
  totales: Array<{ titulo: string; valor: string }>;
  totalFilas: number;
}

/** Filas como máximo en el PDF (las mismas que acepta la API). */
export const MAX_FILAS_PDF = 5000;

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

  /**
   * PDF de la grilla (`POST /api/web/informes/pdf`). Con error, el cuerpo llega como Blob: se lee
   * el JSON para que el mensaje del servidor llegue a mensajeDeError.
   */
  async pdf(cuerpo: CuerpoPdfInforme): Promise<Blob> {
    try {
      return await firstValueFrom(
        this.http.post('/api/web/informes/pdf', cuerpo, { responseType: 'blob' }),
      );
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
        let error: unknown = null;
        try {
          error = JSON.parse(await e.error.text());
        } catch {
          // sin JSON: mensaje genérico
        }
        throw new HttpErrorResponse({ error, status: e.status, url: e.url ?? undefined });
      }
      throw e;
    }
  }

  post<T>(ruta: string, cuerpo: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(ruta, cuerpo));
  }
}
