import { Decimal } from '@erp/shared';
import {
  type Calendario,
  CATEGORIAS,
  CATEGORIAS_EXTRA,
  DEFINICIONES,
  categoriaDe,
  clasificarRango,
  consolidar,
  type ContextoConsolidacion,
  diaSemana,
  factor,
  horasDeSegmentos,
  horasPorCategoria,
  horasMesLegales,
  jornadaSemanalLegal,
  normasEn,
  partidasValorables,
  porcentajesLegales,
  type RangoFuente,
  valorar,
  valorarPartidas,
} from './index.js';

const d = (v: string) => Decimal.desdeTexto(v);
const txt = (v: Decimal) => v.toString();

// 2026-12-08 (martes) es festivo: Inmaculada Concepción
const calendario: Calendario = { esFestivo: (f) => f === '2026-12-08' };
const ctx = (extra: Partial<ContextoConsolidacion> = {}): ContextoConsolidacion => ({
  calendario,
  nocheEn: (f) => normasEn(f).noche,
  topeExtraDiario: 2,
  topeExtraSemanal: 12,
  ...extra,
});

/** Horas por categoría de unos segmentos (null = ordinaria diurna). */
const resumen = (segs: ReturnType<typeof clasificarRango>) =>
  horasDeSegmentos(segs).map((h) => `${h.fecha} ${h.categoria ?? 'ordinaria'} ${txt(h.horas)}`);

describe('Vocabulario', () => {
  it('7 categorías con columnas únicas de llx_nomina_liquidador y códigos DIAN', () => {
    expect(CATEGORIAS).toHaveLength(7);
    const columnas = CATEGORIAS.flatMap((c) => [
      DEFINICIONES[c].columnaHoras,
      DEFINICIONES[c].columnaValor,
    ]);
    expect(new Set(columnas).size).toBe(14);
    expect(DEFINICIONES.dominical.codigoDian).toBe('HRDDF');
    expect(CATEGORIAS_EXTRA).toEqual([
      'diurna',
      'extraNocturna',
      'dominicalExtra',
      'dominicalExtraNocturna',
    ]);
  });
});

describe('Normas por fecha', () => {
  it('recargo dominical gradual de la Ley 2466 de 2025 y sus combinaciones', () => {
    expect(txt(porcentajesLegales('2025-06-30').dominical)).toBe('75');
    expect(txt(porcentajesLegales('2025-07-01').dominical)).toBe('80');
    const p = porcentajesLegales('2026-07-01');
    expect(
      [p.dominical, p.dominicalNocturna, p.dominicalExtra, p.dominicalExtraNocturna].map(txt),
    ).toEqual(['90', '125', '115', '165']);
    expect(txt(porcentajesLegales('2027-07-01').dominicalExtraNocturna)).toBe('175');
    expect([p.diurna, p.extraNocturna, p.nocturna].map(txt)).toEqual(['25', '75', '35']);
  });

  it('jornada nocturna desde las 19:00 el 25/12/2025 y jornada semanal de la Ley 2101', () => {
    expect(normasEn('2025-12-24').noche).toEqual({ inicio: '21:00', fin: '06:00' });
    expect(normasEn('2025-12-25').noche).toEqual({ inicio: '19:00', fin: '06:00' });
    expect(jornadaSemanalLegal('2023-07-14')).toBe(48);
    expect(jornadaSemanalLegal('2024-07-15')).toBe(46);
    expect(jornadaSemanalLegal('2026-07-14')).toBe(44);
    expect(jornadaSemanalLegal('2026-07-15')).toBe(42);
    expect(horasMesLegales('2026-07-14')).toBe(220);
    expect(horasMesLegales('2026-12-01')).toBe(210);
  });

  it('la configuración gana y avisa cuando no coincide con la ley', () => {
    const n = normasEn('2026-12-01', {
      porcentajes: { dominical: d('75') },
      horaNocturnaInicio: 21,
      horaNocturnaFin: 6,
      horasMes: 240,
    });
    expect(txt(n.porcentajes.dominical)).toBe('75');
    expect(txt(n.porcentajes.dominicalNocturna)).toBe('125'); // no configurado: ley
    expect(n.noche.inicio).toBe('21:00');
    expect(n.horasMes).toBe(240);
    expect(n.advertencias).toHaveLength(3);
    expect(n.advertencias[0]).toContain('HEDFREGULAR');
    // Sin configuración no hay advertencias
    expect(normasEn('2026-12-01').advertencias).toEqual([]);
    // Valores vacíos o 0 de Dolibarr cuentan como no puestos
    expect(normasEn('2026-12-01', { horasMes: 0, horaNocturnaInicio: null }).horasMes).toBe(210);
  });
});

describe('Clasificación de un rango trabajado', () => {
  it('categoría según modo, noche y día', () => {
    expect(categoriaDe('ordinaria', false, false)).toBeNull();
    expect(categoriaDe('ordinaria', true, false)).toBe('nocturna');
    expect(categoriaDe('ordinaria', false, true)).toBe('dominical');
    expect(categoriaDe('suplementaria', true, true)).toBe('dominicalExtraNocturna');
    expect(categoriaDe('descanso', true, true)).toBe('dominicalNocturna');
  });

  it('extra en día hábil: parte por minutos, no por la hora de inicio (Corrige autoTipoHE)', () => {
    const r = { fecha: '2026-12-09', desde: '17:00', hasta: '21:00' };
    expect(resumen(clasificarRango(r, 'suplementaria', ctx()))).toEqual([
      '2026-12-09 diurna 2',
      '2026-12-09 extraNocturna 2',
    ]);
    // Con la ventana vieja (21:00) configurada, todo es diurno
    const viejo = ctx({ nocheEn: () => ({ inicio: '21:00', fin: '06:00' }) });
    expect(resumen(clasificarRango(r, 'suplementaria', viejo))).toEqual(['2026-12-09 diurna 4']);
  });

  it('cruza la medianoche hacia el domingo: lo de después de las 00:00 es dominical', () => {
    const r = { fecha: '2026-12-12', desde: '22:00', hasta: '02:00' };
    expect(diaSemana('2026-12-13')).toBe(0);
    expect(resumen(clasificarRango(r, 'suplementaria', ctx()))).toEqual([
      '2026-12-12 extraNocturna 2',
      '2026-12-13 dominicalExtraNocturna 2',
    ]);
    // Como el PHP (todo con la fecha de la celda)
    expect(resumen(clasificarRango(r, 'suplementaria', ctx({ cortePorDia: false })))).toEqual([
      '2026-12-12 extraNocturna 4',
    ]);
  });

  it('turno ordinario: domingo, festivo y día hábil', () => {
    const turno = (fecha: string) => ({ fecha, desde: '14:00', hasta: '22:00' });
    expect(resumen(clasificarRango(turno('2026-12-13'), 'ordinaria', ctx()))).toEqual([
      '2026-12-13 dominical 5',
      '2026-12-13 dominicalNocturna 3',
    ]);
    expect(resumen(clasificarRango(turno('2026-12-08'), 'ordinaria', ctx()))).toEqual([
      '2026-12-08 dominical 5',
      '2026-12-08 dominicalNocturna 3',
    ]);
    expect(resumen(clasificarRango(turno('2026-12-09'), 'ordinaria', ctx()))).toEqual([
      '2026-12-09 ordinaria 5',
      '2026-12-09 nocturna 3',
    ]);
  });

  it('descanso pactado trabajado: jornada diaria como dominical y lo demás extra dominical', () => {
    // Miércoles pactado como descanso, 06:00 a 17:00, jornada diaria 7 h
    const segs = clasificarRango(
      { fecha: '2026-12-09', desde: '06:00', hasta: '17:00' },
      'suplementaria',
      ctx(),
      { iniciales: { modo: 'descanso', minutos: 420 }, diaDescanso: true },
    );
    expect(resumen(segs)).toEqual(['2026-12-09 dominical 7', '2026-12-09 dominicalExtra 4']);
    expect(segs.map((s) => s.modo)).toEqual(['descanso', 'suplementaria']);
  });

  it('horas pagadas menores al rango: reparto proporcional, la parte diurna lleva el resto', () => {
    // Miércoles 18:00 a jueves 03:00 (9 h de rango) que paga 8 h
    const segs = clasificarRango(
      { fecha: '2026-12-09', desde: '18:00', hasta: '03:00' },
      'ordinaria',
      ctx(),
    );
    const h = horasDeSegmentos(segs, d('8'));
    expect(h.map((x) => `${x.categoria ?? 'ordinaria'} ${txt(x.horas)}`)).toEqual([
      'ordinaria 0.89',
      'nocturna 4.44',
      'nocturna 2.67',
    ]);
  });
});

describe('Valoración', () => {
  const salario = d('2100000'); // valor hora 10.000 con 210 h

  it('factor: recargo solo %, extra hora + %, dominical según la jornada', () => {
    expect(txt(factor('nocturna', d('35'), false))).toBe('0.35');
    expect(txt(factor('diurna', d('25'), true))).toBe('1.25');
    expect(txt(factor('dominical', d('90'), true))).toBe('0.9');
    expect(txt(factor('dominical', d('90'), false))).toBe('1.9');
  });

  it('valores de cada categoría', () => {
    const v = (
      categoria: Parameters<typeof valorar>[0]['categoria'],
      horas: string,
      pct: string,
      dentro = false,
    ) =>
      txt(
        valorar(
          { categoria, horas: d(horas), porcentaje: d(pct), dentroDeJornada: dentro },
          salario,
          210,
        ),
      );
    expect(v('diurna', '2', '25')).toBe('25000');
    expect(v('nocturna', '3', '35')).toBe('10500');
    expect(v('dominical', '4', '90', true)).toBe('36000');
    expect(v('dominical', '4', '90', false)).toBe('76000');
    expect(v('dominicalExtraNocturna', '1', '165')).toBe('26500');
  });

  it('un solo redondeo por categoría, y porcentajes distintos dentro del período', () => {
    // SMMLV 2025 con 220 h: valor hora 6.470,45...; 3 partidas de 1 h nocturna
    const partidas = [1, 2, 3].map(() => ({
      categoria: 'nocturna' as const,
      horas: d('1'),
      porcentaje: d('35'),
      dentroDeJornada: false,
    }));
    const r = valorarPartidas(partidas, d('1423500'), 220);
    expect(txt(r.categorias.nocturna.valor)).toBe('6794'); // redondeando cada una: 6.795
    const mixto = valorarPartidas(
      [
        { categoria: 'dominical', horas: d('2'), porcentaje: d('80'), dentroDeJornada: true },
        { categoria: 'dominical', horas: d('2'), porcentaje: d('90'), dentroDeJornada: true },
      ],
      salario,
      210,
    );
    expect(txt(mixto.categorias.dominical.valor)).toBe('34000');
    expect(txt(mixto.categorias.dominical.horas)).toBe('4');
    expect(txt(mixto.total)).toBe('34000');
    expect(txt(mixto.valorHora)).toBe('10000');
  });
});

describe('Consolidación de fuentes', () => {
  const fuente = (
    f: Partial<RangoFuente> & Pick<RangoFuente, 'origen' | 'modo' | 'fecha' | 'desde' | 'hasta'>,
  ) => f;
  const porCategoria = (r: ReturnType<typeof consolidar>) =>
    Object.fromEntries(
      Object.entries(r.horas)
        .filter(([, h]) => h.mayorQue(Decimal.CERO))
        .map(([c, h]) => [c, txt(h)]),
    );

  it('el exceso semanal reemplaza la última hora del turno', () => {
    const r = consolidar(
      [
        fuente({
          origen: 'turno',
          modo: 'ordinaria',
          fecha: '2026-12-12',
          desde: '14:00',
          hasta: '22:00',
          horasPagadas: d('8'),
        }),
        fuente({
          origen: 'exceso',
          modo: 'suplementaria',
          fecha: '2026-12-12',
          desde: '21:00',
          hasta: '22:00',
        }),
      ],
      [],
      ctx(),
    );
    expect(porCategoria(r)).toEqual({ nocturna: '2', extraNocturna: '1' });
    expect(r.descartados).toEqual([
      { origen: 'turno', fecha: '2026-12-12', minutos: 60, cubiertoPor: 'exceso' },
    ]);
  });

  it('la hora extra aprobada gana a las horas manuales; el turno gana a la aprobada', () => {
    const r = consolidar(
      [
        fuente({
          origen: 'manual',
          modo: 'suplementaria',
          fecha: '2026-12-09',
          desde: '18:00',
          hasta: '20:00',
          referencia: 7,
        }),
        fuente({
          origen: 'aprobada',
          modo: 'suplementaria',
          fecha: '2026-12-09',
          desde: '16:00',
          hasta: '19:00',
          referencia: 3,
        }),
        fuente({
          origen: 'turno',
          modo: 'ordinaria',
          fecha: '2026-12-09',
          desde: '08:00',
          hasta: '17:00',
        }),
      ],
      [],
      ctx(),
    );
    // aprobada 17-19 (la hora 16-17 era del turno), manual solo 19-20
    expect(porCategoria(r)).toEqual({ diurna: '2', extraNocturna: '1' });
    expect(r.descartados).toEqual([
      { origen: 'aprobada', referencia: 3, fecha: '2026-12-09', minutos: 60, cubiertoPor: 'turno' },
      {
        origen: 'manual',
        referencia: 7,
        fecha: '2026-12-09',
        minutos: 60,
        cubiertoPor: 'aprobada',
      },
    ]);
  });

  it('domingo de descanso trabajado: hora + recargo, y aviso del tope diario', () => {
    const r = consolidar(
      [
        fuente({
          origen: 'manual',
          modo: 'suplementaria',
          fecha: '2026-12-13',
          desde: '06:00',
          hasta: '17:00',
          iniciales: { modo: 'descanso', minutos: 420 },
          diaDescanso: true,
        }),
      ],
      [],
      ctx(),
    );
    expect(porCategoria(r)).toEqual({ dominical: '7', dominicalExtra: '4' });
    expect(r.partidas.find((p) => p.categoria === 'dominical')?.dentroDeJornada).toBe(false);
    expect(r.excesosTope).toEqual([{ tipo: 'dia', clave: '2026-12-13', horas: d('4'), tope: 2 }]);
    // Semana del lunes 7: el domingo 13 pertenece a ella
    expect(r.advertencias[0]).toContain('2026-12-13');
  });

  it('el domingo del turno del rotativo paga solo el recargo', () => {
    const r = consolidar(
      [
        fuente({
          origen: 'turno',
          modo: 'ordinaria',
          fecha: '2026-12-13',
          desde: '06:00',
          hasta: '14:00',
        }),
      ],
      [],
      ctx(),
    );
    expect(r.partidas).toEqual([
      {
        origen: 'turno',
        fecha: '2026-12-13',
        categoria: 'dominical',
        horas: d('8'),
        dentroDeJornada: true,
      },
    ]);
  });

  it('ajustes de nómina: reemplazar y sumar dejan advertencia', () => {
    const rangos = [
      fuente({
        origen: 'aprobada',
        modo: 'suplementaria',
        fecha: '2026-12-09',
        desde: '17:00',
        hasta: '19:00',
      }),
    ];
    const reemplazo = consolidar(
      rangos,
      [{ categoria: 'diurna', horas: d('3'), modo: 'reemplazar', motivo: 'acta de cierre' }],
      ctx(),
    );
    expect(porCategoria(reemplazo)).toEqual({ diurna: '3' });
    expect(reemplazo.advertencias[0]).toContain(
      'reemplazó 2 h automáticas por 3 h (acta de cierre)',
    );
    const suma = consolidar(rangos, [{ categoria: 'diurna', horas: d('1'), modo: 'sumar' }], ctx());
    expect(porCategoria(suma)).toEqual({ diurna: '3' });
    expect(suma.advertencias[0]).toContain('revise que no sean las mismas');
    // Reemplazar por 0 quita las automáticas
    const cero = consolidar(
      rangos,
      [{ categoria: 'diurna', horas: d('0'), modo: 'reemplazar' }],
      ctx(),
    );
    expect(porCategoria(cero)).toEqual({});
  });

  it('tope semanal de 12 h extra', () => {
    const dias = ['2026-12-07', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
    const r = consolidar(
      dias.map((fecha) =>
        fuente({
          origen: 'aprobada',
          modo: 'suplementaria',
          fecha,
          desde: '06:00',
          hasta: '08:00',
        }),
      ),
      [{ categoria: 'diurna', horas: d('3'), modo: 'sumar', fecha: '2026-12-11' }],
      ctx(),
    );
    // 5 días × 2 h + 3 h digitadas = 13 h; el viernes 11 suma 5 h
    expect(r.excesosTope.map((e) => `${e.tipo} ${e.clave} ${txt(e.horas)}`)).toEqual([
      'dia 2026-12-11 5',
      'semana 2026-12-07 13',
    ]);
  });

  it('de punta a punta: cambio del recargo dominical a mitad del período', () => {
    // Domingos 28/06/2026 (80 %) y 05/07/2026 (90 %), 4 h de turno cada uno
    const r = consolidar(
      ['2026-06-28', '2026-07-05'].map((fecha) =>
        fuente({ origen: 'turno', modo: 'ordinaria', fecha, desde: '08:00', hasta: '12:00' }),
      ),
      [],
      ctx(),
    );
    const partidas = partidasValorables(r.partidas, (f) => normasEn(f).porcentajes, '2026-07-15');
    expect(partidas.map((p) => txt(p.porcentaje))).toEqual(['80', '90']);
    // valor hora 10.000: 4 × 0,8 × 10.000 + 4 × 0,9 × 10.000
    expect(txt(valorarPartidas(partidas, d('2100000'), 210).categorias.dominical.valor)).toBe(
      '68000',
    );
  });
});

describe('horasPorCategoria: cada categoría se redondea una vez', () => {
  it('un turno con dos partes nocturnas reparte como el partirNoche del PHP', () => {
    // 04:00–23:00 un martes no festivo con noche 21–6: 2 h + 2 h nocturnas de 19 h de rango, paga 17 h
    const segs = clasificarRango(
      { fecha: '2026-12-01', desde: '04:00', hasta: '23:00' },
      'ordinaria',
      { calendario, nocheEn: () => ({ inicio: '21:00', fin: '06:00' }), cortePorDia: false },
    );
    const h = horasPorCategoria(segs, d('17'));
    const noct = h.filter((x) => x.categoria === 'nocturna');
    expect(noct).toHaveLength(1);
    // round(17 × 240 / 1140, 2) = 3.58 (por separado daba 1.79 + 1.79, igual aquí pero no siempre)
    expect(txt(noct[0].horas)).toBe('3.58');
    const total = h.reduce((t, x) => t.sumar(x.horas), Decimal.CERO);
    expect(txt(total)).toBe('17');
  });
});
