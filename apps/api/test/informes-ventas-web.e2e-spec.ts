import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  ResumenVentasService,
  VentasClienteService,
  VentasProductosMesService,
  VentasProductosService,
} from '@erp/domain/informes';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const PRODUCTOS = 'p'.repeat(64);
const CLIENTES = 'c'.repeat(64);
const EXPORTA = 'e'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['informes.informes.ver_informe_resumen_ventas'],
  6: ['facture.lire'],
  7: ['informes.informes.ver_informe_ventas_productos'],
  8: ['informes.informes.ver_informe_compras_cliente'],
  9: [
    'informes.informes.ver_informe_ventas_productos',
    'informes.informes.export_informe_ventas_productos',
  ],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : t === PRODUCTOS
          ? { usuario: usuario(7), idToken: 3 }
          : t === CLIENTES
            ? { usuario: usuario(8), idToken: 4 }
            : t === EXPORTA
              ? { usuario: usuario(9), idToken: 5 }
              : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const resumen = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };
const productos = {
  consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  configCosto: vi.fn(async () => ({ fuente: 'periodo' })),
  guardarConfigCosto: vi.fn(async () => ({ fuente: 'pmp' })),
  explicar: vi.fn(async () => ({ producto: 'A' })),
};
const porMes = {
  consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  detalleDiario: vi.fn(async () => []),
  configCosto: vi.fn(async () => ({ fuente: 'pmp' })),
  guardarConfigCosto: vi.fn(async () => ({ fuente: 'costo' })),
  explicar: vi.fn(async () => ({ producto: 'B' })),
};
const clientes = {
  consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
  facturasDeFila: vi.fn(async () => []),
};

describe('Informes de ventas web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ResumenVentasService, resumen],
        [VentasProductosService, productos],
        [VentasClienteService, clientes],
        [VentasProductosMesService, porMes],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('resumen de ventas: sin sesión 401, sin el permiso del informe 403, con él 200', async () => {
    await http()
      .post('/api/web/informes/ventas/resumen/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
    await con(http().post('/api/web/informes/ventas/resumen/consulta'), SIN).send({}).expect(403);
    await con(http().post('/api/web/informes/ventas/resumen/consulta'), LECTOR)
      .send({ cantidad: 12 })
      .expect(200, { filas: [], total: 0 });
    expect(resumen.consultar).toHaveBeenCalledWith(1, { cantidad: 12 });
  });

  it('ventas de productos: exige su propio permiso; consulta y configuración del costo', async () => {
    const ruta = '/api/web/informes/ventas/productos';
    await con(http().post(`${ruta}/consulta`), LECTOR)
      .send({})
      .expect(403);
    await con(http().get(`${ruta}/costo`), LECTOR).expect(403);
    await con(http().post(`${ruta}/consulta`), PRODUCTOS)
      .send({ cantidad: 5 })
      .expect(200);
    expect(productos.consultar).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().get(`${ruta}/costo`), PRODUCTOS).expect(200, { fuente: 'periodo' });
  });

  it('ventas por cliente: permiso ver_informe_compras_cliente; consulta y facturas de una fila', async () => {
    const ruta = '/api/web/informes/ventas/clientes';
    await con(http().post(`${ruta}/consulta`), PRODUCTOS)
      .send({})
      .expect(403);
    await con(http().post(`${ruta}/consulta`), CLIENTES)
      .send({ cantidad: 3 })
      .expect(200);
    expect(clientes.consultar).toHaveBeenCalledWith(1, { cantidad: 3 });
    await con(http().post(`${ruta}/facturas`), CLIENTES)
      .send({ idTercero: 2, idProducto: 7 })
      .expect(200, []);
    expect(clientes.facturasDeFila).toHaveBeenCalledWith(1, { idTercero: 2, idProducto: 7 });
  });

  it('ventas por mes: mismo permiso que ventas de productos; grilla, días y costo', async () => {
    const ruta = '/api/web/informes/ventas/productos-mes';
    await con(http().post(`${ruta}/consulta`), CLIENTES)
      .send({})
      .expect(403);
    await con(http().post(`${ruta}/consulta`), PRODUCTOS)
      .send({ cantidad: 4 })
      .expect(200);
    expect(porMes.consultar).toHaveBeenCalledWith(1, { cantidad: 4 });
    await con(http().post(`${ruta}/dias`), PRODUCTOS)
      .send({ idCliente: 2, idProducto: 9 })
      .expect(200, []);
    await con(http().get(`${ruta}/costo`), PRODUCTOS).expect(200, { fuente: 'pmp' });
  });

  it('cambiar el costo: Ventas de productos con su permiso; Ventas por mes con el de exportar', async () => {
    const r = '/api/web/informes/ventas';
    await con(http().post(`${r}/productos/costo`), LECTOR)
      .send({ fuente: 'pmp' })
      .expect(403);
    await con(http().post(`${r}/productos/costo`), PRODUCTOS)
      .send({ fuente: 'pmp' })
      .expect(200, { fuente: 'pmp' });
    expect(productos.guardarConfigCosto).toHaveBeenCalledWith(1, { fuente: 'pmp' });
    // Como en Dolibarr: ver el informe no basta para cambiar el costo de Ventas por mes.
    await con(http().post(`${r}/productos-mes/costo`), PRODUCTOS)
      .send({ fuente: 'costo' })
      .expect(403);
    await con(http().post(`${r}/productos-mes/costo`), EXPORTA)
      .send({ fuente: 'costo' })
      .expect(200, { fuente: 'costo' });
    expect(porMes.guardarConfigCosto).toHaveBeenCalledWith(1, { fuente: 'costo' });
  });

  it('¿Cómo se calculó?: con el permiso de ver Ventas de productos, en los dos informes', async () => {
    const r = '/api/web/informes/ventas';
    await http().post(`${r}/productos/explicar`).set('x-erp-web', '1').send({}).expect(401);
    await con(http().post(`${r}/productos/explicar`), CLIENTES)
      .send({ idProducto: 9 })
      .expect(403);
    await con(http().post(`${r}/productos/explicar`), PRODUCTOS)
      .send({ idProducto: 9 })
      .expect(200, { producto: 'A' });
    expect(productos.explicar).toHaveBeenCalledWith(1, { idProducto: 9 });
    await con(http().post(`${r}/productos-mes/explicar`), CLIENTES)
      .send({ idProducto: 9 })
      .expect(403);
    await con(http().post(`${r}/productos-mes/explicar`), PRODUCTOS)
      .send({ idProducto: 9, idCliente: 2 })
      .expect(200, { producto: 'B' });
    expect(porMes.explicar).toHaveBeenCalledWith(1, { idProducto: 9, idCliente: 2 });
  });
});
