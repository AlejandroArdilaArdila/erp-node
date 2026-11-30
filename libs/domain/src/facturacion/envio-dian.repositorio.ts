import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado } from '@erp/database';
import { type FacturaParaEnvio, trimPhp } from './envio-dian-json.js';

/** Tablas de transacciones DIAN que envía el lote (obtenerFacturas de Dolibarr). */
export const TABLAS_TRANSACCION_DIAN = [
  'llx_facturacione_config_factura_transaccion_dian',
  'llx_facturacione_config_factura_pos_transaccion_dian',
  'llx_facturacione_config_cuenta_cobro_transaccion_dian',
] as const;
export type TablaTransaccionDian = (typeof TABLAS_TRANSACCION_DIAN)[number];

/** Documento por enviar (fila de obtenerFacturas). */
export interface TransaccionDian {
  tabla: TablaTransaccionDian;
  rowid: number;
  typeCode: string | null;
  jsonDian: string;
  idDian: string | null;
  fkFactura: number;
}

const txt = (v: unknown): string | null =>
  v === null || v === undefined
    ? null
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'bigint'
        ? String(v)
        : null;

/** Datos del envío a la DIAN en la base legado (transacciones, factura y productos). */
@Injectable()
export class EnvioDianRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Transacciones de las facturas indicadas (o pendientes, estado < 0, si no se indican). */
  async transacciones(fkFacturas?: number[]): Promise<TransaccionDian[]> {
    const out: TransaccionDian[] = [];
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      const filtro = fkFacturas
        ? fkFacturas.length
          ? `fk_factura IN (${fkFacturas.map(() => '?').join(',')})`
          : '0'
        : 'estado < 0';
      const filas = await this.consultas.filas(
        `SELECT rowid, type_code, json_dian, id_dian, fk_factura FROM ${tabla} WHERE ${filtro} ORDER BY date_creation, rowid`,
        fkFacturas ?? [],
      );
      for (const f of filas) {
        out.push({
          tabla,
          rowid: Number(f.rowid),
          typeCode: txt(f.type_code),
          jsonDian: txt(f.json_dian) ?? '',
          idDian: txt(f.id_dian),
          fkFactura: Number(f.fk_factura ?? 0),
        });
      }
    }
    return out;
  }

  /** Factura con lo que cargan fetch(), fetch_optionals() y fetch_lines() de Dolibarr; null si no existe. */
  async factura(id: number, textoLibre: string): Promise<FacturaParaEnvio | null> {
    const [f] = await this.consultas.filas(
      `SELECT f.rowid, f.type, f.total_ht, f.total_tva, f.total_ttc, f.ref_client, f.note_public,
              p.ref AS proyecto_ref, p.title AS proyecto_titulo,
              e.nota_facturacion, e.orden_compra, e.retefuente, e.reteiva, e.reteica
         FROM llx_facture f
         LEFT JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
         LEFT JOIN llx_projet p ON p.rowid = f.fk_projet AND f.fk_projet > 0
        WHERE f.rowid = ?`,
      [id],
    );
    if (!f) return null;
    const lineas = await this.consultas.filas(
      `SELECT d.fk_product, d.qty, pe.unidad_peso, pe.unidad_medida
         FROM llx_facturedet d
         LEFT JOIN llx_product_extrafields pe ON pe.fk_object = d.fk_product
        WHERE d.fk_facture = ? ORDER BY d.rang, d.rowid`,
      [id],
    );
    const retenciones = await this.consultas.filas(
      `SELECT d.total_ht, d.total_tva, de.retefuente, de.reteiva, de.ica
         FROM llx_facturedet d INNER JOIN llx_facturedet_extrafields de ON de.fk_object = d.rowid
        WHERE d.fk_facture = ?`,
      [id],
    );
    return {
      id,
      type: Number(f.type),
      totalHt: f.total_ht,
      totalTva: f.total_tva,
      totalTtc: f.total_ttc,
      refClient: txt(f.ref_client),
      notePublic: txt(f.note_public),
      proyecto:
        f.proyecto_ref !== null && f.proyecto_ref !== undefined
          ? { ref: txt(f.proyecto_ref) ?? '', title: txt(f.proyecto_titulo) }
          : null,
      extras: {
        nota_facturacion: f.nota_facturacion,
        orden_compra: f.orden_compra,
        retefuente: f.retefuente,
        reteiva: f.reteiva,
        reteica: f.reteica,
      },
      lineas: lineas.map((l) => ({
        fkProduct: l.fk_product,
        qty: l.qty,
        unidadPeso: l.unidad_peso,
        unidadMedida: l.unidad_medida,
      })),
      retencionesLineas: retenciones.map((r) => ({
        total_ht: r.total_ht,
        total_tva: r.total_tva,
        retefuente: r.retefuente,
        reteiva: r.reteiva,
        ica: r.ica,
      })),
      textoLibre,
    };
  }

  /** integrosUmEmbalajeProducto($ref): embalaje del producto por ref (recortado), o null. */
  async embalaje(ref: string): Promise<string | null> {
    if (ref === '') return null;
    const [f] = await this.consultas.filas(
      `SELECT pe.unidad_embalaje FROM llx_product p
        INNER JOIN llx_product_extrafields pe ON pe.fk_object = p.rowid
        WHERE p.ref = ? LIMIT 1`,
      [ref],
    );
    const v = trimPhp(txt(f?.unidad_embalaje) ?? '');
    return v !== '' ? v : null;
  }
}
