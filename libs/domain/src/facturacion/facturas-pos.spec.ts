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

describe('FacturasPosRepositorio.deApertura', () => {
  it('por fk_apertura, total_ttc como DECIMAL exacto, filtros, por date_valid y rowid', async () => {
    const { repo, consultas } = crear([
      [1, 'FPOS-1', 0, '1234.50000000', '2026-11-29', '[]', 200, '2', 1],
    ]);

    await expect(
      repo.deApertura({ idApertura: 10, tipos: [0, 2], estados: [1, 2] }),
    ).resolves.toEqual([
      {
        id: 1,
        ref: 'FPOS-1',
        tipo: 0,
        total: '1234.50000000',
        fechaValidacion: '2026-11-29',
        metodoPago: '[]',
        regreso: 200,
        tipoFac: '2',
        medioEditado: true,
      },
    ]);

    const { sql, params } = consultas[0];
    expect(sql).toContain('cast(`llx_facture`.`total_ttc` as decimal(24,8))');
    expect(sql).toContain(
      'inner join `llx_facture_extrafields` on `llx_facture_extrafields`.`fk_object` = `llx_facture`.`rowid`',
    );
    expect(sql).toContain(
      'where (`llx_facture_extrafields`.`fk_apertura` = ? and `llx_facture`.`type` in (?, ?) and `llx_facture`.`fk_statut` in (?, ?))',
    );
    expect(sql).toContain('order by `llx_facture`.`date_valid` asc, `llx_facture`.`rowid` asc');
    // Medio de pago editado después de la venta (evento AC_MP_EDIT de la factura).
    expect(sql).toContain("ac.elementtype = 'invoice' AND ac.code = 'AC_MP_EDIT'");
    expect(params).toEqual([10, 0, 2, 1, 2]);
  });

  it('total_ttc NULL → "0"', async () => {
    const { repo } = crear([[1, 'F', 0, null, null, null, null, null, 0]]);
    const [f] = await repo.deApertura({ idApertura: 10 });
    expect(f.total).toBe('0');
  });
});

describe('FacturasPosRepositorio.todasLasCuentas', () => {
  it("la de ref 'LIQ' primero, luego por ref; incluye cerradas", async () => {
    const { repo, consultas } = crear([[1, 'Caja general']]);
    await repo.todasLasCuentas();
    expect(consultas[0].sql).toContain(
      "order by (`llx_bank_account`.`ref` = 'LIQ') desc, `llx_bank_account`.`ref` asc",
    );
    expect(consultas[0].sql).not.toContain('where');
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
