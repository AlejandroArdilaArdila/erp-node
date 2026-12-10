import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { GruposPermisosService, SesionWebService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import request from 'supertest';
import { PuestosTrabajoRepositorio } from '../../../libs/domain/src/fabricacion/puestos-trabajo.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const BORRADOR = 'b'.repeat(64);
const SIN_PERMISO = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const TOKENS: Record<string, number> = {
  [LECTOR]: 5,
  [EDITOR]: 6,
  [BORRADOR]: 7,
  [SIN_PERMISO]: 8,
};
const PERMISOS: Record<number, string[]> = {
  5: ['workstation.workstation.read'],
  6: ['workstation.workstation.read', 'workstation.workstation.write'],
  7: ['workstation.workstation.read', 'workstation.workstation.delete'],
  8: ['bom.read', 'mrp.read'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: TOKENS[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};

/** Como en mercavil031126: un puesto humano con el grupo SUPERVISORES y sin tarifas. */
const PUESTO = {
  id: 1,
  ref: 'WKSTATION-0001',
  etiqueta: 'PRUEBA',
  tipo: 'HUMAN',
  operarios: 1,
  tarifaOperario: null as string | null,
  tarifaMaquina: null as string | null,
  estado: 1,
  creado: '2026-11-25 16:51:53',
  modificado: '2026-11-25 16:51:53',
  creadoPor: 'admin',
  modificadoPor: null,
};
const repositorio = {
  ejecutorLectura: () => 'DB',
  consultar: vi.fn(async () => ({ filas: [{ ...PUESTO, grupos: 'SUPERVISORES' }], total: 1 })),
  puesto: vi.fn(async (_e: unknown, id: number) =>
    id === 1 || id === 2 || id === 3 ? { ...PUESTO, id } : null,
  ),
  grupos: vi.fn(async () => [{ id: 8, nombre: 'SUPERVISORES' }]),
  recursos: vi.fn(async () => []),
  recursosDisponibles: vi.fn(async () => []),
  siguienteRef: vi.fn(async () => 'WKSTATION-0002'),
  refEnUso: vi.fn(
    async (_e: unknown, ref: string, _entity: number, excepto: number | null) =>
      ref === 'WKSTATION-0001' && excepto !== 1,
  ),
  recursosExistentes: vi.fn(async () => []),
  bloquear: vi.fn(async () => undefined),
  crear: vi.fn(async () => 2),
  actualizar: vi.fn(async () => undefined),
  cambiarEstado: vi.fn(async () => undefined),
  reemplazarGrupos: vi.fn(async () => undefined),
  reemplazarRecursos: vi.fn(async () => undefined),
  /** El 3 lo usan dos líneas de una lista de materiales. */
  usos: vi.fn(async (_e: unknown, id: number) => ({
    productos: 0,
    lineasLista: id === 3 ? 2 : 0,
    lineasOrden: 0,
  })),
  eliminar: vi.fn(async () => undefined),
};
const transacciones = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
};
const grupos = { listarGrupos: vi.fn(async () => [{ id: 8, nombre: 'SUPERVISORES' }]) };
const constantes = { valores: vi.fn(async () => new Map<string, string>()) };

describe('Puestos de trabajo web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PuestosTrabajoRepositorio, repositorio],
        [TransaccionesLegado, transacciones],
        [GruposPermisosService, grupos],
        [ConstantesService, constantes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const BASE = '/api/web/fabricacion/puestos-trabajo';

  it('listado y ficha con workstation.workstation.read', async () => {
    await con(http().post(`${BASE}/consulta`), LECTOR)
      .send({ filtros: [{ campo: 'tipo', operador: 'igual', valores: ['HUMAN'] }] })
      .expect(200);
    expect(repositorio.consultar).toHaveBeenCalledWith(
      {
        desde: 0,
        cantidad: 50,
        orden: null,
        filtros: [{ campo: 'tipo', operador: 'igual', valores: ['HUMAN'] }],
      },
      1,
    );
    await con(http().post(`${BASE}/consulta`), LECTOR)
      .send({ filtros: [{ campo: 'nota', operador: 'igual', valores: ['x'] }] })
      .expect(400);
    const r = await con(http().get(`${BASE}/1`), LECTOR).expect(200);
    expect(r.body).toMatchObject({
      ref: 'WKSTATION-0001',
      tipo: 'HUMAN',
      grupos: [{ id: 8, nombre: 'SUPERVISORES' }],
      recursos: [],
    });
    const no = await con(http().get(`${BASE}/99`), LECTOR).expect(404);
    expect((no.body as { error: string }).error).toBe('El puesto de trabajo no existe.');
  });

  it('crear: ref de la numeración bajo candado; ref repetida → 409', async () => {
    const r = await con(http().post(BASE), EDITOR)
      .send({ etiqueta: 'Ensamble', tipo: 'BOTH', tarifaOperario: '12500', grupos: [8] })
      .expect(201);
    expect((r.body as { id: number }).id).toBe(2);
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'puestos-trabajo',
      expect.any(Function),
    );
    expect(repositorio.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        ref: 'WKSTATION-0002',
        tarifaOperario: '12500',
        tarifaMaquina: null,
        estado: 1,
        entity: 1,
        idUsuario: 6,
      }),
    );
    expect(repositorio.reemplazarGrupos).toHaveBeenCalledWith('TX', 2, [8]);

    const rep = await con(http().post(BASE), EDITOR)
      .send({ ref: 'WKSTATION-0001', etiqueta: 'Otro', tipo: 'HUMAN' })
      .expect(409);
    expect((rep.body as { error: string }).error).toBe(
      'Ya existe un puesto de trabajo con la referencia WKSTATION-0001.',
    );
    await con(http().post(BASE), EDITOR).send({ etiqueta: 'X', tipo: 'ROBOT' }).expect(400);
  });

  it('editar y cambiar estado', async () => {
    await con(http().put(`${BASE}/1`), EDITOR)
      .send({ ref: 'WKSTATION-0001', etiqueta: 'Corte', tipo: 'MACHINE', tarifaMaquina: 3000.5 })
      .expect(200);
    expect(repositorio.refEnUso).toHaveBeenCalledWith('TX', 'WKSTATION-0001', 1, 1);
    expect(repositorio.actualizar).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({ etiqueta: 'Corte', tipo: 'MACHINE', tarifaMaquina: '3000.5' }),
    );
    // Grupos omitidos: se conservan.
    expect(repositorio.reemplazarGrupos).not.toHaveBeenCalled();
    await con(http().put(`${BASE}/1/estado`), EDITOR)
      .send({ activo: false })
      .expect(200);
    expect(repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 1, 0);
  });

  it('eliminar: libre → 204; usado por una lista de materiales → 409 con el detalle', async () => {
    await con(http().delete(`${BASE}/2`), BORRADOR).expect(204);
    expect(repositorio.eliminar).toHaveBeenCalledWith('TX', 2);
    const r = await con(http().delete(`${BASE}/3`), BORRADOR).expect(409);
    expect(r.body).toMatchObject({
      error:
        'No se puede eliminar el puesto WKSTATION-0001: lo usan 2 líneas de listas de materiales. Desactívelo o quítelo de allí primero.',
      usos: { productos: 0, lineasLista: 2, lineasOrden: 0 },
    });
    expect(repositorio.eliminar).toHaveBeenCalledTimes(1);
  });

  it('permisos: 403 sin read, sin write o sin delete; 401 sin sesión', async () => {
    await con(http().post(`${BASE}/consulta`), SIN_PERMISO)
      .send({})
      .expect(403);
    await con(http().get(`${BASE}/1`), SIN_PERMISO).expect(403);
    await con(http().post(BASE), LECTOR).send({ etiqueta: 'X', tipo: 'HUMAN' }).expect(403);
    await con(http().put(`${BASE}/1`), LECTOR)
      .send({})
      .expect(403);
    await con(http().put(`${BASE}/1/estado`), BORRADOR)
      .send({ activo: true })
      .expect(403);
    await con(http().get(`${BASE}/opciones`), LECTOR).expect(403);
    await con(http().delete(`${BASE}/2`), EDITOR).expect(403);
    expect(repositorio.puesto).not.toHaveBeenCalled();
    expect(repositorio.crear).not.toHaveBeenCalled();
    expect(repositorio.eliminar).not.toHaveBeenCalled();
    await http().get(`${BASE}/1`).set('x-erp-web', '1').expect(401);
  });

  it('opciones con write: grupos, recursos y siguiente ref', async () => {
    const r = await con(http().get(`${BASE}/opciones`), EDITOR).expect(200);
    expect(r.body).toEqual({
      grupos: [{ id: 8, nombre: 'SUPERVISORES' }],
      recursos: [],
      siguienteRef: 'WKSTATION-0002',
    });
  });
});
