import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del plan de cuentas (`POST /api/web/contabilidad/puc/consulta`). */
export interface CuentaPucFila {
  id: number;
  codigo: string;
  nombre: string;
  codigoPadre: string | null;
  padre: string | null;
  grupo: string | null;
  tipo: string | null;
  /** Porcentaje (2.5 = 2,5 %). */
  porcentaje: string;
  /** UVT. */
  base: number;
  clasificacion: string | null;
  manejaTercero: boolean;
  oculta: boolean;
  activa: boolean;
}

export interface CuentaPuc extends CuentaPucFila {
  idTipo: number | null;
  idGrupo: number | null;
  idClasificacion: number | null;
  impuesto: number | null;
  idTercero: number | null;
  nombreTercero: string | null;
  conceptoAutorretencion: number | null;
  inflacion: boolean;
  monedaExtranjera: boolean;
  usos?: Array<{ donde: string; cantidad: number }>;
}

export interface CatalogosPuc {
  tipos: Array<{ id: number; nombre: string }>;
  grupos: Array<{ id: number; nombre: string }>;
  clasificaciones: Array<{ id: number; nombre: string }>;
}

export interface TerceroPuc {
  id: number;
  nombre: string;
  nit: string | null;
}

export const ORDENABLES_PUC = [
  'codigo',
  'nombre',
  'padre',
  'grupo',
  'tipo',
  'porcentaje',
  'base',
  'clasificacion',
  'nivel',
  'manejaTercero',
  'oculta',
  'activa',
];

export const IMPUESTOS_PUC = [
  { valor: 1, texto: 'No aplica' },
  { valor: 2, texto: 'Cuenta exenta' },
  { valor: 3, texto: 'Aplica' },
];
export const CONCEPTOS_AUTORRETENCION = [
  { valor: 1, texto: 'Fuente/Renta' },
  { valor: 2, texto: 'ICA' },
  { valor: 3, texto: 'Especial' },
];

const BASE = '/api/web/contabilidad/puc';

@Injectable({ providedIn: 'root' })
export class PucApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: CuentaPucFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: CuentaPucFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  catalogos(): Promise<CatalogosPuc> {
    return firstValueFrom(this.http.get<CatalogosPuc>(`${BASE}/catalogos`));
  }

  ficha(id: number): Promise<CuentaPuc> {
    return firstValueFrom(this.http.get<CuentaPuc>(`${BASE}/${id}`));
  }

  padre(codigo: string): Promise<{ codigo: string; nombre: string | null } | null> {
    return firstValueFrom(
      this.http.get<{ codigo: string; nombre: string | null } | null>(`${BASE}/padre`, {
        params: { codigo },
      }),
    );
  }

  terceros(q: string): Promise<TerceroPuc[]> {
    return firstValueFrom(
      this.http.get<TerceroPuc[]>(`${BASE}/terceros`, { params: { q } }),
    );
  }

  guardar(id: number | null, datos: Record<string, unknown>): Promise<CuentaPuc> {
    return firstValueFrom(
      id === null
        ? this.http.post<CuentaPuc>(BASE, datos)
        : this.http.put<CuentaPuc>(`${BASE}/${id}`, datos),
    );
  }

  estado(id: number, activa: boolean): Promise<CuentaPuc> {
    return firstValueFrom(this.http.put<CuentaPuc>(`${BASE}/${id}/estado`, { activa }));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
  }
}
