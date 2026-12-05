import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { MAX_FILAS_REVISION, TOLERANCIA_REVISION } from './bloqueos-periodos.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
/** Como mysqli: todo valor no nulo como texto. */
const texto = (f: Fila): Fila =>
  Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === null ? null : s(v)]));
const lista = (valores: readonly (string | number)[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/** Filas del asiento de cierre anual (integrosPeriodoSqlEsCierreAnual). */
export function sqlEsCierreAnual(alias = ''): SQL {
  const a = sql.raw(alias !== '' ? `${alias}.` : '');
  return sql`(${a}doc_type = 'nota_contable' AND ${a}piece_num IN (SELECT nc13.rowid FROM ${t('integros_notas_contables')} nc13 WHERE nc13.tipo_nota = 'cierre_fiscal'))`;
}

export interface Limitado {
  cantidad: number;
  filas: Fila[];
}

export interface DocumentoRadian {
  id: number;
  cufe: string;
  tipo: string;
  numero: string;
  fecha: string;
  nitEmisor: string;
  emisor: string;
  iva: string;
  total: string;
  estadoDian: string;
  revisado: number;
  motivoRevision: string;
  prefijo: string;
  folio: string;
}

export interface CompraCandidata {
  id: number;
  ref: string;
  refProveedor: string;
  estado: number;
  nit: string;
  cufe: string;
}

/**
 * Lecturas de la revisión antes de cerrar un periodo (custom/integros/lib/periodo_bloqueo_revision.lib.php):
 * solo SELECT. Deuda: lee tablas de otros dominios (facturas, terceros, usuarios, inventario, notas
 * contables y el listado de la DIAN) mientras no tengan servicio de lectura; docs/pendientes-equipo.md.
 */
@Injectable()
export class RevisionCierreRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** integrosRevisionHallazgo: las primeras filas y, si llegan al tope, el conteo total. */
  private async limitado(filas: SQL, conteo: SQL | null): Promise<Limitado> {
    const f = (await this.filas(sql`${filas} LIMIT ${sql.raw(String(MAX_FILAS_REVISION))}`)).map(
      texto,
    );
    let cantidad = f.length;
    if (cantidad >= MAX_FILAS_REVISION && conteo) {
      const [c] = await this.filas(conteo);
      cantidad = n(c?.n);
    }
    return { cantidad, filas: f };
  }

  /** integrosRevisionBorradores: facturas de venta y/o compra en borrador con fecha del periodo. */
  borradores(
    entidad: number,
    desde: string,
    hasta: string,
    ventas: boolean,
    compras: boolean,
  ): Promise<Limitado> {
    const partes: SQL[] = [];
    if (ventas) {
      partes.push(sql`SELECT 'Venta' AS origen, f.rowid AS id, f.ref, f.datef AS fecha, s.nom AS tercero,
          CAST(f.total_ttc AS DECIMAL(24,8)) AS total
        FROM ${t('facture')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.fk_statut = 0 AND f.datef BETWEEN ${desde} AND ${hasta}`);
    }
    if (compras) {
      partes.push(sql`SELECT 'Compra' AS origen, f.rowid AS id, COALESCE(NULLIF(f.ref_supplier, ''), f.ref) AS ref,
          f.datef AS fecha, s.nom AS tercero, CAST(f.total_ttc AS DECIMAL(24,8)) AS total
        FROM ${t('facture_fourn')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.fk_statut = 0 AND f.datef BETWEEN ${desde} AND ${hasta}`);
    }
    const union = sql.join(partes, sql` UNION ALL `);
    return this.limitado(
      sql`SELECT * FROM (${union}) t ORDER BY fecha, ref`,
      sql`SELECT COUNT(*) n FROM (${union}) t`,
    );
  }

  /**
   * integrosRevisionVentasSinComprobante: validadas sin asiento; las de tipo Borrador (tipo_fac 3)
   * solo cuentan con CONTABILIZAR_FACTURAS_BORRADOR.
   */
  ventasSinComprobante(
    entidad: number,
    desde: string,
    hasta: string,
    contarBorradorDian: boolean,
  ): Promise<Limitado> {
    const base = sql`FROM ${t('facture')} f
        LEFT JOIN ${t('facture_extrafields')} fe ON fe.fk_object = f.rowid
        LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.fk_statut IN (1, 2) AND f.type IN (0, 2)
         AND f.datef BETWEEN ${desde} AND ${hasta}
         ${contarBorradorDian ? sql`` : sql`AND COALESCE(fe.tipo_fac, '1') <> '3'`}
         AND NOT EXISTS (SELECT 1 FROM ${t('integros_accounting_bookkeeping')} b WHERE b.piece_num = f.rowid
               AND b.doc_type IN ('customer_invoice', 'credit_note_customer'))`;
    return this.limitado(
      sql`SELECT f.rowid AS id, f.ref, f.datef AS fecha, s.nom AS tercero,
                 CAST(f.total_ttc AS DECIMAL(24,8)) AS total,
                 COALESCE(NULLIF(TRIM(fe.error_contable), ''), 'Sin asiento') AS motivo
            ${base} ORDER BY f.datef, f.ref`,
      sql`SELECT COUNT(*) n ${base}`,
    );
  }

  /** integrosRevisionComprasSinComprobante. */
  comprasSinComprobante(entidad: number, desde: string, hasta: string): Promise<Limitado> {
    const base = sql`FROM ${t('facture_fourn')} f
        LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.fk_statut IN (1, 2) AND f.type IN (0, 2)
         AND f.datef BETWEEN ${desde} AND ${hasta}
         AND NOT EXISTS (SELECT 1 FROM ${t('integros_accounting_bookkeeping')} b WHERE b.piece_num = f.rowid
               AND b.doc_type IN ('supplier_invoice', 'credit_note_supplier'))`;
    return this.limitado(
      sql`SELECT f.rowid AS id, COALESCE(NULLIF(f.ref_supplier, ''), f.ref) AS ref, f.datef AS fecha,
                 s.nom AS tercero, CAST(f.total_ttc AS DECIMAL(24,8)) AS total
            ${base} ORDER BY f.datef, f.ref`,
      sql`SELECT COUNT(*) n ${base}`,
    );
  }

  /**
   * integrosRevisionDescuadres: comprobantes del periodo con débito ≠ crédito. Corrige integros: a
   * igual diferencia el orden era indefinido; ahora sigue por tipo y número.
   */
  descuadres(
    entidad: number,
    desde: string,
    hasta: string,
    docTypes: readonly string[],
  ): Promise<Limitado> {
    const consulta = sql`SELECT b.doc_type, b.piece_num AS id, MAX(b.doc_ref) AS ref, MIN(b.doc_date) AS fecha,
          CAST(ROUND(SUM(b.debit), 2) AS DECIMAL(24,2)) AS debito,
          CAST(ROUND(SUM(b.credit), 2) AS DECIMAL(24,2)) AS credito,
          CAST(ROUND(SUM(b.debit) - SUM(b.credit), 2) AS DECIMAL(24,2)) AS diferencia
        FROM ${t('integros_accounting_bookkeeping')} b
       WHERE b.entity = ${entidad} AND b.doc_date BETWEEN ${desde} AND ${hasta}
         AND b.doc_type IN (${lista(docTypes)})
       GROUP BY b.doc_type, b.piece_num HAVING ABS(SUM(b.debit) - SUM(b.credit)) >= 0.01`;
    return this.limitado(
      sql`SELECT * FROM (${consulta}) t ORDER BY ABS(diferencia) DESC, doc_type, id`,
      sql`SELECT COUNT(*) n FROM (${consulta}) t`,
    );
  }

  /** Saldo acumulado al cierre por cuenta auxiliar (integrosRevisionVolteadasCuenta). */
  async saldosPorCuenta(
    entidad: number,
    hasta: string,
  ): Promise<Array<{ cuenta: string; nombre: string | null; saldo: string }>> {
    const f = await this.filas(sql`
      SELECT b.numero_compte AS cuenta, MAX(b.label_compte) AS nombre,
             CAST(ROUND(SUM(b.debit) - SUM(b.credit), 2) AS DECIMAL(24,2)) AS saldo
        FROM ${t('integros_accounting_bookkeeping')} b
       WHERE b.entity = ${entidad} AND b.doc_date <= ${hasta}
       GROUP BY b.numero_compte ORDER BY b.numero_compte`);
    return f.map((o) => ({
      cuenta: s(o.cuenta),
      nombre: o.nombre === null ? null : s(o.nombre),
      saldo: s(o.saldo),
    }));
  }

  /** Saldo por tercero en las cuentas que se revisan por tercero (integrosRevisionVolteadasTercero). */
  async saldosPorTercero(
    entidad: number,
    hasta: string,
    prefijos: readonly string[],
  ): Promise<
    Array<{
      cuenta: string;
      nombreCuenta: string | null;
      tipoTercero: number;
      idTercero: number;
      saldo: string;
    }>
  > {
    const cuentas = sql.join(
      prefijos.map((p) => sql`b.numero_compte LIKE ${`${p}%`}`),
      sql` OR `,
    );
    const f = await this.filas(sql`
      SELECT b.numero_compte AS cuenta, MAX(b.label_compte) AS nombre_cuenta, b.tipo_tercero, b.fk_tercero,
             CAST(ROUND(SUM(b.debit) - SUM(b.credit), 2) AS DECIMAL(24,2)) AS saldo
        FROM ${t('integros_accounting_bookkeeping')} b
       WHERE b.entity = ${entidad} AND b.doc_date <= ${hasta} AND b.fk_tercero > 0 AND (${cuentas})
       GROUP BY b.numero_compte, b.tipo_tercero, b.fk_tercero
      HAVING ABS(SUM(b.debit) - SUM(b.credit)) >= ${TOLERANCIA_REVISION}
       ORDER BY b.numero_compte, b.tipo_tercero, b.fk_tercero`);
    return f.map((o) => ({
      cuenta: s(o.cuenta),
      nombreCuenta: o.nombre_cuenta === null ? null : s(o.nombre_cuenta),
      tipoTercero: n(o.tipo_tercero),
      idTercero: n(o.fk_tercero),
      saldo: s(o.saldo),
    }));
  }

  /** integrosRevisionNombresTerceros: terceros "Nombre (NIT)" y usuarios "Nombre Apellido" o login. */
  async nombresTerceros(
    terceros: number[],
    usuarios: number[],
  ): Promise<{ terceros: Map<number, string>; usuarios: Map<number, string> }> {
    const out = { terceros: new Map<number, string>(), usuarios: new Map<number, string>() };
    if (terceros.length) {
      for (const o of await this.filas(
        sql`SELECT rowid, nom, siren FROM ${t('societe')} WHERE rowid IN (${lista(terceros)})`,
      )) {
        const siren = s(o.siren);
        out.terceros.set(n(o.rowid), `${s(o.nom)}${siren ? ` (${siren})` : ''}`.trim());
      }
    }
    if (usuarios.length) {
      for (const o of await this.filas(
        sql`SELECT rowid, TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))) AS nombre, login
              FROM ${t('user')} WHERE rowid IN (${lista(usuarios)})`,
      )) {
        out.usuarios.set(n(o.rowid), s(o.nombre) !== '' ? s(o.nombre) : s(o.login));
      }
    }
    return out;
  }

  /**
   * integrosRevisionInventarioNegativo: existencia al cierre = la actual menos lo que se movió
   * después (sumar desde el inicio falla si el inventario inicial se cargó sin movimientos).
   */
  inventarioNegativo(diaSiguiente: string): Promise<Limitado> {
    const consulta = sql`SELECT ps.fk_product, ps.fk_entrepot,
          CAST(ROUND(ps.reel - COALESCE(post.mov, 0), 4) AS DECIMAL(24,4)) AS cantidad
        FROM ${t('product_stock')} ps
        LEFT JOIN (SELECT m.fk_product, m.fk_entrepot, SUM(m.value) AS mov FROM ${t('stock_mouvement')} m
                    WHERE m.datem >= ${diaSiguiente} GROUP BY m.fk_product, m.fk_entrepot) post
          ON post.fk_product = ps.fk_product AND post.fk_entrepot = ps.fk_entrepot
       WHERE ps.reel - COALESCE(post.mov, 0) < -0.0001`;
    return this.limitado(
      sql`SELECT t.fk_product AS id, CONCAT(pr.ref, ' - ', pr.label) AS producto, e.ref AS bodega, t.cantidad
            FROM (${consulta}) t LEFT JOIN ${t('product')} pr ON pr.rowid = t.fk_product
            LEFT JOIN ${t('entrepot')} e ON e.rowid = t.fk_entrepot
           ORDER BY t.cantidad, t.fk_product, t.fk_entrepot`,
      sql`SELECT COUNT(*) n FROM (${consulta}) t`,
    );
  }

  /** Nota de cierre fiscal validada del año, con cuántas filas tiene su asiento. */
  async notaCierre(
    entidad: number,
    desde: string,
    hasta: string,
  ): Promise<{ ref: string; filas: number } | null> {
    const [o] = await this.filas(sql`
      SELECT n.rowid, n.ref, (SELECT COUNT(*) FROM ${t('integros_accounting_bookkeeping')} b
                              WHERE b.doc_type = 'nota_contable' AND b.piece_num = n.rowid) AS nb
        FROM ${t('integros_notas_contables')} n
       WHERE n.entity = ${entidad} AND n.tipo_nota = 'cierre_fiscal' AND n.estado = 10
         AND n.periodo_fin BETWEEN ${desde} AND ${hasta}
       ORDER BY n.rowid DESC LIMIT 1`);
    return o ? { ref: s(o.ref), filas: n(o.nb) } : null;
  }

  /**
   * Cuentas de las clases 4 a 7 con saldo en el año: con el asiento de cierre deben quedar en cero.
   * Tolerancia: $1 o medio centavo por línea de cierre (la nota redondea cada cuenta × tercero).
   */
  resultadoSinCerrar(entidad: number, desde: string, hasta: string): Promise<Limitado> {
    return this.limitado(
      sql`SELECT numero_compte AS cuenta, CAST(ROUND(SUM(debit) - SUM(credit), 2) AS DECIMAL(24,2)) AS saldo
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE entity = ${entidad} AND doc_date BETWEEN ${desde} AND ${hasta}
             AND LEFT(numero_compte, 1) IN ('4', '5', '6', '7')
           GROUP BY numero_compte
          HAVING ABS(SUM(debit) - SUM(credit)) >= GREATEST(1, 0.005 * SUM(CASE WHEN ${sqlEsCierreAnual()} THEN 1 ELSE 0 END))
           ORDER BY numero_compte`,
      null,
    );
  }

  /** ¿Existe el listado de la DIAN (llx_integros_radian_documento)? */
  async existeRadian(): Promise<boolean> {
    const [o] = await this.filas(sql`
      SELECT COUNT(*) AS n FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}integros_radian_documento`}`);
    return n(o?.n) > 0;
  }

  /** Documentos del listado de la DIAN emitidos en el periodo (integrosRadianDocumentos). */
  async documentosRadian(
    entidad: number,
    desde: string,
    hasta: string,
  ): Promise<DocumentoRadian[]> {
    const f = await this.filas(sql`
      SELECT rowid, cufe, tipo_documento, prefijo, folio, fecha_emision, nit_emisor, nombre_emisor,
             CAST(iva AS DECIMAL(24,8)) AS iva, CAST(total AS DECIMAL(24,8)) AS total, estado_dian,
             revisado, motivo_revision
        FROM ${t('integros_radian_documento')}
       WHERE entity = ${entidad} AND fecha_emision BETWEEN ${desde} AND ${hasta}
       ORDER BY fecha_emision, nombre_emisor, folio, rowid`);
    return f.map((o) => ({
      id: n(o.rowid),
      cufe: s(o.cufe),
      tipo: s(o.tipo_documento),
      prefijo: s(o.prefijo),
      folio: s(o.folio),
      numero: `${s(o.prefijo)}${s(o.folio)}`,
      fecha: s(o.fecha_emision),
      nitEmisor: s(o.nit_emisor),
      emisor: s(o.nombre_emisor),
      iva: s(o.iva),
      total: s(o.total),
      estadoDian: s(o.estado_dian),
      revisado: n(o.revisado),
      motivoRevision: s(o.motivo_revision),
    }));
  }

  /** Compras que pueden ser esos documentos: por CUFE o de esos proveedores. */
  async comprasCandidatas(
    entidad: number,
    cufes: string[],
    nits: string[],
  ): Promise<CompraCandidata[]> {
    if (!cufes.length && !nits.length) return [];
    const f = await this.filas(sql`
      SELECT f.rowid, f.ref, f.ref_supplier, f.fk_statut, s.siren, LOWER(TRIM(e.cufe)) AS cufe
        FROM ${t('facture_fourn')} f
        LEFT JOIN ${t('facture_fourn_extrafields')} e ON e.fk_object = f.rowid
        LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad}
         AND (${cufes.length ? sql`LOWER(TRIM(e.cufe)) IN (${lista(cufes)})` : sql`0`}
              OR ${nits.length ? sql`SUBSTRING_INDEX(s.siren, '-', 1) IN (${lista(nits)})` : sql`0`})
       ORDER BY f.rowid`);
    return f.map((o) => ({
      id: n(o.rowid),
      ref: s(o.ref),
      refProveedor: s(o.ref_supplier),
      estado: n(o.fk_statut),
      nit: s(o.siren),
      cufe: s(o.cufe),
    }));
  }
}
