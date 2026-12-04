import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ClaveTipoCategoria =
  'producto' | 'proveedor' | 'cliente' | 'contacto' | 'cuenta' | 'usuario' | 'bodega';

/** `GET /api/web/categorias/tipos`. */
export interface TipoCategoria {
  clave: ClaveTipoCategoria;
  titulo: string;
  icono: string;
  total: number;
  verElementos: boolean;
  vincular: boolean;
}

/** Campos que se editan (contrato de `PUT /api/web/categorias/:id`). */
export interface DatosCategoria {
  nombre: string;
  /** Código rápido: 1 a 7 letras o números en mayúsculas, único por tipo; null si no tiene. */
  codigo: string | null;
  descripcion: string | null;
  /** Hexadecimal sin '#' o null. */
  color: string | null;
  idPadre: number | null;
  visible: boolean;
  posicion: number;
}

/** Fila de `GET /api/web/categorias?tipo=` (lista plana; el árbol se arma con idPadre). */
export interface Categoria extends DatosCategoria {
  id: number;
  tipo: ClaveTipoCategoria;
  /** Elementos vinculados directamente. */
  total: number;
  creado: string | null;
  modificado: string | null;
}

export interface FichaCategoria extends Categoria {
  ruta: Array<{ id: number; nombre: string }>;
  subcategorias: number;
  verElementos: boolean;
  vincular: boolean;
}

export interface ElementoCategoria {
  id: number;
  texto: string;
  detalle: string | null;
  activo: boolean;
}

const BASE = '/api/web/categorias';

@Injectable({ providedIn: 'root' })
export class CategoriasApi {
  private readonly http = inject(HttpClient);

  tipos(): Promise<TipoCategoria[]> {
    return firstValueFrom(this.http.get<TipoCategoria[]>(`${BASE}/tipos`));
  }

  arbol(tipo: ClaveTipoCategoria): Promise<Categoria[]> {
    return firstValueFrom(this.http.get<Categoria[]>(BASE, { params: { tipo } }));
  }

  ficha(id: number): Promise<FichaCategoria> {
    return firstValueFrom(this.http.get<FichaCategoria>(`${BASE}/${id}`));
  }

  crear(datos: DatosCategoria & { tipo: ClaveTipoCategoria }): Promise<FichaCategoria> {
    return firstValueFrom(this.http.post<FichaCategoria>(BASE, datos));
  }

  actualizar(id: number, datos: DatosCategoria): Promise<FichaCategoria> {
    return firstValueFrom(this.http.put<FichaCategoria>(`${BASE}/${id}`, datos));
  }

  eliminable(
    id: number,
  ): Promise<{ eliminable: boolean; motivos: string[]; subcategorias: string[] }> {
    return firstValueFrom(
      this.http.get<{ eliminable: boolean; motivos: string[]; subcategorias: string[] }>(
        `${BASE}/${id}/eliminable`,
      ),
    );
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
  }

  elementos(
    id: number,
    consulta: { buscar: string; desde: number; cantidad: number },
  ): Promise<{ total: number; elementos: ElementoCategoria[] }> {
    return firstValueFrom(
      this.http.get<{ total: number; elementos: ElementoCategoria[] }>(`${BASE}/${id}/elementos`, {
        params: {
          buscar: consulta.buscar,
          desde: consulta.desde,
          cantidad: consulta.cantidad,
        },
      }),
    );
  }

  candidatos(id: number, buscar: string): Promise<ElementoCategoria[]> {
    return firstValueFrom(
      this.http.get<ElementoCategoria[]>(`${BASE}/${id}/candidatos`, { params: { buscar } }),
    );
  }

  agregar(id: number, ids: number[]): Promise<{ agregados: number }> {
    return firstValueFrom(
      this.http.post<{ agregados: number }>(`${BASE}/${id}/elementos`, { ids }),
    );
  }

  quitar(id: number, ids: number[]): Promise<{ quitados: number }> {
    return firstValueFrom(
      this.http.post<{ quitados: number }>(`${BASE}/${id}/elementos/quitar`, { ids }),
    );
  }
}

/** Ficha del elemento en una ventana nueva, si la aplicación web ya la tiene. */
export function urlFichaElemento(tipo: ClaveTipoCategoria, id: number): string | null {
  switch (tipo) {
    case 'producto':
      return `/v/productos/${id}`;
    case 'cliente':
    case 'proveedor':
      return `/v/terceros/${id}`;
    case 'usuario':
      return `/v/usuarios/${id}`;
    default:
      return null;
  }
}
