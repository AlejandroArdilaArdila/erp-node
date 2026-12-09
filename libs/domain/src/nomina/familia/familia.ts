import { type HojaXlsx, mbSubstr, phpEsFalso, phpString, phpTrim } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';

/**
 * Familia del empleado (custom/nomina/class/nomina_familia.class.php): contactos de emergencia,
 * hijos y personas a cargo, y referencias. Reglas puras (sin base de datos).
 */

export const TIPOS_FAMILIA = {
  EMERGENCIA: 'Contacto de emergencia',
  CARGO: 'Hijo o persona a cargo',
  REFERENCIA: 'Referencia',
} as const;
export type TipoFamilia = keyof typeof TIPOS_FAMILIA;

export const TIPOS_REFERENCIA = { FAMILIAR: 'Familiar', PERSONAL: 'Personal' } as const;

/** Sugerencias para el campo parentesco (se puede escribir otro). */
export const PARENTESCOS: Record<TipoFamilia, readonly string[]> = {
  EMERGENCIA: [
    'Cónyuge',
    'Compañero(a) permanente',
    'Madre',
    'Padre',
    'Hijo(a)',
    'Hermano(a)',
    'Abuelo(a)',
    'Tío(a)',
    'Primo(a)',
    'Amigo(a)',
    'Vecino(a)',
  ],
  CARGO: [
    'Hijo(a)',
    'Hijastro(a)',
    'Cónyuge',
    'Compañero(a) permanente',
    'Madre',
    'Padre',
    'Hermano(a)',
    'Nieto(a)',
    'Abuelo(a)',
  ],
  REFERENCIA: [
    'Cónyuge',
    'Madre',
    'Padre',
    'Hermano(a)',
    'Tío(a)',
    'Primo(a)',
    'Amigo(a)',
    'Compañero(a) de trabajo',
    'Exjefe',
    'Vecino(a)',
  ],
};

export const TIPOS_DOCUMENTO = {
  RC: 'Registro civil',
  TI: 'Tarjeta de identidad',
  CC: 'Cédula de ciudadanía',
  CE: 'Cédula de extranjería',
  PPT: 'Permiso de protección temporal',
  PA: 'Pasaporte',
} as const;

export interface Opcion {
  id: string;
  label: string;
}

const lista = (m: Record<string, string>): Opcion[] =>
  Object.entries(m).map(([id, label]) => ({ id, label }));

/** Catálogos del formulario (NominaFamilia::catalogos). */
export function catalogosFamilia() {
  return {
    tipos: lista(TIPOS_FAMILIA),
    tipos_referencia: lista(TIPOS_REFERENCIA),
    tipos_documento: lista(TIPOS_DOCUMENTO),
    parentescos: PARENTESCOS,
  };
}

const esTipo = (t: string): t is TipoFamilia => Object.hasOwn(TIPOS_FAMILIA, t);

/** Años cumplidos de una fecha AAAA-MM-DD a hoy (AAAA-MM-DD); null sin fecha. */
export function edad(fecha: string | null, hoy: string): number | null {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}/.test(fecha)) return null;
  const f = fecha.slice(0, 10);
  let anios = Number(hoy.slice(0, 4)) - Number(f.slice(0, 4));
  if (hoy.slice(5, 10) < f.slice(5, 10)) anios--;
  return Math.abs(anios);
}

/** Fila guardada de llx_nomina_empleado_familia (columnas como texto). */
export interface FilaFamiliaBd {
  rowid: number;
  fk_user: number;
  tipo: string;
  nombre: string | null;
  parentesco: string | null;
  tipo_referencia: string | null;
  tipo_documento: string | null;
  documento: string | null;
  fecha_nacimiento: string | null;
  telefono: string | null;
  telefono2: string | null;
  direccion: string | null;
  ocupacion: string | null;
  principal: number;
  dependiente: number;
  observaciones: string | null;
}

export interface PersonaFamilia {
  rowid: number;
  fk_user: number;
  tipo: string;
  tipo_label: string;
  nombre: string;
  parentesco: string;
  tipo_referencia: string;
  tipo_referencia_label: string;
  tipo_documento: string;
  documento: string;
  fecha_nacimiento: string;
  edad: number | null;
  telefono: string;
  telefono2: string;
  direccion: string;
  ocupacion: string;
  principal: number;
  dependiente: number;
  observaciones: string;
}

/** NominaFamilia::fila. */
export function persona(o: FilaFamiliaBd, hoy: string): PersonaFamilia {
  const tr = o.tipo_referencia ?? '';
  return {
    rowid: o.rowid,
    fk_user: o.fk_user,
    tipo: o.tipo,
    tipo_label: esTipo(o.tipo) ? TIPOS_FAMILIA[o.tipo] : o.tipo,
    nombre: o.nombre ?? '',
    parentesco: o.parentesco ?? '',
    tipo_referencia: tr,
    tipo_referencia_label: Object.hasOwn(TIPOS_REFERENCIA, tr)
      ? TIPOS_REFERENCIA[tr as keyof typeof TIPOS_REFERENCIA]
      : '',
    tipo_documento: o.tipo_documento ?? '',
    documento: o.documento ?? '',
    fecha_nacimiento: o.fecha_nacimiento ? o.fecha_nacimiento.slice(0, 10) : '',
    edad: edad(o.fecha_nacimiento, hoy),
    telefono: o.telefono ?? '',
    telefono2: o.telefono2 ?? '',
    direccion: o.direccion ?? '',
    ocupacion: o.ocupacion ?? '',
    principal: o.principal,
    dependiente: o.dependiente,
    observaciones: o.observaciones ?? '',
  };
}

export type FamiliaPorTipo = Record<TipoFamilia, PersonaFamilia[]>;

/** Personas agrupadas por tipo, en el orden que llegan (getPorEmpleado). */
export function agrupar(filas: readonly FilaFamiliaBd[], hoy: string): FamiliaPorTipo {
  const out: FamiliaPorTipo = { EMERGENCIA: [], CARGO: [], REFERENCIA: [] };
  for (const f of filas) if (esTipo(f.tipo)) out[f.tipo].push(persona(f, hoy));
  return out;
}

/** Solo dígitos, espacios, +, guiones, paréntesis, puntos y "ext". */
const telefonoValido = (t: string) => t === '' || /^[0-9+()\-\s.]*(ext\.?\s*\d+)?$/i.test(t);

/** Lo que se escribe en la fila (null = NULL). */
export interface DatosPersona {
  fkUser: number;
  tipo: TipoFamilia;
  nombre: string;
  parentesco: string | null;
  tipoReferencia: string | null;
  tipoDocumento: string | null;
  documento: string | null;
  fechaNacimiento: string | null;
  telefono: string | null;
  telefono2: string | null;
  direccion: string | null;
  ocupacion: string | null;
  /** Lo que pidió el formulario (el servicio decide si queda principal). */
  principal: boolean;
  dependiente: boolean;
  observaciones: string | null;
}

export type Validacion<T> = { ok: true; datos: T } | { ok: false; error: string };

const nulo = (v: string): string | null => (v === '' ? null : v);

/**
 * Valida y limpia una persona (NominaFamilia::guardar antes de escribir). `existente`: fila que
 * se edita (su empleado y tipo mandan, como el PHP). `hoy`: AAAA-MM-DD local.
 */
export function validarPersona(
  d: Record<string, unknown>,
  existente: { fkUser: number; tipo: string } | null,
  hoy: string,
): Validacion<DatosPersona> {
  const txt = (k: string, max: number) => mbSubstr(phpTrim(phpString(d[k])), max);
  const falla = (error: string): Validacion<DatosPersona> => ({ ok: false, error });
  const nombre = txt('nombre', 150);
  const parentesco = txt('parentesco', 40);
  const tel = txt('telefono', 30);
  const tel2 = txt('telefono2', 30);
  const fecha = phpTrim(phpString(d.fecha_nacimiento));
  const fkUser = existente ? existente.fkUser : Math.trunc(Number(d.fk_user ?? 0)) || 0;
  const tipo = existente ? existente.tipo : phpString(d.tipo);

  if (fkUser <= 0) return falla('Falta el empleado.');
  if (!esTipo(tipo)) return falla('El tipo de registro no es válido.');
  if ([...nombre].length < 3) return falla('Escribe el nombre completo.');
  if (parentesco === '' && tipo !== 'REFERENCIA') return falla('Indica el parentesco.');
  if (!telefonoValido(tel) || !telefonoValido(tel2)) {
    return falla('El teléfono solo puede tener números, espacios, +, guiones o paréntesis.');
  }
  if (fecha !== '') {
    if (!esFecha(fecha)) return falla('La fecha de nacimiento no es válida.');
    if (fecha > hoy) return falla('La fecha de nacimiento no puede ser futura.');
  }
  if ((tipo === 'EMERGENCIA' || tipo === 'REFERENCIA') && (tel + tel2).replace(/\D/g, '') === '') {
    return falla('Escribe al menos un número de teléfono.');
  }
  let tipoRef: string | null = null;
  if (tipo === 'REFERENCIA') {
    tipoRef = phpString(d.tipo_referencia);
    if (!Object.hasOwn(TIPOS_REFERENCIA, tipoRef)) {
      return falla('Indica si la referencia es familiar o personal.');
    }
    if (parentesco === '') {
      return falla(
        tipoRef === 'FAMILIAR'
          ? 'Indica el parentesco.'
          : 'Indica la relación con el empleado (amigo, exjefe, vecino…).',
      );
    }
  }
  let tipoDoc = txt('tipo_documento', 10);
  if (tipoDoc !== '' && !Object.hasOwn(TIPOS_DOCUMENTO, tipoDoc)) tipoDoc = '';
  return {
    ok: true,
    datos: {
      fkUser,
      tipo,
      nombre,
      parentesco: nulo(parentesco),
      tipoReferencia: tipoRef,
      tipoDocumento: tipo === 'REFERENCIA' ? null : nulo(tipoDoc),
      documento: nulo(txt('documento', 30)),
      fechaNacimiento: tipo === 'CARGO' ? nulo(fecha) : null,
      telefono: nulo(tel),
      telefono2: nulo(tel2),
      direccion: nulo(txt('direccion', 200)),
      ocupacion: tipo === 'REFERENCIA' ? nulo(txt('ocupacion', 100)) : null,
      principal: tipo === 'EMERGENCIA' && !phpEsFalso(d.principal),
      dependiente: tipo === 'CARGO' && !phpEsFalso(d.dependiente),
      observaciones: nulo(txt('observaciones', 255)),
    },
  };
}

/** Filtro del listado: un tipo, TODOS o SIN_EMERGENCIA (empleados sin ningún contacto). */
export type FiltroListado = TipoFamilia | 'TODOS' | 'SIN_EMERGENCIA';

export function filtroListado(v: unknown): FiltroListado {
  const s = phpString(v);
  if (s === 'SIN_EMERGENCIA') return 'SIN_EMERGENCIA';
  return esTipo(s) ? s : 'TODOS';
}

/** Datos del empleado que acompañan cada fila del listado. */
export interface EmpleadoListado {
  fk_user: number;
  firstname: string | null;
  lastname: string | null;
  job: string | null;
  statut: number;
  personal_mobile: string | null;
  user_mobile: string | null;
  cedula: string | null;
}

export type FilaListado = Record<string, string | number | null>;

/** NominaFamilia::filaListado. `f` null: empleado sin contacto de emergencia. */
export function filaListado(e: EmpleadoListado, f: PersonaFamilia | null): FilaListado {
  const emp = {
    fk_user: e.fk_user,
    empleado: phpTrim(`${e.firstname ?? ''} ${e.lastname ?? ''}`),
    cedula: e.cedula ?? '',
    cargo: e.job ?? '',
    celular_empleado: phpTrim(e.personal_mobile || e.user_mobile || ''),
    estado_empleado: e.statut === 1 ? 'Activo' : 'Retirado',
  };
  if (f === null) {
    return {
      ...emp,
      rowid: e.fk_user,
      tipo: '',
      tipo_label: 'Sin contacto de emergencia',
      nombre: '',
      parentesco: '',
      telefono: '',
      telefono2: '',
      principal_txt: '',
      documento_txt: '',
      fecha_nacimiento: '',
      edad: null,
      dependiente_txt: '',
      direccion: '',
      ocupacion: '',
      observaciones: '',
    };
  }
  const parentesco =
    f.tipo === 'REFERENCIA'
      ? phpTrim(f.tipo_referencia_label + (f.parentesco !== '' ? ` · ${f.parentesco}` : ''))
      : f.parentesco;
  return {
    ...emp,
    ...f,
    parentesco,
    principal_txt: f.tipo === 'EMERGENCIA' ? (f.principal ? 'Sí' : 'No') : '',
    documento_txt: phpTrim(`${f.tipo_documento} ${f.documento}`),
    dependiente_txt: f.tipo === 'CARGO' ? (f.dependiente ? 'Sí' : 'No') : '',
  };
}

/**
 * Variables de los documentos del empleado (NominaFamilia::variablesEmpleado). Las personas de
 * emergencia llegan con el principal primero.
 */
export function variablesFamilia(fam: FamiliaPorTipo): Record<string, string> {
  const c = fam.EMERGENCIA[0];
  const hijos = fam.CARGO.filter((p) => /^hij/i.test(p.parentesco));
  return {
    '[CONTACTO_EMERGENCIA]': c ? c.nombre + (c.parentesco !== '' ? ` (${c.parentesco})` : '') : '',
    '[TELEFONO_EMERGENCIA]': c ? [c.telefono, c.telefono2].filter((t) => t !== '').join(' / ') : '',
    '[NUMERO_HIJOS]': String(hijos.length),
    '[PERSONAS_A_CARGO]': String(fam.CARGO.length),
  };
}

/** Columna pedida para el Excel (las visibles de la grilla). */
export interface ColumnaExcel {
  dataField: string;
  label: string;
  width: number;
}

/** Columnas válidas del cuerpo del Excel (las que no cumplen el patrón se ignoran). */
export function columnasExcel(v: unknown): ColumnaExcel[] {
  const out: ColumnaExcel[] = [];
  for (const c of Array.isArray(v) ? v : []) {
    if (c === null || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const campo = phpString(o.dataField);
    if (campo === '' || !/^[a-z_0-9]+$/.test(campo)) continue;
    out.push({
      dataField: campo,
      label: phpString(o.label) || campo,
      width: Math.trunc(Number(o.width ?? 0)) || 0,
    });
  }
  return out;
}

/** AAAA-MM-DD → DD/MM/AAAA (lo demás, igual). */
export const fechaDmy = (v: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
};

/**
 * Hoja "Contactos" del Excel del listado (integrosXlsxGrillaEscribirHoja): encabezado con las
 * columnas visibles y una fila por registro; fechas de nacimiento como DD/MM/AAAA.
 */
export function hojaContactos(
  columnas: readonly ColumnaExcel[],
  filas: readonly FilaListado[],
): HojaXlsx {
  return {
    nombre: 'Contactos',
    anchos: columnas.map((c) => (c.width > 0 ? Math.max(8, Math.round(c.width / 7)) : 18)),
    fijarFila: 1,
    filas: [
      { celdas: columnas.map((c) => ({ v: c.label, estilo: 'encabezado' as const })) },
      ...filas.map((f) => ({
        celdas: columnas.map((c) => {
          const v = f[c.dataField];
          if (v === null || v === undefined) return { v: null };
          if (c.dataField === 'fecha_nacimiento' && typeof v === 'string')
            return { v: fechaDmy(v) };
          return { v };
        }),
      })),
    ],
  };
}
