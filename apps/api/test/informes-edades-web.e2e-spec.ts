import type { NestExpressApplication } from '@nestjs/platform-express';
import { HttpException } from '@nestjs/common';
import { SesionWebService } from '@erp/domain/auth';
import { EdadesService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['c'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_edades_terceros'] },
  ['p'.repeat(64)]: { id: 6, permisos: ['informes.informes.ver_informe_edades_proveedor'] },
  ['n'.repeat(64)]: { id: 7, permisos: [] },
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
const respuesta = { filas: [], total: 0, totales: {}, corte: '2026-12-05' };
const edades = {
  porDocumento: vi.fn(async () => respuesta),
  porTercero: vi.fn(async () => respuesta),
  proyeccion: vi.fn(async () => ({ ...respuesta, semanas: {} })),
  ficha: vi.fn(async (_t: string, _e: number, id: number) => {
    if (id === 404) throw new HttpException({ error: 'Tercero no encontrado.' }, 404);
    return { corte: '2026-12-05', tercero: { id }, resumen: null, pagos: [], mensual: [] };
  }),
};

describe('Edades de cartera web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [EdadesService, edades],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const [clientes, proveedores, ninguno] = Object.keys(tokens);
  const post = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/web/informes/edades/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');
  const get = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/web/informes/edades/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');

  it('clientes exige ver_informe_edades_terceros (como la página de Dolibarr)', async () => {
    const cuerpo = { cantidad: 5, parametros: { fechaCorte: '2026-11-30' } };
    for (const ruta of ['consulta', 'por-tercero', 'proyeccion']) {
      await post(`clientes/${ruta}`, proveedores).send({}).expect(403);
      await post(`clientes/${ruta}`, ninguno).send({}).expect(403);
      await post(`clientes/${ruta}`, clientes).send(cuerpo).expect(200);
    }
    expect(edades.porDocumento).toHaveBeenCalledWith('clientes', 1, cuerpo);
    expect(edades.porTercero).toHaveBeenCalledWith('clientes', 1, cuerpo);
    expect(edades.proyeccion).toHaveBeenCalledWith('clientes', 1, cuerpo);
    await get('clientes/terceros/9', proveedores).expect(403);
    await get('clientes/terceros/9?fechaCorte=2026-11-30', clientes).expect(200);
    expect(edades.ficha).toHaveBeenLastCalledWith('clientes', 1, 9, '2026-11-30');
  });

  it('proveedores exige ver_informe_edades_proveedor', async () => {
    for (const ruta of ['consulta', 'por-tercero', 'proyeccion']) {
      await post(`proveedores/${ruta}`, clientes).send({}).expect(403);
      await post(`proveedores/${ruta}`, proveedores).send({}).expect(200);
    }
    expect(edades.porDocumento).toHaveBeenLastCalledWith('proveedores', 1, {});
    await get('proveedores/terceros/9', clientes).expect(403);
    await get('proveedores/terceros/9', proveedores).expect(200);
    expect(edades.ficha).toHaveBeenLastCalledWith('proveedores', 1, 9, undefined);
  });

  it('ficha: tercero inexistente → 404 con el texto del original; id no numérico → 400', async () => {
    const r = await get('proveedores/terceros/404', proveedores).expect(404);
    expect(r.body).toMatchObject({ error: 'Tercero no encontrado.' });
    await get('proveedores/terceros/abc', proveedores).expect(400);
  });

  it('sin sesión → 401', async () => {
    await request(app.getHttpServer())
      .post('/api/web/informes/edades/clientes/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
  });
});
