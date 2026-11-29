import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { CotizacionesRepositorio } from '../../../libs/domain/src/facturacion/cotizaciones.repositorio.js';
import { PedidosRepositorio } from '../../../libs/domain/src/pedidos/pedidos.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const API_KEY = 'ApiKeyVendedor';
const USUARIO: UsuarioAutenticado = { id: 5, login: 'vend', nombre: 'V', admin: false, entity: 1 };

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
  nombresPorIds: vi.fn(async () => []),
};
const constantesFalso = { porNombres: vi.fn(async () => []) };
const tercerosFalso = {
  paraPedido: vi.fn(async (f: { id?: number; siren?: string }) =>
    f.id === 2 || f.siren === '222'
      ? { id: 2, nombre: 'CONSUMIDOR', documento: '222', cliente: 1, estado: 1 }
      : f.id === 3
        ? { id: 3, nombre: 'INACTIVO', documento: '333', cliente: 1, estado: 0 }
        : null,
  ),
  contactoActivoPorEmail: vi.fn(async () => 44),
  basicosPorIds: vi.fn(async () => []),
};
const productosFalso = {
  paraPedido: vi.fn(async () => [
    {
      id: 7,
      ref: 'P7',
      etiqueta: 'Cerveza',
      descripcion: null,
      precio: 2521.01,
      precioConIva: 3000,
      iva: 19,
      tipo: 0,
    },
  ]),
  basicosPorIds: vi.fn(async () => []),
  preciosLista1: vi.fn(async () => []),
};
const pedidosFalso = {
  ordenPorRefCliente: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
  crearOrden: vi.fn(async () => 45),
  crearLineaOrden: vi.fn(async () => undefined),
  cerrarOrden: vi.fn(async () => undefined),
  preordenPorReferencia: vi.fn(async (): Promise<number | null> => null),
  crearPreorden: vi.fn(async () => 12),
  crearLineaPreorden: vi.fn(async () => 31),
  cerrarPreorden: vi.fn(async () => undefined),
  crearExtrafieldsPreorden: vi.fn(async () => undefined),
};
const cotizacionesFalso = {
  idsExistentes: vi.fn(async () => new Set([10])),
  encabezado: vi.fn(async () => ({
    id: 10,
    ref: 'POS10',
    fecha: null,
    total: 0,
    idCliente: 2,
    notaPrivada: null,
    refLocal: 'L-10',
  })),
  lineas: vi.fn(async () => []),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: órdenes de venta, preórdenes y validar-masivo', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}) =>
    request(app.getHttpServer()).post(`/api/${ruta}`).set('DOLAPIKEY', API_KEY).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [ConstantesRepositorio, constantesFalso],
        [TercerosRepositorio, tercerosFalso],
        [ProductosRepositorio, productosFalso],
        [PedidosRepositorio, pedidosFalso],
        [CotizacionesRepositorio, cotizacionesFalso],
        [TransaccionesLegado, transaccionesFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  describe('ordenventa/crear', () => {
    const orden = {
      customerId: 2,
      employeeId: 5,
      refLocal: 'OV-1',
      lines: [{ idProduct: 7, cant: 2, precio: 2521.01, nivelPrecioConIva: 3000, tva_tx: 19 }],
    };

    it('crea la orden en borrador con totales redondeados y candado por refLocal', async () => {
      await post('api.php/integrospos/ordenventa/crear', orden).expect(200).expect({
        success: true,
        idOrden: 45,
        ref: '(PROV45)',
        fk_statut: 0,
        total_ht: 5042.02,
        total_tva: 957.98,
        total_ttc: 6000,
      });
      expect(transaccionesFalso.conBloqueo).toHaveBeenCalledWith(
        'ordenventa:OV-1',
        expect.any(Function),
      );
      expect(pedidosFalso.crearOrden).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          idCliente: 2,
          refCliente: 'OV-1',
          fechaOrden: '2026-11-29',
          moneda: 'COP',
        }),
      );
    });

    it('corrige apipos: un reenvío con el mismo refLocal devuelve la orden ya creada', async () => {
      pedidosFalso.ordenPorRefCliente.mockResolvedValueOnce({
        rowid: 45,
        ref: '(PROV45)',
        fk_statut: 0,
        total_ht: 5042.02,
        total_tva: 957.98,
        total_ttc: 6000,
      });
      await post('api.php/integrospos/ordenventa/crear', orden)
        .expect(200)
        .expect((r) => expect(r.body).toMatchObject({ idOrden: 45, ref: '(PROV45)' }));
      expect(pedidosFalso.crearOrden).not.toHaveBeenCalled();
    });

    it('validaciones (401) y employeeId de otro usuario (403)', async () => {
      const r1 = await post('api.php/integrospos/ordenventa/crear', {}).expect(401);
      expect(r1.body.message).toBe("El campo 'customerId' es obligatorio.");
      const r2 = await post('api.php/integrospos/ordenventa/crear', {
        ...orden,
        customerId: 99,
      }).expect(401);
      expect(r2.body.message).toBe('El cliente con id [99] no existe.');
      const r3 = await post('api.php/integrospos/ordenventa/crear', {
        ...orden,
        lines: [{ idProduct: 8 }],
      }).expect(401);
      expect(r3.body.message).toBe('El producto con id [8] no existe.');
      await post('api.php/integrospos/ordenventa/crear', { ...orden, employeeId: 1 }).expect(403);
    });
  });

  describe('preorden/crear', () => {
    const preorden = {
      customerId: 2,
      order_reference: 'APK-1',
      customer_email: 'c@x.com',
      lines: [{ idProduct: 7, cant: 3 }],
    };

    it('crea PRE-YYYY-NNNN con el precio del producto y candado por referencia', async () => {
      const res = await post('api.php/integrospos/preorden/crear', preorden).expect(200);
      expect(transaccionesFalso.conBloqueo).toHaveBeenCalledWith(
        'preorden:APK-1',
        expect.any(Function),
      );
      expect(res.body).toMatchObject({
        success: true,
        id: 12,
        ref: 'PRE-2026-0012',
        status: 'draft',
        customer_id: 2,
        customer_siren: '222',
        order_reference: 'APK-1',
        origen_orden: '1',
        contact_id: 44,
        total_ht: 7563.03,
        total_tva: 1436.98,
        total_ttc: 9000.01,
        lines_added: 1,
        lines: [
          expect.objectContaining({ idLinea: 31, idProduct: 7, ref: 'P7', cant: 3, tva_tx: 19 }),
        ],
      });
    });

    it('referencia repetida → 409 DUPLICATE_ORDER_REFERENCE', async () => {
      pedidosFalso.preordenPorReferencia.mockResolvedValueOnce(9);
      await post('api.php/integrospos/preorden/crear', preorden)
        .expect(409)
        .expect((r) =>
          expect(r.body).toMatchObject({
            success: false,
            error: 'Ya existe una pre-orden con la referencia: APK-1',
            code: 'DUPLICATE_ORDER_REFERENCE',
            existing_preorder_id: 9,
          }),
        );
    });

    it('cliente inactivo y líneas inválidas → 401', async () => {
      const r1 = await post('api.php/integrospos/preorden/crear', {
        ...preorden,
        customerId: 3,
      }).expect(401);
      expect(r1.body.message).toBe('El cliente está inactivo.');
      const r2 = await post('api.php/integrospos/preorden/crear', {
        ...preorden,
        lines: [{ idProduct: 7, cant: 0 }],
      }).expect(401);
      expect(r2.body.message).toBe("Línea 1: 'cant' es obligatorio y debe ser mayor a 0.");
    });
  });

  it('pedidos/erp/validar-masivo: estados por ref_local', async () => {
    await post('pedidos/erp/validar-masivo', {
      items: [
        { ref_local: 'L-10', id_factura: 10, numero_servidor: 'POS10' },
        { ref_local: 'OTRO', id_factura: 10 },
        { ref_local: 'X', id_factura: 99 },
        { ref_local: 'Y' },
      ],
    })
      .expect(200)
      .expect((r) => {
        expect(r.body['L-10'].estado).toBe('coincide');
        expect(r.body['L-10'].erp).toMatchObject({ rowid: 10, ref: 'POS10', refLocal: 'L-10' });
        expect(r.body.OTRO.estado).toBe('no_coincide');
        expect(r.body.X).toEqual({ estado: 'no_existe', erp: null });
        expect(r.body.Y).toEqual({ estado: 'sin_referencia', erp: null });
      });
    const res = await post('pedidos/erp/validar-masivo', { items: [{ id_factura: 1 }] }).expect(
      401,
    );
    expect(res.body.message).toBe('items[0].ref_local es obligatorio.');
  });
});
