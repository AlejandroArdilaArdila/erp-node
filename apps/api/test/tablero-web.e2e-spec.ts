import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { TableroRepositorio } from '../../../libs/domain/src/informes/tablero/tablero.repositorio.js';
import { PreferenciasUsuarioRepositorio } from '../../../libs/domain/src/auth/preferencias-usuario.repositorio.js';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VENDEDOR = 'v'.repeat(64);
const BODEGA = 'b'.repeat(64);
const usuario = (id: number) => ({
  id,
  login: `u${id}`,
  nombre: 'Prueba',
  admin: false,
  entity: 1,
});
const PERMISOS: Record<number, string[]> = { 5: ['facture.lire'], 6: ['stock.lire'] };

const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === VENDEDOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === BODEGA
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  perfil: vi.fn(async (u: { id: number }) => ({ usuario: u, permisos: PERMISOS[u.id] ?? [] })),
  tienePermiso: vi.fn(async () => false),
};

const repo = {
  ventasPorHora: vi.fn(async () => [{ clave: '10', total: '120000.00', cantidad: 2 }]),
  recaudoPorMedio: vi.fn(async () => [{ medio: 'Efectivo', total: '120000.00', pagos: 2 }]),
  productosMasVendidos: vi.fn(async () => []),
  ventas: vi.fn(async () => ({ total: '0.00', cantidad: 0 })),
};

const guardadas = new Map<string, string>();
const preferencias = {
  leer: vi.fn(
    async (id: number, _e: number, param: string) => guardadas.get(`${id}:${param}`) ?? null,
  ),
  guardar: vi.fn(async (id: number, _e: number, param: string, valor: string) => {
    guardadas.set(`${id}:${param}`, valor);
  }),
  borrar: vi.fn(async (id: number, _e: number, param: string) => {
    guardadas.delete(`${id}:${param}`);
  }),
};

describe('Tablero web (e2e): /api/web/tablero', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [TableroRepositorio, repo],
        [PreferenciasUsuarioRepositorio, preferencias],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });

  const get = (ruta: string, token?: string) => {
    const r = request(app.getHttpServer()).get(`/api/web/tablero${ruta}`);
    return token ? r.set('Cookie', `erp_sesion=${token}`) : r;
  };

  it('401 sin sesión', async () => {
    const res = await get('').expect(401);
    expect(res.body.error).toBe('Sesión vencida o no iniciada.');
  });

  it('el catálogo trae solo los widgets permitidos y los no migrados con su motivo', async () => {
    const res = await get('', BODEGA).expect(200);
    const widgets = res.body.widgets as Array<{ clave: string }>;
    expect(widgets.map((w) => w.clave)).toEqual(['stock']);
    expect(res.body.widgets[0]).toMatchObject({
      titulo: 'Inventario',
      ancho: 2,
      reemplaza: ['box_produits_alerte_stock'],
    });
    expect(Object.keys(res.body.noMigrados)).toContain('box_comptes');
  });

  it('200 con los datos del widget; las 24 horas del día aunque solo haya ventas en una', async () => {
    const res = await get('/movimiento-hoy', VENDEDOR).expect(200);
    expect(res.body.horas).toHaveLength(24);
    expect(res.body.horas[10]).toEqual({ clave: '10', total: '120000.00', cantidad: 2 });
    expect(res.body.recaudo).toEqual([{ medio: 'Efectivo', total: '120000.00', pagos: 2 }]);
  });

  it('periodo por query', async () => {
    const res = await get('/productos-vendidos?periodo=semana', VENDEDOR).expect(200);
    expect(res.body.periodo).toBe('semana');
  });

  it('403 sin el permiso del widget; 404 si no existe; 400 con periodo inválido', async () => {
    const r403 = await get('/movimiento-hoy', BODEGA).expect(403);
    expect(r403.body.error).toBe('No tiene permiso para esta acción.');
    const r404 = await get('/no-existe', VENDEDOR).expect(404);
    expect(r404.body.error).toBe('El widget no existe.');
    const r400 = await get('/productos-vendidos?periodo=x', VENDEDOR).expect(400);
    expect(r400.body.error).toMatch(/^Periodo inválido/);
  });

  describe('preferencias (orden y ocultos)', () => {
    const PERMISOS_VENDEDOR = ['facture.lire', 'stock.lire'];
    beforeAll(() => {
      PERMISOS[5] = PERMISOS_VENDEDOR;
    });

    const put = (cuerpo: object, conCabecera = true) => {
      const r = request(app.getHttpServer())
        .put('/api/web/tablero/preferencias')
        .set('Cookie', `erp_sesion=${VENDEDOR}`);
      return (conCabecera ? r.set('x-erp-web', '1') : r).send(cuerpo);
    };

    it('403 sin la cabecera x-erp-web (CSRF), sin guardar', async () => {
      await put({ orden: ['stock'], ocultos: [] }, false).expect(403);
      expect(preferencias.guardar).not.toHaveBeenCalled();
    });

    it('guarda y el catálogo vuelve en el orden del usuario con los ocultos marcados', async () => {
      const res = await put({ orden: ['stock', 'dian'], ocultos: ['dian'] }).expect(200);
      const claves = (res.body.widgets as Array<{ clave: string; oculto: boolean }>).map(
        (w) => `${w.clave}${w.oculto ? '*' : ''}`,
      );
      expect(claves.slice(0, 3)).toEqual(['stock', 'dian*', 'indicadores']);
      const cat = await get('', VENDEDOR).expect(200);
      expect(cat.body.widgets[0].clave).toBe('stock');
      expect(guardadas.get('5:ERP_WEB_TABLERO')).toContain('"ocultos":["dian"]');
    });

    it('400 con una clave desconocida', async () => {
      const res = await put({ orden: ['otro'], ocultos: [] }).expect(400);
      expect(res.body.error).toMatch(/^Preferencias inválidas/);
    });

    it('DELETE restablece el orden por defecto', async () => {
      const res = await request(app.getHttpServer())
        .delete('/api/web/tablero/preferencias')
        .set('Cookie', `erp_sesion=${VENDEDOR}`)
        .set('x-erp-web', '1')
        .expect(200);
      expect(res.body.widgets[0]).toMatchObject({ clave: 'indicadores', oculto: false });
      expect(guardadas.size).toBe(0);
    });
  });
});
