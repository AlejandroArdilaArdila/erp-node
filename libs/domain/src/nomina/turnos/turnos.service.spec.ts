import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { CalculoTurnosService, EntornoTurnos } from './calculo-turnos.service.js';
import { Festivos } from '../comun/calendario.js';
import { NovedadesPorDia } from '../comun/novedades-dia.js';
import { normasFijas } from './recargos.js';
import { excesoSemanal } from './exceso-semanal.reglas.js';
import type { TurnosAsignacionRepositorio } from './turnos-asignacion.repositorio.js';
import { TurnosCatalogoService } from './turnos-catalogo.service.js';
import { TurnosCeldasService } from './turnos-celdas.service.js';
import { TurnosFichajeService } from './turnos-fichaje.service.js';
import type { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';
import { TurnosPeriodoService } from './turnos-periodo.service.js';
import type { TurnosRepositorio } from './turnos.repositorio.js';
import type { Concepto } from './turnos.tipos.js';
import { TurnosService } from './turnos.service.js';
import { conceptosDelRol, normalizarColor } from './turnos.reglas.js';

const actor = { id: 7, login: 'coord', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const festivos = Festivos.desdeJson(['{"2026-12-08":"Inmaculada Concepción"}']);
const entorno: EntornoTurnos = {
  tipoNomina: 1,
  normas: normasFijas({ inicio: '21:00', fin: '06:00' }),
  exigirFicho: false,
  exigirConfirmacion: false,
  registro: true,
  horasExtra: true,
  perfilesHorario: false,
};
const sinOrigen = {
  fk_vacacion: null,
  fk_incapacidad: null,
  fk_licencia: null,
  fk_inasistencia: null,
};

const concepto = (sobre: Partial<Concepto> = {}): Concepto => ({
  id: 4,
  fkRol: null,
  codigo: 'M',
  horas: '8.00',
  horaInicio: '06:00:00',
  horaFin: '14:00:00',
  aplicaAlmuerzo: false,
  horaInicioAlmuerzo: null,
  duracionAlmuerzoMin: null,
  aplicaBreak: false,
  horaInicioBreak: null,
  duracionBreakMin: null,
  esLaborable: true,
  descripcion: 'Mañana',
  color: '#155FBF',
  activo: true,
  ...sobre,
});

function crear(sobre: Record<string, unknown> = {}, calc: Record<string, unknown> = {}) {
  let siguiente = 100;
  const repo = {
    ejecutorLectura: () => 'db',
    roles: vi.fn(async () => [{ id: 2, codigo: 'SOC', descripcion: 'SOC' }]),
    existeRol: vi.fn(async () => true),
    conceptos: vi.fn(async (_e: unknown, rol: number | null) =>
      rol === null
        ? [
            concepto({ id: 1, codigo: 'F', horas: '24.00', esLaborable: false }),
            concepto({ id: 4 }),
          ]
        : [concepto({ id: 9, fkRol: 2, horas: '7.50' })],
    ),
    concepto: vi.fn(async () => concepto()),
    conceptosDeRolesConCodigos: vi.fn(async () => [
      { codigo: 'M', fkRol: 2, horas: '7.50', rolDescripcion: 'SOC' },
      { codigo: 'M', fkRol: 3, horas: '8.00', rolDescripcion: 'Soporte' },
    ]),
    codigoExiste: vi.fn(async () => false),
    crearConcepto: vi.fn(async () => 33),
    actualizarConcepto: vi.fn(async () => undefined),
    bajaConcepto: vi.fn(async () => 1),
    generalesPorCodigo: vi.fn(
      async () =>
        new Map([
          ['F', 1],
          ['I', 11],
          ['V', 12],
          ['L', 13],
          ['X', 14],
        ]),
    ),
    empleadosRotativos: vi.fn(async () => [
      { id: 1, nombres: 'Ana', apellidos: 'Pérez', cedula: '1', rol: 2, rolDescripcion: 'SOC' },
      {
        id: 2,
        nombres: 'Luis',
        apellidos: 'Gómez',
        cedula: '2',
        rol: 3,
        rolDescripcion: 'Soporte',
      },
    ]),
    bloquearUsuarios: vi.fn(async (_t: unknown, ids: number[]) => new Set(ids)),
    rolEmpleado: vi.fn(async () => 2),
    nombres: vi.fn(async () => new Map([[1, 'Ana Pérez']])),
    asignacionesRango: vi.fn(async () => []),
    asignacionDelDia: vi.fn(async () => null),
    asignacion: vi.fn(async () => ({
      id: 50,
      idUsuario: 1,
      fecha: '2026-12-02',
      codigo: 'M',
      esLaborable: true,
      fichado: false,
      origen: sinOrigen,
    })),
    crearAsignacion: vi.fn(
      async (_t: unknown, _a: { fecha: string; idTipo: number; origen?: unknown }) => ++siguiente,
    ),
    cambiarTipo: vi.fn(async () => undefined),
    pasarAF: vi.fn(async () => undefined),
    baja: vi.fn(async () => undefined),
    horasManual: vi.fn(async () => undefined),
    confirmarSinFichaje: vi.fn(async () => undefined),
    registrarLog: vi.fn(async () => undefined),
    historialCelda: vi.fn(async () => [
      { accion: 2, anterior: 'M', nuevo: 'T', usuario: 'Coord', tms: '2026-12-01 10:00:00' },
    ]),
    activasDe: vi.fn(async () => []),
    conNovedadEnRango: vi.fn(async () => []),
    deNovedad: vi.fn(async () => []),
    novedad: vi.fn(async () => null),
    fechasDeNovedadFuera: vi.fn(async () => []),
    ocupadas: vi.fn(async () => new Set<string>()),
    rangosNovedad: vi.fn(async () => []),
    periodo: vi.fn(async () => ({
      id: 3,
      inicio: '2026-11-30',
      fin: '2026-12-06',
      vinculado: false,
    })),
    crearPeriodo: vi.fn(async () => undefined),
    cambiarVinculo: vi.fn(async () => undefined),
    vinculadoParaFecha: vi.fn(async () => false),
    detalleExceso: vi.fn(async () => null),
    guardarExceso: vi.fn(async () => undefined),
    solicitudesExtra: vi.fn(async () => []),
    asignacionesInforme: vi.fn(async () => []),
    marcas: vi.fn(async () => []),
    ...sobre,
  };
  const calculo = {
    entorno: vi.fn(async () => entorno),
    festivos: vi.fn(async () => festivos),
    excesoSemanal: vi.fn(async () => new Map()),
    ...calc,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  // El mismo fake hace de repositorio de turnos, de asignaciones y de período.
  const r = repo as unknown as TurnosRepositorio;
  const asignaciones = repo as unknown as TurnosAsignacionRepositorio;
  const periodos = repo as unknown as TurnosPeriodoRepositorio;
  const c = calculo as unknown as CalculoTurnosService;
  const reloj = { ahora: () => new Date(2026, 11, 2, 9, 30, 0) };
  const servicio = new TurnosService(
    new TurnosCatalogoService(r, transacciones),
    new TurnosPeriodoService(r, asignaciones, periodos, c, transacciones, reloj),
    new TurnosCeldasService(r, asignaciones, periodos, c, transacciones, reloj),
    new TurnosFichajeService(r, periodos, c, transacciones, reloj),
  );
  return { repo, calculo, servicio, transacciones };
}

const error = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof p === 'function' ? p() : p);
    return null;
  } catch (e) {
    const x = e as { getStatus(): number; getResponse(): Record<string, unknown> };
    return { status: x.getStatus(), ...x.getResponse() };
  }
};
const AHORA = '2026-12-02 09:30:00';

describe('TurnosService: catálogo de conceptos', () => {
  it('el concepto del rol gana al general; también en otros roles', async () => {
    const { servicio } = crear();
    const r = await servicio.conceptos({ fk_rol: '2' });
    expect(r.map((c) => [c.codigo, c.id, c.horas])).toEqual([
      ['F', 1, '24'],
      ['M', 9, '7.5'],
    ]);
    expect(r[1]?.tambien_en).toEqual([{ rol_descripcion: 'Soporte', horas: '8' }]);
    const generales = await servicio.conceptos({});
    expect(generales[1]?.tambien_en).toHaveLength(2);
    expect(conceptosDelRol([], [])).toEqual([]);
  });

  it('crear: valida, normaliza el color y la hora, 409 si el código ya existe', async () => {
    const { servicio, repo } = crear();
    expect(
      await servicio.crearConcepto({
        fk_rol: 2,
        codigo: ' N ',
        horas: '8',
        hora_inicio: '22:00',
        hora_fin: '06:00',
        aplica_almuerzo: '0',
        hora_inicio_almuerzo: '02:00',
        descripcion: 'Noche',
        color: 'rgba(255, 0, 16, 0.5)',
      }),
    ).toEqual({ id: 33 });
    expect(repo.crearConcepto).toHaveBeenCalledWith(
      'tx',
      2,
      expect.objectContaining({
        codigo: 'N',
        horas: '8',
        horaInicio: '22:00:00',
        horaFin: '06:00:00',
        aplicaAlmuerzo: false,
        horaInicioAlmuerzo: null,
        esLaborable: true,
        color: '#ff0010',
      }),
    );
    expect(await error(servicio.crearConcepto({ codigo: '' }))).toMatchObject({ status: 400 });
    expect(await error(servicio.crearConcepto({ codigo: 'X', horas: '1.234' }))).toMatchObject({
      status: 400,
    });
    expect(
      await error(servicio.crearConcepto({ codigo: 'X', hora_inicio: '25:00' })),
    ).toMatchObject({
      status: 400,
    });
    const dup = crear({ codigoExiste: vi.fn(async () => true) });
    expect(await error(dup.servicio.crearConcepto({ codigo: 'M' }))).toEqual({
      status: 409,
      error: 'Ya existe un concepto con ese código en este alcance',
    });
    const sinRol = crear({ existeRol: vi.fn(async () => false) });
    expect(await error(sinRol.servicio.crearConcepto({ fk_rol: 99, codigo: 'M' }))).toMatchObject({
      status: 404,
    });
  });

  it('actualizar y eliminar: 404 si no existe', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizarConcepto({ id: 4, codigo: 'M', horas: 7, color: '#AABBCCDD' });
    expect(repo.codigoExiste).toHaveBeenCalledWith('tx', null, 'M', 4);
    expect(repo.actualizarConcepto).toHaveBeenCalledWith(
      'tx',
      4,
      expect.objectContaining({ color: '#AABBCC' }),
    );
    expect(await error(servicio.actualizarConcepto({}))).toMatchObject({ status: 400 });
    const nada = crear({ concepto: vi.fn(async () => null), bajaConcepto: vi.fn(async () => 0) });
    expect(await error(nada.servicio.actualizarConcepto({ id: 4, codigo: 'M' }))).toMatchObject({
      status: 404,
    });
    expect(await error(nada.servicio.eliminarConcepto({ id: 4 }))).toMatchObject({ status: 404 });
    expect(normalizarColor('azul')).toBe('#E0E0E0');
  });
});

describe('TurnosService: período', () => {
  it('abrir con permiso de edición: crea el período y completa novedades y F', async () => {
    const semanas = excesoSemanal(
      [1, 2].flatMap((id) =>
        ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'].map((fecha) => ({
          idUsuario: id,
          fecha,
          horaInicio: '06:00',
          horaFin: '18:00',
          horas: id === 1 ? '12' : '10',
          marcas: 2,
          confirmadoSinFichaje: false,
        })),
      ),
      new NovedadesPorDia(
        { inasistencias: [], incapacidades: [], vacaciones: [], licencias: [] },
        '2026-11-30',
        '2026-12-06',
      ),
      false,
      [],
    );
    const { servicio, repo } = crear(
      {
        rangosNovedad: vi.fn(async (_t: unknown, col: string) =>
          col === 'fk_incapacidad'
            ? [{ idUsuario: 1, inicio: '2026-12-02', fin: '2026-12-03', id: 9 }]
            : [],
        ),
        conNovedadEnRango: vi.fn(async () => [
          {
            id: 77,
            idUsuario: 2,
            fecha: '2026-12-01',
            codigo: 'V',
            origen: { ...sinOrigen, fk_vacacion: 4 },
          },
        ]),
        ocupadas: vi.fn(async () => new Set(['2|2026-12-06'])),
      },
      { excesoSemanal: vi.fn(async () => semanas) },
    );
    const r = await servicio.abrirPeriodo(actor, { anio: 2026, mes: 12, subperiodo: 1 }, true);
    expect(r).toMatchObject({
      tipo_nomina: 1,
      anio: 2026,
      mes: 12,
      subperiodo: 1,
      periodo_inicio: '2026-11-30',
      periodo_fin: '2026-12-06',
      vinculado: false,
      limite_horas_semanal: 42,
    });
    expect(r.dias).toHaveLength(7);
    expect(r.dias[6]).toEqual({
      fecha: '2026-12-06',
      dow: 'Do',
      tipo_dia: 'domingo',
      festivo_nombre: null,
    });
    expect(r.empleados[0]).toEqual({
      id: 1,
      nombre: 'Ana Pérez',
      fk_rol: 2,
      rol_descripcion: 'SOC',
    });
    expect(Object.keys(r.excesos_semana)).toEqual(['1']);
    expect(r.excesos_semana['1'][0]).toMatchObject({ semana_inicio: '2026-11-30', exceso: '6' });
    expect(r.excesos_semana['1'][0]).not.toHaveProperty('dias');

    expect(repo.crearPeriodo).toHaveBeenCalledWith('tx', '2026-11-30', '2026-12-06', 7);
    // La vacación ya no cubre el día: se da de baja
    expect(repo.baja).toHaveBeenCalledWith('tx', 77, 7, AHORA);
    expect(repo.registrarLog).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idAsignacion: 77, accion: 3, anterior: 'V', nuevo: null }),
    );
    // Incapacidad (fin exclusivo: solo el 2) y el F del domingo de quien lo tiene vacío
    expect(repo.crearAsignacion.mock.calls.map((c) => c[1])).toEqual([
      {
        idUsuario: 1,
        fecha: '2026-12-02',
        idTipo: 11,
        idActor: 7,
        ahora: AHORA,
        origen: { fk_incapacidad: 9 },
      },
      { idUsuario: 1, fecha: '2026-12-06', idTipo: 1, idActor: 7, ahora: AHORA, origen: {} },
    ]);
    expect(repo.registrarLog).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idAsignacion: 101, accion: 1, nuevo: 'I', fecha: '2026-12-02' }),
    );
  });

  it('abrir sin permiso de edición solo lee; vinculado no completa nada', async () => {
    const lectura = crear();
    await lectura.servicio.abrirPeriodo(actor, { anio: 2026, mes: 12, subperiodo: 1 }, false);
    expect(lectura.repo.crearPeriodo).not.toHaveBeenCalled();
    expect(lectura.repo.periodo).toHaveBeenCalledWith('db', '2026-11-30', '2026-12-06');

    const vinc = crear({
      periodo: vi.fn(async () => ({
        id: 3,
        inicio: '2026-11-30',
        fin: '2026-12-06',
        vinculado: true,
      })),
    });
    const r = await vinc.servicio.abrirPeriodo(actor, { anio: 2026, mes: 12, subperiodo: 1 }, true);
    expect(r.vinculado).toBe(true);
    expect(vinc.repo.crearAsignacion).not.toHaveBeenCalled();
    expect(vinc.repo.empleadosRotativos).toHaveBeenCalledTimes(1);
  });

  it('abrir sin año ni mes: el período actual; mes inválido 400', async () => {
    const { servicio } = crear();
    const r = await servicio.abrirPeriodo(actor, {}, false);
    expect(r).toMatchObject({
      periodo_inicio: '2026-11-30',
      periodo_fin: '2026-12-06',
      subperiodo: 1,
    });
    expect(await error(servicio.abrirPeriodo(actor, { anio: 2026, mes: 13 }, false))).toMatchObject(
      {
        status: 400,
      },
    );
  });

  it('semanas del mes y tipo de nómina', async () => {
    const { servicio } = crear();
    expect(servicio.semanasMes({ anio: 2026, mes: 12 })[0]).toEqual({
      numero: 1,
      inicio: '2026-11-30',
      fin: '2026-12-06',
      label: '30/11 – 06/12',
    });
    expect(await error(() => servicio.semanasMes({}))).toMatchObject({ status: 400 });
    expect(await servicio.tipoNomina()).toEqual({ tipo_nomina: 1 });
  });

  it('vínculo: alterna, 404 si no existe el período', async () => {
    const { servicio, repo } = crear();
    expect(
      await servicio.cambiarVinculo(actor, {
        periodo_inicio: '2026-11-30',
        periodo_fin: '2026-12-06',
      }),
    ).toEqual({ vinculado: true });
    expect(repo.cambiarVinculo).toHaveBeenCalledWith('tx', 3, true, 7, AHORA);
    const nada = crear({ periodo: vi.fn(async () => null) });
    expect(
      await error(
        nada.servicio.cambiarVinculo(actor, {
          periodo_inicio: '2026-11-30',
          periodo_fin: '2026-12-06',
        }),
      ),
    ).toMatchObject({ status: 404 });
  });

  it('limpiar: deja los días de novedades, da de baja el resto del rol y regenera', async () => {
    const { servicio, repo } = crear({
      activasDe: vi.fn(async () => [
        { id: 60, idUsuario: 1, fecha: '2026-12-01', codigo: 'M', origen: sinOrigen },
        {
          id: 61,
          idUsuario: 1,
          fecha: '2026-12-02',
          codigo: 'I',
          origen: { ...sinOrigen, fk_incapacidad: 9 },
        },
      ]),
    });
    await servicio.limpiarPeriodo(actor, {
      periodo_inicio: '2026-11-30',
      periodo_fin: '2026-12-06',
      fk_rol: 2,
    });
    expect(repo.activasDe).toHaveBeenCalledWith('tx', [1], '2026-11-30', '2026-12-06');
    expect(repo.baja).toHaveBeenCalledTimes(1);
    expect(repo.baja).toHaveBeenCalledWith('tx', 60, 7, AHORA);
    expect(repo.crearPeriodo).toHaveBeenCalled();
    const vinc = crear({ vinculadoParaFecha: vi.fn(async () => true) });
    expect(
      await error(
        vinc.servicio.limpiarPeriodo(actor, {
          periodo_inicio: '2026-11-30',
          periodo_fin: '2026-12-06',
        }),
      ),
    ).toEqual({ status: 423, error: 'Este período ya está vinculado y no se puede editar' });
  });
});

describe('TurnosService: celdas', () => {
  const celda = { fk_user: 1, fecha: '2026-12-02', fk_turno_tipo: 4 };

  it('guardar: crea con historial, cambia con historial, igual no escribe', async () => {
    const nuevo = crear();
    expect(await nuevo.servicio.guardarAsignacion(actor, celda)).toEqual({ id: 101 });
    expect(nuevo.repo.registrarLog).toHaveBeenCalledWith('tx', {
      idAsignacion: 101,
      idUsuario: 1,
      fecha: '2026-12-02',
      accion: 1,
      anterior: null,
      nuevo: 'M',
      idActor: 7,
      ahora: AHORA,
    });

    const cambio = crear({
      asignacionDelDia: vi.fn(async () => ({ id: 50, idTipo: 5, codigo: 'T', origen: sinOrigen })),
    });
    expect(await cambio.servicio.guardarAsignacion(actor, celda)).toEqual({ id: 50 });
    expect(cambio.repo.cambiarTipo).toHaveBeenCalledWith('tx', 50, 4, 7, AHORA);
    expect(cambio.repo.registrarLog).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ accion: 2, anterior: 'T', nuevo: 'M' }),
    );

    const igual = crear({
      asignacionDelDia: vi.fn(async () => ({ id: 50, idTipo: 4, codigo: 'M', origen: sinOrigen })),
    });
    expect(await igual.servicio.guardarAsignacion(actor, celda)).toEqual({ id: 50 });
    expect(igual.repo.registrarLog).not.toHaveBeenCalled();
  });

  it('guardar: vinculado 423, de otro rol 400, V/I/L/X 400, día de novedad 423, sin empleado 404', async () => {
    expect(
      await error(
        crear({ vinculadoParaFecha: vi.fn(async () => true) }).servicio.guardarAsignacion(
          actor,
          celda,
        ),
      ),
    ).toMatchObject({ status: 423 });
    expect(
      await error(
        crear({ concepto: vi.fn(async () => concepto({ fkRol: 3 })) }).servicio.guardarAsignacion(
          actor,
          celda,
        ),
      ),
    ).toEqual({ status: 400, error: 'Ese concepto no aplica al rol de este empleado' });
    expect(
      await error(
        crear({
          concepto: vi.fn(async () => concepto({ activo: false })),
        }).servicio.guardarAsignacion(actor, celda),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        crear({
          concepto: vi.fn(async () => concepto({ codigo: 'V' })),
        }).servicio.guardarAsignacion(actor, celda),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        crear({
          asignacionDelDia: vi.fn(async () => ({
            id: 50,
            idTipo: 12,
            codigo: 'V',
            origen: { ...sinOrigen, fk_vacacion: 3 },
          })),
        }).servicio.guardarAsignacion(actor, celda),
      ),
    ).toMatchObject({ status: 423 });
    expect(
      await error(
        crear({ bloquearUsuarios: vi.fn(async () => new Set()) }).servicio.guardarAsignacion(
          actor,
          celda,
        ),
      ),
    ).toMatchObject({ status: 404 });
    expect(
      await error(crear().servicio.guardarAsignacion(actor, { ...celda, fecha: '02/12/2026' })),
    ).toMatchObject({
      status: 400,
    });
  });

  it('eliminar: baja con historial; 404, día de novedad 423', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminarAsignacion(actor, { id: 50 })).toEqual({ success: true });
    expect(repo.baja).toHaveBeenCalledWith('tx', 50, 7, AHORA);
    expect(repo.registrarLog).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ accion: 3, anterior: 'M', nuevo: null }),
    );
    expect(
      await error(
        crear({ asignacion: vi.fn(async () => null) }).servicio.eliminarAsignacion(actor, {
          id: 50,
        }),
      ),
    ).toMatchObject({ status: 404 });
    expect(
      await error(
        crear({
          asignacion: vi.fn(async () => ({
            id: 50,
            idUsuario: 1,
            fecha: '2026-12-02',
            codigo: 'X',
            esLaborable: false,
            fichado: false,
            origen: { ...sinOrigen, fk_inasistencia: 2 },
          })),
        }).servicio.eliminarAsignacion(actor, { id: 50 }),
      ),
    ).toMatchObject({ status: 423 });
  });

  it('historial de la celda', async () => {
    const { servicio } = crear();
    expect(await servicio.historialCelda({ fk_user: 1, fecha: '2026-12-02' })).toEqual([
      {
        accion: 2,
        accion_label: 'Editado',
        codigo_anterior: 'M',
        codigo_nuevo: 'T',
        usuario: 'Coord',
        fecha_hora: '2026-12-01 10:00:00',
      },
    ]);
  });

  it('horas manuales: cruza la medianoche, avisa cruces, quitar, una sola hora 400', async () => {
    const { servicio, repo } = crear({
      asignacionDelDia: vi.fn(async () => ({ id: 50, idTipo: 1, codigo: 'F', origen: sinOrigen })),
      solicitudesExtra: vi.fn(async () => [
        { fecha: '2026-12-07', desde: '05:00:00', hasta: '07:00:00', estado: 'aprobado' },
        { fecha: '2026-12-06', desde: '10:00:00', hasta: '12:00:00', estado: 'pendiente' },
      ]),
    });
    const r = await servicio.horasManual(actor, {
      fk_user: 1,
      fecha: '2026-12-06',
      hora_inicio: '22:00',
      hora_fin: '06:00',
    });
    expect(repo.horasManual).toHaveBeenCalledWith(
      'tx',
      50,
      { horas: '8', inicio: '22:00:00', fin: '06:00:00' },
      7,
      AHORA,
    );
    expect(r).toEqual({
      success: true,
      cruces: [
        { fecha: '2026-12-07', hora_desde: '05:00', hora_hasta: '07:00', estado: 'aprobado' },
      ],
    });
    await servicio.horasManual(actor, {
      fk_user: 1,
      fecha: '2026-12-06',
      hora_inicio: '',
      hora_fin: '',
    });
    expect(repo.horasManual).toHaveBeenLastCalledWith('tx', 50, null, 7, AHORA);
    expect(
      await error(
        servicio.horasManual(actor, { fk_user: 1, fecha: '2026-12-06', hora_inicio: '08:00' }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        crear().servicio.horasManual(actor, {
          fk_user: 1,
          fecha: '2026-12-06',
          hora_inicio: '8',
          hora_fin: '9',
        }),
      ),
    ).toEqual({ status: 400, error: 'Hora inválida' });
    expect(
      await error(
        crear().servicio.horasManual(actor, {
          fk_user: 1,
          fecha: '2026-12-06',
          hora_inicio: '08:00',
          hora_fin: '09:00',
        }),
      ),
    ).toMatchObject({ status: 404 });
  });

  it('confirmar sin fichaje: no laborable o ya fichado 400; vinculado 423', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.confirmarSinFichaje(actor, { id: 50 })).toEqual({ status: 'ok' });
    expect(repo.asignacion).toHaveBeenCalledWith('tx', 50, true);
    expect(repo.confirmarSinFichaje).toHaveBeenCalledWith('tx', 50, 7, AHORA);
    const base = {
      id: 50,
      idUsuario: 1,
      fecha: '2026-12-02',
      codigo: 'M',
      esLaborable: true,
      fichado: true,
      origen: sinOrigen,
    };
    expect(
      await error(
        crear({ asignacion: vi.fn(async () => base) }).servicio.confirmarSinFichaje(actor, {
          id: 50,
        }),
      ),
    ).toEqual({ status: 400, error: 'Este día ya tiene marcación real, no hace falta confirmar' });
    expect(
      await error(
        crear({
          asignacion: vi.fn(async () => ({ ...base, fichado: false, esLaborable: false })),
        }).servicio.confirmarSinFichaje(actor, { id: 50 }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        crear({ vinculadoParaFecha: vi.fn(async () => true) }).servicio.confirmarSinFichaje(actor, {
          id: 50,
        }),
      ),
    ).toEqual({ status: 423, error: 'PERIODO_VINCULADO' });
  });
});

describe('TurnosService: exceso semanal', () => {
  const semana = () =>
    excesoSemanal(
      ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].map((fecha) => ({
        idUsuario: 1,
        fecha,
        horaInicio: '06:00',
        horaFin: '18:00',
        horas: '12',
        marcas: 2,
        confirmadoSinFichaje: false,
      })),
      new NovedadesPorDia(
        { inasistencias: [], incapacidades: [], vacaciones: [], licencias: [] },
        '2026-12-07',
        '2026-12-13',
      ),
      false,
      [],
    );

  it('confirmar: guarda el reparto desde el último turno con lo calculado', async () => {
    const { servicio, repo, calculo } = crear({}, { excesoSemanal: vi.fn(async () => semana()) });
    expect(
      await servicio.confirmarExcesoSemana(actor, {
        fk_user: 1,
        semana_inicio: '2026-12-09',
        horas: '3',
        nota: '  Inventario  ',
      }),
    ).toEqual({ success: true });
    expect(calculo.excesoSemanal).toHaveBeenCalledWith([1], '2026-12-07', '2026-12-07', entorno);
    expect(repo.guardarExceso).toHaveBeenCalledWith('tx', {
      idUsuario: 1,
      semana: '2026-12-07',
      calculadas: '6',
      horas: '3',
      detalle: JSON.stringify([
        { fecha: '2026-12-10', desde: '15:00', hasta: '18:00', horas: 3, tipos: { diurna: 3 } },
      ]),
      nota: 'Inventario',
      idActor: 7,
      ahora: AHORA,
    });
  });

  it('confirmar: más del exceso 400, sin exceso 400, período vinculado 423', async () => {
    const { servicio } = crear({}, { excesoSemanal: vi.fn(async () => semana()) });
    expect(
      await error(
        servicio.confirmarExcesoSemana(actor, {
          fk_user: 1,
          semana_inicio: '2026-12-07',
          horas: 7,
        }),
      ),
    ).toEqual({ status: 400, error: 'Las horas deben estar entre 0 y 6' });
    expect(
      await error(
        servicio.confirmarExcesoSemana(actor, { fk_user: 1, semana_inicio: '2026-12-07' }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        crear().servicio.confirmarExcesoSemana(actor, {
          fk_user: 1,
          semana_inicio: '2026-12-07',
          horas: 1,
        }),
      ),
    ).toEqual({ status: 400, error: 'Esa semana no pasa de 42 h trabajadas' });
    const vinc = crear(
      {
        detalleExceso: vi.fn(async () => ({
          detalle: '[{"fecha":"2026-12-01","horas":1,"tipos":{}}]',
        })),
        vinculadoParaFecha: vi.fn(async (_t: unknown, f: string) => f === '2026-12-01'),
      },
      { excesoSemanal: vi.fn(async () => semana()) },
    );
    expect(
      await error(
        vinc.servicio.confirmarExcesoSemana(actor, {
          fk_user: 1,
          semana_inicio: '2026-12-07',
          horas: 0,
        }),
      ),
    ).toMatchObject({ status: 423 });
    expect(vinc.repo.guardarExceso).not.toHaveBeenCalled();
  });

  it('exceso de la semana con sus días', async () => {
    const { servicio } = crear({}, { excesoSemanal: vi.fn(async () => semana()) });
    const r = await servicio.excesoSemana({ fk_user: 1, inicio: '2026-12-01', fin: '2026-12-31' });
    expect(r.limite).toBe(42);
    expect(r.semanas[0]).toMatchObject({
      semana_inicio: '2026-12-07',
      exceso: '6',
      trabajadas: '48',
    });
    expect(r.semanas[0]?.dias).toHaveLength(4);
    expect(
      await error(servicio.excesoSemana({ fk_user: 1, inicio: '2026-12-31', fin: '2026-12-01' })),
    ).toMatchObject({
      status: 400,
    });
  });
});

describe('TurnosService: marcaciones', () => {
  const marca = (tipo: number, fechaHora: string) => ({
    idUsuario: 1,
    tipo,
    fechaHora,
    origen: null,
    observaciones: null,
  });

  it('marcaciones del día: un solo ciclo de entrada a salida', async () => {
    const { servicio } = crear({
      marcas: vi.fn(async () => [
        marca(4, '2026-12-02 06:01:00'),
        marca(1, '2026-12-02 21:58:00'),
        marca(4, '2026-12-03 06:03:00'),
        marca(1, '2026-12-03 21:59:00'),
      ]),
    });
    const r = await servicio.marcacionesDia({ fk_user: 1, fecha: '2026-12-02' });
    expect(r.map((m) => [m.tipo_label, m.fecha_hora])).toEqual([
      ['Entrada', '2026-12-02 21:58:00'],
      ['Salida jornada', '2026-12-03 06:03:00'],
    ]);
  });

  it('marcaciones del día sin entrada ese día: no muestra las del día siguiente (corrige Dolibarr)', async () => {
    const { servicio } = crear({
      marcas: vi.fn(async () => [
        marca(4, '2026-12-09 18:00:00'),
        marca(1, '2026-12-10 06:00:00'),
        marca(4, '2026-12-10 18:00:00'),
      ]),
    });
    const r = await servicio.marcacionesDia({ fk_user: 1, fecha: '2026-12-09' });
    expect(r.map((m) => [m.tipo_label, m.fecha_hora])).toEqual([
      ['Salida jornada', '2026-12-09 18:00:00'],
    ]);
    const vacio = crear({
      marcas: vi.fn(async () => [marca(1, '2026-12-10 06:00:00'), marca(4, '2026-12-10 18:00:00')]),
    });
    expect(await vacio.servicio.marcacionesDia({ fk_user: 1, fecha: '2026-12-09' })).toEqual([]);
  });

  it('informe: un día sin entrada no toma la salida del día siguiente (corrige Dolibarr)', async () => {
    const { servicio } = crear({
      asignacionesInforme: vi.fn(async () => [
        {
          idUsuario: 1,
          fecha: '2026-12-06',
          codigo: 'F',
          color: '#b71c1c',
          descripcion: 'Festivo',
          esLaborable: false,
        },
      ]),
      marcas: vi.fn(async () => [marca(1, '2026-12-07 06:00:00'), marca(4, '2026-12-07 18:00:00')]),
    });
    const [r] = await servicio.informeFichaje({ inicio: '2026-12-06', fin: '2026-12-06' });
    expect(r).toMatchObject({ entrada: null, salida: null, horas_reales: null, coincide: null });
  });

  it('informe: la salida del turno nocturno es del día siguiente', async () => {
    const { servicio } = crear({
      asignacionesInforme: vi.fn(async () => [
        {
          idUsuario: 1,
          fecha: '2026-12-02',
          codigo: 'N',
          color: '#000',
          descripcion: 'Noche',
          esLaborable: true,
        },
        {
          idUsuario: 1,
          fecha: '2026-12-04',
          codigo: 'D',
          color: '#111',
          descripcion: 'Descanso',
          esLaborable: false,
        },
      ]),
      marcas: vi.fn(async () => [marca(1, '2026-12-02 22:00:00'), marca(4, '2026-12-03 06:30:00')]),
    });
    const r = await servicio.informeFichaje({ inicio: '2026-12-01', fin: '2026-12-31' });
    expect(r[0]).toMatchObject({
      empleado: 'Ana Pérez',
      entrada: '2026-12-02 22:00:00',
      salida: '2026-12-03 06:30:00',
      horas_reales: '8.5',
      coincide: 1,
    });
    expect(r[1]).toMatchObject({ entrada: null, coincide: null, es_laborable: 0 });
  });
});

describe('TurnosService: novedades', () => {
  it('liberar: un domingo vuelve a F, otro día queda sin turno', async () => {
    const { servicio, repo } = crear({
      deNovedad: vi.fn(async () => [
        { id: 70, idUsuario: 1, fecha: '2026-12-06', codigo: 'X' },
        { id: 71, idUsuario: 1, fecha: '2026-12-07', codigo: 'X' },
      ]),
    });
    expect(await servicio.liberarNovedad('tx' as never, 'fk_inasistencia', 5, 7)).toBe(2);
    expect(repo.pasarAF).toHaveBeenCalledWith('tx', 70, 1, 7, AHORA);
    expect(repo.baja).toHaveBeenCalledWith('tx', 71, 7, AHORA);
    expect(repo.registrarLog).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idAsignacion: 70, accion: 2, anterior: 'X', nuevo: 'F' }),
    );
    expect(await servicio.liberarNovedad('tx' as never, 'fk_inasistencia', 5, 7, [])).toBe(0);
  });

  it('sincronizar: libera lo que sobra y pinta los días vacíos del rotativo', async () => {
    const { servicio, repo } = crear({
      novedad: vi.fn(async () => ({
        idUsuario: 1,
        inicio: '2026-12-01',
        fin: '2026-12-04',
        esRotativo: true,
      })),
      fechasDeNovedadFuera: vi.fn(async () => ['2026-12-05']),
      deNovedad: vi.fn(async () => [{ id: 72, idUsuario: 1, fecha: '2026-12-05', codigo: 'X' }]),
      ocupadas: vi.fn(async () => new Set(['1|2026-12-02'])),
    });
    await servicio.sincronizarNovedad('tx' as never, 'fk_inasistencia', 5, 7);
    expect(repo.fechasDeNovedadFuera).toHaveBeenCalledWith(
      'tx',
      'fk_inasistencia',
      5,
      '2026-12-01',
      '2026-12-03',
    );
    expect(repo.deNovedad).toHaveBeenCalledWith('tx', 'fk_inasistencia', 5, ['2026-12-05']);
    expect(
      repo.crearAsignacion.mock.calls.map((c) => {
        const a = c[1];
        return [a.fecha, a.idTipo, a.origen];
      }),
    ).toEqual([
      ['2026-12-01', 14, { fk_inasistencia: 5 }],
      ['2026-12-03', 14, { fk_inasistencia: 5 }],
    ]);
  });

  it('sincronizar una novedad que ya no existe la libera toda', async () => {
    const { servicio, repo } = crear();
    await servicio.sincronizarNovedad('tx' as never, 'fk_vacacion', 5, 7);
    expect(repo.deNovedad).toHaveBeenCalledWith('tx', 'fk_vacacion', 5, null);
  });
});
