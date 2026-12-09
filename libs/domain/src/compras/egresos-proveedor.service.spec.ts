import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  descuentoDeOrden,
  dineroEgreso,
  EgresosProveedorService,
} from './egresos-proveedor.service.js';
import { MotorEgresosService } from './motor-egresos.service.js';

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
    cuentaDescuento?: string;
    asientoFactura?: unknown[];
    numeracionPagos?: string;
    modoPredeterminado?: string;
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
    codigoModoPago: vi.fn(async (_tx: unknown, id: number) => (id > 0 ? 'EFE' : null)),
    idModoPago: vi.fn().mockResolvedValue(4),
    siguienteRefPagoProveedor: vi
      .fn()
      .mockResolvedValueOnce('SPAY2612-0007')
      .mockResolvedValueOnce('SPAY2612-0008')
      .mockResolvedValue('SPAY2612-0009'),
    pagoDolibarr: vi
      .fn<
        (
          tx: unknown,
          a: { ref: string; valor: string; idFactura: number; notaCredito: boolean },
        ) => Promise<number>
      >()
      .mockResolvedValueOnce(901)
      .mockResolvedValueOnce(902)
      .mockResolvedValue(903),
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
    auditoriaEgreso:
      vi.fn<
        (
          tx: unknown,
          a: { cambios: Array<{ campo: string; etiqueta: string; despues: string }> },
        ) => Promise<void>
      >(),
    cuentaPuc: vi.fn(async (_tx: unknown, codigo: string) =>
      codigo === '99999999'
        ? null
        : { codigo, nombre: `Cuenta ${codigo}`, grupo: codigo.startsWith('22') ? 12 : 5 },
    ),
    asientoFactura: vi.fn().mockResolvedValue(opciones.asientoFactura ?? []),
    anticiposPorId: vi.fn(async (_tx: unknown, ids: number[]) =>
      ids
        .filter((id) => id !== 999)
        .map((id) => ({
          id,
          ref: `CE-A${id}`,
          fecha: '2026-12-01',
          idTercero: id === 61 ? 140 : 139,
          total: '500.00000000',
          saldo: id === 62 ? '100.00000000' : '500.00000000',
          observacion: null,
        })),
    ),
    anticiposConSaldo: vi.fn(async () => []),
    descuentosDeOrdenes: vi.fn(
      async () =>
        new Map([[52, [{ ref: 'OC9', porcentaje: '5.0000', nota: 'Descuento 5% pronto pago' }]]]),
    ),
    notasDeProveedor: vi.fn(async () => [
      {
        ...factura(60, { ref: 'SA60', tipo: 2, total: '-300.00000000', pagado: '100' }),
        origen: 'SI52',
      },
      {
        ...factura(61, { ref: 'SA61', tipo: 2, total: '-50.00000000', pagado: '50' }),
        origen: null,
      },
    ]),
    aplicarAnticipo: vi.fn(),
    movimientoEgreso: vi.fn<(tx: unknown, m: Record<string, unknown>) => Promise<void>>(),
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
          ['PREDEFINED_PAYMENT_MODE', opciones.modoPredeterminado ?? '23'],
          ['INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR', opciones.cuentaDescuento ?? ''],
          ['INTEGROS_CUENTA_ANTICIPO_EGRESO', '13300501'],
          ['SUPPLIER_PAYMENT_ADDON', opciones.numeracionPagos ?? ''],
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
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    constantes as never,
    periodos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
    new MotorEgresosService(
      {} as never,
      repositorio as never,
      constantes as never,
      periodos as never,
      { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
    ),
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
    // Convivencia: un pago de Dolibarr por factura (también la pagada en parte), sin banco propio.
    expect(repositorio.siguienteRefPagoProveedor).toHaveBeenCalledWith('TX', '2612', 1);
    expect(repositorio.pagoDolibarr.mock.calls.map((c) => c[1])).toEqual([
      {
        ref: 'SPAY2612-0007',
        entity: 1,
        ahora: '2026-12-05 10:30:00',
        fechaPago: '2026-12-05 12:00:00',
        valor: '1000',
        idModo: 23,
        refEgreso: 'CE1226-0000100',
        idEgreso: 200,
        idFactura: 52,
        notaCredito: false,
        idUsuario: 7,
      },
      expect.objectContaining({ ref: 'SPAY2612-0008', valor: '250.5', idFactura: 53 }),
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
      {
        campo: 'pago_901_52_normal',
        etiqueta: 'Pago registrado SPAY2612-0007 - factura SI52',
        antes: '',
        despues: '$ 1.000',
      },
      {
        campo: 'pago_902_53_normal',
        etiqueta: 'Pago registrado SPAY2612-0008 - factura SI53',
        antes: '',
        despues: '$ 250,50',
      },
    ]);
  });

  it('numera con la fecha de hoy aunque el egreso sea de otro mes (get_next_value de integros)', async () => {
    const { servicio } = crear();
    const r = await servicio.registrar(USUARIO, { ...PAGO, fecha: '2026-11-20' }, PAGAR);
    expect(r.ref).toBe('CE1226-0000100');
  });

  describe('descuento por pronto pago', () => {
    const ASIENTO = [
      {
        cuenta: '14350501',
        nombre: 'Mercancías',
        grupo: 3,
        neto: '1000',
        debito: '1000',
        credito: '0',
      },
      { cuenta: '24080501', nombre: 'IVA', grupo: 4, neto: '190', debito: '190', credito: '0' },
      {
        cuenta: '23654001',
        nombre: 'Retefuente',
        grupo: 7,
        neto: '-25',
        debito: '0',
        credito: '25',
      },
      {
        cuenta: '22050101',
        nombre: 'Proveedores',
        grupo: 12,
        neto: '-1165',
        debito: '0',
        credito: '1165',
      },
    ];
    const conDescuento = (extra: Record<string, unknown> = {}) =>
      crear({
        facturas: [factura(52, { total: '1165', subtotal: '1000' })],
        delAsiento: [{ codigo: '22050101', nombre: 'Proveedores', grupo: 12, neto: '1165' }],
        asientoFactura: ASIENTO,
        cuentaDescuento: '42104001',
        ...extra,
      });
    const PAGO_DESCUENTO = {
      ...PAGO,
      facturas: [{ id: 52, valor: '1048.50', descuento: '100' }],
      medios: [{ idCuenta: 5, valor: '1048.50' }],
    };

    it('guarda las líneas, las contabiliza, salda la factura y las audita (la factura no se toca)', async () => {
      const { servicio, repositorio } = conDescuento();
      const r = await servicio.registrar(USUARIO, PAGO_DESCUENTO, PAGAR);
      expect(r.pagadas).toEqual([52]);
      expect(repositorio.movimientoEgreso.mock.calls.map((c) => c[1])).toEqual([
        expect.objectContaining({ cuenta: '42104001', credito: '100', idFactura: null }),
        expect.objectContaining({ cuenta: '24080501', credito: '19', idFactura: null }),
        expect.objectContaining({ cuenta: '23654001', debito: '2.5', idFactura: null }),
        expect.objectContaining({
          cuenta: '22050101',
          debito: '116.5',
          detalle: 'SI52',
          idFactura: 52,
        }),
      ]);
      const movs = repositorio.asiento.mock.calls[0]?.[1].movimientos ?? [];
      expect(movs.map((m) => [m.cuenta, m.naturaleza, m.valor])).toEqual([
        ['11100505', 'C', '1048.50'],
        ['22050101', 'D', '1048.5'],
        ['22050101', 'D', '116.5'],
        ['42104001', 'C', '100'],
        ['24080501', 'C', '19'],
        ['23654001', 'D', '2.5'],
      ]);
      expect(movs[2]).toMatchObject({
        amarreRef: 'SI52',
        amarreTipo: 'supplier_invoice',
        fkDoc: 52,
        etiqueta: 'Ajuste neto por descuento',
        detalle: 'SI52',
      });
      expect(movs[3]).toMatchObject({ fkDoc: 200, amarreRef: null, detalle: 'Descuento SI52' });
      // El pago de Dolibarr lleva el ajuste: integros ve la factura saldada (1048.50 + 116.50).
      expect(repositorio.pagoDolibarr.mock.calls.map((c) => [c[1].idFactura, c[1].valor])).toEqual([
        [52, '1165'],
      ]);
      expect(repositorio.marcarPagada).toHaveBeenCalledTimes(1);
      const cambios = repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios ?? [];
      expect(cambios.find((c) => c.campo === 'mov_22050101_1')).toEqual({
        campo: 'mov_22050101_1',
        etiqueta: 'Línea contable 22050101 Cuenta 22050101',
        antes: '',
        despues:
          'Débito $ 116,50 · Detalle: SI52 · Descripción: Ajuste neto por descuento · Documento: SI52',
      });
    });

    it('calcula lo que baja el descuento y lo que falta pagar (para la pantalla)', async () => {
      const { servicio } = conDescuento();
      await expect(servicio.calcularDescuento(USUARIO, 52, '100', PAGAR)).resolves.toMatchObject({
        ajuste: '116.5',
        valor: '1048.5',
      });
      await expect(servicio.calcularDescuento(USUARIO, 52, '0', PAGAR)).rejects.toMatchObject(
        error(/mayor que cero/),
      );
      await expect(
        conDescuento({ cuentaDescuento: '' }).servicio.calcularDescuento(USUARIO, 52, '100', PAGAR),
      ).rejects.toMatchObject(error(/^Falta configurar la cuenta/));
      await expect(
        servicio.calcularDescuento(USUARIO, 52, '100', () => false),
      ).rejects.toMatchObject(error(/permiso/));
    });

    it('el pago más el ajuste deben saldar la factura (pronto pago)', async () => {
      const { servicio, repositorio } = conDescuento();
      await expect(
        servicio.registrar(
          USUARIO,
          {
            ...PAGO_DESCUENTO,
            facturas: [{ id: 52, valor: '1000', descuento: '100' }],
            medios: [{ idCuenta: 5, valor: '1000' }],
          },
          PAGAR,
        ),
      ).rejects.toMatchObject(
        error(
          /^Con el descuento, la factura SI52 baja \$ 116,50 \(con IVA y retenciones\): debe pagar \$ 1\.048,50 para saldarla\.$/,
        ),
      );
      expect(repositorio.crearEgreso).not.toHaveBeenCalled();
    });

    it('sin cuenta configurada, inexistente o con varias cuentas por pagar: no escribe', async () => {
      const casos: Array<[Record<string, unknown>, RegExp]> = [
        [
          { cuentaDescuento: '' },
          /^Falta configurar la cuenta del descuento recibido de proveedores/,
        ],
        [{ cuentaDescuento: '99999999' }, /no existe en el plan de cuentas/],
        [
          {
            delAsiento: [
              { codigo: '22050101', nombre: 'P', grupo: 12, neto: '1000' },
              { codigo: '23359501', nombre: 'C', grupo: 12, neto: '165' },
            ],
          },
          /varias cuentas por pagar/,
        ],
        [{ asientoFactura: [] }, /no está contabilizada/],
      ];
      for (const [extra, patron] of casos) {
        const { servicio, repositorio } = conDescuento(extra);
        await expect(servicio.registrar(USUARIO, PAGO_DESCUENTO, PAGAR)).rejects.toMatchObject(
          error(patron),
        );
        expect(repositorio.crearEgreso).not.toHaveBeenCalled();
      }
    });
  });

  describe('anticipos aplicados', () => {
    const CON_ANTICIPO = {
      ...PAGO,
      facturas: [{ id: 52, valor: '1000' }],
      medios: [{ idCuenta: 5, valor: '600' }],
      anticipos: [{ id: 60, valor: '400' }],
    };

    it('banco + anticipo: valor del egreso = banco, fila del anticipo y crédito a su cuenta', async () => {
      const { servicio, repositorio } = crear({ facturas: [factura(52)] });
      const r = await servicio.registrar(USUARIO, CON_ANTICIPO, PAGAR);
      expect(r.pagadas).toEqual([52]);
      expect(repositorio.crearEgreso).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ total: '600' }),
      );
      expect(repositorio.detalleEgreso).toHaveBeenCalledWith('TX', 200, 52, '1000');
      expect(repositorio.aplicarAnticipo).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ idEgreso: 200, idAnticipo: 60, valor: '400' }),
      );
      const movs = repositorio.asiento.mock.calls[0]?.[1].movimientos ?? [];
      expect(movs.map((m) => [m.cuenta, m.naturaleza, m.valor])).toEqual([
        ['11100505', 'C', '600'],
        ['22050101', 'D', '1000'],
        ['13300501', 'C', '400'],
      ]);
      expect(movs[2]).toMatchObject({
        fkDoc: 60,
        amarreRef: 'CE-A60',
        amarreTipo: 'anticipo_aplicado',
      });
      expect(repositorio.lineaBanco).toHaveBeenCalledTimes(1);
    });

    it('solo con anticipo (sin salida de banco)', async () => {
      const { servicio, repositorio } = crear({ facturas: [factura(52, { total: '400' })] });
      await servicio.registrar(
        USUARIO,
        {
          ...CON_ANTICIPO,
          facturas: [{ id: 52, valor: '400' }],
          medios: [],
          anticipos: [{ id: 60, valor: '400' }],
        },
        PAGAR,
      );
      expect(repositorio.lineaBanco).not.toHaveBeenCalled();
      expect(repositorio.crearEgreso).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ total: '0' }),
      );
    });

    it('cuadre, saldo, proveedor y anticipo inexistente (regresión: integros no lo revisaba)', async () => {
      const casos: Array<[Record<string, unknown>, RegExp]> = [
        [
          { anticipos: [{ id: 60, valor: '300' }] },
          /^La suma de métodos y anticipos \(\$900\.00\) debe ser igual al valor de las facturas \(\$1,000\.00\)\.$/,
        ],
        [
          { medios: [{ idCuenta: 5, valor: '900' }], anticipos: [{ id: 62, valor: '100.01' }] },
          /^El anticipo CE-A62 tiene un saldo de \$ 100: no se puede aplicar \$ 100,01\.$/,
        ],
        [{ anticipos: [{ id: 61, valor: '400' }] }, /no es del proveedor/],
        [{ anticipos: [{ id: 999, valor: '400' }] }, /no existe/],
      ];
      for (const [extra, patron] of casos) {
        const { servicio, repositorio } = crear({ facturas: [factura(52)] });
        await expect(
          servicio.registrar(USUARIO, { ...CON_ANTICIPO, ...extra }, PAGAR),
        ).rejects.toMatchObject(error(patron));
        expect(repositorio.crearEgreso).not.toHaveBeenCalled();
      }
    });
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

  it('convivencia: sin PREDEFINED_PAYMENT_MODE usa el modo del medio; otra numeración de pagos → 409', async () => {
    const otra = crear({ numeracionPagos: 'mod_supplier_payment_brodator' });
    await expect(otra.servicio.registrar(USUARIO, PAGO, PAGAR)).rejects.toMatchObject(
      error(/numeración de pagos a proveedores \(mod_supplier_payment_brodator\)/),
    );
    expect(otra.repositorio.crearEgreso).not.toHaveBeenCalled();
    const sinModo = crear({ modoPredeterminado: '' });
    await sinModo.servicio.registrar(USUARIO, PAGO, PAGAR);
    expect(sinModo.repositorio.idModoPago).toHaveBeenCalledWith('TX', 'VIR');
    expect(sinModo.repositorio.pagoDolibarr.mock.calls[0]?.[1]).toMatchObject({ idModo: 4 });
  });

  describe('notas crédito en el egreso', () => {
    const NOTA = (extra: Record<string, unknown> = {}) =>
      factura(60, { ref: 'SA60', tipo: 2, total: '-300.00000000', subtotal: '-250', ...extra });

    it('restan del pago: el banco por el neto, la nota al crédito de su cuenta por pagar y queda aplicada', async () => {
      const { servicio, repositorio } = crear({ facturas: [factura(52), NOTA()] });
      const r = await servicio.registrar(
        USUARIO,
        {
          ...PAGO,
          facturas: [
            { id: 52, valor: '1000' },
            { id: 60, valor: '300' },
          ],
          medios: [{ idCuenta: 5, valor: '700' }],
        },
        PAGAR,
      );
      expect(r.pagadas).toEqual([52, 60]);
      expect(repositorio.crearEgreso).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ total: '700' }),
      );
      expect(repositorio.detalleEgreso).toHaveBeenCalledWith('TX', 200, 60, '300');
      const movs = repositorio.asiento.mock.calls[0][1].movimientos;
      expect(movs.map((m) => [m.cuenta, m.naturaleza, m.valor])).toEqual(
        expect.arrayContaining([
          ['11100505', 'C', '700'],
          ['22050101', 'D', '1000'],
          ['22050101', 'C', '300'],
        ]),
      );
      // Pago de Dolibarr de la factura y de la nota (en negativo), como integros.
      expect(
        repositorio.pagoDolibarr.mock.calls.map((c) => [
          c[1].idFactura,
          c[1].valor,
          c[1].notaCredito,
        ]),
      ).toEqual([
        [52, '1000', false],
        [60, '-300', true],
      ]);
    });

    it('corrige integros: la nota no se aplica por más de su saldo', async () => {
      const { servicio, repositorio } = crear({
        facturas: [factura(52), NOTA({ pagado: '200' })],
      });
      await expect(
        servicio.registrar(
          USUARIO,
          {
            ...PAGO,
            facturas: [
              { id: 52, valor: '1000' },
              { id: 60, valor: '300' },
            ],
            medios: [{ idCuenta: 5, valor: '700' }],
          },
          PAGAR,
        ),
      ).rejects.toMatchObject(error(/SA60 le quedan \$ 100 por aplicar/));
      expect(repositorio.crearEgreso).not.toHaveBeenCalled();
    });

    it('las notas no pasan las facturas; una nota aplicada del todo no se vuelve a usar', async () => {
      let c = crear({ facturas: [factura(52), NOTA({ total: '-2000' })] });
      await expect(
        c.servicio.registrar(
          USUARIO,
          {
            ...PAGO,
            facturas: [
              { id: 52, valor: '1000' },
              { id: 60, valor: '1500' },
            ],
          },
          PAGAR,
        ),
      ).rejects.toMatchObject(error(/notas crédito pasan el valor de las facturas/));
      c = crear({ facturas: [factura(52), NOTA({ estado: 2, pagada: true })] });
      await expect(
        c.servicio.registrar(
          USUARIO,
          {
            ...PAGO,
            facturas: [
              { id: 52, valor: '1000' },
              { id: 60, valor: '300' },
            ],
            medios: [{ idCuenta: 5, valor: '700' }],
          },
          PAGAR,
        ),
      ).rejects.toMatchObject(error(/SA60 no está validada o ya se aplicó/));
    });

    it('cruce sin dinero: egreso por $0 con la factura y la nota, sin bancos, ambas pagadas', async () => {
      const { servicio, repositorio } = crear({
        facturas: [factura(52, { total: '300' }), NOTA()],
      });
      const r = await servicio.cruzarNotaConFactura(USUARIO, {
        idProveedor: 139,
        idFactura: 52,
        idNota: 60,
        valor: '300',
        fecha: '2026-12-05',
        observacion: 'Cruce',
      });
      expect(r?.pagadas).toEqual([52, 60]);
      expect(repositorio.crearEgreso).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ total: '0' }),
      );
      expect(repositorio.metodoEgreso).not.toHaveBeenCalled();
      expect(repositorio.lineaBanco).not.toHaveBeenCalled();
      const movs = repositorio.asiento.mock.calls[0][1].movimientos;
      expect(movs.map((m) => [m.cuenta, m.naturaleza, m.valor])).toEqual([
        ['22050101', 'D', '300'],
        ['22050101', 'C', '300'],
      ]);
    });
  });

  it('cruce sin valor: lo menor entre la nota y la factura; con la factura ya pagada, nada', async () => {
    let c = crear({
      facturas: [
        factura(52, { total: '500' }),
        factura(60, { ref: 'SA60', tipo: 2, total: '-800' }),
      ],
    });
    await c.servicio.cruzarNotaConFactura(USUARIO, {
      idProveedor: 139,
      idFactura: 52,
      idNota: 60,
      fecha: '2026-12-05',
      observacion: 'Cruce',
    });
    expect(c.repositorio.detalleEgreso).toHaveBeenCalledWith('TX', 200, 52, '500');
    expect(c.repositorio.detalleEgreso).toHaveBeenCalledWith('TX', 200, 60, '500');
    c = crear({
      facturas: [
        factura(52, { estado: 2, pagada: true }),
        factura(60, { ref: 'SA60', tipo: 2, total: '-800' }),
      ],
    });
    await expect(
      c.servicio.cruzarNotaConFactura(USUARIO, {
        idProveedor: 139,
        idFactura: 52,
        idNota: 60,
        fecha: '2026-12-05',
        observacion: 'Cruce',
      }),
    ).resolves.toBeNull();
    expect(c.repositorio.crearEgreso).not.toHaveBeenCalled();
  });

  it('revisa factura, proveedor, estado y tipo antes de escribir', async () => {
    const casos: Array<[ReturnType<typeof factura>[], RegExp]> = [
      [[factura(52)], /#53 no existe/],
      [[factura(52), factura(53, { idTercero: 1 })], /SI53 no es del proveedor/],
      [[factura(52), factura(53, { pagada: true })], /SI53 no está pendiente/],
      [[factura(52), factura(53, { estado: 0 })], /SI53 no está pendiente/],
      [[factura(52), factura(53, { tipo: 3 })], /SI53 no es una factura estándar/],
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
      expect.objectContaining({
        id: 52,
        total: '1000',
        pagado: '400',
        pendiente: '600',
        // Descuento global de la orden: se avisa y se sugiere sobre el subtotal.
        descuentoOrden: {
          ordenes: [{ ref: 'OC9', porcentaje: '5', nota: 'Descuento 5% pronto pago' }],
          sugerido: expect.any(String),
        },
      }),
    ]);
    expect(r.cuentas).toEqual([
      expect.objectContaining({ id: 5, conCuentaContable: true }),
      expect.objectContaining({ id: 6, conCuentaContable: false }),
    ]);
    expect(r).toMatchObject({ motivo: null, hoy: '2026-12-05' });
    // Notas crédito con saldo (lo que queda por aplicar); la aplicada del todo no sale.
    expect(r.notas).toEqual([
      {
        id: 60,
        ref: 'SA60',
        refProveedor: null,
        fecha: '2026-12-01',
        origen: 'SI52',
        total: '300',
        saldo: '200',
      },
    ]);
  });

  it('descuentoDeOrden: sugiere subtotal × % solo si todas las órdenes tienen el mismo %', () => {
    expect(descuentoDeOrden('1000', [])).toBeNull();
    expect(
      descuentoDeOrden('84033.61', [{ ref: 'OC1', porcentaje: '3.5000', nota: null }]),
    ).toEqual({ ordenes: [{ ref: 'OC1', porcentaje: '3.5', nota: null }], sugerido: '2941.18' });
    expect(
      descuentoDeOrden('1000', [
        { ref: 'OC1', porcentaje: '3', nota: null },
        { ref: 'OC2', porcentaje: '5', nota: null },
      ])?.sugerido,
    ).toBeNull();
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
