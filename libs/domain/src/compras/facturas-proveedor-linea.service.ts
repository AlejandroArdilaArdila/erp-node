import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { TransaccionesLegado } from '@erp/database';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import {
  FacturasProveedorEdicionService,
  type LineaPedidoFactura,
} from './facturas-proveedor-edicion.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import {
  type LineaProveedor,
  OrdenesCompraLineaRepositorio,
  type ProductoOrdenLinea,
  type ProveedorDeLinea,
} from './ordenes-compra-linea.repositorio.js';
import {
  construirFila,
  type FilaProductoOrden,
  type ProductosOrdenLinea,
} from './ordenes-compra-linea.service.js';
import { precioCompraOrden, preciosPorProveedor } from './precios-orden-linea.js';

/** Productos que lista la grilla (lo mismo que en la orden de compra). */
const MAX_PRODUCTOS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;

const numero = (mensaje: string, positivo: boolean) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v) && (!positivo || Number(v) > 0), mensaje);
/** El mismo cuerpo que la grilla de la orden: el web usa el mismo componente. */
const esquemaPedido = z
  .object({
    lineas: z
      .array(
        z
          .object({
            idProducto: z.number().int().positive(),
            cantidad: numero('Cantidad: número inválido', false),
            precioNegociado: numero('El precio debe ser mayor que cero', true)
              .nullish()
              .transform((v) => v ?? null),
          })
          .strict(),
      )
      .min(1, 'No hay cambios para guardar')
      .max(MAX_PRODUCTOS, `Máximo ${MAX_PRODUCTOS} productos`),
  })
  .strict();

type FichaGrilla = { id: number; idTercero: number; idAlmacen: number | null; estado: string };

/**
 * Factura de proveedor por línea (categoría de proveedor), igual que la orden de compra: elegir la
 * línea y uno de sus proveedores al crear la factura, y en la ficha la misma grilla de productos
 * (los de la línea, los del proveedor y los que ya están en la factura) con rotación, stock,
 * margen, precio de compra con los otros proveedores, sugerida y la cantidad a facturar. El precio
 * escrito es el de la factura del proveedor; sin él, el precio de compra. Lo escrito se guarda con
 * FacturasProveedorEdicionService.aplicarPedido (una transacción, retenciones recalculadas).
 *
 * A diferencia de la orden no se crea la tarifa del proveedor al guardar: la validación de la
 * factura (update_buyprice) deja el precio en su lista.
 */
@Injectable()
export class FacturasProveedorLineaService {
  constructor(
    private readonly lineas: OrdenesCompraLineaRepositorio,
    private readonly repositorio: FacturasProveedorEdicionRepositorio,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly sugeridas: ComprasSugeridasService,
    private readonly alcances: AlcanceComprasService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!actor.admin && !tiene('fournisseur.facture.creer') && !tiene('supplier_invoice.creer')) {
      throw new ForbiddenException({
        error: 'No tiene permiso para crear o editar facturas de proveedor.',
      });
    }
  }

  async buscarLineas(
    actor: UsuarioAutenticado,
    q: unknown,
    tiene: TienePermisoCompras,
  ): Promise<LineaProveedor[]> {
    this.exigir(actor, tiene);
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    return this.lineas.buscarLineas(texto, actor.entity);
  }

  async proveedores(
    actor: UsuarioAutenticado,
    idLinea: number,
    tiene: TienePermisoCompras,
  ): Promise<ProveedorDeLinea[]> {
    this.exigir(actor, tiene);
    if (!(await this.lineas.linea(idLinea, actor.entity))) {
      throw new NotFoundException({ error: 'La línea no existe.' });
    }
    return this.lineas.proveedoresDeLinea(idLinea, await this.alcances.alcance(actor, tiene));
  }

  private async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<FichaGrilla & { editable: boolean }> {
    const f = await this.consulta.ficha(id, await this.alcances.alcance(actor, tiene));
    if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    return {
      id: f.id,
      idTercero: f.idTercero,
      idAlmacen: f.idAlmacen,
      estado: f.estado,
      editable: this.edicion.acciones(actor, f, tiene).lineas,
    };
  }

  /** Grilla de productos de la factura (con lo que ya tiene). */
  async productos(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ProductosOrdenLinea> {
    const f = await this.ficha(actor, id, tiene);
    const linea = await this.transacciones.ejecutar((tx) =>
      this.repositorio.lineaDeFactura(tx, id),
    );
    const productos = await this.lineas.productos(
      {
        idProveedor: f.idTercero,
        idLinea: linea?.id ?? null,
        idFactura: id,
        entidad: actor.entity,
      },
      MAX_PRODUCTOS + 1,
    );
    const [filas, tipoMargen] = await Promise.all([
      this.filas(actor, f, productos.slice(0, MAX_PRODUCTOS)),
      this.sugeridas.tipoMargen(),
    ]);
    return {
      idProveedor: f.idTercero,
      linea,
      tipoMargen,
      editable: f.editable,
      truncado: productos.length > MAX_PRODUCTOS,
      filas,
    };
  }

  /** Un producto fuera de la grilla (búsqueda "Agregar otro producto"). */
  async producto(
    actor: UsuarioAutenticado,
    id: number,
    idProducto: number,
    tiene: TienePermisoCompras,
  ): Promise<FilaProductoOrden> {
    this.exigir(actor, tiene);
    const f = await this.ficha(actor, id, tiene);
    const p = await this.lineas.producto(idProducto, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El producto no existe.' });
    if (!p.seCompra)
      throw new BadRequestException({ error: `${p.ref} no está marcado para compra.` });
    const [fila] = await this.filas(actor, f, [p]);
    return fila;
  }

  private async filas(
    actor: UsuarioAutenticado,
    f: FichaGrilla,
    productos: ProductoOrdenLinea[],
  ): Promise<FilaProductoOrden[]> {
    const ids = productos.map((p) => p.id);
    const [tarifas, facturados, guardadas, consumo, tipoMargen] = await Promise.all([
      this.lineas.tarifas(ids, actor.entity),
      this.lineas.facturados(ids, actor.entity),
      this.transacciones.ejecutar((tx) => this.repositorio.lineasDeProductos(tx, f.id)),
      this.sugeridas.paraProductos(actor, ids, f.idAlmacen),
      this.sugeridas.tipoMargen(),
    ]);
    const enFactura = new Map(guardadas.map((g) => [g.idProducto, g]));
    return productos.map((p) =>
      construirFila(
        p,
        precioCompraOrden(
          f.idTercero,
          preciosPorProveedor(
            tarifas.filter((t) => t.idProducto === p.id),
            facturados.filter((x) => x.idProducto === p.id),
          ),
        ),
        consumo.get(p.id) ?? null,
        enFactura.get(p.id) ?? null,
        tipoMargen,
      ),
    );
  }

  /**
   * Guarda lo escrito en la grilla: cantidad (0 quita el producto) y precio opcional. Sin precio
   * escrito va el de compra con este proveedor (si no tiene, el más alto de los otros).
   */
  async guardar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ agregadas: number; cambiadas: number; quitadas: number; tarifasNuevas: number }> {
    this.exigir(actor, tiene);
    const r = esquemaPedido.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
    }
    const f = await this.ficha(actor, id, tiene);
    const ids = r.data.lineas.map((l) => l.idProducto);
    const [tarifas, facturados, productos] = await Promise.all([
      this.lineas.tarifas(ids, actor.entity),
      this.lineas.facturados(ids, actor.entity),
      Promise.all(ids.map((i) => this.lineas.producto(i, actor.entity))),
    ]);
    const iva = new Map(productos.filter((p) => p !== null).map((p) => [p.id, p.iva]));
    const pedido: LineaPedidoFactura[] = r.data.lineas.map((l) => {
      const precios = precioCompraOrden(
        f.idTercero,
        preciosPorProveedor(
          tarifas.filter((t) => t.idProducto === l.idProducto),
          facturados.filter((x) => x.idProducto === l.idProducto),
        ),
      );
      return {
        idProducto: l.idProducto,
        cantidad: l.cantidad,
        precio: l.precioNegociado ?? precios.porDefecto,
        iva: iva.get(l.idProducto) ?? '0',
      };
    });
    const faltan = r.data.lineas.filter((l) => Number(l.cantidad) > 0 && !iva.has(l.idProducto));
    if (faltan.length) {
      throw new BadRequestException({
        error: `No existen los productos ${faltan.map((l) => l.idProducto).join(', ')}.`,
      });
    }
    return { ...(await this.edicion.aplicarPedido(actor, id, pedido, tiene)), tarifasNuevas: 0 };
  }
}
