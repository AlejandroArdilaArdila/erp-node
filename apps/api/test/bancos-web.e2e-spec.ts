import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { BancosWebService } from '@erp/domain/bancos';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = { 5: ['banque.lire'], 6: ['facture.lire'] };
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
const bancos = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  ficha: vi.fn(async () => ({ id: 12, ref: 'CAJA' })),
  movimientos: vi.fn(async () => ({ total: 0, movimientos: [] })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
};

describe('Bancos web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [BancosWebService, bancos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin banque.lire → 403; con él, listado, ficha, movimientos y documentos', async () => {
    await con(http().post('/api/web/bancos/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/bancos/12'), SIN).expect(403);
    await con(http().post('/api/web/bancos/consulta'), LECTOR).send({ cantidad: 5 }).expect(200);
    expect(bancos.consultar).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().get('/api/web/bancos/12'), LECTOR).expect(200, { id: 12, ref: 'CAJA' });
    await con(http().get('/api/web/bancos/x'), LECTOR).expect(400);
    await con(
      http().get('/api/web/bancos/12/movimientos?desde=50&fechaDesde=2026-11-01'),
      LECTOR,
    ).expect(200);
    expect(bancos.movimientos).toHaveBeenCalledWith(expect.anything(), 12, {
      desde: '50',
      fechaDesde: '2026-11-01',
    });
    await con(http().get('/api/web/bancos/12/documentos'), LECTOR).expect(200);
  });
});
