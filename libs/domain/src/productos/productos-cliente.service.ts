import { Injectable } from '@nestjs/common';
import { phpEnteroDeEntrada, phpEsNumerico } from '@erp/shared';
import { TercerosService } from '@erp/domain/terceros';
import { CatalogoPosService } from './catalogo-pos.service.js';
import { ProductosClienteRepositorio } from './productos-cliente.repositorio.js';

/** `$a <=> $b` de PHP 8 para textos: numérico si ambos son numéricos; si no, por bytes. */
function compararPhp(a: string, b: string): number {
  if (phpEsNumerico(a) && phpEsNumerico(b)) return Math.sign(Number(a) - Number(b));
  return Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/** Productos asignados a clientes (ProductoService::clienteProductos de apipos). */
@Injectable()
export class ProductosClienteService {
  constructor(
    private readonly repositorio: ProductosClienteRepositorio,
    private readonly terceros: TercerosService,
    private readonly catalogo: CatalogoPosService,
  ) {}

  /**
   * Portado de ProductoService::clienteProductos (apipos): con `idcliente`, sus
   * productos; con 0, todos los clientes que tienen productos asignados.
   */
  async listar(entrada: Record<string, unknown>) {
    const idCliente = phpEnteroDeEntrada(entrada.idcliente ?? 0);
    if (idCliente === 0) return this.todos();

    const conCaracteristicas = await this.catalogo.caracteristicasActivas();
    const filas = await this.repositorio.delCliente(idCliente);
    const productos = filas.map((f) => ({
      rowid: f.rowid,
      fk_soc: f.fkSoc,
      fk_product: f.fkProduct,
      referencia: f.referencia || '',
      nombre: f.nombre || '',
      barcode: f.barcode || '',
      cantidad_tipica: f.cantidadTipica ?? 0,
      stock_actual: f.stock ?? 0,
      fecha_creacion: f.fechaCreacion,
      ...(conCaracteristicas
        ? { caracteristicas: this.catalogo.listaCaracteristicas(f.caracteristicas) }
        : {}),
    }));
    return {
      cliente_id: idCliente,
      total: productos.length,
      productos,
      ids: productos.map((p) => p.fk_product),
    };
  }

  /** _getTodosClientesProductos: clientes con sus ids de producto, por nombre del cliente. */
  private async todos() {
    const filas = await this.repositorio.todas();
    const grupos = new Map<number, number[]>();
    for (const f of filas) grupos.set(f.fkSoc, [...(grupos.get(f.fkSoc) ?? []), f.fkProduct]);
    const nombres = await this.terceros.nombresPorIds([...grupos.keys()]);
    const clientes = [...grupos].map(([id, ids]) => ({
      cliente_id: id,
      cliente_nombre: nombres.get(id) ?? '',
      ids,
    }));
    clientes.sort((a, b) => compararPhp(a.cliente_nombre, b.cliente_nombre));
    return { total_clientes: clientes.length, clientes };
  }
}
