import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import type { ViaticoParaPago } from './pagos-viatico.repositorio.js';
import { CobroNominaViaticoService } from './cobro-nomina-viatico.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const TODO = (x: string) =>
  ['desembolsar_viatico', 'anular_desembolso_viatico']
    .map((c) => `gastosviaticos.solicitudes.${c}`)
    .includes(x);
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const LEGALIZADO = {
  id: 5,
  ref: 'VT2612-0005',
  estado: 4,
  idSolicitante: 7,
  montoAprobado: '300000',
  gastado: '200000',
  idReciboReintegro: null,
  idNotaLegalizacion: 77,
  idDeduccionNomina: null,
} as unknown as ViaticoParaPago;
const COBRO = { desde: '2026-12-10', cuotas: 3, autorizado: true };

function estado(
  o: Partial<{ activa: boolean; aplicado: string; programado: string; porDescontar: string }>,
) {
  return {
    id: 4,
    activa: o.activa ?? true,
    aplicado: Decimal.desdeTexto(o.aplicado ?? '0'),
    programado: Decimal.desdeTexto(o.programado ?? '0'),
    porDescontar: Decimal.desdeTexto(o.porDescontar ?? '0'),
    cuotas: [],
  };
}

function crear(
  v: ViaticoParaPago | null,
  ded: unknown = null,
  cols = new Set(['fk_deduccion_nomina']),
) {
  const repo = {
    viatico: vi.fn().mockResolvedValue(v),
    pago: vi.fn().mockResolvedValue(null),
    fijarDeduccion: vi.fn(),
    historial: vi.fn(),
  };
  const viaticos = {
    columnas: vi.fn().mockResolvedValue(cols),
    cuenta: vi.fn().mockResolvedValue({ codigo: '13659501', activa: true, hijas: 0 }),
  };
  const deducciones = {
    tipoNomina: vi.fn().mockResolvedValue(3),
    estado: vi.fn().mockResolvedValue(ded),
    programar: vi.fn().mockResolvedValue(4),
    anular: vi.fn(),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['GASTOSVIATICOS_CUENTA_CXC', '13659501']])),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 21, 15, 0) };
  return {
    s: new CobroNominaViaticoService(
      repo as never,
      viaticos as never,
      deducciones as never,
      constantes as never,
      transacciones as never,
      reloj,
    ),
    repo,
    deducciones,
  };
}

describe('cobro del saldo por nómina', () => {
  it('programa el saldo en cuotas mensuales y lo amarra al viático', async () => {
    const { s, repo, deducciones } = crear(LEGALIZADO);
    const r = await s.cobrar(USUARIO, 5, COBRO, TODO);
    expect(r.mensaje).toBe(
      'Cobro por nómina programado: $ 100.000 en 3 cuota(s). Se descontará en las nóminas de esos períodos.',
    );
    const [, p] = deducciones.programar.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(p).toMatchObject({
      idExistente: null,
      etiqueta: 'Saldo viático VT2612-0005 (3 cuotas)',
      cuenta: '13659501',
      idUsuario: 7,
      ahora: '2026-12-10 21:15:00',
    });
    expect(String(p.total)).toBe('100000');
    expect((p.periodos as Array<{ inicio: string }>).map((x) => x.inicio)).toEqual([
      '2026-12-01',
      '2027-01-01',
      '2027-02-01',
    ]);
    expect(repo.fijarDeduccion).toHaveBeenCalledWith({}, 5, 4);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        accion: 'cobro_nomina',
        detalle:
          'Programó el cobro por nómina de $ 100.000 en 3 cuota(s) desde el período 2026-12-01 (autorización del empleado confirmada)',
        tipoDoc: 'deduccion_nomina',
        idDoc: 4,
      }),
    );
  });

  it('descuenta lo ya cobrado y reutiliza la deducción anterior', async () => {
    const { s, deducciones } = crear(
      { ...LEGALIZADO, idDeduccionNomina: 4 },
      estado({ aplicado: '40000' }),
    );
    await s.cobrar(USUARIO, 5, { ...COBRO, cuotas: 1 }, TODO);
    const [, p] = deducciones.programar.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(p.idExistente).toBe(4);
    expect(p.etiqueta).toBe('Saldo viático VT2612-0005');
    expect(String(p.total)).toBe('60000');
  });

  it('rechaza en el orden del ERP clásico', async () => {
    const r = (v: ViaticoParaPago, cuerpo: unknown = COBRO, ded: unknown = null) =>
      crear(v, ded).s.cobrar(USUARIO, 5, cuerpo, TODO);
    await expect(r({ ...LEGALIZADO, estado: 3 })).rejects.toMatchObject(
      e('Primero legaliza el viático'),
    );
    await expect(
      r({ ...LEGALIZADO, idDeduccionNomina: 4 }, COBRO, estado({ porDescontar: '10' })),
    ).rejects.toMatchObject(e('VT2612-0005 ya se está cobrando por nómina.'));
    await expect(r(LEGALIZADO, { ...COBRO, autorizado: false })).rejects.toMatchObject(
      e('autorización escrita del empleado'),
    );
    await expect(r(LEGALIZADO, { ...COBRO, cuotas: 25 })).rejects.toMatchObject(
      e('Las cuotas deben estar entre 1 y 24.'),
    );
    await expect(r(LEGALIZADO, { ...COBRO, desde: '2026-02-30' })).rejects.toMatchObject(
      e('Elige desde qué nómina se descuenta.'),
    );
    await expect(r({ ...LEGALIZADO, gastado: '300000' })).rejects.toMatchObject(
      e('No hay saldo por cobrar al empleado.'),
    );
  });

  it('pide permiso y reinicializar el módulo', async () => {
    await expect(crear(LEGALIZADO).s.cobrar(USUARIO, 5, COBRO, () => false)).rejects.toMatchObject(
      e('No tienes permiso para cobrar saldos por nómina.'),
    );
    await expect(
      crear(LEGALIZADO, null, new Set()).s.cobrar(USUARIO, 5, COBRO, TODO),
    ).rejects.toMatchObject(e('Falta reinicializar'));
  });
});

describe('anular el cobro por nómina', () => {
  it('quita las cuotas y desamarra la deducción', async () => {
    const { s, repo, deducciones } = crear(
      { ...LEGALIZADO, idDeduccionNomina: 4 },
      estado({ programado: '33333' }),
    );
    const r = await s.anular(USUARIO, 5, TODO);
    expect(r.mensaje).toBe(
      'Cobro por nómina anulado: el saldo vuelve a quedar pendiente. Hay nóminas en borrador que ya lo incluían: vuelve a guardarlas.',
    );
    expect(deducciones.anular).toHaveBeenCalledWith({}, 4);
    expect(repo.fijarDeduccion).toHaveBeenCalledWith({}, 5, null);
    expect(repo.historial).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ accion: 'anula_cobro_nomina', idDoc: 4 }),
    );
  });

  it('no anula sin cobro vigente ni con cuotas ya descontadas', async () => {
    await expect(crear(LEGALIZADO).s.anular(USUARIO, 5, TODO)).rejects.toMatchObject(
      e('VT2612-0005 no tiene un cobro por nómina vigente.'),
    );
    await expect(
      crear({ ...LEGALIZADO, idDeduccionNomina: 4 }, estado({ aplicado: '33333' })).s.anular(
        USUARIO,
        5,
        TODO,
      ),
    ).rejects.toMatchObject(
      e('Ya se descontaron $ 33.333 en nóminas validadas: no se puede anular el cobro.'),
    );
  });
});
