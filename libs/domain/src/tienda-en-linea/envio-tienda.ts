import { dolStringNoHtmlTag } from '@erp/dolibarr';
import { Decimal } from '@erp/shared';

/**
 * Reglas puras del envío de productos a la tienda (EcommerceSync::buildProductPayload y las
 * funciones de lib/integrosecommerce.lib.php del ERP clásico). Sin base de datos ni red: las usa
 * EnvioTiendaService con lo que carga EnvioTiendaRepositorio.
 */

/** Constantes del módulo que usa el envío. */
export const CONSTANTES_ENVIO_TIENDA = [
  'MAIN_MODULE_INTEGROSECOMMERCE',
  'INTEGROSECOMMERCE_HABILITADO',
  'INTEGROSECOMMERCE_PAUSADO',
  'INTEGROSECOMMERCE_PREFIJO',
  'INTEGROSECOMMERCE_CAMPOS',
  'INTEGROSECOMMERCE_BODEGAS',
  'INTEGROSECOMMERCE_IVA_CERO',
  'INTEGROSECOMMERCE_CONTROLAR_STOCK',
  'INTEGROSECOMMERCE_EXIGIR_IMAGEN',
  'INTEGROSECOMMERCE_CATEGORIA_DEFECTO',
  'INTEGROSECOMMERCE_CATEGORIA_RAIZ',
  'INTEGROSECOMMERCE_CATEGORIA_EXCLUIR',
  'INTEGROSECOMMERCE_MAX_IMAGENES',
  'INTEGROSECOMMERCE_PROMOCIONES_MANUAL',
  'INTEGROSECOMMERCE_CONTACTO_DOC_TERCERO',
] as const;

/** Campos por defecto (integrosecommerce_campo sin la constante). */
const CAMPOS_POR_DEFECTO = 'nombre,descripcion,precio,iva,categoria,codigo_barras,imagenes';

/** Lote de la API: hasta 50 productos y 18 MB de imágenes (la tienda acepta 25 MB). */
export const LOTE_MAX = 50;
export const LOTE_BYTES = 18_000_000;
/** La tienda rechaza imágenes de más de 15 MB. */
export const MAX_BYTES_IMAGEN = 15 * 1024 * 1024;

export interface ConfigEnvioTienda {
  activo: boolean;
  habilitado: boolean;
  pausado: boolean;
  prefijo: string;
  campos: Set<string>;
  bodegas: number[];
  ivaCero: 'exento' | '0';
  controlarStock: boolean;
  exigirImagen: boolean;
  categoriaDefecto: string;
  raiz: number;
  excluir: number;
  maxImagenes: number;
  promocionesManual: boolean;
  contactoDocTercero: boolean;
}

const entero = (v: string | undefined) => {
  const x = Number.parseInt((v ?? '').trim(), 10);
  return Number.isFinite(x) ? x : 0;
};

/** Configuración del envío (getDolGlobalString / getDolGlobalInt de cada constante). */
export function configEnvio(c: Map<string, string>): ConfigEnvioTienda {
  const prefijo = (c.get('INTEGROSECOMMERCE_PREFIJO') ?? 'ERP').replace(/[^A-Za-z0-9_.:-]/g, '');
  const campos = (c.get('INTEGROSECOMMERCE_CAMPOS') || CAMPOS_POR_DEFECTO)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const iva = c.get('INTEGROSECOMMERCE_IVA_CERO') || 'exento';
  const max = c.has('INTEGROSECOMMERCE_MAX_IMAGENES')
    ? entero(c.get('INTEGROSECOMMERCE_MAX_IMAGENES'))
    : 5;
  return {
    activo: ['1', 'true'].includes((c.get('MAIN_MODULE_INTEGROSECOMMERCE') ?? '').trim()),
    habilitado: entero(c.get('INTEGROSECOMMERCE_HABILITADO')) !== 0,
    pausado: entero(c.get('INTEGROSECOMMERCE_PAUSADO')) !== 0,
    prefijo: prefijo === '' ? 'ERP' : prefijo,
    campos: new Set(campos),
    bodegas: (c.get('INTEGROSECOMMERCE_BODEGAS') ?? '')
      .split(',')
      .map((x) => entero(x))
      .filter((x) => x !== 0),
    ivaCero: iva === '0' ? '0' : 'exento',
    controlarStock: entero(c.get('INTEGROSECOMMERCE_CONTROLAR_STOCK')) !== 0,
    exigirImagen: entero(c.get('INTEGROSECOMMERCE_EXIGIR_IMAGEN')) !== 0,
    categoriaDefecto: c.get('INTEGROSECOMMERCE_CATEGORIA_DEFECTO') ?? '',
    raiz: entero(c.get('INTEGROSECOMMERCE_CATEGORIA_RAIZ')),
    excluir: entero(c.get('INTEGROSECOMMERCE_CATEGORIA_EXCLUIR')),
    maxImagenes: Math.max(1, Math.min(10, max)),
    promocionesManual: entero(c.get('INTEGROSECOMMERCE_PROMOCIONES_MANUAL')) !== 0,
    contactoDocTercero: entero(c.get('INTEGROSECOMMERCE_CONTACTO_DOC_TERCERO')) !== 0,
  };
}

/** externalId del producto en la tienda ("ERP-123"). */
export const externalIdProducto = (prefijo: string, id: number) => `${prefijo}-${id}`;

/** dol_trunc($s, $n, 'right', 'UTF-8', 1) y dol_substr: los primeros n caracteres (no bytes). */
export function primeros(s: string, n: number): string {
  const c = Array.from(s);
  return c.length > n ? c.slice(0, n).join('') : s;
}

/** IVA del ERP → valor de la tienda ("exento" o "0", "5", "19"), o null si no lo acepta. */
export function ivaTienda(tva: string, ivaCero: 'exento' | '0'): string | null {
  const t = Decimal.desdeTexto(tva || '0').redondear(2);
  if (t.toString() === '0') return ivaCero;
  if (t.toString() === '5' || t.toString() === '19') return t.toString();
  return null;
}

/** Texto del IVA para el error ("el producto tiene 8 %"), como price2num. */
const ivaTexto = (tva: string) => Decimal.desdeTexto(tva || '0').toString();

/** Padres de las categorías (rowid → fk_parent). */
export type PadresCategorias = Map<number, number>;

/** integrosecommerce_category_under: ¿la categoría está dentro de la raíz (o es ella)? */
export function categoriaDentro(padres: PadresCategorias, id: number, raiz: number): boolean {
  let x = id;
  for (let i = 0; i < 30 && x > 0; i++) {
    if (x === raiz) return true;
    x = padres.get(x) ?? 0;
  }
  return false;
}

/** integrosecommerce_category_depth: cuántos padres tiene. */
export function profundidad(padres: PadresCategorias, id: number): number {
  let d = 0;
  let x = id;
  while (d < 30 && (padres.get(x) ?? 0) !== 0) {
    x = padres.get(x) ?? 0;
    d++;
  }
  return d;
}

/** integrosecommerce_product_eligible: [va a la tienda, motivo si no]. */
export function elegible(
  ecommerce: boolean,
  categorias: number[],
  padres: PadresCategorias,
  cfg: Pick<ConfigEnvioTienda, 'raiz' | 'excluir'>,
): [boolean, string] {
  if (!ecommerce) return [false, 'No está marcado como "E-Commerce".'];
  if (!cfg.raiz && !cfg.excluir) return [true, ''];
  for (const c of categorias) {
    if (cfg.raiz && !categoriaDentro(padres, c, cfg.raiz)) continue;
    if (cfg.excluir && categoriaDentro(padres, c, cfg.excluir)) continue;
    return [true, ''];
  }
  return [
    false,
    cfg.raiz
      ? 'No tiene categoría dentro de la categoría de e-commerce.'
      : 'Solo tiene categorías excluidas.',
  ];
}

export interface AsociacionTienda {
  categoria: string;
  subcategoria: string | null;
}

/** storeCategoryFor: la categoría asociada más profunda (y con subcategoría si empatan). */
export function categoriaDeTienda(
  categorias: number[],
  mapa: Map<number, AsociacionTienda>,
  padres: PadresCategorias,
): AsociacionTienda | null {
  let mejor: AsociacionTienda | null = null;
  let nivel = -1;
  for (const c of categorias) {
    const a = mapa.get(c);
    if (!a) continue;
    const d = profundidad(padres, c) * 10 + (a.subcategoria ? 1 : 0);
    if (d > nivel) {
      mejor = a;
      nivel = d;
    }
  }
  return mejor;
}

/**
 * Nombre de la carpeta de documentos de una referencia (dol_sanitizeFileName con sus valores por
 * defecto, sin quitar tildes: las referencias de productos no las llevan; si una las tuviera, la
 * carpeta no coincide y el producto se envía sin imágenes, como cuando no tiene).
 */
export function carpetaReferencia(ref: string): string {
  let s = ref.replace(/[<>/\\?*|":°$;`]/g, '_');
  s = s.replace(/--+/g, '_');
  s = s.replace(/\s+-([^\s])/g, ' _$1').replace(/\s+-$/, '');
  s = s.split('..').join('');
  s = s.split('~').join('_');
  return s.replace(/\s{2,}/g, ' ');
}

/** Huella del conjunto de imágenes: cambia si se agrega, quita, reemplaza o reordena una. */
export function huellaImagenes(md5s: string[], md5: (s: string) => string): string {
  return md5s.length === 0 ? '' : md5(md5s.join('|'));
}

/** Producto con lo que hace falta para armar el envío (loadProducts del ERP clásico). */
export interface ProductoEnvio {
  id: number;
  ref: string;
  etiqueta: string;
  descripcion: string;
  precioTtc: string;
  tva: string;
  enVenta: boolean;
  stock: string;
  barcode: string;
  codigoBarrasExtra: string;
  ecommerce: boolean;
  categorias: number[];
  codigos: string[];
  control: ControlProductoTienda | null;
}

/** Fila de llx_integrosecommerce_product que usa el envío. */
export interface ControlProductoTienda {
  idTienda: number | null;
  huellaImagenes: string;
  imagenPendiente: boolean;
}

export interface ImagenProducto {
  ruta: string;
  nombre: string;
  bytes: number;
  md5: string;
}

export interface ContextoEnvio {
  cfg: ConfigEnvioTienda;
  padres: PadresCategorias;
  mapa: Map<number, AsociacionTienda>;
}

export interface ArmadoProducto {
  /** JSON del producto (sin las imágenes, que se leen al enviar). */
  datos: Record<string, unknown> | null;
  /** Imágenes que hay que enviar (null: no se envía la lista; []: se borran en la tienda). */
  imagenes: ImagenProducto[] | null;
  bytes: number;
  error: string;
  omitir: string;
  retirar: boolean;
  huella: string | null;
  /** Hay que preguntar a la tienda si ya existe (no se sabe y le falta categoría o imagen). */
  buscar: { sinCategoria: boolean; sinImagen: boolean } | null;
}

/** El primer código de barras: product_barcode, luego barcode, luego el extracampo (JSON). */
function codigoBarras(p: ProductoEnvio): string {
  if (p.codigos.length > 0) return p.codigos[0] ?? '';
  if (p.barcode.trim() !== '') return p.barcode.trim();
  if (p.codigoBarrasExtra.trim() !== '') {
    try {
      const j: unknown = JSON.parse(p.codigoBarrasExtra);
      if (j && typeof j === 'object') {
        const primero: unknown = Object.values(j as Record<string, unknown>)[0];
        if (typeof primero === 'string' || typeof primero === 'number') return String(primero);
        return primero === true ? '1' : '';
      }
    } catch {
      /* no es JSON: se usa el texto */
    }
    return p.codigoBarrasExtra.trim();
  }
  return '';
}

/**
 * buildProductPayload: el JSON de un producto para POST /productos. `imagenes` son las del disco ya
 * ordenadas y recortadas; `forzar` reenvía las imágenes aunque no hayan cambiado.
 */
export function armarProducto(
  p: ProductoEnvio,
  imagenes: ImagenProducto[],
  huella: string,
  ctx: ContextoEnvio,
  forzar = false,
): ArmadoProducto {
  const { cfg } = ctx;
  const campo = (c: string) => cfg.campos.has(c);
  const idTienda = p.control?.idTienda ?? null;
  const r: ArmadoProducto = {
    datos: null,
    imagenes: null,
    bytes: 0,
    error: '',
    omitir: '',
    retirar: false,
    huella: null,
    buscar: null,
  };
  const d: Record<string, unknown> = {
    externalId: externalIdProducto(cfg.prefijo, p.id),
    sku: p.ref,
  };

  const [va, motivo] = elegible(p.ecommerce, p.categorias, ctx.padres, cfg);
  if (!va || !p.enVenta) {
    if (idTienda) {
      // Ya está en la tienda: se retira (no se borra).
      d.activo = false;
      r.datos = d;
      r.retirar = true;
    } else {
      r.omitir = va ? 'No está "En venta" en el ERP.' : motivo;
    }
    return r;
  }

  if (campo('codigo_barras')) {
    const bc = codigoBarras(p);
    if (bc !== '' && bc !== p.ref) d.codigoBarras = primeros(bc, 60);
  }
  if (campo('nombre')) d.nombre = primeros(dolStringNoHtmlTag(p.etiqueta), 200);
  if (campo('descripcion')) {
    const txt = dolStringNoHtmlTag(p.descripcion.replace(/<br\s*\/?>/gi, '\n'));
    if (txt !== '') d.descripcion = primeros(txt, 20000);
  }
  if (campo('precio')) {
    const precio = Decimal.desdeTexto(p.precioTtc || '0');
    if (!precio.mayorQue(Decimal.CERO)) {
      r.error = 'El producto no tiene precio de venta.';
      return r;
    }
    d.precio = precio.redondear(0).aNumero();
  }
  if (campo('iva')) {
    const iva = ivaTienda(p.tva, cfg.ivaCero);
    if (iva === null) {
      r.error = `La tienda solo acepta IVA de 0, 5 o 19 % (el producto tiene ${ivaTexto(p.tva)} %).`;
      return r;
    }
    d.iva = iva;
  }
  if (campo('stock')) {
    const s = Decimal.desdeTexto(p.stock || '0');
    // max(0, floor(stock)): las existencias positivas se truncan.
    d.stock = s.mayorQue(Decimal.CERO) ? Number(s.toString().split('.')[0]) : 0;
    d.controlarStock = cfg.controlarStock;
  }
  d.activo = true;

  let sinCategoria = false;
  if (campo('categoria')) {
    const cat = categoriaDeTienda(p.categorias, ctx.mapa, ctx.padres);
    if (cat) {
      d.categoria = cat.categoria;
      if (cat.subcategoria) d.subcategoria = cat.subcategoria;
    } else {
      sinCategoria = true;
    }
  }

  if (campo('imagenes')) {
    const enviada = p.control?.huellaImagenes ?? '';
    if (imagenes.length > 0 && (forzar || huella !== enviada || p.control?.imagenPendiente)) {
      r.imagenes = imagenes;
      // base64 ocupa 4/3 del archivo (redondeado al múltiplo de 4).
      r.bytes = imagenes.reduce((s, i) => s + Math.ceil(i.bytes / 3) * 4, 0);
    } else if (imagenes.length === 0 && idTienda && enviada !== '') {
      // Se borraron en el ERP todas las imágenes enviadas: la lista vacía las quita en la tienda.
      r.imagenes = [];
    }
    r.huella = huella;
  }

  if (
    !idTienda &&
    (sinCategoria || (imagenes.length === 0 && cfg.exigirImagen && campo('imagenes')))
  ) {
    r.buscar = { sinCategoria, sinImagen: imagenes.length === 0 };
  }
  r.datos = d;
  return r;
}
