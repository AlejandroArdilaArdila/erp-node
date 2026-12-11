import type { ConstantesService } from '@erp/domain/configuracion';
import type { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { Festivos } from '../comun/calendario.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { CalculoTurnosService } from './calculo-turnos.service.js';
import type { TurnosRepositorio } from './turnos.repositorio.js';
import type { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';

const sinNovedades = { inasistencias: [], incapacidades: [], vacaciones: [], licencias: [] };

function crear(constantes: Record<string, string> = {}, sobre: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    tablasExistentes: vi.fn(
      async () =>
        new Set(['integrostime_registro', 'integrostime_horas_extra', 'iac_schedule_segment']),
    ),
    festivos: vi.fn(async () => Festivos.desdeJson(['{"2026-12-08":"Inmaculada Concepción"}'])),
    excesosConHoras: vi.fn(async () => []),
    turnosLaborables: vi.fn(async () => [
      {
        idUsuario: 1,
        fecha: '2026-12-07',
        horaInicio: '22:00:00',
        horaFin: '06:00:00',
        horas: '8.00',
        marcas: 2,
        confirmadoSinFichaje: false,
      },
    ]),
    novedadesPeriodo: vi.fn(async () => sinNovedades),
    extraAprobadas: vi.fn(
      async (_e: unknown, _i: unknown, _a: unknown, _b: unknown, conHoras: boolean) =>
        conHoras
          ? [
              {
                idUsuario: 2,
                fecha: '2026-12-07',
                desde: '19:00:00',
                hasta: '23:00:00',
                horas: '4.00',
              },
            ]
          : [],
    ),
    jornadas: vi.fn(
      async () => new Map([[1, { semanaHabil: null, diaDescanso: null, esRotativo: true }]]),
    ),
    diasHorario: vi.fn(async () => new Map()),
    laborablesTurnos: vi.fn(async () => new Map()),
    nombresTurnos: vi.fn(async () => new Map()),
    horasManuales: vi.fn(async () => [
      {
        idUsuario: 2,
        fecha: '2026-12-06',
        manualInicio: '08:00:00',
        manualFin: '12:00:00',
        codigo: 'F',
        esLaborable: false,
        horas: '24.00',
        horaInicio: null,
        horaFin: null,
        diaDescanso: null,
      },
    ]),
    confirmacionesExceso: vi.fn(async () => []),
    ...sobre,
  };
  const valores = { valores: vi.fn(async () => new Map(Object.entries(constantes))) };
  // Las consultas compartidas (festivos, tablas, jornadas, novedades) son de la base común:
  // el mismo fake hace de repositorio de turnos y de base.
  const base = repo as unknown as BaseNominaRepositorio;
  const servicio = new CalculoTurnosService(
    repo as unknown as TurnosRepositorio,
    repo as unknown as TurnosPeriodoRepositorio,
    base,
    new ParametrosNominaService(valores as unknown as ConstantesService, base),
  );
  return { repo, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('CalculoTurnosService', () => {
  it('entorno desde la configuración de nómina y las tablas instaladas', async () => {
    const { servicio } = crear(
      {
        TIPO_NOMINA: '2',
        HORA_NOCTURNA_INICIO: '22',
        HORAS_MES: '230',
        NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE: '1',
        MAIN_MODULE_INTEGROSTIME: '1',
      },
      { tablasExistentes: vi.fn(async () => new Set(['integrostime_registro'])) },
    );
    const e = await servicio.entorno();
    // Normas de la configuración en cualquier fecha (como el PHP), también después del 25/12/2025
    expect(e.normas.nocheEn('2026-12-01')).toEqual({ inicio: '22:00', fin: '06:00' });
    expect(e.normas.jornadaDiariaMinEn('2026-12-01')).toBe(460);
    expect(e.normas.limiteSemanalEn('2026-03-02')).toBe(42);
    expect(e.normas.cortePorDia).toBe(false);
    expect({ ...e, normas: undefined }).toEqual({
      tipoNomina: 2,
      normas: undefined,
      exigirFicho: true,
      exigirConfirmacion: true,
      registro: true,
      horasExtra: false,
      perfilesHorario: false,
    });
    const porOmision = (await crear().servicio.entorno()).normas;
    expect(porOmision.jornadaDiariaMinEn('2026-12-01')).toBe(480);
    expect(porOmision.nocheEn('2026-12-01')).toEqual({ inicio: '21:00', fin: '06:00' });
  });

  it('opciones legales por fecha (todavía no activas por omisión)', async () => {
    const { servicio } = crear({ HORA_NOCTURNA_INICIO: '21', HORAS_MES: '240' });
    servicio.opciones = {
      cortePorDia: true,
      normasLegalesPorFecha: true,
      limiteSemanalPorFecha: true,
    };
    const n = (await servicio.entorno()).normas;
    // Ley 2466: nocturno desde las 19:00 a partir del 25/12/2025
    expect(n.nocheEn('2025-12-24').inicio).toBe('21:00');
    expect(n.nocheEn('2025-12-25').inicio).toBe('19:00');
    // Ley 2101: 44 h hasta el 14/07/2026, 42 h después (horas del mes = jornada × 5)
    expect(n.limiteSemanalEn('2026-07-13')).toBe(44);
    expect(n.limiteSemanalEn('2026-07-20')).toBe(42);
    expect(n.jornadaDiariaMinEn('2026-07-20')).toBe(420);
    expect(n.cortePorDia).toBe(true);
  });

  it('recargos de los rotativos para la liquidación (recargos-rotativos)', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.recargosRotativos({
      fk_users: [1, '2', 'x', 1],
      inicio: '2026-12-01',
      fin: '2026-12-31',
    });
    expect(Object.keys(r)).toEqual(['1', '2']);
    expect(r['1']).toMatchObject({
      nocturna: '8',
      dominical: '0',
      diurna: '0',
      diasSinConfirmar: 0,
      manual: null,
      manualDetalle: [],
    });
    expect(r['1']?.dominicalJornada).toMatchObject({
      defecto: true,
      fuente: 'Empleado rotativo: el domingo hace parte de sus turnos',
    });
    expect(r['2']).toMatchObject({
      nocturna: '0',
      diurna: '2',
      extraNocturna: '2',
      dominicalExtra: '0',
    });
    expect(r['2']?.manual).toMatchObject({ dominical: '4', dominicalExtra: '0' });
    expect(r['2']?.manualDetalle[0]).toMatchObject({
      fecha: '2026-12-06',
      horas: '4',
      tipos: { dominical: '4' },
    });
    expect(repo.turnosLaborables).toHaveBeenCalledWith('db', [1, 2], '2026-12-01', '2026-12-31', {
      conHorario: true,
      conRegistro: true,
    });
    // Las aprobadas para descontar de las manuales llegan hasta el día siguiente
    expect(repo.extraAprobadas).toHaveBeenCalledWith(
      'db',
      [1, 2],
      '2026-12-01',
      '2027-01-01',
      false,
    );
  });

  it('sin integrostime no consulta sus horas extra', async () => {
    const { servicio, repo } = crear({}, { tablasExistentes: vi.fn(async () => new Set()) });
    const r = await servicio.recargosRotativos({
      fk_users: [2],
      inicio: '2026-12-01',
      fin: '2026-12-31',
    });
    expect(r['2']?.diurna).toBe('0');
    expect(repo.extraAprobadas).not.toHaveBeenCalled();
  });

  it('validación: requeridos, fechas y tamaño del rango', async () => {
    const { servicio } = crear();
    expect(
      await error(servicio.recargosRotativos({ inicio: '2026-12-01', fin: '2026-12-31' })),
    ).toEqual({
      status: 400,
      error: 'fk_users, inicio y fin requeridos',
    });
    expect(
      await error(
        servicio.recargosRotativos({ fk_users: [1], inicio: '01/12/2026', fin: '2026-12-31' }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.recargosRotativos({ fk_users: [1], inicio: '2026-01-01', fin: '2027-12-31' }),
      ),
    ).toMatchObject({ status: 400 });
  });

  it('exceso semanal de las semanas completas del rango', async () => {
    const { servicio, repo } = crear();
    await servicio.excesoSemanal([1], '2026-12-02', '2026-12-09');
    expect(repo.turnosLaborables).toHaveBeenCalledWith('db', [1], '2026-11-30', '2026-12-13', {
      conHorario: false,
      conRegistro: true,
    });
    expect(await servicio.excesoSemanal([0], '2026-12-02', '2026-12-09')).toEqual(new Map());
  });
});
