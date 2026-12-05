import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { CambioAuditoria, DatosFotoPromocion } from './promociones-auditoria.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Lecturas para la foto de los pasos de una promoción y la fila de llx_integros_auditoria_cambios. */
@Injectable()
export class PromocionesAuditoriaRepositorio {
  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /** Nivel de precio más alto que tiene algún producto (integrosNivelesPrecioSistema sin la constante). */
  async nivelMaximoPrecio(ej: LegacyEjecutor): Promise<number> {
    const [f] = await this.filas(
      ej,
      sql`SELECT MAX(price_level) AS n FROM ${t('product_price')} WHERE price_level > 0`,
    );
    return Number(f?.n ?? 0) || 0;
  }

  /** Datos de los cuatro pasos; null si la promoción no existe (p. ej. recién eliminada). */
  async datosFoto(ej: LegacyEjecutor, id: number): Promise<DatosFotoPromocion | null> {
    const [p] = await this.filas(
      ej,
      sql`SELECT code, description, status, discount_type, priority, date_start, date_end,
                 buy_quantity, discount_type_promotion, discount, validate_cost, price_levels,
                 all_price_levels, discount_with_tax, min_purchase_value, min_product_qty,
                 max_product_qty, only_promotion, discount_not_in_min, receipt_message,
                 applies_to_almacenes, applies_to, selected_suppliers
          FROM ${t('integros_promociones')} WHERE rowid = ${id}`,
    );
    if (!p) return null;
    const promo = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, texto(v)]));
    const [almacenes, clientes, catClientes, proveedores, catProveedores, productos, regalos] =
      await Promise.all([
        this.filas(
          ej,
          sql`SELECT e.ref FROM ${t('integros_promociones_almacenes')} pa
              INNER JOIN ${t('entrepot')} e ON e.rowid = pa.fk_entrepot WHERE pa.fk_prom = ${id}`,
        ),
        this.terceros(ej, 'integros_promociones_customers', id),
        this.categorias(ej, 'integros_promociones_categories', id),
        this.terceros(ej, 'integros_promociones_suppliers', id),
        this.categorias(ej, 'integros_promociones_categories_suppliers', id),
        this.filas(
          ej,
          sql`SELECT pp.rowid, pp.fk_product, pp.descuento, pp.cantidad_compra, pp.cantidad_regalo,
                     pp.cantidad_maxima_regalo, pp.regalo_activo, pr.ref, pr.label,
                     rg.ref AS ref_regalo
              FROM ${t('integros_promociones_products')} pp
              LEFT JOIN ${t('product')} pr ON pr.rowid = pp.fk_product
              LEFT JOIN ${t('product')} rg ON rg.rowid = pp.fk_producto_regalo
              WHERE pp.fk_prom = ${id} ORDER BY pp.rowid`,
        ),
        this.filas(
          ej,
          sql`SELECT r.fk_pp, r.cantidad_regalo, p.ref
              FROM ${t('integros_promociones_products_regalos')} r
              INNER JOIN ${t('integros_promociones_products')} pp ON pp.rowid = r.fk_pp
              INNER JOIN ${t('product')} p ON p.rowid = r.fk_product
              WHERE pp.fk_prom = ${id}`,
        ),
      ]);
    const regalosDe = new Map<number, Array<{ ref: string; cantidad: string | null }>>();
    for (const r of regalos) {
      const lista = regalosDe.get(Number(r.fk_pp)) ?? [];
      lista.push({ ref: texto(r.ref) ?? '', cantidad: texto(r.cantidad_regalo) });
      regalosDe.set(Number(r.fk_pp), lista);
    }
    return {
      promo,
      almacenes: almacenes.map((a) => texto(a.ref) ?? ''),
      clientes,
      categoriasClientes: catClientes,
      proveedores,
      categoriasProveedores: catProveedores,
      productos: productos.map((o) => ({
        idProducto: Number(o.fk_product),
        ref: texto(o.ref) ?? '',
        nombre: texto(o.label) ?? '',
        descuento: texto(o.descuento),
        cantidadCompra: texto(o.cantidad_compra),
        cantidadRegalo: texto(o.cantidad_regalo),
        cantidadMaximaRegalo: texto(o.cantidad_maxima_regalo),
        regaloActivo: texto(o.regalo_activo),
        refRegalo: texto(o.ref_regalo),
        regalos: regalosDe.get(Number(o.rowid)) ?? [],
      })),
    };
  }

  private async terceros(ej: LegacyEjecutor, tabla: string, id: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT s.rowid, s.nom, s.siren FROM ${t(tabla)} x
          INNER JOIN ${t('societe')} s ON s.rowid = x.fk_soc WHERE x.fk_prom = ${id}
          ORDER BY x.rowid`,
    );
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: texto(f.nom) ?? '',
      documento: texto(f.siren),
    }));
  }

  private async categorias(ej: LegacyEjecutor, tabla: string, id: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT c.rowid, c.label FROM ${t(tabla)} x
          INNER JOIN ${t('categorie')} c ON c.rowid = x.fk_category WHERE x.fk_prom = ${id}
          ORDER BY x.rowid`,
    );
    return filas.map((f) => ({ id: Number(f.rowid), nombre: texto(f.label) ?? '' }));
  }

  /** integrosAuditoriaAgregar (sin evento de agenda: integros no lo crea para promociones). */
  async registrar(
    tx: LegacyEjecutor,
    a: { id: number; card: string; idUsuario: number; ahora: string; cambios: CambioAuditoria[] },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('promociones', ${a.card}, 'integros_promociones', ${a.id}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
