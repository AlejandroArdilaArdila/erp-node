import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { type NovedadesPeriodo, NovedadesPorDia } from '../comun/novedades-dia.js';
import { ventanaNocturna } from '../comun/parametros-nomina.service.js';
import {
  clasificarExtraAprobada,
  type DiaTurno,
  dominicalesEnJornada,
  type HorasPorTipo,
  normasFijas,
  rangosTurnoTrabajado,
  recargosTurnos,
} from './recargos.js';

const festivos = Festivos.desdeJson(['{"2026-12-08":"Inmaculada Concepción"}']);
const noche = ventanaNocturna(undefined, '0');
const normas = normasFijas(noche);
const sinNovedades: NovedadesPeriodo = {
  inasistencias: [],
  incapacidades: [],
  vacaciones: [],
  licencias: [],
};
const nov = (n: Partial<NovedadesPeriodo> = {}) =>
  new NovedadesPorDia({ ...sinNovedades, ...n }, '2026-12-01', '2026-12-31');
const texto = (m: HorasPorTipo | Record<string, Decimal> | undefined) =>
  Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.toString()]));

const turno = (
  idUsuario: number,
  fecha: string,
  inicio: string | null,
  fin: string | null,
  horas: string,
  marcas = 2,
  confirmado = false,
): DiaTurno => ({
  idUsuario,
  fecha,
  horaInicio: inicio,
  horaFin: fin,
  horas,
  marcas,
  confirmadoSinFichaje: confirmado,
});

describe('Turnos: novedades por día (getPeriodDayBreakdown)', () => {
  it('prioridad: licencia > vacaciones > incapacidad > inasistencia, recortado al período', () => {
    const n = nov({
      inasistencias: [
        {
          idUsuario: 1,
          inicio: '2026-11-28',
          fin: '2026-12-04',
          remunerado: true,
          suspendido: false,
        },
      ],
      incapacidades: [{ idUsuario: 1, inicio: '2026-12-03', fin: '2026-12-04' }],
      vacaciones: [{ idUsuario: 1, inicio: '2026-12-02', fin: '2026-12-02', trabajadas: true }],
      licencias: [{ idUsuario: 1, inicio: '2026-12-01', fin: '2026-12-02' }],
    });
    expect(n.novedad(1, '2026-12-01')).toBe('licencia');
    expect(n.novedad(1, '2026-12-02')).toBe('vacaciones_trabajadas');
    expect(n.noTrabajado(1, '2026-12-02')).toBe(false);
    expect(n.novedad(1, '2026-12-03')).toBe('incapacidad');
    // El día de regreso no es novedad
    expect(n.novedad(1, '2026-12-04')).toBeNull();
    expect(n.novedad(1, '2026-11-30')).toBeNull();
  });

  it('inasistencia remunerada suspendida no es permiso', () => {
    const n = nov({
      inasistencias: [
        {
          idUsuario: 2,
          inicio: '2026-12-05',
          fin: '2026-12-06',
          remunerado: true,
          suspendido: true,
        },
      ],
    });
    expect(n.novedad(2, '2026-12-05')).toBe('inasistencia');
  });
});

describe('Turnos: recargo del turno normal (getRecargosRotativo)', () => {
  it('nocturno en día normal, dominical y dominical nocturno en domingo o festivo', () => {
    const r = recargosTurnos(
      [
        turno(1, '2026-12-07', '22:00:00', '06:00:00', '8.00'),
        turno(2, '2026-12-06', '06:00:00', '18:00:00', '12.00'),
        turno(2, '2026-12-08', '18:00:00', '06:00:00', '12.00'),
      ],
      {
        exigirFicho: false,
        exigirConfirmacion: false,
        normas,
        festivos,
        novedades: nov(),
        exceso: new Map(),
      },
    );
    expect(texto(r.get(1) as never)).toMatchObject({ nocturna: '8', dominical: '0' });
    expect(texto(r.get(2) as never)).toMatchObject({
      nocturna: '0',
      dominical: '15',
      dominicalNocturna: '9',
    });
  });

  it('fichaje, confirmación sin fichaje, novedades y exceso semanal', () => {
    const r = recargosTurnos(
      [
        turno(1, '2026-12-07', '22:00', '06:00', '8'),
        turno(1, '2026-12-14', '22:00', '06:00', '8', 0),
        // Corrige Dolibarr: confirmado a mano también paga su recargo
        turno(1, '2026-12-21', '22:00', '06:00', '8', 1, true),
        turno(3, '2026-12-07', '22:00', '06:00', '8'),
        turno(3, '2026-12-09', '22:00', '06:00', '8'),
      ],
      {
        exigirFicho: true,
        exigirConfirmacion: true,
        normas,
        festivos,
        novedades: nov({
          vacaciones: [
            { idUsuario: 3, inicio: '2026-12-09', fin: '2026-12-09', trabajadas: false },
          ],
        }),
        exceso: new Map([['3|2026-12-07', { extraNocturna: Decimal.desdeTexto('2') }]]),
      },
    );
    expect(r.get(1)?.nocturna.toString()).toBe('16');
    expect(r.get(1)?.diasSinConfirmar).toBe(1);
    expect(r.get(3)?.nocturna.toString()).toBe('6');
    expect(r.get(3)?.diasSinConfirmar).toBe(0);
  });
});

describe('Turnos: horas extra aprobadas (getExtraAprobadaClasificada)', () => {
  it('diurna/nocturna en proporción al rango, dominical en domingo', () => {
    const r = clasificarExtraAprobada(
      [
        { idUsuario: 1, fecha: '2026-12-07', desde: '19:00:00', hasta: '23:00:00', horas: '4.00' },
        { idUsuario: 1, fecha: '2026-12-06', desde: '20:00:00', hasta: '22:00:00', horas: '1.50' },
      ],
      festivos,
      normas,
    );
    expect(texto(r.get(1))).toEqual({
      diurna: '2',
      extraNocturna: '2',
      dominicalExtra: '0.75',
      dominicalExtraNocturna: '0.75',
    });
  });
});

describe('Turnos: hora aprobada dentro del turno (doble pago)', () => {
  // Corrige Dolibarr: lo aprobado dentro del turno trabajado ya lo paga el salario y el recargo
  it('solo se paga como extra lo que queda fuera del turno, en proporción', () => {
    const turnos = [turno(1, '2026-12-07', '06:00:00', '14:00:00', '8.00')];
    const rangos = rangosTurnoTrabajado(turnos, { exigirFicho: false, novedades: nov() });
    const r = clasificarExtraAprobada(
      [
        // 13:00–16:00 aprobadas 3 h: la 13:00–14:00 es del turno → 2 h extra
        { idUsuario: 1, fecha: '2026-12-07', desde: '13:00', hasta: '16:00', horas: '3' },
        // Toda dentro del turno: no se paga como extra
        { idUsuario: 1, fecha: '2026-12-07', desde: '07:00', hasta: '08:00', horas: '1' },
      ],
      festivos,
      normas,
      rangos,
    );
    expect(texto(r.get(1))).toEqual({
      diurna: '2',
      extraNocturna: '0',
      dominicalExtra: '0',
      dominicalExtraNocturna: '0',
    });
  });

  it('un turno con novedad (no trabajado) no descuenta nada', () => {
    const turnos = [turno(1, '2026-12-07', '06:00:00', '14:00:00', '8.00')];
    const conIncapacidad = nov({
      incapacidades: [{ idUsuario: 1, inicio: '2026-12-07', fin: '2026-12-08' }],
    });
    const rangos = rangosTurnoTrabajado(turnos, { exigirFicho: false, novedades: conIncapacidad });
    const r = clasificarExtraAprobada(
      [{ idUsuario: 1, fecha: '2026-12-07', desde: '13:00', hasta: '16:00', horas: '3' }],
      festivos,
      normas,
      rangos,
    );
    expect(r.get(1)?.diurna?.toString()).toBe('3');
  });
});

describe('Turnos: opción de partir en la medianoche (no activa por omisión)', () => {
  // Sábado 2026-12-05 de 22:00 a 06:00: lo del domingo es dominical solo con cortePorDia
  const sabado = [turno(1, '2026-12-05', '22:00:00', '06:00:00', '8.00')];
  const ctx = (cortePorDia: boolean) => ({
    exigirFicho: false,
    exigirConfirmacion: false,
    normas: { ...normas, cortePorDia },
    festivos,
    novedades: nov(),
    exceso: new Map(),
  });
  it('por omisión todo toma la fecha de la celda (como el PHP)', () => {
    const r = recargosTurnos(sabado, ctx(false)).get(1);
    expect(r?.nocturna.toString()).toBe('8');
    expect(r?.dominicalNocturna.toString()).toBe('0');
  });
  it('con cortePorDia lo de después de las 00:00 del domingo es dominical nocturno', () => {
    const r = recargosTurnos(sabado, ctx(true)).get(1);
    expect(r?.nocturna.toString()).toBe('2');
    expect(r?.dominicalNocturna.toString()).toBe('6');
  });
});

describe('Turnos: domingos en la jornada (getDominicalesEnJornada)', () => {
  it('horario laboral, rotativo, semana hábil', () => {
    const r = dominicalesEnJornada(
      [1, 2, 3, 4, 5],
      new Map([
        [1, { semanaHabil: 2, diaDescanso: null, esRotativo: false }],
        [2, { semanaHabil: null, diaDescanso: null, esRotativo: true }],
        [3, { semanaHabil: 3, diaDescanso: 0, esRotativo: false }],
        [4, { semanaHabil: 4, diaDescanso: null, esRotativo: false }],
      ]),
      new Map([[1, new Set([1, 2, 3])]]),
      new Map([[2, new Map([['2026-12-06', true]])]]),
      ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'],
      festivos,
    );
    expect(r.get(1)).toEqual({
      defecto: false,
      fuente: 'Su horario laboral no incluye el domingo',
      dias: { '2026-12-06': false, '2026-12-08': false },
      motivos: {
        '2026-12-06': 'su horario laboral no incluye el domingo',
        '2026-12-08': 'su jornada no incluye los festivos',
      },
    });
    expect(r.get(2)).toMatchObject({
      defecto: true,
      dias: { '2026-12-06': true, '2026-12-08': false },
      motivos: {
        '2026-12-06': 'tiene asignado el turno , que es laborable',
        '2026-12-08': 'su jornada no incluye los festivos',
      },
    });
    expect(r.get(3)?.fuente).toBe('Jornada de lunes a domingo con descanso el domingo');
    expect(r.get(4)?.dias).toEqual({ '2026-12-06': true, '2026-12-08': true });
    expect(r.get(5)?.fuente).toBe('Jornada de lunes a sábado: el domingo es su descanso');
  });

  it('motivo de cada día con el turno asignado (nombre del turno)', () => {
    const r = dominicalesEnJornada(
      [2, 6],
      new Map([
        [2, { semanaHabil: null, diaDescanso: null, esRotativo: true }],
        [6, { semanaHabil: null, diaDescanso: null, esRotativo: true }],
      ]),
      new Map(),
      new Map([[2, new Map([['2026-12-06', false]])]]),
      ['2026-12-06', '2026-12-08'],
      festivos,
      new Map([[2, new Map([['2026-12-06', 'F - Descanso']])]]),
    );
    expect(r.get(2)?.motivos).toEqual({
      '2026-12-06': 'tiene asignado el turno "F - Descanso", que es de descanso (no laborable)',
      '2026-12-08': 'su jornada no incluye los festivos',
    });
    expect(r.get(6)?.motivos['2026-12-06']).toBe(
      'es rotativo y ese día no tiene turno asignado; se toma como parte de su jornada',
    );
  });
});
