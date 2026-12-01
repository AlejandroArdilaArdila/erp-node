import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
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

export interface FacturaPorPagar {
  id: number;
  ref: string;
  tipo: number;
  estado: number;
  pagada: boolean;
  idTercero: number;
  /** Textos decimales (8 decimales). */
  total: string;
  subtotal: string;
  /** Pagos, notas crédito y anticipos aplicados. */
  pagado: string;
  monedaCodigo: string | null;
  monedaTasa: string | null;
}

export interface CuentaContable {
  codigo: string;
  nombre: string | null;
  grupo: number | null;
  /** Saldo de la cuenta en el asiento de la factura (para repartir el abono). */
  neto?: string;
}

/** Línea del asiento del recibo de caja (como setAsientosContables de integros). */
export interface LineaAsiento {
  grupo: number | string;
  cuenta: string;
  nombre: string | null;
  valor: string;
  naturaleza: 'D' | 'C';
  fkDoc: number;
  amarreRef: string | null;
  amarreTipo: string | null;
  tipoTercero: number;
  codigoTercero: string | null;
  base: string;
  /** label_operation propio (líneas libres: su descripción); sin él, la observación del recibo. */
  etiqueta?: string | null;
  /** Detalle de la línea libre (columna detalle; "texto(n)" separa la cantidad, como integros). */
  detalle?: string | null;
}

/** Acceso para registrar pagos de facturas de cliente con su recibo de caja (aplicación web). */
@Injectable()
export class PagosFacturasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { insertId: number }).insertId;
  }

  // ── Datos de apoyo ──────────────────────────────────────────────────────────────────────

  /** Facturas (bloqueadas, en orden de id, si `bloquear`) con lo ya pagado. */
  async facturas(
    ej: LegacyEjecutor,
    ids: number[],
    entity: number,
    bloquear: boolean,
  ): Promise<FacturaPorPagar[]> {
    if (ids.length === 0) return [];
    const orden = [...ids].sort((a, b) => a - b);
    if (bloquear) {
      await ej.execute(
        sql`SELECT rowid FROM ${t('facture')} WHERE rowid IN (${lista(orden)}) ORDER BY rowid FOR UPDATE`,
      );
    }
    const filas = await this.filas(
      ej,
      sql`SELECT f.rowid, f.ref, f.type, f.fk_statut, f.paye, f.fk_soc, f.multicurrency_code,
                 CAST(f.multicurrency_tx AS DECIMAL(24,8)) AS tasa,
                 CAST(f.total_ttc AS DECIMAL(24,8)) AS total, CAST(f.total_ht AS DECIMAL(24,8)) AS subtotal,
                 CAST(COALESCE((SELECT SUM(pf.amount) FROM ${t('paiement_facture')} pf WHERE pf.fk_facture = f.rowid), 0)
                    + COALESCE((SELECT SUM(re.amount_ttc) FROM ${t('societe_remise_except')} re WHERE re.fk_facture = f.rowid), 0)
                   AS DECIMAL(24,8)) AS pagado
          FROM ${t('facture')} f
          WHERE f.rowid IN (${lista(orden)}) AND f.entity IN (0, ${entity})
          ORDER BY f.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      tipo: n(f.type),
      estado: n(f.fk_statut),
      pagada: n(f.paye) === 1,
      idTercero: n(f.fk_soc),
      total: texto(f.total) ?? '0',
      subtotal: texto(f.subtotal) ?? '0',
      pagado: texto(f.pagado) ?? '0',
      monedaCodigo: texto(f.multicurrency_code),
      monedaTasa: texto(f.tasa),
    }));
  }

  /** Facturas validadas y sin pagar del tercero (para elegir en la pantalla). */
  async pendientesDeTercero(idTercero: number, entity: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT f.rowid, f.ref, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
                 DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vence,
                 CAST(f.total_ttc AS DECIMAL(24,2)) AS total,
                 CAST(f.total_ttc - COALESCE((SELECT SUM(pf.amount) FROM ${t('paiement_facture')} pf WHERE pf.fk_facture = f.rowid), 0)
                   - COALESCE((SELECT SUM(re.amount_ttc) FROM ${t('societe_remise_except')} re WHERE re.fk_facture = f.rowid), 0)
                   AS DECIMAL(24,2)) AS pendiente
          FROM ${t('facture')} f
          WHERE f.fk_soc = ${idTercero} AND f.entity IN (0, ${entity}) AND f.fk_statut = 1 AND f.paye = 0
            AND f.type IN (0, 1)
          ORDER BY f.datef, f.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      vence: texto(f.vence),
      total: texto(f.total) ?? '0.00',
      pendiente: texto(f.pendiente) ?? '0.00',
    }));
  }

  async tercero(ej: LegacyEjecutor, id: number) {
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

  /** Cuenta bancaria abierta con su cuenta contable (código, nombre y grupo). */
  async cuentaBancaria(ej: LegacyEjecutor, id: number, entity: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT ba.rowid, ba.label, ba.clos, ba.account_number, cc.codigo, cc.nombre, cc.fk_grupo_cuenta
          FROM ${t('bank_account')} ba
          LEFT JOIN ${t('cuentas_contables')} cc
            ON cc.codigo COLLATE utf8mb4_general_ci = ba.account_number COLLATE utf8mb4_general_ci
          WHERE ba.rowid = ${id} AND ba.entity IN (0, ${entity})`,
    );
    return f
      ? {
          id: n(f.rowid),
          nombre: texto(f.label) ?? '',
          cerrada: n(f.clos) !== 0,
          numeroCuenta: texto(f.account_number),
          contable: texto(f.codigo)
            ? ({
                codigo: texto(f.codigo) ?? '',
                nombre: texto(f.nombre),
                grupo: n(f.fk_grupo_cuenta) || null,
              } as CuentaContable)
            : null,
        }
      : null;
  }

  async cuentasBancarias(entity: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT ba.rowid, ba.label, ba.account_number,
                 (SELECT 1 FROM ${t('cuentas_contables')} cc
                   WHERE cc.codigo COLLATE utf8mb4_general_ci = ba.account_number COLLATE utf8mb4_general_ci
                   LIMIT 1) AS contable
          FROM ${t('bank_account')} ba WHERE ba.clos = 0 AND ba.entity IN (0, ${entity}) ORDER BY ba.label`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.label) ?? '',
      cuentaContable: texto(f.account_number),
      conCuentaContable: n(f.contable) === 1,
    }));
  }

  async modosPago() {
    const filas = await this.filas(
      this.db,
      sql`SELECT id, code, libelle FROM ${t('c_paiement')} WHERE active = 1 ORDER BY libelle`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      codigo: texto(f.code) ?? '',
      nombre: texto(f.libelle) ?? '',
    }));
  }

  async modoPago(ej: LegacyEjecutor, codigo: string) {
    const [f] = await this.filas(
      ej,
      sql`SELECT id, code FROM ${t('c_paiement')} WHERE code = ${codigo} AND active = 1 LIMIT 1`,
    );
    return f ? { id: n(f.id), codigo: texto(f.code) ?? '' } : null;
  }

  // ── Cuenta por cobrar (getCuentasFacturaAsiento y respaldos de integros) ─────────────────

  /** Cuentas 13 (grupo cartera) con saldo en el asiento de la factura, de mayor a menor. */
  async cuentasPorCobrarDelAsiento(
    ej: LegacyEjecutor,
    idFactura: number,
    ref: string,
  ): Promise<CuentaContable[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT b.numero_compte AS codigo, MAX(cc.nombre) AS nombre, MAX(cc.fk_grupo_cuenta) AS grupo,
                 CAST(ABS(SUM(b.debit) - SUM(b.credit)) AS DECIMAL(24,8)) AS neto
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('cuentas_contables')} cc
            ON CONVERT(cc.codigo USING utf8mb4) COLLATE utf8mb4_general_ci
             = CONVERT(b.numero_compte USING utf8mb4) COLLATE utf8mb4_general_ci
          WHERE b.fk_doc = ${idFactura}
            AND CONVERT(b.doc_ref USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(${ref} USING utf8mb4) COLLATE utf8mb4_general_ci
            AND b.doc_type IN ('customer_invoice', 'credit_note_customer', 'saldo_inicial')
            AND b.numero_compte LIKE '13%' AND COALESCE(cc.fk_grupo_cuenta, 12) = 12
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

  /**
   * Cuenta por cobrar de la plantilla contable de los productos de la factura. Corrige integros: su
   * consulta (GROUP BY con columnas sin agrupar) falla con ONLY_FULL_GROUP_BY en este servidor y
   * siempre respondía "no tiene cuenta por cobrar".
   */
  async cuentasPorCobrarDePlantilla(
    ej: LegacyEjecutor,
    idFactura: number,
    tipoFactura: number,
    clasificacion: number,
  ): Promise<CuentaContable[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT cc.codigo, MAX(cc.nombre) AS nombre,
                 MAX(COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta)) AS grupo
          FROM ${t('facturedet')} d
          JOIN ${t('product_extrafields')} pe ON pe.fk_object = d.fk_product
          JOIN ${t('integros_plantillas_contables_cuentas')} pcc ON pcc.fk_plantilla = pe.fk_plantilla_contable
            AND pcc.tipo_doc = ${tipoFactura === 2 ? 4 : 2} AND pcc.tipo_contribuyente = ${clasificacion}
          JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
            AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 12
          WHERE d.fk_facture = ${idFactura}
          GROUP BY cc.codigo ORDER BY cc.codigo`,
    );
    return filas.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      nombre: texto(f.nombre),
      grupo: n(f.grupo) || 12,
    }));
  }

  /** Cuenta del asiento de saldo inicial de la factura (getCuentaSaldoInicialFactura). */
  async cuentaSaldoInicial(
    ej: LegacyEjecutor,
    idFactura: number,
    ref: string,
  ): Promise<CuentaContable | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT b.numero_compte AS codigo, MAX(cc.nombre) AS nombre, MAX(cc.fk_grupo_cuenta) AS grupo
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('cuentas_contables')} cc
            ON CONVERT(cc.codigo USING utf8mb4) COLLATE utf8mb4_general_ci
             = CONVERT(b.numero_compte USING utf8mb4) COLLATE utf8mb4_general_ci
          WHERE b.doc_type = 'saldo_inicial' AND b.fk_doc = ${idFactura}
            AND CONVERT(b.doc_ref USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(${ref} USING utf8mb4) COLLATE utf8mb4_general_ci
            AND b.numero_compte LIKE '1%'
          GROUP BY b.numero_compte
          ORDER BY ABS(SUM(b.debit) - SUM(b.credit)) DESC LIMIT 1`,
    );
    return f
      ? { codigo: texto(f.codigo) ?? '', nombre: texto(f.nombre), grupo: n(f.grupo) || null }
      : null;
  }

  // ── Pago de Dolibarr ────────────────────────────────────────────────────────────────────

  /** Siguiente PAYaamm-nnnn como mod_payment_cicada: contador global (MAX de todos los PAY). */
  async siguienteRefPago(tx: LegacyEjecutor, aamm: string, entity: number): Promise<string> {
    const [f] = await this.filas(
      tx,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM 9) AS SIGNED)) AS m FROM ${t('paiement')}
          WHERE ref LIKE 'PAY____-%' AND entity = ${entity}`,
    );
    const siguiente = n(f?.m) + 1;
    return `PAY${aamm}-${siguiente >= 9999 + 1 ? String(siguiente) : String(siguiente).padStart(4, '0')}`;
  }

  async crearPago(
    tx: LegacyEjecutor,
    a: {
      ref: string;
      entity: number;
      ahora: string;
      fechaPago: string;
      total: string;
      idModo: number;
      numero: string;
      nota: string;
      idUsuario: number;
    },
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('paiement')} (ref, ref_ext, entity, datec, datep, amount, multicurrency_amount,
            fk_paiement, num_paiement, note, fk_bank, fk_user_creat, statut, fk_export_compta, pos_change)
          VALUES (${a.ref}, '', ${a.entity}, ${a.ahora}, ${a.fechaPago}, ${a.total}, ${a.total}, ${a.idModo},
            ${a.numero}, ${a.nota}, 0, ${a.idUsuario}, 0, 0, 0)`,
    );
  }

  async lineaPago(
    tx: LegacyEjecutor,
    a: {
      idPago: number;
      idFactura: number;
      valor: string;
      monedaCodigo: string | null;
      monedaTasa: string | null;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('paiement_facture')} (fk_paiement, fk_facture, amount, multicurrency_code,
            multicurrency_tx, multicurrency_amount)
          VALUES (${a.idPago}, ${a.idFactura}, ${a.valor}, ${a.monedaCodigo}, ${a.monedaTasa ?? '1'}, ${a.valor})`,
    );
  }

  /** Facture::setPaid: pagada, con quién y cuándo se cerró. */
  async marcarPagada(tx: LegacyEjecutor, idFactura: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('facture')} SET paye = 1, fk_statut = 2, close_code = NULL, close_note = NULL,
            date_closing = ${ahora}, fk_user_closing = ${idUsuario}
          WHERE rowid = ${idFactura}`,
    );
  }

  /** Evento automático de la agenda (como el trigger de agenda de Dolibarr). */
  async evento(
    tx: LegacyEjecutor,
    a: {
      codigo: string;
      titulo: string;
      nota: string;
      idTercero: number;
      idElemento: number;
      tipoElemento: string;
      idUsuario: number;
      ahora: string;
      entity: number;
    },
  ): Promise<void> {
    const [tipo] = await this.filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return;
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec, fk_user_author,
            fk_soc, fk_parent, fk_user_action, transparency, priority, visibility, fulldayevent, percent,
            location, durationp, label, note, event_paid, status, fk_element, elementtype)
          VALUES ('(PROV)', ${a.entity}, ${a.ahora}, ${a.ahora}, ${n(tipo.id)}, ${a.codigo}, ${a.ahora},
            ${a.idUsuario}, ${a.idTercero}, 0, ${a.idUsuario}, 0, 0, 'default', 0, -1, '', 0,
            ${a.titulo.slice(0, 255)}, ${a.nota}, 0, 0, ${a.idElemento}, ${a.tipoElemento})`,
    );
    await tx.execute(sql`UPDATE ${t('actioncomm')} SET ref = ${String(id)} WHERE id = ${id}`);
    await tx.execute(
      sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, answer_status,
            mandatory, transparency)
          VALUES (${id}, 'user', ${a.idUsuario}, '0', 0, 0)`,
    );
  }

  /** Paiement::addPaymentToBank: línea de banco, enlaces al pago y al tercero, y fk_bank del pago. */
  async lineaBanco(
    tx: LegacyEjecutor,
    a: {
      idPago: number;
      idCuenta: number;
      fecha: string;
      total: string;
      codigoModo: string;
      numero: string;
      idTercero: number;
      nombreTercero: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('bank')} (datec, datev, dateo, amount, label, fk_account, fk_user_author, fk_type,
            num_chq, numero_compte, rappro, fk_bordereau, position, banque, emetteur)
          VALUES (${a.ahora}, ${a.fecha}, ${a.fecha}, ${a.total}, '(CustomerInvoicePayment)', ${a.idCuenta},
            ${a.idUsuario}, ${a.codigoModo}, ${a.numero === '' ? null : a.numero}, '', 0, 0, 0, NULL, NULL)`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idPago}, '/compta/paiement/card.php?id=', '(paiement)', 'payment'),
                 (${id}, ${a.idTercero}, '/comm/card.php?socid=', ${a.nombreTercero}, 'company')`,
    );
    await tx.execute(sql`UPDATE ${t('paiement')} SET fk_bank = ${id} WHERE rowid = ${a.idPago}`);
    return id;
  }

  // ── Recibo de caja de integros ──────────────────────────────────────────────────────────

  async crearRecibo(
    tx: LegacyEjecutor,
    a: {
      idTercero: number;
      idPago: number;
      total: string;
      observacion: string;
      fechaRecibido: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('integros_recibo_caja')} (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement, tipo,
            amount, fk_medio_pago, observacion, estado, fecha_recibido, cuenta_contable_ingreso,
            fk_user_creat, date_creation, fk_user_modif, date_modif)
          VALUES ('(PROV)', 1, ${a.ahora}, ${a.idTercero}, '1', ${a.idPago}, 1, ${a.total}, NULL,
            ${a.observacion}, 0, ${a.fechaRecibido}, NULL, ${a.idUsuario}, ${a.ahora}, ${a.idUsuario}, ${a.ahora})`,
    );
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')} SET ref = ${`(PROV${id})`} WHERE rowid = ${id}`,
    );
    return id;
  }

  async detalleRecibo(
    tx: LegacyEjecutor,
    idRecibo: number,
    idFactura: number,
    valor: string,
    ahora: string,
  ) {
    await tx.execute(
      sql`INSERT INTO ${t('integros_recibo_caja_detail')} (fk_recibo_caja, entity, tms, fk_facture,
            fk_nota_contable, amount)
          VALUES (${idRecibo}, 1, ${ahora}, ${idFactura}, 0, ${valor})`,
    );
  }

  async metodoRecibo(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      total: string;
      idCuenta: number;
      cuentaContable: string | null;
      ahora: string;
    },
  ) {
    await tx.execute(
      sql`INSERT INTO ${t('integros_recibo_caja_metodos_pago')} (fk_recibo_caja, entity, tms, amount,
            fk_metodo_pago, cuenta_contable_ingreso)
          VALUES (${a.idRecibo}, 1, ${a.ahora}, ${a.total}, ${a.idCuenta}, ${a.cuentaContable})`,
    );
  }

  /** Refs de recibos que siguen un patrón (para el consecutivo con máscara). */
  async refsRecibo(tx: LegacyEjecutor, patronLike: string): Promise<string[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT ref FROM ${t('integros_recibo_caja')} WHERE ref LIKE ${patronLike} FOR UPDATE`,
    );
    return filas.map((f) => texto(f.ref) ?? '');
  }

  async validarRecibo(
    tx: LegacyEjecutor,
    idRecibo: number,
    ref: string,
    idUsuario: number,
    ahora: string,
  ) {
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')} SET ref = ${ref}, estado = 10, fk_user_modif = ${idUsuario},
            date_modif = ${ahora} WHERE rowid = ${idRecibo}`,
    );
  }

  /** Asiento del recibo con las mismas columnas que setAsientosContables de integros. */
  async asiento(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      ref: string;
      fecha: string;
      idTercero: number;
      observacion: string;
      idUsuario: number;
      ahora: string;
      lineas: LineaAsiento[];
    },
  ): Promise<void> {
    const valores = a.lineas.map((l) => {
      // setAsientosContables: "texto(n)" en el detalle separa la cantidad.
      const m = l.detalle ? /^(.*)\((\d+)\)$/s.exec(l.detalle) : null;
      const detalle = m ? (m[1] ?? '').trim() : (l.detalle ?? null);
      const cantidad = m ? Number(m[2]) : null;
      return sql`(1, ${a.idRecibo}, ${a.fecha}, 'recibo_caja', ${a.ref}, ${l.fkDoc}, ${l.amarreRef}, ${l.amarreTipo},
        0, ${detalle || null}, ${cantidad}, ${l.tipoTercero}, ${a.idTercero}, '0', ${l.codigoTercero ?? 'N/A'}, NULL, ${l.cuenta},
        ${l.nombre ?? 'SIN CUENTA'}, ${l.etiqueta || a.observacion}, ${l.base}, ${l.naturaleza === 'D' ? l.valor : '0'},
        ${l.naturaleza === 'C' ? l.valor : '0'}, NULL, ${l.naturaleza}, ${a.ahora}, ${a.idUsuario}, ${a.ahora},
        ${a.ahora}, ${a.idUsuario}, 'AC', 'Diario de compras - compras y devoluciones', NULL, ${a.fecha})`;
    });
    await tx.execute(
      sql`INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
            fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
            thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
            base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
            code_journal, journal_label, fk_centro_costos, fecha_documento)
          VALUES ${sql.join(valores, sql`, `)}`,
    );
  }

  /** Cuenta del PUC (para la cuenta del descuento). */
  async cuentaContable(ej: LegacyEjecutor, codigo: string): Promise<CuentaContable | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT codigo, nombre, fk_grupo_cuenta AS grupo FROM ${t('cuentas_contables')}
          WHERE codigo = ${codigo} LIMIT 1`,
    );
    return f
      ? { codigo: texto(f.codigo) ?? codigo, nombre: texto(f.nombre), grupo: n(f.grupo) || null }
      : null;
  }

  /**
   * Cuenta principal de la factura (integrosDocCuentaPrincipal): la por cobrar (tipo 13 o 14) de
   * mayor valor en su propio asiento. Solo una línea en esta cuenta le registra pago.
   */
  async cuentaPrincipal(ej: LegacyEjecutor, idFactura: number): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT i.numero_compte AS cuenta, SUM(ABS(COALESCE(i.debit, 0)) + ABS(COALESCE(i.credit, 0))) AS valor
          FROM ${t('integros_accounting_bookkeeping')} i
          JOIN ${t('cuentas_contables')} c
            ON c.codigo COLLATE utf8mb4_unicode_ci = i.numero_compte COLLATE utf8mb4_unicode_ci
           AND c.fk_tipo_cuenta IN (13, 14)
          WHERE i.fk_doc = ${idFactura} AND i.doc_type IN ('customer_invoice', 'credit_note_customer')
          GROUP BY i.numero_compte ORDER BY valor DESC LIMIT 1`,
    );
    return f ? (texto(f.cuenta)?.trim() ?? null) : null;
  }

  /** ¿La cuenta es por cobrar o por pagar (tipo 13 o 14)? (factura sin asiento aún). */
  async esCuentaPorCobrar(ej: LegacyEjecutor, codigo: string): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS si FROM ${t('cuentas_contables')} WHERE codigo = ${codigo} AND fk_tipo_cuenta IN (13, 14) LIMIT 1`,
    );
    return Boolean(f);
  }

  /** Línea libre del recibo (ContabilidadPagos::insertarLineaLibrePago). */
  async movimientoRecibo(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      cuenta: string;
      detalle: string;
      tipoDetalle: string | null;
      fkDoc: number | null;
      descripcion: string;
      debito: string;
      credito: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_recibo_caja_movimientos')} (fk_recibo_caja, fk_cuenta_contable, detalle, base,
            tipo_detalle, fk_doc, descripcion, debito, credito, fk_centro_costos)
          VALUES (${a.idRecibo}, ${a.cuenta}, ${a.detalle}, NULL, ${a.tipoDetalle}, ${a.fkDoc}, ${a.descripcion},
            ${a.debito}, ${a.credito}, NULL)`,
    );
  }

  /** Pago registrado por un comprobante (ContabilidadPagos::registrarRelacionPago). */
  async relacionPago(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      idPago: number;
      idFactura: number;
      monto: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_paiement_rel')} (fk_documento, tipo_documento, fk_paiement, tipo_paiement,
            fk_factura, tipo_factura, monto, naturaleza, fk_documento_cruzado, tipo_documento_cruzado,
            fk_user_creation, date_creation)
          VALUES (${a.idRecibo}, 0, ${a.idPago}, 'customer', ${a.idFactura}, 'customer_invoice', ${a.monto},
            'cruce_mixto', NULL, NULL, ${a.idUsuario}, ${a.ahora})`,
    );
  }

  async refPago(ej: LegacyEjecutor, idPago: number): Promise<string | null> {
    const [f] = await this.filas(ej, sql`SELECT ref FROM ${t('paiement')} WHERE rowid = ${idPago}`);
    return texto(f?.ref);
  }

  async auditoriaRecibo(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element, fk_actioncomm,
            fk_user, datec, cambios)
          VALUES ('recibos_caja', '/custom/integros/src/contabilidad/recibosCaja_form.php#otros',
            'integros_recibo_caja', ${a.idRecibo}, NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`,
    );
  }
}
