import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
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

/** Toma en curso: almacén, número (1 o 2) y concepto, por usuario (la "llave" de integros). */
export interface ClaveToma {
  idAlmacen: number;
  numeroToma: 1 | 2;
  idConcepto: number;
}

/** Fuentes del precio de compra de la toma (INTEGROS_TOMAFISICA_PRECIO de integros). */
export const FUENTES_PRECIO = [
  'automatico',
  'pmp',
  'costo',
  'ultimo_proveedor',
  'mejor_proveedor',
  'ultima_factura',
] as const;
export type FuentePrecio = (typeof FUENTES_PRECIO)[number];

/** Expresiones SQL (sobre el alias `p` de llx_product) del precio de compra y del de valorizar. */
export interface PreciosToma {
  compra: string;
  valor: string;
}

const CAMPOS_IMPUESTO = ['icui', 'ibua', 'icl', 'adv', 'otros_impuestos'];

/** Historial de tomas cerradas (tomaFisicaHistorial de integros). */
export const CAMPOS_TOMA = {
  id: { sql: 'tm.rowid', tipo: 'numero' },
  ref: { sql: 'tm.ref', tipo: 'texto' },
  fecha: { sql: 'tm.fecha', tipo: 'fecha' },
  almacen: { sql: 'e.ref', tipo: 'texto' },
  numeroToma: { sql: 'tm.numero_toma', tipo: 'lista', valores: ['1', '2'] },
  concepto: { sql: 'c.nombre', tipo: 'texto' },
  categorias: { sql: 'tm.categorias', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  productos: { sql: 'tm.total_productos', tipo: 'numero' },
  totalToma: { sql: 'tm.total_toma', tipo: 'numero' },
  costoTotal: { sql: 'tm.costo_total', tipo: 'numero' },
  perdida: { sql: 'tm.perdida', tipo: 'numero' },
  observacion: { sql: 'tm.observacion', tipo: 'texto' },
  estado: {
    sql: "COALESCE(NULLIF(tm.estado, ''), 'cerrado')",
    tipo: 'lista',
    valores: ['cerrado', 'anulado'],
  },
} satisfies Record<string, CampoGrilla>;
export type CampoToma = keyof typeof CAMPOS_TOMA;

const DESDE_TOMA = sql.raw(`${P}integros_tomafisica tm
  LEFT JOIN ${P}entrepot e ON e.rowid = tm.idalmacen
  LEFT JOIN ${P}user u ON u.rowid = tm.fk_user
  LEFT JOIN ${P}integros_tomafisica_concepto c ON c.rowid = tm.fk_concepto`);

export interface TomaFila {
  id: number;
  ref: string;
  fecha: string | null;
  idAlmacen: number;
  almacen: string | null;
  numeroToma: number;
  idConcepto: number | null;
  concepto: string | null;
  categorias: string | null;
  usuario: string | null;
  productos: number;
  /** Textos decimales. */
  totalToma: string;
  costoTotal: string;
  perdida: string;
  observacion: string | null;
  estado: 'cerrado' | 'anulado';
}

export interface LineaToma {
  idProducto: number;
  ref: string;
  producto: string | null;
  codigoBarras: string | null;
  categorias: string | null;
  /** Textos decimales. */
  existencia: string;
  conteo: string | null;
  diferencia: string | null;
  otraToma: string | null;
  precio: string | null;
  usuario: string | null;
  fecha: string | null;
}

/** Filtros propios de la toma (además de los de cada columna). */
export interface FiltrosToma {
  categorias: number[];
  existencia: 'no_cero' | 'mayor' | 'menor' | 'cero' | null;
  conteo: 'con' | 'sin' | 'no_cero' | 'mayor' | 'cero' | null;
}

const CATEGORIAS = `(SELECT GROUP_CONCAT(c.label ORDER BY c.label SEPARATOR ', ')
  FROM ${P}categorie_product cp JOIN ${P}categorie c ON c.rowid = cp.fk_categorie
  WHERE cp.fk_product = p.rowid)`;
const CODIGOS = `(SELECT GROUP_CONCAT(b.barcode ORDER BY b.rowid SEPARATOR ', ')
  FROM ${P}product_barcode b WHERE b.fk_product = p.rowid)`;

/** Columnas de la grilla de la toma en curso (las del producto y las de su conteo `tf`). */
export const CAMPOS_CONTEO = {
  ref: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  codigoBarras: { sql: CODIGOS, tipo: 'texto' },
  categorias: { sql: CATEGORIAS, tipo: 'texto' },
  existencia: { sql: 'COALESCE(ps.reel, 0)', tipo: 'numero' },
  conteo: { sql: 'tf.tomafisica', tipo: 'numero' },
  diferencia: { sql: 'tf.diferencia', tipo: 'numero' },
  usuario: { sql: 'u.login', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoConteo = keyof typeof CAMPOS_CONTEO;

/** Acceso a la toma física con concepto (la de la pantalla web de integros). */
@Injectable()
export class TomaWebRepositorio {
  private columnas = new Map<string, Set<string>>();

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Precio (subPrecioPartes de integros) ────────────────────────────────────────────────

  /** Columnas de una tabla (los impuestos especiales los crea el módulo precios: pueden faltar). */
  private async columnasDe(tabla: string): Promise<Set<string>> {
    const ya = this.columnas.get(tabla);
    if (ya) return ya;
    const filas = await this.filas(
      this.db,
      sql`SELECT column_name AS c FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ${`${P}${tabla}`}`,
    );
    const s = new Set(filas.map((f) => String(f.c)));
    this.columnas.set(tabla, s);
    return s;
  }

  /** Suma de los impuestos especiales de una fila de extrafields (integrosImpuestosEspecialesSql). */
  private async impuestos(alias: string, tabla: string, consumo: string, flete = false) {
    const existen = await this.columnasDe(tabla);
    const campos = [
      ...CAMPOS_IMPUESTO.slice(0, 4),
      consumo,
      'otros_impuestos',
      ...(flete ? ['flete_linea'] : []),
    ]
      .filter((c, i, a) => a.indexOf(c) === i)
      .filter((c) => existen.has(c));
    return campos.length
      ? `(${campos.map((c) => `COALESCE(ABS(${alias}.${c}), 0)`).join(' + ')})`
      : '0';
  }

  /** Impuestos activos de la ficha: cada uno solo si su _estado es 1 (integrosImpuestosFichaSql). */
  private async impuestosFicha(alias: string) {
    const existen = await this.columnasDe('product_extrafields');
    const campos = ['icui', 'ibua', 'icl', 'adv', 'al_consumo', 'otros_impuestos'].filter(
      (c) => existen.has(c) && existen.has(`${c}_estado`),
    );
    return campos.length
      ? `(${campos.map((c) => `IF(COALESCE(${alias}.${c}_estado, 0) = 1, COALESCE(ABS(${alias}.${c}), 0), 0)`).join(' + ')})`
      : '0';
  }

  /** Precio de compra (sin IVA) y de valorizar (con IVA si se configuró), como integros. */
  async precios(fuente: FuentePrecio, conIva: boolean): Promise<PreciosToma> {
    const neto = '(pfp.unitprice * (1 - COALESCE(pfp.remise_percent, 0) / 100))';
    const impP = await this.impuestos('pfe', 'product_fournisseur_price_extrafields', 'al_consumo');
    const joinP = `LEFT JOIN ${P}product_fournisseur_price_extrafields pfe ON pfe.fk_object = pfp.rowid`;
    const impF = `COALESCE((SELECT ${await this.impuestosFicha('pe')} FROM ${P}product_extrafields pe WHERE pe.fk_object = p.rowid), 0)`;
    let partes: [string, string];
    const conColumna = (col: string, esp: string): [string, string] => [
      `COALESCE(NULLIF(${col}, 0), 0)`,
      `(CASE WHEN COALESCE(${col}, 0) > 0 THEN COALESCE(${esp}, 0) ELSE 0 END)`,
    ];
    switch (fuente) {
      case 'pmp':
        partes = conColumna('p.pmp', '0');
        break;
      case 'costo':
        partes = conColumna('p.cost_price', impF);
        break;
      case 'ultimo_proveedor': {
        const orden =
          'WHERE pfp.fk_product = p.rowid ORDER BY pfp.datec DESC, pfp.rowid DESC LIMIT 1';
        partes = conColumna(
          `(SELECT ${neto} FROM ${P}product_fournisseur_price pfp ${orden})`,
          `(SELECT ${impP} FROM ${P}product_fournisseur_price pfp ${joinP} ${orden})`,
        );
        break;
      }
      case 'mejor_proveedor':
        partes = conColumna(
          `(SELECT MIN(${neto}) FROM ${P}product_fournisseur_price pfp WHERE pfp.fk_product = p.rowid AND pfp.unitprice > 0)`,
          `(SELECT ${impP} FROM ${P}product_fournisseur_price pfp ${joinP}
            WHERE pfp.fk_product = p.rowid AND pfp.unitprice > 0 ORDER BY ${neto} ASC, pfp.rowid DESC LIMIT 1)`,
        );
        break;
      case 'ultima_factura': {
        const impL = await this.impuestos(
          'fde',
          'facture_fourn_det_extrafields',
          'impuesto_consumo',
          true,
        );
        const desde = `FROM ${P}facture_fourn_det fd
          INNER JOIN ${P}facture_fourn f ON f.rowid = fd.fk_facture_fourn
          LEFT JOIN ${P}facture_fourn_det_extrafields fde ON fde.fk_object = fd.rowid
          WHERE fd.fk_product = p.rowid AND f.fk_statut > 0 AND f.type = 0 AND fd.qty > 0 AND fd.total_ht > 0
          ORDER BY fd.rowid DESC LIMIT 1`;
        partes = conColumna(
          `(SELECT fd.total_ht / fd.qty ${desde})`,
          `(SELECT ${impL} / fd.qty ${desde})`,
        );
        break;
      }
      default: {
        // Automático: último precio de proveedor → costo → PMP, cada uno con sus impuestos.
        const orden = 'WHERE pfp.fk_product = p.rowid ORDER BY pfp.tms DESC LIMIT 1';
        const sub = `(SELECT pfp.unitprice FROM ${P}product_fournisseur_price pfp ${orden})`;
        const subE = `(SELECT ${impP} FROM ${P}product_fournisseur_price pfp ${joinP} ${orden})`;
        partes = [
          `COALESCE(NULLIF(${sub}, 0), NULLIF(p.cost_price, 0), NULLIF(p.pmp, 0), 0)`,
          `(CASE WHEN COALESCE(${sub}, 0) > 0 THEN COALESCE(${subE}, 0) WHEN COALESCE(p.cost_price, 0) > 0 THEN ${impF} ELSE 0 END)`,
        ];
      }
    }
    const [netoSql, esp] = partes;
    return {
      compra: `(${netoSql} + ${esp})`,
      valor: conIva
        ? `(${netoSql} * (1 + COALESCE(p.tva_tx, 0) / 100) + ${esp})`
        : `(${netoSql} + ${esp})`,
    };
  }

  // ── Catálogos ───────────────────────────────────────────────────────────────────────────

  async conceptos() {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid, nombre, cuenta_contable FROM ${t('integros_tomafisica_concepto')}
          WHERE estado = 1 ORDER BY nombre`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nombre) ?? '',
      cuenta: texto(f.cuenta_contable),
    }));
  }

  async conceptoActivo(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, nombre, cuenta_contable FROM ${t('integros_tomafisica_concepto')}
          WHERE rowid = ${id} AND estado = 1`,
    );
    return f
      ? { id: n(f.rowid), nombre: texto(f.nombre) ?? '', cuenta: texto(f.cuenta_contable) }
      : null;
  }

  /** Tomas en curso del usuario en el almacén (por número y concepto). */
  async pendientes(idUsuario: number, idAlmacen: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT tf.numero_toma, tf.fk_concepto, COALESCE(c.nombre, '') AS concepto, COUNT(*) AS lineas
          FROM ${t('integros_tomafisica_det')} tf
          LEFT JOIN ${t('integros_tomafisica_concepto')} c ON c.rowid = tf.fk_concepto
          WHERE tf.fk_user = ${idUsuario} AND tf.idalmacen = ${idAlmacen} AND tf.fk_tomafisica = 0
            AND tf.fk_concepto > 0
          GROUP BY tf.numero_toma, tf.fk_concepto, c.nombre
          ORDER BY tf.numero_toma, tf.fk_concepto`,
    );
    return filas.map((f) => ({
      numeroToma: n(f.numero_toma),
      idConcepto: n(f.fk_concepto),
      concepto: texto(f.concepto) ?? '',
      lineas: n(f.lineas),
    }));
  }

  // ── Toma en curso ───────────────────────────────────────────────────────────────────────

  private enCurso(k: ClaveToma, alias = 'tf') {
    return sql.raw(`${alias}.idalmacen = ${Number(k.idAlmacen)} AND ${alias}.fk_tomafisica = 0
      AND ${alias}.fk_concepto = ${Number(k.idConcepto)} AND ${alias}.numero_toma = ${Number(k.numeroToma)}`);
  }

  private filtrosToma(f: FiltrosToma): SQL {
    const partes: SQL[] = [];
    if (f.categorias.length > 0) {
      partes.push(
        sql`p.rowid IN (SELECT cp.fk_product FROM ${t('categorie_product')} cp WHERE cp.fk_categorie IN (${lista(f.categorias)}))`,
      );
    }
    const existencia = { no_cero: '<> 0', mayor: '> 0', menor: '< 0', cero: '= 0' } as const;
    if (f.existencia) partes.push(sql.raw(`COALESCE(ps.reel, 0) ${existencia[f.existencia]}`));
    const conteo = {
      con: 'tf.rowid IS NOT NULL',
      sin: 'tf.rowid IS NULL',
      no_cero: 'tf.tomafisica <> 0',
      mayor: 'tf.tomafisica > 0',
      cero: 'tf.tomafisica = 0',
    } as const;
    if (f.conteo) partes.push(sql.raw(conteo[f.conteo]));
    return partes.length ? sql` AND ${sql.join(partes, sql` AND `)}` : sql``;
  }

  /** Productos del almacén con el conteo del usuario y el de la otra toma (de otros usuarios). */
  async productos(
    c: ConsultaGrilla<CampoConteo>,
    a: {
      clave: ClaveToma;
      idUsuario: number;
      entity: number;
      filtros: FiltrosToma;
      precio: string;
    },
  ): Promise<{ total: number; filas: LineaToma[] }> {
    const k = a.clave;
    const otra = k.numeroToma === 1 ? 2 : 1;
    const desde = sql`${t('product')} p
      LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ${k.idAlmacen}
      LEFT JOIN ${t('integros_tomafisica_det')} tf ON tf.idproducto = p.rowid AND ${this.enCurso(k)}
        AND tf.fk_user = ${a.idUsuario}
      LEFT JOIN (SELECT ot.idproducto, SUM(ot.tomafisica) AS toma_otra
                 FROM ${t('integros_tomafisica_det')} ot
                 WHERE ${this.enCurso({ ...k, numeroToma: otra }, 'ot')} AND ot.fk_user <> ${a.idUsuario}
                 GROUP BY ot.idproducto) t2 ON t2.idproducto = p.rowid
      LEFT JOIN ${t('user')} u ON u.rowid = tf.fk_user`;
    const where = sql`p.entity IN (0, ${a.entity}) AND p.fk_product_type = 0
      AND ${condicionesGrilla(CAMPOS_CONTEO, c.filtros)} ${this.filtrosToma(a.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_CONTEO,
      c.orden,
      sql`(tf.tomafisica IS NOT NULL) DESC, p.label, p.rowid`,
      'p.rowid',
    );
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT p.rowid, p.ref, p.label, ${sql.raw(CODIGOS)} AS codigos, ${sql.raw(CATEGORIAS)} AS categorias,
                   CAST(COALESCE(ps.reel, 0) AS DECIMAL(24,4)) AS existencia,
                   CAST(tf.tomafisica AS DECIMAL(24,4)) AS conteo, CAST(tf.diferencia AS DECIMAL(24,4)) AS diferencia,
                   CAST(t2.toma_otra AS DECIMAL(24,4)) AS otra,
                   CAST(${sql.raw(a.precio)} AS DECIMAL(24,2)) AS precio, u.login,
                   DATE_FORMAT(tf.tms, '%Y-%m-%d %H:%i:%s') AS fecha
            FROM ${desde} WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map((f) => this.linea(f)) };
  }

  private linea(f: Fila): LineaToma {
    return {
      idProducto: n(f.rowid),
      ref: texto(f.ref) ?? '',
      producto: texto(f.label),
      codigoBarras: texto(f.codigos),
      categorias: texto(f.categorias),
      existencia: texto(f.existencia) ?? '0',
      conteo: texto(f.conteo),
      diferencia: texto(f.diferencia),
      otraToma: texto(f.otra),
      precio: texto(f.precio),
      usuario: texto(f.login),
      fecha: texto(f.fecha),
    };
  }

  /** Existencia en el almacén y precios del producto (null si no existe o no es un producto). */
  async existenciaYPrecio(
    ej: LegacyEjecutor,
    idProducto: number,
    idAlmacen: number,
    precios: PreciosToma,
  ) {
    const [f] = await this.filas(
      ej,
      sql`SELECT p.ref, p.label, CAST(COALESCE(ps.reel, 0) AS DECIMAL(24,8)) AS reel,
                 CAST(${sql.raw(precios.compra)} AS DECIMAL(24,8)) AS compra,
                 CAST(${sql.raw(precios.valor)} AS DECIMAL(24,8)) AS valor
          FROM ${t('product')} p
          LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ${idAlmacen}
          WHERE p.rowid = ${idProducto} AND p.fk_product_type = 0`,
    );
    return f
      ? {
          ref: texto(f.ref) ?? '',
          nombre: texto(f.label),
          existencia: texto(f.reel) ?? '0',
          compra: texto(f.compra) ?? '0',
          valor: texto(f.valor) ?? '0',
        }
      : null;
  }

  /** Otro número de toma en curso del usuario en ese almacén y concepto (0: ninguno). */
  async otraTomaPendiente(ej: LegacyEjecutor, k: ClaveToma, idUsuario: number): Promise<number> {
    const [f] = await this.filas(
      ej,
      sql`SELECT numero_toma FROM ${t('integros_tomafisica_det')}
          WHERE fk_user = ${idUsuario} AND idalmacen = ${k.idAlmacen} AND fk_tomafisica = 0
            AND fk_concepto = ${k.idConcepto} AND numero_toma <> ${k.numeroToma} LIMIT 1`,
    );
    return n(f?.numero_toma);
  }

  /** Login de otro usuario que ya contó el producto en la misma toma ('' si nadie). */
  async contadoPorOtro(ej: LegacyEjecutor, k: ClaveToma, idProducto: number, idUsuario: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT COALESCE(u.login, CONCAT('usuario #', tf.fk_user)) AS login
          FROM ${t('integros_tomafisica_det')} tf LEFT JOIN ${t('user')} u ON u.rowid = tf.fk_user
          WHERE tf.idproducto = ${idProducto} AND ${this.enCurso(k)} AND tf.fk_user <> ${idUsuario} LIMIT 1`,
    );
    return texto(f?.login) ?? '';
  }

  async tomaOtra(ej: LegacyEjecutor, k: ClaveToma, idProducto: number, idUsuario: number) {
    const otra = k.numeroToma === 1 ? 2 : 1;
    const [f] = await this.filas(
      ej,
      sql`SELECT CAST(SUM(tomafisica) AS DECIMAL(24,4)) AS s FROM ${t('integros_tomafisica_det')} tf
          WHERE tf.idproducto = ${idProducto} AND ${this.enCurso({ ...k, numeroToma: otra })}
            AND tf.fk_user <> ${idUsuario}`,
    );
    return texto(f?.s);
  }

  async guardarLinea(
    tx: LegacyEjecutor,
    a: {
      clave: ClaveToma;
      idProducto: number;
      idUsuario: number;
      conteo: string;
      existencia: string;
      diferencia: string;
      compra: string;
      valor: string;
      ahora: string;
    },
  ): Promise<void> {
    const k = a.clave;
    await tx.execute(
      sql`INSERT INTO ${t('integros_tomafisica_det')} (idproducto, idalmacen, fk_tomafisica, numero_toma,
            fk_concepto, tomafisica, existencia, diferencia, precio_compra, precio_valor, fk_user, date_creation)
          VALUES (${a.idProducto}, ${k.idAlmacen}, 0, ${k.numeroToma}, ${k.idConcepto}, ${a.conteo},
            ${a.existencia}, ${a.diferencia}, ${a.compra}, ${a.valor}, ${a.idUsuario}, ${a.ahora})
          ON DUPLICATE KEY UPDATE tomafisica = VALUES(tomafisica), existencia = VALUES(existencia),
            diferencia = VALUES(diferencia), precio_compra = VALUES(precio_compra),
            precio_valor = VALUES(precio_valor)`,
    );
  }

  async borrarLinea(tx: LegacyEjecutor, k: ClaveToma, idProducto: number, idUsuario: number) {
    await tx.execute(
      sql`DELETE tf FROM ${t('integros_tomafisica_det')} tf
          WHERE tf.idproducto = ${idProducto} AND ${this.enCurso(k)} AND tf.fk_user = ${idUsuario}`,
    );
  }

  /** Foto de las líneas del usuario (para la auditoría agrupada de integros). */
  async fotoLineas(ej: LegacyEjecutor, idAlmacen: number, idUsuario: number, productos: number[]) {
    if (productos.length === 0) return new Map<string, { etiqueta: string; valor: string }>();
    const filas = await this.filas(
      ej,
      sql`SELECT d.numero_toma, d.fk_concepto, COALESCE(c.nombre, '') AS concepto, d.idproducto,
                 pr.ref, pr.label, CAST(d.tomafisica AS DECIMAL(24,4)) AS toma,
                 CAST(d.existencia AS DECIMAL(24,4)) AS ex, CAST(d.diferencia AS DECIMAL(24,4)) AS dif
          FROM ${t('integros_tomafisica_det')} d
          LEFT JOIN ${t('integros_tomafisica_concepto')} c ON c.rowid = d.fk_concepto
          LEFT JOIN ${t('product')} pr ON pr.rowid = d.idproducto
          WHERE d.fk_user = ${idUsuario} AND d.idalmacen = ${idAlmacen} AND d.fk_tomafisica = 0
            AND d.idproducto IN (${lista(productos)})`,
    );
    const num = (v: unknown) => (texto(v) ?? '0').replace(/\.?0+$/, '').replace('.', ',') || '0';
    return new Map(
      filas.map((f) => [
        `toma_${n(f.numero_toma)}_${n(f.fk_concepto)}_p${n(f.idproducto)}`,
        {
          etiqueta: `Toma ${n(f.numero_toma)} (${texto(f.concepto) ?? `concepto #${n(f.fk_concepto)}`}): ${[texto(f.ref), texto(f.label)].filter(Boolean).join(' - ')}`,
          valor:
            f.toma === null
              ? ''
              : `Contado: ${num(f.toma)} (existencia ${num(f.ex)}, diferencia ${num(f.dif)})`,
        },
      ]),
    );
  }

  /**
   * Auditoría del conteo agrupada como integrosStockConteoLinea: si el usuario tiene un registro de
   * líneas de ese almacén de los últimos 15 minutos, el cambio se suma a él (conserva el "antes"
   * original); si todo volvió a como estaba, el registro se borra.
   */
  async auditarConteo(
    tx: LegacyEjecutor,
    a: {
      idAlmacen: number;
      idUsuario: number;
      ahora: string;
      desde: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    const [previo] = await this.filas(
      tx,
      sql`SELECT rowid, cambios FROM ${t('integros_auditoria_cambios')}
          WHERE elementtype = 'integros_tomafisica_conteo' AND fk_element = ${a.idAlmacen}
            AND modulo = 'toma_fisica_conteo' AND fk_user = ${a.idUsuario} AND datec >= ${a.desde}
          ORDER BY rowid DESC LIMIT 1 FOR UPDATE`,
    );
    type Cambio = { campo: string; etiqueta: string; antes: string; despues: string };
    let previos: Cambio[] | null;
    try {
      previos = previo ? (JSON.parse(String(previo.cambios)) as Cambio[]) : null;
    } catch {
      previos = null;
    }
    const deLineas =
      Array.isArray(previos) && previos.length > 0 && previos.every((c) => /_p\d+$/.test(c.campo));
    if (!previo || !deLineas || !previos) {
      await this.registrarAuditoria(tx, {
        modulo: 'toma_fisica_conteo',
        elementtype: 'integros_tomafisica_conteo',
        idElemento: a.idAlmacen,
        card: '/custom/integros/src/almacenes/tomaFisica.php#conteo',
        idAutor: a.idUsuario,
        ahora: a.ahora,
        cambios: a.cambios,
      });
      return;
    }
    const porCampo = new Map(previos.map((c) => [c.campo, c]));
    for (const c of a.cambios) {
      const p = porCampo.get(c.campo);
      porCampo.set(c.campo, p ? { ...p, despues: c.despues } : c);
    }
    const todos = [...porCampo.values()].filter((c) => c.antes.trim() !== c.despues.trim());
    if (todos.length > 0) {
      await tx.execute(
        sql`UPDATE ${t('integros_auditoria_cambios')} SET cambios = ${JSON.stringify(todos)}
            WHERE rowid = ${n(previo.rowid)}`,
      );
    } else {
      await tx.execute(
        sql`DELETE FROM ${t('integros_auditoria_cambios')} WHERE rowid = ${n(previo.rowid)}`,
      );
    }
  }

  /** Totales de la toma sobre TODOS los productos del filtro (lo no contado cuenta como 0 físico). */
  async totales(
    k: ClaveToma,
    idUsuario: number,
    entity: number,
    categorias: number[],
    valor: string,
  ) {
    const dif = 'COALESCE(tf.diferencia, COALESCE(ps.reel, 0))';
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS total_productos, COUNT(tf.rowid) AS contados,
                 CAST(COALESCE(SUM(${sql.raw(dif)}), 0) AS DECIMAL(24,4)) AS dif_qty,
                 CAST(COALESCE(SUM(${sql.raw(dif)} * ${sql.raw(valor)}), 0) AS DECIMAL(24,2)) AS perdida,
                 CAST(COALESCE(SUM(CASE WHEN ${sql.raw(dif)} > 0 THEN ${sql.raw(dif)} * ${sql.raw(valor)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS faltante,
                 CAST(COALESCE(SUM(CASE WHEN ${sql.raw(dif)} < 0 THEN -(${sql.raw(dif)}) * ${sql.raw(valor)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS sobrante
          FROM ${t('product')} p
          LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ${k.idAlmacen}
          LEFT JOIN ${t('integros_tomafisica_det')} tf ON tf.idproducto = p.rowid AND ${this.enCurso(k)}
            AND tf.fk_user = ${idUsuario}
          WHERE p.entity IN (0, ${entity}) AND p.fk_product_type = 0
            ${this.filtrosToma({ categorias, existencia: null, conteo: null })}`,
    );
    return {
      productos: n(f?.total_productos),
      contados: n(f?.contados),
      diferencia: texto(f?.dif_qty) ?? '0',
      perdida: texto(f?.perdida) ?? '0',
      faltante: texto(f?.faltante) ?? '0',
      sobrante: texto(f?.sobrante) ?? '0',
    };
  }

  /** Totales de lo contado (totalesCierre de integros), valorizado con precio_valor. */
  async totalesCierre(ej: LegacyEjecutor, k: ClaveToma, idUsuario: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS contados,
                 CAST(COALESCE(SUM(tomafisica), 0) AS DECIMAL(24,4)) AS total_toma,
                 CAST(COALESCE(SUM(diferencia), 0) AS DECIMAL(24,4)) AS dif_qty,
                 CAST(COALESCE(SUM(tomafisica * precio_valor), 0) AS DECIMAL(24,2)) AS costo_total,
                 CAST(COALESCE(SUM(diferencia * precio_valor), 0) AS DECIMAL(24,2)) AS perdida,
                 CAST(COALESCE(SUM(CASE WHEN diferencia > 0 THEN diferencia * precio_valor ELSE 0 END), 0) AS DECIMAL(24,2)) AS faltante,
                 CAST(COALESCE(SUM(CASE WHEN diferencia < 0 THEN -diferencia * precio_valor ELSE 0 END), 0) AS DECIMAL(24,2)) AS sobrante
          FROM ${t('integros_tomafisica_det')} tf
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)}`,
    );
    return {
      contados: n(f?.contados),
      totalToma: texto(f?.total_toma) ?? '0',
      diferencia: texto(f?.dif_qty) ?? '0',
      costoTotal: texto(f?.costo_total) ?? '0',
      perdida: texto(f?.perdida) ?? '0',
      faltante: texto(f?.faltante) ?? '0',
      sobrante: texto(f?.sobrante) ?? '0',
    };
  }

  /** Los 5 productos con mayor diferencia valorizada (resumen antes de cerrar). */
  async mayoresDiferencias(k: ClaveToma, idUsuario: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT pr.ref, pr.label, CAST(tf.tomafisica AS DECIMAL(24,4)) AS toma,
                 CAST(tf.existencia AS DECIMAL(24,4)) AS ex, CAST(tf.diferencia AS DECIMAL(24,4)) AS dif,
                 CAST(tf.diferencia * tf.precio_valor AS DECIMAL(24,2)) AS valor
          FROM ${t('integros_tomafisica_det')} tf JOIN ${t('product')} pr ON pr.rowid = tf.idproducto
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)} AND tf.diferencia <> 0
          ORDER BY ABS(tf.diferencia * tf.precio_valor) DESC LIMIT 5`,
    );
    return filas.map((f) => ({
      ref: texto(f.ref) ?? '',
      producto: texto(f.label),
      conteo: texto(f.toma) ?? '0',
      existencia: texto(f.ex) ?? '0',
      diferencia: texto(f.dif) ?? '0',
      valor: texto(f.valor) ?? '0',
    }));
  }

  /** Borra el conteo en curso del usuario (y sus códigos no encontrados). */
  async inicializar(tx: LegacyEjecutor, k: ClaveToma, idUsuario: number): Promise<number> {
    const [r] = await tx.execute(
      sql`DELETE tf FROM ${t('integros_tomafisica_det')} tf WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)}`,
    );
    await tx.execute(
      sql`DELETE tf FROM ${t('integros_tomafisica_noencontrados')} tf
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Todos los productos del filtro en cero (los que contó otro usuario en esta toma, no). */
  async inicializarCero(
    tx: LegacyEjecutor,
    a: {
      clave: ClaveToma;
      idUsuario: number;
      entity: number;
      categorias: number[];
      precios: PreciosToma;
      ahora: string;
    },
  ): Promise<number> {
    const k = a.clave;
    await tx.execute(
      sql`INSERT INTO ${t('integros_tomafisica_det')} (idproducto, idalmacen, fk_tomafisica, numero_toma,
            fk_concepto, tomafisica, existencia, diferencia, precio_compra, precio_valor, fk_user, date_creation)
          SELECT p.rowid, ${k.idAlmacen}, 0, ${k.numeroToma}, ${k.idConcepto}, 0, COALESCE(ps.reel, 0),
                 COALESCE(ps.reel, 0), ${sql.raw(a.precios.compra)}, ${sql.raw(a.precios.valor)}, ${a.idUsuario}, ${a.ahora}
          FROM ${t('product')} p
          LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ${k.idAlmacen}
          WHERE p.entity IN (0, ${a.entity}) AND p.fk_product_type = 0
            ${this.filtrosToma({ categorias: a.categorias, existencia: null, conteo: null })}
            AND p.rowid NOT IN (SELECT idproducto FROM (SELECT tf2.idproducto FROM ${t('integros_tomafisica_det')} tf2
                                WHERE ${this.enCurso(k, 'tf2')} AND tf2.fk_user <> ${a.idUsuario}) otros)
          ON DUPLICATE KEY UPDATE tomafisica = 0, existencia = VALUES(existencia),
            diferencia = VALUES(existencia), precio_compra = VALUES(precio_compra),
            precio_valor = VALUES(precio_valor)`,
    );
    const [f] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('integros_tomafisica_det')} tf WHERE tf.fk_user = ${a.idUsuario} AND ${this.enCurso(k)}`,
    );
    return n(f?.c);
  }

  // ── Cierre ──────────────────────────────────────────────────────────────────────────────

  async borrarSinCantidad(tx: LegacyEjecutor, k: ClaveToma, idUsuario: number) {
    await tx.execute(
      sql`DELETE tf FROM ${t('integros_tomafisica_det')} tf
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)} AND tf.tomafisica IS NULL`,
    );
  }

  async etiquetasCategorias(ej: LegacyEjecutor, ids: number[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT label FROM ${t('categorie')} WHERE rowid IN (${lista(ids)}) ORDER BY label`,
    );
    return filas.map((f) => texto(f.label) ?? '');
  }

  /** Siguiente TOMA- (se llama bajo el candado del consecutivo de tomas). */
  async siguienteRef(tx: LegacyEjecutor): Promise<string> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COALESCE(MAX(CAST(SUBSTRING(ref, 6) AS UNSIGNED)), 0) + 1 AS n FROM ${t('integros_tomafisica')}`,
    );
    return `TOMA-${String(n(f?.n) || 1).padStart(7, '0')}`;
  }

  async crearEncabezado(
    tx: LegacyEjecutor,
    a: {
      ref: string;
      clave: ClaveToma;
      idUsuario: number;
      categoriasIds: string;
      categorias: string;
      contados: number;
      totalToma: string;
      costoTotal: string;
      perdida: string;
      observacion: string | null;
      ahora: string;
    },
  ): Promise<number> {
    const k = a.clave;
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_tomafisica')} (ref, fk_user, idalmacen, numero_toma, categorias_ids,
            categorias, total_productos, total_toma, costo_total, perdida, fk_concepto, observacion, fecha,
            date_creation)
          VALUES (${a.ref}, ${a.idUsuario}, ${k.idAlmacen}, ${k.numeroToma}, ${a.categoriasIds},
            ${a.categorias}, ${a.contados}, ${a.totalToma}, ${a.costoTotal}, ${a.perdida}, ${k.idConcepto},
            ${a.observacion}, ${a.ahora}, ${a.ahora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Asocia las líneas (y los códigos no encontrados) de la toma en curso al encabezado. */
  async asociar(
    tx: LegacyEjecutor,
    k: ClaveToma,
    idUsuario: number,
    idToma: number,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('integros_tomafisica_det')} tf SET tf.fk_tomafisica = ${idToma}
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)}`,
    );
    await tx.execute(
      sql`UPDATE ${t('integros_tomafisica_noencontrados')} tf SET tf.fk_tomafisica = ${idToma}
          WHERE tf.fk_user = ${idUsuario} AND ${this.enCurso(k)}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Líneas con diferencia de una toma cerrada (las que mueven stock), por id de producto. */
  async conDiferencia(ej: LegacyEjecutor, idToma: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT tf.idproducto, CAST(tf.diferencia AS DECIMAL(24,8)) AS dif,
                 CAST(tf.precio_compra AS DECIMAL(24,8)) AS precio, pr.ref, COALESCE(pr.tobatch, 0) AS tobatch
          FROM ${t('integros_tomafisica_det')} tf JOIN ${t('product')} pr ON pr.rowid = tf.idproducto
          WHERE tf.fk_tomafisica = ${idToma} AND tf.diferencia <> 0
          ORDER BY tf.idproducto`,
    );
    return filas.map((f) => ({
      idProducto: n(f.idproducto),
      diferencia: texto(f.dif) ?? '0',
      precio: texto(f.precio) ?? '0',
      ref: texto(f.ref) ?? '',
      porLotes: n(f.tobatch) > 0,
    }));
  }

  // ── Historial ───────────────────────────────────────────────────────────────────────────

  private readonly columnasToma = sql.raw(`tm.rowid AS id, tm.ref,
    DATE_FORMAT(tm.fecha, '%Y-%m-%d %H:%i:%s') AS fecha, tm.idalmacen, e.ref AS almacen, tm.numero_toma,
    tm.fk_concepto, c.nombre AS concepto, tm.categorias, u.login AS usuario, tm.total_productos,
    CAST(tm.total_toma AS DECIMAL(24,4)) AS total_toma, CAST(tm.costo_total AS DECIMAL(24,2)) AS costo_total,
    CAST(tm.perdida AS DECIMAL(24,2)) AS perdida, tm.observacion,
    COALESCE(NULLIF(tm.estado, ''), 'cerrado') AS estado`);

  private toma(f: Fila): TomaFila {
    return {
      id: n(f.id),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      idAlmacen: n(f.idalmacen),
      almacen: texto(f.almacen),
      numeroToma: n(f.numero_toma),
      idConcepto: n(f.fk_concepto) || null,
      concepto: texto(f.concepto),
      categorias: texto(f.categorias),
      usuario: texto(f.usuario),
      productos: n(f.total_productos),
      totalToma: texto(f.total_toma) ?? '0',
      costoTotal: texto(f.costo_total) ?? '0',
      perdida: texto(f.perdida) ?? '0',
      observacion: texto(f.observacion),
      estado: texto(f.estado) === 'anulado' ? 'anulado' : 'cerrado',
    };
  }

  async historial(c: ConsultaGrilla<CampoToma>, entity: number) {
    const where = sql`(e.entity IS NULL OR e.entity IN (0, ${entity})) AND ${condicionesGrilla(CAMPOS_TOMA, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${DESDE_TOMA} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT ${this.columnasToma} FROM ${DESDE_TOMA} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_TOMA, c.orden, sql`tm.rowid DESC`, 'tm.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map((f) => this.toma(f)) };
  }

  async encabezado(ej: LegacyEjecutor, id: number): Promise<TomaFila | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${this.columnasToma} FROM ${DESDE_TOMA} WHERE tm.rowid = ${id}`,
    );
    return f ? this.toma(f) : null;
  }

  async lineas(id: number, precio: 'valor' | null): Promise<LineaToma[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT p.rowid, p.ref, p.label, ${sql.raw(CODIGOS)} AS codigos, ${sql.raw(CATEGORIAS)} AS categorias,
                 CAST(tf.existencia AS DECIMAL(24,4)) AS existencia, CAST(tf.tomafisica AS DECIMAL(24,4)) AS conteo,
                 CAST(tf.diferencia AS DECIMAL(24,4)) AS diferencia, NULL AS otra,
                 ${precio ? sql`CAST(tf.precio_valor AS DECIMAL(24,2))` : sql`NULL`} AS precio, u.login,
                 DATE_FORMAT(tf.tms, '%Y-%m-%d %H:%i:%s') AS fecha
          FROM ${t('integros_tomafisica_det')} tf
          JOIN ${t('product')} p ON p.rowid = tf.idproducto
          LEFT JOIN ${t('user')} u ON u.rowid = tf.fk_user
          WHERE tf.fk_tomafisica = ${id} ORDER BY p.label`,
    );
    return filas.map((f) => this.linea(f));
  }

  /** Estado de la toma con su fila bloqueada (dos anulaciones a la vez no revierten dos veces). */
  async bloquearToma(tx: LegacyEjecutor, id: number): Promise<string | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COALESCE(NULLIF(estado, ''), 'cerrado') AS estado FROM ${t('integros_tomafisica')}
          WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ? (texto(f.estado) ?? 'cerrado') : null;
  }

  /** ¿Algún movimiento de la toma ya está contabilizado (nota contable)? */
  async contabilizada(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('stock_mouvement')} m
          JOIN ${t('stock_mouvement_extrafields')} ef ON ef.fk_object = m.rowid AND ef.contabilizado = 1
          WHERE m.origintype = 'tomafisica' AND m.fk_origin = ${id} LIMIT 1`,
    );
    return Boolean(f);
  }

  async marcarAnulada(tx: LegacyEjecutor, id: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('integros_tomafisica')} SET estado = 'anulado', fk_user_anula = ${idUsuario},
            date_anula = ${ahora} WHERE rowid = ${id}`,
    );
  }

  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      modulo: string;
      elementtype: string;
      idElemento: number;
      card: string;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${a.modulo}, ${a.card}, ${a.elementtype}, ${a.idElemento}, NULL, ${a.idAutor},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
