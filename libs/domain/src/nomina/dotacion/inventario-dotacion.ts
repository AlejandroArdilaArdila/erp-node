import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { ConsultaStockService, MovimientosStockService } from '@erp/domain/inventario';
import { Decimal, phpTrim } from '@erp/shared';
import { normalizarMedida, type Resultado } from './dotacion.js';
import { claveStock, diferenciasStock } from './dotacion-entregas.reglas.js';

/** Mensaje cuando la contabilización automática del inventario exige el asiento de Dolibarr. */
export const MENSAJE_CONTABILIZAR_AUTO =
  'La contabilización automática del inventario está activa: registre este movimiento de dotación en el ERP clásico, que hace el asiento.';

/**
 * Inventario de la dotación física (NominaDotacionStock de custom/nomina) sobre los servicios del
 * dominio inventario: no escribe SQL propio sobre productos, existencias ni movimientos. Cada
 * entrega (DOTE-<id>) o devolución (DOTD-<id>) concilia lo movido con su código contra lo que
 * debería estar fuera de la bodega: volver a guardar no duplica y deshacer devuelve todo.
 */
@Injectable()
export class InventarioDotacion {
  constructor(
    private readonly consulta: ConsultaStockService,
    private readonly movimientos: MovimientosStockService,
  ) {}

  /** Bodegas abiertas: { id, label: 'REF — lugar' }. */
  async bodegas(entidad: number): Promise<Array<{ id: number; label: string }>> {
    return (await this.consulta.bodegasAbiertas(entidad)).map((b) => ({
      id: b.id,
      label: b.ref + (b.lugar ? ` — ${b.lugar}` : ''),
    }));
  }

  /** Causas de movimiento de integros (activas) con su cuenta. */
  async causas(): Promise<Array<{ id: string; label: string }>> {
    return (await this.consulta.causasActivas()).map((c) => ({
      id: c.codigo,
      label: c.nombre + (c.cuenta ? ` — ${c.cuenta}` : ' (sin cuenta)'),
    }));
  }

  /** Productos almacenables sin lote para ligar a un elemento (getProductos). */
  async buscarProductos(entidad: number, q: string, incluir: readonly number[]) {
    return (await this.consulta.buscarAlmacenables(entidad, q, incluir)).map((p) => ({
      id: p.id,
      label: `${p.ref} — ${p.nombre ?? ''}`,
    }));
  }

  /**
   * Valida los productos de un elemento por talla (guardarProductos): talla ≤ 20, sin repetir,
   * producto existente, almacenable y sin lote. Devuelve [talla, producto].
   */
  async validarProductos(
    entidad: number,
    filas: unknown,
  ): Promise<Resultado<Array<[string, number]>>> {
    const limpias = new Map<string, number>();
    const lista = Array.isArray(filas) ? filas : [];
    for (const f of lista) {
      const o = (f !== null && typeof f === 'object' ? f : {}) as Record<string, unknown>;
      const prod = Math.trunc(Number(o.fk_product ?? 0)) || 0;
      const med = normalizarMedida(o.medida);
      if (prod <= 0) continue;
      if ([...med].length > 20) return { ok: false, error: `La talla '${med}' es muy larga.` };
      if (limpias.has(med)) {
        return {
          ok: false,
          error:
            med === ''
              ? 'Solo puede haber un producto para cualquier talla.'
              : `La talla ${med} está repetida.`,
        };
      }
      limpias.set(med, prod);
    }
    const fichas = new Map(
      (await this.consulta.productosPorIds([...limpias.values()], entidad)).map((p) => [p.id, p]),
    );
    for (const prod of limpias.values()) {
      const p = fichas.get(prod);
      if (!p) return { ok: false, error: 'Uno de los productos elegidos no existe.' };
      if (p.tipo !== 0)
        return { ok: false, error: `${p.ref} es un servicio: no maneja inventario.` };
      if (p.porLotes) {
        return {
          ok: false,
          error: `${p.ref} se maneja por lote o serie; elige un producto sin lote para la dotación.`,
        };
      }
    }
    return { ok: true, valor: [...limpias.entries()] };
  }

  /** Ref y existencia en la bodega de cada producto. */
  async existencias(entidad: number, productos: readonly number[], bodega: number) {
    const [fichas, exist] = await Promise.all([
      this.consulta.productosPorIds(productos, entidad),
      this.consulta.existenciasEn(productos, bodega),
    ]);
    return {
      refs: new Map(fichas.map((p) => [p.id, p.ref])),
      existencias: exist,
    };
  }

  /** ¿Ya movió inventario este código? */
  tieneMovimientos(tx: LegacyTx, codigo: string): Promise<boolean> {
    return this.movimientos.hayConCodigo(tx, codigo);
  }

  /**
   * Deja movido con `codigo` exactamente lo deseado (producto|bodega → cantidad; negativo =
   * salió), creando solo la diferencia con el PMP del producto como precio. Va dentro de la
   * transacción del llamador; los productos se bloquean en orden de id. Con la contabilización
   * automática encendida y algo por mover responde 409 (el asiento lo hace Dolibarr).
   */
  async conciliar(
    tx: LegacyTx,
    p: {
      codigo: string;
      deseado: ReadonlyMap<string, Decimal>;
      etiqueta: string;
      idAutor: number;
      causa: string;
      ahora: string;
      contabilizarAuto: boolean;
    },
  ): Promise<number[]> {
    const actual = new Map(
      (await this.movimientos.netoPorCodigo(tx, p.codigo)).map((m) => [
        claveStock(m.idProducto, m.idAlmacen),
        Decimal.desdeTexto(m.neto),
      ]),
    );
    const cambios = diferenciasStock(actual, p.deseado);
    if (cambios.length === 0) return [];
    if (p.contabilizarAuto) throw new ConflictException({ error: MENSAJE_CONTABILIZAR_AUTO });
    const ids: number[] = [];
    for (const c of cambios) {
      const producto = await this.movimientos.bloquearProducto(tx, c.producto);
      if (!producto) {
        throw new BadRequestException({
          error: 'Uno de los productos de la dotación ya no existe.',
        });
      }
      ids.push(
        await this.movimientos.registrar(tx, {
          idUsuario: p.idAutor,
          idAlmacen: c.bodega,
          idProducto: c.producto,
          cantidad: c.cantidad.aNumero(),
          precio: producto.pmp,
          etiqueta: p.etiqueta,
          codigo: p.codigo,
          fecha: p.ahora,
          // Sin causa el PHP no escribe tipo_causa (queda como corrección en Movimientos).
          causa: phpTrim(p.causa) === '' ? null : p.causa,
        }),
      );
    }
    return ids;
  }
}
