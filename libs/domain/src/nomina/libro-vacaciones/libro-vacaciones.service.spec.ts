import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { VacacionesService } from '../vacaciones/vacaciones.service.js';
import { LibroVacacionesService } from './libro-vacaciones.service.js';
import type {
  FilaSolicitud,
  SolicitudesVacacionesRepositorio,
} from './solicitudes-vacaciones.repositorio.js';

const empleado = { id: 3, login: 'ana', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const jefe = { id: 9, login: 'rrhh', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const solicitud = (sobre: Partial<FilaSolicitud> = {}): FilaSolicitud => ({
  id: 12,
  idUsuario: 3,
  empleado: 'Ana Pérez',
  cedula: '123',
  centroCosto: 'Caja',
  idCentroCosto: 4,
  fechaInicio: '2026-12-14',
  dias: 10,
  fechaFin: '2026-12-28',
  fechaRegreso: '2026-12-29',
  comentario: '',
  estado: 'pendiente',
  sugeridaInicio: null,
  sugeridaDias: null,
  sugeridaFin: null,
  sugeridaRegreso: null,
  aprobador: '',
  fechaDecision: null,
  comentarioAprobador: '',
  creador: 'Ana Pérez',
  idCreador: 3,
  fechaCreacion: '2026-12-01 08:00:00',
  idVacacion: null,
  ...sobre,
});

function crear(estadoTrasBloqueo = 'pendiente', sobre: Partial<FilaSolicitud> = {}) {
  const orden: string[] = [];
  const repo = {
    disponible: vi.fn(async () => true),
    ejecutorLectura: () => 'db',
    empleado: vi.fn(async (_ej: unknown, id: number) => ({
      id,
      nombre: 'Ana Pérez',
      genero: null,
      fechaIngreso: '2025-01-10',
      cedula: '123',
      idCentroCosto: 4,
      centroCosto: 'Caja',
      semanaHabil: 2,
      diaDescanso: null,
    })),
    empleados: vi.fn(async () => []),
    bloquearEmpleado: vi.fn(async () => {
      orden.push('empleado');
    }),
    solicitud: vi.fn(async (_ej: unknown, _id: number, _e: number, bloquear = false) => {
      if (bloquear) orden.push('solicitud');
      return solicitud({
        ...sobre,
        estado: bloquear ? estadoTrasBloqueo : (sobre.estado ?? 'pendiente'),
      });
    }),
    comprometidos: vi.fn(async () => 10),
    vacacionCruzada: vi.fn(async () => null),
    abiertasDe: vi.fn(async () => []),
    crucesCentro: vi.fn(async () => []),
    delEmpleado: vi.fn(async () => [solicitud()]),
    listar: vi.fn(async () => [solicitud()]),
    contarPorEstado: vi.fn(async () => ({ pendiente: 1 })),
    eventosCalendario: vi.fn(async () => []),
    historial: vi.fn(async () => []),
    insertar: vi.fn(async () => 40),
    actualizar: vi.fn(async () => 1),
    registrarPaso: vi.fn(async () => undefined),
  };
  const vacaciones = {
    empleadoParaProgramar: vi.fn(async () => ({ id: 3 })),
    programar: vi.fn(async () => ({ ultimoDia: '2026-12-28', regreso: '2026-12-29' })),
    saldoA: vi.fn(async () => ({ causados: 15, tomados: 0 })),
  };
  const parametros = { idGrupoNomina: vi.fn(async () => 7) };
  const transacciones = { ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('tx')) };
  const servicio = new LibroVacacionesService(
    repo as unknown as SolicitudesVacacionesRepositorio,
    vacaciones as unknown as VacacionesService,
    parametros as unknown as ParametrosNominaService,
    transacciones as unknown as TransaccionesLegado,
    { ahora: () => new Date(2026, 11, 11, 9, 30, 0) },
  );
  return { servicio, repo, vacaciones, orden };
}

describe('LibroVacacionesService: permisos como LibrovacacionesApi', () => {
  it('sin aprobar: solo lo propio; con aprobar: otros, bandeja, calendario y decisiones', async () => {
    const { servicio } = crear();
    const ctx = await servicio.contexto(empleado, false, {});
    expect(ctx.saldo).toEqual({ causados: 15, tomados: 0, comprometidos: 10, disponibles: 5 });
    for (const p of [
      servicio.contexto(empleado, false, { fk_user: 8 }),
      servicio.crear(empleado, false, { fk_user: 8, inicio: '2026-12-14', dias: 5 }),
      servicio.bandeja(empleado, false, {}),
      servicio.calendario(empleado, false, { desde: '2026-12-01', hasta: '2026-12-31' }),
      servicio.empleados(empleado, false),
      servicio.aprobar(empleado, false, { id: 12 }),
      servicio.sugerir(empleado, false, { id: 12, inicio: '2027-01-11', dias: 10 }),
      servicio.rechazar(empleado, false, { id: 12, comentario: 'no' }),
    ]) {
      await expect(p).rejects.toMatchObject({
        status: 403,
        response: { error: 'No tienes permiso para aprobar vacaciones.' },
      });
    }
    await expect(servicio.contexto(jefe, true, { fk_user: 3 })).resolves.toMatchObject({
      empleado: { id: 3 },
    });
  });

  it('la solicitud de otro empleado solo con aprobar (historial, cancelar)', async () => {
    const { servicio } = crear();
    const otro = { ...empleado, id: 8 };
    await expect(servicio.historial(otro, false, { id: 12 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(servicio.historial(jefe, true, { id: 12 })).resolves.toEqual([]);
  });

  it('503 si faltan las tablas del libro', async () => {
    const { servicio, repo } = crear();
    repo.disponible.mockResolvedValue(false);
    await expect(servicio.contexto(empleado, false, {})).rejects.toMatchObject({ status: 503 });
  });
});

describe('LibroVacacionesService: acciones', () => {
  it('crear: bloquea al empleado, calcula con Crear vacaciones y deja el paso "creada"', async () => {
    const { servicio, repo, vacaciones, orden } = crear();
    const r = await servicio.crear(empleado, false, {
      inicio: '2026-12-14',
      dias: 10,
      comentario: ' Fin de año ',
    });
    expect(r.id).toBe(40);
    expect(orden[0]).toBe('empleado');
    expect(vacaciones.programar).toHaveBeenCalledWith('tx', { id: 3 }, '2026-12-14', 10);
    expect(repo.insertar).toHaveBeenCalledWith('tx', {
      entidad: 1,
      ahora: '2026-12-11 09:30:00',
      idCreador: 3,
      idUsuario: 3,
      inicio: '2026-12-14',
      dias: 10,
      fin: '2026-12-28',
      regreso: '2026-12-29',
      comentario: 'Fin de año',
    });
    expect(repo.registrarPaso).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idSolicitud: 40, accion: 'creada', comentario: 'Fin de año' }),
    );
    // 15 causados − 10 comprometidos = 5 disponibles: pedir 10 es anticipar.
    expect(r.avisos).toEqual([
      'Pide 10 días y tiene 5 disponibles: serían vacaciones anticipadas.',
    ]);
  });

  it('crear por otro deja "creada_por_rrhh"; el empleado no pide fechas pasadas y RR. HH. sí', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.crear(empleado, false, { inicio: '2026-12-10', dias: 3 }),
    ).rejects.toMatchObject({
      status: 400,
      response: { error: 'La fecha de inicio no puede ser anterior a hoy.' },
    });
    await servicio.crear(jefe, true, { fk_user: 3, inicio: '2026-12-10', dias: 3 });
    expect(repo.registrarPaso).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ accion: 'creada_por_rrhh', idUsuario: 9 }),
    );
  });

  it('crear rechaza el cruce con vacaciones registradas', async () => {
    const { servicio, repo } = crear();
    repo.vacacionCruzada.mockResolvedValue({ inicio: '2026-12-20', fin: '2026-12-31' } as never);
    await expect(
      servicio.crear(empleado, false, { inicio: '2026-12-14', dias: 10 }),
    ).rejects.toMatchObject({
      response: {
        error:
          'Ya hay vacaciones registradas del 20/12/2026 al 31/12/2026 que se cruzan con estas fechas.',
      },
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('aprobar: bloquea empleado → solicitud, guarda la decisión y NO crea la vacación', async () => {
    const { servicio, repo, orden } = crear();
    await servicio.aprobar(jefe, true, { id: 12, comentario: 'ok' });
    expect(orden).toEqual(['empleado', 'solicitud']);
    expect(repo.actualizar).toHaveBeenCalledWith('tx', 12, expect.anything(), [
      'pendiente',
      'sugerida',
    ]);
    expect(repo.registrarPaso).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ accion: 'aprobada', inicio: '2026-12-14', dias: 10, idUsuario: 9 }),
    );
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('aprobación simultánea: la segunda ve el estado ya cambiado con la fila bloqueada', async () => {
    const { servicio, repo } = crear('aprobada');
    await expect(servicio.aprobar(jefe, true, { id: 12 })).rejects.toMatchObject({
      status: 400,
      response: { error: 'No se puede aprobar una solicitud en estado "Aprobada".' },
    });
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(repo.registrarPaso).not.toHaveBeenCalled();
  });

  it('si el UPDATE no cambia la fila es 409 y no deja paso', async () => {
    const { servicio, repo } = crear();
    repo.actualizar.mockResolvedValue(0);
    await expect(servicio.aprobar(jefe, true, { id: 12 })).rejects.toMatchObject({
      status: 409,
      response: { error: 'La solicitud cambió mientras la revisabas. Vuelve a cargarla.' },
    });
    expect(repo.registrarPaso).not.toHaveBeenCalled();
  });

  it('rechazar exige motivo; sugerir no acepta fechas pasadas', async () => {
    const { servicio } = crear();
    await expect(servicio.rechazar(jefe, true, { id: 12, comentario: '  ' })).rejects.toMatchObject(
      { response: { error: 'Escribe el motivo del rechazo.' } },
    );
    await expect(
      servicio.sugerir(jefe, true, { id: 12, inicio: '2026-12-01', dias: 5 }),
    ).rejects.toMatchObject({
      response: { error: 'La fecha sugerida no puede ser anterior a hoy.' },
    });
  });

  it('aceptar la sugerida: "sugerencia_aceptada" del empleado, "sugerencia_aprobada" de RR. HH.', async () => {
    const sugerida = { estado: 'sugerida', sugeridaInicio: '2027-01-11', sugeridaDias: 8 };
    for (const [actor, puede, accion] of [
      [empleado, false, 'sugerencia_aceptada'],
      [jefe, true, 'sugerencia_aprobada'],
    ] as const) {
      const { servicio, repo, vacaciones } = crear('sugerida', sugerida);
      await servicio.aceptar(actor, puede, { id: 12 });
      expect(vacaciones.programar).toHaveBeenCalledWith('tx', { id: 3 }, '2027-01-11', 8);
      expect(repo.registrarPaso).toHaveBeenCalledWith(
        'tx',
        expect.objectContaining({ accion, inicio: '2027-01-11', dias: 8 }),
      );
    }
  });

  it('proponer sobre una sugerida es contrapropuesta; cancelar una liquidada no se puede', async () => {
    const a = crear('sugerida', { estado: 'sugerida' });
    await a.servicio.proponer(empleado, false, { id: 12, inicio: '2027-02-01', dias: 10 });
    expect(a.repo.registrarPaso).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ accion: 'contrapropuesta' }),
    );
    const b = crear('liquidada');
    await expect(b.servicio.cancelar(empleado, false, { id: 12 })).rejects.toMatchObject({
      response: { error: 'No se puede cancelar una solicitud en estado "Liquidada".' },
    });
  });
});
