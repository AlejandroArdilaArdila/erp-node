import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { InformesRentabilidadService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['u'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_utilidad_factura'] },
  ['m'.repeat(64)]: { id: 6, permisos: ['informes.informes.ver_informe_margen_producto'] },
  ['g'.repeat(64)]: { id: 7, permisos: ['informes.informes.ver_informe_ingresos_cliente'] },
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
  consultarUtilidad: vi.fn(async () => ({ filas: [], total: 0, totales: {}, forma: 'pct' })),
  consultarMargen: vi.fn(async () => ({ filas: [], total: 0, forma: 'valor' })),
  consultarIngresos: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  configMargen: vi.fn(async (informe: string) => ({ informe })),
  terceros: vi.fn(async () => [{ id: 1, texto: 'Ana' }]),
  productos: vi.fn(async () => []),
  categorias: vi.fn(async () => []),
};

describe('Informes de rentabilidad web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [InformesRentabilidadService, informes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const post = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/web/informes/rentabilidad/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');
  const get = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/web/informes/rentabilidad/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');

  it('sin sesión → 401', async () => {
    await request(app.getHttpServer())
      .post('/api/web/informes/rentabilidad/utilidad/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
  });

  it('cada informe exige su propio permiso y recibe la entidad del usuario', async () => {
    const [utilidad, margen, ingresos] = Object.keys(tokens);
    await post('utilidad/consulta', margen).send({}).expect(403);
    await post('utilidad/consulta', utilidad).send({ cantidad: 5 }).expect(200);
    expect(informes.consultarUtilidad).toHaveBeenCalledWith(1, { cantidad: 5 });
    await post('margen-producto/consulta', ingresos).send({}).expect(403);
    await post('margen-producto/consulta', margen).send({ cantidad: 7 }).expect(200);
    expect(informes.consultarMargen).toHaveBeenCalledWith(1, { cantidad: 7 });
    // Corrige Dolibarr: Margen por producto e Ingresos por cliente no exigían permiso en la API.
    await post('ingresos-cliente/consulta', utilidad).send({}).expect(403);
    await post('ingresos-cliente/consulta', ingresos).send({ a: 1 }).expect(200);
    expect(informes.consultarIngresos).toHaveBeenCalledWith(1, { a: 1 });
  });

  it('configuración del margen y selectores con el permiso de su informe', async () => {
    const [utilidad, margen] = Object.keys(tokens);
    await get('utilidad/margen', margen).expect(403);
    await get('utilidad/margen', utilidad).expect(200, { informe: 'utilidad' });
    await get('margen-producto/margen', utilidad).expect(403);
    await get('margen-producto/margen', margen).expect(200, { informe: 'margen' });
    await get('utilidad/terceros?q=ana', utilidad).expect(200, [{ id: 1, texto: 'Ana' }]);
    expect(informes.terceros).toHaveBeenCalledWith(1, 'ana');
    await get('margen-producto/terceros', utilidad).expect(403);
    await get('margen-producto/productos?q=leche', margen).expect(200, []);
    expect(informes.productos).toHaveBeenCalledWith(1, 'leche');
    await get('margen-producto/categorias', margen).expect(200, []);
    await get('margen-producto/categorias', utilidad).expect(403);
  });
});
