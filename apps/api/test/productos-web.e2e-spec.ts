import { ConflictException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  FichaProductoService,
  ListadoProductosService,
  PestanasProductoService,
} from '@erp/domain/productos';
import { Readable } from 'node:stream';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const SERVICIOS = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['produit.lire'],
  6: ['produit.lire', 'produit.creer', 'produit.supprimer'],
  7: [
    'produit.lire',
    'produit.creer',
    'produit.supprimer',
    'service.lire',
    'service.creer',
    'service.supprimer',
  ],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === EDITOR
        ? { usuario: usuario(6), idToken: 2 }
        : t === SERVICIOS
          ? { usuario: usuario(7), idToken: 3 }
          : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const pestanas = {
  notas: vi.fn(async () => ({ publica: null, privada: null, editable: false })),
  guardarNotas: vi.fn(async () => ({})),
  eventos: vi.fn(async () => ({ eventos: [], total: 0 })),
  listarDocumentos: vi.fn(async () => ({ documentos: [] })),
  subirDocumento: vi.fn(async () => ({ documentos: [] })),
  eliminarDocumento: vi.fn(async () => ({ documentos: [] })),
  abrirDocumento: vi.fn(async () => ({
    flujo: Readable.from([Buffer.from('img')]),
    nombre: 'frente.jpg',
    tamano: 3,
  })),
};
const FICHA = { id: 10, ref: '25154' };
const fichas = {
  catalogos: vi.fn(async () => ({ plantillas: [] })),
  ficha: vi.fn(async () => FICHA),
  crear: vi.fn(async () => FICHA),
  actualizar: vi.fn(async () => FICHA),
  eliminable: vi.fn(async () => ({ eliminable: true, motivos: [] })),
  eliminar: vi.fn(async () => undefined),
  precios: vi.fn(async () => ({ historial: [] })),
  cambiarPrecio: vi.fn(async () => FICHA),
};
const listado = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };

describe('Productos web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [FichaProductoService, fichas],
        [ListadoProductosService, listado],
        [PestanasProductoService, pestanas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('ver con produit.lire (catalogos no se toma como id)', async () => {
    await con(http().post('/api/web/productos/consulta'), LECTOR).send({}).expect(200);
    expect(listado.consultar).toHaveBeenCalledWith(1, {});
    await con(http().get('/api/web/productos/catalogos'), LECTOR).expect(200);
    await con(http().get('/api/web/productos/10'), LECTOR).expect(200, FICHA);
    await con(http().get('/api/web/productos/abc'), LECTOR).expect(400);
  });

  it('crear/editar con produit.creer; eliminar con produit.supprimer', async () => {
    await con(http().post('/api/web/productos'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/productos/10'), LECTOR).send({}).expect(403);
    await con(http().delete('/api/web/productos/10'), LECTOR).expect(403);
    expect(fichas.crear).not.toHaveBeenCalled();
    await con(http().post('/api/web/productos'), EDITOR).send({ ref: 'x' }).expect(201);
    await con(http().put('/api/web/productos/10'), EDITOR).send({ ref: 'y' }).expect(200);
    expect(fichas.actualizar).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { ref: 'y' },
      expect.any(Function),
    );
    await con(http().get('/api/web/productos/10/eliminable'), EDITOR).expect(200);
    await con(http().delete('/api/web/productos/10'), EDITOR).expect(204);
  });

  it('pestañas: el servicio recibe los permisos de la sesión y el archivo subido', async () => {
    await con(http().get('/api/web/productos/10/notas'), LECTOR).expect(200);
    const tiene = (pestanas.notas.mock.calls[0] as unknown[] | undefined)?.[2] as (
      p: string,
    ) => boolean;
    expect(tiene('produit.lire')).toBe(true);
    expect(tiene('produit.creer')).toBe(false);
    await con(http().put('/api/web/productos/10/notas'), EDITOR).send({ publica: 'x' }).expect(200);
    expect(pestanas.guardarNotas).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { publica: 'x' },
      expect.any(Function),
    );
    await con(http().get('/api/web/productos/10/eventos?desde=25'), LECTOR).expect(200);
    expect(pestanas.eventos).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { desde: '25' },
      expect.any(Function),
    );
    await con(http().post('/api/web/productos/10/documentos'), EDITOR)
      .attach('archivo', Buffer.from('img'), 'frente.jpg')
      .expect(201);
    const archivo = (pestanas.subirDocumento.mock.calls[0] as unknown[] | undefined)?.[2] as {
      originalname: string;
    };
    expect(archivo.originalname).toBe('frente.jpg');
    await con(http().delete('/api/web/productos/10/documentos/frente.jpg'), EDITOR).expect(200);
    expect(pestanas.eliminarDocumento).toHaveBeenCalledWith(
      expect.anything(),
      10,
      'frente.jpg',
      expect.any(Function),
    );
  });

  it('precios: ver con produit.lire (editable según produit.creer); cambiar exige produit.creer', async () => {
    const permisosDe = (fn: { mock: { calls: unknown[][] } }, i: number) =>
      fn.mock.calls.at(-1)?.[i] as (p: string) => boolean;
    await con(http().get('/api/web/productos/10/precios?desde=25'), LECTOR).expect(200);
    expect(fichas.precios).toHaveBeenLastCalledWith(
      expect.anything(),
      10,
      { desde: '25' },
      expect.any(Function),
    );
    expect(permisosDe(fichas.precios, 3)('produit.creer')).toBe(false);
    await con(http().get('/api/web/productos/10/precios'), EDITOR).expect(200);
    expect(permisosDe(fichas.precios, 3)('produit.creer')).toBe(true);
    await con(http().put('/api/web/productos/10/precio'), LECTOR)
      .send({ precioVenta: '1' })
      .expect(403);
    expect(fichas.cambiarPrecio).not.toHaveBeenCalled();
    await con(http().put('/api/web/productos/10/precio'), EDITOR)
      .send({ precioVenta: '10950' })
      .expect(200);
    expect(fichas.cambiarPrecio).toHaveBeenCalledWith(
      expect.anything(),
      10,
      { precioVenta: '10950' },
      expect.any(Function),
    );
  });

  it('servicios: el servicio recibe los permisos service.* de la sesión en ficha, editar y eliminar', async () => {
    const ultimo = (fn: { mock: { calls: unknown[][] } }, i: number) =>
      fn.mock.calls.at(-1)?.[i] as (p: string) => boolean;
    await con(http().get('/api/web/productos/10'), SERVICIOS).expect(200);
    expect(ultimo(fichas.ficha, 2)('service.lire')).toBe(true);
    await con(http().get('/api/web/productos/10'), LECTOR).expect(200);
    expect(ultimo(fichas.ficha, 2)('service.lire')).toBe(false);
    await con(http().post('/api/web/productos'), SERVICIOS).send({ tipo: 1 }).expect(201);
    expect(ultimo(fichas.crear, 2)('service.creer')).toBe(true);
    await con(http().put('/api/web/productos/10'), EDITOR).send({ tipo: 1 }).expect(200);
    expect(ultimo(fichas.actualizar, 3)('service.creer')).toBe(false);
    await con(http().delete('/api/web/productos/10'), SERVICIOS).expect(204);
    expect(ultimo(fichas.eliminar, 2)('service.supprimer')).toBe(true);
    await con(http().get('/api/web/productos/10/documentos/frente.jpg'), LECTOR).expect(200);
    expect(ultimo(pestanas.abrirDocumento, 3)('service.lire')).toBe(false);
  });

  it('convertir en servicio con existencias: 409 con el motivo tal cual', async () => {
    const error =
      'No se puede convertir en servicio: tiene existencias en Bodega Principal (84). Lleve el inventario a cero antes de cambiar el tipo.';
    fichas.actualizar.mockRejectedValueOnce(new ConflictException({ error }));
    const r = await con(http().put('/api/web/productos/10'), EDITOR)
      .send({ tipo: 1, duracion: '8h' })
      .expect(409);
    expect(r.body).toMatchObject({ error });
  });
});
