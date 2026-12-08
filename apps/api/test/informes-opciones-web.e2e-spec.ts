import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { OpcionesInformesService } from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['i'.repeat(64)]: { id: 5, permisos: ['informes.informes.ver_informe_inventario'] },
  ['f'.repeat(64)]: { id: 6, permisos: ['facture.lire'] },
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
  // Igual que SesionWebService: el permiso de módulo lo cumple cualquiera de sus subpermisos.
  tienePermiso: vi.fn(
    async (u: { id: number }, p: string) =>
      porId.get(u.id)?.some((x) => x === p || x.startsWith(`${p}.`)) ?? false,
  ),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: porId.get(u.id) ?? [] })),
};
const resultado = {
  usuarios: [{ id: 1, texto: 'Ana Pérez (ana)' }],
  categoriasProducto: [{ id: 9, texto: 'Lácteos' }],
  categoriasProveedor: [],
  centrosCosto: [],
  centroCostoActivo: false,
};
const opciones = { opciones: vi.fn(async () => resultado) };

describe('Opciones de los informes web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OpcionesInformesService, opciones],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const get = (token?: string) => {
    const r = request(app.getHttpServer()).get('/api/web/informes/opciones').set('x-erp-web', '1');
    return token ? r.set('Cookie', `erp_sesion=${token}`) : r;
  };
  const [tInformes, tFacturas] = Object.keys(tokens) as [string, string];

  it('sin sesión → 401', async () => {
    await get().expect(401);
  });

  it('sin ningún permiso de informes → 403', async () => {
    await get(tFacturas).expect(403);
  });

  it('con cualquier permiso de informes devuelve las listas de su entidad', async () => {
    await get(tInformes).expect(200, resultado);
    expect(opciones.opciones).toHaveBeenCalledWith(1);
  });
});
