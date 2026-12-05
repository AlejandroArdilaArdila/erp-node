import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DashboardsRepositorio } from '../../../libs/domain/src/informes/dashboards.repositorio.js';
import { Reloj } from '@erp/shared';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/informes/dashboarddinamico/dashboards';
const API_KEY = 'ApiKeyGerente';
const USUARIO: UsuarioAutenticado = {
  id: 5,
  login: 'gerente',
  nombre: 'Juan',
  admin: true,
  entity: 1,
};

const DASH = {
  id: 3,
  nombre: 'Ventas diarias',
  descripcion: 'Resumen',
  colorTema: '#111',
  icono: 'fa-chart-bar',
  esPublico: 1,
  idAutor: 5,
  fechaCreacion: '2026-10-01 08:00:00',
  tms: '2026-11-20 10:00:00',
  tabsJson: '[{"orden":0,"nombre":"Ventas"}]',
};

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
  nombresPorIds: vi.fn(async () => [{ id: 5, nombre: 'Juan', apellido: 'Pérez' }]),
};
const dashboardsFalso = {
  visiblesPara: vi.fn(async () => [{ ...DASH, totalWidgets: 2 }]),
  porId: vi.fn(async (id: number) => (id === 3 ? DASH : null)),
  widgetsPorTab: vi.fn(async () => new Map([['Ventas', 2]])),
  widgets: vi.fn(async () => [
    {
      rowid: 1,
      tab_nombre: 'Ventas',
      tab_orden: 0,
      posicion: 1,
      ancho: 6,
      alto: 4,
      tipo_grafica: 'kpi',
      titulo: 'Ventas',
      config_json: '{}',
      sql_generado:
        "SELECT COUNT(*) n FROM llx_facture WHERE datef BETWEEN '{{fecha_desde}}' AND '{{fecha_hasta}}' AND fk_user_author = {{user_id}} AND entity IN (getEntity('facture')) AND x > {{const:MAIN_DELAY_X|7}} AND d > '{{constfecha:FECHA_X|2020-01-01}}' {{si_modulo:ticket}}AND 1=0{{fin_modulo}} LIMIT 50",
    },
    {
      rowid: 2,
      tab_nombre: 'Ventas',
      tab_orden: 0,
      posicion: 2,
      config_json: '{"a":1}',
      sql_generado: 'DELETE FROM llx_facture',
    },
    {
      rowid: 3,
      tab_nombre: 'Ventas',
      tab_orden: 0,
      posicion: 3,
      config_json: '',
      sql_generado: 'SELECT FALLA',
    },
  ]),
  soloLectura: vi.fn(async (trabajo: (c: object) => Promise<unknown>) =>
    trabajo({
      filasYColumnas: async (sql: string) => {
        sqlWidgets.push(sql);
        if (sql.includes('FALLA'))
          throw Object.assign(new Error('Unknown column FALLA'), { code: 'ER_BAD_FIELD_ERROR' });
        return { filas: [{ n: 4 }], columnas: ['n'] };
      },
    }),
  ),
};
const sqlWidgets: string[] = [];
const constantesFalso = {
  porNombres: vi.fn(async () => [
    { nombre: 'MAIN_DELAY_X', entidad: 1, valor: '15.50' },
    { nombre: 'FECHA_X', entidad: 1, valor: 'no es fecha' },
  ]),
};

describe('contrato apipos: /api/api.php/informes/dashboarddinamico/dashboards', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [DashboardsRepositorio, dashboardsFalso],
        [ConstantesRepositorio, constantesFalso],
        [Reloj, { ahora: () => new Date(2026, 10, 30, 21, 0, 0) }],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([BASE, `${BASE}/3`])('%s sin DOLAPIKEY → 401 Unauthenticated.', async (ruta) => {
    const res = await request(app.getHttpServer()).get(ruta).expect(401);
    expect(res.body).toEqual({ message: 'Unauthenticated.', requestId: expect.any(String) });
  });

  it('listado con user_id → 200', async () => {
    await request(app.getHttpServer())
      .get(`${BASE}?user_id=5`)
      .set('DOLAPIKEY', API_KEY)
      .expect(200)
      .expect({
        total: 1,
        dashboards: [
          {
            rowid: 3,
            nombre: 'Ventas diarias',
            descripcion: 'Resumen',
            color_tema: '#111',
            icono: 'fa-chart-bar',
            es_publico: 1,
            n_widgets: 2,
            date_creation: '2026-10-01 08:00:00',
            tms: '2026-11-20 10:00:00',
            propia: true,
            autor: 'Juan Pérez',
          },
        ],
      });
    expect(dashboardsFalso.visiblesPara).toHaveBeenCalledWith(5);
  });

  it('detalle → 200 con tabs', async () => {
    await request(app.getHttpServer())
      .get(`${BASE}/3`)
      .set('DOLAPIKEY', API_KEY)
      .expect(200)
      .expect({
        rowid: 3,
        nombre: 'Ventas diarias',
        descripcion: 'Resumen',
        color_tema: '#111',
        icono: 'fa-chart-bar',
        es_publico: 1,
        fk_user_creat: 5,
        date_creation: '2026-10-01 08:00:00',
        tms: '2026-11-20 10:00:00',
        tabs: [{ orden: 0, nombre: 'Ventas', total_widgets: 2 }],
      });
  });

  it('detalle inexistente → 404 { error: "Dashboard no encontrado" }', async () => {
    const res = await request(app.getHttpServer())
      .get(`${BASE}/9`)
      .set('DOLAPIKEY', API_KEY)
      .expect(404);
    expect(res.body).toEqual({ error: 'Dashboard no encontrado', requestId: expect.any(String) });
  });

  it('detalle con id no numérico → 500 (TypeError en apipos)', async () => {
    await request(app.getHttpServer()).get(`${BASE}/abc`).set('DOLAPIKEY', API_KEY).expect(500);
  });

  it('datos: variables del ERP (B31), fechas locales, LIMIT como tope y errores sin detalle de MySQL', async () => {
    const res = await request(app.getHttpServer())
      .post(`${BASE}/datos`)
      .set('DOLAPIKEY', API_KEY)
      .send({ id: 3, limit: 10 })
      .expect(200);
    expect(res.body).toMatchObject({
      dashboard: { rowid: 3, nombre: 'Ventas diarias' },
      fecha_desde: '2026-11-01',
      fecha_hasta: '2026-11-30',
      fecha_desde_comp: null,
    });
    const [ok, escritura, falla] = res.body.widgets;
    expect(ok.config).toEqual([]);
    expect(ok.datos).toMatchObject({ columnas: ['n'], filas: [{ n: 4 }], total: 1 });
    expect(ok.datos.sql_final).toBe(
      "SELECT COUNT(*) n FROM llx_facture WHERE datef BETWEEN '2026-11-01' AND '2026-11-30' AND fk_user_author = 5 AND entity IN (1) AND x > 15.5 AND d > '2020-01-01'  LIMIT 10",
    );
    expect(escritura.config).toEqual({ a: 1 });
    expect(escritura.datos).toEqual({
      error: 'SQL rechazado (solo SELECT).',
      sql: 'DELETE FROM llx_facture',
    });
    expect(falla.datos.error).toBe('Error SQL: no se pudo ejecutar la consulta del widget.');
    expect(JSON.stringify(falla.datos)).not.toContain('Unknown column');
    expect(sqlWidgets.at(-1)).toBe('SELECT FALLA LIMIT 10');
  });

  it('datos: user_id de otro usuario siendo no administrador → 403 (S7); sin id → 400', async () => {
    usuariosFalso.buscarActivoPorApiKey.mockResolvedValueOnce({ ...USUARIO, admin: false });
    await request(app.getHttpServer())
      .post(`${BASE}/datos`)
      .set('DOLAPIKEY', API_KEY)
      .send({ id: 3, user_id: 9 })
      .expect(403);
    const r = await request(app.getHttpServer())
      .post(`${BASE}/datos`)
      .set('DOLAPIKEY', API_KEY)
      .send({})
      .expect(400);
    expect(r.body.error).toBe("El campo 'id' es obligatorio.");
  });
});
