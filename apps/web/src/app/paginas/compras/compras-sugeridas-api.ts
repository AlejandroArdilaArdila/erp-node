import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';
import { ESTADOS_ORDEN_COMPRA, type EstadoOrdenCompra } from './compras-api';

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
  /** Códigos de barras, separados por ", ". */
  codigoBarras: string | null;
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

/** Fórmula de pedido (código de integros) con su factor sobre la rotación mensual. */
export interface FormulaPedido {
  codigo: string;
  etiqueta: string;
  factor: string;
}

export interface ProveedorFormula {
  id: number;
  nombre: string;
  codigo: string | null;
  /** '' sin configurar. */
  formula: string;
  productos: number;
}

/** Un análisis guardado en el historial. */
export interface ResumenAnalisis {
  id: number;
  fecha: string;
  idUsuario: number;
  usuario: string | null;
  proveedor: string | null;
  periodo: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  total: number;
  quiebre: number;
  critico: number;
  alerta: number;
  ok: number;
  notas: string;
}

export interface DetalleAnalisis extends ResumenAnalisis {
  filtros: {
    fuente: string;
    almacenes: string[];
    categoriasProducto: string[];
    categoriasProveedor: string[];
    soloPendientes: boolean;
    columnas: unknown[];
  } | null;
  productos: Array<{
    ref: string;
    nombre: string;
    stock: string;
    suger: string;
    urgencia: string;
    margen: string | null;
    enCamino?: string;
    almacen?: string | null;
    proveedor?: string | null;
  }>;
  puedeBorrar: boolean;
}

export interface OpcionesComprasSugeridas {
  periodos: Array<{ codigo: PeriodoCompras; etiqueta: string }>;
  fuente: { codigo: string; etiqueta: string; conIva: boolean };
  /** Las fuentes del precio de compra que se pueden elegir. */
  fuentes: Array<{ codigo: string; etiqueta: string; conIva: boolean; descripcion: string }>;
  /** Puede cambiar la configuración de la grilla (quien crea órdenes de compra). */
  puedeConfigurar: boolean;
  tipoMargen: 'rentabilidad' | 'utilidad';
  /** El precio negociado se escribe con IVA. */
  negociadoConIva: boolean;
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

/** Cuerpo de `POST /api/web/compras/sugeridas/ordenes`: una orden por almacén. */
export interface OrdenesSugeridasEntrada {
  idProveedor: number;
  periodo: PeriodoCompras;
  ordenes: Array<{
    /** null: la empresa no compra por almacén. */
    idAlmacen: number | null;
    lineas: Array<{ idProducto: number; cantidad: string; precioNegociado: string | null }>;
  }>;
}

/** Resultado de cada orden: creada (id, ref) o con su error. */
export interface ResultadoOrdenSugerida {
  idAlmacen: number | null;
  almacen: string | null;
  productos: number;
  /** Productos que quedaron con precio 0 (sin precio en la fuente ni negociado). */
  sinPrecio: number;
  id: number | null;
  ref: string | null;
  error: string | null;
}

/** Una orden creada desde Compras sugeridas (ref, estado y total actuales de la orden). */
export interface OrdenSugeridaHistorial {
  id: number;
  fecha: string;
  usuario: string | null;
  proveedor: string | null;
  idOrden: number;
  ref: string;
  almacen: string | null;
  /** 'week' | '15d' | 'month'. */
  periodo: string;
  productos: number;
  total: string;
  estado: EstadoOrdenCompra;
  facturada: boolean;
}

/** Columnas del historial de órdenes por las que ordena el servidor. */
export const ORDENABLES_ORDENES_CREADAS = [
  'fecha',
  'usuario',
  'proveedor',
  'ref',
  'almacen',
  'periodo',
  'productos',
  'total',
  'estado',
  'facturada',
] as const;

export const PERIODOS_ORDENES: Record<string, string> = {
  week: 'Semanal',
  '15d': 'Quincenal',
  month: 'Mensual',
};

export type FilaOrdenCreada = OrdenSugeridaHistorial & {
  totalN: number;
  periodoTexto: string;
  estadoTexto: string;
  facturadaTexto: string;
};

/** Fila del servidor a la grilla (textos de período, estado y facturada; total numérico). */
export function aFilaOrdenCreada(f: OrdenSugeridaHistorial): FilaOrdenCreada {
  return {
    ...f,
    totalN: Number(f.total),
    periodoTexto: PERIODOS_ORDENES[f.periodo] ?? f.periodo,
    estadoTexto: ESTADOS_ORDEN_COMPRA[f.estado] ?? f.estado,
    facturadaTexto: f.facturada ? 'Sí' : 'No',
  };
}

const BASE = '/api/web/compras/sugeridas';

@Injectable({ providedIn: 'root' })
export class ComprasSugeridasApi {
  private readonly http = inject(HttpClient);

  formulas(q: string): Promise<{ formulas: FormulaPedido[]; proveedores: ProveedorFormula[] }> {
    return firstValueFrom(
      this.http.get<{ formulas: FormulaPedido[]; proveedores: ProveedorFormula[] }>(
        `${BASE}/formulas`,
        { params: q ? { q } : {} },
      ),
    );
  }

  guardarFormulas(proveedores: number[], formula: string): Promise<{ guardados: number }> {
    return firstValueFrom(
      this.http.post<{ guardados: number }>(`${BASE}/formulas`, { proveedores, formula }),
    );
  }

  ordenesCreadas(c: ConsultaServidor): Promise<{ filas: OrdenSugeridaHistorial[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: OrdenSugeridaHistorial[]; total: number }>(
        `${BASE}/ordenes-creadas/consulta`,
        c,
      ),
    );
  }

  historial(
    q: string,
    desde: number,
  ): Promise<{ filas: ResumenAnalisis[]; total: number }> {
    return firstValueFrom(
      this.http.get<{ filas: ResumenAnalisis[]; total: number }>(`${BASE}/historial`, {
        params: { q, desde, cantidad: 50 },
      }),
    );
  }

  analisis(id: number): Promise<DetalleAnalisis> {
    return firstValueFrom(this.http.get<DetalleAnalisis>(`${BASE}/historial/${id}`));
  }

  guardarAnalisis(
    notas: string,
    consulta: ConsultaServidor,
    parametros: ParametrosComprasSugeridas,
  ): Promise<{ id: number; total: number }> {
    return firstValueFrom(
      this.http.post<{ id: number; total: number }>(`${BASE}/historial`, {
        notas,
        consulta: { ...consulta, parametros },
      }),
    );
  }

  borrarAnalisis(id: number): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`${BASE}/historial/${id}`));
  }

  /** Excel por proveedor: descarga el libro (con error, el mensaje del servidor). */
  async excelPorProveedor(
    proveedores: number[],
    parametros: ParametrosComprasSugeridas,
  ): Promise<void> {
    try {
      const r = await firstValueFrom(
        this.http.post(
          `${BASE}/excel`,
          { proveedores, parametros },
          { responseType: 'blob', observe: 'response' },
        ),
      );
      const nombre =
        /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ??
        'analisis_compras.xlsx';
      const enlace = document.createElement('a');
      enlace.href = URL.createObjectURL(r.body ?? new Blob());
      enlace.download = nombre;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
        let cuerpo: unknown = null;
        try {
          cuerpo = JSON.parse(await e.error.text());
        } catch {
          // sin JSON: mensaje genérico
        }
        throw new HttpErrorResponse({ error: cuerpo, status: e.status, statusText: e.statusText });
      }
      throw e;
    }
  }

  /** Fuente del precio y si el negociado va con IVA, para todos (solo lo que cambia). */
  guardarConfiguracion(c: {
    fuente?: string;
    negociadoConIva?: boolean;
  }): Promise<{ fuente: string; negociadoConIva: boolean }> {
    return firstValueFrom(
      this.http.post<{ fuente: string; negociadoConIva: boolean }>(`${BASE}/configuracion`, c),
    );
  }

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

  crearOrdenes(e: OrdenesSugeridasEntrada): Promise<{ ordenes: ResultadoOrdenSugerida[] }> {
    return firstValueFrom(
      this.http.post<{ ordenes: ResultadoOrdenSugerida[] }>(`${BASE}/ordenes`, e),
    );
  }
}
