import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { HorasExtraRepositorio, SolicitudFila } from './horas-extra.repositorio.js';
import { HorasExtraService, horasEntre } from './horas-extra.service.js';

const actor = { id: 5, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const fila: SolicitudFila = {
  id: 8,
  idUsuario: 3,
  nombres: 'Ana',
  apellidos: 'Pérez',
  fecha: '2026-12-05',
  desde: '18:00',
  hasta: '20:30',
  actividad: 'Inventario',
  estado: 'pendiente',
  horasAprobadas: null,
  idAprobador: null,
  aprobadorNombres: null,
  aprobadorApellidos: null,
  fechaAprobacion: null,
  comentarioAprobacion: null,
  fechaCreacion: '2026-12-05 21:00:00',
};

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    listar: vi.fn(async () => [fila]),
    paraDecidir: vi.fn(async () => ({ estado: 'pendiente', desde: '18:00', hasta: '20:30' })),
    decidir: vi.fn(async () => undefined),
    empleados: vi.fn(async () => [{ id: 3, text: 'Ana Pérez' }]),
    ...sobre,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const parametros = { idGrupoNomina: vi.fn(async () => 12) };
  const servicio = new HorasExtraService(
    repo as unknown as HorasExtraRepositorio,
    transacciones,
    { ahora: () => new Date(2026, 11, 8, 9, 30, 0) },
    parametros as unknown as ParametrosNominaService,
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

describe('HorasExtraService (api_aprobacionhoras)', () => {
  it('horas entre dos horas, cruzando la medianoche', () => {
    expect(horasEntre('18:00', '20:30').toString()).toBe('2.5');
    expect(horasEntre('08:00', '08:20').toString()).toBe('0.33');
    // Corrige Dolibarr: daba -3 (strtotime del mismo día)
    expect(horasEntre('22:00', '01:00').toString()).toBe('3');
  });

  it('muestra la actividad como texto (HTML del editor o escapada desde Mi jornada)', async () => {
    const { servicio } = crear({
      listar: vi.fn(async () => [
        { ...fila, actividad: '<p>Conteo &amp; cierre</p>' },
        { ...fila, id: 9, actividad: 'Caja &lt;2&gt;<br>Segunda' },
      ]),
    });
    const [a, b] = await servicio.pendientes('2026-12-01', '2026-12-31');
    expect(a?.actividad).toBe('Conteo & cierre');
    expect(b?.actividad).toBe('Caja <2>\nSegunda');
  });

  it('listados con el mismo formato del PHP', async () => {
    const { servicio, repo } = crear();
    const [s] = await servicio.pendientes('2026-12-01', '2026-12-31');
    expect(repo.listar).toHaveBeenCalledWith(['pendiente'], '2026-12-01', '2026-12-31');
    expect(s).toMatchObject({
      id: 8,
      fk_user: 3,
      empleado: 'Ana Pérez',
      hora_desde: '18:00',
      horas_solicitadas: '2.5',
      horas_aprobadas: null,
      aprobador: '',
    });
    await servicio.historial();
    expect(repo.listar).toHaveBeenLastCalledWith(['aprobado', 'rechazado'], null, null);
    expect(await error(servicio.historial('05/12/2026'))).toMatchObject({ status: 400 });
  });

  it('aprobar: guarda las horas, quién y la hora local', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.aprobar(actor, 8, { horas_aprobadas: 2, comentario: 'ok' })).toEqual({
      status: 'ok',
    });
    expect(repo.decidir).toHaveBeenCalledWith('tx', {
      id: 8,
      estado: 'aprobado',
      horas: '2',
      idAprobador: 5,
      ahora: '2026-12-08 09:30:00',
      comentario: 'ok',
    });
  });

  it('aprobar: horas inválidas o más de las solicitadas 400', async () => {
    const { servicio, repo } = crear();
    expect(await error(servicio.aprobar(actor, 8, {}))).toMatchObject({ status: 400 });
    expect(await error(servicio.aprobar(actor, 8, { horas_aprobadas: -1 }))).toMatchObject({
      status: 400,
    });
    expect(await error(servicio.aprobar(actor, 8, { horas_aprobadas: '1.234' }))).toMatchObject({
      status: 400,
    });
    expect(await error(servicio.aprobar(actor, 8, { horas_aprobadas: '3' }))).toEqual({
      status: 400,
      error: 'No se pueden aprobar más horas de las solicitadas (2.5).',
    });
    expect(repo.decidir).not.toHaveBeenCalled();
  });

  it('ya decidida 409; no existe 404', async () => {
    const decidida = crear({
      paraDecidir: vi.fn(async () => ({ estado: 'aprobado', desde: '18:00', hasta: '20:00' })),
    });
    expect(await error(decidida.servicio.rechazar(actor, 8, {}))).toEqual({
      status: 409,
      error: 'Esta solicitud ya había sido decidida',
    });
    const nada = crear({ paraDecidir: vi.fn(async () => null) });
    expect(await error(nada.servicio.aprobar(actor, 8, { horas_aprobadas: 1 }))).toMatchObject({
      status: 404,
    });
  });

  it('rechazar: 0 horas', async () => {
    const { servicio, repo } = crear();
    await servicio.rechazar(actor, 8, { comentario: 'No autorizadas' });
    expect(repo.decidir).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ estado: 'rechazado', horas: '0', comentario: 'No autorizadas' }),
    );
  });

  it('empleados para el selector', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.empleados(actor, '  an ')).toEqual({
      results: [{ id: 3, text: 'Ana Pérez' }],
    });
    expect(repo.empleados).toHaveBeenCalledWith(12, 1, 'an');
  });
});
