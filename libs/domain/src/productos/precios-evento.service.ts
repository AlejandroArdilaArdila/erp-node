import { Injectable } from '@nestjs/common';
import { phpStrnatcasecmp } from '@erp/shared';
import { CatalogoPosService } from './catalogo-pos.service.js';
import { PreciosEventoRepositorio } from './precios-evento.repositorio.js';

/** `(float)` de un valor de la base, o null. */
const decimal = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const entero = (v: unknown) => Math.trunc(Number(v));
/** `(string)` de un label de la base (texto o NULL). */
const texto = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/**
 * Productos y categorías con precio por evento de un proveedor
 * (productosEventoProveedor y categoriasEventoProveedor de IntegrosoneService,
 * apipos). La DOLAPIKEY del proveedor la valida el controlador.
 */
@Injectable()
export class PreciosEventoService {
  constructor(
    private readonly repositorio: PreciosEventoRepositorio,
    private readonly catalogo: CatalogoPosService,
  ) {}

  async productos(idProveedor: number) {
    const filas = await this.repositorio.resumenDeProveedor(idProveedor);
    const ids = filas.map((f) => entero(f.id_producto));
    const conCaracteristicas = await this.catalogo.caracteristicasActivas();
    const [categorias, caracteristicas] = await Promise.all([
      this.repositorio.categoriasDeProductos(ids),
      conCaracteristicas ? this.repositorio.caracteristicas(ids) : new Map<number, unknown>(),
    ]);
    const porProducto = new Map<number, { id: number; nombre: unknown }[]>();
    for (const c of categorias) {
      const id = entero(c.id_producto);
      const lista = porProducto.get(id) ?? [];
      lista.push({ id: entero(c.id), nombre: c.nombre });
      porProducto.set(id, lista);
    }
    const productos = filas.map((f) => {
      const id = entero(f.id_producto);
      return {
        id_producto: id,
        referencia: f.referencia,
        descripcion: f.descripcion,
        codigos_barras: f.codigos_barras,
        categorias: porProducto.get(id) ?? [],
        stock: decimal(f.stock),
        embalaje: decimal(f.embalaje),
        costo_evento_unidad: decimal(f.costo_evento_unidad),
        precio_base_sin_iva: decimal(f.precio_base_sin_iva),
        pct_iva: decimal(f.pct_iva),
        pct_desc_proveedor: decimal(f.pct_desc_proveedor),
        total_costo_con_iva: decimal(f.total_costo_con_iva),
        costo_neto_sin_iva: decimal(f.costo_neto_sin_iva),
        precio_afiliado_con_iva: decimal(f.precio_afiliado_con_iva),
        precio_afiliado_sin_iva: decimal(f.precio_afiliado_sin_iva),
        ganancia_sin_iva: decimal(f.ganancia_sin_iva),
        pct_ganancia: decimal(f.pct_ganancia),
        pct_desc_cliente_sin_iva: decimal(f.pct_desc_cliente_sin_iva),
        estado: f.estado,
        ultima_fecha: f.ultima_fecha,
        ...(conCaracteristicas
          ? { caracteristicas: this.catalogo.listaCaracteristicas(caracteristicas.get(id) ?? null) }
          : {}),
      };
    });
    return { total: productos.length, productos };
  }

  async categorias(idProveedor: number) {
    const ids = await this.repositorio.productosDeProveedor(idProveedor);
    const grupos = new Map<number, { id: number; nombre: unknown; productos: Set<number> }>();
    for (const f of await this.repositorio.categoriasDeProductos(ids)) {
      const id = entero(f.id);
      const grupo = grupos.get(id) ?? { id, nombre: f.nombre, productos: new Set<number>() };
      grupo.productos.add(entero(f.id_producto));
      grupos.set(id, grupo);
    }
    const categorias = [...grupos.values()]
      .map((g) => ({ id: g.id, nombre: g.nombre, total_productos: g.productos.size }))
      .sort((a, b) => phpStrnatcasecmp(texto(a.nombre), texto(b.nombre)));
    return { total: categorias.length, categorias };
  }
}
