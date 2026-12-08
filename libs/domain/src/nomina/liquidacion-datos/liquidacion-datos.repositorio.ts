import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { diaSql as dia, listaIds as lista } from '../comun/sql.js';
import { entero, texto } from '../comun/valores.js';
import type { VacacionPeriodo } from './dias-periodo.js';
import type { PerfilRetencion, SumasLiquidaciones } from './retencion.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

const textoONulo = (v: unknown) => texto(v);
const dinero = (v: unknown) => Decimal.desdeValorPhp(texto(v) ?? 0);

/** Columnas de llx_user / llx_user_extrafields de cada fila de la grilla del liquidador. */
const COLUMNAS_GRILLA = sql`t.rowid, CONCAT(t.firstname, ' ', t.lastname) AS nombre, ue.cedula, t.salary,
  conf.descripcion AS tipo_contrato, ue.notlivefar, ue.tipo_contrato AS id_contrato,
  ue.withholdingpercent, ue.withholdingmethod, ue.housingInterest, ue.prepaidHealth, ue.dependents,
  ica.uvt AS ica_uvt, ica.value AS ica_value, ue.libranza, ue.pensionado,
  ue.pensionado_descuenta_salud, ue.dias_parcial, ue.fechaingreso, t.dateemploymentend, t.statut,
  ue.semana_habil, ue.dia_descanso, ue.es_rotativo, ue.fk_centro_costo`;
const JOINS_GRILLA = sql`LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = t.rowid
  LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} conf ON conf.rowid = ue.tipo_contrato
  LEFT JOIN ${t('c_ica')} ica ON ue.ica_percent = ica.rowid`;

/** Bono recurrente vigente de un empleado (getListBonuses). */
export interface BonoVigente {
  idUsuario: number;
  id: number;
  etiqueta: string | null;
  cuenta: string | null;
  valor: Decimal;
}

/** Deducción recurrente asignada con su vigencia (user_deductions + c_deducciones_recurrentes). */
export interface DeduccionCatalogo {
  id: number;
  global: string | null;
  idUsuarioCatalogo: string | null;
  etiqueta: string | null;
  cuenta: string | null;
  valor: string | null;
}
export interface DeduccionAsignadaVigente extends DeduccionCatalogo {
  idUsuario: number;
  valorAsignado: string | null;
  desde: string | null;
  hasta: string | null;
}

/** Fila de llx_nomina_liquidador de una liquidación (con devengos y deducciones del empleado). */
export type FilaBorrador = Fila;

/**
 * Lecturas del liquidador de nómina (liquidador_list.php y los GET de api_nomina.class.php que usa
 * nomina2.js). Tablas de Dolibarr: llx_user / llx_user_extrafields, bonos y deducciones
 * recurrentes, libranzas, novedades (vacaciones, licencias, incapacidades, inasistencias), primas,
 * cesantías, liquidaciones guardadas (llx_liquidaciones_totales, llx_nomina_liquidador y sus
 * detalles) y festivos (llx_festivos_anios). Solo lectura.
 */
@Injectable()
export class LiquidacionDatosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Empleados del liquidador (getGridData): los del grupo de nómina, empleados (employee = 1) activos
   * o con estado 3, de mayor a menor salario. Con idUsuario, solo ese.
   */
  async empleadosGrupo(idGrupo: number, idUsuario?: number): Promise<Fila[]> {
    const filtro = idUsuario
      ? sql`t.rowid = ${idUsuario}`
      : sql`t.employee = 1 AND t.statut IN (1, 3)`;
    return this.filas(
      sql`SELECT ${COLUMNAS_GRILLA}
          FROM ${t('user')} t
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = t.rowid
          ${JOINS_GRILLA}
          WHERE ugu.fk_usergroup = ${idGrupo} AND ${filtro}
          ORDER BY t.salary DESC`,
    );
  }

  /** Empleados por id aunque no estén activos ni en el grupo (forceIncludeUserIds). */
  async empleadosPorId(ids: number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.filas(
      sql`SELECT ${COLUMNAS_GRILLA} FROM ${t('user')} t ${JOINS_GRILLA} WHERE t.rowid IN (${lista(ids)})`,
    );
  }

  /**
   * Libranzas activas con cuotas pendientes (empleados::getLibranzas): las cuotas pagadas cuentan
   * también las descontadas en nóminas validadas (sqlCuotasPagadasLibranza).
   */
  async libranzas(ids: number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.filas(
      sql`SELECT * FROM (
            SELECT l.*, (l.cuotas_pagadas + (
              SELECT COUNT(*) FROM ${t('libranzas_pagos')} lp
              JOIN ${t('nomina_liquidador')} nl ON nl.rowid = lp.fk_nomina AND nl.status = 2
              JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales AND lt.status = 2
              WHERE lp.fk_libranza = l.rowid)) AS pagadas_real
            FROM ${t('libranzas')} l
            WHERE l.fk_user IN (${lista(ids)}) AND l.status = 1) x
          WHERE x.pagadas_real < x.cuotas
          ORDER BY x.rowid`,
    );
  }

  /** Bonos recurrentes vigentes en [inicio, fin] (getSumBonuses / getListBonuses). */
  async bonosVigentes(ids: number[], inicio: string, fin: string): Promise<BonoVigente[]> {
    if (ids.length === 0) return [];
    const f = await this.filas(
      sql`SELECT ub.fk_user, br.rowid, br.label, br.cuenta_contable, ub.value
          FROM ${t('user_bonus')} ub
          LEFT JOIN ${t('c_bonos_recurrentes')} br ON ub.fk_object = br.rowid
          WHERE ub.fk_user IN (${lista(ids)}) AND br.rowid IS NOT NULL AND br.active = 1
            AND (ub.fecha_inicio IS NULL OR ub.fecha_inicio <= ${fin})
            AND (ub.fecha_fin IS NULL OR ub.fecha_fin >= ${inicio})
          ORDER BY ub.rowid`,
    );
    return f.map((o) => ({
      idUsuario: entero(o.fk_user),
      id: entero(o.rowid),
      etiqueta: texto(o.label),
      cuenta: texto(o.cuenta_contable),
      valor: dinero(o.value),
    }));
  }

  private catalogo(o: Fila): DeduccionCatalogo {
    return {
      id: entero(o.rowid),
      global: textoONulo(o.global),
      idUsuarioCatalogo: textoONulo(o.fk_user),
      etiqueta: texto(o.label),
      cuenta: texto(o.cuenta_contable),
      valor: texto(o.value),
    };
  }

  /** Deducciones asignadas al empleado vigentes en [inicio, fin] (getRetListAdditional, paso 1). */
  async deduccionesAsignadas(
    ids: number[],
    inicio: string,
    fin: string,
  ): Promise<DeduccionAsignadaVigente[]> {
    if (ids.length === 0) return [];
    const f = await this.filas(
      sql`SELECT ud.fk_user AS usuario, c.rowid, c.global, c.fk_user, c.label, c.value,
                 c.cuenta_contable, ud.value AS ud_value, ud.fecha_inicio, ud.fecha_fin
          FROM ${t('c_deducciones_recurrentes')} c
          INNER JOIN ${t('user_deductions')} ud ON ud.fk_object = c.rowid
          WHERE ud.fk_user IN (${lista(ids)}) AND c.active = 1
            AND (ud.fecha_inicio IS NULL OR ud.fecha_inicio <= ${fin})
            AND (ud.fecha_fin IS NULL OR ud.fecha_fin >= ${inicio})
          ORDER BY ud.rowid`,
    );
    return f.map((o) => ({
      ...this.catalogo(o),
      idUsuario: entero(o.usuario),
      valorAsignado: texto(o.ud_value),
      desde: texto(o.fecha_inicio),
      hasta: texto(o.fecha_fin),
    }));
  }

  /** Deducciones activas globales (aplican a todos) y las antiguas con fk_user en el catálogo. */
  async deduccionesCatalogo(ids: number[]): Promise<{
    globales: DeduccionCatalogo[];
    antiguas: Array<DeduccionCatalogo & { idUsuario: number }>;
  }> {
    const globales = await this.filas(
      sql`SELECT c.rowid, c.global, c.fk_user, c.label, c.value, c.cuenta_contable
          FROM ${t('c_deducciones_recurrentes')} c WHERE c.active = 1 AND c.global = 1 ORDER BY c.rowid`,
    );
    const antiguas =
      ids.length === 0
        ? []
        : await this.filas(
            sql`SELECT c.rowid, c.global, c.fk_user, c.label, c.value, c.cuenta_contable
                FROM ${t('c_deducciones_recurrentes')} c
                WHERE c.active = 1 AND c.fk_user IN (${lista(ids)}) ORDER BY c.rowid`,
          );
    return {
      globales: globales.map((o) => this.catalogo(o)),
      antiguas: antiguas.map((o) => ({ ...this.catalogo(o), idUsuario: entero(o.fk_user) })),
    };
  }

  /** Conceptos de deducción que cada empleado tiene en user_deductions (cualquier vigencia). */
  async conceptosConAsignacion(ids: number[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const f = await this.filas(
      sql`SELECT DISTINCT fk_user, fk_object FROM ${t('user_deductions')} WHERE fk_user IN (${lista(ids)})`,
    );
    return new Set(f.map((o) => `${entero(o.fk_user)}|${entero(o.fk_object)}`));
  }

  /** Nombre de cada cuenta contable (llx_cuentas_contables), por código. */
  async nombresCuentas(codigos: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(codigos.filter((c) => c !== ''))];
    if (unicos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')} WHERE codigo IN (${sql.join(
        unicos.map((c) => sql`${c}`),
        sql`, `,
      )})`,
    );
    return new Map(f.map((o) => [texto(o.codigo) ?? '', texto(o.nombre) ?? '']));
  }

  /**
   * Jornada horaria activa o no de cada empleado (llx_nomina_jornada) con el nombre del perfil de
   * horario de integrosac si esas tablas existen.
   */
  async jornadasHorario(
    ids: number[],
    conPerfiles: boolean,
  ): Promise<Map<number, { activa: number; perfil: string }>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      conPerfiles
        ? sql`SELECT j.fk_user, j.active, p.label FROM ${t('nomina_jornada')} j
              LEFT JOIN ${t('iac_schedule_profile')} p ON p.rowid = j.fk_iac_profile
              WHERE j.fk_user IN (${lista(ids)})`
        : sql`SELECT j.fk_user, j.active, NULL AS label FROM ${t('nomina_jornada')} j
              WHERE j.fk_user IN (${lista(ids)})`,
    );
    return new Map(
      f.map((o) => [entero(o.fk_user), { activa: entero(o.active), perfil: texto(o.label) ?? '' }]),
    );
  }

  /** Árbol de centros de costo (integros_centros_costos), por título. */
  async centrosCostos(): Promise<Array<{ rowid: number; fk_padre: number; titulo: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, fk_padre, titulo FROM ${t('integros_centros_costos')} ORDER BY titulo`,
    );
    return f.map((o) => ({
      rowid: entero(o.rowid),
      fk_padre: entero(o.fk_padre),
      titulo: texto(o.titulo) ?? '',
    }));
  }

  /** Valores de cada año fiscal (llx_c_nomina_configuracion), del más reciente al más antiguo. */
  async valoresAnios(): Promise<Fila[]> {
    return this.filas(
      sql`SELECT anio_fiscal, salario_minimo, uvt, uvt_retencion, auxilio_transporte
          FROM ${t('c_nomina_configuracion')} ORDER BY anio_fiscal DESC`,
    );
  }

  /** Cabecera de una liquidación (llx_liquidaciones_totales). */
  async liquidacion(id: number): Promise<Fila | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, ref, ${dia(sql`fechainicio`)} AS inicio, ${dia(sql`fechaconsignacion`)} AS pago,
                 fk_centro_costo, status
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    return f ?? null;
  }

  /** Empleados con fila en borrador o validada en la liquidación (getEmpleadosLiquidacion). */
  async empleadosDeLiquidacion(id: number): Promise<number[]> {
    const f = await this.filas(
      sql`SELECT DISTINCT fk_user FROM ${t('nomina_liquidador')}
          WHERE fk_liquidaciones_totales = ${id} AND status IN (1, 2) ORDER BY fk_user`,
    );
    return f.map((o) => entero(o.fk_user));
  }

  /**
   * Valores guardados por empleado en la liquidación (getLiquidacionBorrador): fila de
   * llx_nomina_liquidador con el último devengo y la última deducción de esa fila.
   */
  async borrador(id: number, idUsuario: number | null): Promise<FilaBorrador[]> {
    return this.filas(
      sql`SELECT l.rowid AS fk_nomina, l.fk_user, l.basico,
                 ${dia(sql`l.periodo_inicio`)} AS periodo_inicio, ${dia(sql`l.periodo_fin`)} AS periodo_fin,
                 l.horas_extras_diurnas, l.no_horas_extras_diurnas,
                 l.horas_nocturnas, l.no_horas_nocturnas,
                 l.horas_extras_festivas, l.no_horas_extras_festivas,
                 l.horas_extras_festivas_nocturnas, l.no_horas_extras_festivas_nocturnas,
                 l.horas_extras_nocturnas, l.no_horas_extras_nocturnas,
                 l.horas_festivas, l.no_horas_festivas,
                 l.horas_festivas_nocturnas, l.no_horas_festivas_nocturnas,
                 l.deduccion_ocasional, l.bono_ocasional,
                 dv.anticipos, dv.auxilios_s, dv.auxilios_ns, dv.dotacion, dv.apoyo_sostenimiento,
                 dv.teletrabajo, dv.bonificacion, dv.indemnizacion, dv.reintegro,
                 dv.viaticos, dv.viaticos_ns,
                 dd.sancion_publica, dd.sancion_privada, dd.anticipos AS anticipos_negativos,
                 lt.status AS status_liquidacion
          FROM ${t('nomina_liquidador')} l
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = l.fk_liquidaciones_totales
          LEFT JOIN ${t('devengos_nomina')} dv ON dv.rowid = (
            SELECT MAX(dv2.rowid) FROM ${t('devengos_nomina')} dv2 WHERE dv2.fk_nomina = l.rowid)
          LEFT JOIN ${t('deducciones_nomina')} dd ON dd.rowid = (
            SELECT MAX(dd2.rowid) FROM ${t('deducciones_nomina')} dd2 WHERE dd2.fk_nomina = l.rowid)
          WHERE l.fk_liquidaciones_totales = ${id} AND l.status IN (1, 2)
            ${idUsuario ? sql`AND l.fk_user = ${idUsuario}` : sql``}
          ORDER BY l.rowid`,
    );
  }

  /** Conceptos guardados de las filas (llx_nomina_liquidacion_conceptos): ocasionales y ajuste de días. */
  async conceptosLiquidacion(idsNomina: number[]): Promise<Fila[]> {
    if (idsNomina.length === 0) return [];
    return this.filas(
      sql`SELECT rowid, fk_nomina, tipo, concepto, valor, cuenta_contable, fk_concepto
          FROM ${t('nomina_liquidacion_conceptos')}
          WHERE fk_nomina IN (${lista(idsNomina)}) AND tipo IN ('deduccion', 'bono', 'ajuste_dia')
          ORDER BY rowid`,
    );
  }

  /** Horas extra por día de las filas (llx_nomina_liquidacion_horas_dia). */
  async horasDia(idsNomina: number[]): Promise<Fila[]> {
    if (idsNomina.length === 0) return [];
    return this.filas(
      sql`SELECT fk_nomina, ${dia(sql`fecha`)} AS fecha, horas, tipo
          FROM ${t('nomina_liquidacion_horas_dia')}
          WHERE fk_nomina IN (${lista(idsNomina)}) ORDER BY fecha, rowid`,
    );
  }

  /** Libranzas descontadas en las filas (llx_libranzas_pagos), por libranza (getLibranzaDescontada). */
  async libranzasDescontadas(idsNomina: number[]): Promise<Fila[]> {
    if (idsNomina.length === 0) return [];
    return this.filas(
      sql`SELECT lp.fk_nomina, l.rowid, l.descripcion, l.cuotas, SUM(lp.value) AS valor
          FROM ${t('libranzas_pagos')} lp
          JOIN ${t('libranzas')} l ON l.rowid = lp.fk_libranza
          WHERE lp.fk_nomina IN (${lista(idsNomina)})
          GROUP BY lp.fk_nomina, l.rowid, l.descripcion, l.cuotas
          ORDER BY l.rowid`,
    );
  }

  /** Vacaciones que tocan el período, con la jornada del empleado (getVacations). */
  async vacacionesDelPeriodo(inicio: string, fin: string): Promise<VacacionPeriodo[]> {
    const f = await this.filas(
      sql`SELECT v.rowid, v.fk_user, ${dia(sql`v.inicia_vacaciones`)} AS ini,
                 ${dia(sql`v.vuelve_vacaciones`)} AS fin, v.vacaciones_trabajadas,
                 v.valor_vacaciones, v.dias_vacaciones,
                 COALESCE(ue.semana_habil, 1) AS semana_habil,
                 COALESCE(ue.dia_descanso, -1) AS dia_descanso,
                 COALESCE(ue.es_rotativo, 0) AS es_rotativo
          FROM ${t('vacaciones')} v
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = v.fk_user
          WHERE v.inicia_vacaciones <= ${fin} AND v.vuelve_vacaciones >= ${inicio}
          ORDER BY v.rowid`,
    );
    return f.map((o) => {
      const descanso = entero(o.dia_descanso);
      return {
        id: entero(o.rowid),
        idUsuario: entero(o.fk_user),
        inicio: texto(o.ini) ?? '',
        fin: texto(o.fin) ?? '',
        trabajadas: entero(o.vacaciones_trabajadas) === 1,
        valor: texto(o.valor_vacaciones),
        dias: texto(o.dias_vacaciones),
        semanaHabil: entero(o.semana_habil),
        diaDescanso: descanso >= 0 ? descanso : null,
        esRotativo: entero(o.es_rotativo) !== 0,
      };
    });
  }

  /** Días con licencia (cualquier tipo) de los empleados en el período: suspenden las vacaciones. */
  async diasConLicencia(ids: number[], inicio: string, fin: string): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.filas(
      sql`SELECT fk_user, ${dia(sql`fecha_ida`)} AS ini, ${dia(sql`fecha_vuelta`)} AS regreso
          FROM ${t('licencias')}
          WHERE fk_user IN (${lista(ids)}) AND DATE(fecha_ida) <= ${fin} AND DATE(fecha_vuelta) > ${inicio}`,
    );
  }

  /**
   * Anticipos de vacaciones con egreso validado (NominaVacacionesPagos::anticiposVigentes).
   * diasDescanso solo si la tabla ya tiene esa columna.
   */
  async anticiposVacaciones(idsVacacion: number[], conDescanso: boolean): Promise<Fila[]> {
    if (idsVacacion.length === 0) return [];
    return this.filas(
      sql`SELECT p.fk_vacacion, p.fk_egreso, ${conDescanso ? sql`p.dias_descanso` : sql`0`} AS dias_descanso
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = p.fk_egreso
          WHERE p.origen = 'anticipo' AND p.estado = 1 AND COALESCE(ce.estado, 0) = 10
            AND p.fk_vacacion IN (${lista(idsVacacion)})
          ORDER BY p.rowid`,
    );
  }

  /** Prima liquidada sin egreso del semestre, por empleado (checkPrimasPeriodo). */
  async primasSinPagar(anio: number, semestre: number): Promise<Map<number, Decimal>> {
    const f = await this.filas(
      sql`SELECT p.fk_user, p.valor_prima FROM ${t('prima')} p
          WHERE YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre}
            AND (p.fk_egreso IS NULL OR p.fk_egreso = 0)
          ORDER BY p.rowid`,
    );
    return new Map(f.map((o) => [entero(o.fk_user), dinero(o.valor_prima)]));
  }

  /** Prima anticipada con egreso validado en el semestre (NominaPrimaAnticipos::vigentes). */
  async primaAnticipada(
    anio: number,
    semestre: number,
    ids: number[],
  ): Promise<Map<number, Decimal>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT a.fk_user, SUM(a.valor) AS valor
          FROM ${t('nomina_prima_anticipos')} a
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = a.fk_egreso AND ce.estado = 10
          WHERE a.anio = ${anio} AND a.semestre = ${semestre} AND a.fk_user IN (${lista(ids)})
          GROUP BY a.fk_user`,
    );
    return new Map(f.map((o) => [entero(o.fk_user), dinero(o.valor)]));
  }

  /**
   * Prima pagada por empleado en otras nóminas del semestre (no anuladas), distintas de la que
   * empieza en inicioActual (_primaPagadaEnOtrasNominas).
   */
  async primaPagadaEnOtrasNominas(
    anio: number,
    semestre: number,
    inicioActual: string,
  ): Promise<Map<number, Decimal>> {
    const desde = semestre === 1 ? `${anio}-01-01` : `${anio}-07-01`;
    const hasta = semestre === 1 ? `${anio}-06-30 23:59:59` : `${anio}-12-31 23:59:59`;
    const f = await this.filas(
      sql`SELECT nl.fk_user, SUM(nl.valor_prima_periodo) AS pagada
          FROM ${t('nomina_liquidador')} nl
          WHERE nl.status <> 3 AND nl.valor_prima_periodo > 0
            AND nl.periodo_inicio BETWEEN ${desde} AND ${hasta}
            AND DATE(nl.periodo_inicio) <> ${inicioActual}
          GROUP BY nl.fk_user`,
    );
    return new Map(f.map((o) => [entero(o.fk_user), dinero(o.pagada)]));
  }

  /** Perfil de retención del empleado (getPayrollByMonth); null si no tiene extrafields. */
  async perfilRetencion(idUsuario: number): Promise<PerfilRetencion | null> {
    const [o] = await this.filas(
      sql`SELECT ${dia(sql`ue.fechaingreso`)} AS fechaingreso, ue.withholdingmethod, ue.withholdingpercent,
                 ue.tipo_contrato, ue.prepaidHealth, ue.housingInterest, ue.dependents,
                 cc.value AS tarifa
          FROM ${t('user_extrafields')} ue
          LEFT JOIN ${t('c_conceptos_contratos')} cc ON cc.rowid = ue.contrato_concepto
          WHERE ue.fk_object = ${idUsuario}`,
    );
    if (!o) return null;
    return {
      metodo: entero(o.withholdingmethod),
      porcentaje: texto(o.withholdingpercent),
      tipoContrato: entero(o.tipo_contrato),
      tarifaConcepto: texto(o.tarifa),
      fechaIngreso: texto(o.fechaingreso),
      dependientes: texto(o.dependents),
      interesesVivienda: texto(o.housingInterest),
      medicinaPrepagada: texto(o.prepaidHealth),
    };
  }

  /**
   * Sumas de lo liquidado (borrador o validado) del empleado: antes del período en el mismo año
   * (procedimiento 2) o en un rango (acumulados semestrales).
   */
  async sumasLiquidaciones(
    idUsuario: number,
    filtro: { anio: number; antesDe: string } | { desde: string; hasta: string },
  ): Promise<SumasLiquidaciones> {
    const donde =
      'antesDe' in filtro
        ? sql`YEAR(nl.periodo_inicio) = ${filtro.anio} AND nl.periodo_inicio < ${filtro.antesDe}`
        : sql`nl.periodo_fin >= ${filtro.desde} AND nl.periodo_inicio <= ${filtro.hasta}`;
    const [o] = await this.filas(
      sql`SELECT SUM(nl.total_devengado) AS devengado, SUM(nl.salud) AS salud,
                 SUM(nl.pension) AS pension, SUM(nl.fondo_solidaridad) AS fondo
          FROM ${t('nomina_liquidador')} nl
          WHERE ${donde} AND nl.fk_user = ${idUsuario} AND nl.status IN (1, 2)`,
    );
    return {
      devengado: dinero(o?.devengado),
      salud: dinero(o?.salud),
      pension: dinero(o?.pension),
      fondo: dinero(o?.fondo),
    };
  }

  /** Licencias del empleado que empiezan o terminan dentro de la ventana (procedimiento 1). */
  async licenciasRetencion(
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<Array<{ ida: string; vuelta: string }>> {
    const f = await this.filas(
      sql`SELECT DATE_FORMAT(fecha_ida, '%Y-%m-%d %H:%i:%s') AS ida,
                 DATE_FORMAT(fecha_vuelta, '%Y-%m-%d %H:%i:%s') AS vuelta
          FROM ${t('licencias')}
          WHERE fk_user = ${idUsuario}
            AND ((fecha_ida > ${desde} AND fecha_ida < ${hasta})
              OR (fecha_vuelta > ${desde} AND fecha_vuelta < ${hasta}))
          ORDER BY rowid`,
    );
    return f
      .filter((o) => texto(o.ida) !== null && texto(o.vuelta) !== null)
      .map((o) => ({ ida: texto(o.ida) ?? '', vuelta: texto(o.vuelta) ?? '' }));
  }
}
