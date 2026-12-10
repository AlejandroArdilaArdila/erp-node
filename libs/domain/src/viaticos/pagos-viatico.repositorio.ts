import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** Pesos enteros como texto ("300000"); las columnas de monto son INT, amount es DECIMAL. */
const pesos = (v: unknown): string => {
  const s = texto(v ?? 0).trim() || '0';
  return s.includes('.') ? s.replace(/\.?0+$/, '') || '0' : s;
};

/** Estado de un egreso o recibo anulado en integros. */
export const PAGO_ANULADO = 20;

/** Viático con lo que necesitan desembolsar, pagar el exceso y anularlos. */
export interface ViaticoParaPago {
  id: number;
  ref: string;
  estado: number;
  idSolicitante: number;
  solicitante: string;
  solicitanteExiste: boolean;
  descripcion: string;
  montoAprobado: string;
  /** Suma de los gastos registrados (ViaticosContabilidad::totales). */
  gastado: string;
  cantGastos: number;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  idEgreso: number | null;
  idEgresoComplemento: number | null;
  idReciboReintegro: number | null;
  /** Nota contable de la legalización (con ella el saldo queda en la cuenta por cobrar). */
  idNotaLegalizacion: number | null;
  /** Deducción recurrente de nómina con la que se cobra el saldo. */
  idDeduccionNomina: number | null;
}

/** Egreso (1) o recibo (0) de integros. */
export interface PagoIntegros {
  ref: string;
  estado: number;
  monto: string;
}

/** Gasto con lo que lleva su línea en la nota de legalización. */
export interface GastoLegalizacion {
  concepto: string;
  valor: string;
  base: string;
  cuenta: string;
  idCentroCostos: number | null;
  /** 2 proveedor (societe); cualquier otro valor, usuario. */
  tipoTercero: number;
  idTercero: number | null;
}

export interface BancoViatico {
  id: number;
  nombre: string;
  cuenta: string;
}

/**
 * Escrituras del desembolso, del pago del exceso y del reintegro del viático (ViaticosContabilidad:
 * desembolsar, anularDesembolso, pagarExceso, anularExceso, generarReintegro, anularReintegro y
 * registrarHistorial). El egreso lo crea y anula el motor de egresos de compras y el recibo el de
 * recibos de caja de facturación; aquí solo el viático y su historial.
 */
@Injectable()
export class PagosViaticoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * El viático de la entidad con sus totales; con `tx`, FOR UPDATE de su fila (los gastos también
   * bloquean primero el viático, así la suma no cambia mientras tanto). `cols` dice si existen las
   * columnas que llegan al reinicializar el módulo.
   */
  async viatico(
    id: number,
    entity: number,
    cols: Set<string>,
    tx?: LegacyEjecutor,
  ): Promise<ViaticoParaPago | null> {
    const col = (c: string) => (cols.has(c) ? sql.raw(`sv.${c}`) : sql`NULL`);
    const [f] = await this.filas(
      sql`SELECT sv.rowid, sv.ref, sv.estado, sv.fk_solicitante, sv.descripcion, sv.monto_aprobado,
                 DATE_FORMAT(sv.fecha_aprobacion, '%Y-%m-%d %H:%i:%s') AS fecha_aprobacion,
                 DATE_FORMAT(sv.fecha_entrega_dinero, '%Y-%m-%d %H:%i:%s') AS fecha_entrega_dinero,
                 sv.fk_egreso, ${col('fk_egreso_complemento')} AS fk_egreso_complemento,
                 ${col('fk_recibo_reintegro')} AS fk_recibo_reintegro,
                 ${col('fk_nota_legalizacion')} AS fk_nota_legalizacion,
                 ${col('fk_deduccion_nomina')} AS fk_deduccion_nomina
            FROM ${t('gastosviaticos_solicitud_viaticos')} sv
           WHERE sv.rowid = ${id} AND sv.entity = ${entity} ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    if (!f) return null;
    const [g] = await this.filas(
      sql`SELECT COUNT(*) AS cant, COALESCE(SUM(valor), 0) AS total
            FROM ${t('gastosviaticos_gastos')} WHERE fk_solicitud = ${id}`,
      tx,
    );
    const [u] = await this.filas(
      sql`SELECT rowid, TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))) AS nombre
            FROM ${t('user')} WHERE rowid = ${n(f.fk_solicitante)}`,
      tx,
    );
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      estado: n(f.estado),
      idSolicitante: n(f.fk_solicitante),
      solicitante: texto(u?.nombre),
      solicitanteExiste: !!u,
      descripcion: texto(f.descripcion),
      montoAprobado: pesos(f.monto_aprobado),
      gastado: pesos(g?.total),
      cantGastos: n(g?.cant),
      fechaAprobacion: nulo(f.fecha_aprobacion),
      fechaEntrega: nulo(f.fecha_entrega_dinero),
      idEgreso: n(f.fk_egreso) || null,
      idEgresoComplemento: n(f.fk_egreso_complemento) || null,
      idReciboReintegro: n(f.fk_recibo_reintegro) || null,
      idNotaLegalizacion: n(f.fk_nota_legalizacion) || null,
      idDeduccionNomina: n(f.fk_deduccion_nomina) || null,
    };
  }

  /** Egreso (1) o recibo (0); null si no existe. */
  async pago(tipo: 0 | 1, id: number, tx?: LegacyEjecutor): Promise<PagoIntegros | null> {
    const tabla = t(tipo === 0 ? 'integros_recibo_caja' : 'integros_comprobantes_egresos');
    const [o] = await this.filas(
      sql`SELECT ref, estado, amount FROM ${tabla} WHERE rowid = ${id}`,
      tx,
    );
    return o ? { ref: texto(o.ref), estado: n(o.estado), monto: pesos(o.amount) } : null;
  }

  /**
   * Cuentas bancarias abiertas con cuenta contable en el plan de cuentas
   * (ViaticosContabilidad::mediosPago).
   */
  async bancos(entity: number): Promise<BancoViatico[]> {
    const f = await this.filas(
      sql`SELECT ba.rowid, ba.label, ba.account_number
            FROM ${t('bank_account')} ba
            INNER JOIN ${t('cuentas_contables')} cc
                    ON cc.codigo COLLATE utf8mb4_general_ci = ba.account_number COLLATE utf8mb4_general_ci
           WHERE ba.clos = 0 AND ba.entity = ${entity}
           ORDER BY ba.label, ba.rowid`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      nombre: texto(o.label),
      cuenta: texto(o.account_number),
    }));
  }

  /** Aprobado → Desembolsado con su egreso; false si ya no estaba aprobado. */
  async desembolsar(
    tx: LegacyEjecutor,
    id: number,
    idEgreso: number,
    fechaEntrega: string,
  ): Promise<boolean> {
    const [r] = await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET estado = 3, fk_egreso = ${idEgreso}, fecha_entrega_dinero = ${fechaEntrega}
       WHERE rowid = ${id} AND estado = 2`);
    return n((r as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  /** Desembolsado → Aprobado, sin egreso ni fecha de entrega; false si ya no estaba desembolsado. */
  async anularDesembolso(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const [r] = await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET estado = 2, fk_egreso = NULL, fecha_entrega_dinero = NULL
       WHERE rowid = ${id} AND estado = 3`);
    return n((r as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  /** Egreso del exceso amarrado al viático (null lo desamarra). */
  async fijarComplemento(tx: LegacyEjecutor, id: number, idEgreso: number | null): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET fk_egreso_complemento = ${idEgreso}
       WHERE rowid = ${id}`);
  }

  /** Recibo de reintegro amarrado al viático (null lo desamarra). */
  async fijarReintegro(tx: LegacyEjecutor, id: number, idRecibo: number | null): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET fk_recibo_reintegro = ${idRecibo}
       WHERE rowid = ${id}`);
  }

  /** Deducción de nómina que cobra el saldo del viático (null la desamarra). */
  async fijarDeduccion(tx: LegacyEjecutor, id: number, idDeduccion: number | null): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET fk_deduccion_nomina = ${idDeduccion}
       WHERE rowid = ${id}`);
  }

  /** Gastos del viático en el orden de la nota de legalización (fecha y rowid). */
  async gastosLegalizacion(tx: LegacyEjecutor, id: number): Promise<GastoLegalizacion[]> {
    const f = await this.filas(
      sql`SELECT concepto, valor, base, fk_cuenta_contable, fk_centro_costos, tipo_tercero, fk_tercero
            FROM ${t('gastosviaticos_gastos')} WHERE fk_solicitud = ${id}
           ORDER BY fecha, rowid`,
      tx,
    );
    return f.map((o) => ({
      concepto: texto(o.concepto),
      valor: pesos(o.valor),
      base: pesos(o.base),
      cuenta: texto(o.fk_cuenta_contable).trim(),
      idCentroCostos: n(o.fk_centro_costos) || null,
      tipoTercero: n(o.tipo_tercero),
      idTercero: n(o.fk_tercero) || null,
    }));
  }

  /** Desembolsado → Legalizado con su nota; false si ya no estaba desembolsado. */
  async legalizar(
    tx: LegacyEjecutor,
    id: number,
    l: { idNota: number; fechaCierre: string; gastado: string; extendido: string },
  ): Promise<boolean> {
    const [r] = await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET estado = 4, fk_nota_legalizacion = ${l.idNota}, fecha_cierre = ${l.fechaCierre},
             monto_gastado = ${l.gastado}, monto_extendido = ${l.extendido}
       WHERE rowid = ${id} AND estado = 3`);
    return n((r as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  /** Legalizado → Desembolsado, sin nota ni fecha de cierre; false si ya no estaba legalizado. */
  async revertirLegalizacion(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const [r] = await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET estado = 3, fecha_cierre = NULL, fk_nota_legalizacion = NULL
       WHERE rowid = ${id} AND estado = 4`);
    return n((r as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  /** Referencia y estado de una nota contable; null si no existe. */
  async nota(tx: LegacyEjecutor, id: number): Promise<{ ref: string; estado: number } | null> {
    const [o] = await this.filas(
      sql`SELECT ref, estado FROM ${t('integros_notas_contables')} WHERE rowid = ${id}`,
      tx,
    );
    return o ? { ref: texto(o.ref), estado: n(o.estado) } : null;
  }

  /** Si la deducción de nómina del cobro del saldo existe y está activa (cobroNomina). */
  async cobroActivo(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT active FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id}`,
      tx,
    );
    return !!o && n(o.active) === 1;
  }

  /** Constancia en el historial del viático (ViaticosContabilidad::registrarHistorial). */
  async historial(
    tx: LegacyEjecutor,
    h: {
      entity: number;
      idViatico: number;
      fecha: string;
      idUsuario: number;
      accion: string;
      detalle: string;
      tipoDoc: string | null;
      idDoc: number | null;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('gastosviaticos_historial')}
             (entity, fk_viatico, fecha, fk_user, accion, detalle, tipo_doc, fk_doc)
      VALUES (${h.entity}, ${h.idViatico}, ${h.fecha}, ${h.idUsuario}, ${h.accion}, ${h.detalle},
              ${h.tipoDoc}, ${h.idDoc})`);
  }
}
