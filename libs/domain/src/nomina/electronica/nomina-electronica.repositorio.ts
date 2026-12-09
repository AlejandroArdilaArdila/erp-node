import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { EGRESO_VALIDADO } from '../cesantias/cesantias.js';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { rangoMes } from '../provisiones/provisiones.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
export type Fila = Record<string, unknown>;

const EGRESOS = 'integros_comprobantes_egresos';
/** Fecha del egreso: la de recibido o, sin ella, la de creación. */
const fechaEgreso = sql`COALESCE(ce.fecha_recibido, ce.date_creation)`;

/**
 * SQL de la nómina electrónica (Liquidador::fetchAllByMonth y getPreXml de custom/nomina): las
 * nóminas validadas del mes con sus devengos y deducciones, libranzas, empleados y novedades.
 */
@Injectable()
export class NominaElectronicaRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Nóminas validadas que terminan en el mes, sin contratistas (106 y 109), con la última fila de
   * devengos y de deducciones de cada una (sumar las filas repetidas duplicaría valores).
   */
  nominasMes(anio: number, mes: number): Promise<Fila[]> {
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT t.rowid, t.fk_user, ${diaSql(sql`t.periodo_inicio`)} AS periodo_inicio,
            ${diaSql(sql`t.periodo_fin`)} AS periodo_fin,
            ${diaSql(sql`t.fecha_liquidacion`)} AS fecha_liquidacion,
            t.dias_trabajados, t.dias_descanso_vacaciones, t.dias_vacaciones, t.basico,
            t.total_devengado, t.total_deducido, t.total_neto, t.salario_devengado,
            t.auxilio_transporte, t.bono, t.bono_ocasional, t.comision,
            t.no_horas_extras_diurnas, t.horas_extras_diurnas,
            t.no_horas_extras_nocturnas, t.horas_extras_nocturnas,
            t.no_horas_extras_festivas, t.horas_extras_festivas,
            t.no_horas_extras_festivas_nocturnas, t.horas_extras_festivas_nocturnas,
            t.no_horas_nocturnas, t.horas_nocturnas, t.no_horas_festivas, t.horas_festivas,
            t.no_horas_festivas_nocturnas, t.horas_festivas_nocturnas,
            t.sueldo_incapacidad_empresa, t.sueldo_incapacidad_eps, t.sueldo_incapacidad_arl,
            t.sueldo_incapacidad_100, t.valor_vacaciones_periodo, t.valor_licencia_periodo,
            t.valor_prima_periodo, t.intereses_cesantias, t.salud, t.pension,
            t.fondo_solidaridad, t.retencion, t.retencion_ica, t.otras_deducciones,
            t.deduccion_ocasional,
            dv.anticipos, dv.auxilios_s, dv.auxilios_ns, dv.dotacion, dv.apoyo_sostenimiento,
            dv.teletrabajo, dv.bonificacion, dv.indemnizacion, dv.reintegro, dv.viaticos,
            dv.viaticos_ns,
            dd.sancion_publica, dd.sancion_privada, dd.anticipos AS anticipos_descontados
          FROM ${t('nomina_liquidador')} t
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = t.fk_user
          LEFT JOIN ${t('devengos_nomina')} dv ON dv.rowid =
            (SELECT MAX(x.rowid) FROM ${t('devengos_nomina')} x WHERE x.fk_nomina = t.rowid)
          LEFT JOIN ${t('deducciones_nomina')} dd ON dd.rowid =
            (SELECT MAX(y.rowid) FROM ${t('deducciones_nomina')} y WHERE y.fk_nomina = t.rowid)
          WHERE t.status = 2 AND t.periodo_fin >= ${desde} AND t.periodo_fin < ${hasta}
            AND COALESCE(ue.tipo_contrato, 0) NOT IN (106, 109)
          ORDER BY t.fk_user, t.periodo_inicio, t.rowid`,
    );
  }

  /** Libranzas descontadas en las nóminas, por nómina y libranza; [] sin las tablas. */
  async libranzas(idsNominas: readonly number[]): Promise<Fila[]> {
    if (idsNominas.length === 0) return [];
    const tablas = await this.base.tablasExistentes(['libranzas', 'libranzas_pagos']);
    if (tablas.size < 2) return [];
    return this.filas(
      sql`SELECT lp.fk_nomina, l.descripcion, SUM(lp.value) AS valor
          FROM ${t('libranzas_pagos')} lp
          INNER JOIN ${t('libranzas')} l ON l.rowid = lp.fk_libranza
          WHERE lp.fk_nomina IN (${listaIds(idsNominas)})
          GROUP BY lp.fk_nomina, l.rowid, l.descripcion
          ORDER BY lp.fk_nomina, l.rowid`,
    );
  }

  private async hay(...tablas: string[]): Promise<boolean> {
    return (await this.base.tablasExistentes([EGRESOS, ...tablas])).size === tablas.length + 1;
  }

  /**
   * Anticipos de vacaciones pagados en el mes con egreso validado (_vacacionesPagadasMes, origen
   * anticipo); [] sin las tablas.
   */
  async vacacionesAnticipo(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.hay('nomina_vacaciones_pagos', 'vacaciones'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT pg.fk_user, ${diaSql(sql`pg.fecha_pago`)} AS fecha, ${diaSql(sql`pg.desde`)} AS desde,
            ${diaSql(sql`pg.hasta`)} AS hasta, pg.dias, pg.valor, pg.valor_descanso, pg.salud,
            pg.pension, pg.fondo_solidaridad, pg.retencion, pg.neto,
            COALESCE(v.vacaciones_trabajadas, 0) AS trabajadas
          FROM ${t('nomina_vacaciones_pagos')} pg
          INNER JOIN ${t('vacaciones')} v ON v.rowid = pg.fk_vacacion
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = pg.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE pg.origen = 'anticipo' AND pg.estado = 1
            AND pg.fecha_pago >= ${desde} AND pg.fecha_pago < ${hasta}
          ORDER BY pg.fk_user, pg.desde, pg.rowid`,
    );
  }

  /** Anticipos de prima pagados en el mes con egreso validado (pagadosMes); [] sin las tablas. */
  async primaAnticipos(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.hay('nomina_prima_anticipos'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT a.fk_user, ${diaSql(sql`a.fecha_pago`)} AS fecha, a.dias_causados, a.valor,
            a.retencion, a.neto
          FROM ${t('nomina_prima_anticipos')} a
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = a.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE a.fecha_pago >= ${desde} AND a.fecha_pago < ${hasta}
          ORDER BY a.fk_user, a.rowid`,
    );
  }

  /**
   * Primas del semestre (llx_prima) cuyo egreso se validó en el mes, con lo anticipado en el
   * semestre (el egreso paga solo el saldo); [] sin las tablas.
   */
  async primasEgreso(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.hay('prima'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    const conAnticipos = await this.hay('nomina_prima_anticipos');
    const anticipado = conAnticipos
      ? sql`(SELECT COALESCE(SUM(a.valor), 0) FROM ${t('nomina_prima_anticipos')} a
            INNER JOIN ${t(EGRESOS)} ca ON ca.rowid = a.fk_egreso AND ca.estado = ${EGRESO_VALIDADO}
            WHERE a.fk_user = p.fk_user AND a.anio = YEAR(p.fecha) AND a.semestre = p.semestre)`
      : sql`0`;
    return this.filas(
      sql`SELECT p.fk_user, ${diaSql(fechaEgreso)} AS fecha, p.dias_trabajados, p.valor_prima,
            ${anticipado} AS anticipado
          FROM ${t('prima')} p
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE ${fechaEgreso} >= ${desde} AND ${fechaEgreso} < ${hasta}
          ORDER BY p.fk_user, p.rowid`,
    );
  }

  /** Cesantías e intereses (llx_cesantias) cuyo egreso se validó en el mes; [] sin las tablas. */
  async cesantiasEgreso(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.hay('cesantias'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT c.fk_user, ${diaSql(fechaEgreso)} AS fecha, c.valor_cesantias, c.interes_cesantias
          FROM ${t('cesantias')} c
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = c.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE ${fechaEgreso} >= ${desde} AND ${fechaEgreso} < ${hasta}
          ORDER BY c.fk_user, c.rowid`,
    );
  }

  /**
   * Liquidaciones de contrato no anuladas pagadas en el mes (fecha de pago o, sin ella, la del
   * egreso validado), con los valores guardados; [] sin las tablas.
   */
  async liquidaciones(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.hay('nomina_liquidacion_contrato'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    const pago = sql`COALESCE(lc.fecha_pago, ${fechaEgreso})`;
    return this.filas(
      sql`SELECT lc.rowid, lc.fk_user, ${diaSql(pago)} AS fecha,
            ${diaSql(sql`lc.fecha_retiro`)} AS fecha_retiro, lc.dias_sueldo, lc.sueldo, lc.auxilio,
            lc.horas_extras, lc.incapacidades, lc.licencias, lc.prima, lc.dias_prima, lc.cesantias,
            lc.intereses, lc.vacaciones, lc.dias_vacaciones, lc.indemnizacion, lc.bono, lc.salud,
            lc.pension, lc.prestamos
          FROM ${t('nomina_liquidacion_contrato')} lc
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = lc.fk_egreso AND ce.estado = ${EGRESO_VALIDADO}
          WHERE lc.anulada = 0 AND ${pago} >= ${desde} AND ${pago} < ${hasta}
          ORDER BY lc.fk_user, lc.rowid`,
    );
  }

  /** Empleados con sus datos para el documento (y el salario de la ficha). */
  empleados(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.filas(
      sql`SELECT u.rowid, u.firstname, u.lastname, u.salary,
            ${diaSql(sql`u.dateemployment`)} AS dateemployment,
            ${diaSql(sql`u.dateemploymentend`)} AS dateemploymentend,
            ue.cedula, ue.tipo_documento, ue.tipo_contrato, ue.departamento, ue.ciudad,
            ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso, cou.code AS pais
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_country')} cou ON cou.rowid = u.fk_country
          WHERE u.rowid IN (${listaIds(ids)})
          ORDER BY u.rowid`,
    );
  }

  /**
   * Incapacidades y licencias que tocan el rango. Las dos guardan como fin el día de regreso.
   */
  async novedades(
    ids: readonly number[],
    ini: string,
    fin: string,
  ): Promise<{ incapacidades: Fila[]; licencias: Fila[] }> {
    if (ids.length === 0) return { incapacidades: [], licencias: [] };
    const en = listaIds(ids);
    const [incapacidades, licencias] = await Promise.all([
      this.filas(
        sql`SELECT fk_user, ${diaSql(sql`fechaInicio`)} AS desde, ${diaSql(sql`fechaFin`)} AS hasta,
              origen
            FROM ${t('incapacidades')}
            WHERE fk_user IN (${en}) AND fechaFin > ${ini} AND fechaInicio <= ${fin}
            ORDER BY fechaInicio, rowid`,
      ),
      this.filas(
        sql`SELECT fk_user, ${diaSql(sql`fecha_ida`)} AS desde, ${diaSql(sql`fecha_vuelta`)} AS hasta,
              fk_object AS tipo
            FROM ${t('licencias')}
            WHERE fk_user IN (${en}) AND fecha_vuelta > ${ini} AND fecha_ida <= ${fin}
            ORDER BY fecha_ida, rowid`,
      ),
    ]);
    return { incapacidades, licencias };
  }

  /** Días de la prima del semestre de cada empleado (llx_prima). */
  diasPrima(ids: readonly number[], anio: number, semestre: number): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.filas(
      sql`SELECT fk_user, MAX(dias_trabajados) AS dias
          FROM ${t('prima')}
          WHERE fk_user IN (${listaIds(ids)}) AND semestre = ${semestre} AND YEAR(fecha) = ${anio}
          GROUP BY fk_user`,
    );
  }
}
