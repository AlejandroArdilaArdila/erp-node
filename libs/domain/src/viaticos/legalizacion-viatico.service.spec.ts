import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { LineaNota } from '@erp/domain/contabilidad';
import type {
  GastoLegalizacion,
  PagoIntegros,
  ViaticoParaPago,
} from './pagos-viatico.repositorio.js';
import {
  LegalizacionViaticoService,
  MSG_REVERTIR_SIN_NOTA,
} from './legalizacion-viatico.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const P = (c: string) => `gastosviaticos.solicitudes.${c}`;
const con =
  (...claves: string[]) =>
  (x: string) =>
    claves.map(P).includes(x);
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const TODO = con('save_viatico');

const DESEMBOLSADO: ViaticoParaPago = {
  id: 5,
  ref: 'VT2612-0005',
  estado: 3,
  idSolicitante: 7,
  solicitante: 'Ana Pérez',
  solicitanteExiste: true,
  descripcion: 'Viaje a Cali',
  montoAprobado: '300000',
  gastado: '250000',
  cantGastos: 2,
  fechaAprobacion: '2026-12-02 08:30:00',
  fechaEntrega: '2026-12-03 09:00:00',
  idEgreso: 90,
  idEgresoComplemento: null,
  idReciboReintegro: null,
  idNotaLegalizacion: null,
  idDeduccionNomina: null,
};
const LEGALIZADO: ViaticoParaPago = { ...DESEMBOLSADO, estado: 4, idNotaLegalizacion: 300 };
const GASTOS: GastoLegalizacion[] = [
  {
    concepto: 'Hotel',
    valor: '200000',
    base: '0',
    cuenta: '51551001',
    idCentroCostos: 3,
    tipoTercero: 2,
    idTercero: 44,
  },
  {
    concepto: 'Taxi',
    valor: '50000',
    base: '0',
    cuenta: '51551501',
    idCentroCostos: null,
    tipoTercero: 0,
    idTercero: null,
  },
];

function crear(
  v: ViaticoParaPago | null,
  o: {
    validaciones?: Array<{ nivel: string; texto: string }>;
    gastos?: GastoLegalizacion[];
    pagos?: Record<number, PagoIntegros>;
    cobroActivo?: boolean;
    gastadoFicha?: string;
  } = {},
) {
  const repo = {
    viatico: vi.fn().mockResolvedValue(v),
    pago: vi
      .fn()
      .mockImplementation((_t: number, id: number) => Promise.resolve(o.pagos?.[id] ?? null)),
    gastosLegalizacion: vi.fn().mockResolvedValue(o.gastos ?? GASTOS),
    legalizar: vi.fn().mockResolvedValue(true),
    revertirLegalizacion: vi.fn().mockResolvedValue(true),
    nota: vi.fn().mockResolvedValue({ ref: 'NC2612-0300', estado: 10 }),
    cobroActivo: vi.fn().mockResolvedValue(o.cobroActivo ?? false),
    historial: vi.fn(),
  };
  const viaticos = {
    columnas: vi.fn().mockResolvedValue(new Set(['fk_deduccion_nomina'])),
    cuenta: vi
      .fn()
      .mockImplementation((c: string) =>
        Promise.resolve(
          c === 'MALA' ? null : { codigo: c, nombre: `Cuenta ${c}`, activa: true, hijas: 0 },
        ),
      ),
  };
  const ficha = {
    ficha: vi.fn().mockResolvedValue({
      viatico: { estado: v?.estado ?? 3, montoAprobado: v?.montoAprobado ?? '0' },
      totales: { gastado: o.gastadoFicha ?? v?.gastado ?? '0' },
      validaciones: o.validaciones ?? [{ nivel: 'ok', texto: 'Todo bien.' }],
    }),
  };
  const generadas = {
    numeracion: vi.fn().mockResolvedValue({ mascara: 'NC{yy}{mm}-{0000}', sinDecimales: true }),
    crearValidada: vi.fn().mockResolvedValue({ idNota: 300, ref: 'NC2612-0300' }),
  };
  const notas = { empresa: vi.fn().mockResolvedValue('Empresa'), anularGenerada: vi.fn() };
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
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 21, 15, 0) };
  return {
    s: new LegalizacionViaticoService(
      repo as never,
      viaticos as never,
      ficha as never,
      generadas as never,
      notas as never,
      constantes as never,
      transacciones as never,
      reloj,
    ),
    repo,
    generadas,
    notas,
    candados,
  };
}

describe('LegalizacionViaticoService.legalizar', () => {
  it('nota con un débito por gasto, crédito a anticipos y el saldo a la cuenta por cobrar', async () => {
    const { s, generadas, repo, candados } = crear(DESEMBOLSADO);
    const r = await s.legalizar(USUARIO, 5, TODO);
    expect(candados).toEqual([['notas-contables-consecutivo']]);
    const n = generadas.crearValidada.mock.calls[0][2] as {
      fecha: string;
      observacion: string;
      tipoNota: string | null;
      lineas: LineaNota[];
    };
    // Corrige gastosviaticos: el día es el de Colombia (21:15 del 10), no el UTC (ya el 11).
    expect(n.fecha).toBe('2026-12-10');
    expect(n.observacion).toBe('Legalización del viático VT2612-0005 - Viaje a Cali');
    expect(n.tipoNota).toBeNull();
    expect(
      n.lineas.map((l) => [
        l.cuenta,
        l.debito,
        l.credito,
        l.tipoTercero,
        l.idTercero,
        l.idCentroCostos,
      ]),
    ).toEqual([
      ['51551001', '200000', '0', 2, 44, 3],
      ['51551501', '50000', '0', 3, 7, null],
      ['13301501', '0', '300000', 3, 7, null],
      ['13659501', '50000', '0', 3, 7, null],
    ]);
    expect(n.lineas[0].descripcion).toBe('Hotel - viático VT2612-0005');
    expect(repo.legalizar).toHaveBeenCalledWith({}, 5, {
      idNota: 300,
      fechaCierre: '2026-12-10 21:15:00',
      gastado: '250000',
      extendido: '0',
    });
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'legaliza',
        detalle: 'Legalizó $ 250.000 en gastos con la nota contable NC2612-0300',
        tipoDoc: 'nota',
        idDoc: 300,
      }),
    );
    expect(r.mensaje).toBe(
      'Viático VT2612-0005 legalizado con la nota contable NC2612-0300. Quedan $ 50.000 por cobrar al empleado.',
    );
  });

  it('gastó de más: la diferencia va a la cuenta por pagar y queda como extendido', async () => {
    const v = { ...DESEMBOLSADO, gastado: '350000' };
    const gastos = [{ ...GASTOS[0], valor: '350000' }];
    const { s, generadas, repo } = crear(v, { gastos });
    const r = await s.legalizar(USUARIO, 5, TODO);
    const lineas = (generadas.crearValidada.mock.calls[0][2] as { lineas: LineaNota[] }).lineas;
    expect(lineas.at(-1)).toMatchObject({ cuenta: '23809501', debito: '0', credito: '50000' });
    expect(repo.legalizar.mock.calls[0][2]).toMatchObject({ extendido: '50000' });
    expect(r.mensaje).toContain('Quedan $ 50.000 por pagar al empleado.');
  });

  it('con errores en la revisión no legaliza', async () => {
    const { s, generadas } = crear(DESEMBOLSADO, {
      validaciones: [
        { nivel: 'error', texto: 'El egreso CE1 está anulado.' },
        { nivel: 'aviso', texto: 'Sin soporte.' },
      ],
    });
    await expect(s.legalizar(USUARIO, 5, TODO)).rejects.toMatchObject(
      e('No se puede legalizar: El egreso CE1 está anulado.'),
    );
    expect(generadas.crearValidada).not.toHaveBeenCalled();
  });

  it('si los gastos cambiaron entre la revisión y la transacción, no legaliza', async () => {
    const { s, generadas } = crear(DESEMBOLSADO, { gastadoFicha: '200000' });
    await expect(s.legalizar(USUARIO, 5, TODO)).rejects.toMatchObject(e('cambiaron'));
    expect(generadas.crearValidada).not.toHaveBeenCalled();
  });

  it('una cuenta de gasto que ya no sirve detiene la nota', async () => {
    const gastos = [{ ...GASTOS[0], cuenta: 'MALA', valor: '250000' }];
    const { s, generadas } = crear(DESEMBOLSADO, { gastos });
    await expect(s.legalizar(USUARIO, 5, TODO)).rejects.toMatchObject(e('Gasto 1: la cuenta MALA'));
    expect(generadas.crearValidada).not.toHaveBeenCalled();
  });

  it('sin permiso responde 403 y otro estado responde 409', async () => {
    await expect(crear(DESEMBOLSADO).s.legalizar(USUARIO, 5, con())).rejects.toMatchObject(
      e('No tienes permiso para legalizar viáticos.'),
    );
    await expect(crear(LEGALIZADO).s.legalizar(USUARIO, 5, TODO)).rejects.toMatchObject(
      e('Solo se legaliza un viático desembolsado.'),
    );
  });
});

describe('LegalizacionViaticoService.revertir', () => {
  it('anula la nota y devuelve el viático a Desembolsado', async () => {
    const { s, notas, repo } = crear(LEGALIZADO);
    const r = await s.revertir(USUARIO, 5, TODO);
    expect(notas.anularGenerada).toHaveBeenCalledWith({}, USUARIO, 300, 'gastosviaticos');
    expect(repo.revertirLegalizacion).toHaveBeenCalledWith({}, 5);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'revierte_legalizacion',
        detalle: 'Revirtió la legalización: anuló la nota contable NC2612-0300',
      }),
    );
    expect(r.mensaje).toBe('Legalización revertida: VT2612-0005 volvió a Desembolsado.');
  });

  it('no revierte con el exceso pagado, el reintegro vigente o el cobro por nómina', async () => {
    const vigente = { ref: 'X', estado: 10, monto: '1' };
    await expect(
      crear({ ...LEGALIZADO, idEgresoComplemento: 8 }, { pagos: { 8: vigente } }).s.revertir(
        USUARIO,
        5,
        TODO,
      ),
    ).rejects.toMatchObject(e('El exceso ya se le pagó'));
    await expect(
      crear({ ...LEGALIZADO, idReciboReintegro: 9 }, { pagos: { 9: vigente } }).s.revertir(
        USUARIO,
        5,
        TODO,
      ),
    ).rejects.toMatchObject(e('ya tiene recibo de reintegro'));
    await expect(
      crear({ ...LEGALIZADO, idDeduccionNomina: 4 }, { cobroActivo: true }).s.revertir(
        USUARIO,
        5,
        TODO,
      ),
    ).rejects.toMatchObject(e('se está cobrando por nómina'));
  });

  it('un viático legalizado antes de la nota contable sigue en el ERP clásico', async () => {
    const { s, notas } = crear({ ...LEGALIZADO, idNotaLegalizacion: null });
    await expect(s.revertir(USUARIO, 5, TODO)).rejects.toMatchObject(e(MSG_REVERTIR_SIN_NOTA));
    expect(notas.anularGenerada).not.toHaveBeenCalled();
  });

  it('sin legalizar responde 409', async () => {
    await expect(crear(DESEMBOLSADO).s.revertir(USUARIO, 5, TODO)).rejects.toMatchObject(
      e('VT2612-0005 no está legalizado.'),
    );
  });
});
