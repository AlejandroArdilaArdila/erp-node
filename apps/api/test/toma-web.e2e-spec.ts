import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { TomaFisicaService, TomaWebService } from '@erp/domain/inventario';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const CONTADOR = 'c'.repeat(64);
const usuario = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const PERMISOS = ['integros.tomafisica.generar', 'integros.tomafisica.historial'];
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) => (t === CONTADOR ? { usuario, idToken: 1 } : null)),
  tienePermiso: vi.fn(async (_u: unknown, p: string) => PERMISOS.includes(p)),
  perfil: vi.fn(async () => ({ permisos: PERMISOS })),
};
const tomas = {
  catalogos: vi.fn(async () => ({ conceptos: [] })),
  pendientes: vi.fn(async () => []),
  productos: vi.fn(async () => ({ total: 0, filas: [] })),
  totales: vi.fn(async () => ({})),
  guardarLinea: vi.fn(async () => ({ borrado: false })),
  inicializar: vi.fn(async () => ({ lineas: 0 })),
  resumen: vi.fn(async () => ({})),
  cerrar: vi.fn(async () => ({ ref: 'TOMA-0000002' })),
  historial: vi.fn(async () => ({ total: 0, filas: [] })),
  detalle: vi.fn(async () => ({ id: 2, lineas: [] })),
  anular: vi.fn(async () => ({ ref: 'TOMA-0000002' })),
};
const tomaPos = {
  pdf: vi.fn(async (_id: number, permiso: (s: string) => Promise<boolean>) =>
    (await permiso('pdf_export'))
      ? { success: true, archivo: 'T.pdf', contenido: Buffer.from('%PDF') }
      : { success: false, message: 'No tiene permiso para exportar a PDF.' },
  ),
};

describe('Toma física web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [TomaWebService, tomas],
        [TomaFisicaService, tomaPos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test) => r.set('Cookie', `erp_sesion=${CONTADOR}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401', async () => {
    await http().get('/api/web/stock/toma/catalogos').set('x-erp-web', '1').expect(401);
  });

  it('cada acción llega al servicio con los permisos de la sesión', async () => {
    await con(http().get('/api/web/stock/toma/catalogos')).expect(200);
    const tiene = (tomas.catalogos.mock.calls[0] as unknown[] | undefined)?.[1] as (
      p: string,
    ) => boolean;
    expect(tiene('integros.tomafisica.generar')).toBe(true);
    expect(tiene('integros.tomafisica.cerrar')).toBe(false);
    await con(http().post('/api/web/stock/toma/linea')).send({ idProducto: 1 }).expect(200);
    expect(tomas.guardarLinea).toHaveBeenCalledWith(
      usuario,
      { idProducto: 1 },
      expect.any(Function),
    );
    await con(http().get('/api/web/stock/toma/pendientes?almacen=2')).expect(200);
    expect(tomas.pendientes).toHaveBeenCalledWith(usuario, 2, expect.any(Function));
    await con(http().get('/api/web/stock/toma/2')).expect(200);
    await con(http().post('/api/web/stock/toma/2/anular')).expect(200);
    expect(tomas.anular).toHaveBeenCalledWith(usuario, 2, expect.any(Function));
  });

  it('PDF sin integros.tomafisica.pdf_export → 403', async () => {
    await con(http().get('/api/web/stock/toma/2/pdf')).expect(403);
  });
});
