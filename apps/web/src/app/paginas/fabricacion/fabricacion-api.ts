import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del listado (contrato de `POST /api/web/fabricacion/listas-materiales/consulta`). */
export interface ListaMaterialesFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  /** Producto a fabricar; ref y nombre null si ya no existe. */
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  /** 0 fabricación, 1 desmontaje. */
  tipo: number;
  /** 0 borrador, 1 validada, 9 cancelada. */
  estado: number;
  /** Texto decimal. */
  cantidad: string | null;
  lineas: number;
  bodega: string | null;
  /** 'YYYY-MM-DD HH:mm:ss'. */
  creado: string | null;
  validado: string | null;
  modificado: string | null;
}

/** Columnas por las que el servidor puede ordenar. */
export const ORDENABLES_LISTA_MATERIALES = [
  'id',
  'ref',
  'etiqueta',
  'producto',
  'tipo',
  'estado',
  'cantidad',
  'lineas',
  'bodega',
  'creado',
  'validado',
  'modificado',
] as const;

export type AvisoCosto =
  | 'productoNoEncontrado'
  | 'sublistaNoEncontrada'
  | 'sublistaCiclica'
  | 'sinUnidad'
  | 'unidadNoEsDeTiempo'
  | 'puestoNoEncontrado'
  | 'eficienciaCero';

/** Línea de la ficha (producto o servicio). Cantidades y montos: texto decimal. */
export interface LineaListaMateriales {
  id: number;
  posicion: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  cantidad: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  eficiencia: string;
  idUnidad: number | null;
  unidad: string | null;
  idSublista: number | null;
  refSublista: string | null;
  idPuesto: number | null;
  puesto: string | null;
  costoUnitario: string;
  origenCosto: 'precioCosto' | 'pmp' | 'proveedor' | 'sinCosto';
  costoTotal: string;
  calculo: 'producto' | 'sublista' | 'puesto' | 'duracion' | 'cantidad';
  horas: string | null;
  costoSublista: string | null;
  avisos: AvisoCosto[];
}

/** Ficha (contrato de `GET /api/web/fabricacion/listas-materiales/:id`). */
export interface FichaListaMateriales {
  id: number;
  ref: string;
  etiqueta: string | null;
  tipo: number;
  estado: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  cantidad: string;
  eficiencia: string | null;
  idBodega: number | null;
  bodega: string | null;
  creado: string | null;
  validado: string | null;
  creadoPor: string | null;
  validadoPor: string | null;
  productos: LineaListaMateriales[];
  servicios: LineaListaMateriales[];
  costo: {
    total: string;
    unitario: string;
    decimalesTotal: number;
    decimalesUnitario: number;
    puestosActivos: boolean;
  };
}

const BASE = '/api/web/fabricacion/listas-materiales';

@Injectable({ providedIn: 'root' })
export class FabricacionApi {
  private readonly http = inject(HttpClient);

  listas(c: ConsultaServidor): Promise<{ filas: ListaMaterialesFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ListaMaterialesFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  lista(id: number): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.get<FichaListaMateriales>(`${BASE}/${id}`));
  }
}
