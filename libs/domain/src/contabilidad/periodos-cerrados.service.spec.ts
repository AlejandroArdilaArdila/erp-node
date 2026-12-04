import {
  errorPeriodoCerrado,
  mensajePeriodoCerrado,
  PeriodosCerradosService,
  primerDiaAbierto,
  type RangoCerrado,
  rangoQueCubre,
} from './periodos-cerrados.service.js';

/** Los rangos con que se generaron los vectores (php83 con libsIntegros/php/periodo_bloqueo.lib.php). */
const RANGOS: RangoCerrado[] = [
  { idBloqueo: 1, desde: '1900-01-01', hasta: '2026-06-30', docType: null },
  { idBloqueo: 2, desde: '2026-08-01', hasta: '2026-08-31', docType: null },
  { idBloqueo: 3, desde: '2026-09-01', hasta: '2026-09-30', docType: null },
  { idBloqueo: 4, desde: '2026-10-01', hasta: '2026-10-31', docType: 'customer_invoice' },
  { idBloqueo: 4, desde: '2026-10-01', hasta: '2026-10-31', docType: 'credit_note_customer' },
  { idBloqueo: 5, desde: '2026-11-05', hasta: '2026-11-20', docType: null },
  { idBloqueo: 6, desde: '2025-12-31', hasta: '2025-12-31', docType: 'cierre_anual' },
];

/** [fecha, doc_type, bloqueo que la cubre, primer día abierto, integrosPeriodoMensaje(..., "contabilizar este documento")] */
const VECTORES: Array<[string, string | null, number | null, string, string]> = [
  [
    '2026-05-10',
    null,
    1,
    '2026-07-01',
    'No se puede contabilizar este documento: el periodo hasta el 30/06/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-07-15',
    'recibo_caja',
    null,
    '2026-07-15',
    'No se puede contabilizar este documento: 15/07/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-08-10',
    'recibo_caja',
    2,
    '2026-10-01',
    'No se puede contabilizar este documento: agosto de 2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-09-30 12:00:00',
    null,
    3,
    '2026-11-01',
    'No se puede contabilizar este documento: septiembre de 2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-10-15',
    'customer_invoice',
    4,
    '2026-11-01',
    'No se puede contabilizar este documento: octubre de 2026 está cerrado por contabilidad para factura de venta. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-10-15',
    'recibo_caja',
    null,
    '2026-10-15',
    'No se puede contabilizar este documento: 15/10/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-10-15',
    null,
    4,
    '2026-11-01',
    'No se puede contabilizar este documento: octubre de 2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-11-10',
    'nomina',
    5,
    '2026-11-21',
    'No se puede contabilizar este documento: el periodo del 05/11/2026 al 20/11/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2025-12-31',
    'cierre_anual',
    6,
    '2026-01-01',
    'No se puede contabilizar este documento: el periodo 13 (cierre anual) de 2025 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo 13.',
  ],
  [
    '2025-12-31',
    'nota_contable',
    1,
    '2026-07-01',
    'No se puede contabilizar este documento: el periodo hasta el 30/06/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
  [
    '2026-12-01',
    'customer_invoice',
    null,
    '2026-12-01',
    'No se puede contabilizar este documento: 01/12/2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
  ],
];

describe('guardia de periodos cerrados (vectores PHP)', () => {
  it.each(VECTORES)('%s %s', (fecha, docType, bloqueo, primerDia, mensaje) => {
    expect(rangoQueCubre(RANGOS, fecha, docType)?.idBloqueo ?? null).toBe(bloqueo);
    expect(primerDiaAbierto(RANGOS, fecha, docType)).toBe(primerDia);
    expect(mensajePeriodoCerrado(RANGOS, fecha, docType, 'contabilizar este documento')).toBe(
      mensaje,
    );
  });

  it('lee el rechazo del trigger en el texto o en el error del driver', () => {
    const esperado = { fecha: '2026-10-15', docType: 'customer_invoice', idDoc: 3643 };
    expect(
      errorPeriodoCerrado('Error SQL: INTEGROS_PERIODO_CERRADO|2026-10-15|customer_invoice|3643'),
    ).toEqual(esperado);
    expect(
      errorPeriodoCerrado({
        cause: { sqlMessage: 'INTEGROS_PERIODO_CERRADO|2026-10-15|customer_invoice|3643' },
      }),
    ).toEqual(esperado);
    expect(errorPeriodoCerrado(new Error('Duplicate entry'))).toBeNull();
    expect(errorPeriodoCerrado(null)).toBeNull();
  });
});

describe('PeriodosCerradosService', () => {
  function crear(registrar = vi.fn()) {
    const repo = { rangos: vi.fn().mockResolvedValue(RANGOS), registrar };
    const s = new PeriodosCerradosService(
      repo as never,
      {
        valores: vi
          .fn()
          .mockResolvedValue(new Map([['INTEGROS_BLOQUEO_SIN_CONTABILIZAR', 'mover']])),
      } as never,
      { ejecutar: (f: (tx: unknown) => unknown) => f('TX') } as never,
    );
    return { s, repo };
  }

  it('fecha abierta: null y no anota nada', async () => {
    const { s, repo } = crear();
    expect(
      await s.validarFecha(1, '2026-12-01', 'recibo_caja', 'x', { idUsuario: 7, origen: 'o' }),
    ).toBeNull();
    expect(repo.registrar).not.toHaveBeenCalled();
  });

  it('fecha cerrada: mensaje de integros y el intento en la bitácora (integrosPeriodoLog)', async () => {
    const { s, repo } = crear();
    expect(
      await s.validarFecha(1, '2026-08-10', 'recibo_caja', 'crear un documento con esa fecha', {
        idUsuario: 7,
        origen: 'pagos-facturas',
      }),
    ).toBe(
      'No se puede crear un documento con esa fecha: agosto de 2026 está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
    );
    expect(repo.registrar).toHaveBeenCalledWith('TX', {
      entidad: 1,
      idBloqueo: 2,
      accion: 'intento_rechazado',
      idUsuario: 7,
      origen: 'pagos-facturas',
      detalle: 'crear un documento con esa fecha',
      docType: 'recibo_caja',
      idDoc: null,
      docRef: null,
    });
  });

  it('si la bitácora falla, igual responde (nunca interrumpe la operación)', async () => {
    const { s } = crear(vi.fn().mockRejectedValue(new Error('sin permiso')));
    expect(
      await s.validarFecha(1, '2026-08-10', 'recibo_caja', 'x', { idUsuario: 7, origen: 'o' }),
    ).toContain('agosto de 2026');
  });

  it('mensaje desde el error de la base y modo sin contabilizar', async () => {
    const { s } = crear();
    expect(await s.mensajeDesdeError(1, new Error('otro'))).toBeNull();
    expect(
      await s.mensajeDesdeError(
        1,
        { sqlMessage: 'INTEGROS_PERIODO_CERRADO|2026-10-15|customer_invoice|9' },
        'anular este documento',
      ),
    ).toBe(
      'No se puede anular este documento: octubre de 2026 está cerrado por contabilidad para factura de venta. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.',
    );
    expect(await s.modoSinContabilizar()).toBe('mover');
  });
});
