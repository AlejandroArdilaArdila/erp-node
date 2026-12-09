import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import { CATEGORIAS, DEFINICIONES } from '../recargos/tipos.js';
import type {
  IncapacidadPeriodo,
  InasistenciaPeriodo,
  LicenciaPeriodo,
  VacacionPeriodo,
} from './novedades-retiro.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Decimal de una columna DOUBLE/DECIMAL (0 si es NULL). */
const dec = (v: unknown): Decimal => Decimal.desdeValorPhp(v ?? 0);
const fecha = (v: unknown): string | null => {
  const s = texto(v);
  return s ? s.slice(0, 10) : null;
};

/** Datos del empleado que se liquida (llx_user + llx_user_extrafields). */
export interface EmpleadoRetiro {
  id: number;
  nombre: string;
  salario: Decimal;
  cargo: string | null;
  cedula: string | null;
  fechaIngreso: string | null;
  tipoContrato: number | null;
  /** notlivefar = 1: vive cerca, sin auxilio de transporte. */
  viveCerca: boolean;
  pensionado: boolean;
  /** es_rotativo: usa Turnos. */
  esRotativo: boolean;
}

/** Lo que quedó guardado con el último PDF aprobado (user_extrafields.liquidation_*). */
export interface LiquidacionGuardada {
  /** liquidation_status: null sin aprobar; 0 aprobada (con PDF); otro, con pago. */
  estado: number | null;
  /** liquidation_reason */
  razon: string | null;
  /** liquidation_date (AAAA-MM-DD HH:MM:SS) */
  fecha: string | null;
  inicioSociales: string | null;
  promedioVariable: Decimal | null;
  pendientes: Decimal;
  bono: Decimal;
  idEgreso: number | null;
  idNota: number | null;
  /** liquidation_ajustes (JSON) sin interpretar; null si no hay o no existe la columna. */
  ajustes: string | null;
}

/** Suma de lo variable que es salario de las nóminas de un rango (promedio variable sugerido). */
export interface VariableNominas {
  totalHoras: Decimal;
  totalComision: Decimal;
  totalDias: Decimal;
  nominas: number;
  desde: string | null;
  hasta: string | null;
}

export interface NominaPagadaPeriodo {
  salario: Decimal;
  auxilio: Decimal;
  licencia: Decimal;
}

export interface PrimaRegistrada {
  valor: Decimal;
  idEgreso: number | null;
  estadoEgreso: number | null;
}

/** Novedad que no cuenta para prestaciones (fechas incluidas). */
export interface NovedadNoComputableFila {
  tipo: 'inasistencia_no_remunerada' | 'suspension' | 'licencia_no_remunerada';
  desde: string;
  hasta: string;
}

/**
 * Lecturas y escrituras de la liquidación de contrato (api_nomina getLiquidation,
 * getPdfLiquidation y setLiquidationInitial). Solo SQL.
 */
@Injectable()
export class LiquidacionContratoRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async fila(ej: LegacyEjecutor, consulta: SQL): Promise<Fila | null> {
    return (await this.filas(ej, consulta))[0] ?? null;
  }

  /** ¿Existe la columna liquidation_ajustes? (llega con el reinicio del módulo). */
  tieneAjustes(ej: LegacyEjecutor = this.db): Promise<boolean> {
    return this.base.columnaExiste('user_extrafields', 'liquidation_ajustes', ej);
  }

  /** El empleado de la entidad (o de todas), o null. */
  async empleado(ej: LegacyEjecutor, id: number, entidad: number): Promise<EmpleadoRetiro | null> {
    const f = await this.fila(
      ej,
      sql`SELECT u.rowid, u.salary, u.lastname, u.firstname, u.job, ue.cedula, ue.fechaingreso,
                 ue.tipo_contrato, ue.notlivefar, ue.pensionado, ue.es_rotativo
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entidad})
          LIMIT 1`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
      salario: dec(f.salary),
      cargo: texto(f.job),
      cedula: texto(f.cedula),
      fechaIngreso: fecha(f.fechaingreso),
      tipoContrato: enteroONulo(f.tipo_contrato),
      viveCerca: entero(f.notlivefar) === 1,
      pensionado: !!entero(f.pensionado),
      esRotativo: !!entero(f.es_rotativo),
    };
  }

  /**
   * Lo guardado con el último PDF. Con `bloquear`, la fila de user_extrafields queda tomada hasta
   * el fin de la transacción. null si el empleado no tiene fila de extrafields.
   */
  async guardada(
    ej: LegacyEjecutor,
    id: number,
    conAjustes: boolean,
    bloquear = false,
  ): Promise<LiquidacionGuardada | null> {
    const ajustes = conAjustes ? sql`, liquidation_ajustes` : sql``;
    const lock = bloquear ? sql` FOR UPDATE` : sql``;
    const f = await this.fila(
      ej,
      sql`SELECT liquidation_status, liquidation_reason,
                 liquidation_date, liquidation_inicio_sociales, liquidation_promedio_variable,
                 liquidation_pending, liquidation_bono, liquidation_fk_egreso, liquidation_fk_nota
                 ${ajustes}
          FROM ${t('user_extrafields')} WHERE fk_object = ${id}${lock}`,
    );
    if (!f) return null;
    return {
      estado: enteroONulo(f.liquidation_status),
      razon: texto(f.liquidation_reason),
      fecha: texto(f.liquidation_date),
      inicioSociales: fecha(f.liquidation_inicio_sociales),
      promedioVariable:
        f.liquidation_promedio_variable === null || f.liquidation_promedio_variable === undefined
          ? null
          : dec(f.liquidation_promedio_variable),
      pendientes: dec(f.liquidation_pending),
      bono: dec(f.liquidation_bono),
      idEgreso: enteroONulo(f.liquidation_fk_egreso) || null,
      idNota: enteroONulo(f.liquidation_fk_nota) || null,
      ajustes: conAjustes ? texto(f.liquidation_ajustes) : null,
    };
  }

  /** Primera y última fecha de nómina del empleado (periodo_inicio más antiguo, periodo_fin más reciente). */
  async fechasNomina(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ primera: string | null; ultima: string | null }> {
    const f = await this.fila(
      ej,
      sql`SELECT MIN(periodo_inicio) AS primera, MAX(periodo_fin) AS ultima
          FROM ${t('nomina_liquidador')} WHERE fk_user = ${id}`,
    );
    return { primera: fecha(f?.primera), ultima: fecha(f?.ultima) };
  }

  /** Año de las últimas cesantías liquidadas (YEAR(llx_cesantias.fecha)), o null. */
  async ultimoAnioCesantias(ej: LegacyEjecutor, id: number): Promise<number | null> {
    const f = await this.fila(
      ej,
      sql`SELECT MAX(YEAR(fecha)) AS anio FROM ${t('cesantias')} WHERE fk_user = ${id}`,
    );
    return enteroONulo(f?.anio) || null;
  }

  /** Horas extra, recargos y comisiones de las nóminas (borrador o validadas) que tocan el rango. */
  async variableNominas(
    ej: LegacyEjecutor,
    id: number,
    desdeExclusivo: string,
    hasta: string,
  ): Promise<VariableNominas> {
    const horas = sql.raw(
      CATEGORIAS.map((c) => `COALESCE(nl.${DEFINICIONES[c].columnaValor}, 0)`).join(' + '),
    );
    const f = await this.fila(
      ej,
      sql`SELECT SUM(${horas}) AS total_horas,
                 SUM(COALESCE(nl.comision, 0)) AS total_comision,
                 SUM(nl.dias_trabajados + COALESCE(nl.dias_descanso_vacaciones, 0)) AS total_dias,
                 COUNT(*) AS nominas, MIN(nl.periodo_inicio) AS desde, MAX(nl.periodo_fin) AS hasta
          FROM ${t('nomina_liquidador')} nl
          WHERE nl.fk_user = ${id} AND nl.status IN (1, 2)
            AND nl.periodo_fin > ${desdeExclusivo} AND nl.periodo_inicio <= ${hasta}`,
    );
    return {
      totalHoras: dec(f?.total_horas),
      totalComision: dec(f?.total_comision),
      totalDias: dec(f?.total_dias),
      nominas: entero(f?.nominas),
      desde: fecha(f?.desde),
      hasta: fecha(f?.hasta),
    };
  }

  /** Promedio del neto de las nóminas que empiezan después de la fecha; null si no hay. */
  async promedioNeto(ej: LegacyEjecutor, id: number, desde: string): Promise<Decimal | null> {
    const f = await this.fila(
      ej,
      sql`SELECT AVG(total_neto) AS promedio FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND periodo_inicio > ${desde}`,
    );
    return f?.promedio === null || f?.promedio === undefined ? null : dec(f.promedio);
  }

  /** Salario, auxilio y licencias ya pagados en nóminas validadas que tocan el período. */
  async nominaPagada(
    ej: LegacyEjecutor,
    id: number,
    inicio: string,
    fin: string,
  ): Promise<NominaPagadaPeriodo> {
    const f = await this.fila(
      ej,
      sql`SELECT COALESCE(SUM(nl.salario_devengado), 0) AS salario,
                 COALESCE(SUM(nl.auxilio_transporte), 0) AS auxilio,
                 COALESCE(SUM(nl.valor_licencia_periodo), 0) AS licencia
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.fk_user = ${id} AND lt.status = 2
            AND nl.periodo_fin >= ${inicio} AND nl.periodo_inicio <= ${fin}`,
    );
    return { salario: dec(f?.salario), auxilio: dec(f?.auxilio), licencia: dec(f?.licencia) };
  }

  /** Suma de una columna de pago de nóminas validadas (status 2) desde una fecha de inicio. */
  async pagadoEnNominas(
    ej: LegacyEjecutor,
    id: number,
    columna: 'valor_vacaciones_periodo' | 'valor_prima_periodo',
    desde: string,
  ): Promise<Decimal> {
    const f = await this.fila(
      ej,
      sql`SELECT COALESCE(SUM(${sql.raw(columna)}), 0) AS pagado FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND status = 2 AND periodo_inicio >= ${desde}`,
    );
    return dec(f?.pagado);
  }

  /** Incapacidades, licencias, inasistencias y vacaciones que tocan el período sin pagar. */
  async novedadesPeriodo(
    ej: LegacyEjecutor,
    id: number,
    inicio: string,
    fin: string,
  ): Promise<{
    incapacidades: IncapacidadPeriodo[];
    licencias: LicenciaPeriodo[];
    inasistencias: InasistenciaPeriodo[];
    vacaciones: VacacionPeriodo[];
  }> {
    const [inc, lic, ina, vac] = await Promise.all([
      this.filas(
        ej,
        sql`SELECT dias, fechaInicio, fechaFin, origen, COALESCE(pago_completo, 0) AS pago_completo
            FROM ${t('incapacidades')}
            WHERE fk_user = ${id} AND fechaInicio <= ${fin} AND fechaFin > ${inicio}
            ORDER BY fechaInicio, rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT l.dias_tomados, l.fecha_ida, l.fecha_vuelta, l.fk_object, cl.label
            FROM ${t('licencias')} l LEFT JOIN ${t('c_licencias')} cl ON cl.rowid = l.fk_object
            WHERE l.fk_user = ${id} AND l.fecha_ida <= ${fin} AND l.fecha_vuelta > ${inicio}
            ORDER BY l.fecha_ida, l.rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT dias, fecha_inicio, fecha_fin, remunerado, suspendido, concepto
            FROM ${t('inasistencias')}
            WHERE fk_user = ${id} AND fecha_inicio <= ${fin} AND fecha_fin > ${inicio}
            ORDER BY fecha_inicio, rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT inicia_vacaciones, vuelve_vacaciones, dias_vacaciones
            FROM ${t('vacaciones')}
            WHERE fk_user = ${id} AND inicia_vacaciones <= ${fin} AND vuelve_vacaciones > ${inicio}
            ORDER BY inicia_vacaciones, rowid`,
      ),
    ]);
    const conFechas = <T>(lista: (T | null)[]): T[] => lista.filter((x): x is T => x !== null);
    return {
      incapacidades: conFechas(
        inc.map((o) => {
          const desde = fecha(o.fechaInicio);
          const regreso = fecha(o.fechaFin);
          return desde && regreso
            ? {
                dias: entero(o.dias),
                desde,
                regreso,
                origen: entero(o.origen),
                pagoCompleto: entero(o.pago_completo) === 1,
              }
            : null;
        }),
      ),
      licencias: conFechas(
        lic.map((o) => {
          const desde = fecha(o.fecha_ida);
          const regreso = fecha(o.fecha_vuelta);
          return desde && regreso
            ? {
                diasTomados: entero(o.dias_tomados),
                desde,
                regreso,
                tipo: entero(o.fk_object),
                etiqueta: texto(o.label),
              }
            : null;
        }),
      ),
      inasistencias: conFechas(
        ina.map((o) => {
          const desde = fecha(o.fecha_inicio);
          const regreso = fecha(o.fecha_fin);
          return desde && regreso
            ? {
                dias: entero(o.dias),
                desde,
                regreso,
                remunerado: entero(o.remunerado) === 1,
                suspendido: entero(o.suspendido) === 1,
                concepto: texto(o.concepto),
              }
            : null;
        }),
      ),
      vacaciones: conFechas(
        vac.map((o) => {
          const desde = fecha(o.inicia_vacaciones);
          const regreso = fecha(o.vuelve_vacaciones);
          return desde && regreso ? { dias: dec(o.dias_vacaciones), desde, regreso } : null;
        }),
      ),
    };
  }

  /** Novedades que no cuentan para prestaciones hasta el corte: la lectura única de la base común. */
  async novedadesNoComputables(
    ej: LegacyEjecutor,
    id: number,
    corte: string,
  ): Promise<NovedadNoComputableFila[]> {
    return (await this.base.novedadesNoComputables([id], '1000-01-01', corte, ej)).get(id) ?? [];
  }

  /** Días de vacaciones tomados desde la fecha (inicia_vacaciones >= fecha). */
  async vacacionesTomadas(ej: LegacyEjecutor, id: number, desde: string): Promise<Decimal> {
    const f = await this.fila(
      ej,
      sql`SELECT COALESCE(SUM(dias_vacaciones), 0) AS dias FROM ${t('vacaciones')}
          WHERE fk_user = ${id} AND inicia_vacaciones >= ${desde}`,
    );
    return dec(f?.dias);
  }

  /** Prima del semestre ya registrada en "Crear primas" (llx_prima), con el estado de su egreso. */
  async primaRegistrada(
    ej: LegacyEjecutor,
    id: number,
    anio: number,
    semestre: number,
  ): Promise<PrimaRegistrada | null> {
    const egresos = await this.base.tablaExiste('integros_comprobantes_egresos', ej);
    const f = await this.fila(
      ej,
      egresos
        ? sql`SELECT p.valor_prima, p.fk_egreso, ce.estado AS estado_egreso
              FROM ${t('prima')} p
              LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = p.fk_egreso
              WHERE p.fk_user = ${id} AND YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre}
              LIMIT 1`
        : sql`SELECT p.valor_prima, p.fk_egreso, NULL AS estado_egreso
              FROM ${t('prima')} p
              WHERE p.fk_user = ${id} AND YEAR(p.fecha) = ${anio} AND p.semestre = ${semestre}
              LIMIT 1`,
    );
    if (!f) return null;
    return {
      valor: dec(f.valor_prima),
      idEgreso: enteroONulo(f.fk_egreso) || null,
      estadoEgreso: enteroONulo(f.estado_egreso),
    };
  }

  /** Fecha de la última prima registrada del empleado, o null. */
  async fechaUltimaPrima(ej: LegacyEjecutor, id: number): Promise<string | null> {
    const f = await this.fila(
      ej,
      sql`SELECT fecha FROM ${t('prima')} WHERE fk_user = ${id} ORDER BY fecha DESC LIMIT 1`,
    );
    return f ? fecha(f.fecha) : null;
  }

  /** Prima pagada por anticipado en el semestre con egreso validado (NominaPrimaAnticipos::vigente). */
  async primaAnticipada(
    ej: LegacyEjecutor,
    id: number,
    anio: number,
    semestre: number,
  ): Promise<Decimal> {
    const tablas = await this.base.tablasExistentes(
      ['nomina_prima_anticipos', 'integros_comprobantes_egresos'],
      ej,
    );
    if (tablas.size < 2) return Decimal.CERO;
    const f = await this.fila(
      ej,
      sql`SELECT COALESCE(SUM(a.valor), 0) AS valor
          FROM ${t('nomina_prima_anticipos')} a
          INNER JOIN ${t('integros_comprobantes_egresos')} ce
            ON ce.rowid = a.fk_egreso AND ce.estado = 10
          WHERE a.fk_user = ${id} AND a.anio = ${anio} AND a.semestre = ${semestre}`,
    );
    return dec(f?.valor);
  }

  /** Lote (liquidaciones_totales) de la última nómina viva del empleado, o null. */
  async ultimoLote(ej: LegacyEjecutor, id: number): Promise<number | null> {
    const f = await this.fila(
      ej,
      sql`SELECT fk_liquidaciones_totales FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND status <> 3 ORDER BY rowid DESC LIMIT 1`,
    );
    return enteroONulo(f?.fk_liquidaciones_totales) || null;
  }

  /** Fechas del asiento contable de un documento de nómina (doc_type 'nomina', piece_num = lote). */
  async fechasAsientoNomina(ej: LegacyEjecutor, idLote: number): Promise<string[]> {
    if (!(await this.base.tablaExiste('integros_accounting_bookkeeping', ej))) return [];
    const r = await this.filas(
      ej,
      sql`SELECT DISTINCT doc_date FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = 'nomina' AND piece_num = ${idLote}`,
    );
    return r.map((o) => fecha(o.doc_date)).filter((f): f is string => !!f);
  }

  /** Guarda la aprobación del PDF (getPdfLiquidation): estado 0, razón, fecha, pendientes, bono… */
  async aprobar(
    tx: LegacyEjecutor,
    id: number,
    datos: {
      razon: string;
      fecha: string;
      pendientes: string;
      bono: string;
      promedioVariable: string;
      inicioSociales: string | null;
      ajustes: string | null | undefined;
    },
  ): Promise<void> {
    const ajustes =
      datos.ajustes === undefined ? sql`` : sql`, liquidation_ajustes = ${datos.ajustes}`;
    await tx.execute(
      sql`UPDATE ${t('user_extrafields')}
          SET liquidation_status = 0, liquidation_reason = ${datos.razon},
              liquidation_date = ${datos.fecha}, liquidation_pending = ${datos.pendientes},
              liquidation_bono = ${datos.bono},
              liquidation_promedio_variable = ${datos.promedioVariable},
              liquidation_inicio_sociales = ${datos.inicioSociales}${ajustes}
          WHERE fk_object = ${id}`,
    );
  }

  /** Reinicia la liquidación (setLiquidationInitial): estado, egreso, nota y valores aprobados. */
  async reiniciar(tx: LegacyEjecutor, id: number, conAjustes: boolean): Promise<void> {
    const ajustes = conAjustes ? sql`, liquidation_ajustes = NULL` : sql``;
    await tx.execute(
      sql`UPDATE ${t('user_extrafields')}
          SET liquidation_status = NULL, liquidation_fk_egreso = NULL, liquidation_fk_nota = NULL,
              liquidation_promedio_variable = NULL, liquidation_inicio_sociales = NULL${ajustes}
          WHERE fk_object = ${id}`,
    );
  }
}
