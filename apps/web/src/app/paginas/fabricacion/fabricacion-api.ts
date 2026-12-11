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
  descripcion: string | null;
  /** Duración estimada en segundos. */
  duracion: number | null;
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

/** Opciones del formulario de la lista y de sus líneas (`GET …/opciones`). */
export interface OpcionesListaMateriales {
  bodegas: Array<{ id: number; nombre: string; abierta: boolean }>;
  unidades: Array<{ id: number; nombre: string; tipo: string | null }>;
  /** Puestos activos; vacío si el módulo de puestos de trabajo está apagado. */
  puestos: Array<{ id: number; nombre: string }>;
  puestosActivos: boolean;
  /** false: la lista se valida en el ERP clásico (otra numeración). */
  numeracionDisponible: boolean;
}

/** Producto o servicio del buscador, con su unidad, su puesto y las listas que lo fabrican. */
export interface ProductoElegible {
  id: number;
  ref: string;
  nombre: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  idUnidad: number | null;
  idPuesto: number | null;
  listas: Array<{ id: number; ref: string; etiqueta: string | null }>;
}

/** Cabecera para crear o editar. Cantidad: texto decimal con punto. Duración en segundos. */
export interface DatosListaMateriales {
  etiqueta: string;
  tipo: 0 | 1;
  idProducto: number;
  cantidad: string;
  descripcion: string | null;
  duracion: number | null;
  idBodega: number | null;
}

export interface DatosLineaNueva {
  idProducto: number;
  idSublista: number | null;
  cantidad: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  eficiencia: string | null;
  /** Omitida: la del producto. */
  idUnidad?: number | null;
  /** Omitido: el puesto por defecto del servicio. */
  idPuesto?: number | null;
}

export interface DatosLineaEditada {
  cantidad: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  eficiencia?: string;
  idUnidad: number | null;
  idPuesto?: number | null;
  posicion: number;
}

export type AccionEstadoLista = 'validar' | 'borrador' | 'desactivar' | 'reabrir';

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

  opciones(): Promise<OpcionesListaMateriales> {
    return firstValueFrom(this.http.get<OpcionesListaMateriales>(`${BASE}/opciones`));
  }

  productos(b: {
    texto: string;
    tipo?: 0 | 1;
    fabricables?: boolean;
    idLista?: number;
  }): Promise<ProductoElegible[]> {
    return firstValueFrom(this.http.post<ProductoElegible[]>(`${BASE}/productos`, b));
  }

  crear(d: DatosListaMateriales): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.post<FichaListaMateriales>(BASE, d));
  }

  editar(id: number, d: DatosListaMateriales): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.put<FichaListaMateriales>(`${BASE}/${id}`, d));
  }

  agregarLinea(id: number, d: DatosLineaNueva): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.post<FichaListaMateriales>(`${BASE}/${id}/lineas`, d));
  }

  editarLinea(id: number, idLinea: number, d: DatosLineaEditada): Promise<FichaListaMateriales> {
    return firstValueFrom(
      this.http.put<FichaListaMateriales>(`${BASE}/${id}/lineas/${idLinea}`, d),
    );
  }

  eliminarLinea(id: number, idLinea: number): Promise<FichaListaMateriales> {
    return firstValueFrom(
      this.http.delete<FichaListaMateriales>(`${BASE}/${id}/lineas/${idLinea}`),
    );
  }

  cambiarEstado(id: number, accion: AccionEstadoLista): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.post<FichaListaMateriales>(`${BASE}/${id}/${accion}`, {}));
  }

  clonar(id: number): Promise<FichaListaMateriales> {
    return firstValueFrom(this.http.post<FichaListaMateriales>(`${BASE}/${id}/clonar`, {}));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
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

// ── Órdenes de fabricación (fase 4a: sin movimientos de stock) ──────────────────────────────

/** Fila del listado (contrato de `POST /api/web/fabricacion/ordenes/consulta`). */
export interface OrdenFabricacionFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  idLista: number | null;
  refLista: string | null;
  /** 0 fabricación, 1 desmontaje. */
  tipo: number;
  /** 0 borrador, 1 validada, 2 en curso, 3 producida, 9 cancelada. */
  estado: number;
  /** Texto decimal. */
  cantidad: string;
  bodega: string | null;
  tercero: string | null;
  proyecto: string | null;
  /** 'YYYY-MM-DD HH:mm:ss'. */
  inicio: string | null;
  fin: string | null;
  creado: string | null;
  modificado: string | null;
}

export const ORDENABLES_ORDEN_FABRICACION = [
  'id',
  'ref',
  'etiqueta',
  'producto',
  'lista',
  'tipo',
  'estado',
  'cantidad',
  'bodega',
  'tercero',
  'proyecto',
  'inicio',
  'fin',
  'creado',
  'modificado',
] as const;

/** Línea a consumir o a producir. Cantidades: texto decimal. */
export interface LineaOrden {
  id: number;
  posicion: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  servicio: boolean;
  cantidad: string;
  /** Lo ya consumido o producido en la línea. */
  hecho: string;
  cantidadCongelada: boolean;
  sinMovimientoStock: boolean;
  idBodega: number | null;
  bodega: string | null;
  idUnidad: number | null;
  unidad: string | null;
  idPuesto: number | null;
  puesto: string | null;
  origen: 'lista' | 'libre' | 'principal';
}

/** Consumo o producción registrado (solo lectura). */
export interface MovimientoOrden {
  id: number;
  rol: 'consumed' | 'produced';
  idLineaPlaneada: number | null;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  cantidad: string;
  bodega: string | null;
  lote: string | null;
  idMovimiento: number | null;
  fecha: string | null;
  usuario: string | null;
}

export interface FichaOrdenFabricacion {
  id: number;
  ref: string;
  etiqueta: string | null;
  tipo: number;
  estado: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  idLista: number | null;
  refLista: string | null;
  etiquetaLista: string | null;
  cantidad: string;
  idBodega: number | null;
  bodega: string | null;
  idTercero: number | null;
  tercero: string | null;
  idProyecto: number | null;
  proyecto: string | null;
  inicioPrevisto: string | null;
  finPrevisto: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idOrdenPadre: number | null;
  refOrdenPadre: string | null;
  creado: string | null;
  validado: string | null;
  modificado: string | null;
  creadoPor: string | null;
  validadoPor: string | null;
  modificadoPor: string | null;
  aConsumir: LineaOrden[];
  aProducir: LineaOrden[];
  movimientos: MovimientoOrden[];
  tieneMovimientos: boolean;
}

/** Lista de materiales validada que se puede usar en una orden. */
export interface ListaParaOrden {
  id: number;
  ref: string;
  etiqueta: string | null;
  estado: number;
  tipo: number;
  idProducto: number | null;
  refProducto: string | null;
  nombreProducto: string | null;
  cantidad: string | null;
  idBodega: number | null;
}

export interface OpcionesOrdenFabricacion {
  bodegas: Array<{ id: number; nombre: string; abierta: boolean }>;
  listas: ListaParaOrden[];
  proyectos: Array<{ id: number; nombre: string }>;
  proyectosActivos: boolean;
  puestos: Array<{ id: number; nombre: string }>;
  puestosActivos: boolean;
  numeracionDisponible: boolean;
}

/** Cabecera de la orden (crear y editar). */
export interface DatosOrdenFabricacion {
  idLista: number;
  cantidad: string;
  idBodega: number | null;
  etiqueta: string | null;
  idTercero: number | null;
  idProyecto: number | null;
  /** 'YYYY-MM-DD HH:mm' o null. */
  inicioPrevisto: string | null;
  finPrevisto: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
}

export interface DatosLineaOrdenNueva {
  rol: 'toconsume' | 'toproduce';
  idProducto: number;
  /** Omitida en un servicio con duración: su duración. */
  cantidad?: string;
  idBodega?: number | null;
  /** Omitido en un servicio: su puesto por defecto. */
  idPuesto?: number | null;
}

export interface DatosLineaOrdenEditada {
  cantidad?: string;
  idBodega?: number | null;
  idPuesto?: number | null;
}

export type AccionEstadoOrden = 'validar' | 'borrador' | 'cancelar' | 'reabrir';

/** Línea del panel de producción (contrato de `GET /api/web/fabricacion/ordenes/:id/produccion`). */
export interface LineaPanelProduccion {
  idLinea: number;
  idProducto: number;
  refProducto: string | null;
  nombreProducto: string | null;
  servicio: boolean;
  /** No mueve stock (servicio o "sin movimiento de stock"): sin bodega. */
  sinStock: boolean;
  /** Texto decimal. */
  cantidad: string;
  hecho: string;
  pendiente: string;
  idBodegaSugerida: number | null;
  existencias: Array<{ idBodega: number; bodega: string; cantidad: string }>;
  /** Solo a producir y con bom.read: costo unitario propuesto. */
  costoSugerido: string | null;
}

export interface PanelProduccion {
  id: number;
  ref: string;
  estado: number;
  puedeProducir: boolean;
  etiquetaSugerida: string;
  codigoSugerido: string;
  bodegas: Array<{ id: number; nombre: string }>;
  aConsumir: LineaPanelProduccion[];
  aProducir: LineaPanelProduccion[];
}

/** Cantidad a consumir o producir en una línea planeada. */
export interface ItemProduccion {
  idLinea: number;
  cantidad: string;
  idBodega: number | null;
  /** Solo producción: costo unitario. */
  precio?: string | null;
}

/** Cuerpo de `POST /api/web/fabricacion/ordenes/:id/produccion`. */
export interface DatosProducir {
  consumos: ItemProduccion[];
  producciones: ItemProduccion[];
  etiqueta?: string | null;
  codigo?: string | null;
  cerrarAutomaticamente: boolean;
}

const ORDENES = '/api/web/fabricacion/ordenes';

/** Producto o servicio para una línea libre. */
export interface ProductoOrdenElegible {
  id: number;
  ref: string;
  nombre: string | null;
  tipo: number;
  idUnidad: number | null;
  idPuesto: number | null;
}

@Injectable({ providedIn: 'root' })
export class OrdenesFabricacionApi {
  private readonly http = inject(HttpClient);

  ordenes(c: ConsultaServidor): Promise<{ filas: OrdenFabricacionFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: OrdenFabricacionFila[]; total: number }>(`${ORDENES}/consulta`, c),
    );
  }

  orden(id: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.get<FichaOrdenFabricacion>(`${ORDENES}/${id}`));
  }

  opciones(): Promise<OpcionesOrdenFabricacion> {
    return firstValueFrom(this.http.get<OpcionesOrdenFabricacion>(`${ORDENES}/opciones`));
  }

  productos(b: { texto: string; tipo?: 0 | 1 }): Promise<ProductoOrdenElegible[]> {
    return firstValueFrom(this.http.post<ProductoOrdenElegible[]>(`${ORDENES}/productos`, b));
  }

  terceros(texto: string): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.post<Array<{ id: number; nombre: string }>>(`${ORDENES}/terceros`, { texto }),
    );
  }

  crear(d: DatosOrdenFabricacion): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(ORDENES, d));
  }

  editar(id: number, d: DatosOrdenFabricacion): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.put<FichaOrdenFabricacion>(`${ORDENES}/${id}`, d));
  }

  regenerar(id: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/regenerar`, {}));
  }

  agregarLinea(id: number, d: DatosLineaOrdenNueva): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/lineas`, d));
  }

  editarLinea(
    id: number,
    idLinea: number,
    d: DatosLineaOrdenEditada,
  ): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.put<FichaOrdenFabricacion>(`${ORDENES}/${id}/lineas/${idLinea}`, d),
    );
  }

  eliminarLinea(id: number, idLinea: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.delete<FichaOrdenFabricacion>(`${ORDENES}/${id}/lineas/${idLinea}`),
    );
  }

  cambiarEstado(id: number, accion: AccionEstadoOrden): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/${accion}`, {}));
  }

  panelProduccion(id: number): Promise<PanelProduccion> {
    return firstValueFrom(this.http.get<PanelProduccion>(`${ORDENES}/${id}/produccion`));
  }

  /** Consumir y producir (mueve stock). */
  producir(id: number, d: DatosProducir): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/produccion`, d),
    );
  }

  /** Línea a consumir o a producir en una orden validada o en curso. */
  agregarLineaProduccion(id: number, d: DatosLineaOrdenNueva): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/produccion/lineas`, d),
    );
  }

  eliminarLineaProduccion(id: number, idLinea: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.delete<FichaOrdenFabricacion>(`${ORDENES}/${id}/produccion/lineas/${idLinea}`),
    );
  }

  /** Anula un consumo o una producción registrados (devuelve el stock). */
  anular(id: number, idLinea: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.delete<FichaOrdenFabricacion>(`${ORDENES}/${id}/produccion/registros/${idLinea}`),
    );
  }

  cerrar(id: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/cerrar`, {}));
  }

  /** Cancela la orden revirtiendo cada consumo y producción (devuelve el stock). */
  cancelarDevolviendo(id: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(
      this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/produccion/cancelar`, {}),
    );
  }

  clonar(id: number): Promise<FichaOrdenFabricacion> {
    return firstValueFrom(this.http.post<FichaOrdenFabricacion>(`${ORDENES}/${id}/clonar`, {}));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${ORDENES}/${id}`));
  }
}
