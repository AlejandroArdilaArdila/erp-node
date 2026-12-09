import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { rangoMes } from '../provisiones/provisiones.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
export type Fila = Record<string, unknown>;

/** Sin contratos que no son laborales (106 prestación de servicios, 109 honorarios). */
const SIN_CONTRATISTAS = sql`COALESCE(ue.tipo_contrato, 0) NOT IN (106, 109)`;

/**
 * SQL de la planilla PILA (PilaArchivo de custom/nomina): nóminas, liquidaciones de contrato,
 * empleados y novedades del mes, entidades de seguridad social y sus códigos PILA.
 */
@Injectable()
export class PilaRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Filas de nómina del mes con el estado pedido (2 validadas o 1 borrador), sin contratistas. */
  filasNomina(anio: number, mes: number, status: number): Promise<Fila[]> {
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT t.fk_user, ${diaSql(sql`t.periodo_inicio`)} AS periodo_inicio,
            ${diaSql(sql`t.periodo_fin`)} AS periodo_fin, t.total_devengado, t.auxilio_transporte,
            t.valor_prima_periodo, t.valor_vacaciones_periodo, t.intereses_cesantias,
            t.sueldo_incapacidad_eps, t.sueldo_incapacidad_empresa, t.sueldo_incapacidad_arl,
            t.sueldo_incapacidad_100, t.valor_licencia_periodo, t.bono_ocasional,
            t.dias_descanso_vacaciones, t.basico,
            COALESCE((SELECT dv.auxilios_ns FROM ${t('devengos_nomina')} dv
              WHERE dv.fk_nomina = t.rowid ORDER BY dv.rowid DESC LIMIT 1), 0) AS auxilios_ns
          FROM ${t('nomina_liquidador')} t
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = t.fk_user
          WHERE t.status = ${status} AND t.periodo_fin >= ${desde} AND t.periodo_fin < ${hasta}
            AND ${SIN_CONTRATISTAS}
          ORDER BY t.fk_user, t.periodo_inicio, t.rowid`,
    );
  }

  /** Liquidaciones de contrato no anuladas con retiro en el mes; [] sin la tabla. */
  async liquidacionesContrato(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.base.tablaExiste('nomina_liquidacion_contrato'))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT lc.fk_user, ${diaSql(sql`lc.fecha_retiro`)} AS fecha_retiro, lc.ibc,
            lc.vacaciones, lc.licencias, lc.incapacidades, lc.pension_empleador, lc.caja, lc.arl,
            lc.salud, lc.pension
          FROM ${t('nomina_liquidacion_contrato')} lc
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = lc.fk_user
          WHERE lc.anulada = 0 AND lc.fecha_retiro >= ${desde} AND lc.fecha_retiro < ${hasta}
            AND ${SIN_CONTRATISTAS}
          ORDER BY lc.rowid`,
    );
  }

  /** Empleados con sus entidades, códigos PILA y tarifa ARL. */
  empleados(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.filas(
      sql`SELECT u.rowid, u.firstname, u.lastname, u.salary,
            ${diaSql(sql`u.dateemployment`)} AS dateemployment,
            ${diaSql(sql`u.dateemploymentend`)} AS dateemploymentend,
            ue.cedula, ue.tipo_documento, ue.tipo_contrato, ue.departamento, ue.ciudad,
            ue.pensionado, ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso,
            ue.afp, ue.eps, ue.caja, ue.arl,
            afp.codigo_pila AS cod_afp, eps.codigo_pila AS cod_eps, caja.codigo_pila AS cod_caja,
            arl.codigo_pila AS cod_arl, riesgo.valor AS tarifa_arl
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} afp ON afp.rowid = ue.afp
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} eps ON eps.rowid = ue.eps
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} caja ON caja.rowid = ue.caja
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} arl ON arl.rowid = ue.arl
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} riesgo ON riesgo.rowid = ue.riesgo_arl
          WHERE u.rowid IN (${listaIds(ids)})
          ORDER BY u.rowid`,
    );
  }

  /**
   * Novedades que tocan el mes. Incapacidades, licencias e inasistencias guardan como fin el día de
   * regreso; vacaciones, el último día.
   */
  async novedades(
    ids: readonly number[],
    ini: string,
    fin: string,
  ): Promise<{
    incapacidades: Fila[];
    licencias: Fila[];
    vacaciones: Fila[];
    suspensiones: Fila[];
  }> {
    if (ids.length === 0)
      return { incapacidades: [], licencias: [], vacaciones: [], suspensiones: [] };
    const en = listaIds(ids);
    const [incapacidades, licencias, vacaciones, suspensiones] = await Promise.all([
      this.filas(
        sql`SELECT fk_user, ${diaSql(sql`fechaInicio`)} AS desde, ${diaSql(sql`fechaFin`)} AS hasta, origen
            FROM ${t('incapacidades')}
            WHERE fk_user IN (${en}) AND fechaFin > ${ini} AND fechaInicio <= ${fin}
            ORDER BY rowid`,
      ),
      this.filas(
        sql`SELECT li.fk_user, ${diaSql(sql`li.fecha_ida`)} AS desde,
              ${diaSql(sql`li.fecha_vuelta`)} AS hasta, lic.label
            FROM ${t('licencias')} li
            LEFT JOIN ${t('c_licencias')} lic ON lic.rowid = li.fk_object
            WHERE li.fk_user IN (${en}) AND li.fecha_vuelta > ${ini} AND li.fecha_ida <= ${fin}
            ORDER BY li.rowid`,
      ),
      // Solo las disfrutadas: las compensadas en dinero (vacaciones_trabajadas = 1) se trabajan
      this.filas(
        sql`SELECT fk_user, ${diaSql(sql`inicia_vacaciones`)} AS desde,
              ${diaSql(sql`vuelve_vacaciones`)} AS hasta
            FROM ${t('vacaciones')}
            WHERE fk_user IN (${en}) AND vuelve_vacaciones >= ${ini} AND inicia_vacaciones <= ${fin}
              AND COALESCE(vacaciones_trabajadas, 0) = 0
            ORDER BY rowid`,
      ),
      // Suspensiones: inasistencias no remuneradas marcadas como suspensión
      this.filas(
        sql`SELECT fk_user, ${diaSql(sql`fecha_inicio`)} AS desde, ${diaSql(sql`fecha_fin`)} AS hasta
            FROM ${t('inasistencias')}
            WHERE fk_user IN (${en}) AND suspendido = 1 AND COALESCE(remunerado, 0) = 0
              AND fecha_fin > ${ini} AND fecha_inicio <= ${fin}
            ORDER BY rowid`,
      ),
    ]);
    return { incapacidades, licencias, vacaciones, suspensiones };
  }

  /** Entidades de seguridad social por id, ordenadas por tipo y nombre. */
  entidades(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.filas(
      sql`SELECT rowid, code, descripcion FROM ${t('c_nomina_configuracion_seguridad_social')}
          WHERE rowid IN (${listaIds(ids)}) ORDER BY code, descripcion`,
    );
  }

  /** Entidades (AFP, EPS, caja, ARL) de los empleados con nómina en el mes, con su código PILA. */
  entidadesDelMes(anio: number, mes: number): Promise<Fila[]> {
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      sql`SELECT ss.rowid, ss.code, ss.descripcion, ss.codigo_pila, COUNT(DISTINCT t.fk_user) AS empleados
          FROM ${t('nomina_liquidador')} t
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = t.fk_user
          INNER JOIN ${t('c_nomina_configuracion_seguridad_social')} ss
            ON ss.rowid IN (ue.afp, ue.eps, ue.caja, ue.arl)
          WHERE t.status IN (1, 2) AND t.periodo_fin >= ${desde} AND t.periodo_fin < ${hasta}
            AND ${SIN_CONTRATISTAS}
          GROUP BY ss.rowid, ss.code, ss.descripcion, ss.codigo_pila
          ORDER BY FIELD(ss.code, 'AFP', 'EPS', 'CAJA', 'ARL'), ss.descripcion`,
    );
  }

  /** Cambia el código PILA de una entidad (null lo borra). Devuelve las filas afectadas. */
  async guardarCodigo(tx: LegacyEjecutor, id: number, codigo: string | null): Promise<number> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('c_nomina_configuracion_seguridad_social')} SET codigo_pila = ${codigo}
          WHERE rowid = ${id}`,
    );
    return (r as unknown as { affectedRows?: number }).affectedRows ?? 0;
  }
}
