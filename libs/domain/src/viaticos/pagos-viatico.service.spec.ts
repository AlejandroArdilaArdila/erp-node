import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { EgresoLibreMotor } from '@erp/domain/compras';
import type { PagoIntegros, ViaticoParaPago } from './pagos-viatico.repositorio.js';
import {
  leerPagoViatico,
  MSG_DESEMBOLSO_PERIODO_CERRADO,
  PagosViaticoService,
  truncarComoDolibarr,
} from './pagos-viatico.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const P = (c: string) => `gastosviaticos.solicitudes.${c}`;
const con =
  (...claves: string[]) =>
  (x: string) =>
    claves.map(P).includes(x);
/** Error de Nest con cuerpo { error } que contiene el texto. */
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
function mensaje(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return (err as { response?: { error?: string } }).response?.error ?? String(err);
  }
  return '';
}
const TODO = con('desembolsar_viatico', 'anular_desembolso_viatico');

const APROBADO: ViaticoParaPago = {
  id: 5,
  ref: 'VT2612-0005',
  estado: 2,
  idSolicitante: 7,
  solicitante: 'Ana Pérez',
  solicitanteExiste: true,
  descripcion: 'Viaje a Cali',
  montoAprobado: '300000',
  gastado: '0',
  cantGastos: 0,
  fechaAprobacion: '2026-12-02 08:30:00',
  fechaEntrega: null,
  idEgreso: null,
  idEgresoComplemento: null,
  idReciboReintegro: null,
  idNotaLegalizacion: null,
  idDeduccionNomina: null,
};
const DESEMBOLSADO: ViaticoParaPago = {
  ...APROBADO,
  estado: 3,
  idEgreso: 90,
  fechaEntrega: '2026-12-03 09:00:00',
};
const LEGALIZADO: ViaticoParaPago = {
  ...DESEMBOLSADO,
  estado: 4,
  gastado: '350000',
  cantGastos: 2,
};
const PAGO = { fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '300000' }] };

function crear(
  v: ViaticoParaPago | null,
  pagos: Record<number, PagoIntegros> = {},
  cols = new Set(['fk_egreso_complemento', 'fk_recibo_reintegro', 'fk_deduccion_nomina']),
  cobro: unknown = null,
) {
  const repo = {
    viatico: vi.fn().mockResolvedValue(v),
    pago: vi
      .fn()
      .mockImplementation((_t: number, id: number) => Promise.resolve(pagos[id] ?? null)),
    bancos: vi.fn().mockResolvedValue([{ id: 1, nombre: 'Banco', cuenta: '11100501' }]),
    desembolsar: vi.fn().mockResolvedValue(true),
    anularDesembolso: vi.fn().mockResolvedValue(true),
    fijarComplemento: vi.fn(),
    fijarReintegro: vi.fn(),
    historial: vi.fn(),
  };
  const viaticos = {
    columnas: vi.fn().mockResolvedValue(cols),
    cuenta: vi
      .fn()
      .mockImplementation((c: string) =>
        Promise.resolve({ codigo: c, nombre: 'Cuenta', activa: true, hijas: 0 }),
      ),
  };
  const motor = {
    previo: vi.fn().mockResolvedValue({ mascara: 'CE{yy}{mm}-{0000}', prueba: {} }),
    registrarLibreEnTx: vi
      .fn()
      .mockResolvedValue({ idEgreso: 120, ref: 'CE2612-0120', pagadas: [] }),
    anularEnTx: vi.fn().mockResolvedValue({ idEgreso: 90, ref: 'CE2612-0090', reabiertas: [] }),
  };
  const recibos = {
    previo: vi.fn().mockResolvedValue({ mascara: 'RC{mm}{yy}-{0000000}', prueba: {} }),
    registrarLibreEnTx: vi.fn().mockResolvedValue({ idRecibo: 40, ref: 'RC1226-0000040' }),
    anularEnTx: vi.fn().mockResolvedValue({ idRecibo: 40, ref: 'RC1226-0000040', mensaje: '' }),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(
      new Map([
        ['GASTOSVIATICOS_CUENTA_ANTICIPO', '13301501'],
        ['GASTOSVIATICOS_CUENTA_EXCESO', '23809501'],
        ['GASTOSVIATICOS_CUENTA_CXC', '13659501'],
      ]),
    ),
  };
  const candados: string[][] = [];
  const transacciones = {
    ejecutarConBloqueos: (c: string[], fn: (t: unknown) => unknown) => {
      candados.push(c);
      return fn({});
    },
    ejecutar: (fn: (t: unknown) => unknown) => fn({}),
  };
  const deducciones = {
    estado: vi.fn().mockResolvedValue(cobro),
    quitarPendientes: vi.fn().mockResolvedValue(2),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 21, 15, 0) };
  return {
    s: new PagosViaticoService(
      repo as never,
      viaticos as never,
      motor as never,
      recibos as never,
      constantes as never,
      transacciones as never,
      reloj,
      deducciones as never,
    ),
    repo,
    motor,
    recibos,
    deducciones,
    candados,
  };
}

describe('leerPagoViatico', () => {
  it('quita medios sin cuenta o sin valor y exige al menos uno', () => {
    expect(
      leerPagoViatico({
        fecha: '2026-12-09',
        medios: [
          { idCuenta: 1, valor: '0100' },
          { idCuenta: 0, valor: '5' },
          { idCuenta: 2, valor: '' },
        ],
      }).medios,
    ).toEqual([{ idCuenta: 1, valor: '100' }]);
    expect(mensaje(() => leerPagoViatico({ fecha: '2026-12-09', medios: [] }))).toContain(
      'Elige al menos un medio de pago con valor.',
    );
  });

  it('rechaza centavos y fechas imposibles', () => {
    expect(
      mensaje(() =>
        leerPagoViatico({ fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '10.50' }] }),
      ),
    ).toContain('sin decimales');
    expect(mensaje(() => leerPagoViatico({ fecha: '2026-02-30', medios: [] }))).toContain(
      'La fecha no es válida.',
    );
  });
});

describe('truncarComoDolibarr', () => {
  it('corta solo si pasa del tamaño más 3, como dol_trunc', () => {
    expect(truncarComoDolibarr('a'.repeat(183), 180)).toBe('a'.repeat(183));
    expect(truncarComoDolibarr('a'.repeat(184), 180)).toBe(`${'a'.repeat(180)}…`);
  });
});

describe('PagosViaticoService.desembolsar', () => {
  it('genera el egreso libre del solicitante, desembolsa con la hora local y deja el historial', async () => {
    const { s, repo, motor, candados } = crear(APROBADO);
    const r = await s.desembolsar(USUARIO, 5, PAGO, TODO);
    expect(r).toEqual({
      mensaje: 'Viático desembolsado. Se generó y validó el egreso CE2612-0120.',
      idDoc: 120,
      ref: 'CE2612-0120',
    });
    expect(candados).toEqual([['egresos-consecutivo']]);
    const eg = motor.registrarLibreEnTx.mock.calls[0]?.[2] as EgresoLibreMotor;
    expect(eg).toMatchObject({
      tipoTercero: 3,
      idTercero: 7,
      fecha: '2026-12-09',
      observacion: 'Desembolso del viático VT2612-0005 - Viaje a Cali',
      medios: [{ idCuenta: 1, valor: '300000' }],
      origen: 'gastosviaticos',
    });
    expect(eg.lineas[0]).toMatchObject({
      cuenta: '13301501',
      detalle: 'Anticipo viático VT2612-0005',
      descripcion: 'Anticipo viático VT2612-0005 - Ana Pérez',
    });
    expect(eg.lineas[0]?.debito.toString()).toBe('300000');
    // Corrige gastosviaticos: la hora de entrega era la UTC del servidor.
    expect(repo.desembolsar).toHaveBeenCalledWith({}, 5, 120, '2026-12-09 21:15:00');
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'desembolso',
        detalle: 'Desembolso por $ 300.000 con el egreso CE2612-0120',
        tipoDoc: 'egreso',
        idDoc: 120,
        fecha: '2026-12-10 21:15:00',
      }),
    );
  });

  it('exige el permiso, el estado aprobado y que no tenga egreso vigente', async () => {
    await expect(crear(APROBADO).s.desembolsar(USUARIO, 5, PAGO, con())).rejects.toMatchObject(
      e('No tienes permiso para desembolsar viáticos.'),
    );
    await expect(crear(DESEMBOLSADO).s.desembolsar(USUARIO, 5, PAGO, TODO)).rejects.toMatchObject(
      e('Solo se desembolsa un viático aprobado; VT2612-0005 no lo está.'),
    );
    const conEgreso = { ...APROBADO, idEgreso: 90 };
    await expect(
      crear(conEgreso, { 90: { ref: 'CE1', estado: 10, monto: '300000' } }).s.desembolsar(
        USUARIO,
        5,
        PAGO,
        TODO,
      ),
    ).rejects.toMatchObject(e('VT2612-0005 ya tiene un egreso vigente.'));
    // Con el egreso anterior anulado sí se puede.
    await expect(
      crear(conEgreso, { 90: { ref: 'CE1', estado: 20, monto: '300000' } }).s.desembolsar(
        USUARIO,
        5,
        PAGO,
        TODO,
      ),
    ).resolves.toMatchObject({ idDoc: 120 });
  });

  it('los medios deben sumar exactamente el monto aprobado y la fecha no puede ser futura ni anterior a la aprobación', async () => {
    const { s, motor } = crear(APROBADO);
    await expect(
      s.desembolsar(USUARIO, 5, { ...PAGO, medios: [{ idCuenta: 1, valor: '299999' }] }, TODO),
    ).rejects.toMatchObject(
      e('Los medios de pago suman $ 299.999 y el monto aprobado es $ 300.000.'),
    );
    await expect(
      s.desembolsar(USUARIO, 5, { ...PAGO, fecha: '2026-12-11' }, TODO),
    ).rejects.toMatchObject(e('La fecha del desembolso no puede ser futura.'));
    await expect(
      s.desembolsar(USUARIO, 5, { ...PAGO, fecha: '2026-12-01' }, TODO),
    ).rejects.toMatchObject(
      e('La fecha del desembolso no puede ser anterior a la aprobación (02/12/2026).'),
    );
    expect(motor.registrarLibreEnTx).not.toHaveBeenCalled();
  });

  it('sin «ver todos» solo desembolsa sus propios viáticos', async () => {
    const otro = { ...APROBADO, idSolicitante: 99 };
    await expect(crear(otro).s.desembolsar(USUARIO, 5, PAGO, TODO)).rejects.toMatchObject(
      e('Solo puedes trabajar con tus propios viáticos.'),
    );
  });
});

describe('PagosViaticoService.anularDesembolso', () => {
  it('anula el egreso solo con el periodo abierto y vuelve a Aprobado', async () => {
    const { s, repo, motor } = crear(DESEMBOLSADO, {
      90: { ref: 'CE2612-0090', estado: 10, monto: '300000' },
    });
    const r = await s.anularDesembolso(USUARIO, 5, TODO);
    expect(r.mensaje).toBe(
      'Desembolso anulado: el egreso CE2612-0090 quedó anulado y el viático volvió a Aprobado.',
    );
    expect(motor.anularEnTx).toHaveBeenCalledWith({}, USUARIO, 90, {
      tipos: [2, 3],
      soloPeriodoAbierto: MSG_DESEMBOLSO_PERIODO_CERRADO,
      origen: 'gastosviaticos',
    });
    expect(repo.anularDesembolso).toHaveBeenCalledWith({}, 5);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'anula_desembolso',
        detalle: 'Anuló el desembolso y el egreso CE2612-0090',
      }),
    );
  });

  it('con el egreso ya anulado solo devuelve el viático a Aprobado', async () => {
    const { s, motor } = crear(DESEMBOLSADO, { 90: { ref: 'CE', estado: 20, monto: '1' } });
    expect((await s.anularDesembolso(USUARIO, 5, TODO)).mensaje).toBe(
      'Desembolso anulado: el viático volvió a Aprobado.',
    );
    expect(motor.anularEnTx).not.toHaveBeenCalled();
  });

  it('no con gastos ni con recibo de reintegro vigente', async () => {
    await expect(
      crear({ ...DESEMBOLSADO, cantGastos: 2 }).s.anularDesembolso(USUARIO, 5, TODO),
    ).rejects.toMatchObject(
      e('VT2612-0005 ya tiene 2 gasto(s) registrado(s): elimínalos antes de anular el desembolso.'),
    );
    await expect(
      crear(
        { ...DESEMBOLSADO, idReciboReintegro: 8 },
        { 8: { ref: 'RC1', estado: 10, monto: '1' } },
      ).s.anularDesembolso(USUARIO, 5, TODO),
    ).rejects.toMatchObject(
      e('VT2612-0005 tiene recibo de reintegro: anúlalo antes de anular el desembolso.'),
    );
    await expect(
      crear(DESEMBOLSADO).s.anularDesembolso(USUARIO, 5, con('desembolsar_viatico')),
    ).rejects.toMatchObject(e('No tienes permiso para anular desembolsos de viáticos.'));
  });
});

describe('PagosViaticoService.pagarExceso', () => {
  const EXCESO = { fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '50000' }] };

  it('paga lo gastado de más con un egreso a la cuenta por pagar', async () => {
    const { s, repo, motor } = crear(LEGALIZADO);
    const r = await s.pagarExceso(USUARIO, 5, EXCESO, TODO);
    expect(r.mensaje).toBe('Se generó y validó el egreso CE2612-0120 por $ 50.000.');
    const eg = motor.registrarLibreEnTx.mock.calls[0]?.[2] as EgresoLibreMotor;
    expect(eg.observacion).toBe('Pago del exceso del viático VT2612-0005');
    expect(eg.lineas[0]).toMatchObject({
      cuenta: '23809501',
      detalle: 'Exceso viático VT2612-0005',
      descripcion: 'Pago del exceso del viático VT2612-0005 - Ana Pérez',
    });
    expect(eg.lineas[0]?.debito.toString()).toBe('50000');
    expect(repo.fijarComplemento).toHaveBeenCalledWith({}, 5, 120);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'pago_exceso',
        detalle: 'Pago del exceso del viático VT2612-0005: CE2612-0120 por $ 50.000',
        tipoDoc: 'egreso_complemento',
      }),
    );
  });

  it('solo legalizado, con exceso, sin egreso del exceso vigente y no antes del desembolso', async () => {
    await expect(crear(DESEMBOLSADO).s.pagarExceso(USUARIO, 5, EXCESO, TODO)).rejects.toMatchObject(
      e('El exceso se paga con el viático legalizado'),
    );
    await expect(
      crear({ ...LEGALIZADO, gastado: '300000' }).s.pagarExceso(USUARIO, 5, EXCESO, TODO),
    ).rejects.toMatchObject(e('El empleado no gastó más de lo aprobado.'));
    await expect(
      crear(
        { ...LEGALIZADO, idEgresoComplemento: 77 },
        { 77: { ref: 'CE7', estado: 10, monto: '50000' } },
      ).s.pagarExceso(USUARIO, 5, EXCESO, TODO),
    ).rejects.toMatchObject(e('VT2612-0005 ya tiene el egreso del exceso.'));
    await expect(
      crear(LEGALIZADO).s.pagarExceso(USUARIO, 5, { ...EXCESO, fecha: '2026-12-02' }, TODO),
    ).rejects.toMatchObject(e('La fecha no puede ser anterior al desembolso (03/12/2026).'));
    await expect(
      crear(LEGALIZADO, {}, new Set()).s.pagarExceso(USUARIO, 5, EXCESO, TODO),
    ).rejects.toMatchObject(e('Falta reinicializar el módulo'));
  });
});

describe('PagosViaticoService.anularExceso', () => {
  it('anula el egreso del exceso y lo desamarra', async () => {
    const { s, repo, motor } = crear(
      { ...LEGALIZADO, idEgresoComplemento: 77 },
      { 77: { ref: 'CE2612-0077', estado: 10, monto: '50000' } },
    );
    motor.anularEnTx.mockResolvedValue({ idEgreso: 77, ref: 'CE2612-0077', reabiertas: [] });
    expect((await s.anularExceso(USUARIO, 5, TODO)).mensaje).toBe(
      'El egreso del exceso CE2612-0077 quedó anulado.',
    );
    expect(motor.anularEnTx).toHaveBeenCalledWith({}, USUARIO, 77, {
      tipos: [3],
      origen: 'gastosviaticos',
    });
    expect(repo.fijarComplemento).toHaveBeenCalledWith({}, 5, null);
  });

  it('sin egreso del exceso vigente responde que no lo tiene', async () => {
    await expect(crear(LEGALIZADO).s.anularExceso(USUARIO, 5, TODO)).rejects.toMatchObject(
      e('VT2612-0005 no tiene el egreso del exceso vigente.'),
    );
  });
});

describe('reintegro del saldo', () => {
  const CON_SALDO: ViaticoParaPago = { ...LEGALIZADO, gastado: '250000' };
  const REINTEGRO = { fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '50000' }] };

  it('recibo libre por el saldo, al crédito de anticipos si no hay nota de legalización', async () => {
    const { s, repo, recibos, candados } = crear(CON_SALDO);
    const r = await s.reintegro(USUARIO, 5, REINTEGRO, TODO);
    expect(r).toEqual({
      mensaje: 'Se generó y validó el recibo de reintegro RC1226-0000040 por $ 50.000.',
      idDoc: 40,
      ref: 'RC1226-0000040',
    });
    expect(candados).toEqual([['recibos-caja-consecutivo']]);
    const [, , rc] = recibos.registrarLibreEnTx.mock.calls[0] as [
      unknown,
      unknown,
      { idUsuarioTercero: number; observacion: string; lineas: Array<Record<string, unknown>> },
    ];
    expect(rc.idUsuarioTercero).toBe(7);
    expect(rc.observacion).toBe('Reintegro del saldo del viático VT2612-0005');
    expect(rc.lineas[0]?.cuenta).toBe('13301501');
    expect(String(rc.lineas[0]?.credito)).toBe('50000');
    expect(rc.lineas[0]?.descripcion).toBe('Reintegro viático VT2612-0005 - Ana Pérez');
    expect(repo.fijarReintegro).toHaveBeenCalledWith({}, 5, 40);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'reintegro',
        detalle: 'Reintegro del saldo del viático VT2612-0005: RC1226-0000040 por $ 50.000',
        tipoDoc: 'recibo',
        idDoc: 40,
      }),
    );
  });

  it('con cobro por nómina paga el resto y quita de nómina las cuotas que faltan', async () => {
    const { Decimal } = await import('@erp/shared');
    const cobro = {
      id: 3,
      activa: true,
      aplicado: Decimal.desdeTexto('20000'),
      programado: Decimal.CERO,
      porDescontar: Decimal.desdeTexto('30000'),
      cuotas: [
        { id: 1, desde: '2026-11-01', hasta: '2026-11-30', valor: '20000', estado: 'aplicada' },
        { id: 2, desde: '2026-12-01', hasta: '2026-12-31', valor: '30000', estado: 'en_borrador' },
      ],
    };
    const { s, repo, recibos, deducciones } = crear(
      { ...CON_SALDO, idNotaLegalizacion: 77, idDeduccionNomina: 3 },
      {},
      undefined,
      cobro,
    );
    // Saldo 50.000 − 20.000 ya descontados = 30.000.
    await expect(s.reintegro(USUARIO, 5, REINTEGRO, TODO)).rejects.toMatchObject(
      e('Los medios de pago suman $ 50.000 y el valor es $ 30.000.'),
    );
    const r = await s.reintegro(
      USUARIO,
      5,
      { fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '30000' }] },
      TODO,
    );
    expect(r.mensaje).toBe(
      'El empleado pagó el resto: se generó y validó el recibo RC1226-0000040 por $ 30.000 y se quitaron de nómina las cuotas que faltaban. Hay una nómina en borrador que ya traía una cuota: vuelve a guardarla para que no la descuente.',
    );
    const [, , rc] = recibos.registrarLibreEnTx.mock.calls[0] as [
      unknown,
      unknown,
      { observacion: string },
    ];
    expect(rc.observacion).toBe('Pago del resto del saldo del viático VT2612-0005');
    expect(deducciones.quitarPendientes).toHaveBeenCalledWith({}, cobro);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'cierra_cobro_nomina',
        detalle:
          'Pagó el resto con el recibo RC1226-0000040: se quitaron 2 cuota(s) pendientes de nómina',
        tipoDoc: 'deduccion_nomina',
        idDoc: 3,
      }),
    );
  });

  it('con nota de legalización va a la cuenta por cobrar al empleado', async () => {
    const { s, recibos } = crear({ ...CON_SALDO, idNotaLegalizacion: 77 });
    await s.reintegro(USUARIO, 5, REINTEGRO, TODO);
    const [, , rc] = recibos.registrarLibreEnTx.mock.calls[0] as [
      unknown,
      unknown,
      { lineas: Array<{ cuenta: string }> },
    ];
    expect(rc.lineas[0]?.cuenta).toBe('13659501');
  });

  it('rechaza sin legalizar, sin saldo, ya reintegrado o mal sumado', async () => {
    await expect(
      crear(DESEMBOLSADO).s.reintegro(USUARIO, 5, REINTEGRO, TODO),
    ).rejects.toMatchObject(e('Primero legaliza el viático'));
    await expect(crear(LEGALIZADO).s.reintegro(USUARIO, 5, REINTEGRO, TODO)).rejects.toMatchObject(
      e('No hay saldo por cobrar al empleado.'),
    );
    await expect(
      crear(
        { ...CON_SALDO, idReciboReintegro: 40 },
        {
          40: { ref: 'RC1226-0000040', estado: 10, monto: '50000' },
        },
      ).s.reintegro(USUARIO, 5, REINTEGRO, TODO),
    ).rejects.toMatchObject(e('VT2612-0005 ya tiene recibo de reintegro.'));
    await expect(
      crear(CON_SALDO).s.reintegro(
        USUARIO,
        5,
        { fecha: '2026-12-09', medios: [{ idCuenta: 1, valor: '40000' }] },
        TODO,
      ),
    ).rejects.toMatchObject(e('Los medios de pago suman $ 40.000 y el valor es $ 50.000.'));
    await expect(
      crear(CON_SALDO).s.reintegro(USUARIO, 5, { ...REINTEGRO, fecha: '2026-12-02' }, TODO),
    ).rejects.toMatchObject(e('La fecha no puede ser anterior al desembolso (03/12/2026).'));
  });

  it('sin las columnas del módulo reinicializado pide reinicializar', async () => {
    await expect(
      crear(CON_SALDO, {}, new Set(['fk_egreso_complemento'])).s.reintegro(
        USUARIO,
        5,
        REINTEGRO,
        TODO,
      ),
    ).rejects.toMatchObject(e('Falta reinicializar el módulo Gastos y viáticos'));
  });

  it('pide el permiso de desembolsar', async () => {
    await expect(
      crear(CON_SALDO).s.reintegro(USUARIO, 5, REINTEGRO, con('anular_desembolso_viatico')),
    ).rejects.toMatchObject(e('No tienes permiso para registrar reintegros.'));
  });

  it('anular: anula el recibo, lo desamarra y deja el historial', async () => {
    const { s, repo, recibos } = crear(
      { ...CON_SALDO, idReciboReintegro: 40 },
      {
        40: { ref: 'RC1226-0000040', estado: 10, monto: '50000' },
      },
    );
    expect(await s.anularReintegro(USUARIO, 5, TODO)).toEqual({
      mensaje: 'El recibo de reintegro RC1226-0000040 quedó anulado.',
    });
    expect(recibos.anularEnTx).toHaveBeenCalledWith({}, USUARIO, 40, 'gastosviaticos');
    expect(repo.fijarReintegro).toHaveBeenCalledWith({}, 5, null);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'anula_reintegro',
        detalle: 'Anuló el recibo de reintegro RC1226-0000040',
      }),
    );
  });

  it('anular sin recibo vigente', async () => {
    await expect(
      crear(
        { ...CON_SALDO, idReciboReintegro: 40 },
        {
          40: { ref: 'RC1226-0000040', estado: 20, monto: '50000' },
        },
      ).s.anularReintegro(USUARIO, 5, TODO),
    ).rejects.toMatchObject(e('VT2612-0005 no tiene el recibo de reintegro vigente.'));
  });
});
