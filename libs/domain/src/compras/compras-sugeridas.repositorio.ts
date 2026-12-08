import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  ordenGrilla,
  PREFIJO_LEGADO,
  sqlCodigosBarras,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  ids.length
    ? sql.join(
        ids.map((x) => sql`${x}`),
        sql`, `,
      )
    : sql`0`;

/** Fuentes del precio de compra (INTEGROS_COMPRAS_SUGERIDAS_PRECIO). */
export const FUENTES_PRECIO_COMPRA = [
  'pmp',
  'ultima_factura',
  'ultimo_proveedor',
  'mejor_proveedor',
  'costo',
] as const;
export type FuentePrecioCompra = (typeof FUENTES_PRECIO_COMPRA)[number];

/** Columnas de cada fuente (alias de la proyección): neto, base, % descuento, especiales. */
const COLUMNAS_FUENTE: Record<
  FuentePrecioCompra,
  { neto: string; base: string; descuento: string; especiales: string }
> = {
  pmp: { neto: 'p.pmp', base: 'p.pmp', descuento: '0', especiales: '0' },
  ultima_factura: {
    neto: 'uf.precio',
    base: 'uf.precio_base',
    descuento: 'uf.remise',
    especiales: 'uf.especiales',
  },
  ultimo_proveedor: {
    neto: 'ult.price',
    base: 'ult.price_base',
    descuento: 'ult.remise',
    especiales: 'ult.especiales',
  },
  mejor_proveedor: {
    neto: 'mej.price',
    base: 'mej.price_base',
    descuento: 'mej.remise',
    especiales: 'mej.especiales',
  },
  costo: {
    neto: 'p.cost_price',
    base: 'p.cost_price',
    descuento: '0',
    especiales: 'pe_c.especiales',
  },
};

/** Factor de cada fórmula de proveedor (llx_informes_proveedor_formula) sobre el promedio mensual. */
const FACTOR_FORMULA = `CASE ipf.formula WHEN 'x30' THEN 1.0 WHEN 'x1.5' THEN 1.5
  WHEN '/4x3' THEN 0.75 WHEN '/4x2.5' THEN 0.625 ELSE 1.0 END`;

/**
 * Período del análisis. Fijo: la ventana de días hasta ahora, dividida en `divisor` períodos, con
 * la mitad reciente para la tendencia (las vistas view_product_projection_* de integros). Rango: de
 * `inicio` a `fin` incluido, en unidades de `unidad` días.
 */
export type PeriodoProyeccion =
  | {
      tipo: 'fijo';
      ventana: number;
      divisor: number;
      reciente: number;
      critico: number;
      alerta: number;
    }
  | {
      tipo: 'rango';
      inicio: string;
      /** Día siguiente al último del rango ('Y-m-d'). */
      finExclusivo: string;
      /** Días del rango (incluido el último). */
      dias: number;
      unidad: number;
      critico: number;
      alerta: number;
    };

/** Columnas de impuestos especiales que existen en cada tabla de extrafields. */
export interface ColumnasImpuestos {
  /** product_fournisseur_price_extrafields. */
  proveedor: string[];
  /** facture_fourn_det_extrafields (impuesto_consumo y flete_linea incluidos). */
  factura: string[];
  /** product_extrafields: solo los que tienen su columna <campo>_estado. */
  ficha: string[];
}

/** Una rama del cálculo: todos los almacenes (null) o un almacén con sus bodegas. */
export interface RamaProyeccion {
  idAlmacen: number;
  etiqueta: string | null;
  bodegas: number[] | null;
}

export interface ParametrosComprasSugeridas {
  entidad: number;
  ahora: string;
  periodo: PeriodoProyeccion;
  ramas: RamaProyeccion[];
  fuente: FuentePrecioCompra;
  /** La fuente se muestra con IVA. */
  conIva: boolean;
  tipoMargen: 'rentabilidad' | 'utilidad';
  impuestos: ColumnasImpuestos;
  /** Tablas opcionales de los módulos de integros que existen. */
  tablas: { preciosModulo: boolean; formulas: boolean; excluidos: boolean };
  ocultarDescodificados: boolean;
  categoriasProducto: number[];
  categoriasProveedor: number[];
  soloPendientes: boolean;
  /** Solo estos productos (la grilla de una orden de compra); null: todos. */
  idsProductos?: number[] | null;
}

export const URGENCIAS = ['quiebre', 'critico', 'alerta', 'ok', 'sin_historia'] as const;
export type Urgencia = (typeof URGENCIAS)[number];
export const TENDENCIAS = ['alza', 'baja', 'estable'] as const;
export type Tendencia = (typeof TENDENCIAS)[number];

const URGENCIA = `(CASE t.urgencia_orden WHEN 1 THEN 'quiebre' WHEN 2 THEN 'critico'
  WHEN 3 THEN 'alerta' WHEN 4 THEN 'ok' ELSE 'sin_historia' END)`;

/** Columnas de la grilla (sobre la tabla derivada t). */
export const CAMPOS_COMPRA_SUGERIDA = {
  urgencia: { sql: URGENCIA, tipo: 'lista', valores: URGENCIAS },
  ref: { sql: 't.codigo_producto', tipo: 'texto' },
  producto: { sql: 't.nombre_producto', tipo: 'texto' },
  codigoBarras: { sql: sqlCodigosBarras('t'), tipo: 'texto', ordenable: false },
  proveedor: { sql: 't.proveedor', tipo: 'texto' },
  idProveedor: { sql: 't.proveedor_id', tipo: 'numero' },
  refProveedor: { sql: 't.ref_fourn', tipo: 'texto' },
  almacen: { sql: 't.almacen_label', tipo: 'texto' },
  diasStock: { sql: 't.dias_stock', tipo: 'numero' },
  precioCompra: { sql: 't.precio_mostrado', tipo: 'numero' },
  iva: { sql: 't.iva', tipo: 'numero' },
  precioVenta: { sql: 't.precio_venta', tipo: 'numero' },
  margen: { sql: 't.margen', tipo: 'numero' },
  ventasTotales: { sql: 't.ventas_totales', tipo: 'numero' },
  promedioPeriodo: { sql: 't.promedio_periodo', tipo: 'numero' },
  promedioMensual: { sql: 't.promedio_mensual_periodo', tipo: 'numero' },
  stock: { sql: 't.stock_actual', tipo: 'numero' },
  stockSugerido: { sql: 't.stock_sugerido', tipo: 'numero' },
  stockDeseado: { sql: 't.stock_deseado', tipo: 'numero' },
  enCamino: { sql: 't.en_camino', tipo: 'numero' },
  sugerencia: { sql: 't.sugerencia', tipo: 'numero' },
  tendencia: {
    sql: "(CASE t.tendencia WHEN 'Alza' THEN 'alza' WHEN 'Baja' THEN 'baja' ELSE 'estable' END)",
    tipo: 'lista',
    valores: TENDENCIAS,
  },
  formula: { sql: 't.formula_tipo', tipo: 'texto' },
  ultimaVenta: { sql: 't.ultima_venta', tipo: 'fecha' },
  diasSinVenta: { sql: 't.dias_sin_venta', tipo: 'numero' },
  ultimoPrecio: { sql: 't.ultimo_precio', tipo: 'numero' },
  ultimoProveedor: { sql: 't.ultimo_proveedor', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoCompraSugerida = keyof typeof CAMPOS_COMPRA_SUGERIDA;

/** Parte de la sugerencia de una sede, cuando se eligen varias (una orden por sede). */
export interface RepartoSugerencia {
  idAlmacen: number;
  sugerencia: string;
  stock: string;
  enCamino: string;
  consumoMensual: string;
}

export interface FilaCompraSugerida {
  /** Producto. */
  id: number;
  ref: string;
  producto: string | null;
  /** Códigos de barras del producto, separados por ", ". */
  codigoBarras: string | null;
  idProveedor: number | null;
  proveedor: string | null;
  refProveedor: string | null;
  /** Almacén del cálculo (0: todos, o varios sumados). */
  idAlmacen: number;
  almacen: string | null;
  /** Precio de compra de la fuente: neto sin IVA (el de la orden), base y % de descuento. */
  precioCompra: string;
  precioBase: string;
  descuento: string;
  /** Impuestos especiales por unidad (no van en el precio de la orden). */
  especiales: string;
  /** Lo que muestra la grilla: neto (+ IVA si la fuente es con IVA) + especiales, a 2 decimales. */
  precioMostrado: string;
  iva: string;
  precioVenta: string;
  margen: string | null;
  urgencia: Urgencia;
  diasStock: number | null;
  stock: string;
  ventasTotales: string;
  promedioPeriodo: string;
  promedioMensual: string;
  stockSugerido: string;
  stockDeseado: string;
  /** Pedido en órdenes abiertas (validadas a recibidas en parte) y aún no recibido. */
  enCamino: string;
  sugerencia: string;
  /**
   * Lo que se quiere tener: rotación mensual × factor de la fórmula del proveedor, o el stock
   * deseado (o el sugerido). sugerencia = máx(proyección − stock − en camino, 0).
   */
  proyeccion: string;
  tendencia: Tendencia;
  formula: string | null;
  ultimaVenta: string | null;
  diasSinVenta: number | null;
  ultimoPrecio: string;
  ultimoPrecioBase: string;
  ultimoPrecioDescuento: string;
  ultimoProveedor: string | null;
  reparto: RepartoSugerencia[] | null;
}

/** Consumo neto de un movimiento: + salida (venta), − reversión (anulación o devolución). */
const NETO_MOV = `(CASE WHEN value < 0 AND type_mouvement = 2 THEN ABS(value)
  WHEN value > 0 AND type_mouvement = 3 THEN -value ELSE 0 END)`;

/** Despachos de una orden de compra (los tipos de origen que usa Dolibarr). */
const DE_ORDEN = `(rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))`;

const suma = (alias: string, columnas: string[]) =>
  columnas.length ? `(${columnas.map((c) => `COALESCE(ABS(${alias}.${c}), 0)`).join(' + ')})` : '0';

/**
 * Compras sugeridas (custom/integros/class/api_compraspendientes.class.php): por producto, el
 * consumo neto de un período, la tendencia, el stock sugerido, los días de stock, la urgencia y la
 * cantidad a pedir. Es la misma fórmula de las vistas view_product_projection_* de integros, pero
 * en una consulta parametrizada (integros las recrea con DDL; aquí no se crea nada en la base).
 */
@Injectable()
export class ComprasSugeridasRepositorio {
  private columnasCache: Map<string, Set<string>> | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Constantes de la entidad leídas dentro de la transacción (la foto de la auditoría). */
  async constantesEntidad(
    tx: LegacyEjecutor,
    entidad: number,
    nombres: string[],
  ): Promise<Map<string, string>> {
    const [r] = await tx.execute(
      sql`SELECT name, value FROM ${t('const')} WHERE entity = ${entidad} AND name IN (${sql.join(
        nombres.map((x) => sql`${x}`),
        sql`, `,
      )})`,
    );
    return new Map(
      (r as unknown as Fila[]).map((f) => [
        typeof f.name === 'string' ? f.name : '',
        typeof f.value === 'string' ? f.value : '',
      ]),
    );
  }

  /**
   * integrosAuditoriaAgregar de compras_sugeridas_config (sin evento): pestaña precio
   * (#configuracion) o formulas (#formulas).
   */
  async auditoriaConfiguracion(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
      pestana?: 'configuracion' | 'formulas';
    },
  ): Promise<void> {
    const card = `/custom/integros/src/commande/comprasSugeridas.php#${a.pestana ?? 'configuracion'}`;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('compras_sugeridas_config', ${card},
        'compras_sugeridas_config', ${a.entidad}, NULL, ${a.idUsuario}, ${a.ahora},
        ${JSON.stringify(a.cambios)})`);
  }

  // ── Fórmulas de pedido por proveedor (informes_proveedor_formula) ──────────────────────

  /**
   * getFormulas: proveedores activos con precio de proveedor y su fórmula, por nombre, de la empresa
   * (corrige integros: no filtraba por empresa).
   */
  async proveedoresConFormula(entidad: number, q: string) {
    const r = await this.filas(sql`
      SELECT s.rowid AS id, s.nom AS nombre, s.code_fournisseur AS codigo, COALESCE(ipf.formula, '') AS formula,
             (SELECT COUNT(DISTINCT pfp.fk_product) FROM ${t('product_fournisseur_price')} pfp
               WHERE pfp.fk_soc = s.rowid) AS productos
      FROM ${t('societe')} s
      LEFT JOIN ${t('informes_proveedor_formula')} ipf ON ipf.fk_soc = s.rowid
      WHERE s.fournisseur = 1 AND s.entity = ${entidad}
        AND EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} p2 WHERE p2.fk_soc = s.rowid)
        ${q === '' ? sql`` : sql`AND (s.nom LIKE ${`%${q}%`} OR s.code_fournisseur LIKE ${`%${q}%`})`}
      ORDER BY s.nom
      LIMIT 1000`);
    return r.map((f) => ({
      id: Number(f.id),
      nombre: typeof f.nombre === 'string' ? f.nombre : '',
      codigo: typeof f.codigo === 'string' && f.codigo !== '' ? f.codigo : null,
      formula: typeof f.formula === 'string' ? f.formula : '',
      productos: Number(f.productos ?? 0),
    }));
  }

  /** Los proveedores de la empresa con su nombre y fórmula actual (bloqueados por id). */
  async proveedoresParaFormula(tx: LegacyEjecutor, ids: number[], entidad: number) {
    if (ids.length === 0) return [];
    const [r] = await tx.execute(sql`
      SELECT s.rowid AS id, s.nom AS nombre, s.fournisseur, COALESCE(ipf.formula, '') AS formula
      FROM ${t('societe')} s
      LEFT JOIN ${t('informes_proveedor_formula')} ipf ON ipf.fk_soc = s.rowid
      WHERE s.rowid IN (${sql.join(
        ids.map((x) => sql`${x}`),
        sql`, `,
      )}) AND s.entity = ${entidad}
      ORDER BY s.rowid FOR UPDATE`);
    return (r as unknown as Fila[]).map((f) => ({
      id: Number(f.id),
      nombre: typeof f.nombre === 'string' ? f.nombre : '',
      proveedor: Number(f.fournisseur) === 1,
      formula: typeof f.formula === 'string' ? f.formula : '',
    }));
  }

  /** saveFormula: '' la borra ("Sin configurar"); si no, la crea o la cambia. */
  async guardarFormula(tx: LegacyEjecutor, idProveedor: number, formula: string): Promise<void> {
    if (formula === '') {
      await tx.execute(
        sql`DELETE FROM ${t('informes_proveedor_formula')} WHERE fk_soc = ${idProveedor}`,
      );
      return;
    }
    await tx.execute(sql`
      INSERT INTO ${t('informes_proveedor_formula')} (fk_soc, formula) VALUES (${idProveedor}, ${formula})
      ON DUPLICATE KEY UPDATE formula = ${formula}`);
  }

  /**
   * Precio del proveedor elegido para la orden (crearOrdenDesdeComprasPendientes): el menor neto
   * de sus tarifas (con su descuento) y el mayor IVA, por producto. Solo tarifas con precio.
   */
  async tarifasProveedor(
    idProveedor: number,
    ids: number[],
    entidad: number,
  ): Promise<Map<number, { precio: string; iva: string }>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      sql`SELECT pf.fk_product,
                 CAST(MIN(pf.unitprice * (1 - COALESCE(pf.remise_percent, 0) / 100)) AS DECIMAL(24,8)) AS precio,
                 CAST(MAX(pf.tva_tx) AS DECIMAL(7,3)) AS iva
          FROM ${t('product_fournisseur_price')} pf
          WHERE pf.fk_soc = ${idProveedor} AND pf.unitprice > 0 AND pf.entity IN (0, ${entidad})
            AND pf.fk_product IN (${lista(ids)})
          GROUP BY pf.fk_product`,
    );
    return new Map(
      r.map((f) => [n(f.fk_product), { precio: texto(f.precio) ?? '0', iva: texto(f.iva) ?? '0' }]),
    );
  }

  /** Nombre del proveedor para el historial de órdenes. */
  async nombreProveedor(idProveedor: number): Promise<string | null> {
    const [f] = await this.filas(sql`SELECT nom FROM ${t('societe')} WHERE rowid = ${idProveedor}`);
    return texto(f?.nom);
  }

  /**
   * Fila del historial de órdenes creadas desde compras sugeridas
   * (llx_integros_compras_ordenes_historial, pestaña "Historial de órdenes" de integros), en la
   * misma transacción que la orden.
   */
  async registrarHistorial(
    tx: LegacyTx,
    d: {
      idUsuario: number;
      idProveedor: number;
      proveedor: string | null;
      idOrden: number;
      ref: string;
      idAlmacen: number | null;
      almacen: string | null;
      periodo: string;
      productos: number;
      entidad: number;
      /** Fecha y hora local 'Y-m-d H:i:s'. */
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_compras_ordenes_historial')}
        (tms, fk_user, fk_soc, nombre_proveedor, fk_order, order_ref, fk_almacen, almacen_label, periodo, total_productos, entity)
      VALUES (${d.ahora}, ${d.idUsuario}, ${d.idProveedor}, ${d.proveedor}, ${d.idOrden}, ${d.ref}, ${d.idAlmacen},
              ${d.almacen}, ${d.periodo}, ${d.productos}, ${d.entidad})`);
  }

  /** Columnas de las tablas opcionales (una vez por proceso; los módulos no cambian en caliente). */
  private async columnas(): Promise<Map<string, Set<string>>> {
    if (this.columnasCache) return this.columnasCache;
    const tablas = [
      'product_fournisseur_price_extrafields',
      'facture_fourn_det_extrafields',
      'product_extrafields',
      'integros_productos_precios',
      'informes_proveedor_formula',
      'informes_productos_servicios_excluidos',
    ].map((x) => `${P}${x}`);
    const r = await this.filas(
      sql`SELECT table_name AS tabla, column_name AS columna FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name IN (${sql.join(
            tablas.map((x) => sql`${x}`),
            sql`, `,
          )})`,
    );
    const mapa = new Map<string, Set<string>>();
    for (const f of r) {
      const tabla = (texto(f.tabla) ?? texto(f.TABLE_NAME) ?? '').slice(P.length);
      const columna = texto(f.columna) ?? texto(f.COLUMN_NAME) ?? '';
      if (!mapa.has(tabla)) mapa.set(tabla, new Set());
      mapa.get(tabla)!.add(columna);
    }
    this.columnasCache = mapa;
    return mapa;
  }

  /** Impuestos especiales y tablas opcionales que hay en esta base (integrosColumnasTabla). */
  async estructura(): Promise<{
    impuestos: ColumnasImpuestos;
    tablas: ParametrosComprasSugeridas['tablas'];
  }> {
    const c = await this.columnas();
    const de = (tabla: string, campos: string[]) => {
      const existen = c.get(tabla) ?? new Set<string>();
      return campos.filter((x) => existen.has(x));
    };
    const base = ['icui', 'ibua', 'icl', 'adv'];
    const ficha = c.get('product_extrafields') ?? new Set<string>();
    return {
      impuestos: {
        proveedor: de('product_fournisseur_price_extrafields', [
          ...base,
          'al_consumo',
          'otros_impuestos',
        ]),
        factura: de('facture_fourn_det_extrafields', [
          ...base,
          'impuesto_consumo',
          'otros_impuestos',
          'flete_linea',
        ]),
        ficha: [...base, 'al_consumo', 'otros_impuestos'].filter(
          (x) => ficha.has(x) && ficha.has(`${x}_estado`),
        ),
      },
      tablas: {
        preciosModulo: c.has('integros_productos_precios'),
        formulas: c.has('informes_proveedor_formula'),
        excluidos: c.has('informes_productos_servicios_excluidos'),
      },
    };
  }

  /** Categorías de productos (0) o de proveedores (1) de la empresa, con su ruta. */
  async categorias(
    entidad: number,
    tipo: 0 | 1,
  ): Promise<Array<{ id: number; nombre: string; idPadre: number }>> {
    const r = await this.filas(
      sql`SELECT rowid, label, fk_parent FROM ${t('categorie')}
          WHERE type = ${tipo} AND entity IN (0, ${entidad}) ORDER BY label`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.label) ?? '',
      idPadre: n(f.fk_parent),
    }));
  }

  /** La proyección de una rama (_buildProjectionSelectSql / _buildProductionViewSql). */
  private proyeccion(p: ParametrosComprasSugeridas, rama: RamaProyeccion): SQL {
    const per = p.periodo;
    const ahora = sql`CAST(${p.ahora} AS DATETIME)`;
    const bodegas = rama.bodegas;
    const enBodegas = (col: string) =>
      bodegas === null ? sql`` : sql` AND ${sql.raw(col)} IN (${lista(bodegas)})`;
    const neto = sql.raw(NETO_MOV);

    // Consumo: totales de la ventana, de la mitad reciente, de la anterior y del mes (fórmulas).
    let consumo: SQL;
    let divisor: SQL;
    let divisorMes: SQL;
    let diasVentana: SQL;
    if (per.tipo === 'fijo') {
      const desde = sql`DATE_SUB(${ahora}, INTERVAL ${sql.raw(String(per.ventana))} DAY)`;
      const reciente = sql`DATE_SUB(${ahora}, INTERVAL ${sql.raw(String(per.reciente))} DAY)`;
      // La base de las fórmulas siempre es el mes (ventana de 90 días en 3 períodos).
      const mes = sql`DATE_SUB(${ahora}, INTERVAL 90 DAY)`;
      const minimo = sql`DATE_SUB(${ahora}, INTERVAL ${sql.raw(String(Math.max(per.ventana, 90)))} DAY)`;
      consumo = sql`SELECT fk_product,
            GREATEST(0, SUM(CASE WHEN datem >= ${desde} THEN ${neto} ELSE 0 END)) AS total_ventana,
            GREATEST(0, SUM(CASE WHEN datem >= ${reciente} THEN ${neto} ELSE 0 END)) AS total_rec,
            GREATEST(0, SUM(CASE WHEN datem >= ${desde} AND datem < ${reciente} THEN ${neto} ELSE 0 END)) AS total_ant,
            GREATEST(0, SUM(CASE WHEN datem >= ${mes} THEN ${neto} ELSE 0 END)) AS total_mes,
            MAX(CASE WHEN value < 0 AND type_mouvement = 2 AND datem >= ${desde} THEN datem ELSE NULL END) AS ultima_venta
          FROM ${t('stock_mouvement')}
          WHERE origintype IN ('commande', 'facture')
            AND ((value < 0 AND type_mouvement = 2) OR (value > 0 AND type_mouvement = 3))
            AND datem >= ${minimo}${enBodegas('fk_entrepot')}
          GROUP BY fk_product`;
      divisor = sql.raw(String(per.divisor));
      divisorMes = sql.raw('3');
      diasVentana = sql.raw(String(per.ventana));
    } else {
      // Corrige integros: su rango era `datem BETWEEN inicio AND fin` y dejaba por fuera el último
      // día (fin a las 00:00:00); aquí va hasta el final de `fin` y los días lo cuentan.
      const inicio = sql`CAST(${per.inicio} AS DATE)`;
      const fin = sql`CAST(${per.finExclusivo} AS DATE)`;
      const medio = sql`DATE_ADD(${inicio}, INTERVAL ${sql.raw(String(Math.floor(per.dias / 2)))} DAY)`;
      consumo = sql`SELECT fk_product,
            GREATEST(0, SUM(${neto})) AS total_ventana,
            GREATEST(0, SUM(CASE WHEN datem >= ${medio} THEN ${neto} ELSE 0 END)) AS total_rec,
            GREATEST(0, SUM(CASE WHEN datem < ${medio} THEN ${neto} ELSE 0 END)) AS total_ant,
            GREATEST(0, SUM(${neto})) AS total_mes,
            MAX(CASE WHEN value < 0 AND type_mouvement = 2 THEN datem ELSE NULL END) AS ultima_venta
          FROM ${t('stock_mouvement')}
          WHERE origintype IN ('commande', 'facture')
            AND ((value < 0 AND type_mouvement = 2) OR (value > 0 AND type_mouvement = 3))
            AND datem >= ${inicio} AND datem < ${fin}${enBodegas('fk_entrepot')}
          GROUP BY fk_product`;
      const dias = String(per.dias);
      divisor = sql.raw(`GREATEST(1, ${dias} / ${per.unidad})`);
      divisorMes = sql.raw(`GREATEST(1, ${dias} / 30)`);
      diasVentana = sql.raw(`GREATEST(1, ${dias})`);
    }

    const total = 'COALESCE(cons.total_ventana, 0)';
    const stock = 'COALESCE(stk.stock_actual, 0)';
    const alza = 'COALESCE(cons.total_rec, 0) > COALESCE(cons.total_ant, 1) * 1.10';
    const baja = 'COALESCE(cons.total_rec, 0) < COALESCE(cons.total_ant, 1) * 0.90';
    const dias = sql`ROUND(${sql.raw(stock)} / (${sql.raw(total)} / ${diasVentana}), 0)`;
    const urgenciaOrden = sql`(CASE
        WHEN ${sql.raw(stock)} <= 0 AND ${sql.raw(total)} > 0 THEN 1
        WHEN ${sql.raw(total)} > 0 AND ${dias} < ${sql.raw(String(per.critico))} THEN 2
        WHEN ${sql.raw(total)} > 0 AND ${dias} < ${sql.raw(String(per.alerta))} THEN 3
        WHEN ${sql.raw(total)} = 0 THEN 5
        ELSE 4 END)`;

    const f = COLUMNAS_FUENTE[p.fuente];
    const costo = `NULLIF(${f.neto}, 0) + COALESCE(${f.especiales}, 0)`;
    const venta = 'NULLIF(p.price, 0)';
    const div = p.tipoMargen === 'rentabilidad' ? venta : costo;
    const margenCalculado = `ROUND(((${venta}) - (${costo})) / NULLIF(${div}, 0) * 100, 2)`;
    const margen = p.tablas.preciosModulo
      ? `COALESCE(${margenCalculado}, NULLIF(ipp.margen, 0))`
      : margenCalculado;
    const hay = `COALESCE(${f.neto}, 0) > 0`;
    const precio = `COALESCE(NULLIF(${f.neto}, 0), 0)`;
    const especiales = `CASE WHEN ${hay} THEN COALESCE(${f.especiales}, 0) ELSE 0 END`;
    const mostrado = `ROUND(${precio} * ${p.conIva ? '(1 + COALESCE(p.tva_tx, 0) / 100)' : '1'} + ${especiales}, 2)`;

    const netoProveedor = (a: string) =>
      `(${a}.unitprice * (1 - COALESCE(${a}.remise_percent, 0) / 100))`;
    const impProveedor = suma('pfe', p.impuestos.proveedor);
    // Corrige integros: con dos precios iguales (o del mismo día) tomaba cualquiera y mezclaba
    // los impuestos de ambos; aquí uno solo, el de menor id.
    const mejor = sql.raw(`SELECT x.* FROM (
        SELECT pfp.fk_product, pfp.fk_soc, ${netoProveedor('pfp')} AS price, pfp.unitprice AS price_base,
               COALESCE(pfp.remise_percent, 0) AS remise, pfp.ref_fourn, ${impProveedor} AS especiales,
               ROW_NUMBER() OVER (PARTITION BY pfp.fk_product ORDER BY ${netoProveedor('pfp')}, pfp.rowid) AS fila
        FROM ${P}product_fournisseur_price pfp
        LEFT JOIN ${P}product_fournisseur_price_extrafields pfe ON pfe.fk_object = pfp.rowid
        WHERE pfp.unitprice > 0 AND pfp.entity IN (0, ${p.entidad})) x WHERE x.fila = 1`);
    const ultimo = sql.raw(`SELECT x.* FROM (
        SELECT pfp.fk_product, pfp.fk_soc, ${netoProveedor('pfp')} AS price, pfp.unitprice AS price_base,
               COALESCE(pfp.remise_percent, 0) AS remise, ${impProveedor} AS especiales,
               ROW_NUMBER() OVER (PARTITION BY pfp.fk_product ORDER BY pfp.datec DESC, pfp.rowid DESC) AS fila
        FROM ${P}product_fournisseur_price pfp
        LEFT JOIN ${P}product_fournisseur_price_extrafields pfe ON pfe.fk_object = pfp.rowid
        WHERE pfp.datec IS NOT NULL AND pfp.entity IN (0, ${p.entidad})) x WHERE x.fila = 1`);

    // Solo se une lo que usa la fuente elegida (las demás fuentes no se muestran).
    const joinFactura =
      p.fuente === 'ultima_factura'
        ? sql.raw(`LEFT JOIN (
            SELECT fd.fk_product, fd.total_ht / fd.qty AS precio, fd.pu_ht AS precio_base,
                   CASE WHEN COALESCE(fd.remise_percent, 0) > 0 THEN fd.remise_percent
                        WHEN fd.pu_ht > 0 AND fd.total_ht / fd.qty < fd.pu_ht
                          THEN ROUND((1 - fd.total_ht / fd.qty / fd.pu_ht) * 100, 4)
                        ELSE 0 END AS remise,
                   ${suma('fde', p.impuestos.factura)} / fd.qty AS especiales
            FROM ${P}facture_fourn_det fd
            LEFT JOIN ${P}facture_fourn_det_extrafields fde ON fde.fk_object = fd.rowid
            INNER JOIN (
              SELECT fd2.fk_product, MAX(fd2.rowid) AS ultimo
              FROM ${P}facture_fourn_det fd2
              INNER JOIN ${P}facture_fourn f2 ON f2.rowid = fd2.fk_facture_fourn
              WHERE f2.fk_statut > 0 AND f2.type = 0 AND f2.entity IN (0, ${p.entidad})
                AND fd2.qty > 0 AND fd2.total_ht > 0 AND fd2.fk_product > 0
              GROUP BY fd2.fk_product
            ) ufu ON ufu.ultimo = fd.rowid
          ) uf ON uf.fk_product = p.rowid`)
        : sql``;
    const impFicha = p.impuestos.ficha.length
      ? p.impuestos.ficha
          .map((c) => `IF(COALESCE(pe.${c}_estado, 0) = 1, COALESCE(ABS(pe.${c}), 0), 0)`)
          .join(' + ')
      : '0';
    const joinFicha =
      p.fuente === 'costo'
        ? sql.raw(`LEFT JOIN (SELECT pe.fk_object, (${impFicha}) AS especiales
            FROM ${P}product_extrafields pe) pe_c ON pe_c.fk_object = p.rowid`)
        : sql``;
    const joinMargen = p.tablas.preciosModulo
      ? sql.raw(`LEFT JOIN (
          SELECT ipp_i.id_producto, ipp_i.margen FROM ${P}integros_productos_precios ipp_i
          INNER JOIN (
            SELECT id_producto, MAX(rowid) AS max_rid FROM ${P}integros_productos_precios
            WHERE price_level IN (0, 1) OR price_level IS NULL GROUP BY id_producto
          ) ipp_lat ON ipp_i.id_producto = ipp_lat.id_producto AND ipp_i.rowid = ipp_lat.max_rid
        ) ipp ON ipp.id_producto = p.rowid`)
      : sql``;

    // Corrige integros: no restaba lo ya pedido. En camino = lo pedido en órdenes validadas,
    // aprobadas, pedidas o recibidas en parte que aún no llega (por línea, sin negativos). Con
    // almacén, las órdenes de ese almacén.
    const caminoAlmacen =
      bodegas === null
        ? sql``
        : sql` AND EXISTS (SELECT 1 FROM ${t('commande_fournisseur_extrafields')} oe
              WHERE oe.fk_object = o.rowid AND oe.fk_almacen_compra IN (${lista(bodegas)}))`;
    const camino = sql`SELECT d.fk_product, SUM(GREATEST(0, d.qty - COALESCE((
          SELECT SUM(rb.qty) FROM ${t('receptiondet_batch')} rb
          WHERE rb.fk_elementdet = d.rowid AND rb.fk_element = o.rowid AND ${sql.raw(DE_ORDEN)}), 0))) AS en_camino
        FROM ${t('commande_fournisseurdet')} d
        INNER JOIN ${t('commande_fournisseur')} o ON o.rowid = d.fk_commande
        WHERE o.fk_statut IN (1, 2, 3, 4) AND o.entity IN (0, ${p.entidad})
          AND d.product_type = 0 AND d.fk_product > 0${caminoAlmacen}
        GROUP BY d.fk_product`;

    const stockWhere = bodegas === null ? sql`` : sql` WHERE fk_entrepot IN (${lista(bodegas)})`;
    const tendencia = `CASE WHEN ${alza} THEN 'Alza' WHEN ${baja} THEN 'Baja' ELSE 'Estable' END`;
    const factor = `CASE WHEN ${alza} THEN 1.30 WHEN ${baja} THEN 1.05 ELSE 1.15 END`;

    return sql`SELECT p.rowid, p.ref AS codigo_producto, p.label AS nombre_producto,
          mej.fk_soc AS proveedor_id, s.nom AS proveedor, mej.ref_fourn,
          ${sql.raw(String(rama.idAlmacen))} AS id_almacen, ${rama.etiqueta} AS almacen_label,
          ${sql.raw(precio)} AS precio_compra,
          ${sql.raw(`CASE WHEN ${hay} THEN COALESCE(${f.base}, 0) ELSE 0 END`)} AS precio_base,
          ${sql.raw(`CASE WHEN ${hay} THEN COALESCE(${f.descuento}, 0) ELSE 0 END`)} AS precio_descuento,
          ${sql.raw(especiales)} AS precio_especiales,
          ${sql.raw(mostrado)} AS precio_mostrado,
          COALESCE(p.tva_tx, 0) AS iva,
          p.price_ttc AS precio_venta,
          ${sql.raw(margen)} AS margen,
          ${sql.raw(stock)} AS stock_actual,
          ${sql.raw(total)} AS total_ventas,
          ROUND(${sql.raw(total)} / ${divisor}, 1) AS promedio_ventas,
          ROUND(COALESCE(cons.total_mes, 0) / ${divisorMes}, 1) AS promedio_mensual,
          ${sql.raw(tendencia)} AS tendencia,
          CEIL((${sql.raw(total)} / ${divisor}) * ${sql.raw(factor)}) AS stock_sugerido,
          CASE WHEN ${sql.raw(total)} > 0 THEN ${dias} ELSE NULL END AS dias_stock,
          ${urgenciaOrden} AS urgencia_orden,
          cons.ultima_venta,
          DATEDIFF(${ahora}, cons.ultima_venta) AS dias_sin_venta,
          COALESCE(p.desiredstock, 0) AS stock_deseado,
          COALESCE(camino.en_camino, 0) AS en_camino,
          COALESCE(ult.price, 0) AS ultimo_precio,
          COALESCE(ult.price_base, 0) AS ultimo_precio_base,
          COALESCE(ult.remise, 0) AS ultimo_precio_descuento,
          s_ult.nom AS ultimo_proveedor
        FROM ${t('product')} p
        ${joinMargen}
        LEFT JOIN (SELECT fk_product, SUM(reel) AS stock_actual FROM ${t('product_stock')}${stockWhere}
          GROUP BY fk_product) stk ON stk.fk_product = p.rowid
        LEFT JOIN (${mejor}) mej ON mej.fk_product = p.rowid
        LEFT JOIN ${t('societe')} s ON s.rowid = mej.fk_soc
        LEFT JOIN (${ultimo}) ult ON ult.fk_product = p.rowid
        LEFT JOIN ${t('societe')} s_ult ON s_ult.rowid = ult.fk_soc
        ${joinFactura}
        ${joinFicha}
        LEFT JOIN (${consumo}) cons ON cons.fk_product = p.rowid
        LEFT JOIN (${camino}) camino ON camino.fk_product = p.rowid
        WHERE p.fk_product_type = 0 AND p.entity IN (0, ${p.entidad})`;
  }

  /** Filas con fórmula y sugerencia, y los filtros de la pantalla (_getComprasPendientesData). */
  private calculo(p: ParametrosComprasSugeridas): SQL {
    const ramas = sql.join(
      p.ramas.map((r) => sql`(${this.proyeccion(p, r)})`),
      sql` UNION ALL `,
    );
    const condiciones: SQL[] = [];
    if (p.categoriasProducto.length) {
      condiciones.push(sql`EXISTS (SELECT 1 FROM ${t('categorie_product')} cp
        WHERE cp.fk_product = v.rowid AND cp.fk_categorie IN (${lista(p.categoriasProducto)}))`);
    }
    if (p.categoriasProveedor.length) {
      // El proveedor del producto está en la categoría (integros) o el producto mismo tiene esa
      // categoría de proveedor, su "línea" (extensión del ERP, llx_erp_categorie_proveedor_producto).
      condiciones.push(sql`(EXISTS (SELECT 1 FROM ${t('categorie_fournisseur')} cf
          WHERE cf.fk_soc = v.proveedor_id AND cf.fk_categorie IN (${lista(p.categoriasProveedor)}))
        OR EXISTS (SELECT 1 FROM ${t('erp_categorie_proveedor_producto')} cpp
          WHERE cpp.fk_product = v.rowid AND cpp.fk_categorie IN (${lista(p.categoriasProveedor)})))`);
    }
    if (p.idsProductos) {
      condiciones.push(
        p.idsProductos.length ? sql`v.rowid IN (${lista(p.idsProductos)})` : sql`FALSE`,
      );
    }
    if (p.tablas.excluidos) {
      condiciones.push(sql`NOT EXISTS (SELECT 1 FROM ${t('informes_productos_servicios_excluidos')} ex
        WHERE ex.fk_product = v.rowid)`);
    }
    if (p.ocultarDescodificados) {
      condiciones.push(sql`NOT EXISTS (SELECT 1 FROM ${t('product')} pd
        WHERE pd.rowid = v.rowid AND pd.tosell = 0 AND pd.tobuy = 0)`);
    }
    const consolidar = p.ramas.length > 1;
    if (p.soloPendientes && !consolidar) condiciones.push(sql`v.urgencia_orden IN (1, 2, 3)`);
    const where = condiciones.length ? sql`WHERE ${sql.join(condiciones, sql` AND `)}` : sql``;

    const formula = p.tablas.formulas ? 'ipf.formula' : 'NULL';
    const joinFormula = p.tablas.formulas
      ? sql`LEFT JOIN ${t('informes_proveedor_formula')} ipf ON ipf.fk_soc = v.proveedor_id`
      : sql``;
    const base = `CASE WHEN ${formula} IS NOT NULL AND v.promedio_mensual > 0
        THEN CEIL(v.promedio_mensual * ${p.tablas.formulas ? FACTOR_FORMULA : '1.0'})
        ELSE IF(v.stock_deseado > 0, v.stock_deseado, v.stock_sugerido) END`;
    const interno = sql`SELECT v.*,
        COALESCE(${sql.raw(formula)}, '') AS formula_tipo,
        CEIL(v.promedio_mensual) AS promedio_mensual_periodo,
        GREATEST(${sql.raw(base)} - v.stock_actual - v.en_camino, 0) AS sugerencia,
        ${sql.raw(base)} AS proyeccion,
        CEIL(v.promedio_ventas) AS promedio_periodo,
        CEIL(v.total_ventas) AS ventas_totales
      FROM (${ramas}) v
      ${joinFormula}
      ${where}`;
    if (!consolidar) return interno;

    // Varias sedes: una fila por producto con la suma de todas. La sugerencia es la suma de lo
    // que necesita cada una (el sobrante de una no compensa el faltante de otra); la urgencia y
    // los días son los de la sede en peor estado; reparto lleva el detalle por sede.
    const etiquetas = p.ramas.map((r) => r.etiqueta ?? '').join(' + ');
    const consolidado = sql`SELECT s.rowid,
        MAX(s.codigo_producto) AS codigo_producto, MAX(s.nombre_producto) AS nombre_producto,
        MAX(s.proveedor_id) AS proveedor_id, MAX(s.proveedor) AS proveedor, MAX(s.ref_fourn) AS ref_fourn,
        0 AS id_almacen, ${etiquetas} AS almacen_label,
        MAX(s.precio_compra) AS precio_compra, MAX(s.precio_base) AS precio_base,
        MAX(s.precio_descuento) AS precio_descuento, MAX(s.precio_especiales) AS precio_especiales,
        MAX(s.precio_mostrado) AS precio_mostrado, MAX(s.iva) AS iva,
        MAX(s.precio_venta) AS precio_venta, MAX(s.margen) AS margen,
        SUM(s.stock_actual) AS stock_actual, SUM(s.ventas_totales) AS ventas_totales,
        SUM(s.promedio_periodo) AS promedio_periodo,
        SUM(s.promedio_mensual_periodo) AS promedio_mensual_periodo,
        SUBSTRING_INDEX(GROUP_CONCAT(s.tendencia ORDER BY s.promedio_periodo DESC SEPARATOR '|'), '|', 1) AS tendencia,
        SUM(s.stock_sugerido) AS stock_sugerido, MIN(s.dias_stock) AS dias_stock,
        MIN(s.urgencia_orden) AS urgencia_orden, MAX(s.ultima_venta) AS ultima_venta,
        MIN(s.dias_sin_venta) AS dias_sin_venta, MAX(s.stock_deseado) AS stock_deseado,
        SUM(s.en_camino) AS en_camino, SUM(s.sugerencia) AS sugerencia,
        SUM(s.proyeccion) AS proyeccion,
        MAX(s.formula_tipo) AS formula_tipo, MAX(s.ultimo_precio) AS ultimo_precio,
        MAX(s.ultimo_precio_base) AS ultimo_precio_base,
        MAX(s.ultimo_precio_descuento) AS ultimo_precio_descuento,
        MAX(s.ultimo_proveedor) AS ultimo_proveedor,
        GROUP_CONCAT(CONCAT(s.id_almacen, ':', s.sugerencia, ':', s.stock_actual, ':', s.en_camino, ':',
          COALESCE(s.promedio_mensual_periodo, 0)) ORDER BY s.id_almacen SEPARATOR ';') AS reparto
      FROM (${interno}) s GROUP BY s.rowid`;
    return p.soloPendientes
      ? sql`SELECT * FROM (${consolidado}) c WHERE c.urgencia_orden IN (1, 2, 3)`
      : consolidado;
  }

  async consultar(
    p: ParametrosComprasSugeridas,
    c: ConsultaGrilla<CampoCompraSugerida>,
  ): Promise<{ filas: FilaCompraSugerida[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_COMPRA_SUGERIDA, c.filtros);
    const orden = ordenGrilla(
      CAMPOS_COMPRA_SUGERIDA,
      c.orden,
      sql`t.urgencia_orden ASC, t.nombre_producto ASC, t.rowid`,
      't.rowid',
    );
    const decimales = (e: string) => `CAST(${e} AS CHAR)`;
    const r = await this.filas(
      sql`SELECT t.rowid, t.codigo_producto, t.nombre_producto,
            ${sql.raw(sqlCodigosBarras('t'))} AS codigos, t.proveedor_id, t.proveedor, t.ref_fourn,
            t.id_almacen, t.almacen_label,
            ${sql.raw(decimales('t.precio_compra'))} AS precio_compra,
            ${sql.raw(decimales('t.precio_base'))} AS precio_base,
            ${sql.raw(decimales('t.precio_descuento'))} AS precio_descuento,
            ${sql.raw(decimales('t.precio_especiales'))} AS precio_especiales,
            ${sql.raw(decimales('t.precio_mostrado'))} AS precio_mostrado,
            ${sql.raw(decimales('t.iva'))} AS iva,
            ${sql.raw(decimales('t.precio_venta'))} AS precio_venta,
            ${sql.raw(decimales('t.margen'))} AS margen,
            t.urgencia_orden, t.dias_stock,
            ${sql.raw(decimales('t.stock_actual'))} AS stock_actual,
            ${sql.raw(decimales('t.ventas_totales'))} AS ventas_totales,
            ${sql.raw(decimales('t.promedio_periodo'))} AS promedio_periodo,
            ${sql.raw(decimales('t.promedio_mensual_periodo'))} AS promedio_mensual_periodo,
            ${sql.raw(decimales('t.stock_sugerido'))} AS stock_sugerido,
            ${sql.raw(decimales('t.stock_deseado'))} AS stock_deseado,
            ${sql.raw(decimales('t.en_camino'))} AS en_camino,
            ${sql.raw(decimales('t.sugerencia'))} AS sugerencia,
            ${sql.raw(decimales('t.proyeccion'))} AS proyeccion,
            t.tendencia, t.formula_tipo,
            DATE_FORMAT(t.ultima_venta, '%Y-%m-%d %H:%i:%s') AS ultima_venta, t.dias_sin_venta,
            ${sql.raw(decimales('t.ultimo_precio'))} AS ultimo_precio,
            ${sql.raw(decimales('t.ultimo_precio_base'))} AS ultimo_precio_base,
            ${sql.raw(decimales('t.ultimo_precio_descuento'))} AS ultimo_precio_descuento,
            t.ultimo_proveedor, ${sql.raw(p.ramas.length > 1 ? 't.reparto' : 'NULL')} AS reparto,
            COUNT(*) OVER () AS total_filas
          FROM (${this.calculo(p)}) t
          WHERE ${where}
          ORDER BY ${orden}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    let total = r.length ? n(r[0]?.total_filas) : 0;
    if (!r.length && c.desde > 0) {
      const [f] = await this.filas(
        sql`SELECT COUNT(*) AS c FROM (${this.calculo(p)}) t WHERE ${where}`,
      );
      total = n(f?.c);
    }
    return { filas: r.map(aFila), total };
  }
}

/** Número decimal de MySQL sin ceros de más ('12.50000' → '12.5', '3.0' → '3'). */
export function limpiarDecimal(v: unknown, siNulo = '0'): string {
  const s = texto(v);
  if (s === null) return siNulo;
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function aReparto(v: unknown): RepartoSugerencia[] | null {
  const s = texto(v);
  if (s === null) return null;
  return s
    .split(';')
    .map((parte) => parte.split(':'))
    .filter((x) => Number(x[0]) > 0)
    .map(([id, sug, stock, camino, consumo]) => ({
      idAlmacen: Number(id),
      sugerencia: limpiarDecimal(sug),
      stock: limpiarDecimal(stock),
      enCamino: limpiarDecimal(camino),
      consumoMensual: limpiarDecimal(consumo),
    }));
}

const URGENCIA_DE: Record<number, Urgencia> = {
  1: 'quiebre',
  2: 'critico',
  3: 'alerta',
  4: 'ok',
  5: 'sin_historia',
};
const TENDENCIA_DE: Record<string, Tendencia> = { Alza: 'alza', Baja: 'baja', Estable: 'estable' };

function aFila(f: Fila): FilaCompraSugerida {
  const entero = (v: unknown) => (v === null || v === undefined ? null : n(v));
  return {
    id: n(f.rowid),
    ref: texto(f.codigo_producto) ?? '',
    producto: texto(f.nombre_producto),
    codigoBarras: texto(f.codigos),
    idProveedor: n(f.proveedor_id) || null,
    proveedor: texto(f.proveedor),
    refProveedor: texto(f.ref_fourn),
    idAlmacen: n(f.id_almacen),
    almacen: texto(f.almacen_label),
    precioCompra: limpiarDecimal(f.precio_compra),
    precioBase: limpiarDecimal(f.precio_base),
    descuento: limpiarDecimal(f.precio_descuento),
    especiales: limpiarDecimal(f.precio_especiales),
    precioMostrado: limpiarDecimal(f.precio_mostrado),
    iva: limpiarDecimal(f.iva),
    precioVenta: limpiarDecimal(f.precio_venta),
    margen: texto(f.margen) === null ? null : limpiarDecimal(f.margen),
    urgencia: URGENCIA_DE[n(f.urgencia_orden)] ?? 'sin_historia',
    diasStock: entero(f.dias_stock),
    stock: limpiarDecimal(f.stock_actual),
    ventasTotales: limpiarDecimal(f.ventas_totales),
    promedioPeriodo: limpiarDecimal(f.promedio_periodo),
    promedioMensual: limpiarDecimal(f.promedio_mensual_periodo),
    stockSugerido: limpiarDecimal(f.stock_sugerido),
    stockDeseado: limpiarDecimal(f.stock_deseado),
    enCamino: limpiarDecimal(f.en_camino),
    sugerencia: limpiarDecimal(f.sugerencia),
    proyeccion: limpiarDecimal(f.proyeccion),
    tendencia: TENDENCIA_DE[texto(f.tendencia) ?? ''] ?? 'estable',
    formula: texto(f.formula_tipo),
    ultimaVenta: texto(f.ultima_venta),
    diasSinVenta: entero(f.dias_sin_venta),
    ultimoPrecio: limpiarDecimal(f.ultimo_precio),
    ultimoPrecioBase: limpiarDecimal(f.ultimo_precio_base),
    ultimoPrecioDescuento: limpiarDecimal(f.ultimo_precio_descuento),
    ultimoProveedor: texto(f.ultimo_proveedor),
    reparto: aReparto(f.reparto),
  };
}
