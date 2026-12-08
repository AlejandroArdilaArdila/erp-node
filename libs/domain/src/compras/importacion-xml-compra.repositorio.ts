import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Lo que el usuario eligió para un código del proveedor al cargar el XML. */
export interface HomologacionXml {
  /** Código del producto en el XML (sin espacios a los lados). */
  codigo: string;
  /** Descripción de la línea del XML (`label`, como integros). */
  descripcion: string;
  idProducto: number;
  /** Producto que traía la homologación de este código y NIT, si era otro: se borra. */
  idAnterior: number | null;
}

export interface ProveedorXml {
  id: number;
  nombre: string;
  esProveedor: boolean;
  activo: boolean;
}

/** Producto emparejado con una línea del XML y de dónde salió. */
export interface ProductoEmparejado {
  id: number;
  ref: string;
  nombre: string;
  iva: string;
  tipo: number;
  fuente: 'homologacion' | 'proveedor' | 'referencia' | 'codigo_barras';
}

/** Importar una factura de proveedor desde el XML de la DIAN: proveedor, duplicados, productos y CUFE. */
@Injectable()
export class ImportacionXmlCompraRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Terceros con ese NIT (con o sin dígito de verificación, sin puntos ni guiones). Corrige
   * integros: buscaba `siren LIKE '%nit'` (otro NIT que termine igual también servía) y sin
   * escapar.
   */
  async proveedoresPorNit(nit: string, dv: string | null, entity: number): Promise<ProveedorXml[]> {
    const conDv = dv && /^\d$/.test(dv) ? `${nit}${dv}` : nit;
    const f = await this.filas(
      sql`SELECT s.rowid, s.nom, s.fournisseur, s.status FROM ${t('societe')} s
           WHERE s.entity IN (0, ${entity})
             AND REGEXP_REPLACE(COALESCE(s.siren, ''), '[^0-9]', '') IN (${nit}, ${conDv})
           ORDER BY s.fournisseur DESC, s.status DESC, s.rowid`,
    );
    return f.map((x) => ({
      id: n(x.rowid),
      nombre: texto(x.nom) ?? '',
      esProveedor: n(x.fournisseur) === 1,
      activo: n(x.status) === 1,
    }));
  }

  /** Facturas del mismo proveedor con ese número o con el mismo CUFE (integros solo miraba el número). */
  async duplicadas(
    idProveedor: number,
    numero: string,
    cufe: string | null,
  ): Promise<Array<{ id: number; ref: string }>> {
    const f = await this.filas(
      sql`SELECT f.rowid, f.ref FROM ${t('facture_fourn')} f
            LEFT JOIN ${t('facture_fourn_extrafields')} fe ON fe.fk_object = f.rowid
           WHERE (f.fk_soc = ${idProveedor} AND f.ref_supplier = ${numero})
              OR (${cufe ?? ''} <> '' AND fe.cufe = ${cufe ?? ''})
           ORDER BY f.rowid`,
    );
    return f.map((x) => ({ id: n(x.rowid), ref: texto(x.ref) ?? '' }));
  }

  /**
   * Producto de cada código del proveedor, en este orden: homologación de integros con su NIT
   * (`llx_productos_homologados`), referencia del proveedor en sus precios de compra, referencia
   * del producto y código de barras (integros no miraba los dos del medio ni el de barras, y sí el
   * nombre del producto, que no es único).
   */
  async emparejar(
    codigos: string[],
    idProveedor: number,
    nit: string,
    entity: number,
  ): Promise<Map<string, ProductoEmparejado>> {
    const r = new Map<string, ProductoEmparejado>();
    const unicos = [...new Set(codigos.filter((c) => c !== ''))];
    if (unicos.length === 0) return r;
    const lista = sql.join(
      unicos.map((c) => sql`${c}`),
      sql`, `,
    );
    const consultas: Array<[ProductoEmparejado['fuente'], SQL]> = [
      [
        'homologacion',
        sql`SELECT h.fk_ref_facture AS codigo, p.rowid, p.ref, p.label, p.tva_tx, p.fk_product_type
              FROM ${t('productos_homologados')} h JOIN ${t('product')} p ON p.rowid = h.fk_product
             WHERE h.fk_ref_facture IN (${lista}) AND (h.nit_proveedor = ${nit} OR h.nit_proveedor IS NULL)
               AND p.entity IN (0, ${entity})
             ORDER BY h.nit_proveedor IS NULL, h.fecha_ultima_homologacion DESC, h.rowid DESC`,
      ],
      [
        'proveedor',
        sql`SELECT pfp.ref_fourn AS codigo, p.rowid, p.ref, p.label, p.tva_tx, p.fk_product_type
              FROM ${t('product_fournisseur_price')} pfp JOIN ${t('product')} p ON p.rowid = pfp.fk_product
             WHERE pfp.ref_fourn IN (${lista}) AND pfp.fk_soc = ${idProveedor} AND p.entity IN (0, ${entity})
             ORDER BY pfp.datec DESC, pfp.rowid DESC`,
      ],
      [
        'referencia',
        sql`SELECT p.ref AS codigo, p.rowid, p.ref, p.label, p.tva_tx, p.fk_product_type
              FROM ${t('product')} p WHERE p.ref IN (${lista}) AND p.entity IN (0, ${entity})`,
      ],
      [
        'codigo_barras',
        sql`SELECT p.barcode AS codigo, p.rowid, p.ref, p.label, p.tva_tx, p.fk_product_type
              FROM ${t('product')} p WHERE p.barcode IN (${lista}) AND p.entity IN (0, ${entity})
             ORDER BY p.tosell DESC, p.rowid`,
      ],
    ];
    for (const [fuente, consulta] of consultas) {
      let encontradas: Fila[];
      try {
        encontradas = await this.filas(consulta);
      } catch (e) {
        // La tabla de homologaciones es de integros (cargue de facturas): puede no existir.
        if (fuente === 'homologacion') continue;
        throw e;
      }
      for (const f of encontradas) {
        const codigo = texto(f.codigo);
        if (!codigo || r.has(codigo)) continue;
        r.set(codigo, {
          id: n(f.rowid),
          ref: texto(f.ref) ?? '',
          nombre: texto(f.label) ?? '',
          iva: texto(f.tva_tx) ?? '0',
          tipo: n(f.fk_product_type),
          fuente,
        });
      }
      if (unicos.every((c) => r.has(c))) break;
    }
    return r;
  }

  /** CUFE y QR del XML en la factura creada (extrafields de integros, como su cargue). */
  async guardarCufe(id: number, cufe: string | null, qr: string | null): Promise<void> {
    await this.db.execute(
      sql`INSERT INTO ${t('facture_fourn_extrafields')} (fk_object, cufe, qr) VALUES (${id}, ${cufe}, ${qr})
          ON DUPLICATE KEY UPDATE cufe = VALUES(cufe), qr = VALUES(qr)`,
    );
  }

  /**
   * Guarda la homologación código del proveedor → producto en `llx_productos_homologados`, con
   * las mismas claves que integros (setProdFactures): producto + referencia del XML + NIT. Si ya
   * existe se actualiza la fecha y la descripción; si no, se inserta. Si el código venía
   * homologado a otro producto de este NIT, esa fila se borra (eliminarHomologacionAnterior); las
   * históricas sin NIT no se tocan porque pueden ser de otros proveedores.
   */
  async guardarHomologacion(
    tx: LegacyTx,
    h: HomologacionXml,
    nit: string,
    ahora: string,
  ): Promise<'insertada' | 'actualizada'> {
    const label = h.descripcion.slice(0, 128);
    // integros: tipo 1 producto, 2 servicio; origen 1 = por la referencia del producto.
    const tipo = sql`(SELECT IF(p.fk_product_type = 1, 2, 1) FROM ${t('product')} p WHERE p.rowid = ${h.idProducto})`;
    const [r] = await tx.execute(
      sql`UPDATE ${t('productos_homologados')}
             SET label = ${label}, tipo = ${tipo}, fk_homologado = ${h.idProducto},
                 fk_ref_facture = ${h.codigo}, origen_homologacion = 1,
                 fecha_ultima_homologacion = ${ahora}
           WHERE fk_product = ${h.idProducto} AND nit_proveedor = ${nit}
             AND TRIM(fk_ref_facture) = ${h.codigo}`,
    );
    const actualizadas = (r as unknown as { affectedRows: number }).affectedRows;
    if (actualizadas === 0) {
      await tx.execute(
        sql`INSERT INTO ${t('productos_homologados')}
              (fk_product, fk_homologado, label, tipo, fk_ref_facture, origen_homologacion,
               nit_proveedor, fecha_ultima_homologacion)
            VALUES (${h.idProducto}, ${h.idProducto}, ${label}, ${tipo}, ${h.codigo}, 1, ${nit}, ${ahora})`,
      );
    }
    if (h.idAnterior !== null && h.idAnterior !== h.idProducto) {
      await tx.execute(
        sql`DELETE FROM ${t('productos_homologados')}
             WHERE fk_product = ${h.idAnterior} AND TRIM(fk_ref_facture) = ${h.codigo}
               AND nit_proveedor = ${nit}`,
      );
    }
    return actualizadas === 0 ? 'insertada' : 'actualizada';
  }
}
