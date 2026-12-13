import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { type NovedadesPeriodo, NovedadesPorDia } from '../comun/novedades-dia.js';
import { ventanaNocturna } from '../comun/parametros-nomina.service.js';
import { type DiaTurno, type HorasPorTipo, normasFijas } from './recargos.js';
import {
  detalleAJson,
  detalleDeJson,
  excesoConfirmadoPorDia,
  excesoPorDia,
  excesoSemanal,
  repartirExceso,
} from './exceso-semanal.reglas.js';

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
