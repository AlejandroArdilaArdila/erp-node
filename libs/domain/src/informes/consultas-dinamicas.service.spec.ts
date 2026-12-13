import { describe, expect, it } from 'vitest';
import type { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';
import { ConsultasDinamicasService, esSelectSeguro } from './consultas-dinamicas.service.js';

/** Todas las tablas y columnas existen: aquí se prueba el SQL que se arma. */
/** El SQL armado, o el error con el prefijo «ERROR: » (para compararlo en los tests). */
async function armar(p: Record<string, unknown>): Promise<string> {
  const r = await servicio().sqlDePayload(p);
  return 'sql' in r ? r.sql : `ERROR: ${r.error}`;
}

const servicio = () =>
  new ConsultasDinamicasService({
    existe: async () => true,
  } as unknown as ConsultasDinamicasRepositorio);

const BASE = {
  tipoConsulta: 'dinamica',
  tablasVisibles: ['llx_facture', 'llx_societe'],
  campos: [
    { tabla: 'llx_societe', campo: 'nom' },
    { tabla: 'llx_facture', campo: 'total_ttc', funcion: 'SUM', alias: 'total' },
  ],
  joins: [{ tabla_a: 'llx_facture', campo_a: 'fk_soc', tabla_b: 'llx_societe', campo_b: 'rowid' }],
  groupBy: [{ tabla: 'llx_societe', campo: 'nom' }],
};

describe('ConsultasDinamicasService: SQL del constructor', () => {
  it('agrega el HAVING de Dolibarr (corrige apipos, que lo ignoraba)', async () => {
    const r = await armar({
      ...BASE,
      having: [
        { manual: true, expresion: 'total > 0', conj: 'AND' },
        { manual: true, expresion: 'COUNT(*) > 2', conj: 'OR' },
      ],
    });
    expect(r).toContain('GROUP BY `llx_societe`.`nom` HAVING (total > 0) OR (COUNT(*) > 2)');
  });

  it('agrega la condición extra del ON del JOIN (corrige apipos)', async () => {
    const r = await armar({
      ...BASE,
      joins: [{ ...BASE.joins[0], extra: '`llx_societe`.`client` = 1' }],
    });
    expect(r).toContain(
      'LEFT JOIN `llx_societe` ON `llx_facture`.`fk_soc` = `llx_societe`.`rowid` AND (`llx_societe`.`client` = 1)',
    );
  });

  it('rechaza HAVING o condiciones de JOIN peligrosas', async () => {
    expect(await armar({ ...BASE, having: [{ expresion: '1; DROP TABLE x' }] })).toMatch(
      /^ERROR: .*HAVING rechazada/,
    );
    expect(
      await armar({
        ...BASE,
        joins: [{ ...BASE.joins[0], extra: '1=1 UNION SELECT pass FROM llx_user' }],
      }),
    ).toMatch(/^ERROR: .*JOIN rechazada/);
  });

  it('sin HAVING ni extra, el SQL queda igual que antes', async () => {
    const r = await armar(BASE);
    expect(r).toBe(
      'SELECT `llx_societe`.`nom`, SUM(`llx_facture`.`total_ttc`) AS `total` FROM `llx_facture` LEFT JOIN `llx_societe` ON `llx_facture`.`fk_soc` = `llx_societe`.`rowid` GROUP BY `llx_societe`.`nom`',
    );
  });

  it('resuelve getEntity(...) del modo SQL y de las expresiones (corrige apipos)', async () => {
    const sql = await armar({
      tipoConsulta: 'sql',
      sqlAvanzado: "SELECT ref FROM llx_product WHERE entity IN (getEntity('product'))",
    });
    expect(sql).toBe('SELECT ref FROM llx_product WHERE entity IN (1)');
    const dinamica = await armar({
      ...BASE,
      where: [{ manual: true, expresion: "`llx_facture`.entity IN (getEntity('invoice', 1))" }],
    });
    expect(dinamica).toContain('WHERE (`llx_facture`.entity IN (1))');
  });
});

describe('esSelectSeguro (como Dolibarr)', () => {
  it('acepta SELECT y WITH … SELECT (CTE), con comentarios', () => {
    expect(esSelectSeguro('SELECT 1')).toBe(true);
    expect(
      esSelectSeguro(
        "WITH prm AS (\n  -- rango\n  SELECT DATE('2026-01-01') AS desde\n)\nSELECT * FROM prm;",
      ),
    ).toBe(true);
  });

  it('las palabras prohibidas dentro de textos o nombres no cuentan', () => {
    expect(esSelectSeguro("SELECT 'Leído', 'En proceso: UPDATE' AS `Delete`")).toBe(true);
    expect(esSelectSeguro("SELECT CASE WHEN estado = 'Do' THEN 1 END")).toBe(true);
  });

  it('rechaza escrituras, varias sentencias y lo que no es una consulta', () => {
    expect(esSelectSeguro('WITH x AS (SELECT 1) DELETE FROM llx_user')).toBe(false);
    expect(esSelectSeguro('SELECT 1; DROP TABLE llx_user')).toBe(false);
    expect(esSelectSeguro("SELECT 1 INTO OUTFILE '/tmp/x'")).toBe(false);
    expect(esSelectSeguro('SET @a = 1')).toBe(false);
    expect(esSelectSeguro('SELECT @a := 1 FROM DUAL; SET @b=2')).toBe(false);
    expect(esSelectSeguro('UPDATE llx_user SET pass = 1')).toBe(false);
  });
});

describe('SQL a mano con variables $_WHEREn y Entradas (como Dolibarr)', () => {
  // Igual que la consulta «Nómina: resumen por empleado»: un WITH con el rango en dos variables
  // y la lista de empleados en una tercera.
  const NOMINA = {
    tipoConsulta: 'sql',
    sqlAvanzado:
      "WITH prm AS (SELECT DATE(SUBSTRING_INDEX($_WHERE1, '|', 1)) AS desde, DATE(SUBSTRING_INDEX($_WHERE2, '|', -1)) AS hasta)\nSELECT u.rowid FROM llx_user u, prm WHERE u.statut = 1 AND $_WHERE3",
    where: [
      {
        manual: true,
        activo: true,
        sqlVar: ['$_WHERE1', '$_WHERE2'],
        esEntrada: true,
        entradaTipo: 'fecha_rango',
        entradaTitulo: 'Periodo',
        expresion: "CONCAT(COALESCE($_DESDE, '1900-01-01'), '|', COALESCE($_HASTA, '2999-12-31'))",
      },
      {
        manual: true,
        activo: true,
        sqlVar: ['$_WHERE3'],
        esEntrada: true,
        entradaTipo: 'select',
        entradaMultiple: true,
        entradaTitulo: 'Empleado',
        expresion: 'u.rowid IN $_VALOR',
      },
    ],
  };

  it('reemplaza $_DESDE, $_HASTA y $_VALOR con los valores de la barra Parámetros', async () => {
    const r = await servicio().sqlDePayload(NOMINA, {
      0: { desde: '2026-11-01', hasta: '2026-11-30' },
      1: ['5', "7'"],
    });
    expect('sql' in r && r.sql).toContain(
      "SUBSTRING_INDEX(((CONCAT(COALESCE('2026-11-01', '1900-01-01'), '|', COALESCE('2026-11-30 23:59:59', '2999-12-31')))), '|', 1)",
    );
    expect('sql' in r && r.sql).toContain("AND ((u.rowid IN ('5', '7\\'')))");
  });

  it('sin valores: cada variable sola queda neutra (1=1)', async () => {
    const r = await armar(NOMINA);
    expect(r).toContain("SUBSTRING_INDEX(1=1, '|', 1)");
    expect(r).toContain('u.statut = 1 AND 1=1');
  });
});

describe('Subconsulta: $_PADRE_ y $_WHEREn (ejecutar_subconsulta de Dolibarr)', () => {
  const P = {
    tipoConsulta: 'sql',
    where: [
      {
        manual: true,
        activo: true,
        sqlVar: ['$_WHERE1'],
        esEntrada: true,
        entradaTitulo: 'Bodega',
        expresion: 'e.fk_entrepot IN $_VALOR',
      },
    ],
  };

  it('pone el valor de la fila escapado, NULL si está vacío, y el filtro de la entrada', () => {
    const r = servicio().sqlSubconsulta(
      P,
      'SELECT * FROM llx_stock e WHERE e.fk_product = $_PADRE_ID AND e.ref = $_PADRE_REF AND $_WHERE1',
      { 0: ['3'] },
      { ID: '', REF: "O'Neil" },
    );
    expect(r).toEqual({
      sql: "SELECT * FROM llx_stock e WHERE e.fk_product = NULL AND e.ref = 'O\\'Neil' AND ((e.fk_entrepot IN ('3')))\nLIMIT 2000",
    });
  });

  it('el nombre más largo primero y respeta el LIMIT propio', () => {
    const r = servicio().sqlSubconsulta(
      {},
      'SELECT $_PADRE_DIA_HORA, $_PADRE_DIA LIMIT 5;',
      {},
      { DIA: '1', DIA_HORA: '2' },
    );
    expect(r).toEqual({ sql: "SELECT '2', '1' LIMIT 5" });
  });

  it('avisa la variable sin valor y revisa la plantilla, no los datos', () => {
    expect(servicio().sqlSubconsulta({}, 'SELECT $_PADRE_X', {}, { Y: '1' })).toEqual({
      error: 'Variable sin valor: $_PADRE_X. Variables disponibles: $_PADRE_Y.',
    });
    expect(servicio().sqlSubconsulta({}, 'DELETE FROM llx_user', {}, {})).toHaveProperty('error');
    // Un dato con una palabra prohibida no rechaza la subconsulta.
    expect(servicio().sqlSubconsulta({}, 'SELECT $_PADRE_N', {}, { N: 'Grant Pérez' })).toEqual({
      sql: "SELECT 'Grant Pérez'\nLIMIT 2000",
    });
  });
});
