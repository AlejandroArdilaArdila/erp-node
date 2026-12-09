import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Estados del filtro "Mostrar" (como productos.php del ERP actual). */
export const ESTADOS_PRODUCTO_TIENDA: Record<string, string> = {
  pendientes: 'Pendiente',
  errores: 'Con error',
  sinvincular: 'Sin vincular',
  omitidos: 'Omitido',
  excluidos: 'Excluido',
  aldia: 'Al día',
};

/** Columnas que el servidor sabe ordenar. */
export const ORDENABLES_PRODUCTO_TIENDA = [
  'id',
  'ref',
  'nombre',
  'ecommerce',
  'datos',
  'fechaDatos',
  'precio',
  'fechaPrecio',
  'imagen',
  'fechaImagen',
  'stock',
  'fechaStock',
  'idTienda',
  'fechaEnvio',
  'ultimaAccion',
  'fechaError',
  'intentos',
  'excluido',
  'modificado',
] as const;

export interface ProductoTiendaFila {
  id: number;
  ref: string | null;
  nombre: string | null;
  ecommerce: boolean;
  enCola: boolean;
  datos: boolean;
  fechaDatos: string | null;
  precio: boolean;
  fechaPrecio: string | null;
  imagen: boolean;
  fechaImagen: string | null;
  stock: boolean;
  fechaStock: string | null;
  idTienda: number | null;
  fechaEnvio: string | null;
  ultimaAccion: string | null;
  error: string | null;
  tipoError: 'datos' | 'red' | null;
  fechaError: string | null;
  intentos: number;
  excluido: boolean;
}

export interface EstadoTienda {
  pendientes: number;
  datos: number;
  precio: number;
  imagen: number;
  stock: number;
  errores: number;
  red: number;
  excluidos: number;
  enTienda: number;
  publicados: number;
  sincronizacion: 'activa' | 'pausa' | 'deshabilitada';
  campos: string[];
  sitio: string | null;
  ultimaEjecucion: {
    fecha: string;
    total: number;
    creados: number;
    actualizados: number;
    retirados: number;
    errores: number;
  } | null;
}

const BASE = '/api/web/tienda-en-linea/productos';

@Injectable({ providedIn: 'root' })
export class TiendaApi {
  private readonly http = inject(HttpClient);

  estado(): Promise<EstadoTienda> {
    return firstValueFrom(this.http.get<EstadoTienda>(`${BASE}/estado`));
  }

  consultar(c: ConsultaServidor): Promise<{ filas: ProductoTiendaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ProductoTiendaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  marcarPendientes(ids: number[]): Promise<{ productos: number }> {
    return firstValueFrom(this.http.post<{ productos: number }>(`${BASE}/pendientes`, { ids }));
  }

  encolarTodos(): Promise<{ productos: number }> {
    return firstValueFrom(this.http.post<{ productos: number }>(`${BASE}/encolar-todos`, {}));
  }

  excluir(ids: number[], excluir: boolean): Promise<{ productos: number }> {
    return firstValueFrom(
      this.http.post<{ productos: number }>(`${BASE}/excluir`, { ids, excluir }),
    );
  }
}
