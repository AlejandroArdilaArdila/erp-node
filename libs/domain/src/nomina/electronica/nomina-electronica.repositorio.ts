import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { rangoMes } from '../provisiones/provisiones.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
export type Fila = Record<string, unknown>;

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

  /** Empleados con sus datos para el documento. */
  empleados(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.filas(
      sql`SELECT u.rowid, u.firstname, u.lastname,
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
