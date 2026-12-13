import { describe, expect, it } from 'vitest';
import { convertirSql, detectarTipo, resolverAliasEnExpresion } from './importar-sql';

const IA = `SELECT llx_societe.rowid AS cliente_id, llx_societe.nom AS cliente, SUM(llx_facture.total_ttc) AS total_deuda, DATEDIFF(NOW(), llx_facture.date_lim_reglement) AS dias_mora
FROM llx_facture
INNER JOIN llx_societe ON llx_societe.rowid = llx_facture.fk_soc
WHERE llx_facture.fk_statut = 1 AND llx_facture.paye = 0
GROUP BY llx_societe.rowid, llx_societe.nom
HAVING total_deuda > 0
ORDER BY dias_mora DESC
LIMIT 100`;

describe('importar SQL al constructor', () => {
  it('convierte el SQL de la IA (con HAVING, agregados y alias del SELECT)', () => {
    const d = detectarTipo(IA);
    expect(d.tipo).toBe('dinamica');
    const p = d.payload!;
    expect(p.tablasVisibles).toEqual(['llx_facture', 'llx_societe']);
    expect(p.joins).toEqual([
      {
        tabla_a: 'llx_societe',
        campo_a: 'rowid',
        tabla_b: 'llx_facture',
        campo_b: 'fk_soc',
        auto: true,
      },
    ]);
    expect(p.campos).toEqual([
      { tabla: 'llx_societe', campo: 'rowid', alias: 'cliente_id' },
      { tabla: 'llx_societe', campo: 'nom', alias: 'cliente' },
      { tabla: 'llx_facture', campo: 'total_ttc', funcion: 'SUM', alias: 'total_deuda' },
      {
        manual: true,
        expresion: 'DATEDIFF(NOW(), llx_facture.date_lim_reglement)',
        alias: 'dias_mora',
      },
    ]);
    expect(p.where).toEqual([
      { tabla: 'llx_facture', campo: 'fk_statut', operador: '=', valor: '1', conj: 'AND' },
      { tabla: 'llx_facture', campo: 'paye', operador: '=', valor: '0', conj: 'AND' },
    ]);
    expect(p.groupBy).toEqual([
      { tabla: 'llx_societe', campo: 'rowid' },
      { tabla: 'llx_societe', campo: 'nom' },
    ]);
    expect(p['having']).toEqual([
      { manual: true, expresion: 'total_deuda > 0', conj: 'AND', activo: true },
    ]);
    expect(p.orderBy).toEqual([
      { manual: true, expresion: '`dias_mora`', dir: 'DESC', activo: true },
    ]);
    expect(p.limit).toBe(100);
    expect(d.avisos[0]).toMatch(/LEFT JOIN/);
  });

  it('traduce los alias de tabla, también dentro de expresiones (mejora sobre Dolibarr)', () => {
    const r = convertirSql(
      "SELECT f.ref, DATEDIFF(CURDATE(), f.datef) AS dias FROM llx_facture f LEFT JOIN llx_societe AS s ON s.rowid = f.fk_soc AND s.client = 1 WHERE s.nom LIKE 'A%' OR f.total_ttc BETWEEN 1 AND 5 ORDER BY f.datef",
    );
    if ('error' in r) throw new Error(r.error);
    const p = r.payload;
    expect(p.campos?.[1]).toEqual({
      manual: true,
      expresion: 'DATEDIFF(CURDATE(), `llx_facture`.datef)',
      alias: 'dias',
    });
    expect(p.joins?.[0]?.['extra']).toBe('`llx_societe`.client = 1');
    expect(p.where).toEqual([
      { tabla: 'llx_societe', campo: 'nom', operador: 'LIKE', valor: 'A%', conj: 'AND' },
      {
        manual: true,
        expresion: '`llx_facture`.total_ttc BETWEEN 1 AND 5',
        conj: 'OR',
        activo: true,
      },
    ]);
    expect(p.orderBy).toEqual([{ tabla: 'llx_facture', campo: 'datef', dir: 'ASC' }]);
    expect(r.avisos).toEqual([]);
  });

  it('una sola tabla: columnas sin prefijo y COUNT(*) como expresión', () => {
    const r = convertirSql(
      'SELECT ref, COUNT(*) AS n FROM llx_product WHERE tosell = 1 GROUP BY ref',
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.payload.campos).toEqual([
      { tabla: 'llx_product', campo: 'ref', alias: '' },
      { manual: true, expresion: 'COUNT(*)', alias: 'n' },
    ]);
    expect(r.payload.where?.[0]).toMatchObject({ tabla: 'llx_product', campo: 'tosell' });
  });

  it('lo que el constructor no representa va a modo SQL, con el motivo', () => {
    expect(detectarTipo('SELECT 1 FROM a; SELECT 2 FROM b').motivo).toMatch(/varias sentencias/);
    expect(detectarTipo('SELECT a.x FROM a UNION SELECT b.x FROM b').motivo).toMatch(/UNION/);
    expect(detectarTipo('SELECT x FROM (SELECT 1 x) t').motivo).toMatch(/subconsulta/);
    expect(
      detectarTipo('SELECT a.x FROM llx_user a JOIN llx_user b ON b.rowid = a.fk_user').motivo,
    ).toMatch(/más de una vez/);
    expect(detectarTipo('SELECT a.x FROM a RIGHT JOIN b ON b.id = a.id').motivo).toMatch(/RIGHT/);
    expect(detectarTipo('SELECT DISTINCT x FROM a').tipo).toBe('sql');
    expect(detectarTipo('SELECT a.x FROM a, b WHERE a.id = b.id').tipo).toBe('sql');
    expect(detectarTipo('WITH t AS (SELECT 1) SELECT * FROM t').tipo).toBe('sql');
  });

  it('no toca los alias dentro de textos', () => {
    expect(resolverAliasEnExpresion("f.ref = 'f.x'", { f: 'llx_facture' })).toBe(
      "`llx_facture`.ref = 'f.x'",
    );
  });

  it('un WHERE con subconsulta IN queda como condición manual', () => {
    const r = convertirSql(
      'SELECT p.ref FROM llx_product p WHERE p.rowid IN (SELECT fk_product FROM llx_product_stock WHERE reel > 0)',
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.payload.where?.[0]).toMatchObject({ manual: true });
  });
});
