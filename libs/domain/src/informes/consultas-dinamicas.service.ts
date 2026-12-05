import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { phpEntero, phpHtmlEntityDecode, phpStrtolower, phpString, phpTrim } from '@erp/shared';
import { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';

type Json = Record<string, unknown>;
type Consulta = {
  filas: (sql: string) => Promise<Array<Record<string, unknown>>>;
  columnas: (sql: string) => Promise<string[]>;
};
type Resultado = { sql: string } | { error: string };

const errorJson = (status: HttpStatus, cuerpo: Json) => new HttpException(cuerpo, status);

/** `empty($v)` de PHP para valores de JSON. */
function vacio(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === 0 || v === '' || v === '0') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}
/** `isset($c['activo']) && !$c['activo']`. */
const inactivo = (o: Json) => o.activo !== undefined && o.activo !== null && vacio(o.activo);
const obj = (v: unknown): Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
/** Un arreglo de PHP: lista u objeto JSON, como pares [clave, valor] en orden. */
const pares = (v: unknown): [string | number, unknown][] =>
  Array.isArray(v)
    ? v.map((x, i) => [i, x])
    : v !== null && typeof v === 'object'
      ? Object.entries(v)
      : [];
const lista = (v: unknown): unknown[] => pares(v).map(([, x]) => x);
const s = (v: unknown, defecto = '') => (v === undefined || v === null ? defecto : phpString(v));
const bytes = (t: string) => Buffer.byteLength(t);
const esEscalar = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** `mysqli_real_escape_string` / `PDO::quote` sin las comillas. */
function escapar(valor: string): string {
  // eslint-disable-next-line no-control-regex -- NUL y SUB se escapan como en MySQL
  return valor.replace(/[\0\n\r\\'"\x1a]/g, (c) =>
    c === '\0' ? '\\0' : c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\x1a' ? '\\Z' : `\\${c}`,
  );
}

/** buildPlaceholder de apipos: "Fecha inicio" → ":fecha_inicio"; "" → ":param_2". */
export function nombreEntrada(titulo: string, indice: number): string {
  if (titulo === '') return `:param_${indice}`;
  let slug = phpStrtolower(phpTrim(titulo));
  slug = slug
    .replace(/[áàäâ]/gu, 'a')
    .replace(/[éèëê]/gu, 'e')
    .replace(/[íìïî]/gu, 'i')
    .replace(/[óòöô]/gu, 'o')
    .replace(/[úùüû]/gu, 'u')
    .replace(/[ñ]/gu, 'n')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `:${slug !== '' && slug !== '0' ? slug : `param_${indice}`}`;
}

const PROHIBIDAS_SELECT = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'REPLACE',
  'GRANT',
  'REVOKE',
  'RENAME',
  'LOAD',
  'CALL',
  'EXEC',
  'EXECUTE',
  'HANDLER',
  'LOCK',
  'UNLOCK',
  'SHUTDOWN',
  'FLUSH',
  'KILL',
  'PURGE',
  'RESET',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'DO',
  'OPTIMIZE',
  'REPAIR',
  'CHECKSUM',
  'ANALYZE',
];

/** esSelectSeguro de apipos: la consulta es un SELECT puro, sin escrituras ni varias sentencias. */
export function esSelectSeguro(sql: string): boolean {
  const t = phpHtmlEntityDecode(sql).replace(/^[\s]+/, '');
  if (!/^SELECT\b/i.test(t)) return false;
  const limpio = t.replace(/[; \t\n\r]+$/, '');
  if (/;\s*\S/i.test(limpio)) return false;
  if (PROHIBIDAS_SELECT.some((kw) => new RegExp(`\\b${kw}\\b`, 'i').test(t))) return false;
  if (/\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(t)) return false;
  return !/\bSET\s+@/i.test(t);
}

function valorWhereSeguro(v: unknown): boolean {
  if (!esEscalar(v)) return false;
  const t = phpString(v);
  if (t.includes('`')) return false;
  return !/\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|REPLACE|GRANT|REVOKE|UNION\s+SELECT|INTO\s+OUTFILE|INTO\s+DUMPFILE|LOAD_FILE|SLEEP\s*\(|BENCHMARK\s*\()/i.test(
    t,
  );
}

function aliasSeguro(alias: string): boolean {
  if (alias === '' || bytes(alias) > 200) return false;
  // eslint-disable-next-line no-control-regex -- igual que aliasSeguro de apipos
  return !/[`"'\x00\r\n;\\]/.test(alias);
}

function validarExpresionManual(expresion: string): boolean {
  const e = phpTrim(expresion);
  if (e === '' || bytes(e) > 500) return false;
  if (e.includes(';') || e.includes('--') || e.includes('/*') || e.includes('*/')) return false;
  if (
    /\b(SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|REPLACE|GRANT|REVOKE|RENAME|LOAD_FILE|LOAD|HANDLER|LOCK|UNLOCK|SHUTDOWN|FLUSH|KILL|CALL|EXEC|EXECUTE|UNION|BENCHMARK|SLEEP|INFORMATION_SCHEMA|PERFORMANCE_SCHEMA)\b/i.test(
      e,
    )
  ) {
    return false;
  }
  return !/\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(e);
}

export function validarExpresionFiltro(expresion: string): boolean {
  const e = phpTrim(expresion);
  if (e === '' || bytes(e) > 2000) return false;
  if (e.includes(';') || e.includes('--') || e.includes('/*') || e.includes('*/')) return false;
  if (
    /\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|REPLACE|GRANT|REVOKE|RENAME|LOAD_FILE|LOAD|HANDLER|LOCK|UNLOCK|SHUTDOWN|FLUSH|KILL|CALL|EXEC|EXECUTE|BENCHMARK|SLEEP|INFORMATION_SCHEMA|PERFORMANCE_SCHEMA|MYSQL\.)\b/i.test(
      e,
    )
  ) {
    return false;
  }
  if (/\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(e)) return false;
  if (/\bSELECT\b/i.test(e)) {
    let nivel = 0;
    let maximo = 0;
    for (const c of e) {
      if (c === '(') maximo = Math.max(maximo, ++nivel);
      else if (c === ')' && --nivel < 0) return false;
    }
    if (nivel !== 0 || maximo < 1) return false;
  }
  return true;
}

/** mapaAliasDeSql: tabla física → alias usado en el SQL (la primera aparición gana). */
function mapaAlias(sql: string): Map<string, string> {
  const mapa = new Map<string, string>();
  const reservadas = new Set([
    'ON',
    'LEFT',
    'RIGHT',
    'INNER',
    'OUTER',
    'FULL',
    'CROSS',
    'JOIN',
    'WHERE',
    'GROUP',
    'ORDER',
    'LIMIT',
    'HAVING',
    'UNION',
    'USING',
    'AND',
    'OR',
    'AS',
    'SET',
  ]);
  for (const m of sql.matchAll(
    /\b(?:FROM|JOIN)\s+`?([A-Za-z0-9_]+)`?(?:\s+(?:AS\s+)?`?([A-Za-z0-9_]+)`?)?/gi,
  )) {
    const tabla = m[1];
    let alias = m[2] ?? '';
    if (alias !== '' && reservadas.has(alias.toUpperCase())) alias = '';
    if (!mapa.has(tabla)) mapa.set(tabla, alias !== '' ? alias : tabla);
  }
  return mapa;
}

/** cortarPorKeyword: corta en la primera aparición de primer nivel (fuera de (), `` y ''). */
function cortarPor(texto: string, palabra: string): { antes: string; despues: string } {
  const patron = new RegExp(`^${palabra.replace(' ', '\\s+')}\\b`, 'i');
  let nivel = 0;
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '(') {
      nivel++;
      i++;
      continue;
    }
    if (c === ')') {
      nivel--;
      i++;
      continue;
    }
    if (c === '`') {
      const fin = texto.indexOf('`', i + 1);
      if (fin < 0) break;
      i = fin + 1;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < texto.length) {
        if (texto[j] === '\\') {
          j += 2;
          continue;
        }
        if (texto[j] === "'") break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (nivel === 0 && /\s/.test(c)) {
      const m = patron.exec(texto.slice(i + 1));
      if (m) {
        return {
          antes: phpTrim(texto.slice(0, i)),
          despues: phpTrim(texto.slice(i + 1 + m[0].length)),
        };
      }
    }
    i++;
  }
  return { antes: texto, despues: '' };
}

/** inyectarWhereEnSql: agrega la condición al WHERE general reordenando GROUP/HAVING/ORDER/LIMIT. */
function inyectarWhere(sql: string, condicion: string): string {
  if (condicion === '') return sql;
  let t = phpTrim(phpTrim(sql).replace(/;+\s*$/, ''));
  const partes: Record<string, string> = {};
  for (const kw of ['LIMIT', 'ORDER BY', 'HAVING', 'GROUP BY', 'WHERE']) {
    const corte = cortarPor(t, kw);
    t = corte.antes;
    partes[kw] = corte.despues;
  }
  let salida = `${t}\nWHERE ${condicion}`;
  if (partes.WHERE !== '') salida += ` AND (${partes.WHERE})`;
  if (partes['GROUP BY'] !== '') salida += `\nGROUP BY ${partes['GROUP BY']}`;
  if (partes.HAVING !== '') salida += `\nHAVING ${partes.HAVING}`;
  if (partes['ORDER BY'] !== '') salida += `\nORDER BY ${partes['ORDER BY']}`;
  if (partes.LIMIT !== '') salida += `\nLIMIT ${partes.LIMIT}`;
  return salida;
}

/** condicionesWhereASql: items del WHERE a SQL, con el alias de cada tabla en el propio SQL. */
function condicionesASql(items: Json[], sql: string): string {
  const alias = mapaAlias(sql);
  const partes: string[] = [];
  for (const w of items) {
    let c: string;
    if (!vacio(w.manual)) {
      c = `(${w.expresion === undefined || w.expresion === null ? '1=1' : phpString(w.expresion)})`;
    } else {
      if (vacio(w.tabla) || vacio(w.campo)) continue;
      const tabla = phpString(w.tabla);
      const columna = `\`${alias.get(tabla) ?? tabla}\`.\`${phpString(w.campo)}\``;
      const op = s(w.operador, '=');
      if (op === 'IS NULL' || op === 'IS NOT NULL') c = `${columna} ${op}`;
      else if (op === 'IN' || op === 'NOT IN') {
        const crudo = w.valor ?? '';
        const valores = (
          Array.isArray(crudo)
            ? crudo
            : phpString(crudo)
                .split(',')
                .map((x) => phpTrim(x))
        ).filter((x) => phpTrim(phpString(x)) !== '');
        if (valores.length === 0) continue;
        c = `${columna} ${op} (${valores.map((x) => `'${escapar(phpString(x))}'`).join(', ')})`;
      } else c = `${columna} ${op} '${escapar(s(w.valor))}'`;
    }
    const conj = s(w.conj, 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
    partes.push((partes.length === 0 ? '' : ` ${conj} `) + c);
  }
  return partes.length === 0 ? '' : `(${partes.join('')})`;
}

/**
 * Consultas dinámicas del módulo informes para la App
 * (InformeDinamicoService de apipos, puerto de ConsultadinamicaApi de Dolibarr).
 *
 * Corrige apipos (S5):
 * - todo el SQL de este módulo (opciones, conteo, columnas y datos) corre en
 *   una transacción READ ONLY con límite de tiempo (15 s por SELECT): aunque una
 *   validación dejara pasar algo, no puede escribir ni dejar la base ocupada;
 * - un error al ejecutar ya no devuelve el SQL ni el mensaje de MySQL (queda en el log);
 * - una consulta de opciones inválida deja la lista vacía (apipos respondía 500
 *   y tumbaba el listado completo).
 */
@Injectable()
export class ConsultasDinamicasService {
  private readonly logger = new Logger(ConsultasDinamicasService.name);

  constructor(private readonly repositorio: ConsultasDinamicasRepositorio) {}

  async listar(app: unknown) {
    const filtro = typeof app === 'string' ? app : null;
    return this.repositorio.soloLectura(async (c) => {
      const consultas = [];
      for (const fila of await this.repositorio.todas()) {
        const p = this.payload(fila.payload);
        if (!p) continue;
        const paraApp = p.para_app ?? '';
        if (paraApp === '') continue;
        if (filtro !== null && filtro !== '' && paraApp !== filtro) continue;
        consultas.push(
          await this.item(
            c,
            phpEntero(fila.rowid),
            s(fila.nombre),
            fila.descripcion ?? null,
            paraApp,
            p,
          ),
        );
      }
      return { total: consultas.length, consultas };
    });
  }

  async obtener(rowid: number) {
    const { fila, p } = await this.cargar(rowid);
    return this.repositorio.soloLectura((c) =>
      this.item(c, rowid, s(fila.nombre), fila.descripcion ?? null, p.para_app, p),
    );
  }

  async ejecutar(rowid: number, entrada: Json) {
    const { fila, p } = await this.cargar(rowid);
    const entradas: Record<string, unknown> = {};
    const crudas = entrada.entradas ?? [];
    for (const [k, v] of esEscalar(crudas) ? [[0, crudas] as const] : pares(crudas)) {
      entradas[String(k).replace(/^:+/, '')] = v;
    }
    const limiteEntrada = phpEntero(entrada.limit ?? 0);
    const desplazamiento = Math.max(0, phpEntero(entrada.offset ?? 0));
    const ordenarPor = phpTrim(phpString(entrada.order_by ?? ''));
    let direccion = phpTrim(phpString(entrada.order_dir ?? 'ASC')).toUpperCase();
    const busqueda = phpTrim(phpString(entrada.search ?? ''));
    if (direccion !== 'ASC' && direccion !== 'DESC') direccion = 'ASC';
    let limite = limiteEntrada > 0 ? Math.min(limiteEntrada, 5000) : phpEntero(p.limit ?? 200);
    if (limite < 1) limite = 200;

    const resultado = await this.construirSql(p, entradas);
    if ('error' in resultado) throw errorJson(HttpStatus.BAD_REQUEST, resultado);
    const base = resultado.sql;

    const meta = new Map<string, { formato: unknown; ancho: number; fija: unknown }>();
    for (const campo of lista(p.campos)) {
      const c = obj(campo);
      if (inactivo(c)) continue;
      const clave = !vacio(c.manual) ? s(c.alias) : s(c.alias ?? c.campo);
      if (clave === '') continue;
      meta.set(clave, {
        formato: c.formato ?? '',
        ancho: phpEntero(c.ancho ?? 0),
        fija: c.fija ?? '',
      });
    }

    try {
      return await this.repositorio.soloLectura(async (c) => {
        const nombres = (await c.columnas(`SELECT * FROM (${base}) AS _cd_cols LIMIT 0`)).filter(
          (n) => n !== '',
        );
        let filtro = '';
        if (busqueda !== '' && nombres.length > 0) {
          const like = escapar(`%${busqueda.replace(/[%_\\]/g, (x) => `\\${x}`)}%`);
          filtro = ` WHERE (${nombres.map((n) => `\`${n.replace(/`/g, '``')}\` LIKE '${like}'`).join(' OR ')})`;
        }
        const orden =
          ordenarPor !== '' && nombres.includes(ordenarPor)
            ? ` ORDER BY \`${ordenarPor.replace(/`/g, '``')}\` ${direccion}`
            : '';
        const [conteo] = await c.filas(
          `SELECT COUNT(*) AS _cd_total FROM (${base}) AS _cd_count${filtro}`,
        );
        const filas = await c.filas(
          `SELECT * FROM (${base}) AS _cd_base${filtro}${orden} LIMIT ${limite} OFFSET ${desplazamiento}`,
        );
        return {
          consulta: { rowid, nombre: fila.nombre },
          columnas: nombres.map((nombre) => ({
            nombre,
            ...(meta.get(nombre) ?? { formato: '', ancho: 0, fija: '' }),
          })),
          total: phpEntero(conteo?._cd_total ?? 0),
          filas,
        };
      });
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.logger.warn(
        `consultadinamica: falló la consulta ${rowid} (${(e as { code?: string }).code ?? (e as Error).name})`,
      );
      throw errorJson(HttpStatus.INTERNAL_SERVER_ERROR, {
        error: 'Error al ejecutar la consulta.',
      });
    }
  }

  private payload(crudo: unknown): (Json & { para_app?: string }) | null {
    try {
      const p: unknown = JSON.parse(s(crudo));
      return p !== null && typeof p === 'object' ? (p as Json & { para_app?: string }) : null;
    } catch {
      return null;
    }
  }

  private async cargar(rowid: number) {
    const fila = await this.repositorio.una(rowid);
    if (!fila) throw errorJson(HttpStatus.NOT_FOUND, { error: 'Consulta no encontrada' });
    const p = this.payload(fila.payload);
    if (!p) throw errorJson(HttpStatus.BAD_REQUEST, { error: 'Payload inválido' });
    if ((p.para_app ?? '') === '') {
      throw errorJson(HttpStatus.FORBIDDEN, {
        error: 'Esta consulta no está marcada para uso en App',
      });
    }
    return { fila, p: p as Json & { para_app: string } };
  }

  private async item(
    c: Consulta,
    rowid: number,
    nombre: string,
    descripcion: unknown,
    paraApp: unknown,
    p: Json,
  ) {
    const entradas = [];
    for (const [i, crudo] of pares(p.where)) {
      const w = obj(crudo);
      if (vacio(w.esEntrada)) continue;
      const entrada: Json = {
        indice: i,
        placeholder: nombreEntrada(s(w.entradaTitulo), phpEntero(i)),
        titulo: w.entradaTitulo ?? '',
        tipo: w.entradaTipo ?? 'texto',
        campo: !vacio(w.manual) ? '' : `${s(w.tabla)}.${s(w.campo)}`,
        operador: w.operador ?? '=',
        valor_default: w.valor ?? '',
        opciones: null,
      };
      if ((w.entradaTipo ?? '') === 'select' && !vacio(w.entradaOpciones)) {
        const opciones = obj(w.entradaOpciones);
        if ((opciones.tipo ?? '') === 'manual') entrada.opciones = opciones.manual ?? [];
        else if ((opciones.tipo ?? '') === 'consulta' && !vacio(opciones.consulta)) {
          entrada.opciones = await this.opciones(c, s(opciones.consulta));
          entrada.opciones_consulta = opciones.consulta;
        }
      }
      entradas.push(entrada);
    }
    const plantilla = await this.construirSql(p, {}, true);
    const columnas = [];
    for (const campo of lista(p.campos)) {
      const col = obj(campo);
      if (inactivo(col)) continue;
      const nombreCol = !vacio(col.manual) ? s(col.alias) : s(col.alias ?? col.campo);
      if (nombreCol === '') continue;
      columnas.push({
        nombre: nombreCol,
        formato: col.formato ?? '',
        ancho: phpEntero(col.ancho ?? 0),
        fija: col.fija ?? '',
      });
    }
    return {
      rowid,
      nombre,
      descripcion,
      para_app: paraApp,
      tipo: p.tipoConsulta ?? 'dinamica',
      columnas,
      entradas,
      sql_plantilla: 'sql' in plantilla ? plantilla.sql : null,
      sql_error: 'error' in plantilla ? plantilla.error : null,
    };
  }

  /** ejecutarOpcionesSql: [valor, etiqueta] de las 2 primeras columnas, hasta 500. */
  private async opciones(c: Consulta, sql: string) {
    if (!esSelectSeguro(sql)) return [];
    try {
      return (await c.filas(`${sql} LIMIT 500`)).map((fila) => {
        const v = Object.values(fila);
        return {
          valor: s(v[0]),
          etiqueta: s(v[1] ?? v[0] ?? ''),
        };
      });
    } catch (e) {
      this.logger.warn(`consultadinamica: falló una consulta de opciones (${(e as Error).name})`);
      return [];
    }
  }

  private async identificadorValido(tabla: unknown, columna?: unknown): Promise<boolean> {
    const t = s(tabla);
    if (!/^[A-Za-z0-9_]+$/.test(t)) return false;
    if (columna === undefined) return this.repositorio.existe(t, null);
    const col = s(columna);
    if (!/^[A-Za-z0-9_]+$/.test(col)) return false;
    return this.repositorio.existe(t, col);
  }

  /** construirSql de apipos: el SQL final a partir del payload guardado. */
  private async construirSql(
    p: Json,
    entradas: Record<string, unknown>,
    conPlaceholders = false,
  ): Promise<Resultado> {
    const tipo = p.tipoConsulta ?? 'dinamica';
    if (tipo === 'sql') {
      let sql = phpTrim(s(p.sqlAvanzado));
      if (sql === '') return { error: 'SQL vacío' };
      if (!conPlaceholders) {
        const activos = this.resolverEntradasSql(lista(p.where).map(obj), entradas, p.where).filter(
          (w) => (w.activo ?? true) !== false,
        );
        const sub = this.sustituirVariables(sql, activos);
        sql = inyectarWhere(sub.sql, condicionesASql(sub.resto, sub.sql));
      }
      return esSelectSeguro(sql) ? { sql } : { error: 'El SQL no es un SELECT puro' };
    }
    if (tipo === 'procedimiento') {
      const cuerpo = phpTrim(s(p.procCuerpo));
      if (cuerpo === '') return { error: 'Cuerpo del procedimiento vacío' };
      const interno = phpTrim(
        cuerpo.replace(/^\s*BEGIN\b/i, '').replace(/\bEND\s*;?\s*$/i, ''),
      ).replace(/[; \t\n\r]+$/, '');
      return esSelectSeguro(interno)
        ? { sql: interno }
        : { error: 'El procedimiento solo puede contener SELECT' };
    }
    if (!vacio(p.rawSql)) {
      const sql = phpTrim(s(p.rawSql));
      return esSelectSeguro(sql) ? { sql } : { error: 'rawSql no es un SELECT puro' };
    }

    const tablas = lista(p.tablasVisibles ?? p.tablas ?? []).map((t) => s(t));
    const campos = lista(p.campos)
      .map(obj)
      .filter((c) => !inactivo(c));
    const joins = lista(p.joins).map(obj);
    const where = pares(p.where);
    const agrupar = lista(p.groupBy)
      .map(obj)
      .filter((g) => !inactivo(g));
    const ordenar = lista(p.orderBy)
      .map(obj)
      .filter((o) => !inactivo(o));
    if (campos.length === 0 || tablas.length === 0) return { error: 'Sin campos o tablas' };
    for (const t of tablas) {
      if (!(await this.identificadorValido(t))) return { error: `Tabla inválida: ${t}` };
    }

    const select: string[] = [];
    for (const c of campos) {
      if (!vacio(c.manual)) {
        const exp = phpTrim(
          s(c.expresion)
            .replace(/--[^\n]*/g, '')
            .replace(/\/\*[\s\S]*?\*\//g, ''),
        );
        if (exp === '' || !validarExpresionManual(exp)) continue;
        const alias = s(c.alias);
        select.push(`(${exp})${alias !== '' && aliasSeguro(alias) ? ` AS \`${alias}\`` : ''}`);
        continue;
      }
      const t = s(c.tabla);
      const f = s(c.campo);
      const fn = s(c.funcion).toUpperCase();
      if (!(await this.identificadorValido(t, f))) return { error: `Campo inválido: ${t}.${f}` };
      let expr = `\`${t}\`.\`${f}\``;
      if (['SUM', 'COUNT', 'AVG', 'MIN', 'MAX'].includes(fn)) expr = `${fn}(${expr})`;
      const alias = s(c.alias);
      if (alias !== '' && aliasSeguro(alias)) expr += ` AS \`${alias}\``;
      select.push(expr);
    }
    if (select.length === 0) return { error: 'Sin columnas válidas' };

    // FROM + JOINs
    let desde = `\`${tablas[0]}\``;
    const enFrom = [tablas[0]];
    let pendientes = tablas.slice(1);
    while (pendientes.length > 0) {
      let progreso = false;
      const quedan: string[] = [];
      for (const t of pendientes) {
        let union: { src: string; srcCol: string; dstCol: string } | null = null;
        for (const j of joins) {
          const [ta, fa, tb, fb] = [s(j.tabla_a), s(j.campo_a), s(j.tabla_b), s(j.campo_b)];
          if (
            !(await this.identificadorValido(ta, fa)) ||
            !(await this.identificadorValido(tb, fb))
          ) {
            continue;
          }
          if (tb === t && enFrom.includes(ta)) {
            union = { src: ta, srcCol: fa, dstCol: fb };
            break;
          }
          if (ta === t && enFrom.includes(tb)) {
            union = { src: tb, srcCol: fb, dstCol: fa };
            break;
          }
        }
        if (union) {
          desde += ` LEFT JOIN \`${t}\` ON \`${union.src}\`.\`${union.srcCol}\` = \`${t}\`.\`${union.dstCol}\``;
          enFrom.push(t);
          progreso = true;
        } else quedan.push(t);
      }
      pendientes = quedan;
      if (!progreso) return { error: `Sin JOIN para tabla: ${pendientes[0]}` };
    }

    // WHERE
    const operadores = [
      '=',
      '!=',
      '>',
      '<',
      '>=',
      '<=',
      'LIKE',
      'NOT LIKE',
      'IS NULL',
      'IS NOT NULL',
    ];
    const partes: string[] = [];
    for (const [n, [idx, crudo]] of where.entries()) {
      const w = obj(crudo);
      let conj = s(w.conj, 'AND').toUpperCase();
      if (conj !== 'AND' && conj !== 'OR') conj = 'AND';
      const pre = n === 0 ? '' : ` ${conj} `;
      if (!vacio(w.manual)) {
        let exp = s(w.expresion);
        if (!vacio(w.esEntrada)) {
          const ph = nombreEntrada(s(w.entradaTitulo), phpEntero(idx));
          if (conPlaceholders) {
            partes.push(`${pre}(${ph})`);
            continue;
          }
          const real = entradas[ph.slice(1)] ?? null;
          if (real !== null) {
            if (!valorWhereSeguro(real)) return { error: `Valor inválido para ${ph}` };
            if (exp.includes(ph)) exp = exp.split(ph).join(`'${escapar(phpString(real))}'`);
          }
        }
        if (!validarExpresionFiltro(exp)) return { error: `Expresión WHERE rechazada: ${exp}` };
        partes.push(`${pre}(${exp})`);
        continue;
      }
      const t = s(w.tabla);
      const f = s(w.campo);
      const op = s(w.operador, '=');
      const v = w.valor ?? '';
      if (!(await this.identificadorValido(t, f)))
        return { error: `Campo WHERE inválido: ${t}.${f}` };
      if (!operadores.includes(op)) return { error: `Operador inválido: ${op}` };
      if (op === 'IS NULL' || op === 'IS NOT NULL') {
        partes.push(`${pre}\`${t}\`.\`${f}\` ${op}`);
        continue;
      }
      if (!vacio(w.esEntrada)) {
        const ph = nombreEntrada(s(w.entradaTitulo), phpEntero(idx));
        if (conPlaceholders) partes.push(`${pre}\`${t}\`.\`${f}\` ${op} ${ph}`);
        else {
          const real = entradas[ph.slice(1)] ?? v;
          if (!valorWhereSeguro(real)) return { error: `Valor inválido para ${ph}` };
          partes.push(`${pre}\`${t}\`.\`${f}\` ${op} '${escapar(phpString(real))}'`);
        }
        continue;
      }
      if (!valorWhereSeguro(v)) return { error: 'Valor WHERE rechazado por seguridad' };
      partes.push(`${pre}\`${t}\`.\`${f}\` ${op} '${escapar(phpString(v))}'`);
    }
    const whereSql = partes.length > 0 ? ` WHERE ${partes.join('')}` : '';

    const grupos: string[] = [];
    for (const g of agrupar) {
      if (!vacio(g.manual)) {
        const exp = s(g.expresion);
        if (!validarExpresionFiltro(exp)) return { error: `Expresión GROUP BY rechazada: ${exp}` };
        grupos.push(`(${exp})`);
        continue;
      }
      const t = s(g.tabla);
      const f = s(g.campo);
      if (!(await this.identificadorValido(t, f)))
        return { error: `Campo GROUP inválido: ${t}.${f}` };
      grupos.push(`\`${t}\`.\`${f}\``);
    }
    const orden: string[] = [];
    for (const o of ordenar) {
      let dir = s(o.dir, 'ASC').toUpperCase();
      if (dir !== 'ASC' && dir !== 'DESC') dir = 'ASC';
      if (!vacio(o.manual)) {
        const exp = s(o.expresion);
        if (!validarExpresionFiltro(exp)) return { error: `Expresión ORDER BY rechazada: ${exp}` };
        orden.push(`(${exp}) ${dir}`);
        continue;
      }
      const t = s(o.tabla);
      const f = s(o.campo);
      if (!(await this.identificadorValido(t, f)))
        return { error: `Campo ORDER inválido: ${t}.${f}` };
      orden.push(`\`${t}\`.\`${f}\` ${dir}`);
    }
    const sql =
      `SELECT ${select.join(', ')} FROM ${desde}${whereSql}` +
      (grupos.length > 0 ? ` GROUP BY ${grupos.join(', ')}` : '') +
      (orden.length > 0 ? ` ORDER BY ${orden.join(', ')}` : '');
    return esSelectSeguro(sql) ? { sql } : { error: 'SQL generado rechazado por seguridad' };
  }

  /** resolverWhereEntradasParaSql de apipos (tipoConsulta "sql"). */
  private resolverEntradasSql(
    where: Json[],
    entradas: Record<string, unknown>,
    crudo: unknown,
  ): Json[] {
    const indices = pares(crudo).map(([i]) => i);
    const salida: Json[] = [];
    where.forEach((w, n) => {
      if (vacio(w.esEntrada)) {
        salida.push(w);
        return;
      }
      const clave = nombreEntrada(s(w.entradaTitulo), phpEntero(indices[n])).slice(1);
      const valor = entradas[clave] ?? null;
      const tipo = w.entradaTipo ?? 'texto';
      if (tipo === 'fecha_rango') {
        let desde: string;
        let hasta = '';
        if (valor !== null && typeof valor === 'object') {
          const r = obj(valor);
          desde = phpTrim(s(r.desde));
          hasta = phpTrim(s(r.hasta));
        } else desde = phpTrim(s(valor));
        if (desde === '' && hasta === '') {
          salida.push({ ...w, activo: false });
          return;
        }
        if (desde !== '') salida.push({ ...w, operador: '>=', valor: desde });
        if (hasta !== '') {
          salida.push({
            ...w,
            operador: '<=',
            valor: `${hasta} 23:59:59`,
            conj: desde !== '' ? 'AND' : (w.conj ?? 'AND'),
          });
        }
        return;
      }
      const esArreglo = valor !== null && typeof valor === 'object';
      const v = esArreglo ? lista(valor).filter((x) => phpTrim(s(x)) !== '') : valor;
      const sinValor = esArreglo
        ? (v as unknown[]).length === 0
        : v === null || phpTrim(s(v)) === '';
      if (sinValor) {
        salida.push({ ...w, activo: false });
        return;
      }
      if (esArreglo) {
        const op = ['!=', 'NOT LIKE'].includes(s(w.operador, '=')) ? 'NOT IN' : 'IN';
        salida.push({ ...w, operador: op, valor: v });
        return;
      }
      if (tipo === 'fecha' && s(w.operador, '=') === '=' && vacio(w.manual)) {
        salida.push({ ...w, operador: '>=', valor: v });
        salida.push({ ...w, operador: '<=', valor: `${s(v)} 23:59:59`, conj: 'AND' });
        return;
      }
      salida.push({ ...w, valor: v });
    });
    return salida;
  }

  /** sustituirVariablesEnSql: cada $_WHEREn por la condición de los items que la referencian. */
  private sustituirVariables(sql: string, activos: Json[]): { sql: string; resto: Json[] } {
    const porVariable = new Map<string, Json[]>();
    const resto: Json[] = [];
    for (const w of activos) {
      const crudas = w.sqlVar ?? [];
      const vars = (
        Array.isArray(crudas) ? crudas : crudas !== null && crudas !== '' ? [crudas] : []
      ).filter(
        (v): v is string =>
          typeof v === 'string' &&
          /^\$_WHERE\d+$/.test(v) &&
          new RegExp(`${v.replace(/\$/g, '\\$')}(?!\\d)`).test(sql),
      );
      if (vars.length > 0)
        for (const v of vars) porVariable.set(v, [...(porVariable.get(v) ?? []), w]);
      else resto.push(w);
    }
    const coincidencias = [...sql.matchAll(/\$_WHERE\d+/g)];
    if (coincidencias.length === 0) return { sql, resto };
    let salida = '';
    let cursor = 0;
    for (const m of coincidencias) {
      const nombre = m[0];
      const pos = m.index;
      salida += sql.slice(cursor, pos);
      const grupo = porVariable.get(nombre) ?? [];
      const cond = grupo.length > 0 ? condicionesASql(grupo, sql) : '';
      const antes = sql.slice(0, pos).replace(/\s+$/, '');
      const sola = antes === '' || /(?:\bWHERE|\bAND|\bOR|\bON|\bHAVING|\()$/i.test(antes);
      salida += sola ? (cond !== '' ? cond : '1=1') : cond !== '' ? `AND ${cond}` : '';
      cursor = pos + nombre.length;
    }
    return { sql: salida + sql.slice(cursor), resto };
  }
}
