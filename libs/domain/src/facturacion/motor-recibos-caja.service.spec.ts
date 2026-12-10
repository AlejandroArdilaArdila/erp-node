import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { MotorRecibosCajaService, type ReciboLibreMotor } from './motor-recibos-caja.service.js';

const ACTOR: UsuarioAutenticado = {
  id: 1,
  login: 'Integros365',
  nombre: 'A',
  admin: true,
  entity: 1,
};
const PREVIO = {
  mascara: 'RC{mm}{yy}-{0000000}',
  prueba: { like: 'RC1226-%', ref: 'RC1226-0000001' },
};
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const RECIBO: ReciboLibreMotor = {
  idUsuarioTercero: 7,
  fecha: '2026-12-10',
  observacion: 'Reintegro del saldo del viático VT2612-0005',
  medios: [{ idCuenta: 1, valor: '30000' }],
  lineas: [
    {
      cuenta: '13300501',
      detalle: 'Reintegro viático VT2612-0005',
      descripcion: 'Reintegro viático VT2612-0005 - Ana Pérez',
      debito: Decimal.CERO,
      credito: Decimal.desdeTexto('30000'),
    },
  ],
  origen: 'gastosviaticos',
};

function crear(o: { cerrado?: boolean; hoja?: boolean; conciliada?: boolean } = {}) {
  const repo = {
    usuario: vi.fn().mockResolvedValue({ id: 7, nombre: 'Ana Pérez' }),
    cuentasBancarias: vi.fn().mockResolvedValue([
      {
        id: 1,
        nombre: 'Nequi',
        cerrada: false,
        caja: false,
        numeroCuenta: '11201014',
        contable: { codigo: '11201014', nombre: 'CORPORACIONES DE AHORRO - Nequi', grupo: 1 },
      },
    ]),
    cuentasPuc: vi.fn().mockResolvedValue(
      new Map([
        [
          '13300501',
          {
            codigo: '13300501',
            nombre: 'ANTICIPOS A PROVEEDORES',
            grupo: 12,
            hoja: o.hoja ?? true,
            activa: true,
          },
        ],
      ]),
    ),
    crearRecibo: vi.fn().mockResolvedValue(2),
    metodo: vi.fn(),
    movimiento: vi.fn(),
    refs: vi.fn().mockResolvedValue([]),
    validar: vi.fn(),
    asiento: vi.fn(),
    lineaBanco: vi.fn(),
    auditoria: vi.fn(),
    reciboParaAnular: vi.fn().mockResolvedValue({
      ref: 'RC1226-0000001',
      estado: 10,
      tipo: 3,
      tipoTercero: 3,
      idTercero: 7,
      valor: '30000',
      complejo: false,
    }),
    fechasAsiento: vi.fn().mockResolvedValue(['2026-11-30']),
    lineasBanco: vi.fn().mockResolvedValue([
      {
        id: 108,
        idCuenta: 1,
        monto: '30000.00000000',
        conciliada: o.conciliada ?? false,
        etiqueta: 'Reintegro',
        tipo: 'VIR',
        numero: 'RC1226-0000001',
        fecha: '2026-11-30',
        extracto: null,
        banco: 'Nequi',
      },
    ]),
    borrarAsiento: vi.fn(),
    borrarLineaBanco: vi.fn(),
    asientoContrario: vi.fn(),
    reversarLineaBanco: vi.fn(),
    marcarAnulado: vi.fn(),
  };
  const periodos = {
    validarFecha: vi.fn().mockResolvedValue(null),
    fechaParaContabilizar: vi.fn().mockResolvedValue({ fecha: '2026-12-10' }),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
    asientoCerrado: vi
      .fn()
      .mockResolvedValue(o.cerrado ? { idBloqueo: 3, periodo: 'noviembre de 2026' } : null),
    anotarReversa: vi.fn(),
  };
  const constantes = {
    valores: vi
      .fn()
      .mockResolvedValue(new Map([['INTEGROS_RECIBOCAJA_MASCARA', 'RC{mm}{yy}-{0000000}']])),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 14, 0, 0) };
  return {
    s: new MotorRecibosCajaService(repo as never, constantes as never, periodos as never, reloj),
    repo,
    periodos,
  };
}

describe('MotorRecibosCajaService.registrarLibreEnTx', () => {
  it('registra, numera con la máscara y contabiliza bancos al débito y la línea al crédito', async () => {
    const { s, repo } = crear();
    expect(await s.registrarLibreEnTx({} as never, ACTOR, RECIBO, PREVIO)).toEqual({
      idRecibo: 2,
      ref: 'RC1226-0000001',
    });
    expect(repo.validar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ id: 2, ref: 'RC1226-0000001' }),
    );
    const [, a] = repo.asiento.mock.calls[0] as [
      unknown,
      { idUsuarioTercero: number; movimientos: Array<Record<string, unknown>> },
    ];
    expect(a.idUsuarioTercero).toBe(7);
    expect(a.movimientos).toEqual([
      {
        cuenta: '11201014',
        nombre: 'CORPORACIONES DE AHORRO - Nequi',
        naturaleza: 'D',
        valor: '30000',
        etiqueta: 'Reintegro del saldo del viático VT2612-0005',
        detalle: null,
      },
      {
        cuenta: '13300501',
        nombre: 'ANTICIPOS A PROVEEDORES',
        naturaleza: 'C',
        valor: '30000',
        etiqueta: 'Reintegro viático VT2612-0005 - Ana Pérez',
        detalle: 'Reintegro viático VT2612-0005',
      },
    ]);
    expect(repo.lineaBanco).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ valor: '30000', codigoModo: 'VIR', ref: 'RC1226-0000001' }),
    );
  });

  it('no registra un recibo descuadrado ni una cuenta con subcuentas', async () => {
    await expect(
      crear().s.registrarLibreEnTx(
        {} as never,
        ACTOR,
        { ...RECIBO, medios: [{ idCuenta: 1, valor: '20000' }] },
        PREVIO,
      ),
    ).rejects.toMatchObject(e('El recibo no cuadra'));
    await expect(
      crear({ hoja: false }).s.registrarLibreEnTx({} as never, ACTOR, RECIBO, PREVIO),
    ).rejects.toMatchObject(e('Línea 1: la cuenta 13300501 tiene subcuentas'));
  });
});

describe('MotorRecibosCajaService.anularEnTx', () => {
  it('con el periodo abierto borra el asiento y la entrada al banco', async () => {
    const { s, repo } = crear();
    const r = await s.anularEnTx({} as never, ACTOR, 2, 'gastosviaticos');
    expect(r.mensaje).toBe('Registro anulado correctamente.');
    expect(repo.borrarAsiento).toHaveBeenCalledWith({}, 2);
    expect(repo.borrarLineaBanco).toHaveBeenCalledWith({}, 108);
    expect(repo.marcarAnulado).toHaveBeenCalled();
  });

  it('con el periodo cerrado registra el asiento y el banco contrarios', async () => {
    const { s, repo, periodos } = crear({ cerrado: true });
    const r = await s.anularEnTx({} as never, ACTOR, 2, 'gastosviaticos');
    expect(r.mensaje).toContain('noviembre de 2026 está cerrado');
    expect(repo.asientoContrario).toHaveBeenCalled();
    expect(repo.reversarLineaBanco).toHaveBeenCalled();
    expect(repo.borrarAsiento).not.toHaveBeenCalled();
    expect(periodos.anotarReversa).toHaveBeenCalled();
  });

  it('no anula con la entrada al banco conciliada', async () => {
    await expect(
      crear({ conciliada: true }).s.anularEnTx({} as never, ACTOR, 2, 'gastosviaticos'),
    ).rejects.toMatchObject(e('ya está conciliada'));
  });
});
