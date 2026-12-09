import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql } from '../comun/sql.js';
import { enteroONulo, texto } from '../comun/valores.js';
import { CERO } from '../prestaciones/redondeo.js';
import type { LiquidacionAnio, NominaAnio } from './certificado220.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Estado de egreso validado en llx_integros_comprobantes_egresos. */
const EGRESO_VALIDADO = 10;
/** Nómina liquidada (validada); 1 es activa sin liquidar y 3 anulada. */
const NOMINA_LIQUIDADA = 2;
const EGRESOS = 'integros_comprobantes_egresos';

/** Año del egreso: el de recibido o, sin él, el de creación. */
const anioEgreso = (anio: number) =>
  sql`ce.estado = ${EGRESO_VALIDADO} AND YEAR(COALESCE(ce.fecha_recibido, ce.date_creation)) = ${anio}`;

export interface EmpleadoCertificado {
  nombres: string;
  apellidos: string;
  cedula: string;
  tipoDocumento: string;
  tipoContrato: number | null;
}

/** SQL del Certificado 220 (Certificado220.service.php de custom/nomina). */
@Injectable()
export class Certificado220Repositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }
  private async fila(consulta: SQL): Promise<Fila | null> {
    return (await this.filas(consulta))[0] ?? null;
  }

  async empleado(id: number): Promise<EmpleadoCertificado | null> {
    const f = await this.fila(
      sql`SELECT u.firstname, u.lastname, CAST(ue.cedula AS CHAR) AS cedula, ue.tipo_documento,
            ue.tipo_contrato
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      nombres: texto(f.firstname) ?? '',
      apellidos: texto(f.lastname) ?? '',
      cedula: texto(f.cedula) ?? '',
      tipoDocumento: texto(f.tipo_documento) ?? '',
      tipoContrato: enteroONulo(f.tipo_contrato),
    };
  }

  /**
   * Años con nómina liquidada, del más reciente al más antiguo.
   *
   * Corrige Dolibarr: contaba toda nómina con status <> 0, también las activas sin liquidar
   * (status 1) y las anuladas (status 3).
   */
  async anios(id: number): Promise<number[]> {
    const r = await this.filas(
      sql`SELECT DISTINCT YEAR(periodo_fin) AS anio FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND status = ${NOMINA_LIQUIDADA} AND periodo_fin IS NOT NULL
          ORDER BY anio DESC`,
    );
    return r.map((f) => Number(f.anio));
  }

  /** Sumas de la nómina liquidada del año (por el año de periodo_fin); null sin nómina. */
  async nominaAnio(id: number, anio: number): Promise<NominaAnio | null> {
    const f = await this.fila(
      sql`SELECT COUNT(*) AS n,
            ${diaSql(sql`MIN(periodo_inicio)`)} AS desde, ${diaSql(sql`MAX(periodo_fin)`)} AS hasta,
            SUM(COALESCE(salario_devengado, 0)) AS salario,
            SUM(COALESCE(horas_extras_diurnas, 0) + COALESCE(horas_extras_nocturnas, 0)
              + COALESCE(horas_extras_festivas, 0) + COALESCE(horas_extras_festivas_nocturnas, 0)
              + COALESCE(horas_nocturnas, 0) + COALESCE(horas_festivas, 0)
              + COALESCE(horas_festivas_nocturnas, 0)) AS extras,
            SUM(COALESCE(valor_vacaciones_periodo, 0)) AS vacaciones,
            SUM(COALESCE(valor_licencia_periodo, 0)) AS licencias,
            SUM(COALESCE(comision, 0)) AS comision,
            SUM(COALESCE(valor_prima_periodo, 0)) AS prima,
            SUM(COALESCE(auxilio_transporte, 0)) AS aux,
            SUM(COALESCE(bono, 0) + COALESCE(bono_ocasional, 0)) AS bonos,
            SUM(COALESCE(intereses_cesantias, 0)) AS intereses,
            SUM(COALESCE(salud, 0)) AS salud,
            SUM(COALESCE(pension, 0) + COALESCE(fondo_solidaridad, 0)) AS pension,
            SUM(COALESCE(retencion, 0)) AS retencion
          FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND status = ${NOMINA_LIQUIDADA} AND YEAR(periodo_fin) = ${anio}`,
    );
    if (!f || Number(f.n) === 0) return null;
    return {
      desde: texto(f.desde),
      hasta: texto(f.hasta),
      salario: dec0(f.salario),
      extras: dec0(f.extras),
      vacaciones: dec0(f.vacaciones),
      licencias: dec0(f.licencias),
      comision: dec0(f.comision),
      prima: dec0(f.prima),
      auxilio: dec0(f.aux),
      bonos: dec0(f.bonos),
      intereses: dec0(f.intereses),
      salud: dec0(f.salud),
      pension: dec0(f.pension),
      retencion: dec0(f.retencion),
    };
  }

  private async conEgresos(...tablas: string[]): Promise<boolean> {
    return (await this.base.tablasExistentes([EGRESOS, ...tablas])).size === tablas.length + 1;
  }

  /** Lo pagado por egreso validado en el año (prima, vacaciones o cesantías). */
  async pagadoPorEgreso(
    tabla: 'prima' | 'vacaciones' | 'cesantias',
    id: number,
    anio: number,
  ): Promise<Decimal> {
    if (!(await this.conEgresos(tabla))) return CERO;
    const campo = sql.raw(`t.valor_${tabla}`);
    const f = await this.fila(
      sql`SELECT SUM(${campo}) AS total FROM ${t(tabla)} t
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = t.fk_egreso
          WHERE t.fk_user = ${id} AND ${anioEgreso(anio)}`,
    );
    return dec0(f?.total);
  }

  /** Anticipos de vacaciones con egreso validado en el año: descanso y descuentos del egreso. */
  async anticiposVacaciones(
    id: number,
    anio: number,
  ): Promise<{ descanso: Decimal; salud: Decimal; pension: Decimal; retencion: Decimal }> {
    const cero = { descanso: CERO, salud: CERO, pension: CERO, retencion: CERO };
    if (!(await this.conEgresos('nomina_vacaciones_pagos'))) return cero;
    const f = await this.fila(
      sql`SELECT SUM(p.valor_descanso) AS descanso, SUM(p.salud) AS salud,
            SUM(p.pension + p.fondo_solidaridad) AS pension, SUM(p.retencion) AS retencion
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = p.fk_egreso
          WHERE p.fk_user = ${id} AND p.origen = 'anticipo' AND ${anioEgreso(anio)}`,
    );
    return {
      descanso: dec0(f?.descanso),
      salud: dec0(f?.salud),
      pension: dec0(f?.pension),
      retencion: dec0(f?.retencion),
    };
  }

  /** Anticipos de prima con egreso validado en el año: valor y retención. */
  async anticiposPrima(id: number, anio: number): Promise<{ valor: Decimal; retencion: Decimal }> {
    if (!(await this.conEgresos('nomina_prima_anticipos'))) return { valor: CERO, retencion: CERO };
    const f = await this.fila(
      sql`SELECT SUM(a.valor) AS valor, SUM(a.retencion) AS retencion
          FROM ${t('nomina_prima_anticipos')} a
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = a.fk_egreso
          WHERE a.fk_user = ${id} AND ${anioEgreso(anio)}`,
    );
    return { valor: dec0(f?.valor), retencion: dec0(f?.retencion) };
  }

  /**
   * Liquidación de contrato no anulada cuyo egreso se validó en el año, con los valores que se
   * guardaron al pagarla (llx_nomina_liquidacion_contrato).
   */
  async liquidacionGuardada(id: number, anio: number): Promise<LiquidacionAnio | null> {
    if (!(await this.conEgresos('nomina_liquidacion_contrato'))) return null;
    const f = await this.fila(
      sql`SELECT ${diaSql(sql`lc.fecha_retiro`)} AS fecha_retiro, lc.sueldo, lc.auxilio, lc.prima,
            lc.vacaciones, lc.cesantias, lc.intereses, lc.bono, lc.salud, lc.pension
          FROM ${t('nomina_liquidacion_contrato')} lc
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = lc.fk_egreso
          WHERE lc.fk_user = ${id} AND lc.anulada = 0 AND ${anioEgreso(anio)}
          ORDER BY lc.rowid DESC LIMIT 1`,
    );
    if (!f) return null;
    return {
      fechaRetiro: texto(f.fecha_retiro) ?? '',
      sueldo: dec0(f.sueldo),
      auxilio: dec0(f.auxilio),
      prima: dec0(f.prima),
      vacaciones: dec0(f.vacaciones),
      cesantias: dec0(f.cesantias),
      intereses: dec0(f.intereses),
      bono: dec0(f.bono),
      salud: dec0(f.salud),
      pension: dec0(f.pension),
    };
  }

  /**
   * Fecha de retiro si la liquidación se pagó con un egreso validado en el año pero no tiene fila
   * guardada (liquidaciones pagadas antes de llx_nomina_liquidacion_contrato); null si no.
   */
  async liquidacionSinFila(id: number, anio: number): Promise<string | null> {
    if (!(await this.conEgresos())) return null;
    const f = await this.fila(
      sql`SELECT ${diaSql(sql`ue.liquidation_date`)} AS fecha FROM ${t('user_extrafields')} ue
          INNER JOIN ${t(EGRESOS)} ce ON ce.rowid = ue.liquidation_fk_egreso
          WHERE ue.fk_object = ${id} AND ${anioEgreso(anio)}`,
    );
    return f ? (texto(f.fecha) ?? '') : null;
  }

  /**
   * Devengado sin auxilio de transporte de los seis meses hasta `hasta` y cuántos meses distintos
   * tuvieron nómina (numeral 4 art. 206 E.T.).
   */
  async devengadoSeisMeses(id: number, hasta: string): Promise<{ total: Decimal; meses: number }> {
    const f = await this.fila(
      sql`SELECT SUM(total_devengado - COALESCE(auxilio_transporte, 0)) AS total,
            COUNT(DISTINCT DATE_FORMAT(periodo_fin, '%Y-%m')) AS meses
          FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${id} AND status = ${NOMINA_LIQUIDADA}
            AND periodo_fin > DATE_SUB(${hasta}, INTERVAL 6 MONTH) AND periodo_fin <= ${hasta}`,
    );
    return { total: dec0(f?.total), meses: Number(f?.meses ?? 0) };
  }
}

/** Suma de MySQL (texto, número o NULL) como Decimal; NULL es 0. */
function dec0(v: unknown): Decimal {
  return Decimal.desdeValorPhp(v);
}
