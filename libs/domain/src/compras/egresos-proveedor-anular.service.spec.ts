import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosProveedorService, mensajeConciliado } from './egresos-proveedor.service.js';
import { MotorEgresosService } from './motor-egresos.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const PAGAR = (p: string) => p === 'fournisseur.facture.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const egreso = (extra: Record<string, unknown> = {}) => ({
  id: 200,
  ref: 'CE1226-0000100',
  estado: 10,
  tipo: 1,
  tipoTercero: 2,
  idTercero: 139,
  idPagoEncabezado: 0,
  total: '1250.50000000',
  fecha: '2026-12-05',
  complejo: false,
  ...extra,
});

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
  total: '1000.00000000',
  subtotal: '900.00000000',
  pagado: '0.00000000',
  cuentaCobro: false,
  centroCostos: null,
  ...extra,
});

const linea = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  idCuenta: 5,
  monto: '-1000.00000000',
  conciliada: false,
  etiqueta: '(SupplierInvoicePayment)',
  tipo: 'EFE',
  numero: 'CE1226-0000100',
  fecha: '2026-12-05',
  extracto: null,
  banco: 'Caja general',
  libre: true,
  ...extra,
});

function crear(
  o: {
    egreso?: ReturnType<typeof egreso> | null;
    lineas?: ReturnType<typeof linea>[];
    pagos?: unknown[];
    despues?: ReturnType<typeof factura>[];
    cerrado?: { fecha: string; idBloqueo: number; periodo: string } | null;
    hoyCerrado?: string | null;
    borrados?: number;
  } = {},
) {
  const orden: string[] = [];
  const paso =
    (nombre: string, r?: unknown) =>
    (..._a: unknown[]) => {
      orden.push(nombre);
      return Promise.resolve(r);
    };
  const repositorio = {
    egresoParaAnular: vi.fn(paso('egreso', o.egreso === undefined ? egreso() : o.egreso)),
    facturasDelEgreso: vi.fn().mockResolvedValue([
      { id: 53, ref: 'SI53', valor: '250.5' },
      { id: 52, ref: 'SI52', valor: '1000' },
    ]),
    facturas: vi
      .fn()
      .mockResolvedValueOnce([factura(52, { estado: 2, pagada: true }), factura(53)])
      .mockResolvedValueOnce(
        o.despues ?? [factura(52, { estado: 2, pagada: true }), factura(53, { pagado: '0' })],
      ),
    fechasAsiento: vi.fn().mockResolvedValue([{ fecha: '2026-12-05', documento: '2026-12-05' }]),
    lineasBanco: vi
      .fn()
      .mockResolvedValue(o.lineas ?? [linea(301), linea(302, { idCuenta: 6, monto: '-250.5' })]),
    pagosDolibarr: vi.fn().mockResolvedValue(o.pagos ?? []),
    borrarPagoDolibarr: vi.fn(paso('borrarPago', o.borrados ?? 1)),
    anticiposDelEgreso: vi.fn().mockResolvedValue([]),
    borrarRelacionesPago: vi.fn(paso('borrarRel')),
    borrarLineaBanco: vi.fn(paso('borrarBanco')),
    reversarLineaBanco: vi.fn(paso('reversarBanco')),
    borrarAsiento: vi.fn(paso('borrarAsiento')),
    asientoContrario: vi.fn(paso('asientoContrario')),
    marcarAnulado: vi.fn(paso('anulado')),
    reabrirFactura: vi.fn(paso('reabrir')),
    auditoriaEgreso:
      vi.fn<
        (
          tx: unknown,
          a: { cambios: Array<{ campo: string; etiqueta: string; antes: string }> },
        ) => Promise<void>
      >(),
  };
  const edicion = {
    fotoAuditoria: vi.fn().mockResolvedValue(new Map()),
    auditarReabierta: vi.fn(),
  };
  const periodos = {
    asientoCerrado: vi.fn().mockResolvedValue(o.cerrado ?? null),
    validarFecha: vi.fn().mockResolvedValue(o.hoyCerrado ?? null),
    anotarReversa: vi.fn(),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const servicio = new EgresosProveedorService(
    repositorio as never,
    edicion as never,
    {
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    {} as never,
    periodos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30, 0) },
    new MotorEgresosService({} as never, repositorio as never, {} as never, periodos as never, {
      ahora: () => new Date(2026, 11, 5, 10, 30, 0),
    }),
  );
  return { servicio, repositorio, edicion, periodos, orden };
}

describe('EgresosProveedorService.anular', () => {
  it('egreso de erp-node: borra asiento y banco, lo anula y reabre las facturas con saldo', async () => {
    const { servicio, repositorio, edicion, orden } = crear({
      despues: [
        factura(52, { estado: 2, pagada: true }),
        factura(53, { estado: 2, pagada: true, pagado: '0' }),
      ],
    });
    const r = await servicio.anular(USUARIO, 200, PAGAR);
    expect(r).toEqual({
      idEgreso: 200,
      ref: 'CE1226-0000100',
      reabiertas: [52, 53],
      mensaje: 'Registro anulado correctamente.',
    });
    expect(repositorio.facturas).toHaveBeenNthCalledWith(1, 'TX', [52, 53], 1, true);
    expect(orden).toEqual([
      'egreso',
      'borrarAsiento',
      'borrarBanco',
      'borrarBanco',
      'anulado',
      'reabrir',
      'reabrir',
    ]);
    expect(repositorio.borrarLineaBanco.mock.calls.map((c) => c[1])).toEqual([301, 302]);
    expect(edicion.auditarReabierta).toHaveBeenCalledTimes(2);
    expect(repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios).toEqual([
      { campo: 'estado', etiqueta: 'Estado', antes: 'Validado', despues: 'Anulado' },
    ]);
  });

  it('factura que sigue saldada (otro egreso) o cerrada con código: no se reabre', async () => {
    const { servicio, repositorio } = crear({
      despues: [
        factura(52, { estado: 2, pagada: true, pagado: '1000' }),
        factura(53, { estado: 2, pagada: true, cerradaConCodigo: true }),
      ],
    });
    const r = await servicio.anular(USUARIO, 200, PAGAR);
    expect(r.reabiertas).toEqual([]);
    expect(repositorio.reabrirFactura).not.toHaveBeenCalled();
  });

  it('egreso de integros: quita los pagos de Dolibarr con su banco y la relación', async () => {
    const { servicio, repositorio, orden } = crear({
      lineas: [linea(105, { libre: false })],
      pagos: [
        {
          idPago: 1,
          idFactura: 52,
          naturaleza: 'normal',
          monto: '1000',
          refPago: 'SPAY2612-0001',
          refFactura: 'SI52',
          idBanco: 105,
        },
      ],
    });
    await servicio.anular(USUARIO, 200, PAGAR);
    expect(orden.slice(0, 5)).toEqual([
      'egreso',
      'borrarBanco',
      'borrarPago',
      'borrarRel',
      'borrarAsiento',
    ]);
    expect(repositorio.borrarPagoDolibarr).toHaveBeenCalledWith('TX', 1, 52);
    expect(repositorio.borrarLineaBanco).toHaveBeenCalledTimes(1);
    expect(repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios[1]).toEqual({
      campo: 'pago_1_52_normal',
      etiqueta: 'Pago registrado SPAY2612-0001 - factura SI52',
      antes: '$ 1.000',
      despues: '',
    });
  });

  it('pago de Dolibarr que no se pudo borrar: 409 con el texto de integros', async () => {
    const { servicio, repositorio } = crear({
      pagos: [
        {
          idPago: 9,
          idFactura: 52,
          naturaleza: 'normal',
          monto: '1',
          refPago: null,
          refFactura: null,
          idBanco: 0,
        },
      ],
      borrados: 0,
    });
    await expect(servicio.anular(USUARIO, 200, PAGAR)).rejects.toMatchObject(
      error(/^No se pudo eliminar el pago 9 de paiementfourn\. Se canceló la operación\.$/),
    );
    expect(repositorio.marcarAnulado).not.toHaveBeenCalled();
  });

  it('asiento en periodo cerrado: asiento y banco contrarios con fecha de hoy, y bitácora', async () => {
    const cerrado = { fecha: '2026-11-20', idBloqueo: 4, periodo: 'noviembre de 2026' };
    const { servicio, repositorio, periodos } = crear({ cerrado });
    const r = await servicio.anular(USUARIO, 200, PAGAR);
    expect(r.mensaje).toBe(
      'Registro anulado. Como noviembre de 2026 está cerrado, su contabilidad no se tocó: se registró el asiento contrario con fecha de hoy.',
    );
    expect(periodos.validarFecha).toHaveBeenCalledWith(
      1,
      '2026-12-05',
      'certificado_egreso',
      'anular este documento con fecha de hoy',
      expect.anything(),
    );
    expect(repositorio.borrarAsiento).not.toHaveBeenCalled();
    expect(repositorio.borrarLineaBanco).not.toHaveBeenCalled();
    expect(repositorio.asientoContrario).toHaveBeenCalledWith(
      'TX',
      200,
      '2026-12-05 00:00:00',
      7,
      '2026-12-05 10:30:00',
    );
    expect(repositorio.reversarLineaBanco).toHaveBeenCalledTimes(2);
    expect(periodos.anotarReversa).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({ idBloqueo: 4, detalle: 'Asiento contrario con fecha 2026-12-05' }),
    );
  });

  it('periodo cerrado y hoy también: no escribe', async () => {
    const { servicio, repositorio } = crear({
      cerrado: { fecha: '2026-11-20', idBloqueo: 4, periodo: 'noviembre de 2026' },
      hoyCerrado: 'El periodo de diciembre de 2026 está cerrado.',
    });
    await expect(servicio.anular(USUARIO, 200, PAGAR)).rejects.toMatchObject(
      error(/diciembre de 2026/),
    );
    expect(repositorio.asientoContrario).not.toHaveBeenCalled();
    expect(repositorio.marcarAnulado).not.toHaveBeenCalled();
  });

  it('banco conciliado: 409 y no escribe', async () => {
    const { servicio, repositorio } = crear({
      lineas: [linea(301, { conciliada: true, extracto: '2026-12', monto: '-1234567.8' })],
    });
    await expect(servicio.anular(USUARIO, 200, PAGAR)).rejects.toMatchObject(
      error(/salida de \$ 1\.234\.567,80 en Caja general del 05\/12\/2026.*diciembre de 2026/),
    );
    expect(repositorio.borrarAsiento).not.toHaveBeenCalled();
  });

  it('ya anulado, borrador, inexistente, complejo o sin permiso: no escribe', async () => {
    const casos: Array<[ReturnType<typeof egreso> | null, RegExp]> = [
      [egreso({ estado: 20 }), /^Este documento ya está anulado\.$/],
      [egreso({ estado: 0 }), /no está validado/],
      [null, /no existe/],
      [egreso({ complejo: true }), /anúlelo en integros/],
      [egreso({ tipo: 3 }), /anúlelo en integros/],
      [egreso({ idPagoEncabezado: 4 }), /anúlelo en integros/],
    ];
    for (const [e, patron] of casos) {
      const { servicio, repositorio } = crear({ egreso: e });
      await expect(servicio.anular(USUARIO, 200, PAGAR)).rejects.toMatchObject(error(patron));
      expect(repositorio.marcarAnulado).not.toHaveBeenCalled();
    }
    const { servicio } = crear();
    await expect(servicio.anular(USUARIO, 200, () => false)).rejects.toMatchObject(
      error(/permiso/),
    );
    await expect(servicio.anular(USUARIO, 0, PAGAR)).rejects.toMatchObject(error(/inválido/));
  });

  it('borrador desde Egresos (con revisión de origen): de cualquier tipo, solo cambia el estado', async () => {
    const { servicio, repositorio, orden } = crear({
      egreso: egreso({ estado: 0, tipo: 1, complejo: true, ref: '(PROV9)' }),
    });
    const revisar = vi.fn().mockResolvedValue(null);
    const r = await servicio.anularEgreso(USUARIO, 200, [2, 3], revisar);
    expect(r).toEqual({
      idEgreso: 200,
      ref: '(PROV9)',
      reabiertas: [],
      mensaje: 'Borrador anulado.',
    });
    expect(orden).toEqual(['egreso', 'anulado']);
    expect(repositorio.borrarAsiento).not.toHaveBeenCalled();
    expect(repositorio.lineasBanco).not.toHaveBeenCalled();
    expect(repositorio.auditoriaEgreso.mock.calls[0]?.[1].cambios).toEqual([
      { campo: 'estado', etiqueta: 'Estado', antes: 'Borrador', despues: 'Anulado' },
    ]);

    const b = crear({ egreso: egreso({ estado: 0, tipo: 3 }) });
    await expect(
      b.servicio.anularEgreso(USUARIO, 200, [2, 3], vi.fn().mockResolvedValue('Lo generó Nómina.')),
    ).rejects.toMatchObject(error(/Nómina/));
    expect(b.repositorio.marcarAnulado).not.toHaveBeenCalled();
  });

  it('mensaje de conciliado sin extracto: el mes de la fecha', () => {
    expect(
      mensajeConciliado(
        { id: 9, monto: '50', banco: 'B', fecha: '2026-11-03', extracto: null },
        'CE1',
      ),
    ).toMatch(
      /^No se puede modificar ni anular el egreso CE1 porque su entrada de \$ 50,00 en B del 03\/11\/2026 ya está conciliada en la conciliación de noviembre de 2026/,
    );
  });
});
