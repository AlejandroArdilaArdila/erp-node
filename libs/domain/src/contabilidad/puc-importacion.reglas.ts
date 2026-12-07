import { phpTrim, type ValorXlsx } from '@erp/shared';
import { codigoPadre, esNivelValido, NIVELES_PUC } from './puc.reglas.js';

/**
 * Importación del plan de cuentas desde Excel (puc_conf.php?importar=1 y
 * api_integrosconf::cargarArchivo de integros). Dos modos:
 *  - auxiliares: columnas A código y B nombre; cada cuenta nueva hereda la configuración de su padre
 *    y los padres quedan no imputables (oculto = 1). Las que ya existen pueden cambiar nombre,
 *    base y tarifa. Los padres que faltan se pueden crear desde la revisión.
 *  - completo: la plantilla de 15 columnas reemplaza todo el plan.
 */
export type ModoImportacionPuc = 'auxiliares' | 'completo';

/** Cuenta que ya está en la base (lo que hace falta para heredar y comparar). */
export interface CuentaBasePuc {
  id: number;
  codigo: string;
  nombre: string;
  idTipo: number | null;
  idGrupo: number | null;
  idClasificacion: number | null;
  tipo: string | null;
  grupo: string | null;
  manejaTercero: number;
  inflacion: number;
  monedaExtranjera: number;
  impuesto: number | null;
  idTercero: number | null;
  base: number;
  /** Fracción, como se guarda (0.11 = 11 %). */
  porcentaje: number;
  oculto: number;
  estado: number;
  conceptoAutorretencion: number | null;
}

/** (string) de PHP sobre el valor de la celda, con el trim de PHP (conserva el espacio duro). */
export function textoCelda(v: ValorXlsx | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '1' : '';
  return phpTrim(String(v));
}

/** Tarifa en porcentaje (11 = 11 %) → fracción guardada, con los 7 decimales de la ficha. */
export const fraccionTarifa = (porcentaje: number) => Math.round((porcentaje / 100) * 1e7) / 1e7;
/** Fracción guardada → porcentaje para mostrar. */
export const porcentajeTarifa = (fraccion: number) => Math.round(fraccion * 100 * 1e4) / 1e4;

/** Todos los códigos superiores de una cuenta (sin ella), del más cercano al más lejano. */
export function ancestros(codigo: string): string[] {
  const r: string[] = [];
  for (let c = codigoPadre(codigo); c; c = codigoPadre(c)) r.push(c);
  return r;
}

/* ------------------------------ Modo auxiliares ------------------------------ */

export interface FilaArchivoAuxiliar {
  /** Fila del archivo (la 2 es la primera de datos). */
  fila: number;
  codigo: string;
  nombre: string;
}

/** Filas del archivo de auxiliares: desde la 2, columnas A y B; las vacías se saltan. */
export function filasAuxiliares(filas: ValorXlsx[][]): FilaArchivoAuxiliar[] {
  const r: FilaArchivoAuxiliar[] = [];
  filas.forEach((f, i) => {
    if (i === 0) return;
    const codigo = textoCelda(f[0]);
    const nombre = textoCelda(f[1]);
    if (codigo === '' && nombre === '') return;
    r.push({ fila: i + 1, codigo, nombre });
  });
  return r;
}

/** Padre que el usuario decidió crear (cuelga de su padre inmediato y hereda su configuración). */
export interface PadreCrear {
  codigo: string;
  nombre: string;
}

export type EstadoAuxiliar = 'nueva' | 'existe' | 'sin_padre' | 'invalida';

export interface RevisionAuxiliar {
  fila: number;
  codigo: string;
  nombre: string;
  estado: EstadoAuxiliar;
  observacion: string;
  /** Padre del que hereda (el que existe o el que se creará). */
  padre: string | null;
  nombrePadre: string | null;
  /** Se creará el padre (y los que falten encima) con los nombres elegidos. */
  padreNuevo: boolean;
  tipo: string | null;
  grupo: string | null;
  /** Lo que se guardará (heredado o el de la cuenta existente): UVT y porcentaje. */
  base: number;
  porcentaje: number;
  nombreSistema: string | null;
  baseSistema: number | null;
  porcentajeSistema: number | null;
  /** Sin padre: la cuenta existente más cercana y los códigos que faltan entre ella y la fila. */
  ancestro: string | null;
  nombreAncestro: string | null;
  padresFaltantes: Array<{ codigo: string; sugerido: string }>;
}

/** Los códigos que hace falta leer de la base para revisar el archivo. */
export function codigosParaRevisar(codigos: string[]): string[] {
  const s = new Set<string>();
  for (const c of codigos) {
    if (!esNivelValido(c)) continue;
    s.add(c);
    for (const a of ancestros(c)) s.add(a);
  }
  return [...s];
}

/**
 * Revisión del archivo de auxiliares (la vista previa de integros, recalculada en el servidor al
 * importar). `existentes`: las cuentas de la base por código; `crear`: los padres que el usuario
 * decidió crear.
 *
 * Corrige integros:
 *  - Un código que no es de un nivel del PUC (1, 2, 4, 6, 8 o 10 dígitos) o un nombre de más de 100
 *    caracteres es inválido. integros los insertaba (los de nivel raro, sin padre ni configuración).
 *  - Las cuentas de 2 dígitos cuelgan de la clase (como en la ficha). integros las dejaba sin padre.
 *  - Un código repetido en el archivo se importa una vez. integros lo insertaba dos veces.
 */
export function revisarAuxiliares(
  filas: FilaArchivoAuxiliar[],
  existentes: ReadonlyMap<string, CuentaBasePuc>,
  crear: ReadonlyMap<string, PadreCrear>,
): RevisionAuxiliar[] {
  const nombresArchivo = new Map<string, string>();
  for (const f of filas) {
    if (f.codigo !== '' && f.nombre !== '' && !nombresArchivo.has(f.codigo)) {
      nombresArchivo.set(f.codigo, f.nombre);
    }
  }
  const vistos = new Set<string>();
  return filas.map((f) => {
    const r: RevisionAuxiliar = {
      fila: f.fila,
      codigo: f.codigo,
      nombre: f.nombre,
      estado: 'nueva',
      observacion: '',
      padre: null,
      nombrePadre: null,
      padreNuevo: false,
      tipo: null,
      grupo: null,
      base: 0,
      porcentaje: 0,
      nombreSistema: null,
      baseSistema: null,
      porcentajeSistema: null,
      ancestro: null,
      nombreAncestro: null,
      padresFaltantes: [],
    };
    const invalida = (motivo: string) => ({
      ...r,
      estado: 'invalida' as const,
      observacion: motivo,
    });
    if (!esNivelValido(f.codigo)) {
      return invalida(
        f.codigo === ''
          ? 'Falta el código.'
          : `El código debe ser numérico de ${NIVELES_PUC.join(', ')} dígitos.`,
      );
    }
    if (f.nombre === '') return invalida('Falta el nombre.');
    if (f.nombre.length > 100) return invalida('El nombre tiene más de 100 caracteres.');
    if (vistos.has(f.codigo)) return invalida('El código está repetido en el archivo.');
    vistos.add(f.codigo);

    const existe = existentes.get(f.codigo);
    if (existe) {
      return {
        ...r,
        estado: 'existe',
        observacion: 'Ya registrada.',
        nombreSistema: existe.nombre,
        baseSistema: existe.base,
        porcentajeSistema: porcentajeTarifa(existe.porcentaje),
        base: existe.base,
        porcentaje: porcentajeTarifa(existe.porcentaje),
        padre: codigoPadre(f.codigo),
        nombrePadre: existentes.get(codigoPadre(f.codigo) ?? '')?.nombre ?? null,
      };
    }
    if (crear.has(f.codigo)) {
      return {
        ...r,
        estado: 'existe',
        observacion: 'Se crea como cuenta padre en esta importación.',
        nombreSistema: crear.get(f.codigo)?.nombre ?? null,
      };
    }
    const directo = codigoPadre(f.codigo);
    if (directo === null) return { ...r, observacion: 'Clase, sin cuenta padre.' };

    // El ancestro existente más cercano y los padres que faltan entre él y la cuenta.
    const faltantes: string[] = [];
    let ancestro: CuentaBasePuc | null = null;
    for (const c of ancestros(f.codigo)) {
      const e = existentes.get(c);
      if (e) {
        ancestro = e;
        break;
      }
      faltantes.unshift(c);
    }
    const heredar = (de: CuentaBasePuc) => ({
      tipo: de.tipo,
      grupo: de.grupo,
      base: de.base,
      porcentaje: porcentajeTarifa(de.porcentaje),
    });
    if (faltantes.length === 0 && ancestro) {
      return {
        ...r,
        ...heredar(ancestro),
        padre: ancestro.codigo,
        nombrePadre: ancestro.nombre,
        observacion: `Hereda la configuración de ${ancestro.codigo} - ${ancestro.nombre}.`,
      };
    }
    const sinPadre: RevisionAuxiliar = {
      ...r,
      estado: 'sin_padre',
      padre: directo,
      ancestro: ancestro?.codigo ?? null,
      nombreAncestro: ancestro?.nombre ?? null,
      padresFaltantes: faltantes.map((c) => ({
        codigo: c,
        sugerido: nombresArchivo.get(c) ?? f.nombre,
      })),
      observacion: ancestro
        ? `La cuenta padre ${directo} no está registrada. Puede crearla bajo ${ancestro.codigo} - ${ancestro.nombre}.`
        : `La cuenta padre ${directo} no está registrada y no hay ninguna cuenta superior.`,
    };
    if (!ancestro || !faltantes.every((c) => crear.has(c))) return sinPadre;
    return {
      ...r,
      ...heredar(ancestro),
      padre: directo,
      nombrePadre: crear.get(directo)?.nombre ?? null,
      padreNuevo: true,
      ancestro: ancestro.codigo,
      nombreAncestro: ancestro.nombre,
      padresFaltantes: sinPadre.padresFaltantes,
      observacion: `Se creará el padre ${directo} bajo ${ancestro.codigo} - ${ancestro.nombre} (hereda su configuración).`,
    };
  });
}

/**
 * Valida los padres a crear: cada uno de un nivel válido, con nombre, y su padre inmediato existe o
 * también se crea. Corrige integros: aceptaba cualquier prefijo como padre (una cuenta de 8 dígitos
 * podía colgar de una de 2). Devuelve el mensaje del primero que no sirve o null.
 */
export function errorPadresCrear(
  padres: PadreCrear[],
  existentes: ReadonlyMap<string, CuentaBasePuc>,
): string | null {
  const codigos = new Set(padres.map((p) => p.codigo));
  for (const p of padres) {
    if (!esNivelValido(p.codigo)) return `El código de la cuenta padre ${p.codigo} no es válido.`;
    if (p.nombre === '' || p.nombre.length > 100) {
      return `Escriba el nombre de la cuenta padre ${p.codigo} (hasta 100 caracteres).`;
    }
    const padre = codigoPadre(p.codigo);
    if (padre === null || !(existentes.has(padre) || codigos.has(padre))) {
      return `La cuenta padre ${p.codigo} no tiene de dónde colgar.`;
    }
  }
  return null;
}

/* ------------------------------ Modo completo ------------------------------ */

/** Columnas de la plantilla completa (A..O), en el orden de integros. */
export const COLUMNAS_COMPLETO = [
  'puc',
  'codigo',
  'nombre',
  'padre',
  'grupo',
  'tipo',
  'clasificacion',
  'oculto',
  'manejaTercero',
  'inflacion',
  'monedaExtranjera',
  'impuesto',
  'tercero',
  'base',
  'porcentaje',
] as const;
export type ColumnaCompleto = (typeof COLUMNAS_COMPLETO)[number];
export type FilaArchivoCompleto = { fila: number } & Record<ColumnaCompleto, string>;

/** Encabezados de la plantilla (los de integros). */
export const ENCABEZADOS_COMPLETO = [
  'Catálogo de cuentas* ',
  'Cuenta contable* (cc.codigo)',
  'Etiqueta*  (cc.nombre)',
  'Cuenta padre (cc.fk_cuenta_padre)',
  'Grupo personalizado de cuentas (cc.fk_grupo_cuenta)',
  'Tipo de cuenta (cc.fk_tipo_cuenta)',
  'Clasificación (cc.fk_clasificacion)',
  'Es oculto (cc.oculto)',
  'Maneja tercero (cc.tercero)',
  'ajusta inflacion (cc.inflacion)',
  'Maneja moneda (cc.moneda_ext)',
  'Impuesto (cc.fk_impuesto)',
  'Tecero asociado (cc.fk_tercero)',
  'Base (cc.base)',
  'Porcentaje (cc.porcentaje)',
];

/**
 * Filas de la plantilla completa. El encabezado debe tener las 15 columnas (integros: «las filas no
 * corresponden a la plantilla»); las filas vacías se saltan.
 */
export function filasCompletas(filas: ValorXlsx[][]): FilaArchivoCompleto[] | null {
  const encabezado = filas[0] ?? [];
  if (COLUMNAS_COMPLETO.some((_, i) => textoCelda(encabezado[i]) === '')) return null;
  const r: FilaArchivoCompleto[] = [];
  filas.forEach((f, i) => {
    if (i === 0) return;
    const valores = COLUMNAS_COMPLETO.map((_, j) => textoCelda(f[j]));
    if (valores.every((v) => v === '')) return;
    const fila = { fila: i + 1 } as FilaArchivoCompleto;
    COLUMNAS_COMPLETO.forEach((c, j) => (fila[c] = valores[j] ?? ''));
    r.push(fila);
  });
  return r;
}

/** Lo que se inserta de una fila del modo completo (columnas de llx_cuentas_contables). */
export interface CuentaNuevaPuc {
  codigo: string;
  nombre: string;
  fk_cuenta_padre: string | null;
  fk_tipo_cuenta: number | null;
  fk_grupo_cuenta: number | null;
  fk_clasificacion: number | null;
  tercero: number;
  inflacion: number;
  oculto: number;
  moneda_extranjera: number;
  fk_impuesto: number | null;
  fk_tercero: number | null;
  base: number;
  porcentaje: number;
  estado: number;
  concepto_autorretencion: number | null;
}

export interface RevisionCompleta {
  fila: number;
  codigo: string;
  nombre: string;
  padre: string | null;
  errores: string[];
  /** No detienen la importación (p. ej. el padre no está en el archivo). */
  advertencias: string[];
  /** Ya existe con este código (informativo: el reemplazo la borra y la vuelve a crear). */
  nombreSistema: string | null;
  cuenta: CuentaNuevaPuc | null;
}

/** Catálogos e ids válidos para el modo completo. */
export interface ValidosCompleto {
  tipos: ReadonlySet<number>;
  grupos: ReadonlySet<number>;
  clasificaciones: ReadonlySet<number>;
  terceros: ReadonlySet<number>;
}

const entero = (t: string) => (/^-?\d+$/.test(t) ? Number(t) : null);
const numero = (t: string) => {
  const s = t.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

/**
 * Valida cada fila de la plantilla completa contra el propio archivo (que reemplaza al plan) y los
 * catálogos. `actuales`: el plan de hoy, para conservar el estado y el concepto de autorretención
 * de los códigos que siguen.
 *
 * Corrige integros: integros insertaba lo que llegara (textos donde van números, códigos repetidos
 * o de un nivel que no existe) y la revisión buscaba los padres en el plan que se iba a
 * borrar (aquí se buscan en el archivo).
 */
export function revisarCompleto(
  filas: FilaArchivoCompleto[],
  validos: ValidosCompleto,
  actuales: ReadonlyMap<string, CuentaBasePuc>,
): RevisionCompleta[] {
  const enArchivo = new Map<string, number>();
  for (const f of filas) enArchivo.set(f.codigo, (enArchivo.get(f.codigo) ?? 0) + 1);
  return filas.map((f) => {
    const errores: string[] = [];
    if (!esNivelValido(f.codigo)) {
      errores.push(`El código debe ser numérico de ${NIVELES_PUC.join(', ')} dígitos.`);
    } else if ((enArchivo.get(f.codigo) ?? 0) > 1) {
      errores.push('El código está repetido en el archivo.');
    }
    if (f.nombre === '') errores.push('Falta el nombre.');
    else if (f.nombre.length > 100) errores.push('El nombre tiene más de 100 caracteres.');

    // El padre no detiene la importación (en integros era una observación y en el plan real hay
    // cuentas cuyo padre no sigue la regla): se avisa. Vacío se deduce del código (integros lo
    // dejaba en NULL).
    const advertencias: string[] = [];
    const debido = esNivelValido(f.codigo) ? codigoPadre(f.codigo) : null;
    const padre = f.padre === '' || f.padre === '-1' ? debido : f.padre;
    if (padre !== null && !/^\d{1,9}$/.test(padre)) {
      errores.push('La cuenta padre debe ser un código numérico.');
    } else if (padre !== null && !enArchivo.has(padre)) {
      advertencias.push(`La cuenta padre ${padre} no está en el archivo.`);
    } else if (padre !== debido && debido !== null) {
      advertencias.push(`La cuenta padre según el código sería ${debido}.`);
    }

    // Un id que no está en el catálogo se avisa y se guarda (en el plan real hay cuentas con grupos
    // que ya no existen; integros los guardaba sin revisar).
    const id = (t: string, validos: ReadonlySet<number>, que: string): number | null => {
      if (t === '' || t === '-1') return null;
      const v = entero(t);
      if (v === null || v > 2_147_483_647) {
        errores.push(`${que} va con su número (${t} no lo es).`);
        return null;
      }
      if (!validos.has(v)) advertencias.push(`${que} ${t} no existe.`);
      return v;
    };
    const idGrupo = id(f.grupo, validos.grupos, 'El grupo de cuentas');
    const idTipo = id(f.tipo, validos.tipos, 'El tipo de cuenta');
    const idClasificacion = id(f.clasificacion, validos.clasificaciones, 'La clasificación');
    const idTercero = id(f.tercero, validos.terceros, 'El tercero');
    // 1 sí, 0 no; -1 (sin elegir, el valor de los selectores de Dolibarr) está en muchas cuentas
    // del plan real y se guarda tal cual, como en integros.
    const siNo = (t: string, que: string): number => {
      if (t === '') return 0;
      if (t === '0' || t === '1' || t === '-1') return Number(t);
      errores.push(`${que} va con 1 (sí) o 0 (no).`);
      return 0;
    };
    const oculto = siNo(f.oculto, 'Es oculto');
    const tercero = siNo(f.manejaTercero, 'Maneja tercero');
    const inflacion = siNo(f.inflacion, 'Ajusta inflación');
    const moneda = siNo(f.monedaExtranjera, 'Maneja moneda');
    let impuesto: number | null = null;
    if (f.impuesto !== '') {
      impuesto = entero(f.impuesto);
      if (impuesto === null || impuesto < 1 || impuesto > 3) {
        errores.push('El impuesto va con 1 (no aplica), 2 (exenta) o 3 (aplica).');
      }
    }
    let base = 0;
    if (f.base !== '') {
      const b = entero(f.base);
      if (b === null || b < 0) errores.push('La base va en UVT, sin decimales.');
      else base = b;
    }
    let porcentaje = 0;
    if (f.porcentaje !== '') {
      const p = numero(f.porcentaje);
      if (p === null || p < 0 || p > 1) {
        errores.push('El porcentaje va como fracción entre 0 y 1 (0,11 = 11 %).');
      } else {
        porcentaje = Math.round(p * 1e7) / 1e7;
      }
    }
    const actual = actuales.get(f.codigo) ?? null;
    return {
      fila: f.fila,
      codigo: f.codigo,
      nombre: f.nombre,
      padre,
      errores,
      advertencias,
      nombreSistema: actual?.nombre ?? null,
      cuenta:
        errores.length > 0
          ? null
          : {
              codigo: f.codigo,
              nombre: f.nombre,
              fk_cuenta_padre: padre,
              fk_tipo_cuenta: idTipo,
              fk_grupo_cuenta: idGrupo,
              fk_clasificacion: idClasificacion,
              tercero,
              inflacion,
              oculto,
              moneda_extranjera: moneda,
              fk_impuesto: impuesto,
              fk_tercero: idTercero,
              base,
              porcentaje,
              // Corrige integros: el reemplazo dejaba activas todas las cuentas y sin concepto de
              // autorretención (la plantilla no los trae); se conservan los del código.
              estado: actual ? actual.estado : 1,
              concepto_autorretencion: actual?.conceptoAutorretencion ?? null,
            },
    };
  });
}
