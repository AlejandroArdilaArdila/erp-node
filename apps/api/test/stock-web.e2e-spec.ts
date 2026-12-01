import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ConsultaStockService } from '@erp/domain/inventario';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const BODEGA = 'b'.repeat(64);
const COMPLETO = 'c'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['stock.lire'],
  6: ['stock.lire', 'stock.mouvement.lire'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === BODEGA
      ? { usuario: usuario(5), idToken: 1 }
      : t === COMPLETO
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const stock = {
  resumen: vi.fn(async () => ({ bodegas: 1 })),
  bodegas: vi.fn(async () => ({ filas: [], total: 0 })),
  movimientos: vi.fn(async () => ({ filas: [], total: 0 })),
  existencias: vi.fn(async () => ({ filas: [], total: 0 })),
};

describe('Stock web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ConsultaStockService, stock],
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
    await http().get('/api/web/stock/resumen').set('x-erp-web', '1').expect(401);
  });

  it('bodegas y existencias con stock.lire; movimientos exige stock.mouvement.lire', async () => {
    await con(http().get('/api/web/stock/resumen'), BODEGA).expect(200, { bodegas: 1 });
    await con(http().post('/api/web/stock/bodegas/consulta'), BODEGA)
      .send({ cantidad: 5 })
      .expect(200);
    expect(stock.bodegas).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().post('/api/web/stock/existencias/consulta'), BODEGA).send({}).expect(200);
    await con(http().post('/api/web/stock/movimientos/consulta'), BODEGA).send({}).expect(403);
    expect(stock.movimientos).not.toHaveBeenCalled();
    await con(http().post('/api/web/stock/movimientos/consulta'), COMPLETO).send({}).expect(200);
  });
});
