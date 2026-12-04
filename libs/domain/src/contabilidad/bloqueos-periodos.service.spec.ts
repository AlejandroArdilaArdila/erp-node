import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { BloqueosPeriodosService } from './bloqueos-periodos.service.js';

const actor = {
  id: 7,
  login: 'conta',
  nombre: 'Conta',
  admin: false,
  entity: 1,
} as UsuarioAutenticado;

function crear(constantes: Record<string, string> = {}) {
  const valores = { ...constantes };
  const excepciones = [{ id: 3, prefijo: '1592', naturaleza: 'credito', descripcion: 'Dep.' }];
  const repo = {
    bloqueos: vi.fn().mockResolvedValue([
      {
        id: 1,
        modo: 'rango',
        desde: '2026-08-01',
        hasta: '2026-08-31',
        alcance: 'grupos',
        estado: 0,
        motivo: 'm',
        idUsuarioBloqueo: 8,
        fechaBloqueo: '2026-09-08 07:00:00',
        idUsuarioReapertura: 9,
        fechaReapertura: null,
        motivoReapertura: null,
        reaperturaVence: null,
        fechaProgramada: null,
        totalDebito: '1000.25000000',
        totalCredito: '1000.25000000',
        movimientos: 10,
        documentos: 3,
        huella: 'x',
        verificacion: null,
        fechaVerificacion: null,
      },
    ]),
    grupos: vi.fn().mockResolvedValue(new Map([[1, ['ventas', 'otro']]])),
    existeBloqueo: vi.fn(async (id: number) => id === 1),
    bitacora: vi.fn().mockResolvedValue([
      {
        fecha: '2026-10-01 10:00:00',
        accion: 'reapertura',
        idUsuario: 9,
        documento: '',
        detalle: 'd',
      },
    ]),
    registrar: vi.fn(
      (_tx: unknown, _e: { accion: string; detalle: string; idBloqueo: number | null }) =>
        Promise.resolve(),
    ),
    controlesLibro: vi.fn().mockResolvedValue(3),
    // Reloj de la base en UTC: las horas se muestran 5 h antes (Bogotá)
    relojBase: vi.fn().mockResolvedValue({ ahora: '2026-12-04 15:00:00', desfase: 0 }),
    excepciones: vi.fn(async () => excepciones),
    excepcion: vi.fn(
      async (_tx: unknown, id: number) => excepciones.find((e) => e.id === id) ?? null,
    ),
    prefijoOcupado: vi.fn(async (_tx: unknown, _e: number, prefijo: string, excluir: number) =>
      excepciones.some((e) => e.prefijo === prefijo && e.id !== excluir),
    ),
    crearExcepcion: vi.fn().mockResolvedValue(10),
    editarExcepcion: vi.fn(),
    eliminarExcepcion: vi.fn(),
  };
  const servicioConstantes = {
    valores: vi.fn(async () => new Map(Object.entries(valores))),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres.filter((n) => n in valores).map((n) => ({ nombre: n, valor: valores[n] })),
    ),
    guardar: vi.fn(async (_tx: unknown, k: string, v: string) => {
      if (v === '') delete valores[k];
      else valores[k] = v;
    }),
  };
  const directorio = {
    nombresPorIds: vi.fn(
      async () =>
        new Map([
          [8, { id: 8, login: 'ana', nombre: 'Ana', apellido: 'Ruiz' }],
          [9, { id: 9, login: 'luis', nombre: null, apellido: null }],
        ]),
    ),
    activos: vi.fn().mockResolvedValue([
      { id: 9, login: 'luis', nombre: null, apellido: null },
      { id: 8, login: 'ana', nombre: 'Ana', apellido: 'Ruiz' },
    ]),
  };
  const servicio = new BloqueosPeriodosService(
    repo as never,
    servicioConstantes as never,
    directorio as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
  );
  return { servicio, repo, valores, servicioConstantes };
}

describe('BloqueosPeriodosService', () => {
  it('pantalla: periodo, grupos con etiqueta, nombres o login, valores por defecto', async () => {
    const p = await crear().servicio.pantalla();
    expect(p.periodos[0]).toMatchObject({
      periodo: 'agosto de 2026',
      grupos: ['Ventas', 'otro'],
      alcanceTexto: 'Ventas, otro',
      bloqueadoPor: 'Ana Ruiz',
      reabiertoPor: 'luis',
      totalDebito: '1000.25000000',
      fechaBloqueo: '2026-09-08 02:00:00',
    });
    expect(p.proteccion).toEqual({ controles: 3, activa: true, error: '' });
    expect(p.cierreAutomatico).toEqual({ activo: false, dia: 8, diasAviso: 3, usuarios: [] });
    expect(p.reglas).toEqual({
      sinContabilizar: 'rechazar',
      maxHorasReapertura: 5,
      volteadas: 'avisar',
      cuentasTercero: '13,22,23,2805',
    });
    expect(p.usuarios).toEqual([
      { id: 9, nombre: 'luis' },
      { id: 8, nombre: 'Ana Ruiz (ana)' },
    ]);
  });

  it('historial de un bloqueo que no existe: 404', async () => {
    await expect(crear().servicio.historial(5)).rejects.toBeInstanceOf(NotFoundException);
    expect((await crear().servicio.historial(1))[0]).toMatchObject({
      fecha: '2026-10-01 05:00:00',
      accion: 'Reapertura',
      usuario: 'luis',
    });
  });

  it('Corrige integros: los avisos del cierre automático solo a usuarios activos', async () => {
    const { servicio, valores } = crear();
    await expect(
      servicio.guardarCierreAutomatico(actor, {
        activo: true,
        dia: 8,
        diasAviso: 3,
        usuarios: [99],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const r = await servicio.guardarCierreAutomatico(actor, {
      activo: true,
      dia: 10,
      diasAviso: 0,
      usuarios: [8, 8, 9],
    });
    expect(r).toEqual({ activo: true, dia: 10, diasAviso: 0, usuarios: [8, 9] });
    expect(valores.INTEGROS_BLOQUEO_AUTO_USUARIOS).toBe('8,9');
  });

  it('reglas: anota en la bitácora cada cambio, sin bloqueo asociado (corrige integros)', async () => {
    const { servicio, repo } = crear();
    await servicio.guardarReglas(actor, {
      sinContabilizar: 'mover',
      maxHorasReapertura: 8,
      volteadas: 'avisar',
      cuentasTercero: '13, 22',
    });
    expect(
      repo.registrar.mock.calls.map((c) => [c[1].accion, c[1].detalle, c[1].idBloqueo]),
    ).toEqual([
      ['config_sin_contabilizar', 'De rechazar a mover', null],
      ['config_revision', 'Saldo contrario: avisar; cuentas por tercero: 13,22', null],
      ['config_reapertura', 'Máximo de reapertura de 5 h a 8 h', null],
    ]);
  });

  it('Corrige integros: sin cuentas por tercero se guarda "-" y se lee como ninguna', async () => {
    const { servicio, valores } = crear();
    const r = await servicio.guardarReglas(actor, {
      sinContabilizar: 'rechazar',
      maxHorasReapertura: 5,
      cuentasTercero: '',
    });
    expect(valores.INTEGROS_BLOQUEO_CUENTAS_TERCERO).toBe('-');
    expect(r.cuentasTercero).toBe('');
  });

  it('reglas sin cambios: no escribe nada', async () => {
    const { servicio, servicioConstantes, repo } = crear({
      INTEGROS_BLOQUEO_SIN_CONTABILIZAR: 'rechazar',
      INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS: '5',
      INTEGROS_BLOQUEO_VOLTEADAS: 'avisar',
      INTEGROS_BLOQUEO_CUENTAS_TERCERO: '13,22,23,2805',
    });
    await servicio.guardarReglas(actor, {
      sinContabilizar: 'rechazar',
      maxHorasReapertura: 5,
      volteadas: 'avisar',
      cuentasTercero: '13,22,23,2805',
    });
    expect(servicioConstantes.guardar).not.toHaveBeenCalled();
    expect(repo.registrar).not.toHaveBeenCalled();
  });

  it('excepciones: prefijo repetido, descripción larga y una que no existe', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.guardarExcepcion(actor, null, { prefijo: '1592', naturaleza: 'debito' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      servicio.guardarExcepcion(actor, null, {
        prefijo: '15',
        naturaleza: 'debito',
        descripcion: 'x'.repeat(256),
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      servicio.guardarExcepcion(actor, 99, { prefijo: '15', naturaleza: 'debito' }),
    ).rejects.toThrow(NotFoundException);
    await servicio.guardarExcepcion(actor, null, { prefijo: ' 2408 ', naturaleza: 'ambas' });
    expect(repo.crearExcepcion).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        prefijo: '2408',
        naturaleza: 'ambas',
        descripcion: '',
        idUsuario: 7,
      }),
    );
    expect(repo.registrar.mock.calls.at(-1)?.[1].detalle).toBe(
      'Prefijo 2408: saldo débito o crédito',
    );
    await servicio.eliminarExcepcion(actor, 3);
    expect(repo.registrar.mock.calls.at(-1)?.[1].detalle).toBe('Prefijo 1592 eliminado');
  });
});
