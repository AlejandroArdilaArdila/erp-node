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
const MISMA = (a: SQL, b: SQL) =>
  sql`CONVERT(${a} USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(${b} USING utf8mb4) COLLATE utf8mb4_general_ci`;

/** doc_type del asiento del recibo de caja. */
export const DOC_TYPE_RECIBO = 'recibo_caja';
/** bank_url.type de la línea de banco de un recibo libre (registrarMovimientoBancarioEgreso). */
const TIPO_BANCO_LIBRE = 'payment_recibo_libre';
const URL_RECIBO = '/custom/integros/facture/paiement.php?id=';

export interface CuentaBancariaRecibo {
  id: number;
  nombre: string;
  cerrada: boolean;
  caja: boolean;
  numeroCuenta: string | null;
  contable: { codigo: string; nombre: string | null; grupo: number | null } | null;
}

export interface CuentaPucRecibo {
  codigo: string;
  nombre: string;
  grupo: number | null;
  hoja: boolean;
  activa: boolean;
}

/** Línea del asiento recibo_caja ya armada. */
export interface MovimientoRecibo {
  cuenta: string;
  nombre: string;
  naturaleza: 'D' | 'C';
  valor: string;
  /** label_operation (línea libre: su descripción; bancos: la observación). */
  etiqueta: string;
  detalle: string | null;
}

export interface LineaBancoRecibo {
  id: number;
  idCuenta: number;
  monto: string;
  conciliada: boolean;
  etiqueta: string;
  tipo: string | null;
  numero: string | null;
  fecha: string | null;
  extracto: string | null;
  banco: string;
}

/**
 * Escrituras del recibo de caja libre de integros (llx_integros_recibo_caja*): guardarPago tipo 3,
 * validarPago (consecutivo, asiento recibo_caja y entrada al banco) y anularPago. Solo lo usa
 * MotorRecibosCajaService, dentro de la transacción de quien lo llama.
 */
@Injectable()
export class MotorRecibosCajaRepositorio {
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

  /** Usuario activo (el tercero del recibo, tipo_fk_soc 3). */
  async usuario(ej: LegacyEjecutor, id: number): Promise<{ id: number; nombre: string } | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT u.rowid, TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre
          FROM ${t('user')} u WHERE u.rowid = ${id} AND u.statut = 1`,
    );
    return f ? { id: n(f.rowid), nombre: (texto(f.nombre) ?? '').trim() } : null;
  }

  /** Cuentas bancarias por id, con su cuenta contable en el PUC. */
  async cuentasBancarias(
    ej: LegacyEjecutor,
    ids: number[],
    entidad: number,
  ): Promise<CuentaBancariaRecibo[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT ba.rowid, ba.label, ba.clos, ba.courant, ba.account_number,
                 cc.codigo, cc.nombre, cc.fk_grupo_cuenta AS grupo
          FROM ${t('bank_account')} ba
          LEFT JOIN ${t('cuentas_contables')} cc ON ${MISMA(sql`cc.codigo`, sql`ba.account_number`)}
          WHERE ba.rowid IN (${lista(ids)}) AND ba.entity IN (0, ${entidad})
          ORDER BY ba.rowid, cc.rowid`,
    );
    const vistas = new Set<number>();
    const r: CuentaBancariaRecibo[] = [];
    for (const f of filas) {
      const id = n(f.rowid);
      if (vistas.has(id)) continue;
      vistas.add(id);
      r.push({
        id,
        nombre: texto(f.label) ?? '',
        cerrada: n(f.clos) !== 0,
        caja: n(f.courant) === 2,
        numeroCuenta: texto(f.account_number),
        contable: texto(f.codigo)
          ? { codigo: texto(f.codigo) ?? '', nombre: texto(f.nombre), grupo: n(f.grupo) || null }
          : null,
      });
    }
    return r;
  }

  /** Cuentas del PUC por código (la primera fila si está repetido), con si son hoja y activas. */
  async cuentasPuc(ej: LegacyEjecutor, codigos: string[]): Promise<Map<string, CuentaPucRecibo>> {
    const r = new Map<string, CuentaPucRecibo>();
    if (codigos.length === 0) return r;
    const filas = await this.filas(
      ej,
      sql`SELECT cc.codigo, cc.nombre, cc.fk_grupo_cuenta, cc.estado,
                 NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h
                              WHERE ${MISMA(sql`CAST(h.fk_cuenta_padre AS CHAR)`, sql`cc.codigo`)}) AS hoja
          FROM ${t('cuentas_contables')} cc
          WHERE cc.codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})
          ORDER BY cc.rowid`,
    );
    for (const f of filas) {
      const codigo = texto(f.codigo) ?? '';
      if (r.has(codigo)) continue;
      r.set(codigo, {
        codigo,
        nombre: texto(f.nombre) ?? '',
        grupo: f.fk_grupo_cuenta === null ? null : n(f.fk_grupo_cuenta),
        hoja: n(f.hoja) === 1,
        activa: n(f.estado) === 1,
      });
    }
    return r;
  }

  // ── Registrar ───────────────────────────────────────────────────────────────────────────

  /** Encabezado del recibo libre (guardarPago tipo 3) con referencia provisional. */
  async crearRecibo(
    tx: LegacyEjecutor,
    a: {
      idUsuarioTercero: number;
      total: string;
      observacion: string;
      fecha: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('integros_recibo_caja')} (ref, entity, tms, fk_soc, tipo_fk_soc, fk_paiement, tipo,
            amount, fk_medio_pago, observacion, estado, fecha_recibido, cuenta_contable_ingreso,
            fk_user_creat, date_creation, fk_user_modif, date_modif)
          VALUES ('(PROV)', 1, ${a.ahora}, ${a.idUsuarioTercero}, '3', NULL, 3, ${a.total}, NULL,
            ${a.observacion}, 0, ${`${a.fecha} 00:00:00`}, NULL, ${a.idUsuario}, ${a.ahora}, ${a.idUsuario}, ${a.ahora})`,
    );
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')} SET ref = ${`(PROV${id})`} WHERE rowid = ${id}`,
    );
    return id;
  }

  async metodo(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      valor: string;
      idCuenta: number;
      cuentaContable: string | null;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_recibo_caja_metodos_pago')} (fk_recibo_caja, entity, tms, amount,
            fk_metodo_pago, cuenta_contable_ingreso)
          VALUES (${a.idRecibo}, 1, ${a.ahora}, ${a.valor}, ${a.idCuenta}, ${a.cuentaContable})`,
    );
  }

  /** Línea libre del recibo (ContabilidadPagos::insertarLineaLibrePago). */
  async movimiento(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      cuenta: string;
      detalle: string;
      descripcion: string;
      debito: string;
      credito: string;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_recibo_caja_movimientos')} (fk_recibo_caja, entity, tms, fk_cuenta_contable,
            detalle, base, tipo_detalle, fk_doc, descripcion, debito, credito, fk_centro_costos)
          VALUES (${a.idRecibo}, 1, ${a.ahora}, ${a.cuenta}, ${a.detalle}, NULL, NULL, NULL, ${a.descripcion},
            ${a.debito}, ${a.credito}, NULL)`,
    );
  }

  /** Refs de recibos que siguen un patrón, bloqueadas (consecutivo con máscara). */
  async refs(tx: LegacyEjecutor, patronLike: string): Promise<string[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT ref FROM ${t('integros_recibo_caja')} WHERE ref LIKE ${patronLike} FOR UPDATE`,
    );
    return filas.map((f) => texto(f.ref) ?? '');
  }

  async validar(
    tx: LegacyEjecutor,
    a: { id: number; ref: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')} SET ref = ${a.ref}, estado = 10, fk_user_modif = ${a.idUsuario},
            date_modif = ${a.ahora} WHERE rowid = ${a.id}`,
    );
  }

  /** Asiento recibo_caja con las columnas de setAsientosContables. */
  async asiento(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      ref: string;
      fecha: string;
      fechaDocumento: string;
      idUsuarioTercero: number;
      idUsuario: number;
      ahora: string;
      movimientos: MovimientoRecibo[];
    },
  ): Promise<void> {
    const valores = a.movimientos.map(
      (m) =>
        // Corrige integros: el recibo de un usuario quedaba con tipo_tercero 2 (proveedor), es decir,
        // a nombre del tercero (societe) que tuviera el mismo id que el usuario.
        sql`(1, ${a.idRecibo}, ${a.fecha}, ${DOC_TYPE_RECIBO}, ${a.ref}, ${a.idRecibo}, NULL, NULL, 0,
          ${m.detalle}, NULL, 3, ${a.idUsuarioTercero}, '0', 'N/A', NULL, ${m.cuenta}, ${m.nombre}, ${m.etiqueta},
          '0', ${m.naturaleza === 'D' ? m.valor : '0'}, ${m.naturaleza === 'C' ? m.valor : '0'}, NULL,
          ${m.naturaleza}, ${a.ahora}, ${a.idUsuario}, ${a.ahora}, ${a.ahora}, ${a.idUsuario}, 'AC',
          'Diario de compras - compras y devoluciones', NULL, ${a.fechaDocumento})`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
            fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
            thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
            base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
            code_journal, journal_label, fk_centro_costos, fecha_documento)
          VALUES ${sql.join(valores, sql`, `)}`,
    );
  }

  /** Entrada del dinero al banco (registrarMovimientoBancarioEgreso con diferenciador 0). */
  async lineaBanco(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      ref: string;
      idCuenta: number;
      fecha: string;
      valor: string;
      codigoModo: string;
      etiqueta: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('bank')} (datec, tms, datev, dateo, amount, label, fk_account, fk_user_author, fk_type,
            num_chq, numero_compte, rappro, fk_bordereau, position, banque, emetteur)
          VALUES (${a.ahora}, ${a.ahora}, ${a.fecha}, ${a.fecha}, ${a.valor}, ${a.etiqueta}, ${a.idCuenta},
            ${a.idUsuario}, ${a.codigoModo}, ${a.ref}, '', 0, 0, 0, NULL, NULL)`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idRecibo}, ${URL_RECIBO}, ${a.ref}, ${TIPO_BANCO_LIBRE})`,
    );
  }

  async auditoria(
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

  // ── Anular ──────────────────────────────────────────────────────────────────────────────

  /** El recibo, bloqueado, con lo que decide si se anula desde aquí. */
  async reciboParaAnular(tx: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      tx,
      sql`SELECT rc.ref, rc.estado, rc.tipo, rc.tipo_fk_soc, rc.fk_soc, rc.amount,
                 (SELECT COUNT(*) FROM ${t('integros_paiement_rel')} pr
                   WHERE pr.fk_documento = rc.rowid AND pr.tipo_documento = 0) AS pagos,
                 (SELECT COUNT(*) FROM ${t('integros_recibo_caja_detail')} d WHERE d.fk_recibo_caja = rc.rowid) AS facturas
          FROM ${t('integros_recibo_caja')} rc WHERE rc.rowid = ${id} FOR UPDATE`,
    );
    return f
      ? {
          ref: texto(f.ref) ?? '',
          estado: n(f.estado),
          tipo: n(f.tipo),
          tipoTercero: n(f.tipo_fk_soc),
          idTercero: n(f.fk_soc),
          valor: texto(f.amount) ?? '0',
          /** Pagos de Dolibarr o facturas: no es un recibo libre simple. */
          complejo: n(f.pagos) > 0 || n(f.facturas) > 0,
        }
      : null;
  }

  /** Líneas de banco del recibo libre (bank_url payment_recibo_libre). */
  async lineasBanco(tx: LegacyEjecutor, id: number): Promise<LineaBancoRecibo[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT b.rowid, b.fk_account, CAST(b.amount AS DECIMAL(24,8)) AS amount, COALESCE(b.rappro, 0) AS rappro,
                 b.label, b.fk_type, b.num_chq, DATE_FORMAT(b.dateo, '%Y-%m-%d') AS dateo, b.num_releve,
                 ba.label AS banco
          FROM ${t('bank')} b
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = b.fk_account
          WHERE b.rowid IN (SELECT bu.fk_bank FROM ${t('bank_url')} bu
                             WHERE bu.type = ${TIPO_BANCO_LIBRE} AND bu.url_id = ${id})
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
    }));
  }

  async borrarLineaBanco(tx: LegacyEjecutor, idBanco: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('bank_url')} WHERE fk_bank = ${idBanco}`);
    await tx.execute(sql`DELETE FROM ${t('bank')} WHERE rowid = ${idBanco}`);
  }

  /** Movimiento de banco contrario con fecha de hoy (_reversarLineaBanco, periodo cerrado). */
  async reversarLineaBanco(
    tx: LegacyEjecutor,
    a: {
      linea: LineaBancoRecibo;
      idRecibo: number;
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
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idRecibo}, ${URL_RECIBO}, ${a.ref}, 'anulacion_recibo')`,
    );
  }

  async fechasAsiento(tx: LegacyEjecutor, id: number): Promise<string[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT DISTINCT DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE_RECIBO} AND piece_num = ${id}`,
    );
    return filas.map((f) => texto(f.fecha) ?? '');
  }

  async borrarAsiento(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE_RECIBO} AND piece_num = ${id}`,
    );
  }

  /** Asiento contrario con fecha de hoy (periodo del asiento cerrado). */
  async asientoContrario(
    tx: LegacyEjecutor,
    a: { id: number; hoy: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      SELECT entity, piece_num, ${a.hoy}, doc_type, doc_ref, fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet,
        detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, subledger_label,
        numero_compte, label_compte, LEFT(CONCAT('Anulación: ', COALESCE(label_operation, '')), 255), base,
        credit, debit, montant, CASE sens WHEN 'D' THEN 'C' WHEN 'C' THEN 'D' ELSE sens END,
        date_lim_reglement, ${a.idUsuario}, ${a.ahora}, ${a.ahora}, ${a.idUsuario}, code_journal, journal_label,
        fk_centro_costos, ${a.hoy}
      FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = ${DOC_TYPE_RECIBO} AND piece_num = ${a.id} ORDER BY rowid`);
  }

  async marcarAnulado(
    tx: LegacyEjecutor,
    a: { id: number; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')} SET estado = 20, fk_user_modif = ${a.idUsuario},
            date_modif = ${a.ahora} WHERE rowid = ${a.id}`,
    );
  }
}
