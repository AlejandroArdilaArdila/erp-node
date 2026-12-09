import type { FiltroApi, TipoFiltro } from '../../nucleo/grilla/filtros';
import type { OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import type { InformesApi } from './informes-api';
import type { ExplicacionMargen } from './explicacion-margen.datos';

/** Cómo se pinta (y exporta) el valor de una columna. Los montos llegan como texto decimal. */
export type TipoColumna =
  | 'texto'
  | 'entero'
  /** Número sin separador de miles. */
  | 'anio'
  | 'numero'
  | 'moneda'
  | 'porcentaje'
  | 'fecha'
  | 'siNo';

export interface ColumnaInforme {
  campo: string;
  titulo: string;
  tipo: TipoColumna;
  /** Ancho en px (por defecto según el tipo). */
  ancho?: number;
  /** Tipo del filtro de la columna; sin él la columna no se filtra. */
  filtro?: TipoFiltro;
  /** Opciones del filtro de tipo lista. */
  opciones?: OpcionFiltro[];
  /** El servidor ordena por ella. */
  ordenable?: boolean;
  /** Visible al abrir (se puede mostrar con Columnas). Por defecto sí. */
  visible?: boolean;
  /** Abre el detalle de la fila al hacer clic en la celda (además del clic en la fila). */
  enlace?: boolean;
}

/** Opción de un campo de la configuración del informe. */
export interface OpcionConfig {
  valor: string;
  texto: string;
  descripcion?: string;
}

/** Un campo del panel Configuración: su valor y sus opciones salen del GET de `ruta`. */
export interface CampoConfig {
  clave: string;
  etiqueta: string;
  opciones: (config: Record<string, unknown>) => OpcionConfig[];
}

/**
 * Configuración del costo y el margen de un informe (los costoConfig/margenConfig de Dolibarr):
 * `GET ruta` la lee y `POST ruta` la guarda para todos los usuarios.
 */
export interface ConfigInforme {
  ruta: string;
  /** Permiso para cambiarla (el que exige Dolibarr; algunos piden el de exportar). */
  permiso: string;
  campos: CampoConfig[];
}

/** Opción de un parámetro (lista, varias o búsqueda). */
export interface OpcionParametro {
  valor: string | number;
  texto: string;
}

/** Control de un parámetro del informe (lo que va en `parametros` del cuerpo). */
export type TipoParametro =
  /** 'YYYY-MM-DD'. */
  | 'fecha'
  /** Número de año. */
  | 'anio'
  | 'numero'
  | 'texto'
  /** Una opción (fija o cargada). */
  | 'opcion'
  /** Varias opciones (lista de ids). */
  | 'varias'
  /** Un id buscado por texto (tercero, producto). */
  | 'busqueda'
  | 'siNo';

export interface ParametroInforme {
  /** Ruta en `parametros`; con punto para objetos anidados ('caja.usuario'). */
  clave: string;
  etiqueta: string;
  tipo: TipoParametro;
  /** Valor inicial (las fechas pueden ser funciones: se calculan al abrir). */
  defecto?: unknown | (() => unknown);
  requerido?: boolean;
  /** Opciones fijas. */
  opciones?: OpcionParametro[];
  /** Opciones cargadas del servidor al abrir el informe. */
  cargar?: (api: InformesApi) => Promise<OpcionParametro[]>;
  /** Búsqueda por texto (tipo 'busqueda'). */
  buscar?: (api: InformesApi, texto: string) => Promise<OpcionParametro[]>;
  /** Ayuda bajo el control. */
  ayuda?: string;
  /** Si el parámetro se envía vacío (null) o se omite. Por defecto se omite. */
  nuloExplicito?: boolean;
  /** Solo se muestra si esta función lo permite (según los demás parámetros). */
  visibleSi?: (p: Record<string, unknown>) => boolean;
  /** Ancho del control en rem. */
  ancho?: number;
  /** Búsqueda de varios: el valor es la lista de ids elegidos (chips); vacía = todos. */
  varios?: boolean;
  /** Se oculta (y no se envía) si `cargar` no trae opciones (p. ej. centros de costo inactivos). */
  ocultarSinOpciones?: boolean;
}

/** Total del pie (de todas las filas filtradas, calculado en el servidor). */
export interface TotalInforme {
  campo: string;
  titulo: string;
  tipo: TipoColumna;
}

/** Una tabla del detalle (en el panel lateral, filtrada y ordenada en el navegador). */
export interface SeccionDetalle {
  titulo?: string;
  columnas: ColumnaInforme[];
  filas: Record<string, unknown>[];
  totales?: Array<{ titulo: string; valor: unknown; tipo: TipoColumna }>;
  /** Ventana de la fila (doble clic o Ctrl+Enter la abre en otra pestaña). */
  url?: (fila: Record<string, unknown>) => string | null;
}

/** Lo que muestra el panel de detalle de una fila. */
export interface DetalleInforme {
  titulo: string;
  subtitulo?: string;
  /** Pares etiqueta-valor arriba. */
  resumen?: Array<{ etiqueta: string; valor: unknown; tipo: TipoColumna }>;
  secciones: SeccionDetalle[];
}

/** Respuesta de la consulta de un informe. */
export interface RespuestaInforme {
  filas: Record<string, unknown>[];
  total: number;
  totales?: Record<string, unknown>;
  [otro: string]: unknown;
}

export interface DefInforme {
  /** Segmento de la URL (?informe=<clave>) y clave de la vista de la grilla. */
  clave: string;
  titulo: string;
  /** Área del menú de informes. */
  grupo: 'Ventas' | 'Inventario' | 'Compras' | 'Rentabilidad' | 'Cartera';
  icono: string;
  /** Permiso de Dolibarr (el del menú del informe). */
  permiso: string;
  descripcion: string;
  /** POST de la consulta de la grilla. */
  consulta: string;
  parametros: ParametroInforme[];
  /**
   * Ajusta la respuesta antes de pintarla y exportarla (aplanar filas o totales anidados, elegir
   * el valor de una columna según los parámetros).
   */
  aRespuesta?: (r: RespuestaInforme, parametros: Record<string, unknown>) => RespuestaInforme;
  /** Columnas fijas. */
  columnas: ColumnaInforme[];
  /** Columnas que dependen de la respuesta (comparativos por año o mes). */
  columnasDe?: (r: RespuestaInforme, parametros: Record<string, unknown>) => ColumnaInforme[];
  /** Totales del pie (de `totales` de la respuesta). */
  totales?: TotalInforme[];
  /** Totales que dependen de la respuesta. */
  totalesDe?: (r: RespuestaInforme) => TotalInforme[];
  /** Orden inicial. */
  orden?: { campo: string; descendente: boolean };
  /** Filas por página (por defecto 100). */
  pagina?: number;
  /** Configuración del costo y el margen (botón Configuración, para todos los usuarios). */
  configuracion?: ConfigInforme;
  /** Texto informativo cargado al abrir (p. ej. la fuente del costo configurada). */
  nota?: (api: InformesApi) => Promise<string | null>;
  /** Detalle de una fila en el panel lateral. */
  detalle?: (
    api: InformesApi,
    fila: Record<string, unknown>,
    parametros: Record<string, unknown>,
    filtros: FiltroApi[],
  ) => Promise<DetalleInforme>;
  /**
   * "¿Cómo se calculó?" del margen: ícono en la celda de `campo` (y botón en el detalle de la
   * fila) que pide la explicación al servidor y la muestra en el panel lateral.
   */
  explicar?: {
    campo: string;
    pedir: (
      api: InformesApi,
      fila: Record<string, unknown>,
      parametros: Record<string, unknown>,
    ) => Promise<ExplicacionMargen>;
  };
  /** Abre la ficha de la fila en otra pestaña (doble clic). */
  url?: (fila: Record<string, unknown>) => string | null;
}
