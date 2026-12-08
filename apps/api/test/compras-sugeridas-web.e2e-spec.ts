import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  ComprasSugeridasOrdenesService,
  ComprasSugeridasService,
  HistorialOrdenesSugeridasService,
} from '@erp/domain/compras';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['fournisseur.commande.lire', 'integros.almacenes.cualquiera'],
  6: ['fournisseur.facture.lire'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const sugeridas = {
  opciones: vi.fn(async () => ({ periodos: [], almacenes: { modo: 'global' } })),
  consultar: vi.fn(async () => ({ filas: [], total: 0, almacenRequerido: false })),
};

const ordenes = {
  crearOrdenes: vi.fn(async () => ({
    ordenes: [
      {
        idAlmacen: 3,
        almacen: 'Sede',
        productos: 1,
        sinPrecio: 0,
        id: 9,
        ref: '(PROV9)',
        error: null,
      },
    ],
  })),
};

const historialOrdenes = {
  consultar: vi.fn(async () => ({ filas: [{ id: 1, ref: 'PO2612-0001' }], total: 1 })),
};

describe('Compras sugeridas web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ComprasSugeridasService, sugeridas],
        [ComprasSugeridasOrdenesService, ordenes],
        [HistorialOrdenesSugeridasService, historialOrdenes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401; sin fournisseur.commande.lire → 403', async () => {
    await http().post('/api/web/compras/sugeridas/consulta').set('x-erp-web', '1').expect(401);
    await con(http().post('/api/web/compras/sugeridas/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/compras/sugeridas/opciones'), SIN).expect(403);
  });

  it('consulta: 200 con el cuerpo y los permisos del usuario', async () => {
    const cuerpo = { desde: 0, cantidad: 50, parametros: { periodo: 'month' } };
    const r = await con(http().post('/api/web/compras/sugeridas/consulta'), LECTOR)
      .send(cuerpo)
      .expect(200);
    expect(r.body).toEqual({ filas: [], total: 0, almacenRequerido: false });
    const [actor, enviado, tiene] = sugeridas.consultar.mock.calls[0] as unknown as [
      { id: number },
      unknown,
      (p: string) => boolean,
    ];
    expect(actor.id).toBe(5);
    expect(enviado).toEqual(cuerpo);
    expect(tiene('integros.almacenes.cualquiera')).toBe(true);
    expect(tiene('societe.client.voir')).toBe(false);
  });

  it('opciones: 200', async () => {
    const r = await con(http().get('/api/web/compras/sugeridas/opciones'), LECTOR).expect(200);
    expect(r.body.almacenes.modo).toBe('global');
  });

  it('ordenes: 200 con el cuerpo; sin fournisseur.commande.lire → 403', async () => {
    await con(http().post('/api/web/compras/sugeridas/ordenes'), SIN).send({}).expect(403);
    const cuerpo = {
      idProveedor: 12,
      ordenes: [{ idAlmacen: 3, lineas: [{ idProducto: 1, cantidad: '2' }] }],
    };
    const r = await con(http().post('/api/web/compras/sugeridas/ordenes'), LECTOR)
      .send(cuerpo)
      .expect(200);
    expect(r.body.ordenes[0]).toMatchObject({ id: 9, ref: '(PROV9)' });
    const [actor, enviado] = ordenes.crearOrdenes.mock.calls[0] as unknown as [
      { id: number },
      unknown,
    ];
    expect(actor.id).toBe(5);
    expect(enviado).toEqual(cuerpo);
  });

  it('órdenes creadas: sin el permiso 403; con él, la grilla con el usuario y sus permisos', async () => {
    const ruta = '/api/web/compras/sugeridas/ordenes-creadas/consulta';
    await con(http().post(ruta), SIN).send({}).expect(403);
    const r = await con(http().post(ruta), LECTOR).send({ cantidad: 20 }).expect(200);
    expect(r.body).toEqual({ filas: [{ id: 1, ref: 'PO2612-0001' }], total: 1 });
    const [actor, cuerpo, tiene] = historialOrdenes.consultar.mock.calls[0] as unknown as [
      { id: number },
      unknown,
      (p: string) => boolean,
    ];
    expect(actor.id).toBe(5);
    expect(cuerpo).toEqual({ cantidad: 20 });
    expect(tiene('integros.almacenes.cualquiera')).toBe(true);
  });
});
