import { AccesoTercerosService } from '@erp/domain/terceros';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { FichaTerceroService } from '@erp/domain/terceros';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VE_TODOS = { comercial: () => null, puedeVer: async () => true };

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
/** 5 solo lee; 6 lee, crea y elimina. */
const PERMISOS: Record<number, string[]> = {
  5: ['societe.lire'],
  6: ['societe.lire', 'societe.creer', 'societe.supprimer'],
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
};
const VISTA = { id: 10, nombre: 'Andina' };
const fichas = {
  catalogos: vi.fn(async () => ({ paises: [] })),
  departamentos: vi.fn(async () => [{ id: 1, texto: 'Madrid' }]),
  ficha: vi.fn(async () => VISTA),
  crear: vi.fn(async () => VISTA),
  actualizar: vi.fn(async () => VISTA),
  recalcularCupo: vi.fn(async () => VISTA),
  eliminable: vi.fn(async () => ({ eliminable: true, motivos: [] })),
  eliminar: vi.fn(async () => undefined),
};

describe('Ficha de terceros web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        // Ve todos los terceros (la restricción por comercial se prueba en acceso-comercial).
        [AccesoTercerosService, VE_TODOS],
        [SesionWebService, sesiones],
        [FichaTerceroService, fichas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('con societe.lire: ficha, catálogos y departamentos (catalogos no se toma como id)', async () => {
    await con(http().get('/api/web/terceros/10'), LECTOR).expect(200, VISTA);
    expect(fichas.ficha).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), 10);
    await con(http().get('/api/web/terceros/catalogos'), LECTOR).expect(200);
    expect(fichas.catalogos).toHaveBeenCalled();
    const r = await con(http().get('/api/web/terceros/departamentos/4'), LECTOR).expect(200);
    expect(r.body).toEqual({ departamentos: [{ id: 1, texto: 'Madrid' }] });
    expect(fichas.departamentos).toHaveBeenCalledWith(4);
  });

  it('crear, editar y recalcular exigen societe.creer; eliminar exige societe.supprimer', async () => {
    await con(http().post('/api/web/terceros'), LECTOR).send({ nombre: 'X' }).expect(403);
    await con(http().put('/api/web/terceros/10'), LECTOR).send({ nombre: 'X' }).expect(403);
    await con(http().post('/api/web/terceros/10/cupo/recalcular'), LECTOR).expect(403);
    await con(http().get('/api/web/terceros/10/eliminable'), LECTOR).expect(403);
    await con(http().delete('/api/web/terceros/10'), LECTOR).expect(403);
    expect(fichas.crear).not.toHaveBeenCalled();
    expect(fichas.eliminar).not.toHaveBeenCalled();

    await con(http().post('/api/web/terceros'), EDITOR).send({ nombre: 'X' }).expect(201);
    expect(fichas.crear).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), {
      nombre: 'X',
    });
    await con(http().put('/api/web/terceros/10'), EDITOR).send({ nombre: 'Y' }).expect(200);
    expect(fichas.actualizar).toHaveBeenCalledWith(expect.anything(), 10, { nombre: 'Y' });
    await con(http().post('/api/web/terceros/10/cupo/recalcular'), EDITOR).expect(200);
    await con(http().get('/api/web/terceros/10/eliminable'), EDITOR).expect(200);
    await con(http().delete('/api/web/terceros/10'), EDITOR).expect(204);
    expect(fichas.eliminar).toHaveBeenCalledWith(expect.anything(), 10);
  });

  it('id no numérico es 400', async () => {
    await con(http().get('/api/web/terceros/abc'), LECTOR).expect(400);
  });
});
