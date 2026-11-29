import * as schema from '@erp/database';
import type { LegacyDb, LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import { phpJsonEncode } from '@erp/shared';
import { drizzle } from 'drizzle-orm/mysql2';
import { type AperturaPorRef, AperturasRepositorio } from './aperturas.repositorio.js';
import type { InformeCierreService } from './informe-cierre.service.js';
import { RegistroCajaService } from './registro-caja.service.js';

const CAJERO: UsuarioAutenticado = { id: 5, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const AHORA = new Date('2026-11-29T13:00:00Z'); // 8:00 a. m. en Bogotá

const EXISTENTE: AperturaPorRef = {
  id: 10,
  idUsuario: 5,
  fechaApertura: '2026-11-29 07:55:00',
  base: 100000,
  estado: 1,
  refLocal: 'CAJA-LOCAL-001',
  idAlmacen: null,
  idTurno: 2,
  observacion: null,
  montoContadoCajero: null,
};

function crear({ porRef = null as AperturaPorRef | null, abierta = null as string | null } = {}) {
  const repo = {
    completaPorRefLocal: vi.fn().mockResolvedValue(porRef),
    fechaDeAbierta: vi.fn().mockResolvedValue(abierta),
    insertar: vi.fn().mockResolvedValue(77),
    guardarObservacion: vi.fn(),
    cerrar: vi.fn(),
  };
  const informes = { informe: vi.fn(async () => ({ rowid: 10 })) };
  const constantes = {
    valores: vi.fn(async () => new Map([['MAIN_INFO_SOCIETE_NOM', 'Mercaboy SAS']])),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: LegacyTx) => unknown) => fn('TX' as unknown as LegacyTx)),
    ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: LegacyTx) => unknown) =>
      fn('TX' as unknown as LegacyTx),
    ),
  };
  const servicio = new RegistroCajaService(
    repo as unknown as AperturasRepositorio,
    transacciones as unknown as TransaccionesLegado,
    informes as unknown as InformeCierreService,
    constantes as unknown as ConstantesService,
    { ahora: () => AHORA },
  );
  return { servicio, repo, transacciones, informes };
}

const APERTURA = {
  fk_user: 5,
  base: '100000',
  fecha: '2026-11-29T13:00:00.000Z',
  fk_caja_local: 'CAJA-LOCAL-002',
  deviceid: 'PC-1',
  id_almacen: '7',
  id_turno: 0,
};

describe('RegistroCajaService.abrir (entradaCaja corregida)', () => {
  it('crea la apertura con candado por usuario; fecha con Z en hora local', async () => {
    const { servicio, repo, transacciones } = crear();
    await expect(servicio.abrir(APERTURA, CAJERO)).resolves.toEqual({
      status: 0,
      message: 'Apertura de caja registrada correctamente',
      fk_user: 5,
      fecha_apertura: '2026-11-29 08:00:00',
      base: 100000,
      estado: 1,
      ref_local: 'CAJA-LOCAL-002',
      id_almacen: 7,
      id_turno: 0,
      fk_apertura: 77,
    });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'apertura-caja:5',
      expect.any(Function),
    );
    expect(repo.insertar).toHaveBeenCalledWith('TX', {
      idUsuario: 5,
      fechaApertura: '2026-11-29 08:00:00',
      base: 100000,
      refLocal: 'CAJA-LOCAL-002',
      dispositivo: 'PC-1',
      idAlmacen: 7,
      idTurno: null,
    });
  });

  it('ref_local existente → la devuelve sin insertar (idempotente)', async () => {
    const { servicio, repo } = crear({ porRef: EXISTENTE });
    await expect(servicio.abrir(APERTURA, CAJERO)).resolves.toEqual({
      status: 0,
      message: 'Apertura de caja ya existe',
      rowid: 10,
      fk_user: 5,
      fecha_apertura: '2026-11-29 07:55:00',
      base: 100000,
      estado: 1,
      ref_local: 'CAJA-LOCAL-001',
      id_almacen: 0,
      id_turno: 2,
    });
    expect(repo.insertar).not.toHaveBeenCalled();
    expect(repo.fechaDeAbierta).not.toHaveBeenCalled();
  });

  it('sin ref_local y con caja abierta → 403; guarda NULL como ref_local si no la hay', async () => {
    const conAbierta = crear({ abierta: '2026-11-28 08:00:00' });
    await expect(
      conAbierta.servicio.abrir({ ...APERTURA, fk_caja_local: '' }, CAJERO),
    ).rejects.toMatchObject({
      status: 403,
      response: {
        error:
          'La caja ya se encuentra abierta [2026-11-28 08:00:00]. Debe cerrar la caja actual antes de abrir una nueva.',
      },
    });
    expect(conAbierta.repo.fechaDeAbierta).toHaveBeenCalledWith('TX', 5);

    const libre = crear();
    const res = await libre.servicio.abrir({ ...APERTURA, fk_caja_local: null }, CAJERO);
    expect(res.ref_local).toBe('');
    expect(libre.repo.insertar.mock.calls[0][1]).toMatchObject({ refLocal: null });
  });

  it('B9: ref_local nuevo con otra caja del usuario abierta → 403 sin insertar', async () => {
    const { servicio, repo } = crear({ abierta: '2026-11-28 08:00:00' });
    await expect(servicio.abrir(APERTURA, CAJERO)).rejects.toMatchObject({
      status: 403,
      response: {
        error:
          'La caja ya se encuentra abierta [2026-11-28 08:00:00]. Debe cerrar la caja actual antes de abrir una nueva.',
      },
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('sin fk_user → 400; fk_user de otro → 403 (S7)', async () => {
    const { servicio, transacciones } = crear();
    await expect(servicio.abrir({ base: 1 }, CAJERO)).rejects.toMatchObject({
      status: 400,
      response: { error: 'El campo fk_user es requerido' },
    });
    await expect(servicio.abrir({ ...APERTURA, fk_user: 6 }, CAJERO)).rejects.toMatchObject({
      status: 403,
    });
    expect(transacciones.ejecutarConBloqueo).not.toHaveBeenCalled();
  });

  it('INSERT rechazado por el índice único (apipos la creó a la vez) → devuelve la existente', async () => {
    const { servicio, repo } = crear();
    repo.completaPorRefLocal.mockResolvedValueOnce(null).mockResolvedValueOnce(EXISTENTE);
    repo.insertar.mockRejectedValueOnce(
      Object.assign(new Error('Failed query'), { cause: { errno: 1062, code: 'ER_DUP_ENTRY' } }),
    );
    await expect(servicio.abrir(APERTURA, CAJERO)).resolves.toMatchObject({
      message: 'Apertura de caja ya existe',
      rowid: 10,
    });
  });

  it('otro error al insertar → se propaga', async () => {
    const { servicio, repo } = crear();
    repo.insertar.mockRejectedValueOnce(new Error('conexión perdida'));
    await expect(servicio.abrir(APERTURA, CAJERO)).rejects.toThrow('conexión perdida');
  });

  it('ref_local existente de otro usuario → 403', async () => {
    const { servicio } = crear({ porRef: { ...EXISTENTE, idUsuario: 6 } });
    await expect(servicio.abrir(APERTURA, CAJERO)).rejects.toMatchObject({ status: 403 });
  });

  it('base decimal se redondea a pesos; sin fecha → ahora local; deviceid vacío → ""', async () => {
    const { servicio, repo } = crear();
    const res = await servicio.abrir(
      { fk_user: 5, base: 50000.5, deviceid: '', fk_caja_local: 'X' },
      CAJERO,
    );
    expect(res).toMatchObject({ base: 50001, fecha_apertura: '2026-11-29 08:00:00' });
    expect(repo.insertar.mock.calls[0][1]).toMatchObject({ dispositivo: '', idAlmacen: null });
  });
});

describe('RegistroCajaService.agregarObservacion', () => {
  it.each([
    [{}],
    [{ fk_caja_local: 'X' }],
    [{ observacion: 'y' }],
    [{ fk_caja_local: ' ', observacion: 'y' }],
  ])('faltan datos (%j) → 400', async (entrada) => {
    const { servicio } = crear();
    await expect(servicio.agregarObservacion(entrada, CAJERO)).rejects.toMatchObject({
      status: 400,
      response: { error: 'Se requieren fk_caja_local y observacion' },
    });
  });

  it('caja inexistente → 404', async () => {
    const { servicio } = crear();
    await expect(
      servicio.agregarObservacion({ fk_caja_local: 'NO', observacion: 'x' }, CAJERO),
    ).rejects.toMatchObject({
      status: 404,
      response: { error: 'No se encontró la caja con ref_local: NO' },
    });
  });

  it('bloquea la fila (FOR UPDATE) y agrega al historial existente, hora local', async () => {
    const { servicio, repo } = crear({
      porRef: {
        ...EXISTENTE,
        observacion: '[{"obs": "Primera", "fecha": "2026-11-29 07:00:00", "deviceid": ""}]',
      },
    });
    const res = await servicio.agregarObservacion(
      { fk_caja_local: 'CAJA-LOCAL-001', observacion: ' Faltan $5.000 ', device: 'PC-1' },
      CAJERO,
    );
    expect(repo.completaPorRefLocal).toHaveBeenCalledWith('TX', 'CAJA-LOCAL-001', true);
    const esperado =
      '[{"obs":"Primera","fecha":"2026-11-29 07:00:00","deviceid":""},' +
      '{"obs":"Faltan $5.000","fecha":"2026-11-29 08:00:00","deviceid":"PC-1"}]';
    expect(repo.guardarObservacion).toHaveBeenCalledWith('TX', 10, esperado);
    expect(phpJsonEncode(res)).toBe(
      `{"status":0,"message":"Observación registrada correctamente","observacion":${esperado}}`,
    );
  });

  it('historial inválido o no array → empieza de cero', async () => {
    const { servicio, repo } = crear({ porRef: { ...EXISTENTE, observacion: '"texto"' } });
    await servicio.agregarObservacion({ fk_caja_local: 'X', observacion: 'a' }, CAJERO);
    expect(repo.guardarObservacion.mock.calls[0][2]).toBe(
      '[{"obs":"a","fecha":"2026-11-29 08:00:00","deviceid":""}]',
    );
  });

  it('caja de otro usuario → 403 sin escribir (S7)', async () => {
    const { servicio, repo } = crear({ porRef: { ...EXISTENTE, idUsuario: 6 } });
    await expect(
      servicio.agregarObservacion({ fk_caja_local: 'X', observacion: 'a' }, CAJERO),
    ).rejects.toMatchObject({ status: 403 });
    expect(repo.guardarObservacion).not.toHaveBeenCalled();
  });
});

const CIERRE = {
  fk_caja_local: 'CAJA-LOCAL-001',
  fecha: '2026-11-30T01:00:00Z',
  deviceid: 'PC-2',
  cajero: '250000.505',
  efectivo_entregado: 150000,
  datos: { billetes: [{ valor: 50000, cantidad: 3 }] },
  cierreCaja: {
    totalVentas: 250000.4,
    ventasTotales: [{ idMetodo: 1, tipo: 'Efectivo', valor: 0.1 }],
  },
};
const nombreDe = async () => 'Cajero Uno';

describe('RegistroCajaService.cerrar (cierreCaja corregido)', () => {
  it('cierra con FOR UPDATE, guarda lo del POS y devuelve el informe', async () => {
    const { servicio, repo, informes } = crear({ porRef: { ...EXISTENTE, idAlmacen: 7 } });
    await expect(servicio.cerrar(CIERRE, CAJERO, nombreDe)).resolves.toEqual({
      status: 0,
      message: 'Cierre de caja realizado correctamente',
      error: 'Cierre de caja realizado correctamente',
      rowid: 10,
      nombreEmpresa: 'Mercaboy SAS',
      monto_contado_cajero: 250000.505,
      id_almacen: 7,
      id_turno: 2,
      cierre: { rowid: 10 },
    });
    expect(repo.completaPorRefLocal).toHaveBeenCalledWith('TX', 'CAJA-LOCAL-001', true);
    expect(repo.cerrar).toHaveBeenCalledWith('TX', 10, {
      // 01:00 UTC del 30 = 8 p. m. del 29 en Bogotá
      fechaCierre: '2026-11-29 20:00:00',
      datos: '{"billetes":[{"valor":50000,"cantidad":3}]}',
      totalVentas: 250000,
      ventasMedios: '[{"idMetodo":1,"tipo":"Efectivo","valor":0.1}]',
      dispositivo: 'PC-2',
      montoContadoCajero: '250000.505',
      efectivoEntregado: '150000',
    });
    expect(informes.informe).toHaveBeenCalledWith(10, nombreDe);
  });

  it('caja ya cerrada → no reescribe y responde con lo guardado (idempotente)', async () => {
    const { servicio, repo } = crear({
      porRef: { ...EXISTENTE, estado: 2, montoContadoCajero: '249000.00' },
    });
    const res = await servicio.cerrar(CIERRE, CAJERO, nombreDe);
    expect(repo.cerrar).not.toHaveBeenCalled();
    expect(res).toMatchObject({ rowid: 10, monto_contado_cajero: 249000 });
  });

  it.each([[{}], [{ fk_caja_local: '  ' }]])('sin fk_caja_local (%j) → 401', async (entrada) => {
    const { servicio, repo } = crear({ porRef: EXISTENTE });
    await expect(servicio.cerrar(entrada, CAJERO, nombreDe)).rejects.toMatchObject({
      status: 401,
      response: { error: 'No se encontró ninguna caja abierta para este usuario' },
    });
    expect(repo.completaPorRefLocal).not.toHaveBeenCalled();
  });

  it('caja inexistente → 401; de otro usuario → 403 sin escribir', async () => {
    await expect(crear().servicio.cerrar(CIERRE, CAJERO, nombreDe)).rejects.toMatchObject({
      status: 401,
    });
    const ajena = crear({ porRef: { ...EXISTENTE, idUsuario: 6 } });
    await expect(ajena.servicio.cerrar(CIERRE, CAJERO, nombreDe)).rejects.toMatchObject({
      status: 403,
    });
    expect(ajena.repo.cerrar).not.toHaveBeenCalled();
  });

  it('sin datos, cajero ni cierreCaja → NULL / 0 / [] (apipos: 500 sin datos)', async () => {
    const { servicio, repo } = crear({ porRef: EXISTENTE });
    const res = await servicio.cerrar({ fk_caja_local: 'CAJA-LOCAL-001' }, CAJERO, nombreDe);
    expect(repo.cerrar.mock.calls[0][2]).toMatchObject({
      datos: null,
      totalVentas: 0,
      ventasMedios: '[]',
      dispositivo: '',
      montoContadoCajero: null,
      efectivoEntregado: null,
    });
    expect(res.monto_contado_cajero).toBeNull();
  });

  it.each([
    ['{"a": 1}', '{"a": 1}'],
    ['texto suelto', '"texto suelto"'],
  ])('datos como texto %j → %s', async (datos, guardado) => {
    const { servicio, repo } = crear({ porRef: EXISTENTE });
    await servicio.cerrar({ fk_caja_local: 'CAJA-LOCAL-001', datos }, CAJERO, nombreDe);
    expect(repo.cerrar.mock.calls[0][2].datos).toBe(guardado);
  });
});

describe('AperturasRepositorio: escrituras (SQL)', () => {
  function dbFalsa(respuesta: unknown = [[], []]) {
    const consultas: Array<{ sql: string; params: unknown }> = [];
    const responder = async (q: { sql: string }, params: unknown) => {
      consultas.push({ sql: q.sql, params });
      return respuesta;
    };
    const db = drizzle({
      client: { query: responder, execute: responder } as never,
      schema,
      mode: 'default',
    }) as unknown as LegacyDb;
    return { repo: new AperturasRepositorio(db), db, consultas };
  }

  it('completaPorRefLocal(…, true) → FOR UPDATE', async () => {
    const { repo, db, consultas } = dbFalsa();
    await repo.completaPorRefLocal(db, 'R', true);
    await repo.completaPorRefLocal(db, 'R');
    expect(consultas[0].sql).toMatch(/limit \? for update$/);
    expect(consultas[1].sql).not.toContain('for update');
  });

  it('insertar: ventas_medios "[]", estado 1 y devuelve el insertId', async () => {
    const { repo, db, consultas } = dbFalsa([{ insertId: 77 }, []]);
    await expect(
      repo.insertar(db as unknown as LegacyTx, {
        idUsuario: 5,
        fechaApertura: '2026-11-29 08:00:00',
        base: 100000,
        refLocal: null,
        dispositivo: 'PC-1',
        idAlmacen: 7,
        idTurno: null,
      }),
    ).resolves.toBe(77);
    expect(consultas[0].sql).toContain('insert into `llx_integrospos_terminal_aperturacierre`');
    expect(consultas[0].sql).toContain("'[]'");
  });
});
