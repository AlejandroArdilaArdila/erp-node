import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';
import { FacturasPosService } from './facturas-pos.service.js';

function crear(respuesta: unknown[][] = []) {
  const consultas: Array<{ sql: string; params: unknown }> = [];
  const responder = async (q: { sql: string }, params: unknown) => {
    consultas.push({ sql: q.sql, params });
    return [respuesta, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { repo: new FacturasPosRepositorio(db), consultas };
}

describe('FacturasPosRepositorio.deTerminalEnDia', () => {
  it('total_ttc como DECIMAL exacto, pos_source como texto, filtros y LEFT JOIN extrafields', async () => {
    const { repo, consultas } = crear([[1, 0, '1234.50000000', '[]', 200, '2']]);

    await expect(
      repo.deTerminalEnDia({ terminal: 3, dia: '2026-11-29', tipos: [0, 2], estados: [1, 2] }),
    ).resolves.toEqual([
      { id: 1, tipo: 0, total: '1234.50000000', metodoPago: '[]', regreso: 200, tipoFac: '2' },
    ]);

    const { sql, params } = consultas[0];
    expect(sql).toContain('cast(`llx_facture`.`total_ttc` as decimal(24,8))');
    expect(sql).toContain(
      'left join `llx_facture_extrafields` on `llx_facture_extrafields`.`fk_object` = `llx_facture`.`rowid`',
    );
    expect(sql).toContain(
      'where (`llx_facture`.`pos_source` = ? and `llx_facture`.`datef` = ? and `llx_facture`.`type` in (?, ?) and `llx_facture`.`fk_statut` in (?, ?))',
    );
    expect(params).toEqual(['3', '2026-11-29', 0, 2, 1, 2]);
  });

  it('total_ttc NULL → "0"', async () => {
    const { repo } = crear([[1, 0, null, null, null, null]]);
    const [f] = await repo.deTerminalEnDia({ terminal: 3, dia: '2026-11-29' });
    expect(f.total).toBe('0');
  });
});

describe('FacturasPosService.metodosPago', () => {
  it('cuentas abiertas (clos = 0) como mapa id → nombre', async () => {
    const { repo, consultas } = crear([
      [1, 'Efectivo'],
      [2, 'Bancolombia'],
    ]);
    const metodos = await new FacturasPosService(repo).metodosPago();
    expect([...metodos]).toEqual([
      [1, 'Efectivo'],
      [2, 'Bancolombia'],
    ]);
    expect(consultas[0].sql).toContain('where `llx_bank_account`.`clos` = ?');
  });
});
