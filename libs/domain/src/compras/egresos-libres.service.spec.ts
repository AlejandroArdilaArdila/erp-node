import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosLibresService } from './egresos-libres.service.js';
import { MotorEgresosService } from './motor-egresos.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const PUEDE = (p: string) => p === 'integros.egresos.write';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const cuentaBanco = (id: number, codigo: string, extra: Record<string, unknown> = {}) => ({
  id,
  nombre: `Banco ${id}`,
  cerrada: false,
  caja: false,
  numeroCuenta: codigo,
  contable: { codigo, nombre: `Cuenta ${codigo}`, grupo: 2 },
  ...extra,
});

const PUC: Record<string, { grupo: number; hoja?: boolean; activa?: boolean }> = {
  '51201001': { grupo: 6 },
  '23654001': { grupo: 11 },
  '11201014': { grupo: 2 },
  '11050501': { grupo: 2 },
  '22050101': { grupo: 12 },
  '5120': { grupo: 6, hoja: false },
  '51209901': { grupo: 6, activa: false },
  '13300501': { grupo: 12 },
};

const factura = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  ref: `SI${id}`,
  refProveedor: null,
  tipo: 0,
  estado: 1,
  pagada: false,
  cerradaConCodigo: false,
  idTercero: 139,
  fecha: '2026-12-01',
  vencimiento: null,
  total: '1000',
  subtotal: '900',
  pagado: '0',
  cuentaCobro: false,
  centroCostos: null,
  ...extra,
});

function crear(
  o: {
    bancos?: Record<string, Array<{ id: number; nombre: string; caja: boolean }>>;
    cuentaAnticipo?: string;
    motivoAnticipo?: string | null;
  } = {},
) {
  const libres = {
    tercero: vi.fn(async (_tx: unknown, tipo: number, id: number) =>
      id === 999
        ? null
        : {
            id,
            nombre: tipo === 3 ? 'Ana Pérez' : 'Porvenir SA',
            codigo: 'PROV9',
            documento: null,
          },
    ),
    cuentas: vi.fn(async (_tx: unknown, codigos: string[]) => {
      const m = new Map();
      for (const c of codigos) {
        const p = PUC[c];
        if (p)
          m.set(c, {
            codigo: c,
            nombre: `Cuenta ${c}`,
            grupo: p.grupo,
            hoja: p.hoja ?? true,
            activa: p.activa ?? true,
          });
      }
      return m;
    }),
    bancosPorCuenta: vi.fn(async () => new Map(Object.entries(o.bancos ?? {}))),
    origen: vi.fn(async () => null),
  };
  const repositorio = {
    cuentasBancariasPorId: vi.fn(async (_tx: unknown, ids: number[]) =>
      ids.map((id) => cuentaBanco(id, id === 3 ? '11050501' : '11100505')),
    ),
    facturas: vi.fn(async (_tx: unknown, ids: number[]) => ids.map((id) => factura(id))),
    cuentasPorPagarDelAsiento: vi.fn(async () => [
      { codigo: '22050101', nombre: 'P', grupo: 12, neto: '1000' },
    ]),
    crearEgreso: vi.fn(async () => 300),
    metodoEgreso: vi.fn(),
    movimientoEgreso: vi.fn<(tx: unknown, m: Record<string, unknown>) => Promise<void>>(),
    refsEgreso: vi.fn(async () => ['CE1226-0000099']),
    validarEgreso: vi.fn(),
    asiento: vi.fn<
      (
        tx: unknown,
        a: {
          tipoTercero?: number;
          movimientos: Array<{
            cuenta: string;
            naturaleza: string;
            valor: string;
            subcuenta: string | null;
            base: string;
          }>;
        },
      ) => Promise<void>
    >(),
    lineaBanco: vi.fn<
      (
        tx: unknown,
        a: {
          idCuenta: number;
          monto?: string;
          etiqueta?: string;
          codigoModo: string;
          tipoTercero?: number;
        },
      ) => Promise<number>
    >(),
    marcarPagada: vi.fn(),
    motivoAnticipoNoAnulable: vi.fn(async () => o.motivoAnticipo ?? null),
    auditoriaEgreso:
      vi.fn<
        (tx: unknown, a: { cambios: Array<{ campo: string; despues: string }> }) => Promise<void>
      >(),
  };
  const egresos = {
    anularEgreso: vi.fn(async () => ({ idEgreso: 50, ref: 'X', reabiertas: [], mensaje: 'ok' })),
  };
  const edicion = { fotoAuditoria: vi.fn(async () => new Map()), auditarPagada: vi.fn() };
  const periodos = {
    validarFecha: vi.fn(async () => null),
    fechaParaContabilizar: vi.fn(async (_tx: unknown, _e: number, fecha: string) => ({
      fecha,
      original: null,
    })),
    mensajeDesdeError: vi.fn(async () => null),
  };
  const constantes = {
    valores: async () =>
      new Map([
        ['INTEGROS_COMPROBANTEEGRESOS_MASCARA', 'CE{mm}{yy}-{0000000}'],
        ['INTEGROS_CUENTA_ANTICIPO_EGRESO', o.cuentaAnticipo ?? '13300501'],
      ]),
  };
  const servicio = new EgresosLibresService(
    libres as never,
    repositorio as never,
    egresos as never,
    edicion as never,
    {
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    constantes as never,
    periodos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
    new MotorEgresosService(
      libres as never,
      repositorio as never,
      constantes as never,
      periodos as never,
      { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
    ),
  );
  return { servicio, libres, repositorio, egresos, edicion };
}

const BASE = {
  tipoTercero: 'proveedor',
  idTercero: 139,
  fecha: '2026-12-05',
  observacion: 'Arriendo de diciembre',
  medios: [{ idCuenta: 5, valor: '975' }],
  lineas: [
    {
      cuenta: '51201001',
      detalle: 'Arriendo',
      descripcion: 'Arriendo diciembre',
      debito: '1000',
      base: '1000',
    },
    {
      cuenta: '23654001',
      detalle: 'Retefuente',
      descripcion: 'Retención 2,5%',
      credito: '25',
      base: '1000',
    },
  ],
};

describe('EgresosLibresService.registrar', () => {
  it('proveedor: egreso tipo 3 validado, líneas, asiento con subcuenta en las líneas, banco y auditoría', async () => {
    const { servicio, repositorio } = crear();
    await expect(servicio.registrar(USUARIO, BASE, PUEDE)).resolves.toEqual({
      idEgreso: 300,
      ref: 'CE1226-0000100',
      pagadas: [],
    });
    expect(repositorio.crearEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ tipo: 3, tipoTercero: 2, total: '975', idProveedor: 139 }),
    );
    expect(repositorio.movimientoEgreso.mock.calls.map((c) => c[1])).toEqual([
      expect.objectContaining({
        cuenta: '51201001',
        debito: '1000',
        credito: '0',
        base: '1000',
        idFactura: null,
      }),
      expect.objectContaining({ cuenta: '23654001', debito: '0', credito: '25', base: '1000' }),
    ]);
    const a = repositorio.asiento.mock.calls[0]?.[1];
    expect(a?.tipoTercero).toBe(2);
    expect(
      a?.movimientos.map((m) => [m.cuenta, m.naturaleza, m.valor, m.subcuenta, m.base]),
    ).toEqual([
      ['11100505', 'C', '975', null, '0'],
      ['51201001', 'D', '1000', 'PROV9', '1000'],
      ['23654001', 'C', '25', 'PROV9', '1000'],
    ]);
    expect(repositorio.lineaBanco).toHaveBeenCalledTimes(1);
    expect(repositorio.lineaBanco.mock.calls[0]?.[1]).toMatchObject({
      idCuenta: 5,
      monto: '-975',
      etiqueta: 'Arriendo de diciembre',
      codigoModo: 'VIR',
      tipoTercero: 2,
    });
    const cambios = repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios ?? [];
    expect(cambios.find((c) => c.campo === 'tipo')?.despues).toBe('Libre');
    expect(cambios.find((c) => c.campo === 'fk_soc')?.despues).toBe('Proveedor: Porvenir SA');
    expect(cambios.find((c) => c.campo === 'mov_51201001_1')?.despues).toBe(
      'Débito $ 1.000 · Detalle: Arriendo · Descripción: Arriendo diciembre · Base: $ 1.000',
    );
  });

  it('empleado: tipo_fk_soc 3, sin subcuenta; cliente: subcuenta en los bancos', async () => {
    const e = crear();
    await e.servicio.registrar(
      USUARIO,
      { ...BASE, tipoTercero: 'empleado', idTercero: 107 },
      PUEDE,
    );
    const a = e.repositorio.asiento.mock.calls[0]?.[1];
    expect(a?.tipoTercero).toBe(3);
    expect(a?.movimientos.every((m) => m.subcuenta === null)).toBe(true);
    expect(
      e.repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios.find((c) => c.campo === 'fk_soc')
        ?.despues,
    ).toBe('Usuario: Ana Pérez');
    const c = crear();
    await c.servicio.registrar(USUARIO, { ...BASE, tipoTercero: 'cliente', idTercero: 20 }, PUEDE);
    const ac = c.repositorio.asiento.mock.calls[0]?.[1];
    expect(ac?.movimientos.map((m) => m.subcuenta)).toEqual(['PROV9', null, null]);
    expect(c.repositorio.lineaBanco.mock.calls[0]?.[1].tipoTercero).toBe(1);
  });

  it('partida doble exacta (regresión: integros absorbía hasta $2)', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.registrar(USUARIO, { ...BASE, medios: [{ idCuenta: 5, valor: '974' }] }, PUEDE),
    ).rejects.toMatchObject(error(/^El egreso no cuadra: .*diferencia \$ 1\.$/));
    expect(repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('línea con débito y crédito, cuenta inexistente, con subcuentas o inactiva: no escribe', async () => {
    const casos: Array<[Record<string, unknown>, RegExp]> = [
      [
        { cuenta: '51201001', detalle: 'x', descripcion: 'x', debito: '1000', credito: '25' },
        /solo uno/,
      ],
      [
        { cuenta: '99999999', detalle: 'x', descripcion: 'x', debito: '1000' },
        /no existe en el plan de cuentas/,
      ],
      [{ cuenta: '5120', detalle: 'x', descripcion: 'x', debito: '1000' }, /tiene subcuentas/],
      [{ cuenta: '51209901', detalle: 'x', descripcion: 'x', debito: '1000' }, /inactiva/],
    ];
    for (const [l, patron] of casos) {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.registrar(
          USUARIO,
          {
            ...BASE,
            medios: [{ idCuenta: 5, valor: '1000' }],
            lineas: [l],
          },
          PUEDE,
        ),
      ).rejects.toMatchObject(error(patron));
      expect(repositorio.crearEgreso).not.toHaveBeenCalled();
    }
  });

  it('traslado: la línea en la cuenta de un banco mueve ese banco (entrada)', async () => {
    const { servicio, repositorio } = crear({
      bancos: { '11201014': [{ id: 1, nombre: 'Nequi', caja: false }] },
    });
    await servicio.registrar(
      USUARIO,
      {
        ...BASE,
        observacion: '',
        medios: [{ idCuenta: 5, valor: '500' }],
        lineas: [
          { cuenta: '11201014', detalle: 'Traslado', descripcion: 'A Nequi', debito: '500' },
        ],
      },
      PUEDE,
    );
    expect(
      repositorio.lineaBanco.mock.calls.map((c) => [c[1].idCuenta, c[1].monto, c[1].etiqueta]),
    ).toEqual([
      [5, '-500', 'Egreso CE1226-0000100'],
      [1, '500', 'Egreso CE1226-0000100'],
    ]);
  });

  it('cuenta contable de varios bancos: hay que elegir el banco (mensaje de integros)', async () => {
    const bancos = {
      '11050501': [
        { id: 3, nombre: 'Efectivo', caja: false },
        { id: 12, nombre: 'CREDIBANCO', caja: false },
      ],
    };
    const linea = { cuenta: '11050501', detalle: 'Caja', descripcion: 'A caja', debito: '500' };
    const a = crear({ bancos });
    await expect(
      a.servicio.registrar(
        USUARIO,
        { ...BASE, medios: [{ idCuenta: 5, valor: '500' }], lineas: [linea] },
        PUEDE,
      ),
    ).rejects.toMatchObject(
      error(
        /^El comprobante mueve cuentas de bancos\. Línea libre 1 \(cuenta 11050501\): elige a qué banco corresponde \(Efectivo, CREDIBANCO\)\.$/,
      ),
    );
    const b = crear({ bancos });
    await b.servicio.registrar(
      USUARIO,
      {
        ...BASE,
        medios: [{ idCuenta: 5, valor: '500' }],
        lineas: [{ ...linea, idCuentaBancaria: 12 }],
      },
      PUEDE,
    );
    expect(b.repositorio.movimientoEgreso.mock.calls[0]?.[1]).toMatchObject({
      idCuentaBancaria: 12,
    });
    expect(b.repositorio.lineaBanco.mock.calls.map((c) => [c[1].idCuenta, c[1].monto])).toEqual([
      [5, '-500'],
      [12, '500'],
    ]);
  });

  it('línea amarrada a una factura del proveedor: detalle = ref, salda la factura', async () => {
    const { servicio, repositorio, edicion } = crear();
    const r = await servicio.registrar(
      USUARIO,
      {
        ...BASE,
        medios: [{ idCuenta: 5, valor: '1000' }],
        lineas: [
          {
            cuenta: '22050101',
            detalle: 'Cruce',
            descripcion: 'Pago SI52',
            debito: '1000',
            idFactura: 52,
          },
        ],
      },
      PUEDE,
    );
    expect(r.pagadas).toEqual([52]);
    expect(repositorio.movimientoEgreso.mock.calls[0]?.[1]).toMatchObject({
      idFactura: 52,
      detalle: 'SI52',
    });
    expect(repositorio.marcarPagada).toHaveBeenCalledWith('TX', 52, 7, '2026-12-05 10:30:00');
    expect(edicion.auditarPagada).toHaveBeenCalledTimes(1);
  });

  it('cruce: otra cuenta, al crédito, de más, de otro proveedor o con tercero no proveedor: 409', async () => {
    const l = { cuenta: '22050101', detalle: 'x', descripcion: 'x', debito: '1000', idFactura: 52 };
    const casos: Array<[Record<string, unknown>, Record<string, unknown>, RegExp]> = [
      [{ ...l, cuenta: '51201001' }, {}, /use su cuenta por pagar \(22050101\)/],
      [
        { ...l, debito: '1001' },
        { medios: [{ idCuenta: 5, valor: '1001' }] },
        /^SI52: cruza \$ 1\.001 y su saldo es \$ 1\.000\.$/,
      ],
      [l, { idTercero: 140 }, /no es del proveedor del egreso/],
      [l, { tipoTercero: 'empleado' }, /no es del proveedor del egreso/],
    ];
    for (const [linea, extra, patron] of casos) {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.registrar(
          USUARIO,
          { ...BASE, medios: [{ idCuenta: 5, valor: '1000' }], lineas: [linea], ...extra },
          PUEDE,
        ),
      ).rejects.toMatchObject(error(patron));
      expect(repositorio.crearEgreso).not.toHaveBeenCalled();
    }
  });

  it('sin medios de pago (reclasificación): sin banco; tercero inexistente y sin permiso: no escribe', async () => {
    const a = crear();
    await a.servicio.registrar(
      USUARIO,
      {
        ...BASE,
        medios: [],
        lineas: [
          { cuenta: '51201001', detalle: 'x', descripcion: 'x', debito: '10' },
          { cuenta: '23654001', detalle: 'x', descripcion: 'x', credito: '10' },
        ],
      },
      PUEDE,
    );
    expect(a.repositorio.lineaBanco).not.toHaveBeenCalled();
    const b = crear();
    await expect(
      b.servicio.registrar(USUARIO, { ...BASE, idTercero: 999 }, PUEDE),
    ).rejects.toMatchObject(error(/no existe o está inactivo/));
    await expect(b.servicio.registrar(USUARIO, BASE, () => false)).rejects.toMatchObject(
      error(/permiso/),
    );
    expect(b.repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('anular: tipo 3 con el bloqueo de Nómina y viáticos', async () => {
    const { servicio, egresos, libres } = crear();
    await servicio.anular(USUARIO, 50, PUEDE);
    expect(egresos.anularEgreso).toHaveBeenCalledWith(USUARIO, 50, [2, 3], expect.any(Function));
    const revisar = (egresos.anularEgreso.mock.calls[0] as unknown[])[3] as (
      tx: unknown,
      eg: { tipo: number; ref: string },
    ) => Promise<unknown>;
    await revisar('TX', { tipo: 3, ref: 'CE1' });
    expect(libres.origen).toHaveBeenCalledWith('TX', 50);
  });

  it('anticipo: tipo 2 validado, débito a la cuenta de anticipos, banco por medio y auditoría', async () => {
    const { servicio, repositorio } = crear();
    const r = await servicio.registrarAnticipo(
      USUARIO,
      {
        idProveedor: 139,
        fecha: '2026-12-05',
        observacion: 'Anticipo pedido',
        medios: [{ idCuenta: 5, valor: '400' }],
      },
      PUEDE,
    );
    expect(r).toEqual({ idEgreso: 300, ref: 'CE1226-0000100', pagadas: [] });
    expect(repositorio.crearEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ tipo: 2, tipoTercero: 2, total: '400' }),
    );
    const movs = repositorio.asiento.mock.calls[0]?.[1].movimientos ?? [];
    expect(movs.map((m) => [m.cuenta, m.naturaleza, m.valor, m.subcuenta])).toEqual([
      ['11100505', 'C', '400', null],
      ['13300501', 'D', '400', 'PROV9'],
    ]);
    expect(repositorio.lineaBanco.mock.calls[0]?.[1]).toMatchObject({
      idCuenta: 5,
      etiqueta: 'Anticipo pedido',
    });
    const cambios = repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios ?? [];
    expect(cambios.find((c) => c.campo === 'tipo')?.despues).toBe('Anticipo');
  });

  it('anticipo: sin cuenta configurada (mensaje de integros) o sin medios: no escribe', async () => {
    const a = crear({ cuentaAnticipo: '' });
    await expect(
      a.servicio.registrarAnticipo(
        USUARIO,
        { idProveedor: 139, fecha: '2026-12-05', medios: [{ idCuenta: 5, valor: '1' }] },
        PUEDE,
      ),
    ).rejects.toMatchObject(
      error(
        /^Debe configurar la cuenta contable de anticipo de Egreso en Configuración > Integros antes de continuar\.$/,
      ),
    );
    const b = crear();
    await expect(
      b.servicio.registrarAnticipo(
        USUARIO,
        { idProveedor: 139, fecha: '2026-12-05', medios: [] },
        PUEDE,
      ),
    ).rejects.toMatchObject(error(/^No hay métodos de pago asignados\.$/));
    expect(a.repositorio.crearEgreso).not.toHaveBeenCalled();
    expect(b.repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('egreso libre: una línea a la cuenta de anticipos se rechaza (use Nuevo anticipo)', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.registrar(
        USUARIO,
        {
          ...BASE,
          medios: [{ idCuenta: 5, valor: '10' }],
          lineas: [{ cuenta: '13300501', detalle: 'x', descripcion: 'x', debito: '10' }],
        },
        PUEDE,
      ),
    ).rejects.toMatchObject(error(/para un anticipo use "Nuevo anticipo"/));
    expect(repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('anular un anticipo aplicado: el motivo del repositorio (decisión: bloquearlo)', async () => {
    const { servicio, egresos, repositorio } = crear({
      motivoAnticipo: 'El anticipo CE1 está aplicado en el egreso CE2: anúlelos primero.',
    });
    await servicio.anular(USUARIO, 60, PUEDE);
    const revisar = (egresos.anularEgreso.mock.calls[0] as unknown[])[3] as (
      tx: unknown,
      eg: { tipo: number; ref: string },
    ) => Promise<unknown>;
    await expect(revisar('TX', { tipo: 2, ref: 'CE1' })).resolves.toBe(
      'El anticipo CE1 está aplicado en el egreso CE2: anúlelos primero.',
    );
    expect(repositorio.motivoAnticipoNoAnulable).toHaveBeenCalledWith('TX', 60, 'CE1');
  });
});
