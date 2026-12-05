import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { CategoriasWebService } from '@erp/domain/categorias';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['categorie.lire', 'produit.lire'],
  6: ['categorie.lire', 'categorie.creer', 'categorie.supprimer', 'produit.lire', 'produit.creer'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === EDITOR
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const FICHA = { id: 10, nombre: 'Bebidas' };
const categorias = {
  tipos: vi.fn(async () => []),
  arbol: vi.fn(async () => []),
  ficha: vi.fn(async () => FICHA),
  crear: vi.fn(async () => FICHA),
  actualizar: vi.fn(async () => FICHA),
  eliminable: vi.fn(async () => ({ eliminable: true, motivos: [], subcategorias: [] })),
  eliminar: vi.fn(async () => undefined),
  elementos: vi.fn(async () => ({ total: 0, elementos: [] })),
  candidatos: vi.fn(async () => []),
  vincular: vi.fn(async () => ({ agregados: 1 })),
  desvincular: vi.fn(async () => ({ quitados: 1 })),
};

describe('Categorías web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [CategoriasWebService, categorias],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401', async () => {
    await http().get('/api/web/categorias/tipos').set('x-erp-web', '1').expect(401);
  });

  it('ver con categorie.lire (tipos no se toma como id); el servicio recibe los permisos', async () => {
    await con(http().get('/api/web/categorias/tipos'), LECTOR).expect(200);
    const tiene = (categorias.tipos.mock.calls[0] as unknown[] | undefined)?.[1] as (
      p: string,
    ) => boolean;
    expect(tiene('produit.lire')).toBe(true);
    expect(tiene('produit.creer')).toBe(false);
    await con(http().get('/api/web/categorias?tipo=producto'), LECTOR).expect(200);
    expect(categorias.arbol).toHaveBeenCalledWith(expect.anything(), 'producto');
    await con(http().get('/api/web/categorias/10'), LECTOR).expect(200, FICHA);
    await con(http().get('/api/web/categorias/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/categorias/10/elementos?buscar=agua'), LECTOR).expect(200);
    expect(categorias.elementos).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { buscar: 'agua' },
      expect.any(Function),
    );
  });

  it('crear, editar y vincular con categorie.creer; eliminar con categorie.supprimer', async () => {
    await con(http().post('/api/web/categorias'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/categorias/10'), LECTOR).send({}).expect(403);
    await con(http().get('/api/web/categorias/10/candidatos'), LECTOR).expect(403);
    await con(http().post('/api/web/categorias/10/elementos'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/categorias/10/elementos/quitar'), LECTOR).send({}).expect(403);
    await con(http().delete('/api/web/categorias/10'), LECTOR).expect(403);
    expect(categorias.crear).not.toHaveBeenCalled();

    await con(http().post('/api/web/categorias'), EDITOR)
      .send({ tipo: 'producto', nombre: 'X' })
      .expect(201);
    await con(http().put('/api/web/categorias/10'), EDITOR).send({ nombre: 'Y' }).expect(200);
    expect(categorias.actualizar).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { nombre: 'Y' },
      expect.any(Function),
    );
    await con(http().get('/api/web/categorias/10/candidatos?buscar=ac'), EDITOR).expect(200);
    expect(categorias.candidatos).toHaveBeenCalledWith(
      expect.anything(),
      10,
      'ac',
      expect.any(Function),
    );
    await con(http().post('/api/web/categorias/10/elementos'), EDITOR)
      .send({ ids: [1] })
      .expect(200, { agregados: 1 });
    await con(http().post('/api/web/categorias/10/elementos/quitar'), EDITOR)
      .send({ ids: [1] })
      .expect(200, { quitados: 1 });
    await con(http().get('/api/web/categorias/10/eliminable'), EDITOR).expect(200);
    await con(http().delete('/api/web/categorias/10'), EDITOR).expect(204);
  });
});
