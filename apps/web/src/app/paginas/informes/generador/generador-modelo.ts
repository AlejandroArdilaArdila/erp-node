import type { TipoColumna } from '../informes-def';
import type { RelacionTablas, TipoConsulta } from './generador-api';

/**
 * La consulta del Generador de informes, en el mismo formato JSON que guarda Dolibarr
 * (custom/informes, llx_informes_cd_consulta.payload): una consulta abierta aquí se puede seguir
 * editando allá, y al revés. Lo que esta pantalla no conoce (gráficas, formato del PDF, App…) se
 * conserva tal cual al guardar.
 */
export interface CampoConsulta {
  tabla?: string;
  campo?: string;
  alias?: string;
  aliasCustom?: boolean;
  funcion?: FuncionCampo;
  activo?: boolean;
  /** Campo calculado: `expresion` es SQL. */
  manual?: boolean;
  expresion?: string;
  formato?: string;
  ancho?: number;
  [otro: string]: unknown;
}

export interface JoinConsulta {
  tabla_a: string;
  campo_a: string;
  tabla_b: string;
  campo_b: string;
  [otro: string]: unknown;
}

export type TipoEntrada = 'texto' | 'numerico' | 'select' | 'fecha' | 'fecha_rango';

/** Opciones de una lista de Entrada: escritas a mano o las que devuelve un SQL. */
export interface OpcionesEntrada {
  tipo: 'manual' | 'consulta';
  manual: Array<{ valor: string; etiqueta: string }>;
  consulta: string;
  /** Columna en la que se busca cuando hay muchas: 1 = valor, 2 = etiqueta. */
  colBusqueda?: 1 | 2;
}

export interface OpcionEntrada {
  valor: string;
  etiqueta: string;
}

/** Valor de una Entrada en la barra Parámetros. */
export type ValorEntrada = string | string[] | { desde: string; hasta: string };

export interface FiltroConsulta {
  conj?: 'AND' | 'OR';
  tabla?: string;
  campo?: string;
  operador?: Operador;
  valor?: unknown;
  manual?: boolean;
  expresion?: string;
  /** false: no se incluye en la consulta. */
  activo?: boolean;
  /**
   * Modo SQL: variables $_WHEREn del SQL donde se inyecta este filtro. Sin ninguna, va al WHERE
   * principal. Un filtro puede ir en varias y varios filtros pueden compartir una.
   */
  sqlVar?: string[];
  /** Entrada: el valor se pide al ejecutar (barra Parámetros, informe y App). */
  esEntrada?: boolean;
  entradaTitulo?: string;
  entradaTipo?: TipoEntrada;
  /** % del ancho de la barra Parámetros; 0 = automático. */
  entradaAncho?: number;
  entradaRequerido?: boolean;
  entradaMultiple?: boolean;
  entradaOpciones?: OpcionesEntrada;
  [otro: string]: unknown;
}

export const TIPOS_ENTRADA: Array<{ valor: TipoEntrada; texto: string; icono: string }> = [
  { valor: 'texto', texto: 'Texto', icono: 'text_fields' },
  { valor: 'numerico', texto: 'Numérico', icono: 'pin' },
  { valor: 'select', texto: 'Lista', icono: 'list' },
  { valor: 'fecha', texto: 'Fecha', icono: 'event' },
  { valor: 'fecha_rango', texto: 'Fecha (desde/hasta)', icono: 'date_range' },
];

/** Las variables de posición del modo SQL ($_WHERE1 … $_WHERE9). */
export const VARIABLES_WHERE = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `$_WHERE${n}`);

/** Título de una Entrada: el configurado o, sin él, la expresión o el campo. */
export function tituloEntrada(w: FiltroConsulta): string {
  return w.entradaTitulo || (w.manual ? w.expresion || 'Filtro' : w.campo || 'Valor');
}

/** ¿La Entrada quedó sin valor? (un rango sin ningún lado, una lista vacía, texto en blanco). */
export function entradaVacia(v: ValorEntrada | undefined): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return !v.some((x) => x.trim() !== '');
  if (typeof v === 'object') return !v.desde && !v.hasta;
  return v.trim() === '';
}

export interface GrupoConsulta {
  tabla?: string;
  campo?: string;
  manual?: boolean;
  expresion?: string;
  activo?: boolean;
  [otro: string]: unknown;
}

export interface OrdenConsulta {
  tabla?: string;
  campo?: string;
  dir?: 'ASC' | 'DESC';
  manual?: boolean;
  expresion?: string;
  activo?: boolean;
  [otro: string]: unknown;
}

/** Totalizar una columna al pie de la grilla, del informe y del PDF. */
export type Totalizar = '' | 'suma' | 'conteo' | 'promedio';

/** Color condicional de una celda: compara su valor con un número o con otra columna. */
export interface ReglaColor {
  operador: '<' | '<=' | '>' | '>=' | '=' | '!=' | 'entre';
  compararCon: 'valor' | 'campo';
  valor?: number;
  valor2?: number;
  campoComparar?: string;
  campoComparar2?: string;
  aplicaA: 'fondo' | 'letra' | 'ambos';
  color: string;
}

/**
 * «Columnas del resultado» del modo SQL (sqlColumnas en Dolibarr), por nombre de columna.
 * Se aplica en la grilla, en el informe y en el PDF.
 */
export interface ConfigColumnaSql {
  titulo: string;
  /** % del ancho total (1–100); 0 = automático. */
  ancho: number;
  fija: '' | 'izquierda' | 'derecha';
  formato: string;
  alineacion: '' | 'I' | 'C' | 'D';
  tipoFiltro: '' | 'texto' | 'fecha' | 'numero' | 'select' | 'multiselect' | 'ninguno';
  totalizar?: Totalizar;
  colorReglas?: ReglaColor[];
}

/** Tipo de columna que informa MySQL. */
export type TipoSql = 'int' | 'decimal' | 'date' | 'datetime' | 'time' | 'string';

export const ETIQUETA_TIPO_SQL: Record<TipoSql, string> = {
  int: 'Entero',
  decimal: 'Decimal',
  date: 'Fecha',
  datetime: 'Fecha y hora',
  time: 'Hora',
  string: 'Texto',
};

/** Formatos de una columna (los mismos del diccionario, con las fechas completas). */
export const FORMATOS_COLUMNA: Array<{ valor: string; texto: string }> = [
  { valor: '', texto: 'Automático' },
  { valor: 'entero', texto: 'Entero' },
  { valor: 'decimales', texto: 'Decimales' },
  { valor: 'moneda', texto: 'Moneda' },
  { valor: 'moneda_2dec', texto: 'Moneda 2 dec' },
  { valor: 'texto', texto: 'Texto' },
  { valor: 'fecha', texto: 'dd/MM/yyyy' },
  { valor: 'fecha_hora', texto: 'dd/MM/yyyy HH:mm' },
  { valor: 'fecha_hora_seg', texto: 'dd/MM/yyyy HH:mm:ss' },
  { valor: 'hora', texto: 'HH:mm' },
  { valor: 'hora_seg', texto: 'HH:mm:ss' },
  { valor: 'html', texto: 'Enlace/HTML' },
];

const esNumerico = (t: string) => t === 'int' || t === 'decimal';
const esFecha = (t: string) => t === 'date' || t === 'datetime' || t === 'time';

/** Configuración nueva de una columna, con alineación y filtro según su tipo. */
export function configInicial(tipo?: string): ConfigColumnaSql {
  return {
    titulo: '',
    ancho: 0,
    fija: '',
    formato: '',
    alineacion: tipo ? (esNumerico(tipo) ? 'D' : 'I') : '',
    tipoFiltro: tipo ? (esNumerico(tipo) ? 'numero' : esFecha(tipo) ? 'fecha' : 'texto') : '',
    totalizar: '',
    colorReglas: [],
  };
}

/**
 * Completa la configuración de las columnas detectadas, sin tocar lo que ya eligió el usuario:
 * agrega las nuevas y, en las que no tienen alineación o filtro, los pone según el tipo. Las
 * columnas que ya no están se conservan (Dolibarr también: el SQL puede volver a traerlas).
 */
export function completarConfigSql(
  config: Record<string, ConfigColumnaSql> | undefined,
  columnas: Array<{ nombre: string; tipo?: string }>,
  sugerirTitulo: (columna: string) => string,
): Record<string, ConfigColumnaSql> {
  const nuevo: Record<string, ConfigColumnaSql> = { ...(config ?? {}) };
  for (const { nombre, tipo } of columnas) {
    const base = configInicial(tipo);
    const actual = nuevo[nombre] ? { ...base, ...nuevo[nombre] } : base;
    if (!actual.alineacion) actual.alineacion = base.alineacion;
    if (!actual.tipoFiltro) actual.tipoFiltro = base.tipoFiltro;
    // Anchos antiguos en píxeles: a % (grilla de unos 1200 px), como Dolibarr.
    if (actual.ancho > 100)
      actual.ancho = Math.max(1, Math.min(100, Math.round(actual.ancho / 12)));
    if (!actual.titulo) actual.titulo = sugerirTitulo(nombre);
    nuevo[nombre] = actual;
  }
  return nuevo;
}

/** «Título = nombre»: los títulos vacíos toman el nombre (guiones bajos → espacios). */
export function titulosDesdeNombre(
  config: Record<string, ConfigColumnaSql>,
): Record<string, ConfigColumnaSql> {
  const bonito = (s: string) => s.replace(/_/g, ' ').replace(/^\p{L}/u, (c) => c.toUpperCase());
  return Object.fromEntries(
    Object.entries(config).map(([k, c]) => [k, c.titulo ? c : { ...c, titulo: bonito(k) }]),
  );
}

/** «Calcular anchos»: % del total según el tipo y el largo del título de cada columna. */
export function calcularAnchos(
  config: Record<string, ConfigColumnaSql>,
  columnas: Array<{ nombre: string; tipo?: string }>,
): Record<string, ConfigColumnaSql> {
  const peso: Record<string, number> = {
    int: 8,
    decimal: 10,
    date: 9,
    datetime: 13,
    time: 8,
    string: 18,
  };
  const pesos = columnas.map(
    ({ nombre, tipo }) =>
      (peso[tipo ?? 'string'] ?? 18) + Math.min(20, (config[nombre]?.titulo || nombre).length),
  );
  const total = pesos.reduce((a, b) => a + b, 0);
  if (total === 0) return config;
  const nuevo = { ...config };
  columnas.forEach(({ nombre, tipo }, i) => {
    nuevo[nombre] = {
      ...(nuevo[nombre] ?? configInicial(tipo)),
      ancho: Math.max(3, Math.round((pesos[i]! / total) * 100)),
    };
  });
  return nuevo;
}

/**
 * Formatos con fecha/hora completa o moneda con centavos (_cdFmtNombrado de Dolibarr). Los
 * demás formatos los resuelve formatear() por el tipo de la columna; aquí devuelve null.
 */
export function formatoNombrado(v: unknown, formato: string): string | null {
  if (!['fecha_hora', 'fecha_hora_seg', 'hora', 'hora_seg', 'moneda_2dec'].includes(formato)) {
    return null;
  }
  if (v === null || v === undefined || v === '') return '';
  const sv = String(v).trim();
  if (formato === 'moneda_2dec') {
    const n = Number(sv);
    return Number.isFinite(n)
      ? `$ ${n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : sv;
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(sv);
  if (m) {
    const d = `${m[3]}/${m[2]}/${m[1]}`;
    const h = `${m[4] ?? '00'}:${m[5] ?? '00'}`;
    const hs = `${h}:${m[6] ?? '00'}`;
    if (formato === 'fecha_hora') return `${d} ${h}`;
    if (formato === 'fecha_hora_seg') return `${d} ${hs}`;
    return formato === 'hora' ? h : hs;
  }
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(sv);
  if (m) {
    const h = `${m[1]!.padStart(2, '0')}:${m[2]}`;
    if (formato === 'hora') return h;
    if (formato === 'hora_seg') return `${h}:${m[3] ?? '00'}`;
  }
  return sv;
}

/** ¿La regla de color se cumple para esta fila? */
export function cumpleRegla(r: ReglaColor, valor: unknown, fila: Record<string, unknown>): boolean {
  const n = Number(valor);
  if (valor === null || valor === '' || !Number.isFinite(n)) return false;
  const ref = (fijo: number | undefined, campo: string | undefined) =>
    r.compararCon === 'campo' ? Number(campo ? fila[campo] : Number.NaN) : Number(fijo);
  const a = ref(r.valor, r.campoComparar);
  if (!Number.isFinite(a)) return false;
  switch (r.operador) {
    case '<':
      return n < a;
    case '<=':
      return n <= a;
    case '>':
      return n > a;
    case '>=':
      return n >= a;
    case '=':
      return n === a;
    case '!=':
      return n !== a;
    case 'entre': {
      const b = ref(r.valor2, r.campoComparar2);
      return Number.isFinite(b) && n >= Math.min(a, b) && n <= Math.max(a, b);
    }
  }
}

/**
 * Formato del PDF de la consulta (`formato` en Dolibarr). Aquí se editan la hoja y el margen;
 * las regiones (encabezado, cuerpo y pie con sus elementos) se conservan tal cual.
 */
export interface FormatoPdf {
  pagina?: 'auto' | 'carta' | 'a4' | 'oficio';
  orientacion?: 'auto' | 'vertical' | 'horizontal';
  /** mm */
  margen?: number;
  [otro: string]: unknown;
}

export interface PayloadConsulta {
  tipoConsulta?: TipoConsulta;
  tablasVisibles?: string[];
  campos?: CampoConsulta[];
  joins?: JoinConsulta[];
  where?: FiltroConsulta[];
  groupBy?: GrupoConsulta[];
  orderBy?: OrdenConsulta[];
  limit?: number;
  sqlAvanzado?: string;
  procCuerpo?: string;
  rawSql?: string;
  sqlColumnas?: Record<string, ConfigColumnaSql>;
  formato?: FormatoPdf;
  [otro: string]: unknown;
}

export type FuncionCampo = '' | 'SUM' | 'COUNT' | 'AVG' | 'MIN' | 'MAX';
export type Operador =
  '=' | '!=' | '>' | '<' | '>=' | '<=' | 'LIKE' | 'NOT LIKE' | 'IS NULL' | 'IS NOT NULL';

export const FUNCIONES: Array<{ valor: FuncionCampo; texto: string }> = [
  { valor: '', texto: 'Valor' },
  { valor: 'SUM', texto: 'Suma' },
  { valor: 'COUNT', texto: 'Conteo' },
  { valor: 'AVG', texto: 'Promedio' },
  { valor: 'MIN', texto: 'Mínimo' },
  { valor: 'MAX', texto: 'Máximo' },
];

export const OPERADORES: Array<{ valor: Operador; texto: string; sinValor?: boolean }> = [
  { valor: '=', texto: 'es igual a' },
  { valor: '!=', texto: 'es distinto de' },
  { valor: '>', texto: 'es mayor que' },
  { valor: '>=', texto: 'es mayor o igual a' },
  { valor: '<', texto: 'es menor que' },
  { valor: '<=', texto: 'es menor o igual a' },
  { valor: 'LIKE', texto: 'contiene (use %)' },
  { valor: 'NOT LIKE', texto: 'no contiene (use %)' },
  { valor: 'IS NULL', texto: 'está vacío', sinValor: true },
  { valor: 'IS NOT NULL', texto: 'no está vacío', sinValor: true },
];

/** Límite de filas al crear una consulta (el servidor permite hasta 5000). */
export const LIMITE_INICIAL = 1000;
export const LIMITE_MAXIMO = 5000;

export function nuevoPayload(): PayloadConsulta {
  return {
    tipoConsulta: 'dinamica',
    tablasVisibles: [],
    campos: [],
    joins: [],
    where: [],
    groupBy: [],
    orderBy: [],
    limit: LIMITE_INICIAL,
  };
}

export function tipoDe(p: PayloadConsulta): TipoConsulta {
  if (p.rawSql) return 'sql';
  // Las de tipo procedimiento (no se usan aquí) se tratan como SQL: se ejecuta su SELECT.
  const t = p.tipoConsulta as string | undefined;
  return t === 'sql' || t === 'procedimiento' ? 'sql' : 'dinamica';
}

/** Alias válido para el servidor (sin comillas, punto y coma ni saltos de línea; máx. 200). */
export function limpiarAlias(texto: string): string {
  return texto
    .replace(/[`"'\\;\r\n\0]/g, '')
    .trim()
    .slice(0, 200);
}

/**
 * Un alias que no repite otro de la consulta: el resultado se arma como subconsulta y MySQL no
 * acepta dos columnas con el mismo nombre ("Total", "Total 2"…).
 */
export function aliasUnico(campos: CampoConsulta[], base: string, excepto?: CampoConsulta): string {
  const limpio = limpiarAlias(base) || 'columna';
  const usados = new Set(
    campos.filter((c) => c !== excepto).map((c) => (c.alias ?? c.campo ?? '').toLowerCase()),
  );
  if (!usados.has(limpio.toLowerCase())) return limpio;
  for (let n = 2; ; n++) {
    const candidato = `${limpio} ${n}`;
    if (!usados.has(candidato.toLowerCase())) return candidato;
  }
}

/** Nombre corto de una tabla para mostrar: su alias del diccionario o el nombre sin `llx_`. */
export function nombreTabla(tabla: string, alias?: string | null): string {
  if (alias && alias !== tabla) return alias;
  return tabla.replace(/^llx_/, '');
}

/** Las tablas a las que llega la primera siguiendo las relaciones (en cualquier sentido). */
export function tablasConectadas(tablas: string[], joins: JoinConsulta[]): Set<string> {
  const conectadas = new Set<string>(tablas.slice(0, 1));
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const j of joins) {
      if (conectadas.has(j.tabla_a) && tablas.includes(j.tabla_b) && !conectadas.has(j.tabla_b)) {
        conectadas.add(j.tabla_b);
        cambio = true;
      }
      if (conectadas.has(j.tabla_b) && tablas.includes(j.tabla_a) && !conectadas.has(j.tabla_a)) {
        conectadas.add(j.tabla_a);
        cambio = true;
      }
    }
  }
  return conectadas;
}

/**
 * Completa las relaciones: a cada tabla que todavía no se une con las demás le agrega la primera
 * relación conocida (clave foránea o del diccionario) que la une. Las que ya hay no se tocan.
 */
export function completarJoins(
  tablas: string[],
  joins: JoinConsulta[],
  conocidas: RelacionTablas[],
): JoinConsulta[] {
  const salida = [...joins];
  let conectadas = tablasConectadas(tablas, salida);
  let cambio = true;
  while (cambio && conectadas.size < tablas.length) {
    cambio = false;
    for (const r of conocidas) {
      const a = conectadas.has(r.tablaA);
      const b = conectadas.has(r.tablaB);
      if (a !== b && tablas.includes(r.tablaA) && tablas.includes(r.tablaB)) {
        salida.push({ tabla_a: r.tablaA, campo_a: r.campoA, tabla_b: r.tablaB, campo_b: r.campoB });
        conectadas = tablasConectadas(tablas, salida);
        cambio = true;
      }
    }
  }
  return salida;
}

/** Quita una tabla y todo lo que la usa (campos, relaciones, filtros, grupos y orden). */
export function quitarTabla(p: PayloadConsulta, tabla: string): PayloadConsulta {
  const usa = (x: { tabla?: string; manual?: boolean }) => !x.manual && x.tabla === tabla;
  return {
    ...p,
    tablasVisibles: (p.tablasVisibles ?? []).filter((t) => t !== tabla),
    campos: (p.campos ?? []).filter((c) => !usa(c)),
    joins: (p.joins ?? []).filter((j) => j.tabla_a !== tabla && j.tabla_b !== tabla),
    where: (p.where ?? []).filter((w) => !usa(w)),
    groupBy: (p.groupBy ?? []).filter((g) => !usa(g)),
    orderBy: (p.orderBy ?? []).filter((o) => !usa(o)),
  };
}

/** Mueve un elemento de una lista (−1 arriba, +1 abajo). */
export function mover<T>(lista: T[], indice: number, paso: -1 | 1): T[] {
  const destino = indice + paso;
  if (destino < 0 || destino >= lista.length) return lista;
  const copia = [...lista];
  [copia[indice], copia[destino]] = [copia[destino] as T, copia[indice] as T];
  return copia;
}

/** Cómo se muestra una columna del resultado: por su formato o, sin él, por sus valores. */
export function tipoColumna(formato: string, muestra: unknown[]): TipoColumna {
  switch (formato) {
    case 'moneda':
      return 'moneda';
    case 'entero':
      return 'entero';
    case 'numero':
    case 'decimales':
      return 'numero';
    case 'fecha':
      return 'fecha';
    case 'texto':
    case 'fecha_hora':
    case 'hora':
    case 'html':
      return 'texto';
  }
  const valores = muestra.filter((v) => v !== null && v !== undefined && v !== '');
  if (valores.length === 0) return 'texto';
  if (valores.every((v) => typeof v === 'number')) {
    return valores.every((v) => Number.isInteger(v)) ? 'entero' : 'numero';
  }
  if (valores.every((v) => typeof v === 'string' && /^-?\d+\.\d+$/.test(v))) return 'numero';
  if (valores.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'fecha';
  return 'texto';
}

/** Descripción corta de un campo para listas: «Facturas · Total». */
export function etiquetaCampo(c: {
  tabla?: string;
  campo?: string;
  manual?: boolean;
  expresion?: string;
}): string {
  if (c.manual) return c.expresion ?? '';
  return `${nombreTabla(c.tabla ?? '')}.${c.campo ?? ''}`;
}
