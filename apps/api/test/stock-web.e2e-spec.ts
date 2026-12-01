import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { BodegasService, ConsultaStockService, TrasladosService } from '@erp/domain/inventario';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const BODEGA = 'b'.repeat(64);
const COMPLETO = 'c'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['stock.lire'],
  6: [
    'stock.lire',
    'stock.mouvement.lire',
    'stock.creer',
    'integros.traslados.generar',
    'integros.traslados.historial',
    'integros.traslados.anular',
  ],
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
  kardex: vi.fn(async () => ({ renglones: [] })),
  buscarProductos: vi.fn(async () => []),
};

const fichas = {
  lista: vi.fn(async () => []),
  ficha: vi.fn(async () => ({ id: 2 })),
  crear: vi.fn(async () => ({ id: 3 })),
  actualizar: vi.fn(async () => ({ id: 3 })),
};
const traslados = {
  historial: vi.fn(async () => ({ filas: [], total: 0 })),
  detalle: vi.fn(async () => ({ id: 1, lineas: [] })),
  productos: vi.fn(async () => []),
  trasladar: vi.fn(async () => ({ id: 1, ref: 'TRAS-0000001' })),
  anular: vi.fn(async () => ({ ref: 'TRAS-0000001', productos: 1 })),
};

describe('Stock web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ConsultaStockService, stock],
        [BodegasService, fichas],
        [TrasladosService, traslados],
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

  it('bodegas: ver con stock.lire, crear y editar con stock.creer', async () => {
    await con(http().get('/api/web/stock/bodegas/lista'), BODEGA).expect(200);
    await con(http().get('/api/web/stock/bodegas/2'), BODEGA).expect(200, { id: 2 });
    await con(http().post('/api/web/stock/bodegas'), BODEGA).send({}).expect(403);
    await con(http().put('/api/web/stock/bodegas/2'), BODEGA).send({}).expect(403);
    await con(http().post('/api/web/stock/bodegas'), COMPLETO).send({ ref: 'N' }).expect(201);
    await con(http().put('/api/web/stock/bodegas/3'), COMPLETO).send({ ref: 'N' }).expect(200);
    expect(fichas.actualizar).toHaveBeenCalledWith(expect.anything(), 3, { ref: 'N' });
  });

  it('traslados: generar e historial con los permisos de integros', async () => {
    await con(http().post('/api/web/stock/traslados'), BODEGA).send({}).expect(403);
    await con(http().post('/api/web/stock/traslados/consulta'), BODEGA).send({}).expect(403);
    await con(http().get('/api/web/stock/traslados/productos?origen=2&buscar=a'), BODEGA).expect(
      403,
    );
    await con(http().post('/api/web/stock/traslados'), COMPLETO)
      .send({ origen: 2 })
      .expect(201, { id: 1, ref: 'TRAS-0000001' });
    await con(http().get('/api/web/stock/traslados/productos?origen=2&buscar=a'), COMPLETO).expect(
      200,
    );
    expect(traslados.productos).toHaveBeenCalledWith(expect.anything(), 2, 'a');
    await con(http().get('/api/web/stock/traslados/1'), COMPLETO).expect(200);
    await con(http().post('/api/web/stock/traslados/consulta'), COMPLETO).send({}).expect(200);
  });

  it('anular con integros.traslados.anular; kárdex con stock.mouvement.lire', async () => {
    await con(http().post('/api/web/stock/traslados/1/anular'), BODEGA).expect(403);
    await con(http().post('/api/web/stock/traslados/1/anular'), COMPLETO).expect(200);
    expect(traslados.anular).toHaveBeenCalledWith(expect.anything(), 1);
    await con(http().get('/api/web/stock/kardex?producto=9'), BODEGA).expect(403);
    await con(http().get('/api/web/stock/kardex?producto=9&bodega=2'), COMPLETO).expect(200);
    expect(stock.kardex).toHaveBeenCalledWith(1, { producto: '9', bodega: '2' });
    await con(http().get('/api/web/stock/kardex/productos?buscar=ac'), COMPLETO).expect(200);
  });
});
