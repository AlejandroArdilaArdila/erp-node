import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { explicarDiaHorasExtra, infoDiaHorasExtra } from './explicar-horas-extra.js';

// Vectores de _heExplicarDia / calcValorHE (nomina2.js, db608bd): salario 2.400.000, 240 h → hora 10.000.
const d = (t: string | number) => Decimal.desdeTexto(String(t));
const FESTIVOS = new Festivos(new Map([['2026-12-08', 'Inmaculada Concepción']]));
const FILA = {
  dominicalJornada: {
    defecto: false,
    fuente: 'Su horario laboral no incluye el domingo',
    dias: { '2026-12-06': false, '2026-12-13': true, '2026-12-08': false },
    motivos: {
      '2026-12-06': 'tiene asignado el turno "F - Descanso", que es de descanso (no laborable)',
      '2026-12-13': 'tiene asignado el turno "M - Mañana", que es laborable',
      '2026-12-08': 'su jornada no incluye los festivos',
    },
  },
};
const explicar = (fecha: string, horas: number, tipo: string | null, pct: number) =>
  explicarDiaHorasExtra({
    fecha,
    horas: d(horas),
    tipo: tipo as never,
    salario: d(2400000),
    horasMes: 240,
    porcentaje: d(pct),
    info: infoDiaHorasExtra(FILA, fecha, FESTIVOS),
  });

describe('Horas extra por días: cómo se paga cada día', () => {
  it('información del día: domingo, festivo, turno y motivo', () => {
    expect(infoDiaHorasExtra(FILA, '2026-12-06', FESTIVOS)).toEqual({
      esDF: true,
      esDomingo: true,
      nombre: 'domingo',
      enJornada: false,
      motivo: 'tiene asignado el turno "F - Descanso", que es de descanso (no laborable)',
      turno: 'F',
    });
    expect(infoDiaHorasExtra(FILA, '2026-12-08', FESTIVOS)).toMatchObject({
      esDF: true,
      nombre: 'festivo',
      enJornada: false,
    });
    expect(infoDiaHorasExtra(FILA, '2026-12-07', FESTIVOS)).toMatchObject({
      esDF: false,
      enJornada: true,
      motivo: '',
    });
    // Sin motivo del día: la fuente en minúscula
    expect(infoDiaHorasExtra(FILA, '2026-12-20', FESTIVOS).motivo).toBe(
      'su horario laboral no incluye el domingo',
    );
  });

  it('domingo de descanso: hora completa + recargo', () => {
    const r = explicar('2026-12-06', 2, 'dominical', 75);
    expect(r?.clase).toBe('des');
    expect(r?.valor?.toString()).toBe('35000');
    expect(r?.corto).toBe('Descanso (turno F) · hora + 75 % · $ 35.000');
    expect(r?.texto).toBe(
      'Dom./Festivo Diurna: el domingo es su día de descanso porque tiene asignado el turno "F - Descanso", que es de descanso (no laborable). Se paga la hora completa más el recargo del 75 %: 2 h × $ 10.000 × 175 % = $ 35.000.',
    );
  });

  it('domingo dentro de su jornada: solo el recargo', () => {
    const r = explicar('2026-12-13', 2, 'dominical', 75);
    expect(r?.clase).toBe('jor');
    expect(r?.valor?.toString()).toBe('15000');
    expect(r?.corto).toBe('En jornada (turno M) · solo 75 % · $ 15.000');
  });

  it('recargo nocturno y extra en día normal', () => {
    expect(explicar('2026-12-07', 3, 'nocturna', 35)?.corto).toBe('Solo recargo 35 % · $ 10.500');
    const extra = explicar('2026-12-07', 2, 'diurna', 25);
    expect(extra?.valor?.toString()).toBe('25000');
    expect(extra?.texto).toBe(
      'Extra Diurna (HED): hora extra, se paga la hora completa más el 25 %: 2 h × $ 10.000 × 125 % = $ 25.000.',
    );
  });

  it('tipo equivocado: columna Dom. en día normal o normal en domingo/festivo', () => {
    expect(explicar('2026-12-07', 2, 'dominicalExtra', 100)).toMatchObject({
      nivel: 'error',
      corto: 'El 7 no es domingo ni festivo',
    });
    expect(explicar('2026-12-08', 2, 'diurna', 25)).toMatchObject({
      nivel: 'error',
      corto: 'El 8 es festivo: usa una columna Dom.',
      texto:
        'El 8 de diciembre es festivo: usa una columna "Dom." (Dom. diurna / Dom. nocturna para horas de su jornada, Dom. extra para horas extra).',
    });
  });

  it('sin tipo no se cuenta; sin horas no hay explicación', () => {
    expect(explicar('2026-12-07', 2, null, 0)).toMatchObject({
      nivel: 'sin_tipo',
      corto: 'Sin tipo: no se cuenta',
    });
    expect(explicar('2026-12-07', 0, 'diurna', 25)).toBeNull();
  });

  it('horas con media hora', () => {
    expect(explicar('2026-12-06', 1.5, 'dominical', 75)?.valor?.toString()).toBe('26250');
  });
});
