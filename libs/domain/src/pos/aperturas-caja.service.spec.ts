import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import type { AlmacenesService } from '@erp/domain/inventario';
import { drizzle } from 'drizzle-orm/mysql2';
import { AperturasCajaService } from './aperturas-caja.service.js';
import { type AperturaDelDia, AperturasRepositorio } from './aperturas.repositorio.js';

const APERTURA: AperturaDelDia = {
  id: 10,
  refLocal: 'CAJA-LOCAL-001',
  fechaApertura: '2026-11-29 08:00:00',
  fechaCierre: null,
  estado: 1,
  idAlmacen: 7,
  turno: 'Mañana',
};

interface OpcionesPrueba {
  filas?: AperturaDelDia[];
  sucursales?: Record<number, number[]>;
  refs?: Record<number, string>;
  ahora?: Date;
}

function crear({
  filas = [APERTURA],
  sucursales = { 7: [3] },
  refs = { 7: 'BODEGA-NORTE', 3: 'SUCURSAL-NORTE' },
  ahora = new Date('2026-11-29T15:00:00Z'),
}: OpcionesPrueba = {}) {
  const repo = {
    deUsuarioEntre: vi.fn().mockResolvedValue(filas),
    sucursalesDeAlmacen: vi.fn(async (id: number) => sucursales[id] ?? []),
  };
  const almacenes = {
    refsPorIds: vi.fn(
      async (ids: number[]) =>
        new Map(ids.filter((id) => id in refs).map((id) => [id, refs[id]] as const)),
    ),
  };
  const servicio = new AperturasCajaService(
    repo as unknown as AperturasRepositorio,
    almacenes as unknown as AlmacenesService,
    { ahora: () => ahora },
  );
  return { servicio, repo, almacenes };
}

const sinDispositivos = async () => [];

describe('AperturasCajaService.cajasHoy (réplica de AperturaCierreService::cajasHoy)', () => {
  it.each([[{}], [{ fk_user: 0 }], [{ fk_user: 'abc' }], [{ fk_user: null }], [{ fk_user: [] }]])(
    'sin fk_user válido (%j) → 400 { error }',
    async (entrada) => {
      const { servicio, repo } = crear();
      await expect(servicio.cajasHoy(entrada, sinDispositivos)).rejects.toMatchObject({
        status: 400,
        response: { error: 'El campo fk_user es requerido' },
      });
      expect(repo.deUsuarioEntre).not.toHaveBeenCalled();
    },
  );

  it('"hoy" es la fecha UTC, como apipos', async () => {
    // 20:00 en Bogotá del 29 = 01:00 UTC del 30.
    const { servicio, repo } = crear({ ahora: new Date('2026-11-30T01:00:00Z') });
    await servicio.cajasHoy({ fk_user: '5' }, sinDispositivos);
    expect(repo.deUsuarioEntre).toHaveBeenCalledWith(
      5,
      '2026-11-30 00:00:00',
      '2026-12-01 00:00:00',
    );
  });

  it('arma la fila del contrato; sin tokens, deviceid ""', async () => {
    const { servicio } = crear();
    await expect(servicio.cajasHoy({ fk_user: 5 }, sinDispositivos)).resolves.toEqual([
      {
        ref_local: 'CAJA-LOCAL-001',
        fk_apertura: 10,
        fecha_apertura: '2026-11-29 08:00:00',
        fecha_cierre: null,
        estado: 1,
        deviceid: '',
        almacen: 'BODEGA-NORTE',
        turno: 'Mañana',
        sucursal: 'SUCURSAL-NORTE',
      },
    ]);
  });

  it('repite cada apertura por dispositivo del usuario (LEFT JOIN de apipos)', async () => {
    const segunda = { ...APERTURA, id: 11, refLocal: 'CAJA-LOCAL-002' };
    const { servicio } = crear({ filas: [APERTURA, segunda] });
    const dispositivos = vi.fn(async () => ['PC-1', 'PC-2']);

    const res = await servicio.cajasHoy({ fk_user: 5 }, dispositivos);

    expect(dispositivos).toHaveBeenCalledWith(5);
    expect(res.map((r) => [r.fk_apertura, r.deviceid])).toEqual([
      [10, 'PC-1'],
      [10, 'PC-2'],
      [11, 'PC-1'],
      [11, 'PC-2'],
    ]);
  });

  it('sin almacén (NULL o 0): almacen y sucursal null, sin consultar sucursales', async () => {
    const { servicio, repo } = crear({
      filas: [
        { ...APERTURA, idAlmacen: null },
        { ...APERTURA, id: 11, idAlmacen: 0 },
      ],
    });
    const res = await servicio.cajasHoy({ fk_user: 5 }, sinDispositivos);
    expect(res.map((r) => [r.almacen, r.sucursal])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(repo.sucursalesDeAlmacen).not.toHaveBeenCalled();
  });

  it('almacén borrado: almacen null; sucursal: la primera que existe (INNER JOIN)', async () => {
    const { servicio } = crear({
      sucursales: { 7: [99, 3, 4] },
      refs: { 3: 'SUCURSAL-NORTE', 4: 'OTRA' },
    });
    const [fila] = await servicio.cajasHoy({ fk_user: 5 }, sinDispositivos);
    expect(fila).toMatchObject({ almacen: null, sucursal: 'SUCURSAL-NORTE' });
  });

  it('almacén sin sucursal → sucursal null', async () => {
    const { servicio } = crear({ sucursales: {} });
    const [fila] = await servicio.cajasHoy({ fk_user: 5 }, sinDispositivos);
    expect(fila.sucursal).toBeNull();
  });

  it('sin aperturas → [] sin más consultas', async () => {
    const { servicio, almacenes } = crear({ filas: [] });
    const dispositivos = vi.fn(async () => ['PC-1']);
    await expect(servicio.cajasHoy({ fk_user: 5 }, dispositivos)).resolves.toEqual([]);
    expect(dispositivos).not.toHaveBeenCalled();
    expect(almacenes.refsPorIds).not.toHaveBeenCalled();
  });
});

describe('AperturasRepositorio (SQL)', () => {
  function dbFalsa(respuesta: unknown[][]) {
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
    return { repo: new AperturasRepositorio(db), consultas };
  }

  it('deUsuarioEntre: rango de fecha (usa el índice), LEFT JOIN turnos, por rowid', async () => {
    const { repo, consultas } = dbFalsa([[10, 'L-1', '2026-11-29 08:00:00', null, 1, 7, 'Mañana']]);
    await expect(
      repo.deUsuarioEntre(5, '2026-11-29 00:00:00', '2026-11-30 00:00:00'),
    ).resolves.toEqual([APERTURA_SQL]);
    const { sql, params } = consultas[0];
    expect(sql).toContain(
      'left join `llx_integrospos_turnos` on `llx_integrospos_turnos`.`rowid` = `llx_integrospos_terminal_aperturacierre`.`fk_turno`',
    );
    expect(sql).toContain(
      'where (`llx_integrospos_terminal_aperturacierre`.`fk_user` = ? and `llx_integrospos_terminal_aperturacierre`.`fecha_apertura` >= ? and `llx_integrospos_terminal_aperturacierre`.`fecha_apertura` < ?)',
    );
    expect(sql).toContain('order by `llx_integrospos_terminal_aperturacierre`.`rowid` asc');
    expect(params).toEqual([5, '2026-11-29 00:00:00', '2026-11-30 00:00:00']);
  });

  it('sucursalesDeAlmacen: INNER JOIN, sin ORDER BY (como ->value() de apipos)', async () => {
    const { repo, consultas } = dbFalsa([[3], [4]]);
    await expect(repo.sucursalesDeAlmacen(7)).resolves.toEqual([3, 4]);
    const { sql, params } = consultas[0];
    expect(sql).toContain(
      'inner join `llx_pos_cash_sucursal` on `llx_pos_cash_sucursal`.`rowid` = `llx_pos_cash_sucursal_almacen`.`fk_cash_sucursal`',
    );
    expect(sql).not.toContain('order by');
    expect(params).toEqual([7]);
  });
});

const APERTURA_SQL: AperturaDelDia = {
  id: 10,
  refLocal: 'L-1',
  fechaApertura: '2026-11-29 08:00:00',
  fechaCierre: null,
  estado: 1,
  idAlmacen: 7,
  turno: 'Mañana',
};
