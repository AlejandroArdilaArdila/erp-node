import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { CuentaPlantilla, LineaAsiento, MovimientoAsiento } from './asiento-compra.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0) || 0;
const entero = (v: unknown) =>
  v === null || v === undefined ? null : Math.trunc(Number(v)) || null;

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}

/** doc_type del libro: la factura o la nota crédito de proveedor. */
export type DocTypeCompra = 'supplier_invoice' | 'credit_note_supplier';

/** Lecturas y escrituras del asiento contable de compra (etapa 3b). */
@Injectable()
export class AsientoCompraRepositorio {
  /** La consulta de getMovimientos para supplier_invoice (sin reglas de centro de costo). */
  async lineas(tx: LegacyTx, id: number): Promise<LineaAsiento[]> {
    const r = await filas(
      tx,
      sql`SELECT fd.ref AS ref_detalle, fd.fk_remise_except, pe.fk_plantilla_contable, fde.retefuente,
                 fde.fk_activo_fijo, fde.fk_centro_costos, fex.reteiva, fex.reteica,
                 fex.retefuente AS retefuente_encabezado, fd.total_ht, fd.total_ttc, fd.pu_ht, fd.qty,
                 fd.remise_percent, fde.es_regalo, fd.tva_tx, fd.tva AS total_tva, f.ref, f.rowid, f.fk_soc,
                 f.total_ttc AS total_padre, s.code_fournisseur, cc.codigo AS codigo_cuenta_activo_fijo,
                 cc.fk_grupo_cuenta AS grupo_cuenta_activo_fijo, fde.icui, fde.ibua, fde.icl, fde.adv,
                 fde.otros_impuestos, p.label, CAST(f.datef AS CHAR) AS datef, fde.impuesto_consumo,
                 (SELECT ee.fk_centro_costos FROM ${t('stock_mouvement')} sm
                    INNER JOIN ${t('entrepot_extrafields')} ee ON ee.fk_object = sm.fk_entrepot
                   WHERE sm.fk_origin = f.rowid AND sm.origintype = 'invoice_supplier'
                     AND sm.fk_product = fd.fk_product
                   ORDER BY sm.rowid DESC LIMIT 1) AS fk_centro_costos_stock
          FROM ${t('facture_fourn_det')} fd
          LEFT JOIN ${t('product')} p ON fd.fk_product = p.rowid
          LEFT JOIN ${t('product_extrafields')} pe ON p.rowid = pe.fk_object
          LEFT JOIN ${t('facture_fourn_det_extrafields')} fde ON fd.rowid = fde.fk_object
          LEFT JOIN ${t('facture_fourn')} f ON fd.fk_facture_fourn = f.rowid
          LEFT JOIN ${t('facture_fourn_extrafields')} fex ON fex.fk_object = f.rowid
          LEFT JOIN ${t('integros_activosfijos')} iaf ON iaf.rowid = fde.fk_activo_fijo
          LEFT JOIN ${t('cuentas_contables')} cc
            ON cc.codigo COLLATE utf8mb4_general_ci = iaf.cuenta_contable_codigo
          JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          WHERE fd.fk_facture_fourn = ${id}
          ORDER BY fd.rowid`,
    );
    return r.map((f) => ({
      idFactura: n(f.rowid),
      refFactura: texto(f.ref) ?? '',
      idTercero: n(f.fk_soc),
      codigoProveedor: texto(f.code_fournisseur),
      fecha: texto(f.datef)?.slice(0, 10) ?? null,
      etiqueta: texto(f.label),
      refDetalle: texto(f.ref_detalle),
      idDescuento: n(f.fk_remise_except),
      plantilla: entero(f.fk_plantilla_contable),
      totalSinIva: n(f.total_ht),
      totalConIva: n(f.total_ttc),
      totalIva: n(f.total_tva),
      totalFactura: n(f.total_padre),
      precio: n(f.pu_ht),
      cantidad: n(f.qty),
      descuento: n(f.remise_percent),
      ivaTasa: n(f.tva_tx),
      esRegalo: n(f.es_regalo) === 1,
      retefuente: n(f.retefuente),
      retefuenteCabecera: n(f.retefuente_encabezado),
      reteiva: n(f.reteiva),
      reteica: n(f.reteica),
      icui: n(f.icui),
      ibua: n(f.ibua),
      icl: n(f.icl),
      adv: n(f.adv),
      otrosImpuestos: n(f.otros_impuestos),
      impuestoConsumo: n(f.impuesto_consumo),
      activoFijo: n(f.fk_activo_fijo),
      cuentaActivoFijo: texto(f.codigo_cuenta_activo_fijo),
      grupoActivoFijo: texto(f.grupo_cuenta_activo_fijo),
      centroCostos: entero(f.fk_centro_costos),
      centroCostosStock: entero(f.fk_centro_costos_stock),
    }));
  }

  /** Cuentas de la plantilla para el tipo de documento y la clasificación (en el orden de la tabla). */
  async cuentasPlantilla(
    tx: LegacyTx,
    plantilla: number,
    tipoDoc: number,
    clasificacion: number,
  ): Promise<CuentaPlantilla[]> {
    const r = await filas(
      tx,
      sql`SELECT pc.cuenta, COALESCE(pc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) AS grupo_cuenta,
                 cc.fk_tipo_cuenta AS tipo_cuenta, pc.naturaleza, cc.nombre
          FROM ${t('integros_plantillas_contables_cuentas')} pc
          LEFT JOIN ${t('cuentas_contables')} cc ON pc.cuenta = cc.codigo
          WHERE pc.fk_plantilla = ${String(plantilla)} AND pc.tipo_doc = ${String(tipoDoc)}
            AND pc.tipo_contribuyente = ${String(clasificacion)}
          ORDER BY pc.rowid`,
    );
    return r.map((f) => ({
      cuenta: texto(f.cuenta) ?? '',
      grupo: texto(f.grupo_cuenta) ?? '',
      tipoCuenta: n(f.tipo_cuenta),
      naturaleza: texto(f.naturaleza) === 'D' ? 'D' : 'C',
      nombre: texto(f.nombre),
    }));
  }

  /** getCuentaReteicaCiudad: cuenta de compra de la ciudad con que se liquidó el reteICA. */
  async cuentaReteicaCiudad(
    tx: LegacyTx,
    id: number,
  ): Promise<{ cuenta: string; nombre: string | null } | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rc.cuenta_contable_compra AS cuenta, cc.nombre
          FROM ${t('facture_fourn_extrafields')} fex
          INNER JOIN ${t('c_reteica_ciudad')} rc ON rc.rowid = fex.fk_reteica_ciudad
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = rc.cuenta_contable_compra
          WHERE fex.fk_object = ${id}`,
    );
    const cuenta = (texto(f?.cuenta) ?? '').trim();
    return cuenta === '' ? null : { cuenta, nombre: texto(f?.nombre) ?? '' };
  }

  /** calcularRetefuentePorLinea: la suma por línea difiere de la cabecera en menos de 1. */
  async retefuentePorLinea(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT COALESCE(SUM(ABS(fde.retefuente)), 0) AS suma_lineas,
                 ABS(COALESCE(fex.retefuente, 0)) AS encabezado
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} fex ON fex.fk_object = f.rowid
          LEFT JOIN ${t('facture_fourn_det')} fd ON fd.fk_facture_fourn = f.rowid
          LEFT JOIN ${t('facture_fourn_det_extrafields')} fde ON fde.fk_object = fd.rowid
          WHERE f.rowid = ${id}
          GROUP BY f.rowid, fex.retefuente`,
    );
    return f ? Math.abs(n(f.suma_lineas) - n(f.encabezado)) < 1 : false;
  }

  /** Fechas del asiento que ya tiene la factura (validarAsientoActualAbierto). */
  async fechasAsiento(
    tx: LegacyTx,
    id: number,
    docType: DocTypeCompra = 'supplier_invoice',
  ): Promise<Array<{ fecha: string; ref: string }>> {
    const r = await filas(
      tx,
      sql`SELECT DISTINCT CAST(doc_date AS CHAR) AS doc_date, doc_ref
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${docType} AND piece_num = ${id}`,
    );
    return r.map((f) => ({
      fecha: (texto(f.doc_date) ?? '').slice(0, 10),
      ref: texto(f.doc_ref) ?? '',
    }));
  }

  /** eliminarMovimientoAnterior. */
  async borrarAsiento(
    tx: LegacyTx,
    id: number,
    docType: DocTypeCompra = 'supplier_invoice',
  ): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${docType} AND piece_num = ${id}`,
    );
  }

  /** setAsientosContables: una fila por movimiento con valor. */
  async insertarAsiento(
    tx: LegacyTx,
    movimientos: MovimientoAsiento[],
    c: {
      fecha: string;
      fechaDocumento: string;
      idUsuario: number;
      descripcion: string;
      docType?: DocTypeCompra;
    },
  ): Promise<void> {
    const conValor = movimientos.filter((m) => m.valor > 0);
    if (conValor.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      VALUES ${sql.join(
        conValor.map(
          (
            m,
          ) => sql`(1, ${m.idFactura || 0}, ${c.fecha}, ${c.docType ?? 'supplier_invoice'}, ${m.refFactura || null},
            ${m.idFactura || null}, NULL, NULL, 0, NULL, NULL, 1, ${m.idTercero || 0}, '0',
            ${m.codigoProveedor && m.codigoProveedor !== '0' ? m.codigoProveedor : 'N/A'}, NULL, ${m.cuenta.trim() !== '' ? m.cuenta : '000000'},
            ${m.etiquetaCuenta || 'SIN CUENTA'}, ${c.descripcion}, ${m.base || 0},
            ${m.naturaleza === 'D' ? m.valor : 0}, ${m.naturaleza === 'D' ? 0 : m.valor}, NULL,
            ${m.naturaleza}, CURRENT_TIMESTAMP, ${c.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
            ${c.idUsuario}, 'AC', 'Diario de compras - compras y devoluciones',
            ${m.centroCostos || null}, ${c.fechaDocumento})`,
        ),
        sql`, `,
      )}`);
  }
}
