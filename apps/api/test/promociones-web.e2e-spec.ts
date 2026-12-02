import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { PromocionesWebService } from '@erp/domain/productos';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['integros.promociones.read'],
  6: ['facture.lire'],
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
const promociones = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  ficha: vi.fn(async () => ({ id: 3 })),
  compras: vi.fn(async () => ({ compras: [], completo: true })),
  auditoria: vi.fn(async () => ({ promocion: [], terceros: [], productos: [] })),
};

describe('Promociones web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PromocionesWebService, promociones],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin integros.promociones.read → 403; con él, listado, ficha, compras y auditoría', async () => {
    await con(http().post('/api/web/promociones/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/promociones/3'), SIN).expect(403);
    await con(http().post('/api/web/promociones/consulta'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200);
    expect(promociones.consultar).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().get('/api/web/promociones/3'), LECTOR).expect(200, { id: 3 });
    expect(promociones.ficha).toHaveBeenCalledWith(1, 3);
    await con(http().get('/api/web/promociones/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/promociones/3/compras'), LECTOR).expect(200);
    await con(http().get('/api/web/promociones/3/auditoria'), LECTOR).expect(200);
    expect(promociones.auditoria).toHaveBeenCalledWith(3);
  });
});
