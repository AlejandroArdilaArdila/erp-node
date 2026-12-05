import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyTx, PREFIJO_LEGADO as P } from '@erp/database';
import { sql } from 'drizzle-orm';

type Fila = Record<string, unknown>;
const t = (nombre: string) => sql.raw(`\`${P}${nombre}\``);
const marcadores = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Llave de una toma en curso: usuario, almacén y número de toma (fk_tomafisica = 0). */
export interface TomaEnCurso {
  idUsuario: number;
  idAlmacen: number;
  numeroToma: number;
}

/** Toma física (llx_integros_tomafisica*), con el SQL de apipos. */
@Injectable()
export class TomaFisicaRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async almacenExiste(id: number): Promise<boolean> {
    return (
      (await this.consultas.filas(`SELECT 1 FROM ${P}entrepot WHERE rowid = ? LIMIT 1`, [id]))
        .length > 0
    );
  }

  /** Existencia en la bodega y precio de compra vigente (proveedor → costo → PMP). */
  async existenciaYPrecio(idProducto: number, idAlmacen: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT COALESCE(ps.reel, 0) AS reel,
              COALESCE(
                NULLIF((SELECT pfp.unitprice FROM ${P}product_fournisseur_price pfp
                        WHERE pfp.fk_product = p.rowid ORDER BY pfp.tms DESC LIMIT 1), 0),
                NULLIF(p.cost_price, 0),
                NULLIF(p.pmp, 0),
                0
              ) AS precio
       FROM ${P}product p
       LEFT JOIN ${P}product_stock ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ?
       WHERE p.rowid = ?`,
      [idAlmacen, idProducto],
    );
    return f ?? null;
  }

  async borrarLinea(idProducto: number, t0: TomaEnCurso): Promise<void> {
    await this.consultas.filas(
      `DELETE FROM ${P}integros_tomafisica_det
       WHERE idproducto = ? AND idalmacen = ? AND fk_user = ? AND fk_tomafisica = 0 AND numero_toma = ?`,
      [idProducto, t0.idAlmacen, t0.idUsuario, t0.numeroToma],
    );
  }

  async guardarLinea(
    idProducto: number,
    t0: TomaEnCurso,
    l: { toma: number; existencia: number; diferencia: number; precio: number; fecha: string },
  ): Promise<void> {
    await this.consultas.filas(
      `INSERT INTO ${P}integros_tomafisica_det
         (idproducto, idalmacen, fk_tomafisica, numero_toma, tomafisica, existencia, diferencia, precio_compra, fk_user, date_creation)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         tomafisica = VALUES(tomafisica), existencia = VALUES(existencia),
         diferencia = VALUES(diferencia), precio_compra = VALUES(precio_compra)`,
      [
        idProducto,
        t0.idAlmacen,
        t0.numeroToma,
        l.toma,
        l.existencia,
        l.diferencia,
        l.precio,
        t0.idUsuario,
        l.fecha,
      ],
    );
  }

  /** Suma de lo contado por otros usuarios en la OTRA toma (1 ↔ 2), o null. */
  async tomaOtra(idProducto: number, t0: TomaEnCurso): Promise<unknown> {
    const [f] = await this.consultas.filas(
      `SELECT SUM(tomafisica) AS toma_otra FROM ${P}integros_tomafisica_det
       WHERE idproducto = ? AND idalmacen = ? AND fk_tomafisica = 0 AND numero_toma = ? AND fk_user <> ?`,
      [idProducto, t0.idAlmacen, t0.numeroToma === 1 ? 2 : 1, t0.idUsuario],
    );
    return f?.toma_otra ?? null;
  }

  /** Login del otro usuario que ya contó el producto en esta toma, o null. */
  async contadoPorOtro(idProducto: number, t0: TomaEnCurso): Promise<unknown> {
    const [f] = await this.consultas.filas(
      `SELECT COALESCE(u.login, CONCAT('usuario #', tf.fk_user)) AS login
       FROM ${P}integros_tomafisica_det tf
       LEFT JOIN ${P}user u ON u.rowid = tf.fk_user
       WHERE tf.idproducto = ? AND tf.idalmacen = ? AND tf.fk_tomafisica = 0 AND tf.numero_toma = ? AND tf.fk_user <> ?
       LIMIT 1`,
      [idProducto, t0.idAlmacen, t0.numeroToma, t0.idUsuario],
    );
    return f ? f.login : null;
  }

  /** Número de otra toma en curso del usuario en el almacén, o null. */
  async otraTomaPendiente(t0: TomaEnCurso): Promise<unknown> {
    const [f] = await this.consultas.filas(
      `SELECT numero_toma FROM ${P}integros_tomafisica_det
       WHERE fk_user = ? AND idalmacen = ? AND fk_tomafisica = 0 AND numero_toma <> ? LIMIT 1`,
      [t0.idUsuario, t0.idAlmacen, t0.numeroToma],
    );
    return f ? f.numero_toma : null;
  }

  tomasActivas(idUsuario: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT idalmacen, numero_toma, COUNT(*) AS contados FROM ${P}integros_tomafisica_det
       WHERE fk_user = ? AND fk_tomafisica = 0
       GROUP BY idalmacen, numero_toma ORDER BY idalmacen ASC, numero_toma ASC`,
      [idUsuario],
    );
  }

  async nombresAlmacenes(ids: number[]): Promise<Map<number, unknown>> {
    if (ids.length === 0) return new Map();
    const filas = await this.consultas.filas(
      `SELECT rowid, ref FROM ${P}entrepot WHERE rowid IN (${marcadores(ids.length)})`,
      ids,
    );
    return new Map(filas.map((f) => [Number(f.rowid), f.ref]));
  }

  /** Catálogo (productos tipo 0) con la existencia de la bodega y lo contado en la toma. */
  catalogo(t0: TomaEnCurso): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT p.rowid AS idproducto, p.ref AS product_ref, p.label AS product_label,
              COALESCE(ps.reel, 0) AS existencia, tf.tomafisica, u.login AS usuario
       FROM ${P}product p
       LEFT JOIN ${P}product_stock ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ?
       LEFT JOIN ${P}integros_tomafisica_det tf
         ON tf.idproducto = p.rowid AND tf.idalmacen = ? AND tf.fk_user = ?
        AND tf.fk_tomafisica = 0 AND tf.numero_toma = ?
       LEFT JOIN ${P}user u ON u.rowid = tf.fk_user
       WHERE p.entity IN (0, 1) AND p.fk_product_type = 0
       ORDER BY p.label ASC`,
      [t0.idAlmacen, t0.idAlmacen, t0.idUsuario, t0.numeroToma],
    );
  }

  /** Borra las líneas en curso (y los no encontrados). Devuelve cuántas líneas borró. */
  async inicializar(t0: TomaEnCurso): Promise<number> {
    // En un DELETE, filas() devuelve el resultado de mysql2 (affectedRows).
    const r = await this.consultas.filas(
      `DELETE FROM ${P}integros_tomafisica_det
       WHERE fk_user = ? AND idalmacen = ? AND (fk_tomafisica = 0 OR fk_tomafisica IS NULL) AND numero_toma = ?`,
      [t0.idUsuario, t0.idAlmacen, t0.numeroToma],
    );
    await this.consultas.filas(
      `DELETE FROM ${P}integros_tomafisica_noencontrados
       WHERE fk_user = ? AND idalmacen = ? AND fk_tomafisica = 0 AND numero_toma = ?`,
      [t0.idUsuario, t0.idAlmacen, t0.numeroToma],
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Líneas sin cantidad (tomafisica NULL): no cuentan en el cierre. */
  async borrarSinCantidad(t0: TomaEnCurso): Promise<void> {
    await this.consultas.filas(
      `DELETE FROM ${P}integros_tomafisica_det
       WHERE fk_user = ? AND idalmacen = ? AND fk_tomafisica = 0 AND numero_toma = ? AND tomafisica IS NULL`,
      [t0.idUsuario, t0.idAlmacen, t0.numeroToma],
    );
  }

  async totales(t0: TomaEnCurso): Promise<Fila> {
    const [f] = await this.consultas.filas(
      `SELECT COUNT(*) AS contados,
              COALESCE(SUM(tomafisica), 0) AS total_toma,
              COALESCE(SUM(diferencia), 0) AS dif_qty,
              COALESCE(SUM(tomafisica * precio_compra), 0) AS costo_total,
              COALESCE(SUM(diferencia * precio_compra), 0) AS perdida,
              COALESCE(SUM(CASE WHEN diferencia > 0 THEN diferencia * precio_compra ELSE 0 END), 0) AS faltante_valor,
              COALESCE(SUM(CASE WHEN diferencia < 0 THEN -diferencia * precio_compra ELSE 0 END), 0) AS sobrante_valor
       FROM ${P}integros_tomafisica_det
       WHERE fk_user = ? AND idalmacen = ? AND fk_tomafisica = 0 AND numero_toma = ?`,
      [t0.idUsuario, t0.idAlmacen, t0.numeroToma],
    );
    return f ?? {};
  }

  async etiquetasCategorias(ids: number[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const filas = await this.consultas.filas(
      `SELECT label FROM ${P}categorie WHERE rowid IN (${marcadores(ids.length)}) ORDER BY label`,
      ids,
    );
    return filas.map((f) => String(f.label as string));
  }

  async siguienteNumero(tx: LegacyTx): Promise<number> {
    const [r] = await tx.execute(
      sql`SELECT COALESCE(MAX(CAST(SUBSTRING(ref, 6) AS UNSIGNED)), 0) + 1 AS n FROM ${t('integros_tomafisica')}`,
    );
    return Number((r as unknown as Fila[])[0]?.n ?? 1) || 1;
  }

  async crearEncabezado(
    tx: LegacyTx,
    e: {
      ref: string;
      toma: TomaEnCurso;
      categoriasIds: string;
      categorias: string;
      contados: number;
      totalToma: number;
      costoTotal: number;
      perdida: number;
      fecha: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_tomafisica')}
            (ref, fk_user, idalmacen, numero_toma, categorias_ids, categorias, total_productos, total_toma, costo_total, perdida, fecha, date_creation)
          VALUES (${e.ref}, ${e.toma.idUsuario}, ${e.toma.idAlmacen}, ${e.toma.numeroToma}, ${e.categoriasIds}, ${e.categorias},
                  ${e.contados}, ${e.totalToma}, ${e.costoTotal}, ${e.perdida}, ${e.fecha}, ${e.fecha})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Asocia las líneas (y no encontrados) en curso al encabezado. Devuelve cuántas líneas. */
  async asociarLineas(tx: LegacyTx, t0: TomaEnCurso, idToma: number): Promise<number> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('integros_tomafisica_det')} SET fk_tomafisica = ${idToma}
          WHERE fk_user = ${t0.idUsuario} AND idalmacen = ${t0.idAlmacen} AND fk_tomafisica = 0 AND numero_toma = ${t0.numeroToma}`,
    );
    await tx.execute(
      sql`UPDATE ${t('integros_tomafisica_noencontrados')} SET fk_tomafisica = ${idToma}
          WHERE fk_user = ${t0.idUsuario} AND idalmacen = ${t0.idAlmacen} AND fk_tomafisica = 0 AND numero_toma = ${t0.numeroToma}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Líneas de la toma con diferencia (para el movimiento de stock), por rowid. */
  porAjustar(idToma: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT tf.idproducto, tf.diferencia, tf.precio_compra, pr.ref AS product_ref, pr.tobatch
       FROM ${P}integros_tomafisica_det tf
       INNER JOIN ${P}product pr ON pr.rowid = tf.idproducto
       WHERE tf.fk_tomafisica = ? AND tf.diferencia <> 0
       ORDER BY tf.rowid`,
      [idToma],
    );
  }

  async encabezadoParaPdf(idToma: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT t.ref, t.estado, t.fecha, t.numero_toma, t.categorias, e.ref AS almacen,
              TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre, u.login
       FROM ${P}integros_tomafisica t
       LEFT JOIN ${P}entrepot e ON e.rowid = t.idalmacen
       LEFT JOIN ${P}user u ON u.rowid = t.fk_user
       WHERE t.rowid = ?`,
      [idToma],
    );
    return f ?? null;
  }

  lineasParaPdf(idToma: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT tf.tomafisica, tf.existencia, tf.diferencia, tf.precio_compra,
              p.ref AS product_ref, p.label AS product_label,
              (SELECT GROUP_CONCAT(c.label ORDER BY c.label SEPARATOR ', ')
                 FROM ${P}categorie_product cp
                 INNER JOIN ${P}categorie c ON c.rowid = cp.fk_categorie AND c.type = 0
                 WHERE cp.fk_product = p.rowid) AS categorias
       FROM ${P}integros_tomafisica_det tf
       INNER JOIN ${P}product p ON p.rowid = tf.idproducto
       WHERE tf.fk_tomafisica = ?
       ORDER BY p.label ASC`,
      [idToma],
    );
  }
}
