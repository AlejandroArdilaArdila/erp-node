import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { FiscalRepositorio } from '../../../libs/domain/src/configuracion/fiscal.repositorio.js';
import { ProductosClienteRepositorio } from '../../../libs/domain/src/productos/productos-cliente.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const API_KEY = 'ApiKeyCajero';
const USUARIO: UsuarioAutenticado = {
  id: 5,
  login: 'cajero',
  nombre: 'C',
  admin: false,
  entity: 1,
};

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
};
const constantes = new Map<string, string>([['INTEGROS_CARACTERISTICAS_PRODUCTO', '1']]);
const constantesFalso = {
  porNombres: vi.fn(async (nombres: string[]) =>
    nombres.flatMap((n) => (constantes.has(n) ? [{ nombre: n, valor: constantes.get(n)! }] : [])),
  ),
};
const productosClienteFalso = {
  delCliente: vi.fn(async () => [
    {
      rowid: 1,
      fkSoc: 2,
      fkProduct: 7,
      referencia: null,
      nombre: 'Kiwi',
      cantidadTipica: 2.5,
      fechaCreacion: null,
      barcode: null,
      stock: 49.5,
      caracteristicas: '["Rojo",""]',
    },
  ]),
  todas: vi.fn(async () => [
    { fkSoc: 3, fkProduct: 9 },
    { fkSoc: 2, fkProduct: 7 },
    { fkSoc: 3, fkProduct: 8 },
  ]),
};
const tercerosFalso = {
  nombresPorIds: vi.fn(async () => [
    { id: 2, nombre: 'ZAPATERIA' },
    { id: 3, nombre: 'ABARROTES' },
  ]),
};
const fiscalFalso = {
  valorUvt: vi.fn(async (anio: number) => (anio === 2025 ? 49799 : null)),
  actividadesIcaActivas: vi.fn(async () => [{ agrupacion: 102, tarifa: 6.9, baseUvt: 2.5 }]),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: productos por cliente, actividades ICA y licencias', () => {
  let app: NestExpressApplication;
  const get = (ruta: string) =>
    request(app.getHttpServer()).get(`/api/api.php/${ruta}`).set('DOLAPIKEY', API_KEY);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [ConstantesRepositorio, constantesFalso],
        [ProductosClienteRepositorio, productosClienteFalso],
        [TercerosRepositorio, tercerosFalso],
        [FiscalRepositorio, fiscalFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  const productosDel2 = {
    cliente_id: 2,
    total: 1,
    productos: [
      {
        rowid: 1,
        fk_soc: 2,
        fk_product: 7,
        referencia: '',
        nombre: 'Kiwi',
        barcode: '',
        cantidad_tipica: 2.5,
        stock_actual: 49.5,
        fecha_creacion: null,
        caracteristicas: ['Rojo'],
      },
    ],
    ids: [7],
  };

  it.each([
    'integrosone/productos/clientes?idcliente=2',
    'integrosone/productos/clientes/2',
    'integrosapk/productos/clientes/2',
  ])('%s → productos del cliente', async (ruta) => {
    await get(ruta).expect(200).expect(productosDel2);
    expect(productosClienteFalso.delCliente).toHaveBeenLastCalledWith(2);
  });

  it('sin idcliente → todos los clientes con sus ids, por nombre', async () => {
    await get('integrosone/productos/clientes')
      .expect(200)
      .expect({
        total_clientes: 2,
        clientes: [
          { cliente_id: 3, cliente_nombre: 'ABARROTES', ids: [9, 8] },
          { cliente_id: 2, cliente_nombre: 'ZAPATERIA', ids: [7] },
        ],
      });
  });

  it('actividadesEconomicasIca: base en pesos con la UVT del año anterior si falta la del actual', async () => {
    await get('integrospos/pos/actividadesEconomicasIca')
      .expect(200)
      .expect([{ agrupacion: 102, tarifa: 6.9, baseUvt: 2.5, base_imponible: 124497.5 }]);
  });

  describe('pos/licencias', () => {
    it('sin configuración → 422', async () => {
      const res = await get('integrospos/pos/licencias').expect(422);
      expect(res.body.status).toBe(0);
    });

    it('con configuración: responde el plan; sin conexión → 502 sin detalles internos', async () => {
      constantes.set('FACTURACIONE_MYPARAM8', 'https://fe.ejemplo.com/api/');
      constantes.set('FACTURACIONE_APIKEY', 'secreta');
      const fetchFalso = vi.spyOn(globalThis, 'fetch');
      fetchFalso.mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 1, plan: 'PRO', usuarios: [{ id: 1 }] }), {
          status: 200,
        }),
      );
      await get('integrospos/pos/licencias')
        .expect(200)
        .expect({ status: 1, plan: 'PRO', usuarios: [{ id: 1 }] });
      const [url, opciones] = fetchFalso.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://fe.ejemplo.com/api/licencias/estado');
      expect(opciones.headers).toMatchObject({ apikey: 'secreta' });

      fetchFalso.mockResolvedValueOnce(new Response('<html>', { status: 500 }));
      await get('integrospos/pos/licencias')
        .expect(502)
        .expect({ status: 0, message: 'Respuesta no valida de la API de licencias (HTTP 500).' });

      fetchFalso.mockRejectedValueOnce(new TypeError('fetch failed https://fe.ejemplo.com'));
      const res = await get('integrospos/pos/licencias').expect(502);
      expect(res.body).toEqual({ status: 0, message: 'Sin conexion con la API de licencias.' });
      expect(JSON.stringify(res.body)).not.toContain('secreta');
    });
  });
});
