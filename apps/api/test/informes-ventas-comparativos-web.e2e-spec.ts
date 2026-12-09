import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ComparativoVentasService, VentasMensualesClienteService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['c'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_comparativoVentasYvY'] },
  ['m'.repeat(64)]: { id: 6, permisos: ['informes.informes.ver_informe_compras_cliente'] },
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
const resultadoComparativo = {
  filas: [
    { id: 7, nombre: 'Cliente A', anio2026: '150.00', anio2025: '100.00', variacion: '50.0' },
  ],
  total: 1,
  totales: { anio2026: '150.00', anio2025: '100.00', variacion: '50.0' },
  anios: [2026, 2025],
  meses: [11],
  modo: 'cliente',
  metrica: 'monto',
};
const comparativo = {
  consultar: vi.fn(async () => resultadoComparativo),
  categorias: vi.fn(async () => [{ id: 3, label: 'Mayoristas', color: null }]),
};
const mensuales = {
  consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  categorias: vi.fn(async () => [{ id: 9, label: 'Lácteos', color: 'ff0000' }]),
};

describe('Comparativo anual y ventas mensuales por cliente web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ComparativoVentasService, comparativo],
        [VentasMensualesClienteService, mensuales],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const post = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .post(`/api/web/informes/ventas/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');
  const get = (ruta: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/web/informes/ventas/${ruta}`)
      .set('Cookie', `erp_sesion=${token}`)
      .set('x-erp-web', '1');
  const [tComparativo, tMensuales] = Object.keys(tokens) as [string, string];

  it('sin sesión → 401', async () => {
    await request(app.getHttpServer())
      .post('/api/web/informes/ventas/comparativo-anual/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
  });

  it('comparativo anual: exige ver_informe_comparativoVentasYvY y pasa la entidad y el cuerpo', async () => {
    await post('comparativo-anual/consulta', tMensuales).send({}).expect(403);
    await get('comparativo-anual/categorias', tMensuales).expect(403);
    const cuerpo = { cantidad: 10, parametros: { anios: [2026, 2025], meses: [11] } };
    await post('comparativo-anual/consulta', tComparativo)
      .send(cuerpo)
      .expect(200, resultadoComparativo);
    expect(comparativo.consultar).toHaveBeenCalledWith(1, cuerpo);
    await get('comparativo-anual/categorias', tComparativo).expect(200, [
      { id: 3, label: 'Mayoristas', color: null },
    ]);
    expect(comparativo.categorias).toHaveBeenCalledWith(1);
  });

  it('ventas mensuales por cliente: exige ver_informe_compras_cliente', async () => {
    await post('mensuales-cliente/consulta', tComparativo).send({}).expect(403);
    await get('mensuales-cliente/categorias', tComparativo).expect(403);
    const cuerpo = { parametros: { modo: 'anio', anio: 2026 } };
    await post('mensuales-cliente/consulta', tMensuales)
      .send(cuerpo)
      .expect(200, { filas: [], total: 0, totales: {} });
    expect(mensuales.consultar).toHaveBeenCalledWith(1, cuerpo);
    await get('mensuales-cliente/categorias', tMensuales).expect(200, [
      { id: 9, label: 'Lácteos', color: 'ff0000' },
    ]);
  });
});
