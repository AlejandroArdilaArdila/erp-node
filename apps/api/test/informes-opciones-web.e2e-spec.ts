import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  OpcionesInformesService,
  PdfInformesService,
  VentasProductosService,
} from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const tokens: Record<string, { id: number; permisos: string[] }> = {
  ['i'.repeat(64)]: {
    id: 5,
    permisos: [
      'informes.informes.ver_informe_inventario',
      'informes.informes.ver_informe_ventas_productos',
    ],
  },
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
const pdfs = {
  pdf: vi.fn(async () => ({
    contenido: Buffer.from('%PDF-1.3 prueba'),
    nombre: 'informe-ventas-resumen-20261208.pdf',
  })),
};

const ventasProductos = {
  consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
};

describe('Opciones de los informes web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [OpcionesInformesService, opciones],
        [PdfInformesService, pdfs],
        [VentasProductosService, ventasProductos],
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

  const post = (token?: string) => {
    const r = request(app.getHttpServer()).post('/api/web/informes/pdf').set('x-erp-web', '1');
    return token ? r.set('Cookie', `erp_sesion=${token}`) : r;
  };

  it('PDF: exige sesión y algún permiso de informes', async () => {
    await post().send({}).expect(401);
    await post(tFacturas).send({}).expect(403);
  });

  it('PDF: pasa el cuerpo y el usuario, y responde el PDF con su nombre', async () => {
    // Más de 100 KB (el límite JSON por defecto): el PDF admite hasta 8 MB.
    const filas = Array.from({ length: 3000 }, (_, i) => [`Producto ${i}`, '$ 1.234.567,89']);
    const cuerpo = { nombre: 'informe-ventas-resumen', titulo: 'Resumen', filas };
    const r = await post(tInformes).send(cuerpo).expect(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toContain('informe-ventas-resumen-20261208.pdf');
    expect(pdfs.pdf).toHaveBeenCalledWith(cuerpo, 'u');
  });

  it('el límite propio del PDF no deja sin cuerpo JSON a las demás rutas', async () => {
    // Regresión: un express.json() montado solo en /pdf hacía que Nest no registrara el suyo y
    // las consultas de los informes llegaban sin parámetros (400 "fechaDesde: undefined").
    const cuerpo = { desde: 0, cantidad: 5, parametros: { fechaDesde: '2026-12-01' } };
    await request(app.getHttpServer())
      .post('/api/web/informes/ventas/productos/consulta')
      .set('x-erp-web', '1')
      .set('Cookie', `erp_sesion=${tInformes}`)
      .send(cuerpo)
      .expect(200);
    expect(ventasProductos.consultar).toHaveBeenCalledWith(1, cuerpo);
  });
});
