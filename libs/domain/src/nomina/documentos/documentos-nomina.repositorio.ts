import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Cabecera de una liquidación (llx_liquidaciones_totales). */
export interface LiquidacionDocumento {
  id: number;
  ref: string;
  inicio: string;
  fin: string;
}

/** Fila de un empleado en la liquidación con lo que lleva su desprendible (getPdfPayroll). */
export interface FilaDesprendible {
  id: number;
  idUsuario: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  email: string;
  inicio: string;
  fin: string;
  /** Montos como texto decimal. */
  basico: string;
  diasTrabajados: string;
  diasVacaciones: number;
  diasVacacionesCal: number;
  diasDescansoVacaciones: number;
  salarioDevengado: string;
  horasExtras: string;
  bono: string;
  bonoOcasional: string;
  auxilioTransporte: string;
  totalDevengado: string;
  salud: string;
  pension: string;
  fondoSolidaridad: string;
  retencion: string;
  otrasDeducciones: string;
  deduccionOcasional: string;
  libranzas: string;
  sanciones: string;
  anticipos: string;
  totalDeducido: string;
  interesesCesantias: string;
  totalNeto: string;
}

/** Una novedad del período para las observaciones del desprendible. */
export interface NovedadDesprendible {
  idUsuario: number;
  tipo: 'incapacidad' | 'licencia' | 'inasistencia';
  /** Origen de la incapacidad (1 común), tipo de licencia o concepto de la inasistencia. */
  detalle: string;
  dias: number;
  desde: string;
  hasta: string;
}

const dia = (c: SQL) => sql`DATE_FORMAT(${c}, '%Y-%m-%d')`;
const dinero = (v: unknown) => texto(v) ?? '0';

/**
 * Lecturas de los documentos de una liquidación de nómina: Excel, PDF y desprendibles (exportXlsx,
 * exportPdf, exportDesprendibles y Liquidador::getPdfPayroll de custom/nomina).
 */
@Injectable()
export class DocumentosNominaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async liquidacion(id: number): Promise<LiquidacionDocumento | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, ref, ${dia(sql`fechainicio`)} AS inicio, ${dia(sql`fechafin`)} AS fin
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    if (!o) return null;
    return {
      id: entero(o.rowid),
      ref: texto(o.ref) ?? '',
      inicio: texto(o.inicio) ?? '',
      fin: texto(o.fin) ?? '',
    };
  }

  /**
   * Empleados de la liquidación (sin los quitados: status 3), por apellido y nombre; con idFila,
   * solo esa fila.
   */
  async filasDesprendible(idLiquidacion: number, idFila?: number): Promise<FilaDesprendible[]> {
    const r = await this.filas(
      sql`SELECT nl.rowid, nl.fk_user, u.firstname, u.lastname, u.email, ue.cedula,
                 ${dia(sql`nl.periodo_inicio`)} AS inicio, ${dia(sql`nl.periodo_fin`)} AS fin,
                 nl.basico, nl.dias_trabajados, nl.dias_vacaciones, nl.dias_vacaciones_cal,
                 nl.dias_descanso_vacaciones, nl.salario_devengado,
                 (COALESCE(nl.horas_extras_diurnas, 0) + COALESCE(nl.horas_extras_nocturnas, 0)
                  + COALESCE(nl.horas_extras_festivas, 0) + COALESCE(nl.horas_extras_festivas_nocturnas, 0)
                  + COALESCE(nl.horas_nocturnas, 0) + COALESCE(nl.horas_festivas, 0)
                  + COALESCE(nl.horas_festivas_nocturnas, 0)) AS horas_extras,
                 nl.bono, nl.bono_ocasional, nl.auxilio_transporte, nl.total_devengado,
                 nl.salud, nl.pension, nl.fondo_solidaridad, nl.retencion, nl.otras_deducciones,
                 nl.deduccion_ocasional, nl.total_deducido, nl.intereses_cesantias, nl.total_neto,
                 (SELECT COALESCE(SUM(lp.value), 0) FROM ${t('libranzas_pagos')} lp
                   WHERE lp.fk_nomina = nl.rowid) AS libranzas,
                 dd.sancion_publica, dd.sancion_privada, dd.anticipos
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('deducciones_nomina')} dd ON dd.rowid = (
            SELECT MAX(dd2.rowid) FROM ${t('deducciones_nomina')} dd2 WHERE dd2.fk_nomina = nl.rowid)
          WHERE nl.fk_liquidaciones_totales = ${idLiquidacion} AND nl.status <> 3
            ${idFila ? sql`AND nl.rowid = ${idFila}` : sql``}
          ORDER BY u.lastname, u.firstname, nl.rowid`,
    );
    return r.map((o) => {
      const sanciones = Number(o.sancion_publica ?? 0) + Number(o.sancion_privada ?? 0);
      return {
        id: entero(o.rowid),
        idUsuario: entero(o.fk_user),
        nombres: texto(o.firstname) ?? '',
        apellidos: texto(o.lastname) ?? '',
        cedula: texto(o.cedula) ?? '',
        email: texto(o.email) ?? '',
        inicio: texto(o.inicio) ?? '',
        fin: texto(o.fin) ?? '',
        basico: dinero(o.basico),
        diasTrabajados: dinero(o.dias_trabajados),
        diasVacaciones: entero(o.dias_vacaciones),
        diasVacacionesCal: entero(o.dias_vacaciones_cal),
        diasDescansoVacaciones: entero(o.dias_descanso_vacaciones),
        salarioDevengado: dinero(o.salario_devengado),
        horasExtras: dinero(o.horas_extras),
        bono: dinero(o.bono),
        bonoOcasional: dinero(o.bono_ocasional),
        auxilioTransporte: dinero(o.auxilio_transporte),
        totalDevengado: dinero(o.total_devengado),
        salud: dinero(o.salud),
        pension: dinero(o.pension),
        fondoSolidaridad: dinero(o.fondo_solidaridad),
        retencion: dinero(o.retencion),
        otrasDeducciones: dinero(o.otras_deducciones),
        deduccionOcasional: dinero(o.deduccion_ocasional),
        libranzas: dinero(o.libranzas),
        sanciones: String(sanciones),
        anticipos: dinero(o.anticipos),
        totalDeducido: dinero(o.total_deducido),
        interesesCesantias: dinero(o.intereses_cesantias),
        totalNeto: dinero(o.total_neto),
      };
    });
  }

  /** Incapacidades, licencias e inasistencias de los empleados que tocan el período. */
  async novedades(usuarios: number[], inicio: string, fin: string): Promise<NovedadDesprendible[]> {
    if (usuarios.length === 0) return [];
    const ids = sql.join(
      usuarios.map((u) => sql`${u}`),
      sql`, `,
    );
    const r = await this.filas(
      sql`SELECT * FROM (
            SELECT fk_user, 'incapacidad' AS tipo, CAST(origen AS CHAR) AS detalle, dias,
                   ${dia(sql`fechaInicio`)} AS desde, ${dia(sql`fechaFin`)} AS hasta
            FROM ${t('incapacidades')}
            WHERE fk_user IN (${ids}) AND fechaInicio <= ${fin} AND fechaFin >= ${inicio}
            UNION ALL
            SELECT l.fk_user, 'licencia', COALESCE(cl.label, ''), l.dias_tomados,
                   ${dia(sql`l.fecha_ida`)}, ${dia(sql`l.fecha_vuelta`)}
            FROM ${t('licencias')} l
            LEFT JOIN ${t('c_licencias')} cl ON cl.rowid = l.fk_object
            WHERE l.fk_user IN (${ids}) AND l.fecha_ida <= ${fin} AND l.fecha_vuelta >= ${inicio}
            UNION ALL
            SELECT fk_user, 'inasistencia', COALESCE(concepto, ''), dias,
                   ${dia(sql`fecha_inicio`)}, ${dia(sql`fecha_fin`)}
            FROM ${t('inasistencias')}
            WHERE fk_user IN (${ids}) AND fecha_inicio <= ${fin} AND fecha_fin >= ${inicio}
          ) n ORDER BY fk_user, desde`,
    );
    return r.map((o) => ({
      idUsuario: entero(o.fk_user),
      tipo: texto(o.tipo) as NovedadDesprendible['tipo'],
      detalle: texto(o.detalle) ?? '',
      dias: entero(o.dias),
      desde: texto(o.desde) ?? '',
      hasta: texto(o.hasta) ?? '',
    }));
  }
}
