import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { soloTercerosDelComercial } from './acceso-terceros.repositorio.js';
import { AccesoTercerosService } from './acceso-terceros.service.js';

const actor = { id: 5, login: 'v', nombre: 'V', admin: false, entity: 1 };

describe('AccesoTercerosService', () => {
  const repo = {
    delComercial: vi.fn(async (_e: number, _u: number, ids: number[]) =>
      ids.filter((x) => x !== 20),
    ),
  };
  const servicio = new AccesoTercerosService(repo as never);

  it('comercial: null con societe.client.voir o administrador; si no, el usuario', () => {
    expect(servicio.comercial(actor, true)).toBeNull();
    expect(servicio.comercial({ ...actor, admin: true }, false)).toBeNull();
    expect(servicio.comercial(actor, false)).toBe(5);
  });

  it('puedeVer: todos los terceros pedidos deben ser suyos (de su empresa)', async () => {
    expect(await servicio.puedeVer(actor, null, [20])).toBe(true);
    expect(await servicio.puedeVer(actor, 5, [10, 10])).toBe(true);
    expect(repo.delComercial).toHaveBeenLastCalledWith(1, 5, [10]);
    expect(await servicio.puedeVer(actor, 5, [10, 20])).toBe(false);
    expect(await servicio.puedeVer(actor, 5, [])).toBe(true);
  });

  it('soloTercerosDelComercial: EXISTS sobre llx_societe_commerciaux con el usuario como parámetro', () => {
    const q = new MySqlDialect().sqlToQuery(soloTercerosDelComercial('f.fk_soc', 5));
    expect(q.sql).toContain('FROM llx_societe_commerciaux sc');
    expect(q.sql).toContain('sc.fk_soc = f.fk_soc AND sc.fk_user = ?');
    expect(q.params).toEqual([5]);
    expect(() => soloTercerosDelComercial('x; DROP', 5)).toThrow();
  });
});
