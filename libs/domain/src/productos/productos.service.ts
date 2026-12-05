import { Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { PhpDecimal, phpEntero, phpJsonDecode, phpString, phpTrim } from '@erp/shared';
import { ProductosRepositorio } from './productos.repositorio.js';

/** Precio vigente de un producto en la lista de precio 1. */
export interface PrecioVigente {
  fecha: string;
  precio: number | null;
  precioConIva: number | null;
  porIva: number;
  idAutor: number | null;
}

/** Respuesta de puntosfidelizacion/productoPuntos (contrato apipos). */
export interface ProductoPuntosLegado {
  existe: boolean;
  label: string;
  rowid: number;
  /** Ojo: el nombre viene de apipos, pero el valor es (int) llx_product.price. */
  price_min_ttc: number;
  cantidad_puntos: number;
  /** Solo si INTEGROS_CARACTERISTICAS_PRODUCTO = 1 y el producto existe. */
  caracteristicas?: string[];
}

/** CaracteristicasProducto::lista(): textos no vacíos del JSON (lista u objeto). */
function listaCaracteristicas(json: string | null): string[] {
  const datos = phpJsonDecode(json ?? '');
  if (!(datos instanceof Map)) return [];
  return [...datos.values()]
    .map((v) => {
      if (v instanceof Map || v === null) return ''; // is_scalar(): no
      if (v instanceof PhpDecimal) return phpTrim(String(v.valor));
      return phpTrim(phpString(v));
    })
    .filter((v) => v !== '');
}

interface ServicioLegado {
  rowid: number;
  ref: string;
  label: string;
}

/** Respuesta de POST entradasalidas/serviciosCorresponsal (contrato apipos). */
export interface ServiciosCorresponsalLegado {
  status: 0;
  consignacion: ServicioLegado[];
  retiro: ServicioLegado[];
  /** Marcados como consignación y retiro a la vez: el POS no sabe cuál usar. */
  mal_configurado: ServicioLegado[];
}

/** Datos de productos para otros dominios, que no consultan llx_product directamente. */
@Injectable()
export class ProductosService {
  constructor(
    private readonly productos: ProductosRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /**
   * `label` de cada producto pedido. Los que no existen no aparecen en el mapa.
   * Los ids repetidos se consultan una sola vez.
   */
  async etiquetasPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.productos.etiquetasPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.etiqueta]));
  }

  /**
   * Réplica de EntradasalidasService::serviciosCorresponsal (apipos): servicios
   * de corresponsal bancario agrupados por tipo.
   */
  async serviciosCorresponsal(): Promise<ServiciosCorresponsalLegado> {
    const respuesta: ServiciosCorresponsalLegado = {
      status: 0,
      consignacion: [],
      retiro: [],
      mal_configurado: [],
    };
    for (const s of await this.productos.serviciosCorresponsal()) {
      const item = { rowid: s.id, ref: s.ref, label: s.etiqueta };
      // !empty(): 0 y NULL son falsos.
      const esConsignacion = !!s.consignacion;
      const esRetiro = !!s.retiro;
      if (esConsignacion && esRetiro) respuesta.mal_configurado.push(item);
      else if (esConsignacion) respuesta.consignacion.push(item);
      else if (esRetiro) respuesta.retiro.push(item);
    }
    return respuesta;
  }

  /**
   * Réplica de ClientesService::buscarProductoPuntos (apipos): producto
   * redimible por puntos por referencia o código de barras exactos.
   */
  async productoPuntos(entrada: Record<string, unknown>): Promise<ProductoPuntosLegado> {
    const valor = entrada.producto ?? '';
    if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
    const producto = await this.productos.paraPuntos(phpTrim(phpString(valor)));
    if (!producto) {
      return { existe: false, label: '', rowid: 0, price_min_ttc: 0, cantidad_puntos: 0 };
    }
    const activas = (await this.constantes.valores(['INTEGROS_CARACTERISTICAS_PRODUCTO'])).get(
      'INTEGROS_CARACTERISTICAS_PRODUCTO',
    );
    return {
      existe: true,
      label: producto.etiqueta,
      rowid: producto.id,
      price_min_ttc: phpEntero(producto.precio ?? 0),
      cantidad_puntos: producto.cantidadPuntos ?? 0,
      ...(phpEntero(activas ?? 0) === 1
        ? { caracteristicas: listaCaracteristicas(producto.caracteristicas) }
        : {}),
    };
  }

  /** ref y label por id. Los que no existen no aparecen en el mapa. */
  async basicosPorIds(ids: number[]): Promise<Map<number, { ref: string; etiqueta: string }>> {
    const filas = await this.productos.basicosPorIds([...new Set(ids)]);
    return new Map(filas.map((p) => [p.id, { ref: p.ref, etiqueta: p.etiqueta }]));
  }

  /** Último precio (por date_price) de la lista 1 de cada producto. */
  async preciosVigentes(ids: number[]): Promise<Map<number, PrecioVigente>> {
    const resultado = new Map<number, PrecioVigente>();
    for (const { idProducto, ...precio } of await this.productos.preciosLista1([...new Set(ids)])) {
      // Vienen del más reciente al más viejo: el primero de cada producto gana.
      if (!resultado.has(idProducto)) resultado.set(idProducto, precio);
    }
    return resultado;
  }

  /** Productos por id o ref para un pedido (precio, IVA, tipo, etiqueta y descripción). */
  paraPedido(ids: number[], refs: string[]) {
    return this.productos.paraPedido([...new Set(ids)], [...new Set(refs)]);
  }

  /** rowid de los productos cuyo label, descripción, ref o código de barras contienen el texto. */
  idsQueContienen(texto: string): Promise<number[]> {
    return this.productos.idsQueContienen(texto);
  }

  /**
   * Productos para el detalle de una factura: label, ref, si va por lotes,
   * código de barras, impuestos adicionales (en orden de rowid) y existencias
   * por almacén. Los ids que no existen no aparecen.
   */
  async paraFactura(ids: number[]): Promise<Map<number, ProductoDeFactura>> {
    const unicos = [...new Set(ids)];
    const [filas, impuestos, stock] = await Promise.all([
      this.productos.paraFactura(unicos),
      this.productos.impuestosExtra(unicos),
      this.productos.stock(unicos),
    ]);
    const mapa = new Map<number, ProductoDeFactura>(
      filas.map((f) => [
        f.id,
        {
          ref: f.ref,
          etiqueta: f.etiqueta,
          porLotes: f.porLotes,
          codigoBarras: f.codigoBarras,
          impuestosExtra: [],
          stock: [],
        },
      ]),
    );
    for (const i of impuestos) {
      mapa.get(i.idProducto)?.impuestosExtra.push({
        tipo: i.tipo,
        activo: i.estado === 1,
        tarifa: i.tarifa,
      });
    }
    for (const s of stock) {
      mapa.get(s.idProducto)?.stock.push({ idAlmacen: s.idAlmacen, cantidad: s.cantidad });
    }
    return mapa;
  }
}

/** Producto tal como lo necesita el detalle de una factura. */
export interface ProductoDeFactura {
  ref: string;
  etiqueta: string;
  /** llx_product.tobatch (1 = por lotes). */
  porLotes: number | null;
  /** product_extrafields.codigo_barras tal cual (lista JSON en los productos nuevos). */
  codigoBarras: string | null;
  impuestosExtra: { tipo: number; activo: boolean; tarifa: string | null }[];
  /** `reel` es DOUBLE. */
  stock: { idAlmacen: number; cantidad: number | null }[];
}
