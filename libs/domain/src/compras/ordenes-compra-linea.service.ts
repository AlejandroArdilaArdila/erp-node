import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import type { FilaCompraSugerida, Tendencia, Urgencia } from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import { type LineaPedido, OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';
import {
  type LineaProveedor,
  OrdenesCompraLineaRepositorio,
  type ProductoOrdenLinea,
  type ProveedorDeLinea,
} from './ordenes-compra-linea.repositorio.js';
import { OrdenesCompraService } from './ordenes-compra.service.js';
import {
  margenCompra,
  type PrecioCompraOrden,
  type PrecioProveedor,
  precioCompraOrden,
  preciosPorProveedor,
} from './precios-orden-linea.js';

/** Productos que lista la grilla (los que más se pueden pedir en una orden). */
const MAX_PRODUCTOS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;

const cantidad = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => DECIMAL.test(v), 'Cantidad: número inválido');
const precio = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => DECIMAL.test(v) && Number(v) > 0, 'El precio negociado debe ser mayor que cero');
const esquemaPedido = z
  .object({
    lineas: z
      .array(
        z
          .object({
            idProducto: z.number().int().positive(),
            cantidad,
            precioNegociado: precio.nullish().transform((v) => v ?? null),
          })
          .strict(),
      )
      .min(1, 'No hay cambios para guardar')
      .max(MAX_PRODUCTOS, `Máximo ${MAX_PRODUCTOS} productos`),
  })
  .strict();

/** Fila de la grilla de productos de la orden. Cantidades y montos: texto decimal. */
export interface FilaProductoOrden {
  id: number;
  ref: string;
  nombre: string;
  codigosBarras: string[];
  /** Tiene la línea de la orden; si no, está porque el proveedor lo tiene en su lista o ya se pidió. */
  enLinea: boolean;
  /** El proveedor lo tiene en su lista de precios o le ha facturado. */
  delProveedor: boolean;
  seCompra: boolean;
  // Consumo (compras sugeridas, período semanal, almacén de la orden)
  /** Ventas promedio al mes. */
  rotacion: string;
  tendencia: Tendencia | null;
  urgencia: Urgencia | null;
  diasStock: number | null;
  stock: string;
  enCamino: string;
  sugerida: string;
  // Precios
  ventaSinIva: string;
  ventaConIva: string;
  iva: string;
  /** Impuestos especiales por unidad (suman al costo en el margen). */
  especiales: string;
  /** Precio de compra con este proveedor: último facturado o su tarifa; si no tiene, el más alto de los otros. */
  precioCompra: string | null;
  fuentePrecio: PrecioCompraOrden['fuente'];
  fechaPrecio: string | null;
  cantidadMinima: string | null;
  otrosProveedores: PrecioProveedor[];
  /** Margen % con el precio de compra (el web lo recalcula con el negociado). */
  margen: string | null;
  /** Lo que ya está en la orden (null: no está). */
  enOrden: { idLinea: number; cantidad: string; precio: string } | null;
}

export interface ProductosOrdenLinea {
  idProveedor: number;
  linea: { id: number; nombre: string; codigo: string | null } | null;
  tipoMargen: 'rentabilidad' | 'utilidad';
  editable: boolean;
  /** Hay más productos de los que caben en la grilla. */
  truncado: boolean;
  filas: FilaProductoOrden[];
}

/**
 * Orden de compra por línea (categoría de proveedor): elegir la línea por nombre o código, sus
 * proveedores, y la grilla de productos de la orden con rotación, stock, margen, precio de compra
 * (con los de los otros proveedores), precio negociado y cantidad sugerida (la de compras
 * sugeridas). Lo pedido se guarda en la orden con OrdenesCompraEdicionService.aplicarPedido.
 *
 * Un producto que el proveedor no tiene registrado toma el precio más alto de los otros
 * proveedores y queda en la lista de precios del proveedor con ese precio. El precio negociado es
 * solo de la orden: no cambia la lista de precios.
 */
@Injectable()
export class OrdenesCompraLineaService {
  constructor(
    private readonly repositorio: OrdenesCompraLineaRepositorio,
    private readonly ordenes: OrdenesCompraService,
    private readonly edicion: OrdenesCompraEdicionService,
    private readonly sugeridas: ComprasSugeridasService,
    private readonly alcances: AlcanceComprasService,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoCompras, permiso: string) {
    if (!actor.admin && !tiene(permiso)) {
      throw new ForbiddenException({ error: 'No tiene permiso para crear órdenes de compra.' });
    }
  }

  async buscarLineas(
    actor: UsuarioAutenticado,
    q: unknown,
    tiene: TienePermisoCompras,
  ): Promise<LineaProveedor[]> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    return this.repositorio.buscarLineas(texto, actor.entity);
  }

  async proveedores(
    actor: UsuarioAutenticado,
    idLinea: number,
    tiene: TienePermisoCompras,
  ): Promise<ProveedorDeLinea[]> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer');
    if (!(await this.repositorio.linea(idLinea, actor.entity))) {
      throw new NotFoundException({ error: 'La línea no existe.' });
    }
    return this.repositorio.proveedoresDeLinea(idLinea, await this.alcances.alcance(actor, tiene));
  }

  /** Grilla de productos de la orden (con lo que ya tiene pedido). */
  async productos(
    actor: UsuarioAutenticado,
    idOrden: number,
    tiene: TienePermisoCompras,
  ): Promise<ProductosOrdenLinea> {
    const o = await this.ordenes.ficha(actor, idOrden, tiene);
    const productos = await this.repositorio.productos(
      { idProveedor: o.idTercero, idLinea: o.idLinea, idOrden, entidad: actor.entity },
      MAX_PRODUCTOS + 1,
    );
    const truncado = productos.length > MAX_PRODUCTOS;
    const filas = await this.filas(actor, o, productos.slice(0, MAX_PRODUCTOS));
    return {
      idProveedor: o.idTercero,
      linea: o.idLinea ? { id: o.idLinea, nombre: o.linea ?? '', codigo: o.codigoLinea } : null,
      tipoMargen: await this.sugeridas.tipoMargen(),
      editable: o.estadoDolibarr === 0 && (actor.admin || tiene('fournisseur.commande.creer')),
      truncado,
      filas,
    };
  }

  /** Un producto fuera de la grilla (lo que el proveedor aún no tiene), para agregarlo. */
  async producto(
    actor: UsuarioAutenticado,
    idOrden: number,
    idProducto: number,
    tiene: TienePermisoCompras,
  ): Promise<FilaProductoOrden> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer');
    const o = await this.ordenes.ficha(actor, idOrden, tiene);
    const p = await this.repositorio.producto(idProducto, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El producto no existe.' });
    if (!p.seCompra)
      throw new BadRequestException({ error: `${p.ref} no está marcado para compra.` });
    const [fila] = await this.filas(actor, o, [p]);
    return fila;
  }

  private async filas(
    actor: UsuarioAutenticado,
    o: { id: number; idTercero: number; idAlmacen: number | null },
    productos: ProductoOrdenLinea[],
  ): Promise<FilaProductoOrden[]> {
    const ids = productos.map((p) => p.id);
    const [tarifas, facturados, guardadas, consumo, tipoMargen] = await Promise.all([
      this.repositorio.tarifas(ids, actor.entity),
      this.repositorio.facturados(ids, actor.entity),
      this.repositorio.lineasGuardadas(o.id),
      this.sugeridas.paraProductos(actor, ids, o.idAlmacen),
      this.sugeridas.tipoMargen(),
    ]);
    const enOrden = new Map(guardadas.map((g) => [g.idProducto, g]));
    return productos.map((p) =>
      construirFila(
        p,
        precioCompraOrden(
          o.idTercero,
          preciosPorProveedor(
            tarifas.filter((t) => t.idProducto === p.id),
            facturados.filter((f) => f.idProducto === p.id),
          ),
        ),
        consumo.get(p.id) ?? null,
        enOrden.get(p.id) ?? null,
        tipoMargen,
      ),
    );
  }

  /**
   * Guarda lo pedido: cantidad (0 quita el producto) y precio negociado opcional. El precio lo
   * decide el servidor: el negociado o el de compra con este proveedor (si no tiene, el más alto
   * de los otros, y se le crea la tarifa con ese precio).
   */
  async guardar(
    actor: UsuarioAutenticado,
    idOrden: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer');
    const r = esquemaPedido.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
    }
    const pedidas = new Map(r.data.lineas.map((l) => [l.idProducto, l]));
    const o = await this.ordenes.ficha(actor, idOrden, tiene);
    if (o.estadoDolibarr !== 0) {
      throw new ConflictException({
        error: `Solo se cambian los productos de una orden en borrador; ${o.ref} ya no lo está.`,
      });
    }
    const ids = [...pedidas.keys()];
    const [tarifas, facturados] = await Promise.all([
      this.repositorio.tarifas(ids, actor.entity),
      this.repositorio.facturados(ids, actor.entity),
    ]);
    const pedido: LineaPedido[] = [];
    const tarifasNuevas: Array<{ idProducto: number; precio: string }> = [];
    const errores: string[] = [];
    for (const l of pedidas.values()) {
      const precios = precioCompraOrden(
        o.idTercero,
        preciosPorProveedor(
          tarifas.filter((t) => t.idProducto === l.idProducto),
          facturados.filter((f) => f.idProducto === l.idProducto),
        ),
      );
      const usar = l.precioNegociado ?? precios.porDefecto;
      const pide = Decimal.desdeTexto(l.cantidad).mayorQue(Decimal.CERO);
      if (pide && usar === null) {
        errores.push(
          `Producto ${l.idProducto}: ningún proveedor tiene precio; escriba el precio negociado.`,
        );
        continue;
      }
      if (
        pide &&
        !tarifas.some((t) => t.idProducto === l.idProducto && t.idProveedor === o.idTercero)
      ) {
        // Nuevo para este proveedor: su tarifa con el más alto de los otros (o el negociado).
        tarifasNuevas.push({
          idProducto: l.idProducto,
          precio: precios.masAltoOtros ?? usar ?? '0',
        });
      }
      pedido.push({ idProducto: l.idProducto, cantidad: l.cantidad, precio: usar ?? '0' });
    }
    if (errores.length) throw new BadRequestException({ error: errores.join(' ') });
    const ahora = formatearFechaHora(this.reloj.ahora());
    const r2 = await this.edicion.aplicarPedido(
      actor,
      idOrden,
      pedido,
      tiene,
      async (tx, bloqueada) => {
        if (!tarifasNuevas.length) return;
        // Dentro de la transacción: otra orden pudo haberle creado la tarifa entre tanto.
        const yaTiene = new Set(
          (
            await this.repositorio.tarifas(
              tarifasNuevas.map((t) => t.idProducto),
              actor.entity,
              tx,
            )
          )
            .filter((t) => t.idProveedor === bloqueada.idTercero)
            .map((t) => t.idProducto),
        );
        for (const t of tarifasNuevas) {
          if (yaTiene.has(t.idProducto)) continue;
          await this.repositorio.crearTarifa(tx, {
            idProducto: t.idProducto,
            idProveedor: bloqueada.idTercero,
            precio: t.precio,
            entidad: actor.entity,
            idUsuario: actor.id,
            ahora,
          });
        }
      },
    );
    return { ...r2, tarifasNuevas: tarifasNuevas.length };
  }
}

/** Fila de la grilla a partir del producto, sus precios, su consumo y lo que ya está pedido. */
export function construirFila(
  p: ProductoOrdenLinea,
  precios: PrecioCompraOrden,
  consumo: FilaCompraSugerida | null,
  guardada: { id: number; cantidad: string; precioNeto: string } | null,
  tipoMargen: 'rentabilidad' | 'utilidad',
): FilaProductoOrden {
  const especiales = consumo?.especiales ?? '0';
  return {
    id: p.id,
    ref: p.ref,
    nombre: p.nombre,
    codigosBarras: p.codigosBarras,
    enLinea: p.enLinea,
    delProveedor: precios.propio !== null,
    seCompra: p.seCompra,
    rotacion: consumo?.promedioMensual ?? '0',
    tendencia: consumo?.tendencia ?? null,
    urgencia: consumo?.urgencia ?? null,
    diasStock: consumo?.diasStock ?? null,
    stock: consumo?.stock ?? '0',
    enCamino: consumo?.enCamino ?? '0',
    sugerida: consumo?.sugerencia ?? '0',
    ventaSinIva: p.ventaSinIva,
    ventaConIva: p.ventaConIva,
    iva: p.iva,
    especiales,
    precioCompra: precios.porDefecto,
    fuentePrecio: precios.fuente,
    fechaPrecio: precios.propio?.fecha ?? null,
    cantidadMinima: precios.propio?.cantidadMinima ?? null,
    otrosProveedores: precios.otros,
    margen:
      precios.porDefecto === null
        ? null
        : margenCompra(p.ventaSinIva, precios.porDefecto, especiales, tipoMargen),
    enOrden: guardada
      ? { idLinea: guardada.id, cantidad: guardada.cantidad, precio: guardada.precioNeto }
      : null,
  };
}
