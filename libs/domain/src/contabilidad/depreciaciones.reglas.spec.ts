import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import {
  estadoDepreciacion,
  fotoDepreciacion,
  type PeriodoDepreciacion,
  primeraContabilizable,
  primeraSinUnidades,
  rangosAuditoria,
  recalcularUnidades,
  refAsientoDepreciacion,
  ultimaRevertible,
  type ValoresUnidades,
} from './depreciaciones.reglas.js';

const D = (v: string) => Decimal.desdeTexto(v);

function cuota(periodo: number, o: Partial<PeriodoDepreciacion> = {}): PeriodoDepreciacion {
  const mes = String(periodo).padStart(2, '0');
  return {
    id: 100 + periodo,
    periodo,
    fechaInicio: `2025-${mes}-01`,
    fechaFin: `2025-${mes}-28`,
    valorLibrosInicio: null,
    depreciacionPeriodo: '100.00',
    depreciacionAcumulada: null,
    valorLibrosFin: null,
    tasa: null,
    unidades: null,
    estado: 0,
    ...o,
  };
}

describe('depreciaciones.reglas', () => {
  it('estado del activo o del año', () => {
    expect(estadoDepreciacion(0, 3)).toBe('completo');
    expect(estadoDepreciacion(2, 0)).toBe('pendiente');
    expect(estadoDepreciacion(2, 0, true)).toBe('omitido');
    expect(estadoDepreciacion(2, 1, true)).toBe('parcial');
  });

  it('referencia PTE-AA-PP-NNNN del asiento', () => {
    expect(refAsientoDepreciacion('2025-03-31', 3, 7)).toBe('PTE-25-03-0007');
    expect(refAsientoDepreciacion('2031-12-31', 120, 12345)).toBe('PTE-31-120-12345');
  });

  it('se contabiliza la primera cuota pendiente con monto y se revierte la última contabilizada', () => {
    const cs = [
      cuota(1, { estado: 1 }),
      cuota(2, { estado: 1 }),
      cuota(3, { depreciacionPeriodo: null }),
      cuota(4),
      cuota(5),
    ];
    expect(primeraContabilizable(cs)).toBe(104);
    expect(ultimaRevertible(cs)).toBe(102);
    expect(primeraContabilizable([cuota(1, { estado: 1 })])).toBeNull();
    expect(ultimaRevertible([cuota(1)])).toBeNull();
  });

  it('el orden de las cuotas es por fecha de fin, no por número de período', () => {
    const cs = [cuota(1, { fechaFin: '2025-05-31' }), cuota(2, { fechaFin: '2025-02-28' })];
    expect(primeraContabilizable(cs)).toBe(102);
  });

  it('primer período sin unidades', () => {
    const cs = [
      cuota(1, { unidades: '10', estado: 1 }),
      cuota(2, { unidades: '5' }),
      cuota(3),
      cuota(4),
    ];
    expect(primeraSinUnidades(cs)).toBe(103);
  });

  describe('recalcularUnidades', () => {
    const base = (o: Partial<PeriodoDepreciacion> = {}) => ({
      tasa: '10.00000000',
      depreciacionPeriodo: null,
      ...o,
    });

    it('primer período: parte del costo', () => {
      const cs = [cuota(1, base()), cuota(2, base())];
      const r = recalcularUnidades(cs, 101, D('12.5'), D('1000'), D('100')) as ValoresUnidades[];
      expect(r).toEqual([
        {
          id: 101,
          unidades: '12.5',
          depreciacionPeriodo: '125.00',
          depreciacionAcumulada: '125.00',
          valorLibrosInicio: '1000.00',
          valorLibrosFin: '875.00',
        },
      ]);
    });

    it('sigue del valor final del anterior y recalcula en cadena los posteriores con unidades', () => {
      const cs = [
        cuota(
          1,
          base({
            unidades: '10',
            depreciacionPeriodo: '100.00',
            valorLibrosFin: '900.00',
            estado: 1,
          }),
        ),
        cuota(2, base({ unidades: '10', depreciacionPeriodo: '100.00', valorLibrosFin: '800.00' })),
        cuota(3, base({ unidades: '30', depreciacionPeriodo: '300.00', valorLibrosFin: '500.00' })),
        cuota(4, base()),
      ];
      const r = recalcularUnidades(cs, 102, D('20'), D('1000'), D('100')) as ValoresUnidades[];
      expect(
        r.map((x) => [
          x.id,
          x.valorLibrosInicio,
          x.depreciacionPeriodo,
          x.valorLibrosFin,
          x.depreciacionAcumulada,
        ]),
      ).toEqual([
        [102, '900.00', '200.00', '700.00', '300.00'],
        [103, '700.00', '300.00', '400.00', '600.00'],
      ]);
    });

    it('la cuota no baja el valor en libros por debajo del salvamento (corrige integros)', () => {
      const cs = [cuota(1, base())];
      const r = recalcularUnidades(cs, 101, D('500'), D('1000'), D('100')) as ValoresUnidades[];
      expect(r[0]).toMatchObject({ depreciacionPeriodo: '900.00', valorLibrosFin: '100.00' });
    });

    it('errores: contabilizado, sin el anterior, con posteriores contabilizados', () => {
      expect(
        recalcularUnidades([cuota(1, base({ estado: 1 }))], 101, D('1'), D('1000'), D('0')),
      ).toEqual({
        error: 'El período ya está contabilizado.',
      });
      expect(
        recalcularUnidades([cuota(1, base()), cuota(2, base())], 102, D('1'), D('1000'), D('0')),
      ).toEqual({
        error: 'Registre primero las unidades del período 1.',
      });
      expect(
        recalcularUnidades(
          [cuota(1, base({ valorLibrosFin: '900' })), cuota(2, base({ estado: 1 }))],
          101,
          D('1'),
          D('1000'),
          D('0'),
        ),
      ).toMatchObject({ error: expect.stringMatching(/posteriores ya contabilizados/) as unknown });
    });
  });

  it('rangos para la auditoría', () => {
    expect(rangosAuditoria([5, 1, 2, 3, 8, 9])).toBe('1-3, 5, 8-9');
    expect(rangosAuditoria([])).toBe('');
  });

  it('foto del cronograma y de sus asientos (integrosActivoFijoTabsFoto)', () => {
    const f = fotoDepreciacion(
      [
        cuota(1, { estado: 1, depreciacionPeriodo: '1000.50' }),
        cuota(2, { estado: 1, unidades: '12.50', depreciacionPeriodo: '125.00' }),
        cuota(3),
      ],
      [
        {
          cuenta: '516015',
          nombre: 'Depreciación  gasto',
          debito: '1125.50',
          credito: '0',
          lineas: 2,
        },
        { cuenta: '159205', nombre: 'Acumulada', debito: '0', credito: '1125.50', lineas: 2 },
      ],
    );
    expect(Object.fromEntries([...f].map(([k, v]) => [k, v.valor]))).toEqual({
      unidades_2: '12.5 - Depreciación 125',
      cronograma: '3 período(s) del 01/01/2025 al 28/03/2025 - Depreciación total 1.225,50',
      periodos_contabilizados: '1-2',
      depreciacion_contabilizada: '1.125,50',
      asientos: '4 línea(s) - Débito 1.125,50 - Crédito 1.125,50',
      asiento_516015: 'Débito 1.125,50',
      asiento_159205: 'Crédito 1.125,50',
    });
    expect(f.get('asiento_516015')?.etiqueta).toBe(
      'Asiento de depreciación 516015 Depreciación gasto',
    );
  });
});
