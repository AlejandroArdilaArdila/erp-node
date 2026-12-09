import { type CampoGrilla } from '@erp/database';
import { type PhpValor, phpUnserialize } from '@erp/shared';

/**
 * Campos extra (llx_extrafields) en los listados, como Dolibarr
 * (core/tpl/extrafields_list_array_fields.tpl.php): se ofrecen los que tienen `list` distinto de 0 y
 * de ±3 y cuya condición `enabled` se cumple; `list` negativo = oculto por defecto.
 */

/** Contexto para evaluar las condiciones de Dolibarr (dol_eval). */
export interface ContextoCondicion {
  constante(nombre: string): string | undefined;
  tienePermiso(permiso: string): boolean;
  admin: boolean;
}

type Valor = string | number | boolean | null;

/**
 * dol_eval de las expresiones que se usan en `enabled`, `list` y `perms`: números, textos, true /
 * false, isModEnabled("x"), getDolGlobalInt/String("X"[, defecto]), $conf->global->X,
 * $user->hasRight("a","b"[,"c"]), $user->admin, !, ==, !=, ===, !==, <, >, <=, >=, &&, ||, and, or,
 * paréntesis. Devuelve undefined si la expresión usa algo más (no se adivina).
 */
export function evaluarCondicion(expresion: string, ctx: ContextoCondicion): Valor | undefined {
  const fichas = tokenizar(expresion);
  if (!fichas) return undefined;
  let i = 0;
  const ver = () => fichas[i];
  const tomar = () => fichas[i++];
  const esperar = (v: string) => {
    if (fichas[i] !== v) throw new Error(`se esperaba ${v}`);
    i++;
  };
  const texto = (): string => {
    const f = tomar();
    if (f === undefined || !/^["']/.test(f)) throw new Error('se esperaba un texto');
    return f.slice(1, -1);
  };
  const aNumero = (v: Valor) =>
    typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : Number(v ?? 0) || 0;
  const verdad = (v: Valor) => !(v === null || v === false || v === 0 || v === '' || v === '0');

  const primario = (): Valor => {
    const f = tomar();
    if (f === undefined) throw new Error('fin inesperado');
    if (f === '(') {
      const v = o();
      esperar(')');
      return v;
    }
    if (f === '!') return !verdad(primario());
    if (f === '-') return -aNumero(primario());
    if (/^\d+(\.\d+)?$/.test(f)) return Number(f);
    if (/^["']/.test(f)) return f.slice(1, -1);
    const minus = f.toLowerCase();
    if (minus === 'true') return true;
    if (minus === 'false') return false;
    if (minus === 'null') return null;
    if (f === 'isModEnabled' || f === 'getDolGlobalInt' || f === 'getDolGlobalString') {
      esperar('(');
      const nombre = texto();
      let defecto: Valor = f === 'getDolGlobalInt' ? 0 : '';
      if (ver() === ',') {
        tomar();
        defecto = primario();
      }
      esperar(')');
      if (f === 'isModEnabled') {
        const v = ctx.constante(`MAIN_MODULE_${nombre.toUpperCase()}`);
        return v !== undefined && v !== '' && v !== '0';
      }
      const v = ctx.constante(nombre);
      if (f === 'getDolGlobalInt')
        return v === undefined || v === '' ? aNumero(defecto) : Math.trunc(Number(v)) || 0;
      return v === undefined || v === '' ? String(defecto ?? '') : v;
    }
    if (f === '$conf->global->') {
      const nombre = tomar() ?? '';
      return ctx.constante(nombre) ?? null;
    }
    if (f === '$user->admin') return ctx.admin ? 1 : 0;
    if (f === '$user->hasRight') {
      esperar('(');
      const partes = [texto()];
      while (ver() === ',') {
        tomar();
        partes.push(texto());
      }
      esperar(')');
      return ctx.admin || ctx.tienePermiso(partes.join('.'));
    }
    throw new Error(`no soportado: ${f}`);
  };
  const comparacion = (): Valor => {
    let a = primario();
    for (;;) {
      const op = ver();
      if (!op || !['==', '!=', '===', '!==', '<', '>', '<=', '>='].includes(op)) return a;
      tomar();
      const b = primario();
      const num =
        typeof a === 'number' ||
        typeof b === 'number' ||
        typeof a === 'boolean' ||
        typeof b === 'boolean';
      const x = num ? aNumero(a) : String(a ?? '');
      const y = num ? aNumero(b) : String(b ?? '');
      a =
        op === '==' || op === '==='
          ? x === y
          : op === '!=' || op === '!=='
            ? x !== y
            : op === '<'
              ? x < y
              : op === '>'
                ? x > y
                : op === '<='
                  ? x <= y
                  : x >= y;
    }
  };
  const y = (): Valor => {
    let a = comparacion();
    while (ver() === '&&' || ver()?.toLowerCase() === 'and') {
      tomar();
      const b = comparacion();
      a = verdad(a) && verdad(b);
    }
    return a;
  };
  const o = (): Valor => {
    let a = y();
    while (ver() === '||' || ver()?.toLowerCase() === 'or') {
      tomar();
      const b = y();
      a = verdad(a) || verdad(b);
    }
    return a;
  };
  try {
    const v = o();
    return i === fichas.length ? v : undefined;
  } catch {
    return undefined;
  }
}

function tokenizar(e: string): string[] | null {
  const fichas: string[] = [];
  const re =
    /\s*(\$conf->global->|\$user->hasRight|\$user->admin|===|!==|==|!=|<=|>=|&&|\|\||[()!,<>-]|"[^"]*"|'[^']*'|\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*)/y;
  let pos = 0;
  while (pos < e.length) {
    if (/^\s+$/.test(e.slice(pos))) break;
    re.lastIndex = pos;
    const m = re.exec(e);
    if (!m) return null;
    fichas.push(m[1]);
    pos = re.lastIndex;
  }
  return fichas;
}

/** Fila de llx_extrafields (columnas que se usan). */
export interface DefinicionExtrafield {
  name: string;
  label: string;
  type: string;
  param: string | null;
  list: string | null;
  enabled: string | null;
  perms: string | null;
  pos: number;
}

/** Columna extra de un listado: metadatos para la grilla y su campo de consulta. */
export interface ColumnaExtra {
  /** Nombre del campo en la grilla y en la consulta: `ex_<name>`. */
  campo: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'lista';
  /** Tipo de Dolibarr (select, sellist, double, datetime…). */
  tipoDolibarr: string;
  /** Visible al abrir el listado (list > 0). */
  visible: boolean;
  posicion: number;
  /** Valores de un select / booleano con su texto. */
  opciones?: Array<{ valor: string; texto: string }>;
}

const IDENTIFICADOR = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TIPOS_NUMERO = new Set(['int', 'double', 'price', 'pricecy', 'duration']);
const TIPOS_FECHA = new Set(['date', 'datetime', 'datetimegmt']);

/** Opciones de un select / radio / checkbox (param serializado: {options: {clave: texto}}). */
function opcionesDe(param: string | null): Array<{ valor: string; texto: string }> {
  const p = param ? phpUnserialize(param) : false;
  const opciones = p instanceof Map ? p.get('options') : undefined;
  if (!(opciones instanceof Map)) return [];
  return [...opciones.entries()]
    .filter(([clave]) => String(clave) !== '')
    .map(([clave, texto]: [string | number, PhpValor]) => ({
      valor: String(clave),
      texto:
        typeof texto === 'string'
          ? texto
          : typeof texto === 'number' || typeof texto === 'boolean'
            ? String(texto)
            : '',
    }));
}

/** sellist "tabla:etiqueta:clave::filtro" → la etiqueta del registro elegido (solo identificadores). */
function sqlSellist(param: string | null, columna: string, prefijo: string): string | null {
  const [definicion] = opcionesDe(param).map((o) => o.valor);
  if (!definicion) return null;
  const [tabla, etiquetas, clave] = definicion.split(':');
  const etiqueta = (etiquetas ?? '').split('|')[0];
  const llave = clave || 'rowid';
  if (![tabla, etiqueta, llave].every((x) => x && IDENTIFICADOR.test(x))) return null;
  return `(SELECT x.${etiqueta} FROM ${prefijo}${tabla} x WHERE x.${llave} = ef.${columna} LIMIT 1)`;
}

/**
 * Columnas extra que Dolibarr deja mostrar en el listado y su expresión SQL (sobre el alias `ef`
 * de la tabla *_extrafields). Los nombres de columna se validan: nunca entra SQL de la base.
 */
export function columnasExtra(
  definiciones: DefinicionExtrafield[],
  ctx: ContextoCondicion,
  prefijo: string,
  /**
   * listado: los que Dolibarr muestra en listados (list ≠ 0 y |list| ≠ 3); ficha: los que muestra
   * en la ficha en consulta (|list| 1, 3, 4 o 5; 0 es oculto y 2 solo listado).
   */
  donde: 'listado' | 'ficha' = 'listado',
): Array<{ columna: ColumnaExtra; campo: CampoGrilla }> {
  const salida: Array<{ columna: ColumnaExtra; campo: CampoGrilla }> = [];
  for (const d of [...definiciones].sort((a, b) => a.pos - b.pos || a.name.localeCompare(b.name))) {
    if (!IDENTIFICADOR.test(d.name) || d.type === 'separate') continue;
    if (d.enabled && d.enabled.trim() !== '') {
      const v = evaluarCondicion(d.enabled, ctx);
      if (
        v === undefined ||
        !(v === true || (v !== false && v !== 0 && v !== '' && v !== '0' && v !== null))
      )
        continue;
    }
    const lista = d.list && d.list.trim() !== '' ? evaluarCondicion(d.list, ctx) : 0;
    const nLista = typeof lista === 'number' ? lista : lista === true ? 1 : Number(lista ?? 0) || 0;
    if (donde === 'listado' && (nLista === 0 || Math.abs(nLista) === 3)) continue;
    if (donde === 'ficha' && ![1, 3, 4, 5].includes(Math.abs(nLista))) continue;
    if (d.perms && d.perms.trim() !== '') {
      const p = evaluarCondicion(d.perms, ctx);
      if (p === undefined || p === false || p === 0 || p === null) continue;
    }
    const campo = `ex_${d.name}`;
    const base = {
      campo,
      etiqueta: d.label,
      tipoDolibarr: d.type,
      visible: nLista > 0,
      posicion: d.pos,
    };
    if (d.type === 'select' || d.type === 'radio') {
      const opciones = opcionesDe(d.param);
      salida.push({
        columna: { ...base, tipo: 'lista', opciones },
        campo: {
          sql: `COALESCE(ef.${d.name}, '')`,
          tipo: 'lista',
          valores: [...opciones.map((o) => o.valor), ''],
        },
      });
    } else if (d.type === 'boolean') {
      salida.push({
        columna: {
          ...base,
          tipo: 'lista',
          opciones: [
            { valor: '1', texto: 'Sí' },
            { valor: '0', texto: 'No' },
          ],
        },
        campo: { sql: `IF(ef.${d.name} = 1, '1', '0')`, tipo: 'lista', valores: ['1', '0'] },
      });
    } else if (d.type === 'sellist') {
      const sql = sqlSellist(d.param, d.name, prefijo) ?? `ef.${d.name}`;
      salida.push({ columna: { ...base, tipo: 'texto' }, campo: { sql, tipo: 'texto' } });
    } else if (TIPOS_NUMERO.has(d.type)) {
      salida.push({
        columna: { ...base, tipo: 'numero' },
        campo: { sql: `ef.${d.name}`, tipo: 'numero' },
      });
    } else if (TIPOS_FECHA.has(d.type)) {
      salida.push({
        columna: { ...base, tipo: 'fecha' },
        campo: { sql: `ef.${d.name}`, tipo: 'fecha' },
      });
    } else {
      salida.push({
        columna: { ...base, tipo: 'texto' },
        campo: { sql: `ef.${d.name}`, tipo: 'texto' },
      });
    }
  }
  return salida;
}

/** Constantes que usan las condiciones (para leerlas de una vez). */
export function constantesUsadas(expresiones: Array<string | null>): string[] {
  const nombres = new Set<string>();
  for (const e of expresiones) {
    if (!e) continue;
    for (const m of e.matchAll(/getDolGlobal(?:Int|String)\(\s*["']([A-Za-z0-9_]+)["']/g)) {
      nombres.add(m[1]);
    }
    for (const m of e.matchAll(/isModEnabled\(\s*["']([A-Za-z0-9_]+)["']/g)) {
      nombres.add(`MAIN_MODULE_${m[1].toUpperCase()}`);
    }
    for (const m of e.matchAll(/\$conf->global->([A-Za-z0-9_]+)/g)) nombres.add(m[1]);
  }
  return [...nombres];
}
