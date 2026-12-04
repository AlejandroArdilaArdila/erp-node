import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

export type PeriodoCompras = 'week' | '15d' | 'month';
export type UrgenciaCompra = 'quiebre' | 'critico' | 'alerta' | 'ok' | 'sin_historia';
export type TendenciaCompra = 'alza' | 'baja' | 'estable';

export const URGENCIAS_COMPRA: Record<UrgenciaCompra, string> = {
  quiebre: 'Quiebre',
  critico: 'Crítico',
  alerta: 'Alerta',
  ok: 'OK',
  sin_historia: 'Sin historia',
};
export const TENDENCIAS_COMPRA: Record<TendenciaCompra, string> = {
  alza: 'Alza',
  baja: 'Baja',
  estable: 'Estable',
};

/** Columnas por las que el servidor ordena (todas las de la grilla). */
export const ORDENABLES_COMPRA_SUGERIDA = [
  'urgencia',
  'ref',
  'producto',
  'proveedor',
  'refProveedor',
  'almacen',
  'diasStock',
  'precioCompra',
  'iva',
  'precioVenta',
  'margen',
  'ventasTotales',
  'promedioPeriodo',
  'promedioMensual',
  'stock',
  'stockSugerido',
  'stockDeseado',
  'enCamino',
  'sugerencia',
  'tendencia',
  'formula',
  'ultimaVenta',
  'diasSinVenta',
  'ultimoPrecio',
  'ultimoProveedor',
] as const;

/** Fila de `POST /api/web/compras/sugeridas/consulta`. Cantidades y montos: texto decimal. */
export interface FilaCompraSugerida {
  id: number;
  ref: string;
  producto: string | null;
  idProveedor: number | null;
  proveedor: string | null;
  refProveedor: string | null;
  idAlmacen: number;
  almacen: string | null;
  precioCompra: string;
  precioBase: string;
  descuento: string;
  especiales: string;
  precioMostrado: string;
  iva: string;
  precioVenta: string;
  margen: string | null;
  urgencia: UrgenciaCompra;
  diasStock: number | null;
  stock: string;
  ventasTotales: string;
  promedioPeriodo: string;
  promedioMensual: string;
  stockSugerido: string;
  stockDeseado: string;
  enCamino: string;
  sugerencia: string;
  tendencia: TendenciaCompra;
  formula: string | null;
  ultimaVenta: string | null;
  diasSinVenta: number | null;
  ultimoPrecio: string;
  ultimoPrecioBase: string;
  ultimoPrecioDescuento: string;
  ultimoProveedor: string | null;
  reparto: Array<{
    idAlmacen: number;
    sugerencia: string;
    stock: string;
    enCamino: string;
    consumoMensual: string;
  }> | null;
}

export interface OpcionesComprasSugeridas {
  periodos: Array<{ codigo: PeriodoCompras; etiqueta: string }>;
  fuente: { codigo: string; etiqueta: string; conIva: boolean };
  tipoMargen: 'rentabilidad' | 'utilidad';
  almacenes: {
    modo: 'global' | 'elegir' | 'fijo';
    obligatorio: boolean;
    opciones: Array<{ id: number; nombre: string; hijos: Array<{ id: number; nombre: string }> }>;
    fijo: string | null;
  };
  categoriasProducto: Array<{ id: number; nombre: string }>;
  categoriasProveedor: Array<{ id: number; nombre: string }>;
}

export interface ParametrosComprasSugeridas {
  periodo: PeriodoCompras;
  fechaInicio: string | null;
  fechaFin: string | null;
  almacenes: number[];
  categoriasProducto: number[];
  categoriasProveedor: number[];
  soloPendientes: boolean;
}

export interface ResultadoComprasSugeridas {
  filas: FilaCompraSugerida[];
  total: number;
  almacenRequerido: boolean;
}

const BASE = '/api/web/compras/sugeridas';

@Injectable({ providedIn: 'root' })
export class ComprasSugeridasApi {
  private readonly http = inject(HttpClient);

  opciones(): Promise<OpcionesComprasSugeridas> {
    return firstValueFrom(this.http.get<OpcionesComprasSugeridas>(`${BASE}/opciones`));
  }

  consultar(
    c: ConsultaServidor,
    parametros: ParametrosComprasSugeridas,
  ): Promise<ResultadoComprasSugeridas> {
    return firstValueFrom(
      this.http.post<ResultadoComprasSugeridas>(`${BASE}/consulta`, { ...c, parametros }),
    );
  }
}
