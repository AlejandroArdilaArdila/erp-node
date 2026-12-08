import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/precios/cambios';

/** Fila de la lista de cambios de precio (`POST /api/web/precios/cambios/consulta`). */
export interface CambioPrecioFila {
  id: number;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  /** Códigos de barras, separados por ", ". */
  codigoBarras: string | null;
  origen: string;
  idFacturaCompra: number | null;
  usuario: string | null;
  proveedor: string | null;
  compraAnterior: string | null;
  compraNueva: string;
  ventaAnterior: string | null;
  ventaNueva: string;
  minimo: string | null;
  minimoActual: string | null;
  diferencia: string;
  margen: string | null;
  iva: string;
  fecha: string | null;
  etiquetado: boolean;
  estado: number;
}

export interface ConsultaCambiosPrecio {
  filas: CambioPrecioFila[];
  total: number;
  tipoMargen: 'utilidad' | 'rentabilidad';
  noSoportado: string | null;
}

/** Columnas por las que el servidor ordena (CAMPOS_CAMBIO_PRECIO). */
export const ORDENABLES_CAMBIO_PRECIO = [
  'id',
  'ref',
  'producto',
  'origen',
  'idFacturaCompra',
  'usuario',
  'proveedor',
  'compraAnterior',
  'compraNueva',
  'ventaAnterior',
  'ventaNueva',
  'minimo',
  'diferencia',
  'margen',
  'fecha',
  'etiquetado',
] as const;

@Injectable({ providedIn: 'root' })
export class PreciosApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<ConsultaCambiosPrecio> {
    return firstValueFrom(this.http.post<ConsultaCambiosPrecio>(`${BASE}/consulta`, c));
  }

  confirmar(
    id: number,
    c: { precioVenta?: string; precioMinimo?: string },
  ): Promise<{ id: number; precio: string; minimo: string; cambio: boolean }> {
    return firstValueFrom(
      this.http.post<{ id: number; precio: string; minimo: string; cambio: boolean }>(
        `${BASE}/${id}/confirmar`,
        c,
      ),
    );
  }

  descartar(id: number): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${BASE}/${id}/descartar`, {}));
  }

  etiquetado(id: number, etiquetado: boolean): Promise<{ id: number; etiquetado: boolean }> {
    return firstValueFrom(
      this.http.post<{ id: number; etiquetado: boolean }>(`${BASE}/${id}/etiquetado`, {
        etiquetado,
      }),
    );
  }
}
