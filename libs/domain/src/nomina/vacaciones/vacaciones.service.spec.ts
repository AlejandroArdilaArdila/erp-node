import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { Festivos } from '../comun/calendario.js';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import type { TurnosService } from '../turnos/turnos.service.js';
import type { SolicitudesVacacionesRepositorio } from '../libro-vacaciones/solicitudes-vacaciones.repositorio.js';
import type { VacacionesRepositorio } from './vacaciones.repositorio.js';
import { VacacionesService } from './vacaciones.service.js';
import type { VacacionesAnticipoRepositorio } from './vacaciones-anticipo.repositorio.js';
import type { VacacionesRegistrosRepositorio } from './vacaciones-registros.repositorio.js';

const actor = { id: 5, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const empleado = {
  id: 3,
  nombre: 'Ana Pérez',
  fechaIngreso: '2025-12-08',
  salario: '1500000',
  semanaHabil: 2,
  diaDescanso: null,
  esRotativo: false,
};
const vacacion = {
  id: 8,
  idUsuario: 3,
  inicio: '2026-12-14',
  fin: '2026-12-28',
  dias: 10,
  valor: '500000',
  fkEgreso: 0,
  egresoEstado: null,
};

function crear(sobre: Record<string, unknown> = {}, sobreBase: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    tablasPago: vi.fn(async () => ({ egresos: true, pagos: true })),
    columnasAnticipo: vi.fn(async () => true),
    empleados: vi.fn(async () => ({
      total: 1,
      filas: [
        {
          id: 3,
          nombre: 'Ana Pérez',
          genero: 'woman',
          salario: '1500000',
          fechaIngreso: '2025-12-08',
          cedula: '123',
          semanaHabil: 2,
          diaDescanso: null,
          esRotativo: true,
        },
      ],
    })),
    totalEmpleados: vi.fn(async () => 4),
    empleado: vi.fn(async () => empleado),
    tomados: vi.fn(async () => new Map([[3, '5']])),
    noComputables: vi.fn(async () => new Map()),
    diasLicencia: vi.fn(async () => new Set<string>()),
    haySolapada: vi.fn(async () => false),
    insertar: vi.fn(async () => 21),
    vacacion: vi.fn(async () => vacacion),
    pagosNomina: vi.fn(
      async () => [] as Array<{ ref: string | null; status: number; dias: string }>,
    ),
    borradoresDe: vi.fn(async () => new Map()),
    borrar: vi.fn(async () => undefined),
    totalesRegistros: vi.fn(async () => ({
      registros: 9,
      pendientes: 2,
      valorPendiente: '1234567.40',
    })),
    aniosFestivos: vi.fn(async () => [2026]),
    nominaValidadaSolapada: vi.fn(async () => ''),
    empleadoAnticipo: vi.fn(async () => ({
      salario: '1500000',
      tipoContrato: 104,
      tipoContratoTexto: 'indefinido',
      pensionado: false,
      pensionadoDescuentaSalud: false,
      rol: 2,
      eps: { id: 10, nombre: 'EPS A' },
      afp: { id: 11, nombre: 'AFP B' },
      caja: { id: 12, nombre: 'Caja C' },
    })),
    cuentasConcepto: vi.fn(async (_ej: unknown, _rol: number, codigo: string) =>
      codigo === 'vacaciones'
        ? { debito: '510506', credito: '261005' }
        : { debito: '510506', credito: '250505' },
    ),
    cuentasEntidad: vi.fn(async () => ({ debito: '510569', credito: '237005' })),
    nombreRol: vi.fn(async () => 'Operativo'),
    saldoProvision: vi.fn(async () => '300000'),
    ...sobre,
  };
  const festivos = new Festivos(new Map([['2026-12-25', 'Navidad']]));
  const base = {
    laborablesTurnos: vi.fn(async () => new Map([[3, new Map([['2026-12-20', true]])]])),
    festivos: vi.fn(async () => festivos),
    ...sobreBase,
  };
  const parametros = {
    idGrupoNomina: vi.fn(async () => 7),
    festivosEntre: vi.fn(async () => festivos),
  };
  const turnos = {
    sincronizarNovedad: vi.fn(async () => undefined),
    liberarNovedad: vi.fn(async () => 0),
  };
  const soportes = { foto: vi.fn(async (id: number) => `u${id}_mini.jpg`) };
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['SALUD', '0.04'],
          ['PENSION', '0.04'],
          ['SALARIO_MINIMO', '1423500'],
        ]),
    ),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const solicitudes = {
    aprobadasPorLiquidar: vi.fn(
      async () =>
        new Map([
          [3, { id: 4, inicio: '2026-12-14', dias: 10, fin: '2026-12-28', regreso: '2026-12-29' }],
        ]),
    ),
    marcarLiquidada: vi.fn(async () => undefined),
    liberarLiquidacion: vi.fn(async () => undefined),
  };
  const servicio = new VacacionesService(
    repo as unknown as VacacionesRepositorio,
    repo as unknown as VacacionesRegistrosRepositorio,
    repo as unknown as VacacionesAnticipoRepositorio,
    base as unknown as BaseNominaRepositorio,
    parametros as unknown as ParametrosNominaService,
    turnos as unknown as TurnosService,
    soportes as unknown as SoportesNovedadService,
    constantes as unknown as ConstantesService,
    transacciones,
    { ahora: () => new Date(2026, 11, 8, 9, 30, 0) },
    solicitudes as unknown as SolicitudesVacacionesRepositorio,
  );
  return { repo, base, parametros, turnos, servicio, solicitudes };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('VacacionesService (api_vacaciones)', () => {
  it('empleados: saldo con prestaciones (días 360 menos novedades) y turnos del rotativo', async () => {
    const { servicio, repo } = crear({
      noComputables: vi.fn(
        async () =>
          new Map([[3, [{ tipo: 'suspension', desde: '2026-03-02', hasta: '2026-03-06' }]]]),
      ),
    });
    const r = await servicio.empleados(actor, {});
    expect(repo.empleados).toHaveBeenCalledWith(expect.anything(), 1, 7);
    expect(r.count).toBe(1);
    // 361 días 360 − 5 de suspensión = 356 → 14,83 causados; − 5 tomados → 9
    expect(r.rowData[0]).toMatchObject({
      u_rowid: 3,
      photo_name: 'u3_mini.jpg',
      // Libro de vacaciones: la solicitud aprobada sin liquidar precarga la fila
      solicitud: { id: 4, inicio: '2026-12-14', dias: 10 },
      sinceDate: '2025-12-08',
      dias_trabajados: 356,
      diasCausados: 14,
      diasTomados: '5',
      diasDisponibles: 9,
      turnos_es_laborable: { '2026-12-20': true },
    });
  });

  it('empleados: sin grupo de nómina no hay filas', async () => {
    const { servicio, repo, parametros } = crear();
    parametros.idGrupoNomina.mockResolvedValueOnce(null as unknown as number);
    expect(await servicio.empleados(actor, {})).toEqual({ rowData: [], count: 0 });
    expect(repo.empleados).not.toHaveBeenCalled();
  });

  it('guardar: fin con la jornada, valor del servidor y pinta Turnos', async () => {
    const { servicio, repo, turnos } = crear();
    const r = await servicio.guardar(actor, {
      rows: [
        {
          fk_user: 3,
          inicioVacaciones: '2026-12-14',
          dias: 10,
          diasAnteriores: 2,
          vacations_worked: false,
          calculo_vacaciones: 999,
        },
      ],
    });
    expect(r).toEqual({ status: 200, message: 'Vacaciones registradas correctamente' });
    expect(repo.empleado).toHaveBeenCalledWith('tx', 3, 1, true);
    expect(repo.haySolapada).toHaveBeenCalledWith('tx', 3, '2026-12-14', '2026-12-28');
    expect(repo.insertar).toHaveBeenCalledWith('tx', {
      idUsuario: 3,
      idAutor: 5,
      ahora: '2026-12-08 09:30:00',
      diasTrabajados: 361,
      trabajadas: false,
      inicio: '2026-12-14',
      fin: '2026-12-28',
      dias: 10,
      diasAnteriores: 2,
      valor: '500000',
    });
    expect(turnos.sincronizarNovedad).toHaveBeenCalledWith('tx', 'fk_vacacion', 21, 5);
  });

  it('guardar con fk_solicitud: la solicitud del libro queda liquidada en la misma transacción', async () => {
    const { servicio, solicitudes } = crear();
    await servicio.guardar(actor, {
      rows: [{ fk_user: 3, inicioVacaciones: '2026-12-14', dias: 10, fk_solicitud: 4 }],
    });
    expect(solicitudes.marcarLiquidada).toHaveBeenCalledWith('tx', {
      idSolicitud: 4,
      idVacacion: 21,
      idUsuario: 3,
      idActor: 5,
      ahora: '2026-12-08 09:30:00',
      inicio: '2026-12-14',
      dias: 10,
    });
    const otro = crear();
    await otro.servicio.guardar(actor, {
      rows: [{ fk_user: 3, inicioVacaciones: '2026-12-14', dias: 10, fk_solicitud: null }],
    });
    expect(otro.solicitudes.marcarLiquidada).not.toHaveBeenCalled();
  });

  it('guardar: aviso de la licencia que corre el fin', async () => {
    const { servicio } = crear({
      diasLicencia: vi.fn(async () => new Set(['2026-12-16', '2026-12-17'])),
    });
    const r = await servicio.guardar(actor, {
      rows: [{ fk_user: 3, inicioVacaciones: '2026-12-14T05:00:00.000Z', dias: 10 }],
    });
    expect(r.message).toBe(
      'Vacaciones registradas correctamente. Ana Pérez tiene una licencia dentro de estas vacaciones: 2 día(s) hábil(es) se corren y terminan el 30/12/2026.',
    );
  });

  it('guardar: lote vacío, datos faltantes, empleado ajeno, sin jornada o cruzada', async () => {
    const { servicio, repo } = crear();
    expect(await error(servicio.guardar(actor, { rows: [] }))).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.guardar(actor, {
          rows: [{ fk_user: 3, dias: 0, inicioVacaciones: '2026-12-14' }],
        }),
      ),
    ).toEqual({ status: 400, error: 'Faltan la fecha de inicio o los días a tomar de Ana Pérez.' });
    repo.empleado.mockResolvedValueOnce(null as unknown as typeof empleado);
    expect(
      await error(
        servicio.guardar(actor, {
          rows: [{ fk_user: 9, dias: 2, inicioVacaciones: '2026-12-14' }],
        }),
      ),
    ).toMatchObject({ status: 404 });
    repo.empleado.mockResolvedValueOnce({ ...empleado, semanaHabil: null as unknown as number });
    expect(
      await error(
        servicio.guardar(actor, {
          rows: [{ fk_user: 3, dias: 2, inicioVacaciones: '2026-12-14' }],
        }),
      ),
    ).toMatchObject({ status: 400 });
    repo.haySolapada.mockResolvedValueOnce(true);
    expect(
      await error(
        servicio.guardar(actor, {
          rows: [{ fk_user: 3, dias: 2, inicioVacaciones: '2026-12-14' }],
        }),
      ),
    ).toEqual({
      status: 409,
      error: 'Ana Pérez ya tiene vacaciones registradas entre 2026-12-14 y 2026-12-15.',
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('eliminar: libera Turnos y avisa la nómina en borrador', async () => {
    const { servicio, repo, turnos, solicitudes } = crear({
      pagosNomina: vi.fn(async () => [{ ref: 'NOM-7', status: 1, dias: '3' }]),
    });
    expect(await servicio.eliminar(actor, 8)).toEqual({
      status: 200,
      message:
        'Registro de vacaciones eliminado correctamente. La nómina en borrador NOM-7 la incluía: vuelve a guardarla.',
    });
    expect(repo.vacacion).toHaveBeenCalledWith('tx', 8, true);
    expect(repo.borrar).toHaveBeenCalledWith('tx', 8);
    expect(turnos.liberarNovedad).toHaveBeenCalledWith('tx', 'fk_vacacion', 8, 5);
    // Su solicitud del libro vuelve a quedar aprobada por liquidar
    expect(solicitudes.liberarLiquidacion).toHaveBeenCalledWith('tx', 8, 5, '2026-12-08 09:30:00');
  });

  it('eliminar: no existe 404; anticipo o nómina validada 409', async () => {
    const nada = crear({ vacacion: vi.fn(async () => null) });
    expect(await error(nada.servicio.eliminar(actor, 8))).toMatchObject({ status: 404 });
    const anticipada = crear({
      vacacion: vi.fn(async () => ({ ...vacacion, fkEgreso: 4, egresoEstado: 10 })),
    });
    expect(await error(anticipada.servicio.eliminar(actor, 8))).toMatchObject({ status: 409 });
    const validada = crear({
      pagosNomina: vi.fn(async () => [{ ref: 'NOM-3', status: 2, dias: '5' }]),
    });
    expect(await error(validada.servicio.eliminar(actor, 8))).toEqual({
      status: 409,
      error: 'No se puede eliminar: la vacación ya se pagó en la nómina validada NOM-3.',
    });
    expect(validada.repo.borrar).not.toHaveBeenCalled();
  });

  it('anticipo: valores, provisión hasta su saldo y el resto al gasto', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.liquidarAnticipo(actor, 8, { retencion: '0' });
    expect(r).toMatchObject({
      status: 1,
      valor: '500000',
      dias_descanso: 5,
      valor_descanso: '250000',
      total: '750000',
      salud: '30000',
      pension: '30000',
      neto: '690000',
      aporte_pension_empresa: '90000',
      aporte_caja: '30000',
      provision_usada: '300000',
      gasto: '200000',
      saldo_provision: '300000',
    });
    expect(repo.saldoProvision).toHaveBeenCalledWith('db', '261005', 3);
  });

  it('anticipo: módulo sin reinicializar, nómina validada o sin rol: 409', async () => {
    const sinTabla = crear({ columnasAnticipo: vi.fn(async () => false) });
    expect(await error(sinTabla.servicio.liquidarAnticipo(actor, 8, {}))).toMatchObject({
      status: 409,
    });
    const validada = crear({ nominaValidadaSolapada: vi.fn(async () => 'NOM-9') });
    expect(await error(validada.servicio.liquidarAnticipo(actor, 8, {}))).toMatchObject({
      status: 409,
    });
    const sinRol = crear({
      empleadoAnticipo: vi.fn(async () => ({
        salario: '1500000',
        tipoContrato: 104,
        tipoContratoTexto: '',
        pensionado: false,
        pensionadoDescuentaSalud: false,
        rol: null,
        eps: { id: null, nombre: null },
        afp: { id: null, nombre: null },
        caja: { id: null, nombre: null },
      })),
      cuentasConcepto: vi.fn(async () => null),
    });
    expect(await error(sinRol.servicio.liquidarAnticipo(actor, 8, {}))).toEqual({
      status: 409,
      error:
        'El empleado Ana Pérez no tiene Rol de nómina asignado; asígnalo en su ficha de usuario.',
      sin_rol: true,
      fk_user: 3,
    });
    expect(
      await error(crear().servicio.liquidarAnticipo(actor, 8, { retencion: 'x' })),
    ).toMatchObject({
      status: 400,
    });
  });

  it('festivos por año y tarjetas', async () => {
    const { servicio } = crear();
    expect(await servicio.festivos()).toEqual({ '2026': { '2026-12-25': 'Navidad' } });
    expect(await servicio.estadisticas(actor)).toEqual({
      empleados: 4,
      total_registros: 9,
      pendientes_pago: 2,
      valor_pendiente: '$1.234.567',
    });
  });
});
