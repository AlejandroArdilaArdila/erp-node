import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { ventanaNocturna } from '../comun/parametros-nomina.service.js';
import { type HorasPorTipo, normasFijas } from './recargos.js';
import { clasificarHorasManuales } from './horas-manuales.reglas.js';

const festivos = Festivos.desdeJson(['{"2026-12-08":"Inmaculada Concepción"}']);

const noche = ventanaNocturna(undefined, '0');

const normas = normasFijas(noche);

const texto = (m: HorasPorTipo | Record<string, Decimal> | undefined) =>
  Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.toString()]));

describe('Turnos: horas manuales (getHorasManualesClasificadas)', () => {
  const manual = (
    idUsuario: number,
    fecha: string,
    desde: string,
    hasta: string,
    codigo: string,
    laborable: boolean,
    horas = '24.00',
    turnoIni: string | null = null,
    turnoFin: string | null = null,
    diaDescanso: number | null = null,
  ) => ({
    idUsuario,
    fecha,
    manualInicio: desde,
    manualFin: hasta,
    codigo,
    esLaborable: laborable,
    horas,
    horaInicio: turnoIni,
    horaFin: turnoFin,
    diaDescanso,
  });

  it('descanso en domingo, turno laborable con extra aprobada, descanso no pactado y pactado', () => {
    const r = clasificarHorasManuales(
      [
        manual(1, '2026-12-06', '08:00:00', '18:00:00', 'F', false),
        manual(1, '2026-12-07', '12:00:00', '20:00:00', 'M', true, '8.00', '06:00:00', '14:00:00'),
        manual(2, '2026-12-09', '20:00:00', '23:00:00', 'D', false),
        manual(2, '2026-12-10', '22:00:00', '02:00:00', 'D', false, '24', null, null, 4),
        manual(3, '2026-12-01', '08:00:00', '14:00:00', 'S', true, '4.00'),
      ],
      [{ idUsuario: 1, fecha: '2026-12-07', desde: '18:00:00', hasta: '20:00:00' }],
      new Map(),
      { festivos, normas },
    );
    const uno = r.get(1)!;
    expect(texto(uno.horas)).toMatchObject({ dominical: '8', dominicalExtra: '2', diurna: '4' });
    expect(uno.cubiertasPorExtra.toString()).toBe('2');
    expect(uno.detalle[0]).toMatchObject({ fecha: '2026-12-06', desde: '08:00', hasta: '18:00' });
    expect(uno.detalle[0].horas.toString()).toBe('10');
    expect(uno.detalle[1].notas).toEqual([
      '2 h ya se pagan como hora extra aprobada',
      'las horas dentro del turno (06:00–14:00) ya las paga el salario',
    ]);
    expect(texto(r.get(2)!.horas)).toMatchObject({
      diurna: '1',
      extraNocturna: '2',
      dominicalNocturna: '4',
    });
    expect(r.get(2)!.detalle[0].notas[0]).toContain('trabajo suplementario');
    expect(texto(r.get(3)!.horas)).toMatchObject({ diurna: '2' });
    expect(r.get(3)!.detalle[0].notas).toEqual(['las primeras 4 h son la jornada del turno']);
  });

  it('suma el exceso semanal confirmado con sus notas', () => {
    const r = clasificarHorasManuales(
      [],
      [],
      new Map([
        [
          5,
          [
            {
              fecha: '2026-12-11',
              desde: '14:00',
              hasta: '18:00',
              horas: Decimal.desdeTexto('4'),
              tipos: { diurna: Decimal.desdeTexto('4') },
              semana_inicio: '2026-12-07',
              nota: 'Inventario',
              cambio: true,
            },
          ],
        ],
      ]),
      { festivos, normas },
    );
    expect(r.get(5)!.horas.diurna.toString()).toBe('4');
    expect(r.get(5)!.detalle[0]).toMatchObject({ codigo: 'Exceso semanal' });
    expect(r.get(5)!.detalle[0].notas).toEqual([
      'semana del 07/12: pasó de 42 h, confirmado en Turnos',
      'los turnos cambiaron después de confirmar: se pagan solo las horas que hoy pasan de 42 h; vuelve a confirmar en Turnos',
      'Inventario',
    ]);
    expect(clasificarHorasManuales([], [], new Map(), { festivos, normas }).size).toBe(0);
  });
});
