import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  PromocionesEstadoService,
  PromocionesParametrosService,
  PromocionesProductosService,
  PromocionesTercerosService,
  PromocionesWebService,
} from '@erp/domain/productos';
import { PromocionNoLanzable } from '../../../libs/domain/src/productos/promociones-estado.service.js';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const GESTOR = 'g'.repeat(64);
const SIN = 's'.repeat(64);
const EDITOR = 'e'.repeat(64);
const DUENO = 'd'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['integros.promociones.read'],
  6: ['facture.lire'],
  7: [
    'integros.promociones.read',
    'integros.estadoPromociones.write',
    'integros.promociones.delete',
  ],
  8: ['integros.promociones.read', 'integros.promociones.write'],
  9: ['integros.promociones.read', 'integros.promociones.write', 'integros.almacenes.cualquiera'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : t === GESTOR
          ? { usuario: usuario(7), idToken: 3 }
          : t === EDITOR
            ? { usuario: usuario(8), idToken: 4 }
            : t === DUENO
              ? { usuario: usuario(9), idToken: 5 }
              : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const promociones = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  ficha: vi.fn(async () => ({ id: 3 })),
  compras: vi.fn(async () => ({ compras: [], completo: true })),
  auditoria: vi.fn(async () => ({ promocion: [], terceros: [], productos: [] })),
};

const estado = {
  lanzar: vi.fn(async (_a: unknown, id: number) => {
    if (id === 9)
      throw new PromocionNoLanzable('2 producto(s) tienen datos incompletos.', ['A', 'B']);
  }),
  suspender: vi.fn(async () => undefined),
  eliminar: vi.fn(async () => undefined),
};

const parametros = {
  opciones: vi.fn(async () => ({ nivelesPrecio: [1] })),
  crear: vi.fn(async () => ({ id: 12, cambios: 15 })),
  editar: vi.fn(async () => ({ id: 3, cambios: 2 })),
  duplicar: vi.fn(async () => ({ id: 13, cambios: 15, codigo: 'PM1226-0000002' })),
};

const resultado = { cambios: 1, avisos: [] };
const productosPromo = {
  buscar: vi.fn(async () => [{ idProducto: 4, ref: 'A1' }]),
  agregar: vi.fn(async () => resultado),
  quitar: vi.fn(async () => resultado),
  actualizar: vi.fn(async () => resultado),
  regalo: vi.fn(async () => resultado),
  paso5: vi.fn(async () => resultado),
};

const tercerosPromo = {
  buscar: vi.fn(async () => ({ terceros: [], total: 0 })),
  categorias: vi.fn(async () => []),
  terceros: vi.fn(async () => ({ cambios: 1, productosRetirados: 0 })),
  cambiarCategorias: vi.fn(async () => ({ cambios: 1, productosRetirados: 0 })),
};

describe('Promociones web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PromocionesWebService, promociones],
        [PromocionesEstadoService, estado],
        [PromocionesParametrosService, parametros],
        [PromocionesProductosService, productosPromo],
        [PromocionesTercerosService, tercerosPromo],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin integros.promociones.read → 403; con él, listado, ficha, compras y auditoría', async () => {
    await con(http().post('/api/web/promociones/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/promociones/3'), SIN).expect(403);
    await con(http().post('/api/web/promociones/consulta'), LECTOR)
      .send({ cantidad: 5 })
      .expect(200);
    expect(promociones.consultar).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().get('/api/web/promociones/3'), LECTOR).expect(200, { id: 3 });
    expect(promociones.ficha).toHaveBeenCalledWith(1, 3);
    await con(http().get('/api/web/promociones/abc'), LECTOR).expect(400);
    await con(http().get('/api/web/promociones/3/compras'), LECTOR).expect(200);
    await con(http().get('/api/web/promociones/3/auditoria'), LECTOR).expect(200);
    expect(promociones.auditoria).toHaveBeenCalledWith(3);
  });

  it('lanzar y suspender exigen integros.estadoPromociones.write; eliminar, integros.promociones.delete', async () => {
    await con(http().post('/api/web/promociones/3/lanzar'), LECTOR).expect(403);
    await con(http().post('/api/web/promociones/3/suspender'), LECTOR).expect(403);
    await con(http().delete('/api/web/promociones/3'), LECTOR).expect(403);
    expect(estado.lanzar).not.toHaveBeenCalled();
    await con(http().post('/api/web/promociones/3/lanzar'), GESTOR).expect(204);
    expect(estado.lanzar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 3);
    await con(http().post('/api/web/promociones/3/suspender'), GESTOR).expect(204);
    await con(http().delete('/api/web/promociones/3'), GESTOR).expect(204);
    expect(estado.eliminar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 3);
  });

  it('si no se puede lanzar: 409 con el motivo y los productos afectados', async () => {
    const r = await con(http().post('/api/web/promociones/9/lanzar'), GESTOR).expect(409);
    expect(r.body).toMatchObject({
      error: '2 producto(s) tienen datos incompletos.',
      detalles: ['A', 'B'],
    });
  });

  it('crear, editar y opciones exigen integros.promociones.write; almacenes según su permiso', async () => {
    await con(http().post('/api/web/promociones'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/promociones/3'), LECTOR).send({}).expect(403);
    await con(http().get('/api/web/promociones/formulario/opciones'), LECTOR).expect(403);
    expect(parametros.crear).not.toHaveBeenCalled();

    const datos = { descripcion: 'X', tipo: 1 };
    await con(http().post('/api/web/promociones'), EDITOR)
      .send(datos)
      .expect(201, { id: 12, cambios: 15 });
    expect(parametros.crear).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }), false, datos);
    await con(http().put('/api/web/promociones/3'), DUENO).send(datos).expect(200);
    expect(parametros.editar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 9 }),
      true,
      3,
      datos,
    );
    // La ruta de opciones no la toma la ficha (:id).
    await con(http().get('/api/web/promociones/formulario/opciones'), EDITOR).expect(200, {
      nivelesPrecio: [1],
    });
    expect(promociones.ficha).not.toHaveBeenCalledWith(1, Number.NaN);
  });

  it('productos (pasos 4 y 5) exigen integros.promociones.write', async () => {
    await con(http().get('/api/web/promociones/3/productos/buscar?q=ar'), LECTOR).expect(403);
    await con(http().post('/api/web/promociones/3/productos'), LECTOR)
      .send({ ids: [4] })
      .expect(403);
    await con(http().post('/api/web/promociones/3/descuentos'), LECTOR).send({}).expect(403);
    expect(productosPromo.agregar).not.toHaveBeenCalled();

    await con(http().get('/api/web/promociones/3/productos/buscar?q=ar'), EDITOR).expect(200, [
      { idProducto: 4, ref: 'A1' },
    ]);
    expect(productosPromo.buscar).toHaveBeenCalledWith(3, 'ar');
    const editor = expect.objectContaining({ id: 8 });
    await con(http().post('/api/web/promociones/3/productos'), EDITOR)
      .send({ ids: [4] })
      .expect(200, resultado);
    expect(productosPromo.agregar).toHaveBeenCalledWith(editor, 3, { ids: [4] });
    await con(http().post('/api/web/promociones/3/productos/quitar'), EDITOR)
      .send({ ids: [4] })
      .expect(200);
    expect(productosPromo.quitar).toHaveBeenCalledWith(editor, 3, { ids: [4] });
    await con(http().patch('/api/web/promociones/3/productos/4'), EDITOR)
      .send({ campo: 'cantidadCompra', valor: 2 })
      .expect(200);
    expect(productosPromo.actualizar).toHaveBeenCalledWith(editor, 3, 4, {
      campo: 'cantidadCompra',
      valor: 2,
    });
    await con(http().post('/api/web/promociones/3/productos/4/regalos'), EDITOR)
      .send({ accion: 'agregar', idRegalo: 5 })
      .expect(200);
    expect(productosPromo.regalo).toHaveBeenCalledWith(editor, 3, 4, {
      accion: 'agregar',
      idRegalo: 5,
    });
    await con(http().post('/api/web/promociones/3/descuentos'), EDITOR)
      .send({ accion: 'quitar', ids: [4] })
      .expect(200);
    expect(productosPromo.paso5).toHaveBeenCalledWith(editor, 3, { accion: 'quitar', ids: [4] });
  });

  it('clientes, proveedores y categorías: consultar con read, cambiar con write', async () => {
    await con(
      http().get('/api/web/promociones/3/terceros/clientes?q=ana&elegidos=1'),
      LECTOR,
    ).expect(200);
    expect(tercerosPromo.buscar).toHaveBeenCalledWith(3, 'clientes', 'ana', true);
    await con(http().get('/api/web/promociones/3/categorias/proveedores'), LECTOR).expect(200);
    expect(tercerosPromo.categorias).toHaveBeenCalledWith(3, 'proveedores');
    await con(http().get('/api/web/promociones/3/terceros/otros'), LECTOR).expect(400);

    await con(http().post('/api/web/promociones/3/terceros/clientes'), LECTOR)
      .send({ accion: 'agregar', ids: [4] })
      .expect(403);
    await con(http().post('/api/web/promociones/3/categorias/clientes'), LECTOR)
      .send({ accion: 'agregar', ids: [4] })
      .expect(403);
    expect(tercerosPromo.terceros).not.toHaveBeenCalled();

    const editor = expect.objectContaining({ id: 8 });
    await con(http().post('/api/web/promociones/3/terceros/proveedores'), EDITOR)
      .send({ accion: 'quitar', ids: [4] })
      .expect(200, { cambios: 1, productosRetirados: 0 });
    expect(tercerosPromo.terceros).toHaveBeenCalledWith(editor, 3, 'proveedores', {
      accion: 'quitar',
      ids: [4],
    });
    await con(http().post('/api/web/promociones/3/categorias/clientes'), EDITOR)
      .send({ accion: 'agregar', ids: [5] })
      .expect(200);
    expect(tercerosPromo.cambiarCategorias).toHaveBeenCalledWith(editor, 3, 'clientes', {
      accion: 'agregar',
      ids: [5],
    });
  });

  it('duplicar exige integros.promociones.write', async () => {
    const fechas = { inicio: '2027-01-01 00:00', fin: '2027-01-31 23:59' };
    await con(http().post('/api/web/promociones/3/duplicar'), LECTOR).send(fechas).expect(403);
    expect(parametros.duplicar).not.toHaveBeenCalled();
    await con(http().post('/api/web/promociones/3/duplicar'), EDITOR)
      .send(fechas)
      .expect(200, { id: 13, cambios: 15, codigo: 'PM1226-0000002' });
    expect(parametros.duplicar).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }), 3, fechas);
  });
});
