import type { UsuarioAutenticado } from '@erp/domain/auth';
import { dineroEgreso, EgresosProveedorService } from './egresos-proveedor.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const PAGAR = (p: string) => p === 'fournisseur.facture.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const factura = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  ref: `SI${id}`,
  refProveedor: null,
  tipo: 0,
  estado: 1,
  pagada: false,
  idTercero: 139,
  fecha: '2026-12-01',
  vencimiento: null,
  total: '1000.00000000',
  subtotal: '900.00000000',
  pagado: '0.00000000',
  cuentaCobro: false,
  centroCostos: null,
  ...extra,
});

const cuenta = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  nombre: `Cuenta ${id}`,
  cerrada: false,
  caja: false,
  numeroCuenta: `1110050${id}`,
  contable: { codigo: `1110050${id}`, nombre: `Banco ${id}`, grupo: 2 },
  ...extra,
});

function crear(
  opciones: {
    facturas?: ReturnType<typeof factura>[];
    cuentas?: ReturnType<typeof cuenta>[];
    mascara?: string;
    cerrado?: string | null;
    delAsiento?: unknown[];
    plantilla?: unknown[];
    saldoInicial?: unknown;
  } = {},
) {
  const repositorio = {
    pendientesDeProveedor: vi
      .fn()
      .mockResolvedValue([factura(52, { pagado: '400' }), factura(53, { pagado: '1000' })]),
    cuentasBancarias: vi.fn().mockResolvedValue([cuenta(5), cuenta(6, { contable: null })]),
    facturas: vi.fn().mockResolvedValue(opciones.facturas ?? [factura(52), factura(53)]),
    proveedor: vi
      .fn()
      .mockResolvedValue({ id: 139, nombre: 'Porvenir SA', codigoCliente: null, clasificacion: 2 }),
    cuentasBancariasPorId: vi.fn().mockResolvedValue(opciones.cuentas ?? [cuenta(5), cuenta(6)]),
    codigoModoPago: vi.fn().mockResolvedValue('EFE'),
    cuentasPorPagarDelAsiento: vi
      .fn()
      .mockResolvedValue(
        opciones.delAsiento ?? [
          { codigo: '22050101', nombre: 'Proveedores', grupo: 12, neto: '1000.00000000' },
        ],
      ),
    cuentasPorPagarDePlantilla: vi.fn().mockResolvedValue(opciones.plantilla ?? []),
    cuentaSaldoInicial: vi.fn().mockResolvedValue(opciones.saldoInicial ?? null),
    crearEgreso: vi.fn().mockResolvedValue(200),
    detalleEgreso: vi.fn(),
    metodoEgreso: vi.fn(),
    refsEgreso: vi.fn().mockResolvedValue(['CE1226-0000099', 'CE1126-0000005']),
    validarEgreso: vi.fn(),
    asiento:
      vi.fn<
        (
          tx: unknown,
          a: { movimientos: Array<{ cuenta: string; naturaleza: string; valor: string }> },
        ) => Promise<void>
      >(),
    lineaBanco:
      vi.fn<
        (tx: unknown, a: { idCuenta: number; valor: string; codigoModo: string }) => Promise<number>
      >(),
    marcarPagada: vi.fn(),
    auditoriaEgreso: vi.fn(),
  };
  const edicion = {
    fotoAuditoria: vi.fn().mockResolvedValue(new Map()),
    auditarPagada: vi.fn(),
  };
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['INTEGROS_COMPROBANTEEGRESOS_MASCARA', opciones.mascara ?? 'CE{mm}{yy}-{0000000}'],
          ['PREDEFINED_PAYMENT_MODE', '23'],
        ]),
    ),
  };
  const periodos = {
    validarFecha: vi.fn().mockResolvedValue(opciones.cerrado ?? null),
    fechaParaContabilizar: vi.fn(async (_tx: unknown, _e: number, fecha: string) => ({
      fecha,
      original: null,
    })),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const bloqueos: string[] = [];
  const servicio = new EgresosProveedorService(
    repositorio as never,
    edicion as never,
    {
      ejecutarConBloqueo: async (nombre: string, fn: (t: unknown) => unknown) => {
        bloqueos.push(nombre);
        return fn('TX');
      },
    } as never,
    constantes as never,
    periodos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
  );
  return { servicio, repositorio, edicion, periodos, bloqueos };
}

const PAGO = {
  idProveedor: 139,
  facturas: [
    { id: 52, valor: '1000' },
    { id: 53, valor: '250,50' },
  ],
  medios: [
    { idCuenta: 5, valor: '1000' },
    { idCuenta: 6, valor: '250.50' },
  ],
  fecha: '2026-12-05',
  observacion: 'Pago de diciembre',
};

describe('EgresosProveedorService', () => {
  it('registra el egreso validado: detalle, medios, consecutivo, asiento, banco y factura saldada', async () => {
    const { servicio, repositorio, edicion, bloqueos } = crear();
    const r = await servicio.registrar(USUARIO, PAGO, PAGAR);
    expect(r).toEqual({ idEgreso: 200, ref: 'CE1226-0000100', pagadas: [52] });
    expect(bloqueos).toEqual(['egresos-consecutivo']);
    expect(repositorio.facturas).toHaveBeenCalledWith('TX', [52, 53], 1, true);
    expect(repositorio.crearEgreso).toHaveBeenCalledWith('TX', {
      idProveedor: 139,
      total: '1250.5',
      observacion: 'Pago de diciembre',
      fecha: '2026-12-05 00:00:00',
      idUsuario: 7,
      ahora: '2026-12-05 10:30:00',
    });
    expect(repositorio.detalleEgreso.mock.calls).toEqual([
      ['TX', 200, 52, '1000'],
      ['TX', 200, 53, '250.50'],
    ]);
    expect(repositorio.metodoEgreso).toHaveBeenCalledWith('TX', {
      idEgreso: 200,
      idCuenta: 6,
      valor: '250.50',
      cuentaContable: '11100506',
    });
    // Consecutivo con la máscara: el contador es global (CE1226-0000099 → 100).
    expect(repositorio.refsEgreso).toHaveBeenCalledWith('TX', 'CE____-%');
    expect(repositorio.validarEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ id: 200, ref: 'CE1226-0000100' }),
    );
    const asiento = repositorio.asiento.mock.calls[0][1];
    expect(asiento).toMatchObject({
      idEgreso: 200,
      ref: 'CE1226-0000100',
      fecha: '2026-12-05 00:00:00',
      descripcion: 'Pago de diciembre',
    });
    expect(asiento.movimientos.map((m) => [m.cuenta, m.naturaleza, m.valor])).toEqual([
      ['11100505', 'C', '1000'],
      ['11100506', 'C', '250.50'],
      ['22050101', 'D', '1000'],
      ['22050101', 'D', '250.5'],
    ]);
    // Cada medio saca su valor de su cuenta (corrige integros: todo salía de la primera).
    expect(
      repositorio.lineaBanco.mock.calls.map((c) => [c[1].idCuenta, c[1].valor, c[1].codigoModo]),
    ).toEqual([
      [5, '1000', 'EFE'],
      [6, '250.50', 'EFE'],
    ]);
    // Solo la factura saldada queda pagada, con su evento.
    expect(repositorio.marcarPagada).toHaveBeenCalledTimes(1);
    expect(repositorio.marcarPagada).toHaveBeenCalledWith('TX', 52, 7, '2026-12-05 10:30:00');
    expect(edicion.auditarPagada).toHaveBeenCalledWith(
      'TX',
      USUARIO,
      expect.objectContaining({ id: 52, ref: 'SI52' }),
      expect.any(Map),
      '2026-12-05 10:30:00',
    );
    expect(repositorio.auditoriaEgreso.mock.calls[0][1].cambios).toEqual([
      { campo: 'ref', etiqueta: 'Referencia', antes: '', despues: 'CE1226-0000100' },
      { campo: 'estado', etiqueta: 'Estado', antes: '', despues: 'Validado' },
      {
        campo: 'fecha_recibido',
        etiqueta: 'Fecha de elaboración',
        antes: '',
        despues: '2026-12-05',
      },
      { campo: 'tipo', etiqueta: 'Tipo', antes: '', despues: 'Pago' },
      { campo: 'fk_soc', etiqueta: 'Tercero', antes: '', despues: 'Proveedor: Porvenir SA' },
      { campo: 'amount', etiqueta: 'Valor a pagar', antes: '', despues: '$ 1.250,50' },
      { campo: 'observacion', etiqueta: 'Observaciones', antes: '', despues: 'Pago de diciembre' },
      { campo: 'fk_user_creat', etiqueta: 'Creado por', antes: '', despues: 'c' },
      { campo: 'det_fac_52', etiqueta: 'Factura SI52', antes: '', despues: '$ 1.000' },
      { campo: 'det_fac_53', etiqueta: 'Factura SI53', antes: '', despues: '$ 250,50' },
      { campo: 'metodo_5', etiqueta: 'Método de pago: Cuenta 5', antes: '', despues: '$ 1.000' },
      { campo: 'metodo_6', etiqueta: 'Método de pago: Cuenta 6', antes: '', despues: '$ 250,50' },
    ]);
  });

  it('numera con la fecha de hoy aunque el egreso sea de otro mes (get_next_value de integros)', async () => {
    const { servicio } = crear();
    const r = await servicio.registrar(USUARIO, { ...PAGO, fecha: '2026-11-20' }, PAGAR);
    expect(r.ref).toBe('CE1226-0000100');
  });

  it('no paga más de lo pendiente (regresión: integros cerraba facturas sobrepagadas)', async () => {
    const { servicio, repositorio } = crear({ facturas: [factura(52, { pagado: '900' })] });
    await expect(
      servicio.registrar(
        USUARIO,
        {
          ...PAGO,
          facturas: [{ id: 52, valor: '100.01' }],
          medios: [{ idCuenta: 5, valor: '100.01' }],
        },
        PAGAR,
      ),
    ).rejects.toMatchObject(
      error(/A la factura SI52 le faltan \$ 100: no se puede pagar \$ 100,01/),
    );
    expect(repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('los medios deben sumar lo que se paga (mensaje de integros)', async () => {
    const { servicio } = crear();
    await expect(
      servicio.registrar(USUARIO, { ...PAGO, medios: [{ idCuenta: 5, valor: '1000' }] }, PAGAR),
    ).rejects.toMatchObject(
      error(
        /^La suma de métodos \(\$1,000\.00\) debe ser igual al valor del egreso \(\$1,250\.50\)\.$/,
      ),
    );
  });

  it('banco sin cuenta contable: 409 (regresión: integros lo omitía y descuadraba el asiento)', async () => {
    const { servicio, repositorio } = crear({
      cuentas: [cuenta(5), cuenta(6, { contable: null })],
    });
    await expect(servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/La cuenta Cuenta 6 no tiene cuenta contable/),
    );
    expect(repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('revisa factura, proveedor, estado y tipo antes de escribir', async () => {
    const casos: Array<[ReturnType<typeof factura>[], RegExp]> = [
      [[factura(52)], /#53 no existe/],
      [[factura(52), factura(53, { idTercero: 1 })], /SI53 no es del proveedor/],
      [[factura(52), factura(53, { pagada: true })], /SI53 no está pendiente/],
      [[factura(52), factura(53, { estado: 0 })], /SI53 no está pendiente/],
      [[factura(52), factura(53, { tipo: 2 })], /SI53 no es una factura estándar/],
    ];
    for (const [facturas, patron] of casos) {
      const { servicio, repositorio } = crear({ facturas });
      await expect(servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(error(patron));
      expect(repositorio.crearEgreso).not.toHaveBeenCalled();
    }
  });

  it('periodo cerrado, sin máscara o sin permiso: no escribe', async () => {
    let c = crear({
      cerrado: 'No se puede crear un documento con esa fecha: diciembre está cerrado.',
    });
    await expect(c.servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/cerrado/),
    );
    expect(c.repositorio.facturas).not.toHaveBeenCalled();
    c = crear({ mascara: '' });
    await expect(c.servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/configure la MASCARA/),
    );
    await expect(c.servicio.registrar(USUARIO, PAGO, () => false)).rejects.toMatchObject(
      error(/No tiene permiso/),
    );
  });

  it('sin asiento: la cuenta de la plantilla (una sola) o la del saldo inicial', async () => {
    const plantilla = crear({
      delAsiento: [],
      plantilla: [{ codigo: '22050501', nombre: null, grupo: 12, neto: null }],
    });
    await plantilla.servicio.registrar(USUARIO, PAGO, PAGAR);
    expect(plantilla.repositorio.asiento.mock.calls[0][1].movimientos.at(-1)).toMatchObject({
      cuenta: '22050501',
      naturaleza: 'D',
    });

    const varias = crear({
      delAsiento: [],
      plantilla: [
        { codigo: 'A', nombre: null, grupo: 12, neto: null },
        { codigo: 'B', nombre: null, grupo: 12, neto: null },
      ],
    });
    await expect(varias.servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/distintas cuentas por pagar/),
    );

    const ninguna = crear({ delAsiento: [] });
    await expect(ninguna.servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/no tiene cuenta por pagar configurada/),
    );
  });

  it('valida el cuerpo: repetidos, valores y medios', async () => {
    const { servicio } = crear();
    await expect(
      servicio.registrar(
        USUARIO,
        { ...PAGO, facturas: [PAGO.facturas[0], PAGO.facturas[0]] },
        PAGAR,
      ),
    ).rejects.toMatchObject(error(/repetida en el egreso/));
    await expect(
      servicio.registrar(USUARIO, { ...PAGO, medios: [PAGO.medios[0], PAGO.medios[0]] }, PAGAR),
    ).rejects.toMatchObject(error(/repetida en los medios/));
    await expect(
      servicio.registrar(USUARIO, { ...PAGO, facturas: [{ id: 52, valor: '0' }] }, PAGAR),
    ).rejects.toMatchObject(error(/mayor que cero/));
    await expect(servicio.registrar(USUARIO, { ...PAGO, medios: [] }, PAGAR)).rejects.toMatchObject(
      error(/No hay métodos de pago asignados/),
    );
  });

  it('opciones: solo facturas con saldo y las cuentas con su cuenta contable', async () => {
    const { servicio } = crear();
    const r = await servicio.opciones(USUARIO, 139, PAGAR);
    expect(r.facturas).toEqual([
      expect.objectContaining({ id: 52, total: '1000', pagado: '400', pendiente: '600' }),
    ]);
    expect(r.cuentas).toEqual([
      expect.objectContaining({ id: 5, conCuentaContable: true }),
      expect.objectContaining({ id: 6, conCuentaContable: false }),
    ]);
    expect(r).toMatchObject({ motivo: null, hoy: '2026-12-05' });
  });

  it('puedePagar: validada con saldo, factura o soporte, con permiso', () => {
    const { servicio } = crear();
    expect(servicio.puedePagar(USUARIO, { estado: 'parcial', tipo: 'soporte' }, PAGAR)).toBe(true);
    expect(servicio.puedePagar(USUARIO, { estado: 'pagada', tipo: 'factura' }, PAGAR)).toBe(false);
    expect(servicio.puedePagar(USUARIO, { estado: 'pendiente', tipo: 'nota_credito' }, PAGAR)).toBe(
      false,
    );
    expect(
      servicio.puedePagar(USUARIO, { estado: 'pendiente', tipo: 'factura' }, () => false),
    ).toBe(false);
  });

  it('dinero como integrosPagosTabsDinero', () => {
    expect(dineroEgreso('7872119.78')).toBe('$ 7.872.119,78');
    expect(dineroEgreso('1000')).toBe('$ 1.000');
    expect(dineroEgreso('250.5')).toBe('$ 250,50');
  });
});
