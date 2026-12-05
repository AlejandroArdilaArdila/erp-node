import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { AlmacenesService } from '@erp/domain/inventario';
import type { TercerosService } from '@erp/domain/terceros';
import { phpJsonEncode } from '@erp/shared';
import { drizzle } from 'drizzle-orm/mysql2';
import type { ProductosService } from '@erp/domain/productos';
import { AperturasCajaService } from './aperturas-caja.service.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';
import { type AperturaDelDia, AperturasRepositorio } from './aperturas.repositorio.js';
import { type MovimientoCaja, MovimientosCajaRepositorio } from './movimientos-caja.repositorio.js';

const APERTURA: AperturaDelDia = {
  id: 10,
  refLocal: 'CAJA-LOCAL-001',
  fechaApertura: '2026-11-29 08:00:00',
  fechaCierre: null,
  estado: 1,
  idAlmacen: 7,
  turno: 'Mañana',
  dispositivoApertura: 'DEVICE-01',
};

const CAJERO: UsuarioAutenticado = { id: 5, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const ADMIN: UsuarioAutenticado = { ...CAJERO, id: 1, admin: true };

interface OpcionesPrueba {
  filas?: AperturaDelDia[];
  sucursales?: Record<number, number[]>;
  refs?: Record<number, string>;
  ahora?: Date;
  movimientos?: MovimientoCaja[];
  apertura?: { id: number; idUsuario: number } | null;
}

function crear({
  filas = [APERTURA],
  sucursales = { 7: [3] },
  refs = { 7: 'BODEGA-NORTE', 3: 'SUCURSAL-NORTE' },
  ahora = new Date('2026-11-29T15:00:00Z'),
  movimientos = [],
  apertura = { id: 10, idUsuario: 5 },
}: OpcionesPrueba = {}) {
  const repo = {
    deUsuarioEntre: vi.fn().mockResolvedValue(filas),
    porRefLocal: vi.fn().mockResolvedValue(apertura),
    sucursalesDeAlmacen: vi.fn(async (id: number) => sucursales[id] ?? []),
  };
  const almacenes = {
    refsPorIds: vi.fn(
      async (ids: number[]) =>
        new Map(ids.filter((id) => id in refs).map((id) => [id, refs[id]] as const)),
    ),
  };
  const terceros = {
    nombresPorIds: vi.fn(
      async () =>
        new Map<number, string | null>([
          [20, 'Cliente Uno'],
          [21, null],
        ]),
    ),
  };
  const movimientosRepo = { buscar: vi.fn().mockResolvedValue(movimientos) };
  const servicio = new AperturasCajaService(
    repo as unknown as AperturasRepositorio,
    new UbicacionesCaja(
      repo as unknown as AperturasRepositorio,
      almacenes as unknown as AlmacenesService,
    ),
    terceros as unknown as TercerosService,
    movimientosRepo as unknown as MovimientosCajaRepositorio,
    { ahora: () => ahora },
    { etiquetasPorIds: etiquetas } as unknown as ProductosService,
  );
  return { servicio, repo, almacenes, terceros, movimientosRepo };
}

describe('AperturasCajaService.cajasHoy (réplica corregida de AperturaCierreService::cajasHoy)', () => {
  it.each([[{}], [{ fk_user: 0 }], [{ fk_user: 'abc' }], [{ fk_user: null }], [{ fk_user: [] }]])(
    'sin fk_user válido (%j) → 400 { error }',
    async (entrada) => {
      const { servicio, repo } = crear();
      await expect(servicio.cajasHoy(entrada, CAJERO)).rejects.toMatchObject({
        status: 400,
        response: { error: 'El campo fk_user es requerido' },
      });
      expect(repo.deUsuarioEntre).not.toHaveBeenCalled();
    },
  );

  it('fk_user de otro usuario sin ser administrador → 403 (corrige S7)', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.cajasHoy({ fk_user: 6 }, CAJERO)).rejects.toMatchObject({
      status: 403,
    });
    expect(repo.deUsuarioEntre).not.toHaveBeenCalled();
    await expect(servicio.cajasHoy({ fk_user: 6 }, ADMIN)).resolves.toHaveLength(1);
  });

  it('"hoy" en hora local (corrige B7: apipos usaba UTC)', async () => {
    // 20:00 del 29 en Bogotá = 01:00 UTC del 30: apipos buscaba el 30.
    const { servicio, repo } = crear({ ahora: new Date('2026-11-30T01:00:00Z') });
    await servicio.cajasHoy({ fk_user: '5' }, CAJERO);
    expect(repo.deUsuarioEntre).toHaveBeenCalledWith(
      5,
      '2026-11-29 00:00:00',
      '2026-11-30 00:00:00',
    );
  });

  it('una fila por apertura, deviceid = device_ape (corrige B7)', async () => {
    const segunda = { ...APERTURA, id: 11, refLocal: 'CAJA-LOCAL-002', dispositivoApertura: null };
    const { servicio } = crear({ filas: [APERTURA, segunda] });
    await expect(servicio.cajasHoy({ fk_user: 5 }, CAJERO)).resolves.toEqual([
      {
        ref_local: 'CAJA-LOCAL-001',
        fk_apertura: 10,
        fecha_apertura: '2026-11-29 08:00:00',
        fecha_cierre: null,
        estado: 1,
        deviceid: 'DEVICE-01',
        almacen: 'BODEGA-NORTE',
        turno: 'Mañana',
        sucursal: 'SUCURSAL-NORTE',
      },
      expect.objectContaining({ fk_apertura: 11, deviceid: '' }),
    ]);
  });

  it('sin almacén (NULL o 0): almacen y sucursal null, sin consultar sucursales', async () => {
    const { servicio, repo } = crear({
      filas: [
        { ...APERTURA, idAlmacen: null },
        { ...APERTURA, id: 11, idAlmacen: 0 },
      ],
    });
    const res = await servicio.cajasHoy({ fk_user: 5 }, CAJERO);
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
    const [fila] = await servicio.cajasHoy({ fk_user: 5 }, CAJERO);
    expect(fila).toMatchObject({ almacen: null, sucursal: 'SUCURSAL-NORTE' });
  });

  it('almacén sin sucursal → sucursal null', async () => {
    const { servicio } = crear({ sucursales: {} });
    const [fila] = await servicio.cajasHoy({ fk_user: 5 }, CAJERO);
    expect(fila.sucursal).toBeNull();
  });

  it('sin aperturas → [] sin más consultas', async () => {
    const { servicio, almacenes } = crear({ filas: [] });
    await expect(servicio.cajasHoy({ fk_user: 5 }, CAJERO)).resolves.toEqual([]);
    expect(almacenes.refsPorIds).not.toHaveBeenCalled();
  });
});

const MOVIMIENTO: MovimientoCaja = {
  id: 1,
  ref: 'ES1126-0000001',
  monto: 50000,
  tipo: 2,
  fecha: '2026-11-29 10:00:00',
  descripcion: 'Retiro de caja',
  refLocal: 'ES-LOCAL-0001',
  idCliente: 20,
  idProducto: 30,
  metodosPago: '{"2": {"valor": 50000.5}, "1": {"valor": 10}}',
  refLocalApertura: 'CAJA-LOCAL-001',
};
const etiquetas = vi.fn(async () => new Map([[30, 'Servicio corresponsal']]));

describe('AperturasCajaService.movimientos (réplica de AperturaCierreService::movimientos)', () => {
  it.each([[{}], [{ fk_caja_local: '' }], [{ byUser: 0 }], [{ byUser: 'x', fk_caja_local: null }]])(
    'sin fk_caja_local ni byUser (%j) → 400',
    async (entrada) => {
      const { servicio } = crear();
      await expect(servicio.movimientos(entrada, CAJERO)).rejects.toMatchObject({
        status: 400,
        response: { error: 'Se requiere fk_caja_local o byUser' },
      });
    },
  );

  it('fk_caja_local como array → error (500 en apipos: "Array to string conversion")', async () => {
    const { servicio } = crear();
    await expect(servicio.movimientos({ fk_caja_local: ['x'] }, CAJERO)).rejects.toThrow(
      'Array to string conversion',
    );
  });

  it('caja inexistente → 404 con el ref_local', async () => {
    const { servicio } = crear({ apertura: null });
    await expect(servicio.movimientos({ fk_caja_local: ' CAJA-X ' }, CAJERO)).rejects.toMatchObject(
      {
        status: 404,
        response: { error: 'No se encontró la caja con ref_local: CAJA-X' },
      },
    );
  });

  it.each([
    [{ fk_caja_local: 'CAJA-LOCAL-001' }, { idApertura: 10, soloAperturasAbiertas: false }],
    [{ byUser: '5' }, { idUsuario: 5, soloAperturasAbiertas: false }],
    [
      { fk_caja_local: 'CAJA-LOCAL-001', byUser: 5, cerrado: true },
      { idApertura: 10, idUsuario: 5, soloAperturasAbiertas: true },
    ],
    // Solo el booleano JSON true activa el filtro.
    [
      { byUser: 5, cerrado: 'true' },
      { idUsuario: 5, soloAperturasAbiertas: false },
    ],
    [
      { byUser: 5, cerrado: 1 },
      { idUsuario: 5, soloAperturasAbiertas: false },
    ],
  ])('filtro de %j', async (entrada, filtro) => {
    const { servicio, movimientosRepo } = crear();
    await servicio.movimientos(entrada, CAJERO);
    expect(movimientosRepo.buscar).toHaveBeenCalledWith(filtro);
  });

  it('byUser o caja de otro usuario sin ser administrador → 403 (corrige S7)', async () => {
    const { servicio, movimientosRepo } = crear({ apertura: { id: 10, idUsuario: 6 } });
    await expect(servicio.movimientos({ byUser: 6 }, CAJERO)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      servicio.movimientos({ fk_caja_local: 'CAJA-LOCAL-001' }, CAJERO),
    ).rejects.toMatchObject({ status: 403 });
    expect(movimientosRepo.buscar).not.toHaveBeenCalled();
    await expect(
      servicio.movimientos({ fk_caja_local: 'CAJA-LOCAL-001' }, ADMIN),
    ).resolves.toMatchObject({ total: 0 });
  });

  it('arma el contrato; metodos_pago con el orden y los números de PHP', async () => {
    const { servicio } = crear({ movimientos: [MOVIMIENTO] });
    const res = await servicio.movimientos({ fk_caja_local: 'CAJA-LOCAL-001' }, CAJERO);
    expect(phpJsonEncode(res)).toBe(
      '{"fk_caja_local":"CAJA-LOCAL-001","total":1,"movimientos":[{"id":1,"ref":"ES1126-0000001",' +
        '"monto":50000,"tipo":2,"fecha":"2026-11-29 10:00:00","descripcion":"Retiro de caja",' +
        '"ref_local":"ES-LOCAL-0001","fk_client":20,"nombre_cliente":"Cliente Uno","fk_product":30,' +
        '"label_product":"Servicio corresponsal","fk_caja_local":"CAJA-LOCAL-001",' +
        '"metodos_pago":{"2":{"valor":50000.5},"1":{"valor":10}}}]}',
    );
  });

  it('valores vacíos: "" / 0 / null / [] como apipos', async () => {
    const { servicio } = crear({
      movimientos: [
        {
          ...MOVIMIENTO,
          ref: null,
          refLocal: null,
          idCliente: null,
          idProducto: null,
          metodosPago: null,
          refLocalApertura: null,
        },
        { ...MOVIMIENTO, id: 2, idCliente: 21, idProducto: 99, metodosPago: '[]' },
        { ...MOVIMIENTO, id: 3, idCliente: 77, metodosPago: 'no es json' },
      ],
    });
    const { movimientos } = await servicio.movimientos({ byUser: 5 }, CAJERO);
    expect(movimientos[0]).toMatchObject({
      ref: '',
      ref_local: '',
      fk_client: 0,
      nombre_cliente: '',
      fk_product: null,
      label_product: '',
      fk_caja_local: '',
      metodos_pago: [],
    });
    // Cliente con nom NULL, producto inexistente.
    expect(movimientos[1]).toMatchObject({ nombre_cliente: '', label_product: '' });
    expect(phpJsonEncode(movimientos[1].metodos_pago)).toBe('[]');
    // Cliente inexistente; JSON inválido → json_decode da null.
    expect(movimientos[2]).toMatchObject({ nombre_cliente: '', metodos_pago: null });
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
    const { repo, consultas } = dbFalsa([
      [10, 'L-1', '2026-11-29 08:00:00', null, 1, 7, 'Mañana', 'PC-1'],
    ]);
    // El SELECT incluye device_ape (deviceid de la respuesta).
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
  dispositivoApertura: 'PC-1',
};

describe('MovimientosCajaRepositorio.buscar (SQL)', () => {
  it('LEFT JOIN aperturas, filtros, JSON como texto, por fecha e id', async () => {
    const consultas: Array<{ sql: string; params: unknown }> = [];
    const responder = async (q: { sql: string }, params: unknown) => {
      consultas.push({ sql: q.sql, params });
      return [[], []];
    };
    const db = drizzle({
      client: { query: responder, execute: responder } as never,
      schema,
      mode: 'default',
    }) as unknown as LegacyDb;

    await new MovimientosCajaRepositorio(db).buscar({
      idApertura: 10,
      idUsuario: 5,
      soloAperturasAbiertas: true,
    });

    const { sql, params } = consultas[0];
    expect(sql).toContain('cast(`llx_pos_entrada_salidas`.`metodos_pago` as char)');
    expect(sql).toContain(
      'left join `llx_integrospos_terminal_aperturacierre` on `llx_integrospos_terminal_aperturacierre`.`rowid` = `llx_pos_entrada_salidas`.`fk_apertura`',
    );
    expect(sql).toContain(
      'where (`llx_pos_entrada_salidas`.`fk_apertura` = ? and `llx_pos_entrada_salidas`.`fk_usuario` = ? and `llx_integrospos_terminal_aperturacierre`.`estado` = ?)',
    );
    expect(sql).toContain(
      'order by `llx_pos_entrada_salidas`.`fecha` asc, `llx_pos_entrada_salidas`.`id` asc',
    );
    expect(params).toEqual([10, 5, 1]);
  });
});
