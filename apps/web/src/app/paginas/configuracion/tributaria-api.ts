import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Uvt {
  id: number;
  anio: number;
  valor: number;
}
export interface Smmlv {
  id: number;
  anio: number;
  smmlv: number;
  auxilioTransporte: number;
  total: number;
}
export interface Ciiu {
  id: number;
  codigo: string;
  descripcion: string;
  agrupacion: number | null;
}
export interface ActividadIca {
  id: number;
  actividad: string;
  agrupacion: number;
  tarifa: string;
  baseImponible: string;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
}
export interface ConceptoRetencion {
  id: number;
  concepto: string;
  baseUvt: number;
  basePesos: number;
  porcentaje: string;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
  tipo: number;
  anio: number | null;
}
export interface ReteicaCiudad {
  id: number;
  idCiudad: number;
  ciudad: string;
  agrupacion: number;
  actividad: string;
  tarifa: string;
  baseUvt: string | null;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
}

/** `GET /api/web/contabilidad/tributaria` (y la respuesta de cada escritura). */
export interface PantallaTributaria {
  periodicidad: { iva: string; ica: string };
  anioActual: number;
  uvtActual: number;
  uvt: Uvt[];
  smmlv: Smmlv[];
  ciiu: Ciiu[];
  ica: ActividadIca[];
  retenciones: ConceptoRetencion[];
  reteica: ReteicaCiudad[];
}

export type SeccionTributaria = 'uvt' | 'smmlv' | 'ciiu' | 'ica' | 'retenciones' | 'reteica';

const BASE = '/api/web/contabilidad/tributaria';

@Injectable({ providedIn: 'root' })
export class TributariaApi {
  private readonly http = inject(HttpClient);

  pantalla(): Promise<PantallaTributaria> {
    return firstValueFrom(this.http.get<PantallaTributaria>(BASE));
  }

  periodicidad(iva: string, ica: string): Promise<PantallaTributaria> {
    return firstValueFrom(this.http.put<PantallaTributaria>(`${BASE}/periodicidad`, { iva, ica }));
  }

  guardar(
    seccion: SeccionTributaria,
    id: number | null,
    datos: Record<string, unknown>,
  ): Promise<PantallaTributaria> {
    return firstValueFrom(
      id === null
        ? this.http.post<PantallaTributaria>(`${BASE}/${seccion}`, datos)
        : this.http.put<PantallaTributaria>(`${BASE}/${seccion}/${id}`, datos),
    );
  }

  borrar(seccion: SeccionTributaria, id: number): Promise<PantallaTributaria> {
    return firstValueFrom(this.http.delete<PantallaTributaria>(`${BASE}/${seccion}/${id}`));
  }

  cuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string }>>(`${BASE}/cuentas`, {
        params: { q },
      }),
    );
  }

  ciudades(q: string): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${BASE}/ciudades`, { params: { q } }),
    );
  }
}
