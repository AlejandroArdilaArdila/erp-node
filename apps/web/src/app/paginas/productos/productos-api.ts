import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del listado (contrato de `POST /api/web/productos/consulta`). Montos: texto decimal. */
export interface ProductoFila {
  id: number;
  ref: string;
  nombre: string | null;
  codigoBarras: string | null;
  categorias: string | null;
  /** Categorías de proveedor ("LIC · Licores, Aseo"). */
  categoriasProveedor: string | null;
  precioVenta: string;
  precioSinIva: string;
  iva: string;
  plantilla: string | null;
  costo: string | null;
  stock: string;
  stockAlerta: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  enVenta: boolean;
  enCompra: boolean;
  publicado: boolean;
  ecommerce: boolean;
  /** 'YYYY-MM-DD HH:mm:ss'. */
  creado: string | null;
  modificado: string | null;
}

/** Columnas por las que el servidor puede ordenar. */
export const ORDENABLES_PRODUCTO = [
  'id',
  'ref',
  'nombre',
  'codigoBarras',
  'categorias',
  'categoriasProveedor',
  'precioVenta',
  'precioSinIva',
  'iva',
  'plantilla',
  'costo',
  'stock',
  'stockAlerta',
  'tipo',
  'enVenta',
  'enCompra',
  'publicado',
  'ecommerce',
  'creado',
  'modificado',
] as const;

/** Campos que se editan en la ficha (contrato de `PUT /api/web/productos/:id`). */
export interface DatosProducto {
  ref: string;
  nombre: string;
  descripcion: string | null;
  /** 0 producto, 1 servicio. */
  tipo: 0 | 1;
  /**
   * Duración del servicio: número + unidad ('8h', '30mn', '2d'); null sin duración. Sin enviarla se
   * conserva la que tiene. Solo servicios.
   */
  duracion?: string | null;
  enVenta: boolean;
  enCompra: boolean;
  url: string | null;
  idPlantilla: number;
  codigosBarras: string[];
  idsCategorias: number[];
  /** Categorías de proveedor (las "líneas"); null al guardar: se conservan las que tiene. */
  idsCategoriasProveedor: number[] | null;
  idBodega: number | null;
  stockAlerta: string | null;
  stockDeseado: string | null;
  publicado: boolean;
  ecommerce: boolean;
  ventaGramos: boolean;
  ventaPrecio: boolean;
  ventaCantidad: boolean;
  productoPuntos: boolean;
  cantidadPuntos: number | null;
  descuentoGlobal: string;
  aplicaFlete: boolean;
  consignacion: boolean;
  retiro: boolean;
  resumenCierreCaja: boolean;
}

/** Datos ya llenos al abrir la ficha de un producto nuevo (p. ej. desde el XML de compras). */
export type InicialProducto = Partial<
  Pick<DatosProducto, 'tipo' | 'ref' | 'nombre' | 'codigosBarras' | 'enVenta' | 'enCompra'>
>;

/** Al crear, también el precio de venta con IVA y el mínimo. */
export interface ProductoNuevo extends DatosProducto {
  precioVenta: string;
  precioMinimo: string | null;
}

export interface ProductoFicha extends DatosProducto {
  id: number;
  plantilla: string | null;
  iva: string;
  precioVenta: string;
  precioSinIva: string;
  precioMinimo: string | null;
  costo: string | null;
  stock: string;
  stockPorBodega: Array<{ idBodega: number; bodega: string; cantidad: string }>;
  creado: string | null;
  modificado: string | null;
}

export interface CatalogosProducto {
  plantillas: Array<{ id: number; texto: string; iva: string }>;
  categorias: CategoriaCatalogo[];
  categoriasProveedor: CategoriaCatalogo[];
  bodegas: Array<{ id: number; texto: string }>;
}

export interface CategoriaCatalogo {
  id: number;
  texto: string;
  idPadre: number | null;
  /** Código rápido. */
  codigo: string | null;
}

export interface DatosPrecios {
  precioVenta: string;
  precioSinIva: string;
  precioMinimo: string | null;
  iva: string;
  precioCompra: string | null;
  compraDeProveedor: boolean;
  margen: string | null;
  margenMaximo: string | null;
  tipoMargen: 'utilidad' | 'rentabilidad';
  redondeoMargen: string | null;
  editable: boolean;
  noSoportado: string | null;
  total: number;
  historial: Array<{
    id: number;
    fecha: string;
    precioVenta: string;
    precioSinIva: string;
    precioMinimo: string | null;
    iva: string;
    nivel: number;
    autor: string | null;
  }>;
}

const BASE = '/api/web/productos';

@Injectable({ providedIn: 'root' })
export class ProductosApi {
  private readonly http = inject(HttpClient);

  consultar(consulta: ConsultaServidor): Promise<{ filas: ProductoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ProductoFila[]; total: number }>(
        '/api/web/productos/consulta',
        consulta,
      ),
    );
  }

  catalogos(): Promise<CatalogosProducto> {
    return firstValueFrom(this.http.get<CatalogosProducto>(`${BASE}/catalogos`));
  }

  ficha(id: number): Promise<ProductoFicha> {
    return firstValueFrom(this.http.get<ProductoFicha>(`${BASE}/${id}`));
  }

  crear(datos: ProductoNuevo): Promise<ProductoFicha> {
    return firstValueFrom(this.http.post<ProductoFicha>(BASE, datos));
  }

  actualizar(id: number, datos: DatosProducto): Promise<ProductoFicha> {
    return firstValueFrom(this.http.put<ProductoFicha>(`${BASE}/${id}`, datos));
  }

  eliminable(id: number): Promise<{ eliminable: boolean; motivos: string[] }> {
    return firstValueFrom(
      this.http.get<{ eliminable: boolean; motivos: string[] }>(`${BASE}/${id}/eliminable`),
    );
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
  }

  precios(id: number, desde = 0, cantidad = 25): Promise<DatosPrecios> {
    return firstValueFrom(
      this.http.get<DatosPrecios>(`${BASE}/${id}/precios`, {
        params: { desde, cantidad },
      }),
    );
  }

  cambiarPrecio(
    id: number,
    datos: { precioVenta: string; precioMinimo: string | null; margen: string | null },
  ): Promise<ProductoFicha> {
    return firstValueFrom(this.http.put<ProductoFicha>(`${BASE}/${id}/precio`, datos));
  }
}
