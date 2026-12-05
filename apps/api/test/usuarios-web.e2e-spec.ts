import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { TransaccionesLegado } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { AdministracionUsuariosRepositorio } from '../../../libs/domain/src/auth/administracion-usuarios.repositorio.js';
import { ReferenciasUsuarioRepositorio } from '../../../libs/domain/src/auth/referencias-usuario.repositorio.js';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['user.user.lire'],
  6: ['user.user.lire', 'user.user.creer', 'user.user.supprimer', 'user.user.password'],
};

const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === EDITOR
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) =>
    (PERMISOS[u.id] ?? []).some((x) => x === p || x.startsWith(`${p}.`)),
  ),
};

const FICHA = {
  id: 9,
  login: 'cajero',
  nombre: 'Ana',
  apellido: null,
  correo: null,
  cargo: null,
  admin: false,
  empleado: true,
  activo: true,
  ultimoIngreso: null,
  telefono: null,
  movil: null,
  idSupervisor: null,
  supervisor: null,
  creado: null,
  modificado: null,
  ultimoCambioClave: null,
  grupos: [],
};

const repo = {
  ejecutorLectura: vi.fn(() => 'DB'),
  listar: vi.fn(async () => [FICHA]),
  ficha: vi.fn(async (_ej: unknown, id: number) => (id === 9 || id === 42 ? FICHA : null)),
  loginEnUso: vi.fn(async () => false),
  existeUsuario: vi.fn(async () => true),
  otrosAdminsActivos: vi.fn(async () => 1),
  bloquear: vi.fn(),
  crear: vi.fn(async () => 42),
  actualizar: vi.fn(),
  cambiarEstado: vi.fn(),
  cambiarClave: vi.fn(),
  cerrarSesiones: vi.fn(),
  eliminar: vi.fn(),
  registrarEvento: vi.fn(),
};
const referencias = { registrosDe: vi.fn(async () => ({ tablas: ['facture'], sinRevisar: [] })) };

describe('Usuarios web (e2e): /api/web/usuarios', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [AdministracionUsuariosRepositorio, repo],
        [ReferenciasUsuarioRepositorio, referencias],
        [TransaccionesLegado, { ejecutar: async (fn: (tx: unknown) => unknown) => fn('TX') }],
        [ConstantesService, { valores: async () => new Map() }],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');

  it('listado y ficha con user.user.lire; sin claves en la respuesta', async () => {
    const lista = await con(http().get('/api/web/usuarios'), LECTOR).expect(200);
    expect(lista.body.usuarios[0].login).toBe('cajero');
    const ficha = await con(http().get('/api/web/usuarios/9'), LECTOR).expect(200);
    expect(JSON.stringify(ficha.body)).not.toMatch(/pass|api_key|pin/i);
    await con(http().get('/api/web/usuarios/77'), LECTOR).expect(404);
    await con(http().get('/api/web/usuarios/abc'), LECTOR).expect(400);
  });

  it('crear, editar, desactivar, clave y eliminar exigen su permiso (403 al lector)', async () => {
    await con(http().post('/api/web/usuarios'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/usuarios/9'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/usuarios/9/estado'), LECTOR).send({ activo: false }).expect(403);
    await con(http().put('/api/web/usuarios/9/clave'), LECTOR).send({ clave: 'x' }).expect(403);
    await con(http().get('/api/web/usuarios/9/eliminable'), LECTOR).expect(403);
    await con(http().delete('/api/web/usuarios/9'), LECTOR).expect(403);
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('cambiar datos sin la cabecera x-erp-web: 403', async () => {
    await http()
      .post('/api/web/usuarios')
      .set('Cookie', `erp_sesion=${EDITOR}`)
      .send({ login: 'x', clave: 'Clave-Segura-1' })
      .expect(403);
  });

  it('crear: 201 con la ficha; 400 con datos inválidos', async () => {
    const res = await con(http().post('/api/web/usuarios'), EDITOR)
      .send({ login: 'nuevo', nombre: 'Nuevo', clave: 'Clave-Segura-1' })
      .expect(201);
    expect(res.body.id).toBe(9);
    const malo = await con(http().post('/api/web/usuarios'), EDITOR)
      .send({ login: 'nuevo', clave: 'corta' })
      .expect(400);
    expect(malo.body.error).toBe('La clave debe tener al menos 8 caracteres.');
  });

  it('desactivar y clave: 200 y 204', async () => {
    await con(http().put('/api/web/usuarios/9/estado'), EDITOR).send({ activo: false }).expect(200);
    await con(http().put('/api/web/usuarios/9/clave'), EDITOR)
      .send({ clave: 'Otra-Clave-22' })
      .expect(204);
  });

  it('eliminar con registros: eliminable=false y DELETE 409 con el motivo', async () => {
    const r = await con(http().get('/api/web/usuarios/9/eliminable'), EDITOR).expect(200);
    expect(r.body).toEqual({
      eliminable: false,
      motivos: ['Tiene registros en: facturas de venta. Desactívelo en su lugar.'],
    });
    const d = await con(http().delete('/api/web/usuarios/9'), EDITOR).expect(409);
    expect(d.body.error).toContain('facturas de venta');
    expect(repo.eliminar).not.toHaveBeenCalled();
  });
});
