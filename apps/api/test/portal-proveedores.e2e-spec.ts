import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { PedidosRepositorio } from '../../../libs/domain/src/pedidos/pedidos.repositorio.js';
import { PreciosEventoRepositorio } from '../../../libs/domain/src/productos/precios-evento.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { AccesosProveedorRepositorio } from '../../../libs/domain/src/terceros/accesos-proveedor.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

// bcrypt de '123456' generado con password_hash de PHP 8.4.
const HASH = '$2y$04$/jHukwdkI/WFsXBbcG7BSOPB1cw3RaGxDW6PlRfJJVo9qTohZNyvK';
const acceso = (o: object) => ({
  id: 1,
  idContacto: 950,
  idProveedor: 900,
  passCrypted: HASH,
  apiKey: cifrarApiKeyDolibarr('KEY-900', 'clave-de-prueba'),
  debeCambiarClave: 1,
  nombres: 'Ana',
  apellidos: 'Pérez',
  email: 'ana@prueba.test',
  nit: '900111222',
  razonSocial: 'Proveedor Prueba SAS',
  ...o,
});
const ACCESOS = [
  acceso({}),
  // Mismo correo en otro proveedor, con clave md5 y api_key sin cifrar.
  acceso({
    id: 3,
    idProveedor: 901,
    passCrypted: 'e10adc3949ba59abbe56e057f20f883e',
    apiKey: 'KEY-901',
    debeCambiarClave: 0,
    email: 'doble@prueba.test',
  }),
  acceso({ id: 4, idProveedor: 902, email: 'sinkey@prueba.test', apiKey: '' }),
];
const accesosFalso = {
  habilitados: vi.fn(async (f: { correo?: string; idProveedor?: number }) =>
    ACCESOS.filter(
      (a) =>
        (f.correo === undefined ||
          a.email === f.correo ||
          (a.id === 1 && f.correo === 'doble@prueba.test')) &&
        (f.idProveedor === undefined || a.idProveedor === f.idProveedor),
    ),
  ),
};
const preciosFalso = {
  resumenDeProveedor: vi.fn(async () => [
    {
      id_producto: 7,
      referencia: 'P7',
      descripcion: 'Arroz',
      codigos_barras: '770, 771',
      stock: '120.00000000',
      embalaje: '24.00',
      costo_evento_unidad: '1500.00000000',
      precio_base_sin_iva: '36000.0000000000',
      pct_iva: '19.000',
      pct_desc_proveedor: '5.000',
      total_costo_con_iva: '1695.00000000',
      costo_neto_sin_iva: '1424.3697478992',
      precio_afiliado_con_iva: '1800.00000000',
      precio_afiliado_sin_iva: '1512.6050420168',
      ganancia_sin_iva: null,
      pct_ganancia: '6.200',
      pct_desc_cliente_sin_iva: '0.000',
      estado: '',
      ultima_fecha: '2026-09-10 08:30:00',
    },
  ]),
  productosDeProveedor: vi.fn(async () => [7, 8]),
  categoriasDeProductos: vi.fn(async () => [
    { id_producto: 7, id: 3, nombre: 'img10' },
    { id_producto: 8, id: 3, nombre: 'img10' },
    { id_producto: 7, id: 2, nombre: 'IMG2' },
    { id_producto: 8, id: 1, nombre: 'Abarrotes' },
  ]),
  caracteristicas: vi.fn(async () => new Map([[7, '["Bolsa", " 500 g", ""]']])),
};
const constantesFalso = {
  porNombres: vi.fn(async () => [
    { nombre: 'INTEGROS_CARACTERISTICAS_PRODUCTO', entidad: 1, valor: '1' },
    { nombre: 'MAIN_INFO_SOCIETE_NOM', entidad: 1, valor: 'MI EMPRESA' },
  ]),
};
const tercerosFalso = {
  paraPedido: vi.fn(async (f: { id?: number }) =>
    f.id === 900
      ? { id: 900, nombre: 'PROV', documento: '900111222', cliente: 0, estado: 1 }
      : f.id === 2
        ? { id: 2, nombre: 'CONSUMIDOR', documento: '222', cliente: 1, estado: 1 }
        : null,
  ),
  contactoActivoPorEmail: vi.fn(async () => null),
  datosDeDocumento: vi.fn(async () => ({
    nombre: 'CONSUMIDOR',
    direccion: 'Calle 1',
    codigoPostal: '11001',
    telefono: null,
    email: null,
  })),
};
const productosFalso = {
  paraPedido: vi.fn(async () => [
    {
      id: 7,
      ref: 'P7',
      etiqueta: 'Arroz',
      descripcion: '',
      precio: 1000,
      precioConIva: 1190,
      iva: 19,
      tipo: 0,
    },
  ]),
};
const pedidosFalso = {
  preordenPorReferencia: vi.fn(async (): Promise<number | null> => null),
  crearPreorden: vi.fn(async (_tx: unknown, _p: object) => 12),
  crearLineaPreorden: vi.fn(async () => 31),
  cerrarPreorden: vi.fn(async () => undefined),
  crearExtrafieldsPreorden: vi.fn(async (_tx: unknown, _e: object) => undefined),
  preordenPorRef: vi.fn(async (ref: string) =>
    ref === 'PRE-2026-0012'
      ? {
          id: 12,
          ref,
          idCliente: 2,
          totalSinIva: 2500,
          totalIva: 475,
          total: 2975,
          idProveedor: 900,
          referenciaPedido: 'PRESTA-1',
        }
      : null,
  ),
  lineasPreorden: vi.fn(async () => [
    {
      idProducto: 7,
      descripcion: null,
      iva: '19.000',
      precio: 1000,
      cantidad: 2.5,
      totalSinIva: 2500,
    },
  ]),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
};

describe('contrato apipos: portal de proveedores (integrosone)', () => {
  let app: NestExpressApplication;
  let linkPdf: URL;
  const login = (cuerpo: object) =>
    request(app.getHttpServer()).post('/api/custom/integrosone/proveedores/login').send(cuerpo);
  const get = (ruta: string, clave?: string) => {
    const r = request(app.getHttpServer()).get(`/api/api.php/integrosone/proveedores/${ruta}`);
    return clave === undefined ? r : r.set('DOLAPIKEY', clave);
  };

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [AccesosProveedorRepositorio, accesosFalso],
        [PreciosEventoRepositorio, preciosFalso],
        [ConstantesRepositorio, constantesFalso],
        [TercerosRepositorio, tercerosFalso],
        [ProductosRepositorio, productosFalso],
        [PedidosRepositorio, pedidosFalso],
        [TransaccionesLegado, transaccionesFalso],
        [Reloj, { ahora: () => new Date(2026, 10, 29, 15, 30, 0) }],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  it('login: APIKEY descifrada y datos del contacto y del proveedor', async () => {
    await login({ email: ' ana@prueba.test ', password: '123456' })
      .expect(200)
      .expect({
        APIKEY: 'KEY-900',
        acceso_id: 1,
        debe_cambiar_clave: true,
        contacto: { id: 950, nombres: 'Ana', apellidos: 'Pérez', email: 'ana@prueba.test' },
        proveedor: { id: 900, nit: '900111222', razon_social: 'Proveedor Prueba SAS' },
      });
    expect(accesosFalso.habilitados).toHaveBeenCalledWith({ correo: 'ana@prueba.test' });
  });

  it('login: entra por el acceso cuya clave verifica; errores 401, 403 y 422', async () => {
    const res = await login({ email: 'doble@prueba.test', password: '123456' }).expect(200);
    expect(res.body).toMatchObject({ APIKEY: 'KEY-900', proveedor: { id: 900 } });
    await login({ email: 'ana@prueba.test', password: 'mala' })
      .expect(401)
      .expect({ error: 'CREDENCIALES INVALIDAS' });
    await login({ email: 'sinkey@prueba.test', password: '123456' })
      .expect(403)
      .expect({ error: 'USUARIO NO TIENE API_KEY CONFIGURADA' });
    await login({ email: 123 })
      .expect(422)
      .expect({
        message: 'Parámetros inválidos.',
        errors: {
          email: ['The email field must be a string.'],
          password: ['The password field is required.'],
        },
      });
  });

  it('productos: valida la DOLAPIKEY del proveedor y responde números y características', async () => {
    await get('900/productos').expect(401).expect({ error: 'FALTA DOLAPIKEY' });
    await get('900/productos', 'KEY-901')
      .expect(401)
      .expect({ error: 'DOLAPIKEY INVALIDA PARA ESTE PROVEEDOR' });
    await get('abc/productos', 'KEY-900').expect(404);
    const res = await get('900/productos', ' KEY-900 ').expect(200);
    expect(res.body).toEqual({
      total: 1,
      productos: [
        {
          id_producto: 7,
          referencia: 'P7',
          descripcion: 'Arroz',
          codigos_barras: '770, 771',
          categorias: [
            { id: 3, nombre: 'img10' },
            { id: 2, nombre: 'IMG2' },
          ],
          stock: 120,
          embalaje: 24,
          costo_evento_unidad: 1500,
          precio_base_sin_iva: 36000,
          pct_iva: 19,
          pct_desc_proveedor: 5,
          total_costo_con_iva: 1695,
          costo_neto_sin_iva: 1424.3697478992,
          precio_afiliado_con_iva: 1800,
          precio_afiliado_sin_iva: 1512.6050420168,
          ganancia_sin_iva: null,
          pct_ganancia: 6.2,
          pct_desc_cliente_sin_iva: 0,
          estado: '',
          ultima_fecha: '2026-09-10 08:30:00',
          caracteristicas: ['Bolsa', '500 g'],
        },
      ],
    });
  });

  it('categorías: productos distintos por categoría, en orden natural sin mayúsculas', async () => {
    await get('901/categorias', 'KEY-901')
      .expect(200)
      .expect({
        total: 3,
        categorias: [
          { id: 1, nombre: 'Abarrotes', total_productos: 1 },
          { id: 2, nombre: 'IMG2', total_productos: 1 },
          { id: 3, nombre: 'img10', total_productos: 2 },
        ],
      });
  });

  it('preórdenes: a nombre de customer_id, sin autor y con fk_proveedor', async () => {
    const crear = (cuerpo: object, clave = 'KEY-900') =>
      request(app.getHttpServer())
        .post('/api/api.php/integrosone/proveedores/900/preordenes')
        .set('DOLAPIKEY', clave)
        .send(cuerpo);
    const cuerpo = {
      order_reference: 'PRESTA-1',
      customer_id: 2,
      lines: [{ idProduct: 7, cant: 2 }],
    };
    await crear(cuerpo, 'KEY-901').expect(401);
    const sinCliente = await crear({ order_reference: 'X', lines: [] }).expect(401);
    expect(sinCliente.body.message).toBe("El campo 'customer_id' es obligatorio.");
    const res = await crear(cuerpo).expect(200);
    expect(res.body).toMatchObject({ success: true, id: 12, ref: 'PRE-2026-0012', customer_id: 2 });
    expect(res.body.pdf_url).toMatch(
      /\/api\/api\.php\/integrosone\/proveedores\/900\/preordenes\/pdf\?ref=PRE-2026-0012&t=[\w-]{32}$/,
    );
    linkPdf = new URL(res.body.pdf_url as string);
    expect(pedidosFalso.crearPreorden.mock.calls[0][1]).toMatchObject({
      idCliente: 2,
      idAutor: null,
    });
    expect(pedidosFalso.crearExtrafieldsPreorden.mock.calls[0][1]).toMatchObject({
      referencia: 'PRESTA-1',
      idProveedor: 900,
    });
    pedidosFalso.preordenPorReferencia.mockResolvedValueOnce(12);
    const duplicada = await crear(cuerpo).expect(409);
    expect(duplicada.body).toMatchObject({
      code: 'DUPLICATE_ORDER_REFERENCE',
      existing_preorder_id: 12,
    });
  });

  it('PDF: con el token del link o la DOLAPIKEY del proveedor (S15); solo el que la creó', async () => {
    const t = linkPdf.searchParams.get('t')!;
    await get('900/preordenes/pdf')
      .expect(404)
      .expect({ success: false, message: "El parámetro 'ref' es obligatorio." });
    const noEncontrada = { success: false, message: 'Pre-orden no encontrada.' };
    // Sin token ni DOLAPIKEY (apipos la entregaba): 404.
    await get('900/preordenes/pdf?ref=PRE-2026-0012').expect(404).expect(noEncontrada);
    await get('900/preordenes/pdf?ref=PRE-2026-0012&t=otro').expect(404).expect(noEncontrada);
    await get(`900/preordenes/pdf?ref=PRE-2026-0013&t=${t}`).expect(404).expect(noEncontrada);
    await get('901/preordenes/pdf?ref=PRE-2026-0012', 'KEY-901').expect(404).expect(noEncontrada);
    await get('900/preordenes/pdf?ref=PRE-2026-0012', 'KEY-900').expect(200);
    const res = await get(`900/preordenes/pdf?ref=PRE-2026-0012&t=${t}`)
      .expect(200)
      .expect('Content-Type', 'application/pdf')
      .expect('Content-Disposition', 'inline; filename="PRE-2026-0012.pdf"');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('límite de solicitudes del login (throttle:10,1) → 429', async () => {
    let ultima = 200;
    let retry: string | undefined;
    for (let i = 0; i < 11 && ultima !== 429; i++) {
      const r = await login({ email: 'ana@prueba.test', password: 'mala' });
      ultima = r.status;
      retry = r.headers['retry-after'];
      if (r.status === 429) expect(r.body.message).toBe('Too Many Attempts.');
    }
    expect(ultima).toBe(429);
    expect(Number(retry)).toBeGreaterThan(0);
  });
});
