import { MySqlDialect } from 'drizzle-orm/mysql-core';
import type { SQL } from 'drizzle-orm';
import { type Corte, detalleEdades, porTerceroSql, proyeccionSql } from './edades-sql.js';

const dialecto = new MySqlDialect();
const render = (s: SQL) => {
  const q = dialecto.sqlToQuery(s);
  return { sql: q.sql.replace(/\s+/g, ' '), params: q.params };
};
const hoy: Corte = { corte: '2026-12-05', historico: false, entity: 3 };
const pasado: Corte = { corte: '2026-11-30', historico: true, entity: 3 };

describe('SQL de edades de cartera', () => {
  it('Corrige Dolibarr: saldo, umbrales y pagos en DECIMAL, nunca con el DOUBLE de total_ttc/amount', () => {
    for (const tipo of ['clientes', 'proveedores'] as const) {
      const { sql } = render(detalleEdades(tipo, hoy));
      expect(sql).toContain('SUM(CAST(pf.amount AS DECIMAL(24,8))) AS total_abonos');
      expect(sql).toContain('MAX(CAST(fa.total_ttc AS DECIMAL(24,8)))');
      expect(sql).not.toMatch(/MAX\(fa\.total_ttc\)/);
      expect(sql).not.toMatch(/[^(]fa\.total_ttc\s*-/);
    }
  });

  it('Corrige Dolibarr: solo documentos de la entidad del usuario', () => {
    const { sql, params } = render(detalleEdades('clientes', hoy));
    expect(sql).toContain('fa.entity = ?');
    expect(sql).toContain('fo.entity = ?');
    expect(sql).toContain('fp.entity = ?');
    expect(params).toContain(3);
  });

  it('corte hoy o futuro: cartera actual (paye = 0) y pagos sin filtro de fecha', () => {
    const { sql } = render(detalleEdades('proveedores', hoy));
    expect(sql).toContain('fa.fk_statut NOT IN (0, 3) AND fa.paye = 0');
    expect(sql).not.toContain('p.datep');
  });

  it('corte en el pasado: reconstruye la cartera; Corrige Dolibarr: días completos, sin "23:59:59"', () => {
    const { sql, params } = render(detalleEdades('clientes', pasado));
    expect(sql).toContain('fa.datef <= CAST(? AS DATE)');
    expect(sql).toContain('date_closing >= DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)');
    expect(sql).toContain('p.datep < DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)');
    expect(sql).not.toContain('23:59:59');
    // La fecha de corte va como parámetro, nunca pegada al SQL.
    expect(sql).not.toContain('2026-11-30');
    expect(params).toContain('2026-11-30');
  });

  it('notas crédito: saldo ABS(total) − ABS(pagos), en negativo; sin las de facturas abandonadas', () => {
    const { sql } = render(detalleEdades('clientes', hoy));
    expect(sql).toContain(
      "WHEN bk.doc_type = 'credit_note_customer' AND (ABS(MAX(CAST(fa.total_ttc AS DECIMAL(24,8)))) - ABS(IFNULL(MAX(pagos.total_abonos), 0))) > 1 THEN -(ABS(",
    );
    expect(sql).toContain('nc_ab.fk_statut = 3');
  });

  it('saldos iniciales con documento cuentan como factura', () => {
    const { sql } = render(detalleEdades('proveedores', hoy));
    expect(sql).toContain("IF(b.doc_type = 'saldo_inicial', 'supplier_invoice', b.doc_type)");
    expect(sql).toContain("b.doc_type = 'saldo_inicial' AND b.fk_doc > 0");
    expect(sql).toContain('cc.fk_tipo_cuenta = 14');
  });

  it('Por tercero: porcentajes multiplicados antes de dividir (precisión DECIMAL de MySQL)', () => {
    const { sql } = render(porTerceroSql('clientes', hoy, { conCupo: true }));
    expect(sql).toContain(
      'ROUND(c.vencido * 100 / NULLIF(c.saldo - c.notas, 0), 2) AS pct_vencido',
    );
    expect(sql).toContain(
      'ROUND((c.saldo - c.notas) * 100 / NULLIF(CAST(se.cupo_base AS DECIMAL(24,8)), 0), 2) AS pct_cupo',
    );
  });

  it('Por tercero: Corrige Dolibarr, los 12 meses de pagos son días completos como los de facturas', () => {
    const { sql } = render(porTerceroSql('proveedores', hoy, { conCupo: true }));
    expect(sql).toContain('f.datef > DATE_SUB(CAST(? AS DATE), INTERVAL 12 MONTH)');
    expect(sql).toContain(
      'p.datep >= DATE_ADD(DATE_SUB(CAST(? AS DATE), INTERVAL 12 MONTH), INTERVAL 1 DAY)',
    );
    expect(sql).not.toMatch(/p\.datep > DATE_SUB/);
    // Proveedores no tienen cupo ni se limitan a facturas a crédito.
    expect(sql).toContain('NULL AS cupo, NULL AS pct_cupo');
    expect(sql).not.toContain('AND f.date_lim_reglement > f.datef AND pf.amount');
  });

  it('Por tercero de la ficha: solo ese tercero', () => {
    const { sql, params } = render(porTerceroSql('clientes', hoy, { tercero: 77, conCupo: false }));
    expect(sql).toContain('AND fa.fk_soc = ?');
    expect(sql).toContain('f.fk_soc IN (?)');
    expect(params.filter((p) => p === 77)).toHaveLength(3);
  });

  it('Proyección: 8 semanas desde el corte (0–6, 7–13 … 49–55) y lo posterior desde el día 56', () => {
    const { sql } = render(proyeccionSql('clientes', hoy));
    expect(sql).toContain('BETWEEN 0 AND 6 THEN d.valor ELSE 0 END), 2) AS sem_1');
    expect(sql).toContain('BETWEEN 49 AND 55 THEN d.valor ELSE 0 END), 2) AS sem_8');
    expect(sql).toContain('>= 56 THEN d.valor');
  });
});
