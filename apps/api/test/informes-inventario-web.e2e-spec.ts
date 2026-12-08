import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { InformesInventarioService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['a'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_mercancia_agotada'] },
  ['r'.repeat(64)]: { id: 6, permisos: ['informes.informes.ver_informe_reabastecimiento'] },
  ['j'.repeat(64)]: { id: 7, permisos: ['informes.informes.ver_informe_ajustes_de_salida'] },
  ['i'.repeat(64)]: { id: 8, permisos: ['informes.informes.ver_informe_inventario'] },
  ['e'.repeat(64)]: {
    id: 9,
    permisos: [
      'informes.informes.ver_informe_inventario',
      'informes.informes.export_informe_inventario',
    ],
  },
};
const porId = new Map(Object.values(tokens).map((t) => [t.id, t.permisos]));
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    tokens[t]
      ? {
          usuario: { id: tokens[t].id, login: 'u', nombre: 'U', admin: false, entity: 1 },
          idToken: 1,
        }
      : null,
  ),
  tienePermiso: vi.fn(
    async (u: { id: number }, p: string) => porId.get(u.id)?.includes(p) ?? false,
  ),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: porId.get(u.id) ?? [] })),
};
const informes = {
  mercanciaAgotada: vi.fn(async () => ({ filas: [], total: 0 })),
  reabastecimientoProductos: vi.fn(async () => ({ filas: [], total: 0 })),
  ajustesSalida: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  consultarInventario: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  configCostoInventario: vi.fn(async () => ({ fuente: 'costo' })),
  guardarConfigCostoInventario: vi.fn(async () => ({ fuente: 'pmp' })),
  productosInventario: vi.fn(async () => []),
};

describe('Informes de inventario web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [InformesInventarioService, informes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const post = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/web/informes/inventario/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');

  it('cada informe exige su propio permiso', async () => {
    const [agotada, reab, ajustes, inventario] = Object.keys(tokens);
    await post('mercancia-agotada/consulta', reab).send({}).expect(403);
    await post('mercancia-agotada/consulta', agotada).send({ cantidad: 5 }).expect(200);
    expect(informes.mercanciaAgotada).toHaveBeenCalledWith(1, { cantidad: 5 });
    await post('reabastecimiento/consulta', ajustes).send({}).expect(403);
    await post('reabastecimiento/consulta', reab).send({}).expect(200);
    await post('ajustes-salida/consulta', agotada).send({}).expect(403);
    await post('ajustes-salida/consulta', ajustes).send({ a: 1 }).expect(200);
    expect(informes.ajustesSalida).toHaveBeenCalledWith({ a: 1 });
    await post('existencias/consulta', agotada).send({}).expect(403);
    await post('existencias/consulta', inventario).send({ cantidad: 5 }).expect(200);
    expect(informes.consultarInventario).toHaveBeenCalledWith(1, { cantidad: 5 });
  });

  it('inventario: configuración del costo y selector de productos con su permiso', async () => {
    const [agotada, , , inventario] = Object.keys(tokens);
    const get = (ruta: string, token: string) =>
      request(app.getHttpServer())
        .get(`/api/web/informes/inventario/${ruta}`)
        .set('Cookie', `erp_sesion=${token}`)
        .set('x-erp-web', '1');
    await get('existencias/costo', agotada).expect(403);
    await get('existencias/costo', inventario).expect(200, { fuente: 'costo' });
    await get('existencias/productos?q=arroz', agotada).expect(403);
    await get('existencias/productos?q=arroz', inventario).expect(200, []);
    expect(informes.productosInventario).toHaveBeenCalledWith(1, 'arroz');
  });

  it('cambiar el costo del inventario exige el permiso de exportar, como en Dolibarr', async () => {
    const [, , , inventario, exporta] = Object.keys(tokens);
    const cuerpo = { fuente: 'pmp', iva: 'con', almacenes: 'suyos' };
    await post('existencias/costo', inventario).send(cuerpo).expect(403);
    await post('existencias/costo', exporta).send(cuerpo).expect(200, { fuente: 'pmp' });
    expect(informes.guardarConfigCostoInventario).toHaveBeenCalledWith(1, cuerpo);
  });
});
