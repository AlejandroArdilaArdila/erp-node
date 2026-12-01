import type { NestExpressApplication } from '@nestjs/platform-express';
import { GruposPermisosService, PestanasUsuarioService, SesionWebService } from '@erp/domain/auth';
import { Readable } from 'node:stream';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['user.user.lire'],
  6: ['user.user.lire', 'user.user.creer', 'user.user.supprimer'],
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
  perfil: vi.fn(async (u: { id: number }) => ({ usuario: u, permisos: PERMISOS[u.id] ?? [] })),
};

const VISTA = { administrador: false, editable: true, motivo: null, modulos: [] };
const grupos = {
  permisosDeUsuario: vi.fn(async () => VISTA),
  permisosDeGrupo: vi.fn(async () => VISTA),
  cambiarPermisos: vi.fn(async () => VISTA),
  gruposDeUsuario: vi.fn(async () => [{ id: 7, nombre: 'Cajeros' }]),
  cambiarMiembro: vi.fn(async () => undefined),
  listarGrupos: vi.fn(async () => []),
  fichaGrupo: vi.fn(async () => ({ id: 7, nombre: 'Cajeros', miembrosLista: [] })),
  crearGrupo: vi.fn(async () => ({ id: 7 })),
  actualizarGrupo: vi.fn(async () => ({ id: 7 })),
  eliminarGrupo: vi.fn(async () => undefined),
};
const pestanas = {
  notas: vi.fn(async () => ({ publica: null, privada: null, editable: true })),
  guardarNotas: vi.fn(async () => ({})),
  eventos: vi.fn(async () => ({ eventos: [], total: 0 })),
  tokens: vi.fn(async () => ({ tokens: [], tieneClaveApi: true, editable: true })),
  revocarToken: vi.fn(async () => ({})),
  documentos: vi.fn(async () => ({ documentos: [], editable: true, maximoBytes: 1 })),
  subirDocumento: vi.fn(async () => ({ documentos: [] })),
  abrirDocumento: vi.fn(async () => ({
    flujo: Readable.from([Buffer.from('PDF')]),
    nombre: 'cédula.pdf',
    tamano: 3,
  })),
  eliminarDocumento: vi.fn(async () => ({ documentos: [] })),
};

describe('Permisos, grupos y pestañas de usuario (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [GruposPermisosService, grupos],
        [PestanasUsuarioService, pestanas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });

  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('permisos: el lector ve; cambiar exige user.user.creer', async () => {
    await con(http().get('/api/web/usuarios/9/permisos'), LECTOR).expect(200);
    await con(http().put('/api/web/usuarios/9/permisos/12'), LECTOR).expect(403);
    await con(http().put('/api/web/grupos/7/permisos/12'), LECTOR).expect(403);
    expect(grupos.cambiarPermisos).not.toHaveBeenCalled();
  });

  it('las rutas por módulo y por permiso llegan a su acción', async () => {
    await con(http().put('/api/web/usuarios/9/permisos/modulo/facture'), EDITOR).expect(200);
    expect(grupos.cambiarPermisos).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 6 }),
      { tipo: 'usuario', id: 9 },
      'conceder',
      { modulo: 'facture' },
    );
    await con(http().delete('/api/web/usuarios/9/permisos/11'), EDITOR).expect(200);
    expect(grupos.cambiarPermisos).toHaveBeenLastCalledWith(
      expect.anything(),
      { tipo: 'usuario', id: 9 },
      'quitar',
      { idPermiso: 11 },
    );
    await con(http().put('/api/web/grupos/7/permisos/modulo/stock'), EDITOR).expect(200);
    expect(grupos.cambiarPermisos).toHaveBeenLastCalledWith(
      expect.anything(),
      { tipo: 'grupo', id: 7 },
      'conceder',
      { modulo: 'stock' },
    );
    await con(http().put('/api/web/usuarios/9/permisos/abc'), EDITOR).expect(400);
  });

  it('grupos: miembros desde las dos fichas; eliminar exige user.user.supprimer', async () => {
    await con(http().put('/api/web/usuarios/9/grupos/7'), EDITOR).expect(204);
    expect(grupos.cambiarMiembro).toHaveBeenLastCalledWith(expect.anything(), 7, 9, 'agregar');
    await con(http().delete('/api/web/grupos/7/miembros/9'), EDITOR).expect(204);
    expect(grupos.cambiarMiembro).toHaveBeenLastCalledWith(expect.anything(), 7, 9, 'quitar');
    await con(http().delete('/api/web/grupos/7'), LECTOR).expect(403);
    await con(http().delete('/api/web/grupos/7'), EDITOR).expect(204);
  });

  it('documentos: subida multipart al servicio y descarga como adjunto con nombre UTF-8', async () => {
    await con(http().post('/api/web/usuarios/9/documentos'), EDITOR)
      .attach('archivo', Buffer.from('hola'), 'cédula.pdf')
      .expect(201);
    const recibido = pestanas.subirDocumento.mock.calls[0] as unknown as [
      unknown,
      number,
      { size: number },
    ];
    expect(recibido[1]).toBe(9);
    expect(recibido[2].size).toBe(4);
    const res = await con(
      http().get('/api/web/usuarios/9/documentos/c%C3%A9dula.pdf'),
      LECTOR,
    ).expect(200);
    expect(res.headers['content-disposition']).toBe("attachment; filename*=UTF-8''c%C3%A9dula.pdf");
    expect(res.headers['content-type']).toBe('application/octet-stream');
  });

  it('notas, eventos y tokens pasan los permisos de quien consulta', async () => {
    await con(http().get('/api/web/usuarios/9/eventos?filtro=sobre&desde=25'), LECTOR).expect(200);
    const [, id, consulta, tiene] = pestanas.eventos.mock.calls[0] as unknown as [
      unknown,
      number,
      { filtro: string },
      (p: string) => boolean,
    ];
    expect([id, consulta.filtro]).toEqual([9, 'sobre']);
    expect(tiene('user.user.lire')).toBe(true);
    expect(tiene('agenda.allactions.read')).toBe(false);
    await con(http().put('/api/web/usuarios/9/notas'), LECTOR).send({ publica: 'x' }).expect(200);
    await con(http().delete('/api/web/usuarios/9/tokens/3'), LECTOR).expect(200);
  });
});
