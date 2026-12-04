import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { OrdenesCompraService } from '@erp/domain/compras';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['fournisseur.commande.lire', 'fournisseur.commande.creer'],
  // Lee facturas de proveedor pero no órdenes de compra.
  6: ['fournisseur.facture.lire', 'fournisseur.lire'],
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
const facturas = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  columnas: vi.fn(async () => ({ columnas: [{ campo: 'almacen' }], definicion: {} })),
  ficha: vi.fn(async () => ({ id: 52, ref: '(PROV1)' })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
  eventos: vi.fn(async () => ({ total: 0, eventos: [] })),
};

describe('Órdenes de compra web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OrdenesCompraService, facturas],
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
    await http().post('/api/web/compras/ordenes/consulta').set('x-erp-web', '1').expect(401);
    await con(http().post('/api/web/compras/ordenes/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/compras/ordenes/52'), SIN).expect(403);
    expect(facturas.consultar).not.toHaveBeenCalled();
  });

  it('listado, columnas, ficha y pestañas con el verificador de permisos de la sesión', async () => {
    await con(http().post('/api/web/compras/ordenes/consulta'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200, { filas: [], total: 0 });
    const [actor, cuerpo, tiene] = facturas.consultar.mock.calls[0] as unknown as [
      unknown,
      unknown,
      (p: string) => boolean,
    ];
    expect(actor).toMatchObject({ id: 5, entity: 1 });
    expect(cuerpo).toEqual({ cantidad: 5 });
    expect(tiene('fournisseur.commande.creer')).toBe(true);
    expect(tiene('societe.client.voir')).toBe(false);
    await con(http().get('/api/web/compras/ordenes/columnas'), LECTOR).expect(200, [
      { campo: 'almacen' },
    ]);
    await con(http().get('/api/web/compras/ordenes/52'), LECTOR).expect(200, {
      id: 52,
      ref: '(PROV1)',
    });
    await con(http().get('/api/web/compras/ordenes/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/compras/ordenes/52/documentos'), LECTOR).expect(200);
    await con(http().get('/api/web/compras/ordenes/52/eventos?desde=0'), LECTOR).expect(200);
    expect(facturas.eventos).toHaveBeenCalledWith(
      expect.anything(),
      52,
      { desde: '0' },
      expect.any(Function),
    );
  });
});
