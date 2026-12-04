import { AccesoTercerosService } from '@erp/domain/terceros';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ClienteTerceroService, ContactosTerceroService } from '@erp/domain/terceros';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VE_TODOS = { comercial: () => null, puedeVer: async () => true };

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['societe.lire', 'societe.contact.lire'],
  6: [
    'societe.lire',
    'societe.creer',
    'societe.contact.lire',
    'societe.contact.creer',
    'societe.contact.supprimer',
  ],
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
const CONTACTO = { id: 7, apellido: 'Gómez' };
const contactos = {
  catalogos: vi.fn(async () => ({ tratamientos: [], roles: [] })),
  listar: vi.fn(async () => [CONTACTO]),
  crear: vi.fn(async () => CONTACTO),
  actualizar: vi.fn(async () => CONTACTO),
  cambiarEstado: vi.fn(async () => CONTACTO),
  eliminable: vi.fn(async () => ({ eliminable: true, motivos: [] })),
  eliminar: vi.fn(async () => undefined),
};
const VISTA = { datos: { idTercero: 10 } };
const clientes = {
  catalogos: vi.fn(async () => ({ condicionesPago: [] })),
  vista: vi.fn(async () => VISTA),
  actualizar: vi.fn(async () => VISTA),
  cambiarDescuento: vi.fn(async () => VISTA),
};

describe('Pestañas Contactos y Cliente del tercero (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        // Ve todos los terceros (la restricción por comercial se prueba en acceso-comercial).
        [AccesoTercerosService, VE_TODOS],
        [SesionWebService, sesiones],
        [ContactosTerceroService, contactos],
        [ClienteTerceroService, clientes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('contactos: leer con societe.contact.lire; escribir y eliminar con sus permisos', async () => {
    const r = await con(http().get('/api/web/terceros/10/contactos'), LECTOR).expect(200);
    expect(r.body).toEqual({ contactos: [CONTACTO] });
    expect(contactos.listar).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), 10);
    await con(http().post('/api/web/terceros/10/contactos'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/terceros/10/contactos/7/estado'), LECTOR).send({}).expect(403);
    await con(http().delete('/api/web/terceros/10/contactos/7'), LECTOR).expect(403);

    await con(http().post('/api/web/terceros/10/contactos'), EDITOR)
      .send({ apellido: 'X' })
      .expect(201);
    expect(contactos.crear).toHaveBeenCalledWith(expect.anything(), 10, { apellido: 'X' });
    await con(http().put('/api/web/terceros/10/contactos/7'), EDITOR).send({}).expect(200);
    expect(contactos.actualizar).toHaveBeenCalledWith(expect.anything(), 10, 7, {});
    await con(http().put('/api/web/terceros/10/contactos/7/estado'), EDITOR)
      .send({ activo: false })
      .expect(200);
    await con(http().get('/api/web/terceros/10/contactos/7/eliminable'), EDITOR).expect(200);
    await con(http().delete('/api/web/terceros/10/contactos/7'), EDITOR).expect(204);
    expect(contactos.eliminar).toHaveBeenCalledWith(expect.anything(), 10, 7);
  });

  it('cliente: ver con societe.lire; cambiar y descuento con societe.creer', async () => {
    await con(http().get('/api/web/terceros/10/cliente'), LECTOR).expect(200, VISTA);
    await con(http().put('/api/web/terceros/10/cliente'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/terceros/10/cliente/descuento'), LECTOR).send({}).expect(403);
    expect(clientes.cambiarDescuento).not.toHaveBeenCalled();

    await con(http().put('/api/web/terceros/10/cliente'), EDITOR)
      .send({ idModoPago: 4 })
      .expect(200);
    expect(clientes.actualizar).toHaveBeenCalledWith(expect.anything(), 10, { idModoPago: 4 });
    await con(http().post('/api/web/terceros/10/cliente/descuento'), EDITOR)
      .send({ porcentaje: '5', nota: 'x' })
      .expect(200);
  });

  it('catálogos fuera de /web/terceros/:id (no chocan con la ficha)', async () => {
    await con(http().get('/api/web/terceros-catalogos/contactos'), LECTOR).expect(200);
    await con(http().get('/api/web/terceros-catalogos/cliente'), LECTOR).expect(200);
    expect(contactos.catalogos).toHaveBeenCalled();
    expect(clientes.catalogos).toHaveBeenCalled();
  });
});
