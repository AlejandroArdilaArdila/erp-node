import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { BaseNominaRepositorio } from './base-nomina.repositorio.js';

/** Cliente mysql2 falso: guarda el SQL y responde a cada consulta según su tabla. */
function crearDb(filas: { inasistencias: unknown[]; licencias: unknown[] }) {
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  const responder = async (q: { sql: string } | string, params: unknown[]) => {
    const texto = (typeof q === 'string' ? q : q.sql).replace(/\s+/g, ' ');
    consultas.push({ sql: texto, params });
    return [texto.includes('llx_licencias') ? filas.licencias : filas.inasistencias, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { consultas, repo: new BaseNominaRepositorio(db) };
}

describe('BaseNominaRepositorio.novedadesNoComputables', () => {
  it('una sola lectura: el día de regreso no cuenta y la licencia se busca por código', async () => {
    const { consultas, repo } = crearDb({
      inasistencias: [
        { fk_user: 3, ini: '2026-03-02', fin: '2026-03-05', suspendido: 0 },
        { fk_user: 3, ini: '2026-04-10', fin: '2026-04-11', suspendido: 1 },
        // Mismo día de inicio y regreso: cuenta el día de inicio
        { fk_user: 4, ini: '2026-05-01', fin: '2026-05-01', suspendido: 0 },
      ],
      licencias: [{ fk_user: 3, ini: '2026-06-01', fin: '2026-06-03' }],
    });
    const r = await repo.novedadesNoComputables([3, 4, 3, 0], '2026-01-01', '2026-12-31');
    expect(r.get(3)).toEqual([
      { tipo: 'inasistencia_no_remunerada', desde: '2026-03-02', hasta: '2026-03-04' },
      { tipo: 'suspension', desde: '2026-04-10', hasta: '2026-04-10' },
      { tipo: 'licencia_no_remunerada', desde: '2026-06-01', hasta: '2026-06-02' },
    ]);
    expect(r.get(4)).toEqual([
      { tipo: 'inasistencia_no_remunerada', desde: '2026-05-01', hasta: '2026-05-01' },
    ]);
    const licencias = consultas.find((c) => c.sql.includes('llx_licencias'));
    // Corrige Dolibarr: la liquidación de contrato buscaba `fk_object = 100` (el rowid de instalación)
    expect(licencias?.sql).toContain('cl.code = ?');
    expect(licencias?.sql).not.toContain('100');
    expect(licencias?.params).toContain(1);
    // El regreso es exclusivo también en el filtro: una novedad que vuelve el primer día no toca
    expect(consultas.every((c) => / > \?/.test(c.sql))).toBe(true);
  });

  it('sin empleados no consulta', async () => {
    const { consultas, repo } = crearDb({ inasistencias: [], licencias: [] });
    expect((await repo.novedadesNoComputables([0], '2026-01-01', '2026-12-31')).size).toBe(0);
    expect(consultas).toHaveLength(0);
  });
});
