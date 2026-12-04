import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { FacturasWebService, PagosFacturasService } from '@erp/domain/facturacion';
import { FichaTerceroService, ListadoTercerosService } from '@erp/domain/terceros';
import request from 'supertest';
import { AccesoTercerosRepositorio } from '../../../libs/domain/src/terceros/acceso-terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

/**
 * Restricción de Dolibarr por comercial (societe.client.voir): sin ese permiso, el usuario solo ve
 * los terceros de los que es comercial y sus facturas. Regresión: la ficha de terceros, la de
 * facturas, sus pestañas y los pagos no la aplicaban.
 */
const COMERCIAL = 'c'.repeat(64);
const JEFE = 'j'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['societe.lire', 'societe.contact.lire', 'facture.lire', 'facture.paiement'],
  6: ['societe.lire', 'facture.lire', 'societe.client.voir'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === COMERCIAL
      ? { usuario: usuario(5), idToken: 1 }
      : t === JEFE
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
/** El usuario 5 es comercial solo del tercero 10. Factura 1 → tercero 10; factura 2 → tercero 20. */
const accesoRepo = {
  delComercial: vi.fn(async (_e: number, u: number, ids: number[]) =>
    u === 5 ? ids.filter((x) => x === 10) : [],
  ),
};
const facturas = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  ficha: vi.fn(async (_a: unknown, id: number) => ({ id })),
  eventos: vi.fn(async () => ({ total: 0, eventos: [] })),
  tercerosDeFacturas: vi.fn(async (_a: unknown, ids: number[]) =>
    [...new Set(ids.map((i) => (i === 1 ? 10 : i === 2 ? 20 : 0)))].filter(Boolean),
  ),
};
const pagos = {
  opciones: vi.fn(async () => ({ facturas: [] })),
  registrar: vi.fn(async () => ({ idPago: 1 })),
};
const listado = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };
const fichas = { ficha: vi.fn(async (_a: unknown, id: number) => ({ id })) };

describe('Acceso por comercial (societe.client.voir) en terceros y facturas web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [AccesoTercerosRepositorio, accesoRepo],
        [FacturasWebService, facturas],
        [PagosFacturasService, pagos],
        [ListadoTercerosService, listado],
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

  it('listado de terceros: el comercial solo los suyos; con societe.client.voir, todos', async () => {
    await con(http().post('/api/web/terceros/consulta'), COMERCIAL).send({}).expect(200);
    expect(listado.consultar).toHaveBeenLastCalledWith({}, { entidad: 1, comercial: 5 });
    await con(http().post('/api/web/terceros/consulta'), JEFE).send({}).expect(200);
    expect(listado.consultar).toHaveBeenLastCalledWith({}, { entidad: 1, comercial: null });
  });

  it('ficha y pestañas del tercero: 404 si no es su comercial', async () => {
    await con(http().get('/api/web/terceros/10'), COMERCIAL).expect(200);
    expect((await con(http().get('/api/web/terceros/20'), COMERCIAL).expect(404)).body.error).toBe(
      'El tercero no existe.',
    );
    await con(http().get('/api/web/terceros/20/contactos'), COMERCIAL).expect(404);
    await con(http().get('/api/web/terceros/20/cliente'), COMERCIAL).expect(404);
    await con(http().get('/api/web/terceros/20'), JEFE).expect(200);
    expect(fichas.ficha).toHaveBeenCalledTimes(2);
  });

  it('listado de facturas: el servicio recibe el verificador (filtra por comercial)', async () => {
    await con(http().post('/api/web/facturas/consulta'), COMERCIAL).send({}).expect(200);
    const llamada = facturas.consultar.mock.calls.at(-1) as unknown as [
      unknown,
      unknown,
      (p: string) => boolean,
    ];
    const tiene = llamada[2];
    expect(tiene('societe.client.voir')).toBe(false);
  });

  it('ficha, pestañas y pagos de facturas: 404 si la factura es de otro tercero', async () => {
    await con(http().get('/api/web/facturas/1'), COMERCIAL).expect(200);
    expect((await con(http().get('/api/web/facturas/2'), COMERCIAL).expect(404)).body.error).toBe(
      'La factura no existe.',
    );
    await con(http().get('/api/web/facturas/2/eventos'), COMERCIAL).expect(404);
    await con(http().get('/api/web/facturas/pagos/opciones?tercero=20'), COMERCIAL).expect(404);
    await con(http().get('/api/web/facturas/pagos/opciones?tercero=10'), COMERCIAL).expect(200);
    await con(http().post('/api/web/facturas/pagos'), COMERCIAL)
      .send({ facturas: [{ id: 1 }, { id: 2 }] })
      .expect(404);
    expect(pagos.registrar).not.toHaveBeenCalled();
    await con(http().get('/api/web/facturas/2'), JEFE).expect(200);
  });
});
