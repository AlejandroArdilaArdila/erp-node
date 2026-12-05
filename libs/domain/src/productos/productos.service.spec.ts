import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import type { ConstantesService } from '@erp/domain/configuracion';
import { ProductosRepositorio } from './productos.repositorio.js';
import { ProductosService } from './productos.service.js';

function crear(filas: unknown[][]) {
  const consultas: Array<{ sql: string; params: unknown }> = [];
  const responder = async (q: { sql: string }, params: unknown) => {
    consultas.push({ sql: q.sql, params });
    return [filas, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return {
    servicio: new ProductosService(new ProductosRepositorio(db), {
      valores: async () => new Map(),
    } as unknown as ConstantesService),
    consultas,
  };
}

describe('ProductosService.serviciosCorresponsal (réplica de apipos)', () => {
  it('agrupa por consignación / retiro; los dos a la vez → mal_configurado', async () => {
    const { servicio, consultas } = crear([
      [10, 'CONS-NEQUI', 'Consignación Nequi', 1, 0],
      [11, 'RET-NEQUI', 'Retiro Nequi', null, 1],
      [12, 'AMBOS', 'Mal configurado', 1, 1],
    ]);
    await expect(servicio.serviciosCorresponsal()).resolves.toEqual({
      status: 0,
      consignacion: [{ rowid: 10, ref: 'CONS-NEQUI', label: 'Consignación Nequi' }],
      retiro: [{ rowid: 11, ref: 'RET-NEQUI', label: 'Retiro Nequi' }],
      mal_configurado: [{ rowid: 12, ref: 'AMBOS', label: 'Mal configurado' }],
    });
    const { sql, params } = consultas[0];
    expect(sql).toContain(
      'inner join `llx_product_extrafields` on `llx_product_extrafields`.`fk_object` = `llx_product`.`rowid`',
    );
    expect(sql).toContain(
      'where (`llx_product`.`fk_product_type` = ? and (`llx_product_extrafields`.`consignacion` = ? or `llx_product_extrafields`.`retiro` = ?))',
    );
    expect(sql).toContain('order by `llx_product`.`label` asc');
    expect(params).toEqual([1, 1, 1]);
  });

  it('etiquetasPorIds: ids repetidos una vez; sin ids no consulta', async () => {
    const { servicio, consultas } = crear([[30, 'Servicio']]);
    await expect(servicio.etiquetasPorIds([])).resolves.toEqual(new Map());
    expect(consultas).toHaveLength(0);
    const etiquetas = await servicio.etiquetasPorIds([30, 30]);
    expect([...etiquetas]).toEqual([[30, 'Servicio']]);
    expect(consultas[0].params).toEqual([30]);
  });
});
