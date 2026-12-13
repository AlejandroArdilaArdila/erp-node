import {
  type CampoConsulta,
  type FiltroConsulta,
  type FuncionCampo,
  type GrupoConsulta,
  type JoinConsulta,
  LIMITE_INICIAL,
  LIMITE_MAXIMO,
  type Operador,
  type OrdenConsulta,
  type PayloadConsulta,
} from './generador-modelo';

/**
 * SQL → constructor visual: port de parsearImportSql y detectarTipoDesdeSQL de
 * custom/informes/js/consulta_dinamica.js (lo que hace «Usar en el editor» de la IA y la
 * importación de SQL). Lo que el constructor no puede representar tal cual (UNION, tablas
 * derivadas, la misma tabla dos veces, varias sentencias) se queda en modo SQL.
 *
 * Mejora sobre Dolibarr: los alias de tabla también se traducen dentro de las expresiones
 * calculadas, los filtros manuales, el agrupar y el ordenar (allá quedaban `f.campo` y la
 * consulta fallaba al ejecutarla en el constructor).
 */

export type TipoDetectado = 'dinamica' | 'sql';

export interface Deteccion {
  tipo: TipoDetectado;
  /** Por qué se recomienda SQL (vacío si va al constructor). */
  motivo: string;
  /** El payload del constructor, si se pudo convertir. */
  payload: PayloadConsulta | null;
  /** Diferencias que el usuario debe conocer (p. ej. INNER JOIN → LEFT JOIN). */
  avisos: string[];
}

type Resultado = { payload: PayloadConsulta; avisos: string[] } | { error: string };

const PALABRAS_SQL =
  /^(LEFT|RIGHT|INNER|OUTER|FULL|JOIN|CROSS|ON|WHERE|GROUP|ORDER|LIMIT|HAVING|BY|AS|AND|OR|IS|NOT|NULL|LIKE|IN|BETWEEN|UNION|ASC|DESC|USING)$/i;

/** ¿Va al constructor o a modo SQL? Si va al constructor, trae el payload listo. */
export function detectarTipo(sql: string): Deteccion {
  const s = sinComentarios(sql);
  const sql_ = (motivo: string): Deteccion => ({
    tipo: 'sql',
    motivo,
    payload: null,
    avisos: [],
  });
  if (!s) return sql_('No hay SQL.');
  const sentencias = splitNivelSuperior(s.replace(/;+\s*$/, ''), ';');
  if (sentencias.length > 1) return sql_('Tiene varias sentencias.');
  if (/^\s*WITH\b/i.test(s)) return sql_('Usa WITH (consultas con nombre).');
  if (tieneEnNivelSuperior(s, /^UNION\b/i)) return sql_('Combina consultas con UNION.');
  if (/\b(FROM|JOIN)\s*\(\s*SELECT\b/i.test(s)) {
    return sql_('Usa una subconsulta como tabla (FROM/JOIN (SELECT …)).');
  }
  const r = convertirSql(s);
  if ('error' in r) return sql_(r.error);
  return { tipo: 'dinamica', motivo: '', payload: r.payload, avisos: r.avisos };
}

/** parsearImportSql: el payload del constructor, o el motivo por el que no se puede. */
export function convertirSql(texto: string): Resultado {
  let s = sinComentarios(texto)
    .replace(/\{\$[A-Za-z0-9_]+\}/g, 'llx_')
    .replace(/;+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return { error: 'No hay SQL.' };
  if (!/^SELECT\s/i.test(s)) return { error: 'La consulta debe empezar con SELECT.' };
  if (/^SELECT\s+DISTINCT\b/i.test(s)) return { error: 'Usa SELECT DISTINCT.' };

  let limit = LIMITE_INICIAL;
  const mLimit = /\sLIMIT\s+(\d+)(\s*,\s*\d+)?\s*$/i.exec(s);
  if (mLimit) {
    if (mLimit[2]) return { error: 'Usa LIMIT con desplazamiento.' };
    limit = Math.min(LIMITE_MAXIMO, Math.max(1, parseInt(mLimit[1] ?? '', 10) || LIMITE_INICIAL));
    s = s.slice(0, mLimit.index).trim();
  }

  const orden = cortarPorPalabra(s, 'ORDER BY');
  const tener = cortarPorPalabra(orden.antes, 'HAVING');
  const grupo = cortarPorPalabra(tener.antes, 'GROUP BY');
  const donde = cortarPorPalabra(grupo.antes, 'WHERE');
  const desde = cortarPorPalabra(donde.antes, 'FROM');
  if (!desde.despues) return { error: 'Falta la cláusula FROM.' };

  const from = parsearFrom(desde.despues);
  if ('error' in from) return from;
  const { tablas, joins, alias, avisos } = from;
  const tablaUnica = tablas.length === 1 ? (tablas[0] ?? '') : '';
  const expr = (e: string) => resolverAliasEnExpresion(e, alias);

  const campos = parsearSelect(desde.antes.replace(/^\s*SELECT\s+/i, ''), tablaUnica, alias, expr);
  if (!campos.length) return { error: 'No se detectaron columnas en el SELECT.' };
  if (campos.some((c) => !c.manual && c.tabla && !tablas.includes(c.tabla))) {
    return { error: 'Una columna usa una tabla que no está en el FROM.' };
  }

  const aliasSelect = new Set(
    campos.map((c) => (c.alias || (!c.manual ? c.campo : '') || '').trim()).filter(Boolean),
  );
  const where = donde.despues
    ? parsearWhere(donde.despues, tablaUnica, alias, aliasSelect, expr)
    : [];
  const groupBy = grupo.despues
    ? parsearLista(grupo.despues, tablaUnica, alias, aliasSelect, expr)
    : [];
  const having = tener.despues
    ? [{ manual: true, expresion: expr(tener.despues), conj: 'AND', activo: true }]
    : [];
  const orderBy = orden.despues
    ? parsearOrden(orden.despues, tablaUnica, alias, aliasSelect, expr)
    : [];

  return {
    payload: {
      tipoConsulta: 'dinamica',
      tablasVisibles: tablas,
      campos,
      joins,
      where,
      groupBy,
      having,
      orderBy,
      limit,
    },
    avisos,
  };
}

// ── Lectura a nivel superior (fuera de paréntesis, backticks y textos) ──

function sinComentarios(sql: string): string {
  return (sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim();
}

/**
 * Recorre `s` llamando a `visitar(i, profundidad)` en cada carácter fuera de backticks y textos.
 * Si `visitar` devuelve true, se detiene y devuelve ese índice.
 */
function recorrer(s: string, visitar: (i: number, prof: number) => boolean): number {
  let prof = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '`') {
      const fin = s.indexOf('`', i + 1);
      if (fin < 0) break;
      i = fin + 1;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2;
          continue;
        }
        if (s[j] === c) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === '(') prof++;
    else if (c === ')') prof--;
    else if (visitar(i, prof)) return i;
    i++;
  }
  return -1;
}

/** cortarPorKeyword: corta en la primera aparición a nivel superior de la palabra. */
function cortarPorPalabra(s: string, palabra: string): { antes: string; despues: string } {
  const re = new RegExp('^' + palabra.replace(/ /g, '\\s+') + '\\b', 'i');
  let largo = 0;
  const i = recorrer(s, (i, prof) => {
    if (prof !== 0 || !/\s/.test(s[i] ?? '')) return false;
    const m = re.exec(s.slice(i + 1));
    if (!m) return false;
    largo = m[0].length;
    return true;
  });
  if (i < 0) return { antes: s, despues: '' };
  return { antes: s.slice(0, i).trim(), despues: s.slice(i + 1 + largo).trim() };
}

/** splitTopNivel. */
function splitNivelSuperior(s: string, sep: string): string[] {
  const partes: string[] = [];
  let desde = 0;
  recorrer(s, (i, prof) => {
    if (prof === 0 && s[i] === sep) {
      partes.push(s.slice(desde, i));
      desde = i + 1;
    }
    return false;
  });
  partes.push(s.slice(desde));
  return partes.map((p) => p.trim()).filter(Boolean);
}

function tieneEnNivelSuperior(s: string, re: RegExp): boolean {
  return (
    recorrer(
      s,
      (i, prof) => prof === 0 && (i === 0 || /\s/.test(s[i - 1] ?? '')) && re.test(s.slice(i)),
    ) >= 0
  );
}

// ── FROM y JOIN ──

const IDENT = '`?([A-Za-z0-9_]+)`?';
const REF = `${IDENT}\\s*\\.\\s*${IDENT}`;

function parsearFrom(
  texto: string,
):
  | { tablas: string[]; joins: JoinConsulta[]; alias: Record<string, string>; avisos: string[] }
  | { error: string } {
  const alias: Record<string, string> = {};
  const tablas: string[] = [];
  const joins: JoinConsulta[] = [];
  const avisos: string[] = [];
  if (
    /^[^()]*,/.test(texto.split(/\s(?:WHERE|(?:LEFT|INNER|RIGHT|CROSS|FULL)?\s*JOIN)\s/i)[0] ?? '')
  ) {
    return { error: 'Une tablas con coma en el FROM (sin JOIN … ON).' };
  }
  const mPrim =
    /^`?([A-Za-z0-9_]+)`?(?:\s+(?:AS\s+)?`([A-Za-z0-9_]+)`|\s+(?:AS\s+)?([A-Za-z0-9_]+))?\s*/i.exec(
      texto,
    );
  if (!mPrim?.[1]) return { error: 'No se detectó la tabla principal del FROM.' };
  const primera = mPrim[1];
  tablas.push(primera);
  let consumido = mPrim[0].length;
  const aPrim = mPrim[2] ?? mPrim[3];
  if (aPrim) {
    if (PALABRAS_SQL.test(aPrim))
      consumido = (/^`?[A-Za-z0-9_]+`?\s*/.exec(texto)?.[0] ?? '').length;
    else alias[aPrim] = primera;
  }
  let resto = texto.slice(consumido).trim();

  const reJoin = new RegExp(
    '^((?:LEFT|INNER|RIGHT|FULL(?:\\s+OUTER)?|CROSS)(?:\\s+OUTER)?\\s+)?JOIN\\s+' +
      IDENT +
      '(?:\\s+(?:AS\\s+)?`([A-Za-z0-9_]+)`|\\s+(?:AS\\s+)?(?!(?:ON|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|JOIN|WHERE|GROUP|ORDER|LIMIT|HAVING|UNION|AS|USING|AND|OR)\\b)([A-Za-z0-9_]+))?\\s+ON\\s+' +
      REF +
      '\\s*=\\s*' +
      REF +
      '\\s*',
    'i',
  );
  const vistas = new Set([primera]);
  let interno = false;
  while (resto) {
    const m = reJoin.exec(resto);
    if (!m?.[2]) return { error: `JOIN no reconocido cerca de: ${resto.slice(0, 60)}` };
    const tipo = (m[1] ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (tipo.startsWith('RIGHT') || tipo.startsWith('FULL') || tipo.startsWith('CROSS')) {
      return { error: `Usa ${tipo} JOIN, que el constructor no arma.` };
    }
    if (!tipo.startsWith('LEFT')) interno = true;
    const tabla = m[2];
    if (vistas.has(tabla)) {
      return { error: `La tabla ${tabla} se une más de una vez, y el constructor no lo permite.` };
    }
    vistas.add(tabla);
    tablas.push(tabla);
    const a = m[3] ?? m[4];
    if (a && !PALABRAS_SQL.test(a)) alias[a] = tabla;
    const join: JoinConsulta = {
      tabla_a: alias[m[5] ?? ''] ?? m[5] ?? '',
      campo_a: m[6] ?? '',
      tabla_b: alias[m[7] ?? ''] ?? m[7] ?? '',
      campo_b: m[8] ?? '',
      auto: true,
    };
    resto = resto.slice(m[0].length).trim();
    if (/^AND\b/i.test(resto)) {
      const fin = finProximoJoin(resto);
      const extra = resto
        .slice(0, fin)
        .trim()
        .replace(/^AND\s+/i, '');
      if (tieneEnNivelSuperior(extra, /^OR\b/i)) {
        return { error: `El ON del JOIN de ${tabla} combina AND con OR.` };
      }
      join['extra'] = resolverAliasEnExpresion(extra, alias);
      resto = resto.slice(fin).trim();
    }
    joins.push(join);
  }
  if (interno) {
    avisos.push(
      'Los JOIN se arman como LEFT JOIN: si alguna fila no tiene pareja en la otra tabla, aparece con sus datos vacíos.',
    );
  }
  return { tablas, joins, alias, avisos };
}

function finProximoJoin(s: string): number {
  const re = /^(?:(?:LEFT|INNER|RIGHT|FULL(?:\s+OUTER)?|CROSS)\s+)?JOIN\b/i;
  const i = recorrer(
    s,
    (i, prof) => prof === 0 && (i === 0 || /\s/.test(s[i - 1] ?? '')) && re.test(s.slice(i)),
  );
  return i < 0 ? s.length : i;
}

/** `alias.campo` → `tabla`.campo en una expresión (fuera de textos entre comillas). */
export function resolverAliasEnExpresion(exp: string, alias: Record<string, string>): string {
  const nombres = Object.keys(alias);
  if (!nombres.length) return exp;
  // Se reemplaza solo fuera de las comillas simples.
  return exp
    .split(/('(?:[^'\\]|\\.)*')/)
    .map((trozo, i) => {
      if (i % 2 === 1) return trozo;
      let t = trozo;
      for (const a of nombres) {
        const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        t = t.replace(
          new RegExp('(^|[^A-Za-z0-9_`.])`?' + esc + '`?\\s*\\.', 'g'),
          (_m, pre: string) => `${pre}\`${alias[a]}\`.`,
        );
      }
      return t;
    })
    .join('');
}

// ── SELECT, WHERE, GROUP BY, ORDER BY ──

const quitarParentesis = (e: string) =>
  e.startsWith('(') && e.endsWith(')') && splitNivelSuperior(e, ',').length === 1
    ? e.slice(1, -1).trim()
    : e;

function aliasUtil(a: string, campo: string): string {
  return a && a.trim().toLowerCase() !== campo.trim().toLowerCase() ? a : '';
}

function parsearSelect(
  texto: string,
  tablaUnica: string,
  alias: Record<string, string>,
  expr: (e: string) => string,
): CampoConsulta[] {
  const campos: CampoConsulta[] = [];
  for (let crudo of splitNivelSuperior(texto, ',')) {
    let nombre = '';
    const mAlias = /\s+AS\s+(?:`([^`]+)`|'([^']+)'|"([^"]+)"|([A-Za-z0-9_]+))\s*$/i.exec(crudo);
    if (mAlias) {
      nombre = (mAlias[1] ?? mAlias[2] ?? mAlias[3] ?? mAlias[4] ?? '').trim();
      crudo = crudo.slice(0, mAlias.index).trim();
    }
    const fn = new RegExp(`^(SUM|COUNT|AVG|MIN|MAX)\\s*\\(\\s*${REF}\\s*\\)$`, 'i').exec(crudo);
    if (fn?.[2] && fn[3]) {
      campos.push({
        tabla: alias[fn[2]] ?? fn[2],
        campo: fn[3],
        funcion: (fn[1] ?? '').toUpperCase() as FuncionCampo,
        alias: aliasUtil(nombre, fn[3]),
      });
      continue;
    }
    const fnSola = new RegExp(`^(SUM|COUNT|AVG|MIN|MAX)\\s*\\(\\s*${IDENT}\\s*\\)$`, 'i').exec(
      crudo,
    );
    if (fnSola?.[2] && tablaUnica) {
      campos.push({
        tabla: tablaUnica,
        campo: fnSola[2],
        funcion: (fnSola[1] ?? '').toUpperCase() as FuncionCampo,
        alias: aliasUtil(nombre, fnSola[2]),
      });
      continue;
    }
    const col = new RegExp(`^${REF}$`).exec(crudo);
    if (col?.[1] && col[2]) {
      campos.push({
        tabla: alias[col[1]] ?? col[1],
        campo: col[2],
        alias: aliasUtil(nombre, col[2]),
      });
      continue;
    }
    const sola = new RegExp(`^${IDENT}$`).exec(crudo);
    if (sola?.[1] && tablaUnica) {
      campos.push({ tabla: tablaUnica, campo: sola[1], alias: aliasUtil(nombre, sola[1]) });
      continue;
    }
    campos.push({
      manual: true,
      expresion: expr(quitarParentesis(crudo)),
      alias: nombre || 'resultado',
    });
  }
  return campos;
}

/** Referencia a una columna (o null si es un alias del SELECT o no se sabe la tabla). */
function columna(
  conTabla: string | undefined,
  campo: string | undefined,
  sola: string | undefined,
  tablaUnica: string,
  alias: Record<string, string>,
  aliasSelect: Set<string>,
): { tabla: string; campo: string } | null {
  if (conTabla && campo) return { tabla: alias[conTabla] ?? conTabla, campo };
  if (!sola || aliasSelect.has(sola) || !tablaUnica) return null;
  return { tabla: tablaUnica, campo: sola };
}

function parsearWhere(
  texto: string,
  tablaUnica: string,
  alias: Record<string, string>,
  aliasSelect: Set<string>,
  expr: (e: string) => string,
): FiltroConsulta[] {
  // Partes separadas por AND/OR de nivel superior (el AND de un BETWEEN no separa).
  const partes: Array<{ texto: string; conj: 'AND' | 'OR' }> = [];
  let conj: 'AND' | 'OR' = 'AND';
  let desde = 0;
  let enBetween = false;
  recorrer(texto, (i, prof) => {
    if (prof !== 0 || !/\s/.test(texto[i] ?? '')) return false;
    const resto = texto.slice(i);
    if (/^\s+(NOT\s+)?BETWEEN\s/i.test(resto)) enBetween = true;
    const m = /^\s+(AND|OR)\s/i.exec(resto);
    if (!m?.[1]) return false;
    if (m[1].toUpperCase() === 'AND' && enBetween) {
      enBetween = false;
      return false;
    }
    partes.push({ texto: texto.slice(desde, i).trim(), conj });
    conj = m[1].toUpperCase() as 'AND' | 'OR';
    desde = i + m[0].length;
    return false;
  });
  partes.push({ texto: texto.slice(desde).trim(), conj });

  const ref = `(?:${REF}|${IDENT})`;
  const filtros: FiltroConsulta[] = [];
  for (const p of partes) {
    if (!p.texto) continue;
    let m = new RegExp(`^${ref}\\s+IS\\s+(NOT\\s+)?NULL$`, 'i').exec(p.texto);
    let c = m && columna(m[1], m[2], m[3], tablaUnica, alias, aliasSelect);
    if (m && c) {
      filtros.push({ ...c, operador: m[4] ? 'IS NOT NULL' : 'IS NULL', valor: '', conj: p.conj });
      continue;
    }
    m = new RegExp(
      `^${ref}\\s*(!=|<>|>=|<=|=|>|<|NOT\\s+LIKE|LIKE)\\s*'((?:[^'\\\\]|\\\\.)*)'$`,
      'i',
    ).exec(p.texto);
    c = m && columna(m[1], m[2], m[3], tablaUnica, alias, aliasSelect);
    if (m && c) {
      filtros.push({
        ...c,
        operador: operador(m[4] ?? '='),
        valor: (m[5] ?? '').replace(/\\'/g, "'"),
        conj: p.conj,
      });
      continue;
    }
    m = new RegExp(`^${ref}\\s*(!=|<>|>=|<=|=|>|<)\\s*(-?\\d+(?:\\.\\d+)?)$`).exec(p.texto);
    c = m && columna(m[1], m[2], m[3], tablaUnica, alias, aliasSelect);
    if (m && c) {
      filtros.push({ ...c, operador: operador(m[4] ?? '='), valor: m[5] ?? '', conj: p.conj });
      continue;
    }
    filtros.push({
      manual: true,
      expresion: expr(quitarParentesis(p.texto)),
      conj: p.conj,
      activo: true,
    });
  }
  return filtros;
}

function operador(op: string): Operador {
  const o = op.toUpperCase().replace(/\s+/g, ' ');
  return (o === '<>' ? '!=' : o) as Operador;
}

function parsearLista(
  texto: string,
  tablaUnica: string,
  alias: Record<string, string>,
  aliasSelect: Set<string>,
  expr: (e: string) => string,
): GrupoConsulta[] {
  return splitNivelSuperior(texto, ',').map((t) => {
    const m = new RegExp(`^(?:${REF}|${IDENT})$`).exec(t);
    const c = m && columna(m[1], m[2], m[3], tablaUnica, alias, aliasSelect);
    if (c) return c;
    return { manual: true, expresion: expr(quitarParentesis(t)), activo: true };
  });
}

function parsearOrden(
  texto: string,
  tablaUnica: string,
  alias: Record<string, string>,
  aliasSelect: Set<string>,
  expr: (e: string) => string,
): OrdenConsulta[] {
  return splitNivelSuperior(texto, ',').map((t) => {
    let exp = t;
    let dir: 'ASC' | 'DESC' = 'ASC';
    const mDir = /\s+(ASC|DESC)\s*$/i.exec(exp);
    if (mDir?.[1]) {
      dir = mDir[1].toUpperCase() as 'ASC' | 'DESC';
      exp = exp.slice(0, mDir.index).trim();
    }
    const m = new RegExp(`^(?:${REF}|${IDENT})$`).exec(exp);
    const c = m && columna(m[1], m[2], m[3], tablaUnica, alias, aliasSelect);
    if (c) return { ...c, dir };
    // Un alias del SELECT se ordena por su nombre (`total`), como en Dolibarr.
    const soloAlias = m?.[3] && aliasSelect.has(m[3]) ? `\`${m[3]}\`` : expr(quitarParentesis(exp));
    return { manual: true, expresion: soloAlias, dir, activo: true };
  });
}
