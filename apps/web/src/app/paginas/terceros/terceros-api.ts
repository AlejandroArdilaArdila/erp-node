import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Contrato de `POST /api/web/terceros/consulta` (apps/api, ListadoTercerosService). Los nombres de
 * campo y operador son los de la API; validar allá cualquier cambio.
 */
export type CampoTercero =
  | 'id'
  | 'documento'
  | 'nombre'
  | 'alias'
  | 'correo'
  | 'direccion'
  | 'telefono'
  | 'ciudad'
  | 'departamento'
  | 'region'
  | 'pais'
  | 'tipoTercero'
  | 'url'
  | 'codigoCliente'
  | 'codigoProveedor'
  | 'fechaCreacion'
  | 'estado'
  | 'naturaleza';

export type Operador =
  | 'contiene'
  | 'empiezaCon'
  | 'terminaCon'
  | 'igual'
  | 'distinto'
  | 'mayor'
  | 'mayorIgual'
  | 'menor'
  | 'menorIgual';

export interface FiltroTerceros {
  campo: CampoTercero;
  operador: Operador;
  /** Se cumple si cumple alguno (OR). Fechas como `YYYY-MM-DD`. */
  valores: Array<string | number>;
}

export interface ConsultaTerceros {
  desde: number;
  cantidad: number;
  orden: { campo: Exclude<CampoTercero, 'naturaleza'>; descendente: boolean } | null;
  /** Se cumplen todos (AND). */
  filtros: FiltroTerceros[];
}

export interface TerceroFila {
  id: number;
  documento: string | null;
  nombre: string;
  alias: string | null;
  correo: string | null;
  direccion: string | null;
  telefono: string | null;
  ciudad: string | null;
  departamento: string | null;
  region: string | null;
  pais: string | null;
  tipoTercero: string | null;
  url: string | null;
  codigoCliente: string | null;
  codigoProveedor: string | null;
  /** `YYYY-MM-DD HH:mm:ss`, hora local. */
  fechaCreacion: string | null;
  estado: number;
  /** "Cliente", "Proveedor", "Cliente / Proveedor", "Prospecto" o "N/A". */
  naturaleza: string;
}

@Injectable({ providedIn: 'root' })
export class TercerosApi {
  private readonly http = inject(HttpClient);

  consultar(consulta: ConsultaTerceros): Promise<{ filas: TerceroFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: TerceroFila[]; total: number }>(
        '/api/web/terceros/consulta',
        consulta,
      ),
    );
  }
}
