import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { InformesComprasService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['r'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_resumen_compras'] },
  ['p'.repeat(64)]: { id: 6, permisos: ['informes.informes.ver_informe_compras_proveedor'] },
  ['c'.repeat(64)]: { id: 7, permisos: ['informes.informes.ver_informe_comparativoComprasYvY'] },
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
const vacio = { filas: [], total: 0, totales: {} };
const compras = {
  consultarResumen: vi.fn(async () => vacio),
  proveedores: vi.fn(async () => [{ id: 4, nombre: 'Distri' }]),
  consultarComprasProveedor: vi.fn(async () => vacio),
  configMargen: vi.fn(async () => ({ precio: 'ficha', tipo: 'pct' })),
  consultarComprasMensuales: vi.fn(async () => vacio),
  consultarComparativo: vi.fn(async () => ({ ...vacio, anios: [2026], meses: [11] })),
};

describe('Informes de compras web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [InformesComprasService, compras],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const post = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/web/informes/compras/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');
  const get = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/web/informes/compras/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');

  it('sin sesión: 401', async () => {
    await request(app.getHttpServer())
      .post('/api/web/informes/compras/resumen/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
  });

  it('cada informe exige el permiso de su menú en Dolibarr', async () => {
    const [resumen, proveedor, comparativo] = Object.keys(tokens) as [string, string, string];
    await post('resumen/consulta', proveedor).send({}).expect(403);
    await post('resumen/consulta', resumen).send({ cantidad: 5 }).expect(200, vacio);
    expect(compras.consultarResumen).toHaveBeenCalledWith(1, { cantidad: 5 });

    await post('proveedor/consulta', resumen).send({}).expect(403);
    await post('proveedor/consulta', proveedor).send({ cantidad: 5 }).expect(200);
    expect(compras.consultarComprasProveedor).toHaveBeenCalledWith(1, { cantidad: 5 });

    // Compras mensuales usa el permiso de Compras por proveedor (como su menú en Dolibarr).
    await post('mensuales/consulta', comparativo).send({}).expect(403);
    await post('mensuales/consulta', proveedor).send({ a: 1 }).expect(200);
    expect(compras.consultarComprasMensuales).toHaveBeenCalledWith(1, { a: 1 });

    await post('comparativo/consulta', proveedor).send({}).expect(403);
    await post('comparativo/consulta', comparativo)
      .send({ b: 2 })
      .expect(200, { ...vacio, anios: [2026], meses: [11] });
    expect(compras.consultarComparativo).toHaveBeenCalledWith(1, { b: 2 });
  });

  it('selectores y configuración del margen con su permiso', async () => {
    const [resumen, proveedor] = Object.keys(tokens) as [string, string];
    await get('resumen/proveedores?q=dis', proveedor).expect(403);
    await get('resumen/proveedores?q=dis', resumen).expect(200, [{ id: 4, nombre: 'Distri' }]);
    expect(compras.proveedores).toHaveBeenCalledWith(1, 'dis');
    await get('proveedor/proveedores', resumen).expect(403);
    await get('proveedor/proveedores', proveedor).expect(200);
    expect(compras.proveedores).toHaveBeenLastCalledWith(1, undefined);
    await get('proveedor/margen', resumen).expect(403);
    await get('proveedor/margen', proveedor).expect(200, { precio: 'ficha', tipo: 'pct' });
  });
});
