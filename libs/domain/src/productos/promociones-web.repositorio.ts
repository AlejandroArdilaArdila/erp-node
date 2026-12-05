import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );
const FECHA_HORA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** Estados de una promoción en la aplicación web. */
export const ESTADOS_PROMOCION = ['edicion', 'activa', 'suspendida', 'expirada'] as const;
export type EstadoPromocion = (typeof ESTADOS_PROMOCION)[number];

/**
 * Estado: el guardado (1 en edición, 2 activa, 3 suspendida, 4 expirada) y "expirada" también si
 * ya pasó la fecha final. Corrige integros: nadie guarda el 4 y una promoción vencida seguía
 * "Activa" (su filtro "Expirada" no encontraba nada). `ahora` es la hora local (MySQL está en UTC).
 */
function sqlEstado(ahora: string): string {
  if (!FECHA_HORA.test(ahora)) throw new Error('Hora inválida');
  return `(CASE WHEN p.status = 4 OR (p.status IN (1, 2, 3) AND p.date_end < '${ahora}') THEN 'expirada'
    WHEN p.status = 2 THEN 'activa' WHEN p.status = 3 THEN 'suspendida' ELSE 'edicion' END)`;
}

/** Columnas del listado (el estado depende de la hora: ver `camposPromocion`). */
export function camposPromocion(ahora: string) {
  return {
    id: { sql: 'p.rowid', tipo: 'numero' },
    codigo: { sql: 'p.code', tipo: 'texto' },
    descripcion: { sql: 'p.description', tipo: 'texto' },
    // 1 comercial, 2 siguiente unidad, 3 compra X lleva Y, 4 compra X lleva Y con descuento.
    tipo: { sql: 'p.discount_type', tipo: 'lista', valores: ['1', '2', '3', '4'] },
    prioridad: { sql: 'CAST(p.priority AS SIGNED)', tipo: 'numero' },
    inicio: { sql: 'p.date_start', tipo: 'fecha' },
    fin: { sql: 'p.date_end', tipo: 'fecha' },
    // 1 todos, 2 categorías de clientes, 3 clientes elegidos, 4 clientes con fidelización.
    clientes: { sql: 'p.applies_to', tipo: 'lista', valores: ['1', '2', '3', '4'] },
    // 1 todos, 2 categorías de proveedores, 3 proveedores elegidos.
    proveedores: { sql: 'p.selected_suppliers', tipo: 'lista', valores: ['1', '2', '3'] },
    productos: {
      sql: `(SELECT COUNT(*) FROM ${P}integros_promociones_products pp WHERE pp.fk_prom = p.rowid)`,
      tipo: 'numero',
    },
    estado: { sql: sqlEstado(ahora), tipo: 'lista', valores: ESTADOS_PROMOCION },
  } satisfies Record<string, CampoGrilla>;
}
/** Para validar la consulta (nombres y tipos; el SQL real se arma con la hora). */
export const CAMPOS_PROMOCION = camposPromocion('2000-01-01 00:00:00');
export type CampoPromocion = keyof typeof CAMPOS_PROMOCION;

export interface PromocionFila {
  id: number;
  codigo: string | null;
  descripcion: string | null;
  tipo: number;
  prioridad: number;
  /** 'Y-m-d H:i'. */
  inicio: string | null;
  fin: string | null;
  clientes: number;
  proveedores: number;
  /** Productos del paso 4 (los del paso 5, en la ficha). */
  productos: number;
  /** Productos del paso 5 (con descuento, tipo 4). */
  productosDescuento: number;
  estado: EstadoPromocion;
}

export interface FichaPromocion extends PromocionFila {
  /** 1 porcentaje, 2 en especie, 3 monto fijo, 4 monto variable (null: no aplica). */
  tipoDescuento: number | null;
  /** Textos decimales. */
  descuento: string | null;
  cantidadCompra: number | null;
  almacenes: number;
  valorMinimoCompra: string | null;
  cantidadMinimaProductos: number | null;
  cantidadMaximaProductos: number | null;
  soloPromocion: boolean;
  todosLosPrecios: boolean;
  nivelesPrecio: number[];
  descuentoNoSumaMinimo: boolean;
  validarCosto: boolean;
  descuentoConIva: boolean;
  mensajeTirilla: string | null;
}

export interface ElementoPromocion {
  id: number;
  nombre: string | null;
  documento?: string | null;
}

export interface ProductoPromocion {
  idProducto: number;
  ref: string | null;
  nombre: string | null;
  /** Precio de venta sin IVA y su IVA (textos decimales). */
  precio: string;
  iva: string;
  /** Último precio de proveedor neto de su descuento → costo → PMP. */
  costo: string;
  cantidadCompra: number | null;
  cantidadRegalo: number | null;
  /** Tope de unidades regaladas (siguiente unidad / compra X lleva Y); null = sin tope. */
  cantidadMaximaRegalo: number | null;
  /** Descuento propio del producto (monto variable). */
  descuento: string | null;
  regalos: Array<{
    idProducto: number;
    ref: string | null;
    nombre: string | null;
    cantidad: number;
  }>;
}

export interface ProductoDescuentoPromocion {
  idProducto: number;
  ref: string | null;
  nombre: string | null;
  precio: string;
  costo: string;
  /** 1 porcentaje, 2 valor. */
  tipoDescuento: number | null;
  descuento: string | null;
  cantidadMinima: string | null;
  cantidadMaxima: string | null;
  aplicaPack: boolean;
}

export interface CambioPromocionTercero {
  id: number;
  fecha: string | null;
  usuario: string | null;
  tipo: string;
  nombre: string | null;
  documento: string | null;
  accion: string;
  detalle: string | null;
}

export interface CambioPromocionProducto {
  id: number;
  fecha: string | null;
  usuario: string | null;
  ref: string | null;
  producto: string | null;
  accion: string;
  campo: string | null;
  antes: string | null;
  despues: string | null;
}

const COLUMNAS = sql.raw(`p.rowid AS id, p.code, p.description, p.discount_type, p.priority,
  DATE_FORMAT(p.date_start, '%Y-%m-%d %H:%i') AS inicio, DATE_FORMAT(p.date_end, '%Y-%m-%d %H:%i') AS fin,
  p.applies_to, p.selected_suppliers,
  (SELECT COUNT(*) FROM ${P}integros_promociones_products pp WHERE pp.fk_prom = p.rowid) AS productos,
  (SELECT COUNT(*) FROM ${P}integros_promociones_products_descuento pd WHERE pd.fk_prom = p.rowid) AS productos_descuento`);

function aFila(f: Fila): PromocionFila {
  return {
    id: n(f.id),
    codigo: texto(f.code),
    descripcion: texto(f.description),
    tipo: n(f.discount_type),
    prioridad: Number.parseInt(texto(f.priority) ?? '0', 10) || 0,
    inicio: texto(f.inicio),
    fin: texto(f.fin),
    clientes: n(f.applies_to),
    proveedores: n(f.selected_suppliers),
    productos: n(f.productos),
    productosDescuento: n(f.productos_descuento),
    estado: (texto(f.estado) ?? 'edicion') as EstadoPromocion,
  };
}

const usuarioSql = sql.raw(
  "CASE WHEN u.login IS NULL THEN NULL WHEN TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) = '' THEN u.login ELSE CONCAT(TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))), ' (', u.login, ')') END",
);

/**
 * Promociones de integros en consulta (aplicación web). Lee también los nombres de terceros,
 * categorías, almacenes, productos y usuarios para mostrarlos (como la pantalla de integros).
 */
@Injectable()
export class PromocionesWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoPromocion>,
    ahora: string,
  ): Promise<{ filas: PromocionFila[]; total: number }> {
    const campos = camposPromocion(ahora);
    const where = condicionesGrilla(campos, c.filtros);
    const estado = sql.raw(campos.estado.sql);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${t('integros_promociones')} p WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS}, ${estado} AS estado FROM ${t('integros_promociones')} p WHERE ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql`p.date_start DESC, p.date_end DESC, p.rowid DESC`, 'p.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async ficha(id: number, ahora: string): Promise<FichaPromocion | null> {
    const estado = sql.raw(sqlEstado(ahora));
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, ${estado} AS estado, p.discount_type_promotion,
                 CAST(p.discount AS DECIMAL(20,2)) AS discount, p.buy_quantity, p.applies_to_almacenes,
                 CAST(p.min_purchase_value AS DECIMAL(24,2)) AS min_purchase_value, p.min_product_qty,
                 p.max_product_qty, p.only_promotion, p.all_price_levels, p.price_levels,
                 p.discount_not_in_min, p.validate_cost, p.discount_with_tax, p.receipt_message,
                 EXISTS(SELECT 1 FROM ${t('integros_promociones_products_descuento')} pdx
                        WHERE pdx.fk_prom = p.rowid AND pdx.tipo_descuento = 2) AS con_valor
          FROM ${t('integros_promociones')} p WHERE p.rowid = ${id}`,
    );
    if (!f) return null;
    // getById de integros: tipo 4 sin tipo de descuento guardado → 3 (valor) si algún producto
    // del paso 5 tiene descuento en valor, si no 1 (porcentaje).
    const tipoDescuento =
      f.discount_type_promotion === null || f.discount_type_promotion === undefined
        ? n(f.discount_type) === 4
          ? n(f.con_valor)
            ? 3
            : 1
          : null
        : n(f.discount_type_promotion);
    const entero = (v: unknown) => (v === null || v === undefined ? null : n(v));
    return {
      ...aFila(f),
      tipoDescuento,
      descuento: texto(f.discount),
      cantidadCompra: entero(f.buy_quantity),
      almacenes: n(f.applies_to_almacenes) || 1,
      valorMinimoCompra: texto(f.min_purchase_value),
      cantidadMinimaProductos: entero(f.min_product_qty),
      cantidadMaximaProductos: entero(f.max_product_qty),
      soloPromocion: n(f.only_promotion) === 1,
      todosLosPrecios: n(f.all_price_levels) === 1,
      nivelesPrecio: (texto(f.price_levels) ?? '')
        .split(',')
        .map((x) => Number.parseInt(x, 10))
        .filter((x) => x > 0),
      descuentoNoSumaMinimo: n(f.discount_not_in_min) === 1,
      validarCosto: n(f.validate_cost) === 1,
      // Columna con valor por defecto 1 en integros (null = con IVA).
      descuentoConIva: f.discount_with_tax === null ? true : n(f.discount_with_tax) === 1,
      mensajeTirilla: texto(f.receipt_message),
    };
  }

  async almacenes(id: number): Promise<ElementoPromocion[]> {
    const filas = await this.filas(
      sql`SELECT e.rowid, e.ref FROM ${t('integros_promociones_almacenes')} a
          JOIN ${t('entrepot')} e ON e.rowid = a.fk_entrepot
          WHERE a.fk_prom = ${id} ORDER BY e.ref`,
    );
    return filas.map((f) => ({ id: n(f.rowid), nombre: texto(f.ref) }));
  }

  /** Clientes o proveedores elegidos (pasos 2 y 3). */
  async terceros(id: number, cuales: 'clientes' | 'proveedores'): Promise<ElementoPromocion[]> {
    const tabla = t(
      cuales === 'clientes' ? 'integros_promociones_customers' : 'integros_promociones_suppliers',
    );
    const filas = await this.filas(
      sql`SELECT s.rowid, s.nom, s.siren FROM ${tabla} x
          JOIN ${t('societe')} s ON s.rowid = x.fk_soc
          WHERE x.fk_prom = ${id} ORDER BY s.nom, s.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nom),
      documento: texto(f.siren),
    }));
  }

  /** Categorías elegidas de clientes o de proveedores. */
  async categorias(id: number, cuales: 'clientes' | 'proveedores'): Promise<ElementoPromocion[]> {
    const tabla = t(
      cuales === 'clientes'
        ? 'integros_promociones_categories'
        : 'integros_promociones_categories_suppliers',
    );
    const filas = await this.filas(
      sql`SELECT c.rowid, c.label FROM ${tabla} x
          JOIN ${t('categorie')} c ON c.rowid = x.fk_category
          WHERE x.fk_prom = ${id} ORDER BY c.label, c.rowid`,
    );
    return filas.map((f) => ({ id: n(f.rowid), nombre: texto(f.label) }));
  }

  /** Costo de referencia (como la exportación de integros): último precio de proveedor neto. */
  private costo(columna: string): SQL {
    return sql.raw(`CAST(COALESCE(
      NULLIF((SELECT pfpc.unitprice * (1 - COALESCE(pfpc.remise_percent, 0) / 100)
                FROM ${P}product_fournisseur_price pfpc WHERE pfpc.fk_product = ${columna}
               ORDER BY pfpc.tms DESC, pfpc.rowid DESC LIMIT 1), 0),
      NULLIF(pr.cost_price, 0), NULLIF(pr.pmp, 0), 0) AS DECIMAL(24,2))`);
  }

  /** Productos del paso 4, con sus regalos (compra X lleva Y). */
  async productos(id: number): Promise<ProductoPromocion[]> {
    const filas = await this.filas(
      sql`SELECT pp.rowid AS pp, pp.fk_product, pr.ref, pr.label, CAST(pr.price AS DECIMAL(24,2)) AS price,
                 CAST(pr.tva_tx AS DECIMAL(6,3)) AS tva_tx, ${this.costo('pp.fk_product')} AS costo,
                 pp.cantidad_compra, pp.cantidad_regalo, pp.cantidad_maxima_regalo,
                 CAST(pp.descuento AS DECIMAL(20,2)) AS descuento
          FROM ${t('integros_promociones_products')} pp
          JOIN ${t('product')} pr ON pr.rowid = pp.fk_product
          WHERE pp.fk_prom = ${id} ORDER BY pr.ref, pp.rowid`,
    );
    const ids = filas.map((f) => n(f.pp));
    const regalos =
      ids.length === 0
        ? []
        : await this.filas(
            sql`SELECT r.fk_pp, r.fk_product, pr.ref, pr.label, r.cantidad_regalo
                FROM ${t('integros_promociones_products_regalos')} r
                JOIN ${t('product')} pr ON pr.rowid = r.fk_product
                WHERE r.fk_pp IN (${lista(ids)}) ORDER BY pr.label, r.rowid`,
          );
    const entero = (v: unknown) => (v === null || v === undefined ? null : n(v));
    return filas.map((f) => ({
      idProducto: n(f.fk_product),
      ref: texto(f.ref),
      nombre: texto(f.label),
      precio: texto(f.price) ?? '0',
      iva: texto(f.tva_tx) ?? '0',
      costo: texto(f.costo) ?? '0',
      cantidadCompra: entero(f.cantidad_compra),
      cantidadRegalo: entero(f.cantidad_regalo),
      cantidadMaximaRegalo: entero(f.cantidad_maxima_regalo),
      descuento: texto(f.descuento),
      regalos: regalos
        .filter((r) => n(r.fk_pp) === n(f.pp))
        .map((r) => ({
          idProducto: n(r.fk_product),
          ref: texto(r.ref),
          nombre: texto(r.label),
          cantidad: n(r.cantidad_regalo) || 1,
        })),
    }));
  }

  /** Productos del paso 5 (compra X lleva Y con descuento). */
  async productosDescuento(id: number): Promise<ProductoDescuentoPromocion[]> {
    const filas = await this.filas(
      sql`SELECT pd.fk_product, pr.ref, pr.label, CAST(pr.price AS DECIMAL(24,2)) AS price,
                 ${this.costo('pd.fk_product')} AS costo, pd.tipo_descuento,
                 CAST(pd.descuento AS DECIMAL(24,2)) AS descuento,
                 CAST(pd.cantidad_minima AS DECIMAL(24,2)) AS cantidad_minima,
                 CAST(pd.cantidad_maxima AS DECIMAL(24,2)) AS cantidad_maxima, pd.aplica_pack
          FROM ${t('integros_promociones_products_descuento')} pd
          JOIN ${t('product')} pr ON pr.rowid = pd.fk_product
          WHERE pd.fk_prom = ${id} ORDER BY pr.ref, pd.rowid`,
    );
    return filas.map((f) => {
      const descuento = texto(f.descuento);
      const tiene = descuento !== null && Number(descuento) > 0;
      return {
        idProducto: n(f.fk_product),
        ref: texto(f.ref),
        nombre: texto(f.label),
        precio: texto(f.price) ?? '0',
        costo: texto(f.costo) ?? '0',
        tipoDescuento: tiene ? n(f.tipo_descuento) : null,
        descuento: tiene ? descuento : null,
        cantidadMinima: texto(f.cantidad_minima),
        cantidadMaxima: texto(f.cantidad_maxima),
        aplicaPack: n(f.aplica_pack) === 1,
      };
    });
  }

  /** Productos (pasos 4 y 5) de varias promociones: para contar compradores en el listado. */
  async productosDe(ids: number[]): Promise<Map<number, number[]>> {
    const r = new Map<number, number[]>();
    if (ids.length === 0) return r;
    const filas = await this.filas(
      sql`SELECT fk_prom, fk_product FROM ${t('integros_promociones_products')} WHERE fk_prom IN (${lista(ids)})
          UNION
          SELECT fk_prom, fk_product FROM ${t('integros_promociones_products_descuento')} WHERE fk_prom IN (${lista(ids)})`,
    );
    for (const f of filas) {
      const k = n(f.fk_prom);
      r.set(k, [...(r.get(k) ?? []), n(f.fk_product)]);
    }
    return r;
  }

  /** Fechas guardadas con segundos (la ventana de ventas). */
  async ventana(id: number): Promise<{ desde: string; hasta: string } | null> {
    const [f] = await this.filas(
      sql`SELECT DATE_FORMAT(date_start, '%Y-%m-%d %H:%i:%s') AS d, DATE_FORMAT(date_end, '%Y-%m-%d %H:%i:%s') AS h
          FROM ${t('integros_promociones')} WHERE rowid = ${id}`,
    );
    const desde = texto(f?.d);
    const hasta = texto(f?.h);
    return desde && hasta ? { desde, hasta } : null;
  }

  async ventanas(ids: number[]): Promise<Map<number, { desde: string; hasta: string }>> {
    const r = new Map<number, { desde: string; hasta: string }>();
    if (ids.length === 0) return r;
    const filas = await this.filas(
      sql`SELECT rowid, DATE_FORMAT(date_start, '%Y-%m-%d %H:%i:%s') AS d, DATE_FORMAT(date_end, '%Y-%m-%d %H:%i:%s') AS h
          FROM ${t('integros_promociones')} WHERE rowid IN (${lista(ids)})`,
    );
    for (const f of filas) {
      const desde = texto(f.d);
      const hasta = texto(f.h);
      if (desde && hasta) r.set(n(f.rowid), { desde, hasta });
    }
    return r;
  }

  /** Historial de la promoción (columna `auditoria`, JSON de integros). */
  async historial(id: number): Promise<string | null> {
    const [f] = await this.filas(
      sql`SELECT auditoria FROM ${t('integros_promociones')} WHERE rowid = ${id}`,
    );
    return texto(f?.auditoria);
  }

  async cambiosTerceros(id: number): Promise<CambioPromocionTercero[]> {
    const filas = await this.filas(
      sql`SELECT a.rowid, DATE_FORMAT(a.datec, '%Y-%m-%d %H:%i:%s') AS fecha, ${usuarioSql} AS usuario,
                 a.tipo, a.accion, a.detalle, s.siren,
                 CASE WHEN a.tipo IN ('Cliente', 'Proveedor') THEN s.nom
                      WHEN a.tipo LIKE 'Categor%' THEN c.label
                      WHEN a.tipo = 'Almacén' THEN e.ref END AS nombre
          FROM ${t('integros_promociones_terceros_audit')} a
          LEFT JOIN ${t('societe')} s ON s.rowid = a.fk_elemento AND a.tipo IN ('Cliente', 'Proveedor')
          LEFT JOIN ${t('categorie')} c ON c.rowid = a.fk_elemento AND a.tipo LIKE 'Categor%'
          LEFT JOIN ${t('entrepot')} e ON e.rowid = a.fk_elemento AND a.tipo = 'Almacén'
          LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user
          WHERE a.fk_prom = ${id} ORDER BY a.rowid DESC LIMIT 1000`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      fecha: texto(f.fecha),
      usuario: texto(f.usuario),
      tipo: texto(f.tipo) ?? '',
      nombre: texto(f.nombre),
      documento: texto(f.siren),
      accion: texto(f.accion) ?? '',
      detalle: texto(f.detalle),
    }));
  }

  async cambiosProductos(id: number): Promise<CambioPromocionProducto[]> {
    const filas = await this.filas(
      sql`SELECT a.rowid, DATE_FORMAT(a.datec, '%Y-%m-%d %H:%i:%s') AS fecha, ${usuarioSql} AS usuario,
                 pr.ref, pr.label, a.accion, a.campo, a.valor_anterior, a.valor_nuevo
          FROM ${t('integros_promociones_products_audit')} a
          LEFT JOIN ${t('product')} pr ON pr.rowid = a.fk_product
          LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user
          WHERE a.fk_prom = ${id} ORDER BY a.rowid DESC LIMIT 1000`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      fecha: texto(f.fecha),
      usuario: texto(f.usuario),
      ref: texto(f.ref),
      producto: texto(f.label),
      accion: texto(f.accion) ?? '',
      campo: texto(f.campo),
      antes: texto(f.valor_anterior),
      despues: texto(f.valor_nuevo),
    }));
  }
}
