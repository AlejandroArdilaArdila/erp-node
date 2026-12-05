import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

export type EstadoPromocion = 'edicion' | 'activa' | 'suspendida' | 'expirada';

/** Fila de `POST /api/web/promociones/consulta`. */
export interface PromocionFila {
  id: number;
  codigo: string | null;
  descripcion: string | null;
  tipo: number;
  prioridad: number;
  /** 'Y-m-d H:i'. */
  inicio: string | null;
  fin: string | null;
  clientes: number;
  proveedores: number;
  productos: number;
  productosDescuento: number;
  estado: EstadoPromocion;
  compradores: number;
}

export interface VentasEnPromocion {
  unidades: string;
  totalSinImpuestos: string;
  facturas: number;
  regaladas: string;
  precioPromedio: string;
  utilidad: string;
}

export interface ElementoPromocion {
  id: number;
  nombre: string | null;
  documento?: string | null;
}

export interface FichaPromocion extends PromocionFila {
  tipoDescuento: number | null;
  descuento: string | null;
  cantidadCompra: number | null;
  almacenes: number;
  valorMinimoCompra: string | null;
  cantidadMinimaProductos: number | null;
  cantidadMaximaProductos: number | null;
  soloPromocion: boolean;
  todosLosPrecios: boolean;
  nivelesPrecio: number[];
  descuentoNoSumaMinimo: boolean;
  validarCosto: boolean;
  descuentoConIva: boolean;
  mensajeTirilla: string | null;
  almacenesElegidos: ElementoPromocion[];
  clientesElegidos: ElementoPromocion[];
  categoriasClientes: ElementoPromocion[];
  proveedoresElegidos: ElementoPromocion[];
  categoriasProveedores: ElementoPromocion[];
  lineas: Array<{
    idProducto: number;
    ref: string | null;
    nombre: string | null;
    precio: string;
    iva: string;
    costo: string;
    cantidadCompra: number | null;
    cantidadRegalo: number | null;
    cantidadMaximaRegalo: number | null;
    descuento: string | null;
    regalos: Array<{
      idProducto: number;
      ref: string | null;
      nombre: string | null;
      cantidad: number;
      regaladas: string;
    }>;
    ventas: VentasEnPromocion;
  }>;
  lineasDescuento: Array<{
    idProducto: number;
    ref: string | null;
    nombre: string | null;
    precio: string;
    costo: string;
    tipoDescuento: number | null;
    descuento: string | null;
    cantidadMinima: string | null;
    cantidadMaxima: string | null;
    aplicaPack: boolean;
    ventas: VentasEnPromocion;
  }>;
}

export interface CompraPromocion {
  idFactura: number;
  factura: string;
  fecha: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  cantidad: string;
  totalSinImpuestos: string;
  total: string;
}

export interface AuditoriaPromocion {
  promocion: Array<{
    grupo: number;
    fecha: string;
    usuario: string;
    accion: string;
    campo: string;
    antes: string;
    despues: string;
  }>;
  terceros: Array<{
    id: number;
    fecha: string | null;
    usuario: string | null;
    tipo: string;
    nombre: string | null;
    documento: string | null;
    accion: string;
    detalle: string | null;
  }>;
  productos: Array<{
    id: number;
    fecha: string | null;
    usuario: string | null;
    ref: string | null;
    producto: string | null;
    accion: string;
    campo: string | null;
    antes: string | null;
    despues: string | null;
  }>;
}

/** Textos de integros (list.js y la auditoría de la promoción). */
export const TIPOS_PROMOCION: Record<number, string> = {
  1: 'Comercial',
  2: 'Siguiente unidad',
  3: 'Compra X lleva Y',
  4: 'Compra X lleva Y con descuento',
};
export const CLIENTES_PROMOCION: Record<number, string> = {
  1: 'Todos los clientes',
  2: 'Categorías de clientes',
  3: 'Clientes elegidos',
  4: 'Clientes con fidelización',
};
export const PROVEEDORES_PROMOCION: Record<number, string> = {
  1: 'Todos los proveedores',
  2: 'Categorías de proveedores',
  3: 'Proveedores elegidos',
};
export const TIPOS_DESCUENTO: Record<number, string> = {
  1: 'Porcentaje',
  2: 'En especie',
  3: 'Monto fijo',
  4: 'Monto variable (por producto)',
};
export const ESTADOS_PROMOCION: Record<EstadoPromocion, string> = {
  edicion: 'En edición',
  activa: 'Activa',
  suspendida: 'Suspendida',
  expirada: 'Expirada',
};

/** Campos que la grilla puede ordenar (los del servidor). */
export const ORDENABLES_PROMOCION = [
  'id',
  'codigo',
  'descripcion',
  'tipo',
  'prioridad',
  'inicio',
  'fin',
  'clientes',
  'proveedores',
  'productos',
  'estado',
];

/** Cuerpo de crear / editar (paso 1: parámetros). */
export interface DatosPromocion {
  descripcion: string;
  tipo: number;
  prioridad: number;
  /** 'YYYY-MM-DD HH:mm'. */
  inicio: string;
  fin: string;
  aplicaA: number;
  proveedores: number;
  /** Tipo 1: 1 porcentaje, 3 monto fijo, 4 monto variable. Tipo 4: 1 porcentaje, 3 monto. */
  tipoDescuento: number | null;
  /** Texto decimal con punto. */
  descuento: string | null;
  cantidadCompra: number | null;
  valorMinimoCompra: string | null;
  cantidadMinimaProductos: number | null;
  cantidadMaximaProductos: number | null;
  soloPromocion: boolean;
  descuentoNoSumaMinimo: boolean;
  validarCosto: boolean;
  descuentoConIva: boolean;
  nivelesPrecio: number[];
  mensajeTirilla: string | null;
  /** Sucursales elegidas; vacío = todos los almacenes. */
  almacenes: number[];
}

export interface OpcionesFormularioPromocion {
  nivelesPrecio: number[];
  almacenes: {
    activo: boolean;
    puedeElegir: boolean;
    sucursales: Array<{ id: number; nombre: string }>;
    propia: { id: number; nombre: string } | null;
  };
  siguienteCodigo: string | null;
}

export interface PromocionGuardada {
  id: number;
  sinCambios?: boolean;
  cambios: number;
}

/** Producto encontrado para agregar (`GET :id/productos/buscar`). */
export interface ProductoBuscado {
  idProducto: number;
  ref: string;
  nombre: string;
  precio: string;
  enPaso4: boolean;
  enPaso5: boolean;
}

/** Respuesta de los cambios de productos: cuántos cambiaron y lo que no se hizo. */
export type CualTerceros = 'clientes' | 'proveedores';

export interface TerceroPromocion {
  id: number;
  nombre: string;
  documento: string | null;
  ciudad: string | null;
  elegido: boolean;
}

export interface CategoriaPromocion {
  id: number;
  nombre: string;
  elegida: boolean;
}

export interface ResultadoTerceros {
  cambios: number;
  /** Productos del paso 4 retirados por quitar a su único proveedor elegido. */
  productosRetirados: number;
}

export interface ResultadoProductos {
  cambios: number;
  avisos: string[];
}

export type CampoProductoPromocion =
  'cantidadCompra' | 'cantidadRegalo' | 'cantidadMaximaRegalo' | 'descuento';

/** Cuerpo de `POST :id/descuentos` (paso 5). Texto vacío o null = no cambia. */
export interface CambioPaso5 {
  accion: 'seleccionar' | 'quitar' | 'aplicar' | 'limpiarDescuento';
  ids: number[];
  descuento?: string | null;
  cantidadMaxima?: string | null;
  cantidadMinima?: string | null;
  aplicaPack?: boolean | null;
}

const BASE = '/api/web/promociones';

@Injectable({ providedIn: 'root' })
export class PromocionesApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: PromocionFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: PromocionFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  ficha(id: number): Promise<FichaPromocion> {
    return firstValueFrom(this.http.get<FichaPromocion>(`${BASE}/${id}`));
  }

  compras(id: number): Promise<{ compras: CompraPromocion[]; completo: boolean }> {
    return firstValueFrom(
      this.http.get<{ compras: CompraPromocion[]; completo: boolean }>(`${BASE}/${id}/compras`),
    );
  }

  auditoria(id: number): Promise<AuditoriaPromocion> {
    return firstValueFrom(this.http.get<AuditoriaPromocion>(`${BASE}/${id}/auditoria`));
  }

  /** Lanzar: 409 { error, detalles? } si no se puede (detalles = productos afectados). */
  lanzar(id: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${BASE}/${id}/lanzar`, {}));
  }

  suspender(id: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${BASE}/${id}/suspender`, {}));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
  }

  opciones(): Promise<OpcionesFormularioPromocion> {
    return firstValueFrom(
      this.http.get<OpcionesFormularioPromocion>(`${BASE}/formulario/opciones`),
    );
  }

  crear(datos: DatosPromocion): Promise<PromocionGuardada> {
    return firstValueFrom(this.http.post<PromocionGuardada>(BASE, datos));
  }

  editar(id: number, datos: DatosPromocion): Promise<PromocionGuardada> {
    return firstValueFrom(this.http.put<PromocionGuardada>(`${BASE}/${id}`, datos));
  }

  buscarProductos(id: number, q: string): Promise<ProductoBuscado[]> {
    return firstValueFrom(
      this.http.get<ProductoBuscado[]>(`${BASE}/${id}/productos/buscar`, { params: { q } }),
    );
  }

  agregarProductos(id: number, ids: number[]): Promise<ResultadoProductos> {
    return firstValueFrom(this.http.post<ResultadoProductos>(`${BASE}/${id}/productos`, { ids }));
  }

  quitarProductos(id: number, ids: number[]): Promise<ResultadoProductos> {
    return firstValueFrom(
      this.http.post<ResultadoProductos>(`${BASE}/${id}/productos/quitar`, { ids }),
    );
  }

  actualizarProducto(
    id: number,
    idProducto: number,
    campo: CampoProductoPromocion,
    valor: string | null,
  ): Promise<ResultadoProductos> {
    return firstValueFrom(
      this.http.patch<ResultadoProductos>(`${BASE}/${id}/productos/${idProducto}`, {
        campo,
        valor,
      }),
    );
  }

  regalo(
    id: number,
    idProducto: number,
    cambio: { accion: 'agregar' | 'quitar' | 'cantidad'; idRegalo: number; cantidad?: number },
  ): Promise<ResultadoProductos> {
    return firstValueFrom(
      this.http.post<ResultadoProductos>(`${BASE}/${id}/productos/${idProducto}/regalos`, cambio),
    );
  }

  paso5(id: number, cambio: CambioPaso5): Promise<ResultadoProductos> {
    return firstValueFrom(this.http.post<ResultadoProductos>(`${BASE}/${id}/descuentos`, cambio));
  }

  /** Copia con otras fechas ('Y-m-d H:i'): nueva promoción en edición. */
  duplicar(
    id: number,
    fechas: { inicio: string; fin: string },
  ): Promise<{ id: number; cambios: number; codigo: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; cambios: number; codigo: string }>(
        `${BASE}/${id}/duplicar`,
        fechas,
      ),
    );
  }

  /** Pasos 2 y 3: terceros que coinciden con la búsqueda (los elegidos primero). */
  buscarTerceros(
    id: number,
    cual: CualTerceros,
    q: string,
    soloElegidos: boolean,
  ): Promise<{ terceros: TerceroPromocion[]; total: number }> {
    return firstValueFrom(
      this.http.get<{ terceros: TerceroPromocion[]; total: number }>(
        `${BASE}/${id}/terceros/${cual}`,
        { params: { q, elegidos: soloElegidos ? '1' : '0' } },
      ),
    );
  }

  /** Agregar o quitar terceros: unos ids o todos los de una búsqueda. */
  cambiarTerceros(
    id: number,
    cual: CualTerceros,
    cambio: { accion: 'agregar' | 'quitar'; ids?: number[]; busqueda?: string },
  ): Promise<ResultadoTerceros> {
    return firstValueFrom(
      this.http.post<ResultadoTerceros>(`${BASE}/${id}/terceros/${cual}`, cambio),
    );
  }

  categoriasPromocion(id: number, cual: CualTerceros): Promise<CategoriaPromocion[]> {
    return firstValueFrom(this.http.get<CategoriaPromocion[]>(`${BASE}/${id}/categorias/${cual}`));
  }

  cambiarCategorias(
    id: number,
    cual: CualTerceros,
    cambio: { accion: 'agregar' | 'quitar'; ids: number[] },
  ): Promise<ResultadoTerceros> {
    return firstValueFrom(
      this.http.post<ResultadoTerceros>(`${BASE}/${id}/categorias/${cual}`, cambio),
    );
  }
}

/** Productos afectados que manda la API cuando no se puede lanzar (409 { detalles }). */
export function detallesDeError(e: unknown): string[] {
  const cuerpo = (e as { error?: { detalles?: unknown } } | null)?.error;
  return Array.isArray(cuerpo?.detalles) ? cuerpo.detalles.map((x) => String(x)) : [];
}
