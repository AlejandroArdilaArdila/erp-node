import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { type NovedadesPeriodo, NovedadesPorDia } from '../comun/novedades-dia.js';
import { ventanaNocturna } from '../comun/parametros-nomina.service.js';
import {
  clasificarExtraAprobada,
  clasificarHorasManuales,
  type DiaTurno,
  detalleAJson,
  detalleDeJson,
  dominicalesEnJornada,
  excesoConfirmadoPorDia,
  excesoPorDia,
  excesoSemanal,
  type HorasPorTipo,
  normasFijas,
  rangosTurnoTrabajado,
  recargosTurnos,
  repartirExceso,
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

describe('Turnos: exceso semanal de 42 h', () => {
  const semana = [
    turno(5, '2026-12-07', '06:00:00', '18:00:00', '12.00'),
    turno(5, '2026-12-08', '06:00:00', '18:00:00', '12.00'),
    turno(5, '2026-12-09', '06:00:00', '18:00:00', '12.00'),
    turno(5, '2026-12-10', '06:00:00', '18:00:00', '12.00'),
    turno(5, '2026-12-11', '06:00:00', '18:00:00', '12.00', 0, true),
  ];
  const incapacidad = nov({
    incapacidades: [{ idUsuario: 5, inicio: '2026-12-10', fin: '2026-12-11' }],
  });

  it('trabajadas sin novedades ni días sin fichar; con su confirmación (getExcesoSemanal)', () => {
    const r = excesoSemanal(
      [...semana, turno(5, '2026-12-12', '06:00', '18:00', '12', 0)],
      incapacidad,
      true,
      [
        {
          idUsuario: 5,
          semana: '2026-12-07',
          horas: '4.00',
          horasCalculadas: '6.00',
          nota: null,
          usuario: 'Ana Pérez',
          fecha: '2026-12-14 08:00:00',
        },
        // Semana sin turnos: no se muestra
        {
          idUsuario: 5,
          semana: '2026-11-30',
          horas: '1',
          horasCalculadas: '1',
          nota: null,
          usuario: '',
          fecha: null,
        },
      ],
    );
    const s = r.get(5)?.get('2026-12-07');
    expect(r.get(5)?.size).toBe(1);
    expect(s?.semana_fin).toBe('2026-12-13');
    expect(s?.programadas.toString()).toBe('72');
    expect(s?.trabajadas.toString()).toBe('48');
    expect(s?.exceso.toString()).toBe('6');
    expect(s?.diasNoCuentan).toEqual([
      { fecha: '2026-12-10', motivo: 'incapacidad' },
      { fecha: '2026-12-12', motivo: 'sin entrada y salida marcadas' },
    ]);
    expect(s?.dias.map((d) => d.fecha)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-11',
    ]);
    expect(s?.confirmado?.horas.toString()).toBe('4');
    expect(s?.cambio).toBe(false);
  });

  it('se reparte desde el final del último turno, clasificado (_repartirExceso)', () => {
    const s = excesoSemanal(semana, incapacidad, false, []).get(5)!.get('2026-12-07')!;
    const cuatro = repartirExceso(s.dias, Decimal.desdeTexto('4'), festivos, normas);
    expect(JSON.parse(detalleAJson(cuatro))).toEqual([
      { fecha: '2026-12-11', desde: '14:00', hasta: '18:00', horas: 4, tipos: { diurna: 4 } },
    ]);
    const catorce = repartirExceso(s.dias, Decimal.desdeTexto('14'), festivos, normas);
    expect(catorce.map((d) => [d.fecha, d.desde, d.hasta, d.horas.toString()])).toEqual([
      ['2026-12-09', '16:00', '18:00', '2'],
      ['2026-12-11', '06:00', '18:00', '12'],
    ]);
    // Festivo nocturno
    const festivo = repartirExceso(
      [
        {
          fecha: '2026-12-08',
          horas: Decimal.desdeTexto('12'),
          hora_inicio: '18:00',
          hora_fin: '06:00',
        },
      ],
      Decimal.desdeTexto('3'),
      festivos,
      normas,
    );
    expect(festivo[0]).toMatchObject({ desde: '03:00', hasta: '06:00' });
    expect(texto(festivo[0].tipos)).toEqual({ dominicalExtraNocturna: '3' });
  });

  it('exceso confirmado por día: detalle guardado o recalculado si cambiaron los turnos', () => {
    const actual = excesoSemanal(semana, incapacidad, false, []);
    const s = actual.get(5)!.get('2026-12-07')!;
    const detalle = detalleAJson(repartirExceso(s.dias, Decimal.desdeTexto('4'), festivos, normas));
    const guardado = {
      idUsuario: 5,
      semana: '2026-12-07',
      horas: '4.00',
      horasCalculadas: '6.00',
      detalle,
      nota: 'Inventario',
    };
    const igual = excesoConfirmadoPorDia(
      [guardado],
      actual,
      '2026-12-01',
      '2026-12-31',
      festivos,
      normas,
    );
    expect(igual.get(5)).toHaveLength(1);
    expect(igual.get(5)![0]).toMatchObject({
      fecha: '2026-12-11',
      cambio: false,
      nota: 'Inventario',
    });
    expect(excesoPorDia(igual).get('5|2026-12-11')?.diurna?.toString()).toBe('4');

    // Calculado con 8 h y hoy pasa 6: se recalcula con min(4, 6)
    const cambio = excesoConfirmadoPorDia(
      [{ ...guardado, horasCalculadas: '8', detalle: null }],
      actual,
      '2026-12-01',
      '2026-12-31',
      festivos,
      normas,
    );
    expect(cambio.get(5)![0]).toMatchObject({ cambio: true, desde: '14:00' });
    // Fuera del período no se paga
    expect(
      excesoConfirmadoPorDia([guardado], actual, '2026-12-01', '2026-12-10', festivos, normas).size,
    ).toBe(0);
    expect(detalleDeJson('no')).toEqual([]);
  });
});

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
