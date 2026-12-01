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

/** Campos de la ficha de bodega (contrato de `PUT /api/web/stock/bodegas/:id`). */
export interface DatosBodega {
  ref: string;
  lugar: string | null;
  descripcion: string | null;
  idPadre: number | null;
  estado: 0 | 1 | 2;
  direccion: string | null;
  codigoPostal: string | null;
  ciudad: string | null;
  telefono: string | null;
}

export interface FichaBodega extends DatosBodega {
  id: number;
  padre: string | null;
  idCentroCostos: number | null;
  centroCostos: string | null;
  creada: string | null;
  modificada: string | null;
  /** Solo al guardar: aviso (p. ej. centro de costos sin vincular). */
  aviso?: string | null;
}

export interface BodegaCorta {
  id: number;
  ref: string;
  idPadre: number | null;
  estado: number;
}

export interface TrasladoFila {
  id: number;
  ref: string;
  fecha: string | null;
  idOrigen: number;
  origen: string | null;
  idDestino: number;
  destino: string | null;
  productos: number;
  unidades: string;
  nota: string | null;
  usuario: string | null;
  estado: string;
}

export interface DetalleTraslado extends TrasladoFila {
  lineas: Array<{
    idProducto: number;
    ref: string | null;
    producto: string | null;
    cantidad: string;
    stockOrigen: string;
    stockDestino: string;
    pmp: string;
  }>;
}

export interface ProductoTraslado {
  id: number;
  ref: string;
  nombre: string | null;
  existencia: string;
}

export interface Saldo {
  cantidad: string;
  costo: string;
  valor: string;
}

/** `GET /api/web/stock/kardex`: textos decimales; null en la columna que no aplica. */
export interface KardexProducto {
  producto: { id: number; ref: string; nombre: string | null };
  saldoInicial: Saldo;
  saldoFinal: Saldo;
  totales: {
    entradaCantidad: string;
    entradaTotal: string;
    salidaCantidad: string;
    salidaTotal: string;
  };
  renglones: Array<{
    id: number;
    fecha: string;
    tipo: number;
    documento: string | null;
    tipoOrigen: string | null;
    causa: string;
    etiqueta: string | null;
    bodega: string | null;
    usuario: string | null;
    entradaCantidad: string | null;
    entradaCosto: string | null;
    entradaTotal: string | null;
    salidaCantidad: string | null;
    salidaCosto: string | null;
    salidaTotal: string | null;
    saldoCantidad: string;
    saldoCosto: string;
    saldoValor: string;
    costoEstimado: boolean;
  }>;
}

export const ORDENABLES_TRASLADO = [
  'id',
  'ref',
  'fecha',
  'origen',
  'destino',
  'productos',
  'unidades',
  'nota',
  'usuario',
  'estado',
] as const;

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

  // ── Ficha de bodega ─────────────────────────────────────────────────────────────────────

  listaBodegas(): Promise<BodegaCorta[]> {
    return firstValueFrom(this.http.get<BodegaCorta[]>(`${BASE}/bodegas/lista`));
  }

  bodega(id: number): Promise<FichaBodega> {
    return firstValueFrom(this.http.get<FichaBodega>(`${BASE}/bodegas/${id}`));
  }

  crearBodega(d: DatosBodega): Promise<FichaBodega> {
    return firstValueFrom(this.http.post<FichaBodega>(`${BASE}/bodegas`, d));
  }

  actualizarBodega(id: number, d: DatosBodega): Promise<FichaBodega> {
    return firstValueFrom(this.http.put<FichaBodega>(`${BASE}/bodegas/${id}`, d));
  }

  // ── Traslados ───────────────────────────────────────────────────────────────────────────

  traslados(c: ConsultaServidor): Promise<{ filas: TrasladoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: TrasladoFila[]; total: number }>(`${BASE}/traslados/consulta`, c),
    );
  }

  traslado(id: number): Promise<DetalleTraslado> {
    return firstValueFrom(this.http.get<DetalleTraslado>(`${BASE}/traslados/${id}`));
  }

  productosTraslado(origen: number, buscar: string): Promise<ProductoTraslado[]> {
    return firstValueFrom(
      this.http.get<ProductoTraslado[]>(`${BASE}/traslados/productos`, {
        params: { origen, buscar },
      }),
    );
  }

  anularTraslado(id: number): Promise<{ ref: string; productos: number }> {
    return firstValueFrom(
      this.http.post<{ ref: string; productos: number }>(`${BASE}/traslados/${id}/anular`, {}),
    );
  }

  kardex(c: {
    producto: number;
    bodega: number | null;
    desde: string | null;
    hasta: string | null;
  }): Promise<KardexProducto> {
    const params: Record<string, string> = { producto: String(c.producto) };
    if (c.bodega) params['bodega'] = String(c.bodega);
    if (c.desde) params['desde'] = c.desde;
    if (c.hasta) params['hasta'] = c.hasta;
    return firstValueFrom(this.http.get<KardexProducto>(`${BASE}/kardex`, { params }));
  }

  productosKardex(
    buscar: string,
  ): Promise<Array<{ id: number; ref: string; nombre: string | null }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; ref: string; nombre: string | null }>>(
        `${BASE}/kardex/productos`,
        { params: { buscar } },
      ),
    );
  }

  trasladar(t: {
    origen: number;
    destino: number;
    nota: string | null;
    lineas: Array<{ idProducto: number; cantidad: string }>;
  }): Promise<{ id: number; ref: string; productos: number; unidades: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; productos: number; unidades: string }>(
        `${BASE}/traslados`,
        t,
      ),
    );
  }
}
