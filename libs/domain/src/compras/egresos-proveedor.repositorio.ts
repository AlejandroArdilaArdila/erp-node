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

export interface FacturaParaPagar {
  id: number;
  ref: string;
  refProveedor: string | null;
  tipo: number;
  estado: number;
  pagada: boolean;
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
    return sql.raw(`f.rowid, f.ref, f.ref_supplier, f.type, f.fk_statut, f.paye, f.fk_soc,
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
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('integros_comprobantes_egresos')} (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement,
            tipo, amount, fk_medio_pago, observacion, estado, fecha_recibido, fk_user_creat, date_creation,
            fk_user_modif, date_modif)
          VALUES ('(PROV)', 1, ${a.ahora}, ${a.idProveedor}, '2', NULL, 1, ${a.total}, NULL, ${a.observacion}, 0,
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
        a.movimientos.map(
          (
            m,
          ) => sql`(1, ${a.idEgreso}, ${a.fecha}, 'certificado_egreso', ${a.ref}, ${m.fkDoc || null},
            ${m.amarreRef || null}, ${m.amarreTipo || null}, 0, NULL, NULL, 2, ${a.idProveedor || 0}, '0',
            ${m.subcuenta || 'N/A'}, NULL, ${m.cuenta.trim() !== '' ? m.cuenta : '000000'},
            ${m.nombre || 'SIN CUENTA'}, ${a.descripcion}, ${m.base || 0},
            ${m.naturaleza === 'D' ? m.valor : 0}, ${m.naturaleza === 'D' ? 0 : m.valor}, NULL, ${m.naturaleza},
            CURRENT_TIMESTAMP, ${a.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${a.idUsuario}, 'AC',
            'Diario de compras - compras y devoluciones', ${m.centroCostos || null}, ${a.fechaDocumento})`,
        ),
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
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('bank')} (datec, tms, datev, dateo, amount, label, fk_account, fk_user_author, fk_type,
            num_chq, numero_compte, rappro, fk_bordereau, position, banque, emetteur)
          VALUES (${a.ahora}, ${a.ahora}, ${a.fecha}, ${a.fecha}, ${`-${a.valor}`}, '(SupplierInvoicePayment)',
            ${a.idCuenta}, ${a.idUsuario}, ${a.codigoModo}, ${a.ref}, '', 0, 0, 0, NULL, NULL)`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idEgreso}, '/custom/integros/src/contabilidad/egresos_form.php?id=', ${a.ref}, 'payment_egreso_libre'),
                 (${id}, ${a.idProveedor}, '/fourn/card.php?socid=', ${a.nombreProveedor}, 'company')`,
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
}
