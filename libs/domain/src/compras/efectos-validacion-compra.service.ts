import { ConflictException, Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { phpRound } from '@erp/shared';
import {
  costoUnitarioCompra,
  costoVario,
  descuentoPorcentaje,
  esObsequio,
  esProducto,
  factoresObsequio,
  margenPrecios,
  precioCompra,
} from './costo-compra.js';
import {
  FacturasProveedorValidacionRepositorio,
  IMPUESTOS_PRODUCTO,
  type ImpuestoLinea,
  type ImpuestoProducto,
  type LineaValidar,
} from './facturas-proveedor-validacion.repositorio.js';

export interface FacturaParaEfectos {
  id: number;
  idProveedor: number;
  /** 2: nota crédito (no toca precios de proveedor ni costos). */
  tipo: number;
  /** multicurrency_tx de la factura (texto, como lo guarda update_buyprice). */
  tasaMoneda: string;
}

export interface ContextoEfectos {
  idUsuario: number;
  entidad: number;
  /** Fecha y hora local de la validación. */
  ahora: string;
  /** PRECIOS_TIPO_MARGEN. */
  tipoMargen: string;
  /** Módulos con trigger de BILL_SUPPLIER_VALIDATE activos (integros siempre lo está). */
  ewm: boolean;
  precios: boolean;
}

const IMPUESTOS = Object.entries(IMPUESTOS_PRODUCTO) as Array<[ImpuestoLinea, ImpuestoProducto]>;

/**
 * Lo que hacen los triggers de BILL_SUPPLIER_VALIDATE en mercaboy, en el orden de Dolibarr
 * (interfaces ordenadas por nombre): EWM, integros y Precios. Todo dentro de la transacción de la
 * validación: si algo falla, no queda nada.
 */
@Injectable()
export class EfectosValidacionCompraService {
  constructor(private readonly repositorio: FacturasProveedorValidacionRepositorio) {}

  async aplicar(
    tx: LegacyTx,
    f: FacturaParaEfectos,
    lineas: LineaValidar[],
    c: ContextoEfectos,
  ): Promise<void> {
    // Corrige integros: la nota crédito no es un ingreso de mercancía ni una compra con precio
    // nuevo (integros la registraba en la bodega inicial de EWM y proponía precios con ella).
    if (f.tipo === 2) return;
    if (c.ewm) await this.ewm(tx, f, lineas, c);
    await this.integros(tx, f, lineas, c);
    if (c.precios) await this.precios(tx, f, lineas, c);
  }

  /**
   * integrosewm ingresoInicialMercancia: cada línea (o cada lote de detalle_lotes) entra a la bodega
   * inicial. Corrige integros: la fecha es la hora local (integros usaba date() del PHP, en UTC).
   */
  private async ewm(
    tx: LegacyTx,
    f: FacturaParaEfectos,
    lineas: LineaValidar[],
    c: ContextoEfectos,
  ) {
    const filas: Array<{
      idProducto: number;
      idFactura: number;
      cantidad: number;
      lote: number | null;
    }> = [];
    for (const l of lineas) {
      const lotes = leerLotes(l.lotes);
      if (lotes && lotes.length > 0) {
        for (const lote of lotes) {
          filas.push({
            idProducto: l.idProducto ?? 0,
            idFactura: f.id,
            cantidad: Number(lote.cantidad ?? 0) || 0,
            lote:
              lote.loteId === undefined || lote.loteId === null
                ? null
                : Math.trunc(Number(lote.loteId)) || 0,
          });
        }
      } else {
        filas.push({
          idProducto: l.idProducto ?? 0,
          idFactura: f.id,
          cantidad: l.cantidad,
          lote: null,
        });
      }
    }
    await this.repositorio.ingresoEwm(tx, filas, c.ahora);
  }

  /**
   * Trigger de integros: por cada producto comprado (no obsequio) actualiza el precio de proveedor
   * (update_buyprice, con su historial), el costo del producto, el flete y los impuestos especiales
   * por unidad, y si el costo varió frente a la compra anterior al mismo proveedor deja la propuesta
   * de precio de venta. Al final, los impuestos especiales por unidad en la ficha del producto.
   */
  private async integros(
    tx: LegacyTx,
    f: FacturaParaEfectos,
    lineas: LineaValidar[],
    c: ContextoEfectos,
  ) {
    if (f.tipo === 2) return;
    const factores = factoresObsequio(lineas);
    const factor = (id: number) => factores.get(id) ?? 1;

    const costoAnterior = new Map<number, number | null>();
    const vario = new Map<number, boolean>();
    for (const l of lineas) {
      if (!esProducto(l) || esObsequio(l)) continue;
      if (!costoAnterior.has(l.idProducto)) {
        const a = await this.repositorio.compraAnterior(
          tx,
          l.idProducto,
          f.idProveedor,
          f.id,
          c.entidad,
        );
        costoAnterior.set(
          l.idProducto,
          a ? costoUnitarioCompra(a.precio, a.descuento, a.flete, a.cantidad) : null,
        );
      }
      const actual =
        costoUnitarioCompra(l.precio, l.descuento, l.fleteLinea, l.cantidad) * factor(l.idProducto);
      vario.set(
        l.idProducto,
        (vario.get(l.idProducto) ?? false) ||
          costoVario(actual, costoAnterior.get(l.idProducto) ?? null),
      );
    }

    const conPropuesta = new Set<number>();
    for (const l of lineas) {
      if (!esProducto(l) || esObsequio(l)) continue;
      const idProducto = l.idProducto;
      const qty = l.cantidad;
      const fo = factor(idProducto);
      const unitarioMoneda = l.precioMoneda * fo;
      const unitarioBase = l.precio * fo;
      const producto = await this.repositorio.producto(tx, idProducto);
      if (!producto) {
        throw new ConflictException({ error: `Error al cargar el producto ID ${idProducto}` });
      }
      const refProveedor = l.refProveedor || producto.ref;
      const idExistente = await this.repositorio.precioProveedor(
        tx,
        idProducto,
        f.idProveedor,
        refProveedor,
        qty,
      );
      const descuento = descuentoPorcentaje(l, fo, unitarioBase);
      const { precio, unitario } = precioCompra(unitarioBase * qty, qty);
      const nuevo = {
        idProducto,
        idProveedor: f.idProveedor,
        refProveedor,
        descripcion: l.descripcion ?? '',
        idUsuario: c.idUsuario,
        precio,
        cantidad: phpRound(qty, 5),
        descuento,
        unitario,
        iva: l.ivaTasa,
        precioMoneda: unitarioMoneda * qty,
        tasaMoneda: f.tasaMoneda,
        moneda: l.moneda,
        entidad: c.entidad,
        ahora: c.ahora,
      };
      // update_buyprice: con el id del trigger actualiza; si no, busca en la empresa o crea.
      let idPfp =
        idExistente ||
        (await this.repositorio.precioProveedorEmpresa(tx, {
          idProducto,
          idProveedor: f.idProveedor,
          refProveedor,
          cantidad: nuevo.cantidad,
          entidad: c.entidad,
        }));
      if (idPfp > 0) {
        await this.repositorio.registrarPrecioInicial(tx, idPfp, c.entidad);
        await this.repositorio.actualizarPrecioProveedor(tx, idPfp, nuevo);
      } else {
        idPfp = await this.repositorio.crearPrecioProveedor(tx, nuevo);
      }
      await this.repositorio.registrarPrecio(tx, idPfp, nuevo);

      // Costo de la ficha: precio unitario neto (con el descuento de la línea, % o monto fijo).
      await this.repositorio.actualizarCosto(tx, idProducto, unitarioBase * (1 - descuento / 100));

      if (l.fleteLinea > 0 && qty > 0 && idPfp > 0) {
        const porUnidad = (l.fleteLinea / qty) * fo;
        await this.repositorio.extrasPrecioProveedor(tx, idPfp, { flete: porUnidad });
        await this.repositorio.sumarFletePrecioProveedor(tx, idPfp, porUnidad, porUnidad * qty);
      }
      if (qty > 0 && idPfp > 0) {
        const unitarios: Record<string, number> = {};
        for (const [deLinea, deProducto] of IMPUESTOS) {
          unitarios[deProducto] = phpRound(l.impuestos[deLinea] / qty, 8);
        }
        await this.repositorio.extrasPrecioProveedor(tx, idPfp, unitarios);
      }

      if (!vario.get(idProducto) || conPropuesta.has(idProducto)) continue;
      conPropuesta.add(idProducto);
      const anterior = await this.repositorio.precioVentaAnteriorNivel0(tx, idProducto);
      await this.repositorio.descartarPropuesta(tx, idProducto, f.idProveedor);
      await this.repositorio.insertarPropuesta(tx, {
        idProducto,
        anterior,
        venta: producto.precioConIva,
        margen: null,
        entidad: c.entidad,
        idFactura: f.id,
      });
    }

    // Impuestos especiales por unidad en la ficha: suma de las líneas del producto (obsequios
    // incluidos) ÷ cantidad comprada; solo los que traen valor.
    const porProducto = new Map<
      number,
      { qty: number; totales: Record<ImpuestoProducto, number> }
    >();
    for (const l of lineas) {
      if (!esProducto(l) || l.cantidad <= 0) continue;
      const p = porProducto.get(l.idProducto) ?? {
        qty: 0,
        totales: Object.fromEntries(IMPUESTOS.map(([, d]) => [d, 0])) as Record<
          ImpuestoProducto,
          number
        >,
      };
      p.qty += l.cantidad;
      for (const [deLinea, deProducto] of IMPUESTOS) p.totales[deProducto] += l.impuestos[deLinea];
      porProducto.set(l.idProducto, p);
    }
    for (const [idProducto, p] of porProducto) {
      const valores: Partial<Record<ImpuestoProducto, number>> = {};
      for (const [, d] of IMPUESTOS) {
        if (p.totales[d] > 0) valores[d] = phpRound(p.totales[d] / p.qty, 8);
      }
      await this.repositorio.impuestosProducto(tx, idProducto, valores);
    }
  }

  /**
   * Trigger del módulo Precios: por cada línea con producto deja una propuesta con el precio de
   * venta vigente y el margen sobre el PMP (o el último precio de proveedor), salvo que ya haya una
   * pendiente igual.
   */
  private async precios(
    tx: LegacyTx,
    f: FacturaParaEfectos,
    lineas: LineaValidar[],
    c: ContextoEfectos,
  ) {
    for (const l of lineas) {
      if (!((l.idProducto ?? 0) > 0)) continue;
      const idProducto = l.idProducto!;
      let compra = (await this.repositorio.producto(tx, idProducto))?.pmp ?? 0;
      if (!compra) compra = (await this.repositorio.ultimoPrecioProveedor(tx, idProducto)) ?? 0;
      const venta = await this.repositorio.precioVenta(tx, idProducto, 0);
      if (venta <= 0) continue;
      if (await this.repositorio.propuestaPendienteIgual(tx, idProducto, venta)) continue;
      const anterior = await this.repositorio.precioVenta(tx, idProducto, 1);
      await this.repositorio.insertarPropuesta(tx, {
        idProducto,
        anterior,
        venta,
        margen: margenPrecios(venta, compra, c.tipoMargen),
        entidad: c.entidad,
        idFactura: f.id,
      });
    }
  }
}

/** detalle_lotes de EWM: lista de { loteId, cantidad }; cualquier otra cosa, sin lotes. */
function leerLotes(json: string | null): Array<{ loteId?: unknown; cantidad?: unknown }> | null {
  if (!json) return null;
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? (v as Array<{ loteId?: unknown; cantidad?: unknown }>) : null;
  } catch {
    return null;
  }
}
