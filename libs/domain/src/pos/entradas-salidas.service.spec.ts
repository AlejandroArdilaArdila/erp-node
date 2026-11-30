import * as schema from '@erp/database';
import type { LegacyDb, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { drizzle } from 'drizzle-orm/mysql2';
import { DocumentosCajaRepositorio } from './documentos-caja.repositorio.js';
import { crearEntradaSalida } from './entradas-salidas-nativa.js';
import { EntradasSalidasService } from './entradas-salidas.service.js';
import { crearReciboCaja } from './recibo-caja-nativo.js';

vi.mock('./entradas-salidas-nativa.js', () => ({ crearEntradaSalida: vi.fn() }));
vi.mock('./recibo-caja-nativo.js', () => ({ crearReciboCaja: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

const CAJERO: UsuarioAutenticado = { id: 5, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const AHORA = new Date('2026-11-29T15:00:00Z'); // 10 a. m. en Bogotá

function crear(
  resultado: Record<string, unknown> = { id: 9, ref: 'ES1126-0000009', status: 0 },
  ventaPosNativa = false,
) {
  const repo = {
    crearEntradaSalida: vi.fn().mockResolvedValue(resultado),
    crearReciboCaja: vi.fn().mockResolvedValue(resultado),
    reciboPorRefLocal: vi.fn().mockResolvedValue(null),
    respaldarEntradaSalida: vi.fn(),
  };
  const transacciones = {
    conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
  };
  const sesion = { bloquear: vi.fn() };
  const consultas = { sesion: vi.fn(async (fn: (s: unknown) => unknown) => fn(sesion)) };
  const servicio = new EntradasSalidasService(
    repo as unknown as DocumentosCajaRepositorio,
    transacciones as unknown as TransaccionesLegado,
    { ahora: () => AHORA },
    consultas as never,
    { ventaPosNativa } as never,
  );
  return { servicio, repo, transacciones, consultas, sesion };
}

const MOVIMIENTO = {
  monto: '50000',
  tipo: '2',
  fk_usuario: 5,
  descripcion: ' Retiro Nequi ',
  refLocal: 'ES-LOCAL-1',
  fk_caja_local: 'CAJA-1',
  fk_product: 11,
  metodos_pago: [{ idMetodo: 1, valor: 50000.5 }],
};

describe('EntradasSalidasService.crear con VENTA_POS_NATIVA (etapa 14)', () => {
  it('usa el port en TypeScript con el mismo candado y el mismo JSON, sin el procedimiento', async () => {
    const fila = {
      id: 9,
      ref: 'ES1126-0000009',
      status: 0,
      message: 'Registro creado correctamente',
    };
    vi.mocked(crearEntradaSalida).mockResolvedValueOnce(fila as never);
    const { servicio, repo, transacciones, sesion } = crear(undefined, true);
    await expect(servicio.crear(MOVIMIENTO, CAJERO)).resolves.toEqual(fila);
    expect(sesion.bloquear).toHaveBeenCalledWith('documentos-caja-pos', 5);
    expect(repo.crearEntradaSalida).not.toHaveBeenCalled();
    expect(transacciones.conBloqueo).not.toHaveBeenCalled();
    const json = vi.mocked(crearEntradaSalida).mock.calls[0]?.[1];
    expect(JSON.parse(json)).toMatchObject({
      monto: 50000,
      tipo: 2,
      refLocal: 'ES-LOCAL-1',
    });
  });

  it('un error de validación del port responde 400 con la fila, igual que el procedimiento', async () => {
    vi.mocked(crearEntradaSalida).mockResolvedValueOnce({
      id: 0,
      ref: null,
      status: 1,
      message: 'El monto debe ser mayor a cero',
    } as never);
    const { servicio } = crear(undefined, true);
    await expect(servicio.crear(MOVIMIENTO, CAJERO)).rejects.toMatchObject({ status: 400 });
  });
});

describe('EntradasSalidasService.crear (createApp corregido)', () => {
  it('llama al procedimiento con el JSON de apipos, con el candado de numeración', async () => {
    const { servicio, repo, transacciones } = crear();
    await expect(servicio.crear(MOVIMIENTO, CAJERO)).resolves.toEqual({
      id: 9,
      ref: 'ES1126-0000009',
      status: 0,
    });
    expect(transacciones.conBloqueo).toHaveBeenCalledWith(
      'documentos-caja-pos',
      expect.any(Function),
    );
    expect(repo.crearEntradaSalida).toHaveBeenCalledWith(
      'DB',
      '{"monto":50000,"tipo":2,"fk_usuario":5,"fk_client":0,"descripcion":"Retiro Nequi",' +
        '"facturas_afectadas":[],"refLocal":"ES-LOCAL-1","fk_caja_local":"CAJA-1","fk_product":11,' +
        '"metodos_pago":[{"idMetodo":1,"valor":50000.5}]}',
    );
  });

  it.each([[{}], [{ tipo: 3 }], [{ tipo: 'x' }]])(
    'tipo inválido (%j) → 401 { message }',
    async (e) => {
      const { servicio, repo } = crear();
      await expect(servicio.crear(e, CAJERO)).rejects.toMatchObject({
        status: 401,
        response: { message: "El campo 'tipo' debe ser 1 (entrada) o 2 (salida)." },
      });
      expect(repo.crearEntradaSalida).not.toHaveBeenCalled();
    },
  );

  it('fk_usuario de otro usuario → 403 (S7)', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.crear({ ...MOVIMIENTO, fk_usuario: 6 }, CAJERO)).rejects.toMatchObject({
      status: 403,
    });
    expect(repo.crearEntradaSalida).not.toHaveBeenCalled();
  });

  it('el procedimiento rechaza (status 1 o sin id) → 400 con su fila', async () => {
    const fila = { id: 0, ref: null, status: 1, message: 'El monto debe ser mayor a cero' };
    const { servicio } = crear(fila);
    await expect(servicio.crear(MOVIMIENTO, CAJERO)).rejects.toMatchObject({
      status: 400,
      response: fila,
    });
  });

  it('error de MySQL → 500 sin el detalle interno', async () => {
    const { servicio, repo } = crear();
    repo.crearEntradaSalida.mockRejectedValue(new Error("Table 'llx_x' doesn't exist"));
    await expect(servicio.crear(MOVIMIENTO, CAJERO)).rejects.toMatchObject({
      status: 500,
      response: { status: 0, message: 'No se pudo registrar el documento de caja.' },
    });
  });
});

const RECIBO = {
  fk_soc: 20,
  tipo: 1,
  amount: '120000',
  metodos_pago: [{ idMetodo: 1, valor: 120000 }],
  facturas: [{ id: 3, valor: 120000 }],
  fk_user: '5',
  refLocal: 'RC-LOCAL-1',
};

describe('EntradasSalidasService.crearReciboCaja', () => {
  it('ok con status 1; mismo candado que las entradas/salidas', async () => {
    const { servicio, repo, transacciones } = crear({
      status: 1,
      message: 'OK',
      ref: 'RC1126-0000001',
    });
    await expect(servicio.crearReciboCaja(RECIBO, CAJERO)).resolves.toMatchObject({ status: 1 });
    expect(transacciones.conBloqueo).toHaveBeenCalledWith(
      'documentos-caja-pos',
      expect.any(Function),
    );
    expect(repo.crearReciboCaja).toHaveBeenCalledWith(
      'DB',
      '{"fk_soc":20,"tipo":1,"amount":120000,"observacion":"",' +
        '"metodos_pago":[{"idMetodo":1,"valor":120000}],"lineas_libres":null,' +
        '"facturas":[{"id":3,"valor":120000}],"fk_user":5,"refLocal":"RC-LOCAL-1",' +
        '"fk_caja_local":"","fk_client":0}',
    );
  });

  it.each([
    [{ ...RECIBO, fk_soc: 0 }, "El campo 'fk_soc' es obligatorio."],
    [{ ...RECIBO, tipo: 4 }, "El campo 'tipo' debe ser 1 (abono), 2 (anticipo) o 3 (libre)."],
    [{ ...RECIBO, amount: 'abc' }, "El campo 'amount' es obligatorio y debe ser mayor a 0."],
    [{ ...RECIBO, amount: 0 }, "El campo 'amount' es obligatorio y debe ser mayor a 0."],
    [{ ...RECIBO, metodos_pago: [] }, "El campo 'metodos_pago' es obligatorio."],
    [{ ...RECIBO, facturas: [] }, "El campo 'facturas' es obligatorio cuando 'tipo' es 1 (abono)."],
    [{ ...RECIBO, tipo: 3 }, "El campo 'lineas_libres' es obligatorio cuando 'tipo' es 3 (libre)."],
    [{ ...RECIBO, fk_user: null }, "El campo 'fk_user' es obligatorio."],
  ])('validación %# → 401', async (entrada, mensaje) => {
    const { servicio } = crear();
    await expect(servicio.crearReciboCaja(entrada, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: mensaje },
    });
  });

  it('el procedimiento rechaza (status distinto de 1) → 400', async () => {
    const { servicio } = crear({ status: 0, message: 'Factura ya pagada' });
    await expect(servicio.crearReciboCaja(RECIBO, CAJERO)).rejects.toMatchObject({ status: 400 });
  });

  it('fk_user de otro usuario → 403', async () => {
    const { servicio } = crear();
    await expect(servicio.crearReciboCaja({ ...RECIBO, fk_user: 6 }, CAJERO)).rejects.toMatchObject(
      { status: 403 },
    );
  });
});

describe('EntradasSalidasService.crearReciboCaja con VENTA_POS_NATIVA (etapa 15)', () => {
  it('regresión B51: tipo_fk_soc va en el JSON solo si el POS lo trae (null hacía fallar el recibo)', async () => {
    const { servicio, repo } = crear({ idRecibo: 1, status: 1 });
    await servicio.crearReciboCaja({ ...RECIBO, tipo_fk_soc: '2' }, CAJERO);
    await servicio.crearReciboCaja({ ...RECIBO, tipo_fk_soc: null }, CAJERO);
    const json = (n: number) =>
      JSON.parse(repo.crearReciboCaja.mock.calls[n]?.[1] as string) as object;
    expect(json(0)).toMatchObject({ tipo_fk_soc: 2 });
    expect(json(1)).not.toHaveProperty('tipo_fk_soc');
  });

  it('usa el port en TypeScript con el mismo candado y el mismo JSON, sin el procedimiento', async () => {
    const fila = { idRecibo: 4, ref: 'RC1126-0000004', status: 1, message: 'ok' };
    vi.mocked(crearReciboCaja).mockResolvedValueOnce(fila as never);
    const { servicio, repo, transacciones, sesion } = crear(undefined, true);
    await expect(servicio.crearReciboCaja(RECIBO, CAJERO)).resolves.toEqual(fila);
    expect(sesion.bloquear).toHaveBeenCalledWith('documentos-caja-pos', 5);
    expect(repo.crearReciboCaja).not.toHaveBeenCalled();
    expect(transacciones.conBloqueo).not.toHaveBeenCalled();
    const json = vi.mocked(crearReciboCaja).mock.calls[0]?.[1];
    expect(JSON.parse(json)).toMatchObject({ fk_soc: 20, tipo: 1, amount: 120000 });
  });

  it('status 2 del port responde 400 con la fila, igual que el procedimiento', async () => {
    vi.mocked(crearReciboCaja).mockResolvedValueOnce({
      idRecibo: 0,
      status: 2,
      message: 'x',
    } as never);
    const { servicio } = crear(undefined, true);
    await expect(servicio.crearReciboCaja(RECIBO, CAJERO)).rejects.toMatchObject({ status: 400 });
  });
});

describe('EntradasSalidasService.crearReciboCaja: reintento del POS (regresión B49)', () => {
  const PREVIO = {
    idRecibo: 7,
    ref: 'RC1126-0000007',
    idEntradaCaja: 30,
    refEntradaCaja: 'ES1126-0000030',
  };
  const FILA = {
    idRecibo: 7,
    ref: 'RC1126-0000007',
    status: 1,
    message: 'Recibo de caja creado, validado y con entrada de caja registrada correctamente.',
    idEntradaCaja: 30,
    refEntradaCaja: 'ES1126-0000030',
    docContableStatus: null,
    docContableMessage: null,
    docContableId: null,
    tipoDocContable: null,
  };

  it.each([false, true])(
    'con VENTA_POS_NATIVA=%s devuelve el mismo recibo (misma fila) sin crear otro, dentro del candado',
    async (nativa) => {
      const { servicio, repo, transacciones, sesion } = crear(undefined, nativa);
      repo.reciboPorRefLocal.mockResolvedValueOnce(PREVIO);
      await expect(servicio.crearReciboCaja(RECIBO, CAJERO)).resolves.toEqual(FILA);
      expect(repo.reciboPorRefLocal).toHaveBeenCalledWith('RC-LOCAL-1', 20);
      expect(repo.crearReciboCaja).not.toHaveBeenCalled();
      expect(crearReciboCaja).not.toHaveBeenCalled();
      if (nativa) expect(sesion.bloquear).toHaveBeenCalledWith('documentos-caja-pos', 5);
      else expect(transacciones.conBloqueo).toHaveBeenCalled();
    },
  );

  it('sin refLocal no busca y crea el recibo', async () => {
    const { servicio, repo } = crear({ idRecibo: 8, status: 1 });
    await servicio.crearReciboCaja({ ...RECIBO, refLocal: '' }, CAJERO);
    expect(repo.reciboPorRefLocal).not.toHaveBeenCalled();
    expect(repo.crearReciboCaja).toHaveBeenCalledTimes(1);
  });
});

describe('EntradasSalidasService.respaldar', () => {
  it('guarda la copia con fecha local y montos exactos', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.respaldar({
        refLocal: 'ES-LOCAL-1',
        monto: 50000.25,
        tipo: '2',
        fkUsuario: 5,
        nombreCliente: 'Juan',
        fecha: '2026-11-29T15:00:00Z',
        metodoPago: { idMetodo: 1 },
        facturasAfectadas: [],
      }),
    ).resolves.toEqual({ ok: true });
    expect(repo.respaldarEntradaSalida).toHaveBeenCalledWith({
      refLocal: 'ES-LOCAL-1',
      monto: '50000.25',
      tipo: 2,
      fkUsuario: 5,
      fkClient: null,
      nombreCliente: 'Juan',
      descripcion: null,
      facturasAfectadasJson: '[]',
      fecha: '2026-11-29 10:00:00',
      idServicio: null,
      metodoPagoJson: '{"idMetodo":1}',
      datosServerJson: null,
      fechaRecibido: '2026-11-29 10:00:00',
    });
  });

  it('fecha inválida → NULL (apipos: 500); sin refLocal → 401', async () => {
    const { servicio, repo } = crear();
    await servicio.respaldar({ refLocal: 'X', fecha: 'ayer' });
    expect(repo.respaldarEntradaSalida.mock.calls[0][0]).toMatchObject({ fecha: null });
    await expect(servicio.respaldar({})).rejects.toMatchObject({
      status: 401,
      response: { message: "El campo 'refLocal' es obligatorio." },
    });
  });
});

describe('DocumentosCajaRepositorio (SQL)', () => {
  function dbFalsa(respuesta: unknown) {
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
    return { db, consultas, repo: new DocumentosCajaRepositorio(db) };
  }

  it('CALL con CAST(? AS JSON) y la primera fila del primer resultado', async () => {
    const { db, consultas, repo } = dbFalsa([[[{ id: 9, status: 0 }], { affectedRows: 0 }], []]);
    await expect(repo.crearEntradaSalida(db, '{"a":1}')).resolves.toEqual({ id: 9, status: 0 });
    expect(consultas[0].sql).toBe('CALL sp_pos_entrada_salida_crear(CAST(? AS JSON))');
    expect(consultas[0].params).toEqual(['{"a":1}']);
    await repo.crearReciboCaja(db, '{}');
    expect(consultas[1].sql).toBe('CALL sp_pos_recibo_caja_crear(CAST(? AS JSON))');
  });

  it('respaldo: INSERT … ON DUPLICATE KEY UPDATE', async () => {
    const { consultas, repo } = dbFalsa([{ affectedRows: 1 }, []]);
    await repo.respaldarEntradaSalida({
      refLocal: 'R',
      monto: null,
      tipo: null,
      fkUsuario: null,
      fkClient: null,
      nombreCliente: 123,
      descripcion: null,
      facturasAfectadasJson: null,
      fecha: null,
      idServicio: null,
      metodoPagoJson: null,
      datosServerJson: null,
      fechaRecibido: '2026-11-29 10:00:00',
    });
    expect(consultas[0].sql).toContain('insert into `llx_pos_backup_entradas_salidas`');
    expect(consultas[0].sql).toContain('on duplicate key update');
    expect(consultas[0].params).toContain('123');
  });
});
