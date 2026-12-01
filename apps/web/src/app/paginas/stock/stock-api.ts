import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Contratos de `/api/web/stock/*`. Montos y cantidades: texto decimal. */
export interface BodegaFila {
  id: number;
  ref: string;
  descripcion: string | null;
  lugar: string | null;
  ciudad: string | null;
  padre: string | null;
  /** 0 cerrada, 1 abierta, 2 abierta solo para movimientos internos. */
  estado: number;
  productos: number;
  unidades: string;
  valorCosto: string;
  valorVenta: string;
  creada: string | null;
}

export interface MovimientoFila {
  id: number;
  fecha: string | null;
  idBodega: number;
  bodega: string | null;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  /** 0 entrada manual, 1 salida manual, 2 salida, 3 entrada. */
  tipo: number;
  cantidad: string;
  costo: string | null;
  causa: string;
  etiqueta: string | null;
  codigoInventario: string | null;
  lote: string | null;
  usuario: string | null;
  contabilizado: boolean;
  notaContable: string | null;
  origen: string | null;
  tipoOrigen: string | null;
}

export interface ExistenciaFila {
  id: number;
  idProducto: number;
  ref: string;
  producto: string | null;
  idBodega: number;
  bodega: string;
  cantidad: string;
  alerta: string | null;
  deseado: string | null;
  costoUnitario: string;
  valorCosto: string;
  precioVenta: string;
  valorVenta: string;
  estado: 'negativo' | 'bajo' | 'normal';
  enVenta: boolean;
}

export interface ResumenStock {
  bodegas: number;
  productos: number;
  negativos: number;
  valorCosto: string;
  causas: Array<{ codigo: string; nombre: string }>;
}

export const ORDENABLES_BODEGA = [
  'id',
  'ref',
  'descripcion',
  'lugar',
  'ciudad',
  'padre',
  'estado',
  'productos',
  'unidades',
  'valorCosto',
  'valorVenta',
  'creada',
] as const;
export const ORDENABLES_MOVIMIENTO = [
  'id',
  'fecha',
  'bodega',
  'ref',
  'producto',
  'tipo',
  'cantidad',
  'costo',
  'causa',
  'etiqueta',
  'codigoInventario',
  'lote',
  'usuario',
  'contabilizado',
  'notaContable',
] as const;
export const ORDENABLES_EXISTENCIA = [
  'id',
  'ref',
  'producto',
  'bodega',
  'cantidad',
  'alerta',
  'deseado',
  'costoUnitario',
  'valorCosto',
  'precioVenta',
  'valorVenta',
  'estado',
  'enVenta',
] as const;

export const TIPOS_MOVIMIENTO: Record<number, string> = {
  0: 'Entrada manual',
  1: 'Salida manual',
  2: 'Salida',
  3: 'Entrada',
};

const BASE = '/api/web/stock';

@Injectable({ providedIn: 'root' })
export class StockApi {
  private readonly http = inject(HttpClient);

  resumen(): Promise<ResumenStock> {
    return firstValueFrom(this.http.get<ResumenStock>(`${BASE}/resumen`));
  }

  bodegas(c: ConsultaServidor): Promise<{ filas: BodegaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: BodegaFila[]; total: number }>(`${BASE}/bodegas/consulta`, c),
    );
  }

  movimientos(c: ConsultaServidor): Promise<{ filas: MovimientoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: MovimientoFila[]; total: number }>(`${BASE}/movimientos/consulta`, c),
    );
  }

  existencias(c: ConsultaServidor): Promise<{ filas: ExistenciaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ExistenciaFila[]; total: number }>(`${BASE}/existencias/consulta`, c),
    );
  }
}
