import { describe, expect, it } from 'vitest';
import { diasPeriodo, type MarcaTiempo, resumenDiario, resumenMensual } from './calculo-tiempo.js';

const m = (tipo: number, fechaHora: string, idUsuario = 7): MarcaTiempo => ({
  idUsuario,
  tipo,
  fechaHora,
});

describe('resumenDiario', () => {
  it('resta el almuerzo y redondea a dos decimales', () => {
    const [d] = resumenDiario([
      m(1, '2026-03-02 07:58:00'),
      m(2, '2026-03-02 12:00:00'),
      m(3, '2026-03-02 13:10:00'),
      m(4, '2026-03-02 17:05:00'),
    ]);
    expect(d).toMatchObject({ completo: true, minutosAlmuerzo: 70, horasNetas: 7.95 });
  });

  it('de cada tipo vale la última marca del día', () => {
    const [d] = resumenDiario([
      m(1, '2026-03-02 08:00:00'),
      m(4, '2026-03-02 12:00:00'),
      m(4, '2026-03-02 16:00:00'),
    ]);
    expect(d?.salida).toBe('2026-03-02 16:00:00');
    expect(d?.horasNetas).toBe(8);
  });

  it('sin salida o con salida anterior a la entrada: incompleto y sin horas', () => {
    const dias = resumenDiario([
      m(1, '2026-03-02 08:00:00'),
      m(4, '2026-03-03 06:00:00'),
      m(1, '2026-03-03 22:00:00'),
    ]);
    expect(dias.map((d) => [d.fecha, d.completo, d.horasNetas])).toEqual([
      ['2026-03-02', false, 0],
      ['2026-03-03', false, 0],
    ]);
  });

  it('separa empleados y un día solo con break cuenta como día sin horas', () => {
    const dias = resumenDiario([m(5, '2026-03-02 10:00:00'), m(1, '2026-03-02 08:00:00', 8)]);
    expect(dias.map((d) => [d.idUsuario, d.completo])).toEqual([
      [7, false],
      [8, false],
    ]);
  });
});

describe('resumenMensual', () => {
  it('porcentaje sobre las semanas del período', () => {
    const dias = resumenDiario([
      m(1, '2026-02-02 08:00:00'),
      m(4, '2026-02-02 18:00:00'),
      m(1, '2026-02-03 08:00:00', 9),
    ]);
    expect(diasPeriodo('2026-02-01', '2026-02-28')).toBe(28);
    const r = resumenMensual(dias, new Map([[7, 5]]), '2026-02-01', '2026-02-28');
    // 10 h de 5 h/semana × 4 semanas
    expect(r).toEqual([
      { idUsuario: 7, dias: 1, horasNetas: 10, horasSemana: 5, porcentaje: 50 },
      { idUsuario: 9, dias: 1, horasNetas: 0, horasSemana: 0, porcentaje: null },
    ]);
  });
});
