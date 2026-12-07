import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  DOC_TYPE_DEPRECIACION,
  type PeriodoDepreciacion,
  type ValoresUnidades,
} from './depreciaciones.reglas.js';
import type { AsientoPorCuenta } from './notas-contables.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null => (v === null || v === undefined ? null : texto(v));
const n = (v: unknown) => Number(v ?? 0);
const fecha = (v: unknown): string => texto(v).slice(0, 10);

/** Conteos y montos de un activo (o de un año) en un rango de cuotas. */
export interface TotalesDepreciacion {
  pendientes: number;
  contabilizados: number;
  montoPendiente: string;
  montoContabilizado: string;
}

export interface ActivoResumen extends TotalesDepreciacion {
  id: number;
  ref: string;
  label: string;
  metodo: string;
  unidadProduccion: string;
  total: number;
}

export interface AnioResumen extends TotalesDepreciacion {
  anio: number;
  activos: number;
  total: number;
}

export interface ActivoDepreciable {
  id: number;
  ref: string;
  label: string;
  metodo: string;
  unidadProduccion: string;
  capacidad: string | null;
  costo: string;
  salvamento: string;
  cuentaGasto: string;
  cuentaActivo: string;
  idCentroCosto: number | null;
}

const totales = (o: Fila): TotalesDepreciacion => ({
  pendientes: n(o.pendientes),
  contabilizados: n(o.contabilizados),
  montoPendiente: texto(o.monto_pendiente ?? '0'),
  montoContabilizado: texto(o.monto_contabilizado ?? '0'),
});

/** Columnas de conteos y montos por estado (sin las cuotas sin monto, como integros). */
const SUMAS = sql`
  SUM(c.estado = 0) AS pendientes,
  SUM(c.estado = 1) AS contabilizados,
  COALESCE(SUM(CASE WHEN c.estado = 0 THEN c.depreciacion_periodo END), 0) AS monto_pendiente,
  COALESCE(SUM(CASE WHEN c.estado = 1 THEN c.depreciacion_periodo END), 0) AS monto_contabilizado`;

/**
 * Lecturas y escrituras de la depreciación del cierre fiscal (api_cierrefiscal de integros):
 * cronograma de llx_integros_depreciacion_cronograma, unidades de producción y los asientos
 * depreciacion_activo del libro contable.
 */
@Injectable()
export class DepreciacionesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  /** Activos de la entidad con cuotas que terminan hasta el corte (postDepreciacionPreview). */
  async resumenHasta(entidad: number, corte: string): Promise<ActivoResumen[]> {
    const f = await this.filas(sql`
      SELECT a.rowid, a.ref, a.label, a.metodo_depreciacion, a.unidad_produccion,
             COUNT(*) AS total, ${SUMAS}
        FROM ${t('integros_activosfijos')} a
        JOIN ${t('integros_depreciacion_cronograma')} c ON c.fk_activo = a.rowid
       WHERE a.entity = ${entidad} AND c.fecha_fin <= ${corte}
       GROUP BY a.rowid, a.ref, a.label, a.metodo_depreciacion, a.unidad_produccion
       ORDER BY a.ref, a.rowid`);
    return f.map((o) => this.activoResumen(o));
  }

  /** Activos con cuotas que terminan en el año (postDepreciacionHistorico). */
  async resumenAnio(entidad: number, anio: number): Promise<ActivoResumen[]> {
    const f = await this.filas(sql`
      SELECT a.rowid, a.ref, a.label, a.metodo_depreciacion, a.unidad_produccion,
             COUNT(*) AS total, ${SUMAS}
        FROM ${t('integros_activosfijos')} a
        JOIN ${t('integros_depreciacion_cronograma')} c ON c.fk_activo = a.rowid
       WHERE a.entity = ${entidad}
         AND c.fecha_fin BETWEEN ${`${anio}-01-01`} AND ${`${anio}-12-31`}
       GROUP BY a.rowid, a.ref, a.label, a.metodo_depreciacion, a.unidad_produccion
       ORDER BY a.ref, a.rowid`);
    return f.map((o) => this.activoResumen(o));
  }

  private activoResumen(o: Fila): ActivoResumen {
    return {
      id: n(o.rowid),
      ref: texto(o.ref),
      label: texto(o.label),
      metodo: texto(o.metodo_depreciacion),
      unidadProduccion: texto(o.unidad_produccion),
      total: n(o.total),
      ...totales(o),
    };
  }

  /** Cuotas por año de fin (postDepreciacionHistoricoAnios). */
  async resumenAnios(entidad: number): Promise<AnioResumen[]> {
    const f = await this.filas(sql`
      SELECT YEAR(c.fecha_fin) AS anio, COUNT(DISTINCT a.rowid) AS activos,
             COUNT(*) AS total, ${SUMAS}
        FROM ${t('integros_activosfijos')} a
        JOIN ${t('integros_depreciacion_cronograma')} c ON c.fk_activo = a.rowid
       WHERE a.entity = ${entidad}
       GROUP BY YEAR(c.fecha_fin)
       ORDER BY anio`);
    return f.map((o) => ({
      anio: n(o.anio),
      activos: n(o.activos),
      total: n(o.total),
      ...totales(o),
    }));
  }

  async activo(
    entidad: number,
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<ActivoDepreciable | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, ref, label, metodo_depreciacion, unidad_produccion, capacidad_produccion,
                 amount, valor_salvamento, cuenta_depreciacion_gasto, cuenta_depreciacion_activo,
                 fk_centro_costo
            FROM ${t('integros_activosfijos')}
           WHERE rowid = ${id} AND entity = ${entidad}`,
      ej,
    );
    if (!o) return null;
    return {
      id: n(o.rowid),
      ref: texto(o.ref),
      label: texto(o.label),
      metodo: texto(o.metodo_depreciacion),
      unidadProduccion: texto(o.unidad_produccion),
      capacidad: nulo(o.capacidad_produccion),
      costo: texto(o.amount ?? '0'),
      salvamento: texto(o.valor_salvamento ?? '0'),
      cuentaGasto: texto(o.cuenta_depreciacion_gasto).trim(),
      cuentaActivo: texto(o.cuenta_depreciacion_activo).trim(),
      idCentroCosto: n(o.fk_centro_costo) > 0 ? n(o.fk_centro_costo) : null,
    };
  }

  /** Activo de un período del cronograma, solo si es de la entidad. */
  async activoDePeriodo(entidad: number, idPeriodo: number): Promise<number | null> {
    const [o] = await this.filas(sql`
      SELECT c.fk_activo
        FROM ${t('integros_depreciacion_cronograma')} c
        JOIN ${t('integros_activosfijos')} a ON a.rowid = c.fk_activo
       WHERE c.rowid = ${idPeriodo} AND a.entity = ${entidad}`);
    return o ? n(o.fk_activo) : null;
  }

  /**
   * Cronograma completo del activo. Con `bloquear`, FOR UPDATE de todas sus cuotas (por rowid):
   * dos usuarios sobre el mismo activo se atienden uno tras otro.
   */
  async cronograma(
    idActivo: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<PeriodoDepreciacion[]> {
    const f = await this.filas(
      sql`SELECT rowid, periodo, fecha_inicio, fecha_fin, valor_libros_inicio, depreciacion_periodo,
                 depreciacion_acumulada, valor_libros_fin, tasa_aplicada, unidades_produccion, estado
            FROM ${t('integros_depreciacion_cronograma')}
           WHERE fk_activo = ${idActivo}
           ORDER BY rowid ${bloquear ? sql`FOR UPDATE` : sql``}`,
      ej,
    );
    return f
      .map((o) => ({
        id: n(o.rowid),
        periodo: n(o.periodo),
        fechaInicio: fecha(o.fecha_inicio),
        fechaFin: fecha(o.fecha_fin),
        valorLibrosInicio: nulo(o.valor_libros_inicio),
        depreciacionPeriodo: nulo(o.depreciacion_periodo),
        depreciacionAcumulada: nulo(o.depreciacion_acumulada),
        valorLibrosFin: nulo(o.valor_libros_fin),
        tasa: nulo(o.tasa_aplicada),
        unidades: nulo(o.unidades_produccion),
        estado: n(o.estado),
      }))
      .sort((a, b) => a.periodo - b.periodo || a.id - b.id);
  }

  /** Asientos de depreciación de esas cuotas, por cuenta (integrosContabilidadTabsAsientos). */
  async asientosPorCuenta(
    ids: readonly number[],
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<AsientoPorCuenta[]> {
    if (ids.length === 0) return [];
    const f = await this.filas(
      sql`SELECT numero_compte, label_compte, SUM(debit) AS d, SUM(credit) AS c, COUNT(*) AS lineas
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE doc_type = ${DOC_TYPE_DEPRECIACION}
             AND piece_num IN (${sql.join(
               ids.map((i) => sql`${i}`),
               sql`, `,
             )})
           GROUP BY numero_compte, label_compte
           ORDER BY numero_compte`,
      ej,
    );
    return f.map((o) => ({
      cuenta: texto(o.numero_compte),
      nombre: texto(o.label_compte),
      debito: texto(o.d ?? '0'),
      credito: texto(o.c ?? '0'),
      lineas: n(o.lineas),
    }));
  }

  /** Fechas del asiento de una cuota (para el periodo cerrado al revertir). */
  async fechasAsiento(
    idPeriodo: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<string[]> {
    const f = await this.filas(
      sql`SELECT DISTINCT DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE doc_type = ${DOC_TYPE_DEPRECIACION} AND piece_num = ${idPeriodo}`,
      ej,
    );
    return f.map((o) => texto(o.fecha));
  }

  /** Marca la cuota; false si ya no estaba en el estado esperado. */
  async cambiarEstado(
    tx: LegacyEjecutor,
    idPeriodo: number,
    de: 0 | 1,
    a: 0 | 1,
  ): Promise<boolean> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('integros_depreciacion_cronograma')} SET estado = ${a}, tms = NOW()
           WHERE rowid = ${idPeriodo} AND estado = ${de}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows === 1;
  }

  /** setAsientosContables de integros para el asiento de una cuota: gasto al débito, acumulada al crédito. */
  async insertarAsiento(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      idPeriodo: number;
      fecha: string;
      ref: string;
      concepto: string;
      monto: string;
      idUsuario: number;
      gasto: { cuenta: string; nombre: string; idCentroCosto: number | null };
      activo: { cuenta: string; nombre: string };
    },
  ): Promise<void> {
    const fila = (cuenta: string, nombre: string, sentido: 'D' | 'C', centro: number | null) =>
      sql`(${a.entidad}, ${a.idPeriodo}, ${a.fecha}, ${DOC_TYPE_DEPRECIACION}, ${a.ref}, ${a.idPeriodo},
        NULL, NULL, 0, NULL, NULL, NULL, 0, '0', 'N/A', NULL, ${cuenta}, ${nombre}, ${a.concepto}, 0,
        ${sentido === 'D' ? a.monto : 0}, ${sentido === 'C' ? a.monto : 0}, NULL, ${sentido},
        CURRENT_TIMESTAMP, ${a.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${a.idUsuario}, 'AC',
        'Diario de compras - compras y devoluciones', ${centro}, ${a.fecha})`;
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      VALUES ${fila(a.gasto.cuenta, a.gasto.nombre, 'D', a.gasto.idCentroCosto)},
             ${fila(a.activo.cuenta, a.activo.nombre, 'C', null)}`);
  }

  async borrarAsiento(tx: LegacyEjecutor, idPeriodo: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
           WHERE doc_type = ${DOC_TYPE_DEPRECIACION} AND piece_num = ${idPeriodo}`,
    );
  }

  /** Nuevos valores de los períodos por producción. */
  async guardarValores(tx: LegacyEjecutor, valores: readonly ValoresUnidades[]): Promise<void> {
    for (const v of valores) {
      await tx.execute(
        sql`UPDATE ${t('integros_depreciacion_cronograma')}
               SET unidades_produccion = ${v.unidades}, depreciacion_periodo = ${v.depreciacionPeriodo},
                   depreciacion_acumulada = ${v.depreciacionAcumulada},
                   valor_libros_inicio = ${v.valorLibrosInicio}, valor_libros_fin = ${v.valorLibrosFin},
                   tms = NOW()
             WHERE rowid = ${v.id} AND estado = 0`,
      );
    }
  }

  /** Registro en llx_integros_depreciacion_unidades (uno por cada vez que se guardan). */
  async registrarUnidades(
    tx: LegacyEjecutor,
    r: {
      idActivo: number;
      idPeriodo: number;
      fecha: string;
      unidades: string;
      descripcion: string;
      entidad: number;
      ahora: string;
      idUsuario: number;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_depreciacion_unidades')} (fk_activo, fk_cronograma, fecha, unidades,
        descripcion, entity, date_creation, fk_user_creat)
      VALUES (${r.idActivo}, ${r.idPeriodo}, ${r.fecha}, ${r.unidades}, ${r.descripcion}, ${r.entidad},
        ${r.ahora}, ${r.idUsuario})`);
  }

  /** Auditoría del activo (integrosAuditoriaTabsIniciar('activos_fijos', id, 'depreciacion')). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      idActivo: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('activos_fijos', '/custom/integros/src/contabilidad/cierreFiscal.php#depreciacion',
        'integros_activofijo', ${a.idActivo}, NULL, ${a.idUsuario}, ${a.ahora},
        ${JSON.stringify(a.cambios)})`);
  }
}
