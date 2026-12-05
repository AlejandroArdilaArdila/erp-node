import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { CatalogoPosRepositorio } from '../../../libs/domain/src/productos/catalogo-pos.repositorio.js';
import { PromocionesRepositorio } from '../../../libs/domain/src/productos/promociones.repositorio.js';
import { MovimientosStockRepositorio } from '../../../libs/domain/src/inventario/movimientos-stock.repositorio.js';
import { RegistroProductosRepositorio } from '../../../libs/domain/src/productos/registro-productos.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/integrospos/products';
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
const constantes = new Map([
  ['INTEGROS_CARACTERISTICAS_PRODUCTO', '1'],
  ['CREAR_PRODUCTOS', '1'],
]);
const constantesFalso = {
  porNombres: vi.fn(async (nombres: string[]) =>
    nombres.flatMap((n) => (constantes.has(n) ? [{ nombre: n, valor: constantes.get(n)! }] : [])),
  ),
};
const fila = {
  rowid: 7,
  ref: 'P7',
  label: 'Cerveza',
  description: 'CERVEZA &AMP; MÁS',
  price: 2521.01,
  price_ttc: 3000,
  price_min: 0,
  price_min_ttc: 0,
  tva_tx: 19,
  localtax1_tx: 0,
  fk_product_type: 0,
  cost_price: 1500,
  tosell: 1,
  tobuy: 1,
  fk_default_warehouse: 2,
  weight: 330,
  weight_units: -3,
  descuento_raw: null,
  cantidad_puntos: 40,
  producto_puntos: 1,
  venta_gramos: 0,
  venta_precio: '0',
  venta_cantidad: 1,
  descuento_global: 1,
  fk_plantilla_contable: 15,
  imagen_principal: 'produit/7/foto.jpg',
  resumen_cierre_caja: null,
  base_retencion_venta: null,
  tarifa_retencion_venta: null,
  caracteristicas: '["Lata"," 330 ml ",""]',
  precio_venta_pum: null,
  stock_json: '[{"idAlmacen": 2, "almacen": "Principal", "cantidad": 49.9}]',
  barcodes_json: '["770123", "770124"]',
  packs_json: '[{"ref": "SIX", "unidades": 6, "precio": 17000.0, "precio_minimo": 16000.0}]',
  impuestos_json: '[{"fk_type": 1, "impuesto": 120.7}]',
  categorias_json: '[5, 9]',
  precios_json:
    '[{"price_level": 2, "price": 2400.0, "price_ttc": 2856.0, "tva_tx": 19.0, "rowid": 4}, {"price_level": 1, "price": 2521.01, "price_ttc": 3000.0, "tva_tx": 19.0, "rowid": 3}]',
  proveedor_json: '{"fk_soc": 12, "nombre": "Bavaria"}',
  variantes_json: '[{"atributo": "Talla", "valor": "9"}, {"atributo": "Talla", "valor": "10"}]',
};
const catalogoFalso = {
  nivelDeCliente: vi.fn(async () => null),
  buscar: vi.fn(async () => [fila]),
  regalos: vi.fn(async () => []),
  productosConRelaciones: vi.fn(async () => []),
  unidadesMedida: vi.fn(async () => [{ unit_type: 'weight', scale: -3, short_label: 'g' }]),
  cuentasRetencion: vi.fn(async (_ids: number[], grupo: number) =>
    grupo === 11
      ? [
          {
            fk_plantilla: 15,
            tipo_contribuyente: 2,
            codigo: '135515',
            porcentaje: '0.025',
            base: '27',
          },
        ]
      : [],
  ),
  duenoDeRef: vi.fn(async (ref: string) => (ref === 'P7' ? { ref: 'P7', label: 'Cerveza' } : null)),
  duenoDeCodigo: vi.fn(async () => null),
  almacenDeUsuario: vi.fn(async () => 2),
};
const promocionesFalso = {
  generales: vi.fn(async () => [
    {
      promo_id: 3,
      code: 'P3',
      description: '20%',
      priority: '1',
      discount_type: 1,
      discount_type_promotion: 1,
      buy_quantity: null,
      discount: '20.00',
      discount_with_tax: 0,
      date_start: null,
      date_end: '2026-12-31 23:59:59',
      pp_rowid: 9,
      fk_product: 7,
      fk_producto_regalo: null,
      cantidad_compra: null,
      cantidad_regalo: null,
      cantidad_maxima_regalo: null,
      pp_descuento: null,
    },
  ]),
  deCategoria: vi.fn(async () => []),
  exclusivas: vi.fn(async () => []),
  especiales: vi.fn(async () => []),
  productosDePromocion: vi.fn(async () => []),
  clientesDePromocion: vi.fn(async () => [2]),
};
const registroFalso = {
  almacenExiste: vi.fn(async () => false),
  productoParaActualizar: vi.fn(async () => ({
    rowid: 50,
    price_ttc: 1000,
    tobatch: 0,
    pmp: 0,
    cost_price: 0,
  })),
  crear: vi.fn(async () => 50),
  crearExtrafields: vi.fn(async () => undefined),
  reemplazarCodigos: vi.fn(async () => undefined),
  registrarPrecio: vi.fn(async () => undefined),
};
const movimientosFalso = {
  productoBloqueado: vi.fn(async () => ({ rowid: 50, pmp: 0, cost_price: 0, tobatch: 0 })),
  existenciasBloqueadas: vi.fn(async () => []),
  insertarMovimiento: vi.fn(async () => 900),
  sumarExistencia: vi.fn(async () => undefined),
  crearExistencia: vi.fn(async () => undefined),
  cerrarMovimiento: vi.fn(async () => undefined),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: productos del POS', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', API_KEY).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [ConstantesRepositorio, constantesFalso],
        [CatalogoPosRepositorio, catalogoFalso],
        [PromocionesRepositorio, promocionesFalso],
        [RegistroProductosRepositorio, registroFalso],
        [MovimientosStockRepositorio, movimientosFalso],
        [TransaccionesLegado, transaccionesFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  it('searchProducto arma el producto como listarApp (promoción sin IVA, nivel 1, PUM, retenciones)', async () => {
    const res = await post('searchProducto', { byRefODesc: 'cerv' }).expect(200);
    expect(catalogoFalso.buscar).toHaveBeenCalledWith(
      expect.objectContaining({ porRefODescripcion: 'cerv', limite: null, porPack: false }),
      true,
    );
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      rowid: 7,
      description: 'Cerveza & más'.replace('á', 'Á'),
      precio: 2521.01,
      porcentajeIva: 19,
      // 20 % de la base: 3000 - 504.202 = 2495.798
      precio_total: 2495.798,
      precio_total_sin_promo: 3000,
      descuento: 16.806723,
      descuentoReal: 20,
      descuentoConIva: false,
      fechaHasta: '2026-12-31 23:59:59',
      codigo_barras: '770123|770124',
      stock: [{ idAlmacen: 2, almacen: 'Principal', cantidad: 49 }],
      impuestosExtras: [{ tipo: 'IBUA', valor: 120 }],
      nivelesPrecios: [
        { nivel: 2, precioSinIva: 2400, precioConIva: 2856, iva: 19 },
        { nivel: 1, precioSinIva: 2521.01, precioConIva: 3000, iva: 19 },
      ],
      packs: [{ ref: 'SIX', cantidad: 6, precio: 17000, minimo: 16000 }],
      idcategorias: [5, 9],
      proveedor: { id: 12, nombre: 'Bavaria' },
      pum: 'PUM $9,09 g',
      retefuente: [{ tipoContribuyente: 2, cuenta: '135515', porcentaje: 2.5, baseUvt: 27 }],
      variantes: [
        { atributo: 'Talla', valor: '9' },
        { atributo: 'Talla', valor: '10' },
      ],
      redimible: true,
      ventaPrecio: false,
      ventaCantidad: true,
      caracteristicas: ['Lata', '330 ml'],
    });
    expect(res.body[0].urlImagen).toMatch(
      /^https:\/\/.+\/viewimage\.php\?modulepart=product&file=\/7\/foto\.jpg&publictakepos=1$/,
    );
  });

  it('B24: obsequio "lleva N con %" sin IVA → el % se convierte con el IVA del producto', async () => {
    const [promo] = await promocionesFalso.generales();
    promocionesFalso.generales.mockResolvedValueOnce([
      Object.assign({}, promo, { discount_type: 2, discount_type_promotion: 1, buy_quantity: 3 }),
    ]);
    const res = await post('searchProducto', { byRefODesc: 'cerv' }).expect(200);
    const [regalo] = res.body[0].obsequio;
    // 20 % sobre la base → 20 / 1.19 sobre el total (apipos dejaba 20: IVA 0).
    expect(regalo).toMatchObject({ descuentoReal: 20, descuento: 16.806723 });
  });

  it('searchProducto por código de barras con más de un resultado → []', async () => {
    catalogoFalso.buscar.mockResolvedValueOnce([fila, { ...fila, rowid: 8 }]);
    await post('searchProducto', { byCodigoBarras: '770' }).expect(200).expect([]);
  });

  it('validateProduct: sin parámetros, ref de otro producto o código largo → 401', async () => {
    let res = await post('validateProduct', {}).expect(401);
    expect(res.body.message).toBe('No se enviaron parámetros de ref/codigo de barras');
    res = await post('validateProduct', {
      ref: 'P7',
      codigoBarras: ['1', '1', '123456789012345678901'],
    }).expect(401);
    expect(res.body.message).toBe(
      'La referencia P7 ya la tiene el producto [P7 - Cerveza]. El código de barras 1 está repetido en la lista. El código de barras 123456789012345678901 supera los 20 caracteres.',
    );
    await post('validateProduct', { ref: 'NUEVA' })
      .expect(200)
      .expect({ msg: 'Producto disponible' });
  });

  it('promocionesEspeciales sin promociones', async () => {
    await post('promocionesEspeciales', {})
      .expect(200)
      .expect({ fechaConsulta: '2026-11-29 15:30:00', total: 0, promociones: [] });
  });

  it('getProductosByPromo: id inválido y promoción sin productos', async () => {
    await post('getProductosByPromo/0').expect(200).expect({ error: 'ID de promoción inválido' });
    await post('getProductosByPromo/4')
      .expect(200)
      .expect({
        productos: [],
        clientes_promocion: { promocion: 4, clientes: [2] },
        totalEncontrados: 0,
        totalNoEncontrados: 0,
        idsNoEncontrados: [],
      });
  });

  it('postCreateProduct: valida como apipos y crea con candado, precio redondeado y stock', async () => {
    let res = await post('postCreateProduct', { ref: 'N1' }).expect(401);
    expect(res.body.message).toBe('La etiqueta del producto es obligatoria.');
    res = await post('postCreateProduct', {
      ref: 'N1',
      etiqueta: 'Nuevo',
      estadoVenta: 1,
      estadoCompra: 1,
      precioConIva: 11900.5,
      iva: 19,
      stock: '-2',
    }).expect(401);
    expect(res.body.message).toBe(
      'El stock ingresado no es numérico o es negativo, por favor valídelo.',
    );

    res = await post('postCreateProduct', {
      ref: 'N1',
      etiqueta: 'Nuevo',
      estadoVenta: 1,
      estadoCompra: 1,
      precioConIva: 11900.5,
      iva: 19,
      codigoBarras: '770999',
      stock: '5',
      costo: 4000,
    }).expect(200);
    expect(transaccionesFalso.ejecutarConBloqueo).toHaveBeenCalledWith(
      'productos-alta-edicion',
      expect.any(Function),
    );
    expect(registroFalso.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ precio: 10000, precioConIva: 11901, iva: 19 }),
    );
    expect(registroFalso.crearExtrafields).toHaveBeenCalledWith('TX', 50, 15);
    expect(movimientosFalso.insertarMovimiento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        cantidad: 5,
        sentido: 0,
        precio: 4000,
        codigo: 'POS-20261129153000',
      }),
    );
    expect(res.body).toMatchObject({
      status: 1,
      msg: 'Producto agregado correctamente',
      idProduct: 50,
      stock: { almacen: 2, anterior: 0, nuevo: 5, diferencia: 5, movimiento: 900 },
      contabilizacion: { pendientes: 1 },
    });
  });

  it('postCreateProduct: sin CREAR_PRODUCTOS → 401', async () => {
    constantes.delete('CREAR_PRODUCTOS');
    const res = await post('postCreateProduct', {
      ref: 'N2',
      etiqueta: 'Nuevo',
      estadoVenta: 1,
      estadoCompra: 1,
      precioConIva: 1000,
      iva: 0,
    }).expect(401);
    expect(res.body.message).toBe('Esta terminal no tiene permisos para crear productos.');
    constantes.set('CREAR_PRODUCTOS', '1');
  });
});
