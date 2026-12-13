import { type Decimal, phpString, phpTrim } from '@erp/shared';
import { esFecha, ultimoDiaMes } from '../comun/fechas.js';

/**
 * Dotación de ley (CST arts. 230-234), custom/nomina: nomina_dotacion*.class.php y
 * docs/PLAN_DOTACIONES.md. Reglas puras (sin base de datos): catálogos, configuración, quién
 * tiene derecho, periodos, inventario por talla, paz y salvo, datos del acta y avisos.
 */

export const FORMAS = { FISICA: 'Física', VALE: 'Vale', TARJETA: 'Tarjeta' } as const;
export type Forma = keyof typeof FORMAS;
export const TIPOS_ELEMENTO = { LEY: 'Dotación de ley', EPP: 'Elemento de protección' } as const;
export const TIPOS_MEDIDA = {
  SUPERIOR: 'Camisa / blusa / chaqueta',
  INFERIOR: 'Pantalón / falda',
  CALZADO: 'Calzado',
  GUANTES: 'Guantes',
  CABEZA: 'Casco / gorra',
  NINGUNA: 'Talla única (sin medida)',
} as const;
export type TipoMedida = keyof typeof TIPOS_MEDIDA;
export const TIPOS_EMISOR = { TARJETA: 'Tarjeta recargable', VALE: 'Vale de un solo uso' } as const;
export const FORMATOS_CARGA = {
  GENERICO: 'Excel genérico (documento y monto)',
  PLUXEE: 'Plantilla Pluxee',
  EDENRED: 'Plantilla Edenred',
} as const;
export const APLICA = ['AUTO', 'SI', 'NO'] as const;
export type Aplica = (typeof APLICA)[number];
export const FECHAS_DEFECTO = '04-30,08-31,12-20';
export const CANALES_AVISO = {
  no: 'No avisar',
  app: 'En el sistema',
  email: 'Por correo',
  'app,email': 'En el sistema y por correo',
} as const;
export type CanalAviso = keyof typeof CANALES_AVISO;
export const ESTADOS_ENTREGA = {
  PENDIENTE: 'Pendiente',
  ENTREGADO: 'Entregado',
  NO_ENTREGADO: 'No entregado',
} as const;
export type EstadoEntrega = keyof typeof ESTADOS_ENTREGA;
export const MOTIVOS_DEVOLUCION = {
  TALLA: 'Cambio de talla',
  RETIRO: 'Retiro del empleado',
  DEFECTO: 'Defecto o daño',
  OTRO: 'Otro motivo',
} as const;
export type MotivoDevolucion = keyof typeof MOTIVOS_DEVOLUCION;
export const SUGERENCIAS_MEDIDA: Record<Exclude<TipoMedida, 'NINGUNA'>, readonly string[]> = {
  SUPERIOR: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '6', '8', '10', '12', '14', '16'],
  INFERIOR: ['26', '28', '30', '32', '34', '36', '38', '40', '6', '8', '10', '12', '14', '16'],
  CALZADO: ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
  GUANTES: ['S', 'M', 'L', 'XL'],
  CABEZA: ['S', 'M', 'L', 'Única'],
};
/** Acta firmada: hasta 10 MB. */
export const MAX_ACTA_FIRMADA = 10 * 1024 * 1024;

/** Constantes de llx_const que usa la dotación. */
export const CONSTANTES_DOTACION = [
  'NOMINA_DOTACION_ACTIVA',
  'NOMINA_DOTACION_FORMA',
  'NOMINA_DOTACION_TOPE_SMMLV',
  'NOMINA_DOTACION_MESES_MINIMOS',
  'NOMINA_DOTACION_FECHAS',
  'NOMINA_DOTACION_CONTRATOS',
  'NOMINA_DOTACION_EMISOR',
  'NOMINA_DOTACION_ACTA_TIPO',
  'NOMINA_DOTACION_AVISO_EMPLEADO',
  'NOMINA_DOTACION_AVISO_ENTREGADORES',
  'NOMINA_DOTACION_ENTREGADORES',
  'NOMINA_DOTACION_DIAS_RECORDATORIO',
  'NOMINA_DOTACION_STOCK',
  'NOMINA_DOTACION_BODEGA',
  'NOMINA_DOTACION_CAUSA_STOCK',
  'MAIN_MODULE_STOCK',
  'INTEGROS_STOCK_CONTABILIZAR_AUTO',
] as const;

export interface Opcion<T = string> {
  id: T;
  label: string;
}

/** NominaDotacion::lista. */
export const lista = (m: Record<string, string>): Opcion[] =>
  Object.entries(m).map(([id, label]) => ({ id, label }));

export const en = <T extends Record<string, string>>(m: T, k: unknown): k is keyof T & string =>
  typeof k === 'string' && Object.hasOwn(m, k);

/** Catálogos de la configuración (NominaDotacion::catalogos). */
export function catalogos() {
  return {
    formas: lista(FORMAS),
    tipos_elemento: lista(TIPOS_ELEMENTO),
    tipos_medida: lista(TIPOS_MEDIDA),
    tipos_emisor: lista(TIPOS_EMISOR),
    formatos_carga: lista(FORMATOS_CARGA),
  };
}

/* ─────────────────────────── Formatos ─────────────────────────── */

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** Miles con punto de un entero en texto ('1234567' → '1.234.567'). */
const miles = (entero: string) => entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** NominaDocumentos::pesos: '$ 1.234.567' (sin decimales, redondeado). */
export function pesos(v: Decimal): string {
  const t = v.redondear(0).toString();
  return `$ ${t.startsWith('-') ? `-${miles(t.slice(1))}` : miles(t)}`;
}

/** number_format($v, 0, ',', '.') de un Decimal. */
export const numeroCol = (v: Decimal): string => pesos(v).slice(2);

/** AAAA-MM-DD → DD/MM/AAAA ('' sin fecha). */
export const fechaCorta = (f: string | null): string =>
  f && esFecha(f.slice(0, 10)) ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';

/** NominaDocumentos::fechaLarga: '4 de diciembre de 2026'. */
export const fechaLarga = (f: string | null): string =>
  f && esFecha(f.slice(0, 10))
    ? `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]} de ${f.slice(0, 4)}`
    : '';

/** NominaDotacionEntregas::nombrePeriodo: 'Entrega de abril 2026'. */
export const nombrePeriodo = (fecha: string): string =>
  `Entrega de ${MESES[Number(fecha.slice(5, 7)) - 1]} ${fecha.slice(0, 4)}`;

/** Cargo normalizado: espacios simples y mayúsculas (NominaDotacion::normalizarCargo). */
export const normalizarCargo = (c: unknown): string =>
  phpTrim(phpString(c)).replace(/\s+/gu, ' ').toUpperCase();

/** Talla normalizada: sin espacios alrededor y en mayúsculas. */
export const normalizarMedida = (v: unknown): string => phpTrim(phpString(v)).toUpperCase();

export const largo = (s: string) => [...s].length;

/** Fecha AAAA-MM-DD menos N meses, ajustada al último día del mes (no se desborda). */
export function mesesAntes(fecha: string, meses: number): string {
  const total = Number(fecha.slice(0, 4)) * 12 + Number(fecha.slice(5, 7)) - 1 - meses;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const dia = Math.min(Number(fecha.slice(8, 10)), ultimoDiaMes(anio, mes));
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

export type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string };
export const falla = <T>(error: string): Resultado<T> => ({ ok: false, error });
