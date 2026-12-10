import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { CuentaPorPagar, MovimientoEgreso } from './asiento-egreso.js';
import { PAGADO_FACTURA_PROVEEDOR } from './facturas-proveedor.repositorio.js';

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
/** Comparación de códigos de cuenta entre tablas con collations distintas (como integros). */
const MISMA_CUENTA = (a: SQL, b: SQL) =>
  sql`CONVERT(${a} USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(${b} USING utf8mb4) COLLATE utf8mb4_general_ci`;

/** Descuento global % de una orden de compra vinculada a la factura (se aplica en el egreso). */
export interface DescuentoDeOrden {
  ref: string;
  porcentaje: string;
  nota: string | null;
}

export interface FacturaParaPagar {
  id: number;
  ref: string;
  refProveedor: string | null;
  tipo: number;
  estado: number;
  pagada: boolean;
  /** close_code: pagada por abandono o descuento (no se reabre sola). */
  cerradaConCodigo: boolean;
  idTercero: number;
  fecha: string | null;
  vencimiento: string | null;
  /** total_ttc (ya sin retenciones en esta instalación), 8 decimales. */
  total: string;
  subtotal: string;
  /** Egresos validados y descuentos aplicados. */
  pagado: string;
  cuentaCobro: boolean;
  centroCostos: number | null;
}

export interface CuentaBancariaEgreso {
  id: number;
  nombre: string;
  cerrada: boolean;
  /** courant = 2: caja (efectivo). */
  caja: boolean;
  numeroCuenta: string | null;
  contable: { codigo: string; nombre: string | null; grupo: number | null } | null;
}

/**
 * Saldo de un anticipo a proveedor (egreso tipo 2, alias `a`): su valor menos lo aplicado por egresos
 * validados (integros_comprobantes_egresos_anticipos) y por notas contables ('aplica'). Corrige
 * integros: contaba lo consumido con integros_paiement_rel, que no dice qué anticipo se usó (dos
 * anticipos en un egreso quedaban consumidos dos veces).
 */
export const SALDO_ANTICIPO_PROVEEDOR = `(a.amount
  - COALESCE((SELECT SUM(cea.amount) FROM ${P}integros_comprobantes_egresos_anticipos cea
      JOIN ${P}integros_comprobantes_egresos ap ON ap.rowid = cea.fk_egreso
      WHERE cea.fk_anticipo = a.rowid AND ap.estado = 10 AND ap.rowid <> a.rowid), 0)
  - COALESCE((SELECT SUM(nca.monto) FROM ${P}integros_nota_contable_anticipos nca
      WHERE nca.fk_anticipo = a.rowid AND nca.proveedor = 1 AND nca.accion = 'aplica'), 0))`;

export interface AnticipoProveedor {
  id: number;
  ref: string;
  fecha: string | null;
  idTercero: number;
  total: string;
  saldo: string;
  observacion: string | null;
}

/** Acceso del pago de facturas de proveedor con comprobante de egreso de integros. */
@Injectable()
export class EgresosProveedorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { insertId: number }).insertId;
  }

  // ── Datos de apoyo ──────────────────────────────────────────────────────────────────────

  private mapearFactura(f: Fila): FacturaParaPagar {
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier),
      tipo: n(f.type),
      estado: n(f.fk_statut),
      pagada: n(f.paye) === 1,
      cerradaConCodigo: (texto(f.close_code) ?? '') !== '',
      idTercero: n(f.fk_soc),
      fecha: texto(f.datef),
      vencimiento: texto(f.vence),
      total: texto(f.total) ?? '0',
      subtotal: texto(f.subtotal) ?? '0',
      pagado: texto(f.pagado) ?? '0',
      cuentaCobro: n(f.cuenta_cobro) === 1,
      centroCostos: n(f.fk_centro_costos) || null,
    };
  }

  private columnasFactura() {
    return sql.raw(`f.rowid, f.ref, f.ref_supplier, f.type, f.fk_statut, f.paye, f.close_code, f.fk_soc,
      DATE_FORMAT(f.datef, '%Y-%m-%d') AS datef, DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vence,
      CAST(f.total_ttc AS DECIMAL(24,8)) AS total, CAST(f.total_ht AS DECIMAL(24,8)) AS subtotal,
      CAST(${PAGADO_FACTURA_PROVEEDOR} AS DECIMAL(24,8)) AS pagado,
      ef.cuenta_cobro, ef.fk_centro_costos`);
  }

  /** Facturas con lo ya pagado; bloqueadas en orden de id si `bloquear` (dos pagos a la vez). */
  async facturas(
    ej: LegacyEjecutor,
    ids: number[],
    entidad: number,
    bloquear: boolean,
  ): Promise<FacturaParaPagar[]> {
    if (ids.length === 0) return [];
    const orden = [...ids].sort((a, b) => a - b);
    if (bloquear) {
      await ej.execute(
        sql`SELECT rowid FROM ${t('facture_fourn')} WHERE rowid IN (${lista(orden)}) ORDER BY rowid FOR UPDATE`,
      );
    }
    const filas = await this.filas(
      ej,
      sql`SELECT ${this.columnasFactura()}
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} ef ON ef.fk_object = f.rowid
          WHERE f.rowid IN (${lista(orden)}) AND f.entity IN (0, ${entidad})
          ORDER BY f.rowid`,
    );
    return filas.map((f) => this.mapearFactura(f));
  }

  /** Facturas estándar validadas y sin pagar del proveedor, de la más antigua a la más nueva. */
  async pendientesDeProveedor(idProveedor: number, entidad: number): Promise<FacturaParaPagar[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${this.columnasFactura()}
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} ef ON ef.fk_object = f.rowid
          WHERE f.fk_soc = ${idProveedor} AND f.entity IN (0, ${entidad})
            AND f.fk_statut = 1 AND f.paye = 0 AND f.type = 0
          ORDER BY f.datef, f.ref
          LIMIT 300`,
    );
    return filas.map((f) => this.mapearFactura(f));
  }

  /**
   * Descuento global % de las órdenes de compra vinculadas a cada factura (columna propia
   * erp_descuento_global: no cambia los totales ni el costo, se aplica en el egreso), con la nota
   * pública de la orden. Una factura pendiente no lo tiene tomado: el descuento salda la factura.
   */
  async descuentosDeOrdenes(idsFacturas: number[]): Promise<Map<number, DescuentoDeOrden[]>> {
    const salida = new Map<number, DescuentoDeOrden[]>();
    if (idsFacturas.length === 0) return salida;
    const filas = await this.filas(
      this.db,
      sql`SELECT ee.fk_target AS factura, o.ref, CAST(o.erp_descuento_global AS CHAR) AS porcentaje,
                 o.note_public
          FROM ${t('element_element')} ee
          JOIN ${t('commande_fournisseur')} o ON o.rowid = ee.fk_source
          WHERE ee.sourcetype = 'order_supplier' AND ee.targettype = 'invoice_supplier'
            AND ee.fk_target IN (${lista(idsFacturas)}) AND o.erp_descuento_global > 0
          ORDER BY ee.fk_target, o.ref`,
    );
    for (const f of filas) {
      const id = n(f.factura);
      salida.set(id, [
        ...(salida.get(id) ?? []),
        {
          ref: texto(f.ref) ?? '',
          porcentaje: texto(f.porcentaje) ?? '0',
          nota: texto(f.note_public),
        },
      ]);
    }
    return salida;
  }

  /**
   * Notas crédito validadas del proveedor con saldo por aplicar (las pagadas ya se aplicaron del
   * todo), con la ref. de la factura que corrigen.
   */
  async notasDeProveedor(
    idProveedor: number,
    entidad: number,
  ): Promise<Array<FacturaParaPagar & { origen: string | null }>> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${this.columnasFactura()},
                 (SELECT o.ref FROM ${t('facture_fourn')} o WHERE o.rowid = f.fk_facture_source) AS origen
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} ef ON ef.fk_object = f.rowid
          WHERE f.fk_soc = ${idProveedor} AND f.entity IN (0, ${entidad})
            AND f.fk_statut = 1 AND f.paye = 0 AND f.type = 2
          ORDER BY f.datef, f.ref
          LIMIT 100`,
    );
    return filas.map((f) => ({ ...this.mapearFactura(f), origen: texto(f.origen) }));
  }

  async proveedor(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT s.rowid, s.nom, s.code_client, se.clasificacion_tributaria
          FROM ${t('societe')} s LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid
          WHERE s.rowid = ${id}`,
    );
    return f
      ? {
          id: n(f.rowid),
          nombre: texto(f.nom) ?? '',
          codigoCliente: texto(f.code_client),
          clasificacion: n(f.clasificacion_tributaria),
        }
      : null;
  }

  private mapearCuenta(f: Fila): CuentaBancariaEgreso {
    return {
      id: n(f.rowid),
      nombre: texto(f.label) ?? '',
      cerrada: n(f.clos) !== 0,
      caja: n(f.courant) === 2,
      numeroCuenta: texto(f.account_number),
      contable: texto(f.codigo)
        ? { codigo: texto(f.codigo) ?? '', nombre: texto(f.nombre), grupo: n(f.grupo) || null }
        : null,
    };
  }

  private consultaCuentas(condicion: SQL) {
    return sql`SELECT ba.rowid, ba.label, ba.clos, ba.courant, ba.account_number,
                      cc.codigo, cc.nombre, cc.fk_grupo_cuenta AS grupo
               FROM ${t('bank_account')} ba
               LEFT JOIN ${t('cuentas_contables')} cc ON ${MISMA_CUENTA(sql`cc.codigo`, sql`ba.account_number`)}
               WHERE ${condicion}
               ORDER BY ba.label, ba.rowid`;
  }

  /** Cuentas bancarias abiertas (de dónde sale el dinero). */
  async cuentasBancarias(entidad: number): Promise<CuentaBancariaEgreso[]> {
    const filas = await this.filas(
      this.db,
      this.consultaCuentas(sql`ba.clos = 0 AND ba.entity IN (0, ${entidad})`),
    );
    // Una cuenta contable repetida en cuentas_contables no duplica la cuenta bancaria.
    const vistas = new Set<number>();
    return filas
      .map((f) => this.mapearCuenta(f))
      .filter((c) => (vistas.has(c.id) ? false : (vistas.add(c.id), true)));
  }

  async cuentasBancariasPorId(
    ej: LegacyEjecutor,
    ids: number[],
    entidad: number,
  ): Promise<CuentaBancariaEgreso[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      this.consultaCuentas(sql`ba.rowid IN (${lista(ids)}) AND ba.entity IN (0, ${entidad})`),
    );
    const vistas = new Set<number>();
    return filas
      .map((f) => this.mapearCuenta(f))
      .filter((c) => (vistas.has(c.id) ? false : (vistas.add(c.id), true)));
  }

  /** Código del modo de pago (c_paiement) de PREDEFINED_PAYMENT_MODE: fk_type de la línea de banco. */
  async codigoModoPago(ej: LegacyEjecutor, id: number): Promise<string | null> {
    if (!(id > 0)) return null;
    const [f] = await this.filas(ej, sql`SELECT code FROM ${t('c_paiement')} WHERE id = ${id}`);
    return texto(f?.code);
  }

  /** Id del modo de pago por su código (c_paiement), para el pago de Dolibarr sin PREDEFINED_PAYMENT_MODE. */
  async idModoPago(ej: LegacyEjecutor, codigo: string): Promise<number | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT id FROM ${t('c_paiement')} WHERE code = ${codigo} ORDER BY active DESC, id LIMIT 1`,
    );
    return f ? n(f.id) : null;
  }

  // ── Pago de Dolibarr del egreso (convivencia con integros) ──────────────────────────────

  /**
   * Siguiente SPAYaamm-nnnn como mod_supplier_payment_bronan: contador global (MAX de todos los
   * SPAY de la entidad), el aamm de la fecha del pago.
   */
  async siguienteRefPagoProveedor(
    ej: LegacyEjecutor,
    aamm: string,
    entity: number,
  ): Promise<string> {
    const [f] = await this.filas(
      ej,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM 10) AS SIGNED)) AS m FROM ${t('paiementfourn')}
          WHERE ref LIKE 'SPAY____-%' AND entity = ${entity}`,
    );
    const siguiente = n(f?.m) + 1;
    return `SPAY${aamm}-${siguiente > 9999 ? String(siguiente) : String(siguiente).padStart(4, '0')}`;
  }

  /**
   * PaiementFourn::create de un documento (una factura o una nota crédito, con su valor) más la
   * fila de integros_paiement_rel (registrarRelacionPago, naturaleza normal). Sin línea de banco
   * propia (fk_bank 0): el dinero ya salió con las líneas del egreso.
   */
  async pagoDolibarr(
    ej: LegacyEjecutor,
    a: {
      ref: string;
      entity: number;
      ahora: string;
      fechaPago: string;
      valor: string;
      idModo: number;
      refEgreso: string;
      idEgreso: number;
      idFactura: number;
      notaCredito: boolean;
      idUsuario: number;
    },
  ): Promise<number> {
    const idPago = await this.insertar(
      ej,
      sql`INSERT INTO ${t('paiementfourn')} (ref, entity, datec, datep, amount, multicurrency_amount,
            fk_paiement, num_paiement, note, fk_user_author, fk_bank)
          VALUES (${a.ref}, ${a.entity}, ${a.ahora}, ${a.fechaPago}, ${a.valor}, ${a.valor}, ${a.idModo},
            ${a.refEgreso}, ${a.refEgreso}, ${a.idUsuario}, 0)`,
    );
    await ej.execute(
      sql`INSERT INTO ${t('paiementfourn_facturefourn')} (fk_facturefourn, fk_paiementfourn, amount,
            multicurrency_amount, multicurrency_code, multicurrency_tx)
          SELECT f.rowid, ${idPago}, ${a.valor}, ${a.valor}, f.multicurrency_code, COALESCE(f.multicurrency_tx, 1)
            FROM ${t('facture_fourn')} f WHERE f.rowid = ${a.idFactura}`,
    );
    await ej.execute(
      sql`INSERT INTO ${t('integros_paiement_rel')} (fk_documento, tipo_documento, fk_paiement, tipo_paiement,
            fk_factura, tipo_factura, monto, naturaleza, fk_documento_cruzado, tipo_documento_cruzado,
            fk_user_creation, date_creation)
          VALUES (${a.idEgreso}, 1, ${idPago}, 'supplier', ${a.idFactura},
            ${a.notaCredito ? 'credit_note_supplier' : 'supplier_invoice'}, ${a.valor}, 'normal', NULL, NULL,
            ${a.idUsuario}, ${a.ahora})`,
    );
    return idPago;
  }

  // ── Cuenta por pagar (getCuentasFacturaAsiento y respaldos de integros) ──────────────────

  /** Cuentas 22xx y 2335xx con saldo en el asiento de la factura, de mayor a menor saldo. */
  async cuentasPorPagarDelAsiento(
    ej: LegacyEjecutor,
    idFactura: number,
    ref: string,
  ): Promise<CuentaPorPagar[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT b.numero_compte AS codigo, MAX(cc.nombre) AS nombre, MAX(cc.fk_grupo_cuenta) AS grupo,
                 CAST(ABS(SUM(b.debit) - SUM(b.credit)) AS DECIMAL(24,8)) AS neto
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('cuentas_contables')} cc ON ${MISMA_CUENTA(sql`cc.codigo`, sql`b.numero_compte`)}
          WHERE b.fk_doc = ${idFactura}
            AND ${MISMA_CUENTA(sql`b.doc_ref`, sql`${ref}`)}
            AND b.doc_type IN ('supplier_invoice', 'credit_note_supplier', 'saldo_inicial')
            AND (b.numero_compte LIKE '22%' OR b.numero_compte LIKE '2335%')
          GROUP BY b.numero_compte
          HAVING ABS(SUM(b.debit) - SUM(b.credit)) > 0.005
          ORDER BY ABS(SUM(b.debit) - SUM(b.credit)) DESC`,
    );
    return filas.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      nombre: texto(f.nombre),
      grupo: n(f.grupo) || null,
      neto: texto(f.neto) ?? '0',
    }));
  }

  /** Cuentas por pagar (tipo de cuenta 13 o 14) de la plantilla contable de sus productos. */
  async cuentasPorPagarDePlantilla(
    ej: LegacyEjecutor,
    f: { id: number; tipo: number; cuentaCobro: boolean },
    clasificacion: number,
  ): Promise<CuentaPorPagar[]> {
    const tipoDoc = f.tipo === 2 ? 5 : f.tipo === 0 && f.cuentaCobro ? 3 : 1;
    const filas = await this.filas(
      ej,
      sql`SELECT cc.codigo, MAX(cc.nombre) AS nombre, MAX(cc.fk_grupo_cuenta) AS grupo
          FROM ${t('facture_fourn_det')} d
          JOIN ${t('product_extrafields')} pe ON pe.fk_object = d.fk_product
          JOIN ${t('integros_plantillas_contables_cuentas')} pcc ON pcc.fk_plantilla = pe.fk_plantilla_contable
            AND pcc.tipo_doc = ${tipoDoc} AND pcc.tipo_contribuyente = ${clasificacion}
          JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta AND cc.fk_tipo_cuenta IN (13, 14)
          WHERE d.fk_facture_fourn = ${f.id}
          GROUP BY cc.codigo ORDER BY cc.codigo`,
    );
    return filas.map((x) => ({
      codigo: texto(x.codigo) ?? '',
      nombre: texto(x.nombre),
      grupo: n(x.grupo) || null,
      neto: null,
    }));
  }

  /** Cuenta del asiento de saldo inicial de la factura (getCuentaSaldoInicialFactura, clase 2). */
  async cuentaSaldoInicial(
    ej: LegacyEjecutor,
    idFactura: number,
    ref: string,
  ): Promise<CuentaPorPagar | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT b.numero_compte AS codigo, MAX(cc.nombre) AS nombre, MAX(cc.fk_grupo_cuenta) AS grupo
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('cuentas_contables')} cc ON ${MISMA_CUENTA(sql`cc.codigo`, sql`b.numero_compte`)}
          WHERE b.doc_type = 'saldo_inicial' AND b.fk_doc = ${idFactura}
            AND ${MISMA_CUENTA(sql`b.doc_ref`, sql`${ref}`)}
            AND b.numero_compte LIKE '2%'
          GROUP BY b.numero_compte
          ORDER BY ABS(SUM(b.debit) - SUM(b.credit)) DESC LIMIT 1`,
    );
    return f && texto(f.codigo)
      ? {
          codigo: texto(f.codigo) ?? '',
          nombre: texto(f.nombre),
          grupo: n(f.grupo) || null,
          neto: null,
          saldoInicial: true,
        }
      : null;
  }

  // ── Comprobante de egreso ───────────────────────────────────────────────────────────────

  /** guardarPago (INSERT del encabezado) con estado 0 y ref (PROVn). */
  async crearEgreso(
    tx: LegacyEjecutor,
    a: {
      idProveedor: number;
      total: string;
      observacion: string;
      fecha: string;
      idUsuario: number;
      ahora: string;
      /** 1 pago (por defecto), 2 anticipo, 3 libre. */
      tipo?: 1 | 2 | 3;
      /** tipo_fk_soc: 1 cliente, 2 proveedor (por defecto), 3 usuario. */
      tipoTercero?: 1 | 2 | 3;
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('integros_comprobantes_egresos')} (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement,
            tipo, amount, fk_medio_pago, observacion, estado, fecha_recibido, fk_user_creat, date_creation,
            fk_user_modif, date_modif)
          VALUES ('(PROV)', 1, ${a.ahora}, ${a.idProveedor}, ${String(a.tipoTercero ?? 2)}, NULL, ${a.tipo ?? 1},
            ${a.total}, NULL, ${a.observacion}, 0,
            ${a.fecha}, ${a.idUsuario}, ${a.ahora}, ${a.idUsuario}, ${a.ahora})`,
    );
    await tx.execute(
      sql`UPDATE ${t('integros_comprobantes_egresos')} SET ref = ${`(PROV${id})`} WHERE rowid = ${id}`,
    );
    return id;
  }

  async detalleEgreso(tx: LegacyEjecutor, idEgreso: number, idFactura: number, valor: string) {
    await tx.execute(
      sql`INSERT INTO ${t('integros_comprobantes_egresos_detail')} (fk_egreso, fk_facture, fk_nota_contable,
            fk_cuenta_contable, fk_ncm_mov, fk_nomina_liquidador, fk_saldo_inicial, amount, fk_metodo_pago)
          VALUES (${idEgreso}, ${idFactura}, 0, NULL, NULL, NULL, NULL, ${valor}, NULL)`,
    );
  }

  async metodoEgreso(
    tx: LegacyEjecutor,
    a: { idEgreso: number; idCuenta: number; valor: string; cuentaContable: string | null },
  ) {
    await tx.execute(
      sql`INSERT INTO ${t('integros_comprobantes_egresos_metodos_pago')} (fk_egreso, entity, amount,
            fk_metodo_pago, cuenta_contable_ingreso)
          VALUES (${a.idEgreso}, 1, ${a.valor}, ${a.idCuenta}, ${a.cuentaContable})`,
    );
  }

  /** Refs de egreso que encajan con el patrón LIKE de la máscara (para el consecutivo). */
  async refsEgreso(tx: LegacyEjecutor, patronLike: string): Promise<string[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT ref FROM ${t('integros_comprobantes_egresos')} WHERE ref LIKE ${patronLike}`,
    );
    return filas.map((f) => texto(f.ref) ?? '');
  }

  /** validarPago: ref definitiva y estado 10. */
  async validarEgreso(
    tx: LegacyEjecutor,
    a: { id: number; ref: string; idUsuario: number; ahora: string },
  ) {
    await tx.execute(
      sql`UPDATE ${t('integros_comprobantes_egresos')}
          SET ref = ${a.ref}, estado = 10, fk_user_modif = ${a.idUsuario}, date_modif = ${a.ahora}, tms = ${a.ahora}
          WHERE rowid = ${a.id}`,
    );
  }

  /** setAsientosContables con doc_type certificado_egreso (diario y columnas como integros). */
  async asiento(
    tx: LegacyEjecutor,
    a: {
      idEgreso: number;
      ref: string;
      fecha: string;
      fechaDocumento: string;
      idProveedor: number;
      descripcion: string;
      idUsuario: number;
      movimientos: MovimientoEgreso[];
      /** tipo_tercero del asiento (tipo_fk_soc del egreso): 2 por defecto. */
      tipoTercero?: 1 | 2 | 3;
    },
  ): Promise<void> {
    if (a.movimientos.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      VALUES ${sql.join(
        a.movimientos.map((m) => {
          // setAsientosContables: "texto(n)" en el detalle → detalle "texto" y cantidad n.
          const d = m.detalle ? /^(.*)\((\d+)\)$/.exec(m.detalle) : null;
          const detalle = d ? (d[1] ?? '').trim() : m.detalle || null;
          const cantidad = d ? Number(d[2]) : null;
          return sql`(1, ${a.idEgreso}, ${a.fecha}, 'certificado_egreso', ${a.ref}, ${m.fkDoc || null},
            ${m.amarreRef || null}, ${m.amarreTipo || null}, 0, ${detalle || null}, ${cantidad}, ${m.tercero?.tipo ?? a.tipoTercero ?? 2}, ${m.tercero?.id ?? (a.idProveedor || 0)}, '0',
            ${m.subcuenta || 'N/A'}, NULL, ${m.cuenta.trim() !== '' ? m.cuenta : '000000'},
            ${m.nombre || 'SIN CUENTA'}, ${m.etiqueta || a.descripcion}, ${m.base || 0},
            ${m.naturaleza === 'D' ? m.valor : 0}, ${m.naturaleza === 'D' ? 0 : m.valor}, NULL, ${m.naturaleza},
            CURRENT_TIMESTAMP, ${a.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${a.idUsuario}, 'AC',
            'Diario de compras - compras y devoluciones', ${m.centroCostos || null}, ${a.fechaDocumento})`;
        }),
        sql`, `,
      )}`);
  }

  /**
   * Salida de dinero de una cuenta bancaria (Account::addline): una línea por medio de pago, con la
   * ref del egreso en num_chq y enlazada al egreso (payment_egreso_libre, la convención de integros
   * para los egresos sin pago de Dolibarr) y al proveedor.
   */
  async lineaBanco(
    tx: LegacyEjecutor,
    a: {
      idEgreso: number;
      ref: string;
      idCuenta: number;
      fecha: string;
      valor: string;
      codigoModo: string;
      idProveedor: number;
      nombreProveedor: string;
      idUsuario: number;
      ahora: string;
      /** Etiqueta de la línea (por defecto la del pago a proveedor). */
      etiqueta?: string;
      /** Enlace al tercero: proveedor (por defecto), cliente o usuario. */
      tipoTercero?: 1 | 2 | 3;
      /** Valor con signo (entrada positiva): por defecto, salida de `valor`. */
      monto?: string;
    },
  ): Promise<number> {
    const tercero =
      a.tipoTercero === 3
        ? { url: '/user/card.php?id=', tipo: 'user' }
        : a.tipoTercero === 1
          ? { url: '/societe/card.php?socid=', tipo: 'company' }
          : { url: '/fourn/card.php?socid=', tipo: 'company' };
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('bank')} (datec, tms, datev, dateo, amount, label, fk_account, fk_user_author, fk_type,
            num_chq, numero_compte, rappro, fk_bordereau, position, banque, emetteur)
          VALUES (${a.ahora}, ${a.ahora}, ${a.fecha}, ${a.fecha}, ${a.monto ?? `-${a.valor}`},
            ${a.etiqueta ?? '(SupplierInvoicePayment)'},
            ${a.idCuenta}, ${a.idUsuario}, ${a.codigoModo}, ${a.ref}, '', 0, 0, 0, NULL, NULL)`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idEgreso}, '/custom/integros/src/contabilidad/egresos_form.php?id=', ${a.ref}, 'payment_egreso_libre'),
                 (${id}, ${a.idProveedor}, ${tercero.url}, ${a.nombreProveedor}, ${tercero.tipo})`,
    );
    return id;
  }

  /** FactureFournisseur::setPaid. */
  async marcarPagada(tx: LegacyEjecutor, idFactura: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('facture_fourn')}
          SET fk_statut = 2, paye = 1, fk_user_closing = ${idUsuario}, date_closing = ${ahora}
          WHERE rowid = ${idFactura}`,
    );
  }

  async auditoriaEgreso(
    tx: LegacyEjecutor,
    a: {
      idEgreso: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element, fk_actioncomm,
            fk_user, datec, cambios)
          VALUES ('egresos', '/custom/integros/src/contabilidad/egresos_form.php#otros',
            'integros_comprobantes_egresos', ${a.idEgreso}, NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`,
    );
  }

  // ── Descuento por pronto pago (4c) ─────────────────────────────────────────────────────

  /** Cuenta del PUC (la primera si el código está repetido). */
  async cuentaPuc(ej: LegacyEjecutor, codigo: string) {
    const [f] = await this.filas(
      ej,
      sql`SELECT cc.codigo, cc.nombre, cc.fk_grupo_cuenta FROM ${t('cuentas_contables')} cc
          WHERE ${MISMA_CUENTA(sql`cc.codigo`, sql`${codigo}`)} ORDER BY cc.rowid LIMIT 1`,
    );
    return f
      ? {
          codigo: texto(f.codigo) ?? codigo,
          nombre: texto(f.nombre),
          grupo: f.fk_grupo_cuenta === null ? null : n(f.fk_grupo_cuenta),
        }
      : null;
  }

  /** Saldo por cuenta del asiento de la factura (la consulta de integrosMovimientosDescuentoPago). */
  async asientoFactura(ej: LegacyEjecutor, idFactura: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT b.numero_compte AS cuenta, MAX(b.label_compte) AS nombre, IFNULL(cc.fk_grupo_cuenta, 0) AS grupo,
                 CAST(SUM(b.debit - b.credit) AS DECIMAL(24,8)) AS neto,
                 CAST(SUM(b.debit) AS DECIMAL(24,8)) AS deb, CAST(SUM(b.credit) AS DECIMAL(24,8)) AS cre
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('cuentas_contables')} cc ON ${MISMA_CUENTA(sql`cc.codigo`, sql`b.numero_compte`)}
          WHERE b.fk_doc = ${idFactura} AND b.doc_type IN ('supplier_invoice')
          GROUP BY b.numero_compte, cc.fk_grupo_cuenta
          ORDER BY MIN(b.rowid)`,
    );
    return filas.map((f) => ({
      cuenta: texto(f.cuenta) ?? '',
      nombre: texto(f.nombre) ?? '',
      grupo: n(f.grupo),
      neto: texto(f.neto) ?? '0',
      debito: texto(f.deb) ?? '0',
      credito: texto(f.cre) ?? '0',
    }));
  }

  /** insertarLineaLibrePago: línea contable libre del egreso. */
  async movimientoEgreso(
    tx: LegacyEjecutor,
    m: {
      idEgreso: number;
      cuenta: string;
      detalle: string;
      descripcion: string;
      debito: string;
      credito: string;
      idFactura: number | null;
      base?: string | null;
      /** Banco de la línea cuando su cuenta contable es de varias cuentas bancarias. */
      idCuentaBancaria?: number | null;
      /**
       * Tercero propio de la línea (columnas fk_soc y tipo_tercero de integros reinicializado; quien
       * lo usa revisa antes que existan).
       */
      tercero?: { tipo: 2 | 3; id: number } | null;
      centroCostos?: number | null;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_comprobantes_egresos_movimientos')} (fk_egreso, fk_cuenta_contable, detalle,
            base, tipo_detalle, fk_doc, descripcion, debito, credito, fk_centro_costos
            ${m.idCuentaBancaria ? sql`, fk_bank_account` : sql``}
            ${m.tercero ? sql`, fk_soc, tipo_tercero` : sql``})
          VALUES (${m.idEgreso}, ${m.cuenta}, ${m.detalle}, ${m.base ?? null}, ${m.idFactura ? 'supplier_invoice' : null},
            ${m.idFactura}, ${m.descripcion}, ${m.debito}, ${m.credito}, ${m.centroCostos ?? null}
            ${m.idCuentaBancaria ? sql`, ${m.idCuentaBancaria}` : sql``}
            ${m.tercero ? sql`, ${m.tercero.id}, ${m.tercero.tipo}` : sql``})`,
    );
  }

  // ── Anticipos a proveedores (4c) ───────────────────────────────────────────────────────

  private consultaAnticipos(condicion: SQL, bloquear = false) {
    return sql`SELECT a.rowid, a.ref, DATE_FORMAT(a.fecha_recibido, '%Y-%m-%d') AS fecha, a.fk_soc,
                      CAST(a.amount AS DECIMAL(24,8)) AS amount, a.observacion,
                      CAST(${sql.raw(SALDO_ANTICIPO_PROVEEDOR)} AS DECIMAL(24,8)) AS saldo
               FROM ${t('integros_comprobantes_egresos')} a
               WHERE a.tipo = 2 AND a.estado = 10 AND a.tipo_fk_soc = 2
                 -- Los anticipos de viáticos son de empleados (gastosviaticos_solicitud_viaticos).
                 AND NOT EXISTS (SELECT 1 FROM ${t('gastosviaticos_solicitud_viaticos')} v WHERE v.fk_egreso = a.rowid)
                 AND ${condicion}
               ORDER BY a.fecha_recibido, a.rowid
               ${bloquear ? sql`FOR UPDATE` : sql``}`;
  }

  private mapearAnticipo(f: Fila): AnticipoProveedor {
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      idTercero: n(f.fk_soc),
      total: texto(f.amount) ?? '0',
      saldo: texto(f.saldo) ?? '0',
      observacion: texto(f.observacion),
    };
  }

  /** Anticipos validados del proveedor con saldo (del más antiguo al más reciente). */
  async anticiposConSaldo(idProveedor: number): Promise<AnticipoProveedor[]> {
    const filas = await this.filas(this.db, this.consultaAnticipos(sql`a.fk_soc = ${idProveedor}`));
    return filas.map((f) => this.mapearAnticipo(f)).filter((a) => Number(a.saldo) > 0.004);
  }

  /** Anticipos por id, bloqueados (FOR UPDATE, por id) mientras se aplican. */
  async anticiposPorId(tx: LegacyEjecutor, ids: number[]): Promise<AnticipoProveedor[]> {
    if (ids.length === 0) return [];
    const orden = [...ids].sort((a, b) => a - b);
    await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integros_comprobantes_egresos')} WHERE rowid IN (${lista(orden)})
          ORDER BY rowid FOR UPDATE`,
    );
    const filas = await this.filas(tx, this.consultaAnticipos(sql`a.rowid IN (${lista(orden)})`));
    return filas.map((f) => this.mapearAnticipo(f));
  }

  /** Qué anticipo aplica el egreso (integros_comprobantes_egresos_anticipos). */
  async aplicarAnticipo(
    tx: LegacyEjecutor,
    a: { idEgreso: number; idAnticipo: number; valor: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_comprobantes_egresos_anticipos')} (fk_egreso, fk_anticipo, amount,
            date_creation, fk_user_creat)
          VALUES (${a.idEgreso}, ${a.idAnticipo}, ${a.valor}, ${a.ahora}, ${a.idUsuario})`,
    );
  }

  /**
   * Por qué no se puede anular un anticipo: aplicado en egresos validados o en notas contables, o
   * creado por una nota o por un pago (ANTICIPO-GENERADO). Null si se puede.
   */
  async motivoAnticipoNoAnulable(
    tx: LegacyEjecutor,
    id: number,
    ref: string,
  ): Promise<string | null> {
    const aplicado = await this.filas(
      tx,
      sql`SELECT ap.ref FROM ${t('integros_comprobantes_egresos_anticipos')} cea
          JOIN ${t('integros_comprobantes_egresos')} ap ON ap.rowid = cea.fk_egreso
          WHERE cea.fk_anticipo = ${id} AND ap.estado = 10 AND ap.rowid <> ${id}
          ORDER BY ap.rowid`,
    );
    if (aplicado.length > 0) {
      return `El anticipo ${ref} está aplicado en ${aplicado.length === 1 ? 'el egreso' : 'los egresos'} ${aplicado
        .map((f) => texto(f.ref))
        .join(', ')}: anúlelos primero.`;
    }
    const notas = await this.filas(
      tx,
      sql`SELECT nca.accion, nc.ref FROM ${t('integros_nota_contable_anticipos')} nca
          JOIN ${t('integros_notas_contables')} nc ON nc.rowid = nca.fk_nota_contable
          WHERE nca.fk_anticipo = ${id} AND nca.proveedor = 1 ORDER BY nca.rowid`,
    );
    const crea = notas.find((f) => texto(f.accion) === 'crea');
    if (crea) {
      return `Este anticipo lo creó la nota contable ${texto(crea.ref) ?? ''}: para cambiarlo o quitarlo, modifica esa nota.`;
    }
    if (notas.length > 0) {
      return `El anticipo ${ref} está aplicado en la nota contable ${texto(notas[0]?.ref) ?? ''}: modifique esa nota primero.`;
    }
    const [g] = await this.filas(
      tx,
      sql`SELECT ap.ref FROM ${t('integros_comprobantes_egresos_anticipos')} cea
          JOIN ${t('integros_comprobantes_egresos')} ap ON ap.rowid = cea.fk_egreso
          JOIN ${t('integros_comprobantes_egresos')} a ON a.rowid = cea.fk_anticipo
          WHERE cea.fk_anticipo = ${id} AND a.observacion = CONCAT('ANTICIPO-GENERADO-', ap.ref) LIMIT 1`,
    );
    if (g)
      return `El anticipo ${ref} lo generó el egreso ${texto(g.ref) ?? ''}: anúlelo en integros.`;
    return null;
  }

  /** Anticipos que aplicó un egreso (para la auditoría al anularlo). */
  async anticiposDelEgreso(tx: LegacyEjecutor, idEgreso: number) {
    const filas = await this.filas(
      tx,
      sql`SELECT cea.fk_anticipo, CAST(cea.amount AS DECIMAL(24,8)) AS amount, a.ref
          FROM ${t('integros_comprobantes_egresos_anticipos')} cea
          LEFT JOIN ${t('integros_comprobantes_egresos')} a ON a.rowid = cea.fk_anticipo
          WHERE cea.fk_egreso = ${idEgreso} ORDER BY cea.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.fk_anticipo),
      ref: texto(f.ref) ?? '',
      valor: texto(f.amount) ?? '0',
    }));
  }

  // ── Anular ──────────────────────────────────────────────────────────────────────────────

  /** El egreso bloqueado (FOR UPDATE), con lo que impide anularlo desde erp-node. */
  async egresoParaAnular(tx: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      tx,
      sql`SELECT e.rowid, e.ref, e.estado, e.tipo, e.tipo_fk_soc, e.fk_soc, e.fk_paiement,
                 CAST(e.amount AS DECIMAL(24,8)) AS amount,
                 DATE_FORMAT(e.fecha_recibido, '%Y-%m-%d') AS fecha
          FROM ${t('integros_comprobantes_egresos')} e WHERE e.rowid = ${id} FOR UPDATE`,
    );
    if (!f) return null;
    const [o] = await this.filas(
      tx,
      sql`SELECT
            -- Líneas libres que se anulan desde aquí: sin documento, o amarradas al débito de una
            -- factura de proveedor (descuento por pronto pago, egreso libre). Las demás (notas
            -- crédito, facturas de cliente) siguen en integros.
            (SELECT COUNT(*) FROM ${t('integros_comprobantes_egresos_movimientos')} m
              WHERE m.fk_egreso = ${id}
                AND NOT (
                  COALESCE(m.fk_doc, 0) = 0
                  OR (m.tipo_detalle = 'supplier_invoice' AND COALESCE(m.credito, 0) = 0)
                )) AS movimientos,
            -- Aplicar anticipos no impide anular (vuelven a tener saldo); haber GENERADO uno sí (integros:
            -- una línea a la cuenta de anticipos en un pago crea "ANTICIPO-GENERADO-<ref>").
            (SELECT COUNT(*) FROM ${t('integros_comprobantes_egresos_anticipos')} a
              JOIN ${t('integros_comprobantes_egresos')} g ON g.rowid = a.fk_anticipo
              WHERE a.fk_egreso = ${id} AND g.observacion = CONCAT('ANTICIPO-GENERADO-',
                (SELECT x.ref FROM ${t('integros_comprobantes_egresos')} x WHERE x.rowid = ${id}))) AS anticipos,
            (SELECT COUNT(*) FROM ${t('integros_comprobantes_egresos_detail')} d
              WHERE d.fk_egreso = ${id} AND COALESCE(d.fk_facture, 0) = 0) AS otros,
            (SELECT COUNT(*) FROM ${t('integros_paiement_rel')} r
              WHERE r.fk_documento = ${id} AND r.tipo_documento = 1
                AND (r.naturaleza <> 'normal' OR r.tipo_paiement <> 'supplier' OR r.fk_documento_cruzado IS NOT NULL)) AS cruces`,
    );
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: n(f.estado),
      tipo: n(f.tipo),
      tipoTercero: n(f.tipo_fk_soc),
      idTercero: n(f.fk_soc),
      idPagoEncabezado: n(f.fk_paiement),
      total: texto(f.amount) ?? '0',
      fecha: texto(f.fecha),
      /** Líneas libres (salvo las del descuento), anticipos, notas o saldos iniciales, cruces: siguen en integros. */
      complejo: n(o?.movimientos) + n(o?.anticipos) + n(o?.otros) + n(o?.cruces) > 0,
    };
  }

  /** Facturas que paga el egreso, con su valor (suma por factura). */
  async facturasDelEgreso(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<Array<{ id: number; ref: string; valor: string }>> {
    const filas = await this.filas(
      tx,
      // Las del detalle (pago) y las amarradas en sus líneas libres (egreso libre, pronto pago).
      sql`SELECT x.id, MAX(f.ref) AS ref, CAST(SUM(x.valor) AS DECIMAL(24,8)) AS valor
          FROM (SELECT d.fk_facture AS id, d.amount AS valor, d.rowid AS orden
                  FROM ${t('integros_comprobantes_egresos_detail')} d
                 WHERE d.fk_egreso = ${id} AND d.fk_facture > 0
                UNION ALL
                SELECT m.fk_doc, 0, 1000000000 + m.rowid
                  FROM ${t('integros_comprobantes_egresos_movimientos')} m
                 WHERE m.fk_egreso = ${id} AND m.tipo_detalle = 'supplier_invoice' AND m.fk_doc > 0) x
          LEFT JOIN ${t('facture_fourn')} f ON f.rowid = x.id
          GROUP BY x.id ORDER BY MIN(x.orden)`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      ref: texto(f.ref) ?? '',
      valor: texto(f.valor) ?? '0',
    }));
  }

  /** Pagos de Dolibarr que registró integros al validar (integros_paiement_rel, naturaleza normal). */
  async pagosDolibarr(tx: LegacyEjecutor, id: number) {
    const filas = await this.filas(
      tx,
      sql`SELECT r.rowid, r.fk_paiement, r.fk_factura, r.naturaleza, CAST(r.monto AS DECIMAL(24,8)) AS monto,
                 p.ref AS ref_pago, p.fk_bank, f.ref AS ref_factura
          FROM ${t('integros_paiement_rel')} r
          LEFT JOIN ${t('paiementfourn')} p ON p.rowid = r.fk_paiement
          LEFT JOIN ${t('facture_fourn')} f ON f.rowid = r.fk_factura
          WHERE r.fk_documento = ${id} AND r.tipo_documento = 1 ORDER BY r.rowid`,
    );
    return filas.map((f) => ({
      idPago: n(f.fk_paiement),
      idFactura: n(f.fk_factura),
      naturaleza: texto(f.naturaleza) ?? 'normal',
      monto: texto(f.monto) ?? '0',
      refPago: texto(f.ref_pago),
      refFactura: texto(f.ref_factura),
      idBanco: n(f.fk_bank),
    }));
  }

  /**
   * Líneas de banco del egreso (lineasBancoComprobante): las de sus pagos de Dolibarr, las
   * enlazadas al egreso (payment_egreso_libre) y las que llevan su ref en num_chq.
   */
  async lineasBanco(tx: LegacyEjecutor, id: number, ref: string) {
    const conRef = ref !== '' && !/^\(?PROV/i.test(ref);
    const filas = await this.filas(
      tx,
      sql`SELECT b.rowid, b.fk_account, CAST(b.amount AS DECIMAL(24,8)) AS amount, COALESCE(b.rappro, 0) AS rappro,
                 b.label, b.fk_type, b.num_chq, DATE_FORMAT(b.dateo, '%Y-%m-%d') AS dateo, b.num_releve,
                 ba.label AS banco,
                 EXISTS (SELECT 1 FROM ${t('bank_url')} bu WHERE bu.fk_bank = b.rowid
                          AND bu.type = 'payment_egreso_libre' AND bu.url_id = ${id}) AS libre
          FROM ${t('bank')} b
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = b.fk_account
          WHERE b.rowid IN (SELECT pg.fk_bank FROM ${t('integros_paiement_rel')} pr
                              JOIN ${t('paiementfourn')} pg ON pg.rowid = pr.fk_paiement
                             WHERE pr.fk_documento = ${id} AND pr.tipo_documento = 1
                               AND pr.tipo_paiement = 'supplier' AND pg.fk_bank > 0)
             OR b.rowid IN (SELECT bu.fk_bank FROM ${t('bank_url')} bu
                             WHERE bu.type = 'payment_egreso_libre' AND bu.url_id = ${id})
             ${conRef ? sql`OR b.num_chq = ${ref}` : sql``}
          ORDER BY b.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idCuenta: n(f.fk_account),
      monto: texto(f.amount) ?? '0',
      conciliada: n(f.rappro) === 1,
      etiqueta: texto(f.label) ?? '',
      tipo: texto(f.fk_type),
      numero: texto(f.num_chq),
      fecha: texto(f.dateo),
      extracto: texto(f.num_releve),
      banco: texto(f.banco) ?? '',
      libre: n(f.libre) === 1,
    }));
  }

  /** Quita un pago de Dolibarr: su enlace con la factura y el pago. */
  async borrarPagoDolibarr(tx: LegacyEjecutor, idPago: number, idFactura: number): Promise<number> {
    await tx.execute(
      sql`DELETE FROM ${t('paiementfourn_facturefourn')}
          WHERE fk_paiementfourn = ${idPago} AND fk_facturefourn = ${idFactura}`,
    );
    const [r] = await tx.execute(sql`DELETE FROM ${t('paiementfourn')} WHERE rowid = ${idPago}`);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  async borrarRelacionesPago(tx: LegacyEjecutor, id: number) {
    await tx.execute(
      sql`DELETE FROM ${t('integros_paiement_rel')} WHERE fk_documento = ${id} AND tipo_documento = 1`,
    );
  }

  async borrarLineaBanco(tx: LegacyEjecutor, idBanco: number) {
    await tx.execute(sql`DELETE FROM ${t('bank_url')} WHERE fk_bank = ${idBanco}`);
    await tx.execute(sql`DELETE FROM ${t('bank')} WHERE rowid = ${idBanco}`);
  }

  /**
   * _reversarLineaBanco: movimiento contrario con fecha de hoy (el original es de un mes cerrado y
   * se queda, sin el enlace al pago que se quitó), enlazado al egreso anulado.
   */
  async reversarLineaBanco(
    tx: LegacyEjecutor,
    a: {
      linea: {
        id: number;
        idCuenta: number;
        monto: string;
        etiqueta: string;
        tipo: string | null;
        numero: string | null;
      };
      idEgreso: number;
      ref: string;
      hoy: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    const monto = a.linea.monto.startsWith('-') ? a.linea.monto.slice(1) : `-${a.linea.monto}`;
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('bank')} (datec, tms, datev, dateo, amount, label, fk_account, fk_user_author, fk_type,
            num_chq, numero_compte, rappro, fk_bordereau, position, banque, emetteur)
          VALUES (${a.ahora}, ${a.ahora}, ${a.hoy}, ${a.hoy}, ${monto},
            ${`Anulación ${a.ref}: ${a.linea.etiqueta}`.slice(0, 250)}, ${a.linea.idCuenta}, ${a.idUsuario},
            ${a.linea.tipo || 'VIR'}, ${a.linea.numero}, '', 0, 0, 0, NULL, NULL)`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('bank_url')} WHERE fk_bank = ${a.linea.id} AND type IN ('payment', 'payment_supplier')`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idEgreso}, '/custom/integros/src/contabilidad/egresos_form.php?id=', ${a.ref}, 'anulacion_egreso')`,
    );
  }

  /** Fechas del asiento del egreso (doc_date) y la fecha real del documento (fecha_documento). */
  async fechasAsiento(tx: LegacyEjecutor, id: number) {
    const filas = await this.filas(
      tx,
      sql`SELECT DISTINCT DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha,
                 DATE_FORMAT(COALESCE(fecha_documento, doc_date), '%Y-%m-%d') AS documento
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = 'certificado_egreso' AND piece_num = ${id}`,
    );
    return filas.map((f) => ({ fecha: texto(f.fecha) ?? '', documento: texto(f.documento) ?? '' }));
  }

  async borrarAsiento(tx: LegacyEjecutor, id: number) {
    await tx.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = 'certificado_egreso' AND piece_num = ${id}`,
    );
  }

  /**
   * registrarAsientoContrario: copia del asiento con débito y crédito cambiados, fecha de hoy y
   * "Anulación: " en la etiqueta.
   */
  async asientoContrario(
    tx: LegacyEjecutor,
    id: number,
    hoy: string,
    idUsuario: number,
    ahora: string,
  ) {
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      SELECT entity, piece_num, ${hoy}, doc_type, doc_ref, fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet,
        detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, subledger_label,
        numero_compte, label_compte, LEFT(CONCAT('Anulación: ', COALESCE(label_operation, '')), 255), base,
        credit, debit, montant, CASE sens WHEN 'D' THEN 'C' WHEN 'C' THEN 'D' ELSE sens END,
        date_lim_reglement, ${idUsuario}, ${ahora}, ${ahora}, ${idUsuario}, code_journal, journal_label,
        fk_centro_costos, ${hoy}
      FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = 'certificado_egreso' AND piece_num = ${id} ORDER BY rowid`);
  }

  async marcarAnulado(tx: LegacyEjecutor, id: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('integros_comprobantes_egresos')}
          SET estado = 20, fk_user_modif = ${idUsuario}, date_modif = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  /** La factura vuelve a quedar pendiente (FactureFournisseur::setUnpaid). */
  async reabrirFactura(tx: LegacyEjecutor, idFactura: number) {
    await tx.execute(
      sql`UPDATE ${t('facture_fourn')}
          SET fk_statut = 1, paye = 0, close_code = NULL, close_note = NULL, fk_user_closing = NULL,
              date_closing = NULL
          WHERE rowid = ${idFactura}`,
    );
  }
}
