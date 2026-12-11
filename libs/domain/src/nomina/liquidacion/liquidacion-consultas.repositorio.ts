import { Inject, Injectable } from '@nestjs/common';
import {
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import {
  Fila,
  t,
  CampoLiquidaciones,
  CAMPOS_LIQUIDACIONES,
  CampoDetalle,
  CAMPOS_DETALLE,
  CampoHistorial,
  CAMPOS_HISTORIAL,
  CampoHistorialCampos,
  CAMPOS_HISTORIAL_CAMPOS,
  CampoLog,
  CAMPOS_LOG,
} from './liquidacion.sql.js';

/**
 * Consultas de las pantallas de nómina: listado de liquidaciones, detalle, historial de cambios,
 * log de acciones y estadísticas del año.
 */
@Injectable()
export class LiquidacionConsultasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ─── Consultas ───────────────────────────────────────────────────────────

  private static readonly DESDE_LIQUIDACIONES = sql`FROM ${t('liquidaciones_totales')} llt
    LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = llt.fk_centro_costo`;

  /** listNominas: liquidaciones del año/mes con la fecha de consignación y si ya se egresaron. */
  async liquidaciones(
    anio: number,
    mes: number,
    c: ConsultaGrilla<CampoLiquidaciones>,
  ): Promise<{ filas: Fila[]; total: number }> {
    const where = sql`1 = 1
      ${mes > 0 ? sql`AND MONTH(llt.fechainicio) = ${mes}` : sql``}
      ${anio > 0 ? sql`AND YEAR(llt.fechainicio) = ${anio}` : sql``}
      AND ${condicionesGrilla(CAMPOS_LIQUIDACIONES, c.filtros)}`;
    const desde = LiquidacionConsultasRepositorio.DESDE_LIQUIDACIONES;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT llt.*, cc.titulo AS centro_costo_titulo,
              (SELECT MAX(ice.fecha_recibido) FROM ${t('nomina_liquidador')} nl
               JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = nl.fk_egreso
               WHERE nl.fk_liquidaciones_totales = llt.rowid AND ice.estado > 0 AND ice.estado <> 20
              ) AS fecha_consignacion,
              (SELECT IF(COUNT(*) = 0, 0, IF(MIN(CASE
                         WHEN COALESCE(nl.total_neto, 0) <= 0 THEN 1
                         WHEN nl.fk_egreso IS NULL THEN 0
                         WHEN ice.estado <= 0 OR ice.estado = 20 THEN 0
                         ELSE 1 END) = 1, 1, 0))
               FROM ${t('nomina_liquidador')} nl
               LEFT JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = nl.fk_egreso
               WHERE nl.fk_liquidaciones_totales = llt.rowid
              ) AS egresados
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_LIQUIDACIONES, c.orden, sql`llt.rowid DESC`, 'llt.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** detalleNomina: filas no eliminadas de la liquidación con los datos del empleado. */
  async detalle(
    id: number,
    soloSinEgreso: boolean,
    c: ConsultaGrilla<CampoDetalle> | null,
  ): Promise<{ filas: Fila[]; total: number }> {
    const sinEgreso = soloSinEgreso
      ? sql`AND t.total_neto > 0 AND (t.fk_egreso IS NULL OR t.fk_egreso = 0 OR NOT EXISTS (
            SELECT 1 FROM ${t('integros_comprobantes_egresos')} ice2
            WHERE ice2.rowid = t.fk_egreso AND ice2.estado IN (0, 10)))`
      : sql``;
    const desde = sql`FROM ${t('nomina_liquidador')} t
      LEFT JOIN ${t('user')} u ON u.rowid = t.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('c_country')} cou ON cou.rowid = u.fk_country`;
    const where = sql`t.fk_liquidaciones_totales = ${id} AND t.status <> 3
      AND ${condicionesGrilla(CAMPOS_DETALLE, c?.filtros ?? [])} ${sinEgreso}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(t.rowid) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT ue.cedula, CONCAT(u.lastname, ' ', u.firstname) AS fullname,
              CAST(t.horas_extras_diurnas + t.horas_extras_nocturnas + t.horas_extras_festivas
                + t.horas_extras_festivas_nocturnas + t.horas_nocturnas + t.horas_festivas
                + t.horas_festivas_nocturnas AS CHAR) AS totalExtras,
              t.rowid, t.ref, t.periodo_inicio, t.periodo_fin, t.fecha_liquidacion, t.status,
              CAST(t.salario_devengado AS CHAR) AS salario_devengado,
              CAST(t.total_devengado AS CHAR) AS total_devengado,
              CAST(t.total_deducido AS CHAR) AS total_deducido, CAST(t.salud AS CHAR) AS salud,
              CAST(t.pension AS CHAR) AS pension, CAST(t.total_neto AS CHAR) AS total_neto,
              t.dias_trabajados, CAST(t.fondo_solidaridad AS CHAR) AS fondo_solidaridad,
              COALESCE(t.dias_vacaciones, 0) AS dias_vacaciones,
              COALESCE(t.dias_vacaciones_cal, 0) AS dias_vacaciones_cal,
              COALESCE(t.dias_descanso_vacaciones, 0) AS dias_descanso_vacaciones,
              CAST(t.bono AS CHAR) AS bono, CAST(t.bono_ocasional AS CHAR) AS bono_ocasional,
              CAST(t.auxilio_transporte AS CHAR) AS auxilio_transporte,
              CAST(COALESCE(t.valor_prima_periodo, 0) AS CHAR) AS valor_prima_periodo,
              CAST(COALESCE(t.valor_vacaciones_periodo, 0) AS CHAR) AS valor_vacaciones_periodo,
              CAST(COALESCE(t.valor_licencia_periodo, 0) AS CHAR) AS valor_licencia_periodo,
              CAST(COALESCE(t.intereses_cesantias, 0) AS CHAR) AS intereses_cesantias,
              CAST(IFNULL(t.otras_deducciones, 0) + IFNULL(t.deduccion_ocasional, 0) AS CHAR) AS otras_deducciones,
              CAST(t.retencion AS CHAR) AS retencion, t.fk_user,
              CAST(t.horas_extras_diurnas AS CHAR) AS horas_extras_diurnas,
              CASE WHEN ice.estado <= 0 OR ice.estado = 10 THEN t.fk_egreso ELSE 0 END AS fk_egreso
            ${desde}
            LEFT JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = t.fk_egreso
            WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_DETALLE, c?.orden ?? null, sql`t.rowid ASC`, 't.rowid')}
            ${c ? sql`LIMIT ${c.cantidad} OFFSET ${c.desde}` : sql``}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  async historial(c: ConsultaGrilla<CampoHistorial>): Promise<{ filas: Fila[]; total: number }> {
    const desde = sql`FROM ${t('nomina_liquidacion_historial')} h LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user`;
    const where = condicionesGrilla(CAMPOS_HISTORIAL, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT h.rowid, h.tms, h.fk_user, h.tipo_accion, h.fk_liquidacion, h.referencia,
                   h.periodo_inicio, h.periodo_fin, h.descripcion,
                   CONCAT(u.firstname, ' ', u.lastname) AS fullname
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL, c.orden, sql`h.rowid DESC`, 'h.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** Fila del historial (para asociar el detalle viejo, sin fk_historial). */
  async filaHistorial(id: number): Promise<{ idLiquidacion: number | null; tms: string } | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT fk_liquidacion, tms FROM ${t('nomina_liquidacion_historial')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      idLiquidacion: f.fk_liquidacion === null ? null : entero(f.fk_liquidacion),
      tms: texto(f.tms) ?? '',
    };
  }

  async historialCampos(
    d: {
      idLiquidacion: number;
      idHistorial: number;
      historial: { idLiquidacion: number | null; tms: string } | null;
      conFkHistorial: boolean;
    },
    c: ConsultaGrilla<CampoHistorialCampos>,
  ): Promise<{ filas: Fila[]; total: number }> {
    let filtro = sql`h.fk_liquidaciones_totales = ${d.idLiquidacion}`;
    if (d.idHistorial > 0) {
      // Los registros de antes de fk_historial: misma liquidación y ± 15 s
      const legado = d.historial?.idLiquidacion
        ? sql`(h.fk_liquidaciones_totales = ${d.historial.idLiquidacion}
                 AND ABS(TIMESTAMPDIFF(SECOND, h.tms, ${d.historial.tms})) <= 15)`
        : sql`0`;
      filtro = d.conFkHistorial
        ? sql`(h.fk_historial = ${d.idHistorial} OR (h.fk_historial IS NULL AND ${legado}))`
        : legado;
    }
    const desde = sql`FROM ${t('nomina_liquidador_historial_campos')} h
      LEFT JOIN ${t('user')} ua ON ua.rowid = h.fk_user
      LEFT JOIN ${t('user')} ue ON ue.rowid = h.fk_user_empleado`;
    const where = sql`${filtro} AND ${condicionesGrilla(CAMPOS_HISTORIAL_CAMPOS, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT h.rowid, h.tms, h.referencia, h.cambios,
                   CONCAT(ua.firstname, ' ', ua.lastname) AS fullname,
                   CONCAT(ue.firstname, ' ', ue.lastname) AS empleado
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL_CAMPOS, c.orden, sql`h.rowid DESC`, 'h.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  async logs(c: ConsultaGrilla<CampoLog>): Promise<{ filas: Fila[]; total: number }> {
    const desde = sql`FROM ${t('user_historial')} uh
      INNER JOIN ${t('user')} ua ON ua.rowid = uh.fk_user_creat
      LEFT JOIN ${t('user')} us ON us.rowid = uh.fk_user`;
    const where = condicionesGrilla(CAMPOS_LOG, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT uh.rowid, uh.tms, uh.descripcion,
                   CONCAT(ua.firstname, ' ', ua.lastname) AS fullname,
                   CONCAT(us.firstname, ' ', us.lastname) AS empleado
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_LOG, c.orden, sql`uh.rowid DESC`, 'uh.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** getNominaStats: liquidaciones del año por estado y neto liquidado. */
  async estadisticas(anio: number): Promise<Fila> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) AS borradores,
            SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS activas,
            SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS liquidadas,
            CAST(COALESCE(SUM(CASE WHEN status = 2 THEN pagosnetos ELSE 0 END), 0) AS CHAR) AS neto
          FROM ${t('liquidaciones_totales')} WHERE YEAR(fechainicio) = ${anio}`,
    );
    return f ?? {};
  }
}
