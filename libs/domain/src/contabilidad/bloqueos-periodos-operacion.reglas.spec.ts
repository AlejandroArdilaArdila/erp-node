import {
  docTypesDeGrupos,
  fechaHoraCorta,
  horaBaseALocal,
  instanteAHoraBase,
  leerHoraLocal,
  mesesSinCerrar,
  naturalezaCuenta,
  normalizarPeriodo,
  resumenDiferencias,
  resumenRevision,
  saldoContrario,
  tramosBloqueo,
} from './bloqueos-periodos.reglas.js';

describe('reglas de la operación de bloqueos', () => {
  it('normaliza el periodo como postPreview / integrosPeriodoCrearBloqueo', () => {
    expect(normalizarPeriodo('mes', '2026-02', '2026-04-15')).toEqual({
      desde: '2026-02-01',
      hasta: '2026-04-30',
    });
    expect(normalizarPeriodo('hasta_fecha', '', '2026-09-30')).toEqual({
      desde: '1900-01-01',
      hasta: '2026-09-30',
    });
    expect(normalizarPeriodo('rango', '2026-09-20', '2026-09-05')).toBeNull();
    expect(normalizarPeriodo('rango', '2026-02-30', '2026-03-05')).toBeNull();
    expect(normalizarPeriodo('mes', '2026-13', '2026-12')).toBeNull();
  });

  it('modo mes: un tramo por mes, también al cruzar de año', () => {
    expect(tramosBloqueo('mes', '2025-11-01', '2026-02-28')).toEqual([
      ['2025-11-01', '2025-11-30'],
      ['2025-12-01', '2025-12-31'],
      ['2026-01-01', '2026-01-31'],
      ['2026-02-01', '2026-02-28'],
    ]);
    expect(tramosBloqueo('rango', '2026-09-05', '2026-09-20')).toEqual([
      ['2026-09-05', '2026-09-20'],
    ]);
  });

  it('meses sin cerrar: rangos encadenados cubren el mes; un hueco lo deja abierto', () => {
    const rangos = [
      { desde: '1900-01-01', hasta: '2026-01-31' },
      { desde: '2026-02-01', hasta: '2026-02-14' },
      { desde: '2026-02-15', hasta: '2026-02-28' },
      { desde: '2026-03-01', hasta: '2026-03-30' },
    ];
    expect(mesesSinCerrar('2026-01-01', '2026-04-30', rangos)).toEqual([
      'marzo de 2026',
      'abril de 2026',
    ]);
  });

  it('naturaleza: manda la excepción de prefijo más largo; clases 8 y 9 no se revisan', () => {
    const exc = [
      { prefijo: '15', naturaleza: 'credito' },
      { prefijo: '1592', naturaleza: 'ambas' },
    ];
    expect(naturalezaCuenta('159205', exc)).toBe('ambas');
    expect(naturalezaCuenta('152405', exc)).toBe('credito');
    expect(naturalezaCuenta('110505', exc)).toBe('debito');
    expect(naturalezaCuenta('410505', exc)).toBe('credito');
    expect(naturalezaCuenta('810505', exc)).toBeNull();
    expect(saldoContrario('debito', -1)).toBe(true);
    expect(saldoContrario('debito', -0.99)).toBe(false);
    expect(saldoContrario('credito', 1)).toBe(true);
    expect(saldoContrario('ambas', 1e9)).toBe(false);
  });

  it('resúmenes de la revisión y de las diferencias (textos de integros)', () => {
    const h = (titulo: string, cantidad: number) => ({
      codigo: 'x',
      titulo,
      descripcion: '',
      cantidad,
      columnas: {},
      filas: [],
    });
    expect(
      resumenRevision({
        puede_cerrar: false,
        bloqueantes: [h('Facturas en borrador', 2), h('Comprobantes descuadrados', 1)],
        alertas: [h('Productos con inventario negativo', 5)],
      }),
    ).toBe(
      'No se puede cerrar todavía. Facturas en borrador: 2; Comprobantes descuadrados: 1. Avisos: Productos con inventario negativo: 5.',
    );
    expect(resumenRevision({ puede_cerrar: true, bloqueantes: [], alertas: [] })).toBe(
      'No hay pendientes que impidan el cierre.',
    );
    expect(resumenDiferencias({ cambiados: [1], nuevos: [1, 2], eliminados: [] })).toBe(
      '3 documento(s) distintos a la foto: 1 cambiados, 2 nuevos, 0 eliminados.',
    );
    expect(resumenDiferencias({ cambiados: [], nuevos: [], eliminados: [] })).toBe(
      'Sin cambios frente a la foto anterior.',
    );
  });

  it('Corrige integros: la hora programada (local) se guarda en el reloj de la base (UTC)', () => {
    const local = leerHoraLocal('2026-12-10T06:00');
    expect(local).not.toBeNull();
    expect(instanteAHoraBase(local as Date, 0)).toBe('2026-12-10 11:00:00');
    expect(horaBaseALocal('2026-12-10 11:00:00', 0)).toBe('2026-12-10 06:00:00');
    // Base en hora de Bogotá: no hay conversión
    expect(horaBaseALocal('2026-12-10 06:00:00', -18000)).toBe('2026-12-10 06:00:00');
    expect(horaBaseALocal(null, 0)).toBeNull();
    expect(leerHoraLocal('2026-02-30 06:00')).toBeNull();
    expect(leerHoraLocal('2026-12-10 24:00')).toBeNull();
    expect(fechaHoraCorta('2026-12-10 06:00:00')).toBe('10/12/2026 06:00');
  });

  it('doc_type de los grupos, sin grupos desconocidos', () => {
    expect(docTypesDeGrupos(['ventas', 'otro', 'nomina'])).toEqual([
      'customer_invoice',
      'credit_note_customer',
      'nomina',
    ]);
  });
});
