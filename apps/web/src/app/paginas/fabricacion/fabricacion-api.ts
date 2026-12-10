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

// ── Puestos de trabajo (fase 3) ───────────────────────────────────────────────────────────

/** Tipo de puesto (llx_workstation_workstation.type). */
export type TipoPuesto = 'HUMAN' | 'MACHINE' | 'BOTH';

/** Fila del listado (contrato de `POST /api/web/fabricacion/puestos-trabajo/consulta`). */
export interface PuestoTrabajoFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  /** 'HUMAN', 'MACHINE', 'BOTH' (o lo que haya en la base). */
  tipo: string | null;
  operarios: number | null;
  /** Tarifas por hora estimadas, texto decimal. */
  tarifaOperario: string | null;
  tarifaMaquina: string | null;
  /** Nombres de los grupos de usuarios, separados por coma. */
  grupos: string | null;
  /** 1 activo, 0 inactivo. */
  estado: number;
  creado: string | null;
  modificado: string | null;
}

/** Columnas por las que el servidor puede ordenar. */
export const ORDENABLES_PUESTO_TRABAJO = [
  'id',
  'ref',
  'etiqueta',
  'tipo',
  'operarios',
  'tarifaOperario',
  'tarifaMaquina',
  'grupos',
  'estado',
  'creado',
  'modificado',
] as const;

/** Grupo o recurso del puesto; `nombre` null si ya no existe. */
export interface ElementoPuesto {
  id: number;
  nombre: string | null;
}

/** Ficha (contrato de `GET /api/web/fabricacion/puestos-trabajo/:id`). */
export interface FichaPuestoTrabajo extends Omit<PuestoTrabajoFila, 'grupos'> {
  creadoPor: string | null;
  modificadoPor: string | null;
  grupos: ElementoPuesto[];
  recursos: ElementoPuesto[];
}

/** Datos para crear o editar. Tarifas: texto decimal con punto, o null. */
export interface DatosPuesto {
  ref: string;
  etiqueta: string;
  tipo: TipoPuesto;
  operarios: number | null;
  tarifaOperario: string | null;
  tarifaMaquina: string | null;
  grupos: number[];
  recursos: number[];
}

export interface OpcionesPuestoTrabajo {
  grupos: Array<{ id: number; nombre: string }>;
  recursos: Array<{ id: number; nombre: string }>;
  /** Ref que tomaría uno nuevo; null si hay que escribirla. */
  siguienteRef: string | null;
}

const PUESTOS = '/api/web/fabricacion/puestos-trabajo';

@Injectable({ providedIn: 'root' })
export class PuestosTrabajoApi {
  private readonly http = inject(HttpClient);

  puestos(c: ConsultaServidor): Promise<{ filas: PuestoTrabajoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: PuestoTrabajoFila[]; total: number }>(`${PUESTOS}/consulta`, c),
    );
  }

  puesto(id: number): Promise<FichaPuestoTrabajo> {
    return firstValueFrom(this.http.get<FichaPuestoTrabajo>(`${PUESTOS}/${id}`));
  }

  opciones(): Promise<OpcionesPuestoTrabajo> {
    return firstValueFrom(this.http.get<OpcionesPuestoTrabajo>(`${PUESTOS}/opciones`));
  }

  crear(d: DatosPuesto & { estado: 0 | 1 }): Promise<FichaPuestoTrabajo> {
    return firstValueFrom(this.http.post<FichaPuestoTrabajo>(PUESTOS, d));
  }

  actualizar(id: number, d: DatosPuesto): Promise<FichaPuestoTrabajo> {
    return firstValueFrom(this.http.put<FichaPuestoTrabajo>(`${PUESTOS}/${id}`, d));
  }

  cambiarEstado(id: number, activo: boolean): Promise<FichaPuestoTrabajo> {
    return firstValueFrom(
      this.http.put<FichaPuestoTrabajo>(`${PUESTOS}/${id}/estado`, { activo }),
    );
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${PUESTOS}/${id}`));
  }
}
