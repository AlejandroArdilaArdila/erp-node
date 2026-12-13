import {
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
} from '@erp/database';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import {
  CamposVacaciones,
  camposVacaciones,
  CampoVacaciones,
  Fila,
  sqlEstadoPago,
  t,
} from './vacaciones.sql.js';
import { PendientePagoFila, RegistroVacacion } from './vacaciones.tipos.js';

/**
 * Registros de vacaciones para las grillas: los de un empleado, el historial, los pendientes de
 * pago y sus totales.
 */
@Injectable()
export class VacacionesRegistrosRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Están instaladas la tabla de egresos (integros) y la de pagos de vacaciones? */
  private async tablasPago(
    ej: LegacyEjecutor = this.db,
  ): Promise<{ egresos: boolean; pagos: boolean }> {
    const hay = await this.base.tablasExistentes(
      ['integros_comprobantes_egresos', 'nomina_vacaciones_pagos'],
      ej,
    );
    return {
      egresos: hay.has('integros_comprobantes_egresos'),
      pagos: hay.has('nomina_vacaciones_pagos'),
    };
  }

  // ── Registros ─────────────────────────────────────────────────────────────────────────────────

  /**
   * Corrige Dolibarr: vacacionesUsuario e Historial pedían `v.support`, que no existe en todas las
   * bases (en mercaboy no): la consulta fallaba. Sin la columna, el soporte sale vacío.
   */
  private async conSoporte(): Promise<boolean> {
    return this.base.columnaExiste('vacaciones', 'support');
  }

  private seleccionRegistro(egresos: boolean, estado: string, soporte: boolean): SQL {
    return sql`SELECT v.rowid, v.tms, v.fk_user_creat, v.fk_user_modif, v.fk_user, v.fecha,
                      v.dias_trabajados, v.vacaciones_trabajadas, v.inicia_vacaciones,
                      v.vuelve_vacaciones, v.dias_vacaciones, COALESCE(v.dias_anteriores, 0) AS dias_anteriores,
                      v.valor_vacaciones, COALESCE(v.fk_egreso, 0) AS fk_egreso, ${soporte ? sql`v.support` : sql`NULL`} AS support,
                      u.rowid AS u_rowid, u.firstname, u.lastname, u.gender, ue.cedula,
                      COALESCE(ue.semana_habil, 1) AS semana_habil, ue.dia_descanso,
                      COALESCE(ue.es_rotativo, 0) AS es_rotativo,
                      ${egresos ? sql`ce.ref` : sql`NULL`} AS ref_egreso,
                      ${egresos ? sql`ce.rowid` : sql`NULL`} AS id_egreso,
                      ${egresos ? sql`ce.estado` : sql`NULL`} AS egreso_estado,
                      ${sql.raw(estado)} AS estado_pago,
                      (CASE WHEN COALESCE(v.vacaciones_trabajadas, 0) = 1 THEN 'Sí' ELSE 'No' END) AS trabajadas`;
  }

  private desdeRegistros(egresos: boolean, entidad: number): SQL {
    return sql`FROM ${t('vacaciones')} v
      INNER JOIN ${t('user')} u ON u.rowid = v.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      ${egresos ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = v.fk_egreso` : sql``}
      WHERE u.entity IN (0, ${entidad})`;
  }

  private registro(f: Fila, textoEstado: (e: string) => string): RegistroVacacion {
    const nombre = texto(f.firstname) ?? '';
    const apellido = texto(f.lastname) ?? '';
    return {
      rowid: entero(f.rowid),
      tms: texto(f.tms),
      fk_user_creat: enteroONulo(f.fk_user_creat),
      fk_user_modif: enteroONulo(f.fk_user_modif),
      fk_user: entero(f.fk_user),
      fecha: texto(f.fecha),
      dias_trabajados: entero(f.dias_trabajados),
      vacaciones_trabajadas: entero(f.vacaciones_trabajadas),
      inicia_vacaciones: texto(f.inicia_vacaciones),
      vuelve_vacaciones: texto(f.vuelve_vacaciones),
      dias_vacaciones: entero(f.dias_vacaciones),
      dias_anteriores: entero(f.dias_anteriores),
      valor_vacaciones: texto(f.valor_vacaciones) ?? '0',
      fk_egreso: entero(f.fk_egreso),
      egreso_estado: enteroONulo(f.egreso_estado),
      support: texto(f.support),
      u_rowid: entero(f.u_rowid),
      firstname: nombre,
      lastname: apellido,
      fullname: `${nombre} ${apellido}`,
      gender: texto(f.gender),
      cedula: texto(f.cedula),
      ref_egreso: texto(f.ref_egreso),
      id_egreso: enteroONulo(f.id_egreso),
      estado_pago: textoEstado(texto(f.estado_pago) ?? 'pendiente'),
      trabajadas: texto(f.trabajadas) ?? 'No',
      semana_habil: entero(f.semana_habil),
      dia_descanso: enteroONulo(f.dia_descanso),
      es_rotativo: entero(f.es_rotativo) !== 0,
    };
  }

  /** Vacaciones de un empleado, la más reciente primero (vacacionesUsuario). */
  async deEmpleado(
    idUsuario: number,
    entidad: number,
    textoEstado: (e: string) => string,
  ): Promise<RegistroVacacion[]> {
    const { egresos, pagos } = await this.tablasPago();
    const r = await this.filas(
      this.db,
      sql`${this.seleccionRegistro(egresos, sqlEstadoPago(egresos, pagos), await this.conSoporte())}
          ${this.desdeRegistros(egresos, entidad)} AND v.fk_user = ${idUsuario}
          ORDER BY v.rowid DESC`,
    );
    return r.map((f) => this.registro(f, textoEstado));
  }

  /** Campos de las grillas de registros según las tablas instaladas. */
  async camposRegistros(): Promise<CamposVacaciones> {
    const { egresos, pagos } = await this.tablasPago();
    return camposVacaciones(egresos, pagos);
  }

  /** Histórico de vacaciones (Historial). */
  async historial(
    campos: CamposVacaciones,
    c: ConsultaGrilla<CampoVacaciones>,
    entidad: number,
    textoEstado: (e: string) => string,
  ): Promise<{ filas: RegistroVacacion[]; total: number }> {
    const { egresos } = await this.tablasPago();
    const desde = sql`${this.desdeRegistros(egresos, entidad)} AND ${condicionesGrilla(campos, c.filtros)}`;
    const orden = ordenGrilla(campos, c.orden, sql`v.rowid DESC`, 'v.rowid DESC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde}`),
      this.filas(
        this.db,
        sql`${this.seleccionRegistro(egresos, campos.estado_pago.sql, await this.conSoporte())} ${desde}
            ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: entero(conteo[0]?.n), filas: datos.map((f) => this.registro(f, textoEstado)) };
  }

  /** Vacaciones pendientes de pago: ni anticipo validado ni pagadas por una nómina validada. */
  async pendientesPago(
    campos: CamposVacaciones,
    c: ConsultaGrilla<CampoVacaciones>,
    entidad: number,
  ): Promise<{ filas: PendientePagoFila[]; total: number }> {
    const { egresos } = await this.tablasPago();
    const desde = sql`${this.desdeRegistros(egresos, entidad)}
      AND ${sql.raw(campos.estado_pago.sql)} = 'pendiente'
      AND ${condicionesGrilla(campos, c.filtros)}`;
    const orden = ordenGrilla(campos, c.orden, sql`v.rowid DESC`, 'v.rowid DESC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde}`),
      this.filas(
        this.db,
        sql`SELECT v.rowid, v.fk_user, COALESCE(v.fk_egreso, 0) AS fk_egreso,
                   v.inicia_vacaciones, v.vuelve_vacaciones, v.dias_vacaciones, v.valor_vacaciones,
                   u.firstname, u.lastname, u.gender, COALESCE(ue.semana_habil, 1) AS semana_habil
            ${desde} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.n),
      filas: datos.map((f) => ({
        id: entero(f.rowid),
        idUsuario: entero(f.fk_user),
        nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
        genero: texto(f.gender),
        inicio: texto(f.inicia_vacaciones),
        fin: texto(f.vuelve_vacaciones),
        dias: entero(f.dias_vacaciones),
        valor: texto(f.valor_vacaciones) ?? '0',
        fkEgreso: entero(f.fk_egreso),
        semanaHabil: entero(f.semana_habil),
      })),
    };
  }

  /** Registros y pendientes de pago (tarjetas de estadísticas). */
  async totalesRegistros(
    entidad: number,
  ): Promise<{ registros: number; pendientes: number; valorPendiente: string }> {
    const { egresos, pagos } = await this.tablasPago();
    const estado = sql.raw(sqlEstadoPago(egresos, pagos));
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS registros,
                 SUM(CASE WHEN ${estado} = 'pendiente' THEN 1 ELSE 0 END) AS pendientes,
                 SUM(CASE WHEN ${estado} = 'pendiente' THEN v.valor_vacaciones ELSE 0 END) AS valor
          ${this.desdeRegistros(egresos, entidad)}`,
    );
    return {
      registros: entero(f?.registros),
      pendientes: entero(f?.pendientes),
      valorPendiente: texto(f?.valor) ?? '0',
    };
  }

  /** Festivos de cada año guardado (getHolidays: año → {fecha: nombre}). */
  async aniosFestivos(): Promise<number[]> {
    const r = await this.filas(this.db, sql`SELECT year FROM ${t('festivos_anios')} ORDER BY year`);
    return r.map((f) => entero(f.year));
  }
}
