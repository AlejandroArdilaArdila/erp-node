import { describe, expect, it } from 'vitest';
import {
  armarProducto,
  carpetaReferencia,
  categoriaDeTienda,
  configEnvio,
  elegible,
  ivaTienda,
  primeros,
  type ContextoEnvio,
  type ImagenProducto,
  type ProductoEnvio,
} from './envio-tienda.js';

// Árbol: 5 (raíz e-commerce) → 10 → 11; 7 (excluida) → 70; 9 fuera.
const padres = new Map<number, number>([
  [5, 0],
  [10, 5],
  [11, 10],
  [7, 0],
  [70, 7],
  [9, 0],
]);

const cfg = configEnvio(
  new Map([
    ['MAIN_MODULE_INTEGROSECOMMERCE', '1'],
    ['INTEGROSECOMMERCE_HABILITADO', '1'],
    ['INTEGROSECOMMERCE_CATEGORIA_RAIZ', '5'],
    [
      'INTEGROSECOMMERCE_CAMPOS',
      'nombre,descripcion,precio,iva,stock,categoria,imagenes,codigo_barras',
    ],
  ]),
);

const ctx = (extra: Partial<ContextoEnvio['cfg']> = {}): ContextoEnvio => ({
  cfg: { ...cfg, ...extra },
  padres,
  mapa: new Map([
    [10, { categoria: 'aseo', subcategoria: null }],
    [11, { categoria: 'aseo', subcategoria: 'jabones' }],
  ]),
});

const producto = (p: Partial<ProductoEnvio> = {}): ProductoEnvio => ({
  id: 42,
  ref: 'JAB-1',
  etiqueta: 'Jabón <b>azul</b>',
  descripcion: 'Línea 1<br>Línea 2',
  precioTtc: '2450.50',
  tva: '19.000',
  enVenta: true,
  stock: '12.9',
  barcode: '',
  codigoBarrasExtra: '',
  ecommerce: true,
  categorias: [11],
  codigos: ['7701234'],
  control: null,
  ...p,
});

const img: ImagenProducto = { ruta: '/x/a.png', nombre: 'a.png', bytes: 10, md5: 'm' };

describe('configEnvio', () => {
  it('toma los valores por defecto del ERP clásico', () => {
    const c = configEnvio(new Map());
    expect(c.prefijo).toBe('ERP');
    expect(c.maxImagenes).toBe(5);
    expect(c.ivaCero).toBe('exento');
    expect(c.activo).toBe(false);
  });
  it('limpia el prefijo y limita las imágenes a 1–10', () => {
    const c = configEnvio(
      new Map([
        ['INTEGROSECOMMERCE_PREFIJO', 'MB @1'],
        ['INTEGROSECOMMERCE_MAX_IMAGENES', '40'],
        ['INTEGROSECOMMERCE_BODEGAS', '2, 0, 3'],
      ]),
    );
    expect(c.prefijo).toBe('MB1');
    expect(c.maxImagenes).toBe(10);
    expect(c.bodegas).toEqual([2, 3]);
  });
});

describe('reglas', () => {
  it('ivaTienda acepta 0, 5 y 19', () => {
    expect(ivaTienda('0.000', 'exento')).toBe('exento');
    expect(ivaTienda('0', '0')).toBe('0');
    expect(ivaTienda('5.000', 'exento')).toBe('5');
    expect(ivaTienda('19', 'exento')).toBe('19');
    expect(ivaTienda('8', 'exento')).toBeNull();
  });
  it('primeros cuenta caracteres, no bytes', () => {
    expect(primeros('ñandú', 3)).toBe('ñan');
  });
  it('elegible respeta la raíz y la categoría excluida', () => {
    expect(elegible(true, [11], padres, { raiz: 5, excluir: 0 })[0]).toBe(true);
    expect(elegible(true, [9], padres, { raiz: 5, excluir: 0 })).toEqual([
      false,
      'No tiene categoría dentro de la categoría de e-commerce.',
    ]);
    expect(elegible(true, [70], padres, { raiz: 0, excluir: 7 })).toEqual([
      false,
      'Solo tiene categorías excluidas.',
    ]);
    expect(elegible(false, [11], padres, { raiz: 5, excluir: 0 })[0]).toBe(false);
  });
  it('categoriaDeTienda elige la asociación más profunda', () => {
    expect(categoriaDeTienda([10, 11], ctx().mapa, padres)).toEqual({
      categoria: 'aseo',
      subcategoria: 'jabones',
    });
    expect(categoriaDeTienda([9], ctx().mapa, padres)).toBeNull();
  });
  it('carpetaReferencia imita dol_sanitizeFileName', () => {
    expect(carpetaReferencia('A/B*C')).toBe('A_B_C');
    expect(carpetaReferencia('X--Y')).toBe('X_Y');
    expect(carpetaReferencia('a..b~c')).toBe('ab_c');
  });
});

describe('armarProducto', () => {
  it('arma el JSON con precio redondeado, IVA, stock truncado y categoría', () => {
    const r = armarProducto(producto(), [img], 'h1', ctx());
    expect(r.error).toBe('');
    expect(r.datos).toEqual({
      externalId: 'ERP-42',
      sku: 'JAB-1',
      codigoBarras: '7701234',
      nombre: 'Jabón azul',
      // dol_string_nohtmltag junta los saltos de línea, como el ERP clásico.
      descripcion: 'Línea 1 Línea 2',
      precio: 2451,
      iva: '19',
      stock: 12,
      controlarStock: false,
      activo: true,
      categoria: 'aseo',
      subcategoria: 'jabones',
    });
    expect(r.imagenes).toEqual([img]);
    expect(r.bytes).toBe(16);
    expect(r.huella).toBe('h1');
  });
  it('stock negativo se envía como 0', () => {
    expect(armarProducto(producto({ stock: '-3' }), [], '', ctx()).datos?.stock).toBe(0);
  });
  it('rechaza sin precio y con IVA que la tienda no acepta', () => {
    expect(armarProducto(producto({ precioTtc: '0' }), [], '', ctx()).error).toBe(
      'El producto no tiene precio de venta.',
    );
    expect(armarProducto(producto({ tva: '8.000' }), [], '', ctx()).error).toBe(
      'La tienda solo acepta IVA de 0, 5 o 19 % (el producto tiene 8 %).',
    );
  });
  it('omite lo que no está en venta y retira lo que ya estaba en la tienda', () => {
    expect(armarProducto(producto({ enVenta: false }), [], '', ctx()).omitir).toBe(
      'No está "En venta" en el ERP.',
    );
    const control = { idTienda: 7, huellaImagenes: '', imagenPendiente: false };
    const r = armarProducto(producto({ ecommerce: false, control }), [], '', ctx());
    expect(r.retirar).toBe(true);
    expect(r.datos).toEqual({ externalId: 'ERP-42', sku: 'JAB-1', activo: false });
  });
  it('no reenvía imágenes sin cambios, salvo con forzar o pendiente', () => {
    const control = { idTienda: 7, huellaImagenes: 'h1', imagenPendiente: false };
    expect(armarProducto(producto({ control }), [img], 'h1', ctx()).imagenes).toBeNull();
    expect(armarProducto(producto({ control }), [img], 'h1', ctx(), true).imagenes).toEqual([img]);
    expect(
      armarProducto(
        producto({ control: { ...control, imagenPendiente: true } }),
        [img],
        'h1',
        ctx(),
      ).imagenes,
    ).toEqual([img]);
  });
  it('envía la lista vacía si se borraron en el ERP las imágenes ya enviadas', () => {
    const control = { idTienda: 7, huellaImagenes: 'h1', imagenPendiente: false };
    expect(armarProducto(producto({ control }), [], '', ctx()).imagenes).toEqual([]);
  });
  it('pide buscar en la tienda si es nuevo y le falta categoría o imagen exigida', () => {
    expect(armarProducto(producto({ categorias: [5] }), [img], 'h', ctx()).buscar).toEqual({
      sinCategoria: true,
      sinImagen: false,
    });
    expect(armarProducto(producto(), [], '', ctx({ exigirImagen: true })).buscar).toEqual({
      sinCategoria: false,
      sinImagen: true,
    });
    expect(armarProducto(producto(), [img], 'h', ctx()).buscar).toBeNull();
  });
  it('lee el código de barras del extracampo JSON y no repite la referencia', () => {
    const p = producto({ codigos: [], codigoBarrasExtra: '{"a":"7709"}' });
    expect(armarProducto(p, [], '', ctx()).datos?.codigoBarras).toBe('7709');
    const q = producto({ codigos: ['JAB-1'] });
    expect(armarProducto(q, [], '', ctx()).datos?.codigoBarras).toBeUndefined();
  });
});
