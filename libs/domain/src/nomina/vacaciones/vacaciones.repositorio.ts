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
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { fechasEntre, masDias } from '../comun/fechas.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { NovedadNoComputable } from '../prestaciones/index.js';
import type { PagoNomina } from './vacaciones.js';
import { Fila, t, CampoEmpleados, CAMPOS_EMPLEADOS } from './vacaciones.sql.js';
import {
  EmpleadoVacacionesFila,
  EmpleadoVacaciones,
  NuevaVacacion,
  VacacionGuardada,
} from './vacaciones.tipos.js';

/**
 * SQL de la pantalla de vacaciones (api_vacaciones.class.php, nomina_vacaciones_pagos.class.php).
 * Las tablas de egresos (integros) y de pagos de vacaciones son opcionales: se revisan antes. Los
 * registros de las grillas están en VacacionesRegistrosRepositorio y el anticipo en
 * VacacionesAnticipoRepositorio.
 */
@Injectable()
export class VacacionesRepositorio {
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

  /** ¿Están instaladas la tabla de egresos (integros) y la de pagos de vacaciones? */
  async tablasPago(ej: LegacyEjecutor = this.db): Promise<{ egresos: boolean; pagos: boolean }> {
    const hay = await this.base.tablasExistentes(
      ['integros_comprobantes_egresos', 'nomina_vacaciones_pagos'],
      ej,
    );
    return {
      egresos: hay.has('integros_comprobantes_egresos'),
      pagos: hay.has('nomina_vacaciones_pagos'),
    };
  }

  /** Columnas del anticipo en la tabla de pagos (conDescuentos, conNota). */
  async columnasAnticipo(ej: LegacyEjecutor = this.db): Promise<boolean> {
    const [neto, nota] = await Promise.all([
      this.base.columnaExiste('nomina_vacaciones_pagos', 'neto', ej),
      this.base.columnaExiste('nomina_vacaciones_pagos', 'fk_nota', ej),
    ]);
    return neto && nota;
  }

  // ── Empleados ─────────────────────────────────────────────────────────────────────────────────

  private desdeEmpleados(entidad: number, idGrupo: number, filtros: SQL): SQL {
    return sql`FROM ${t('user')} u
      INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      WHERE u.statut = 1 AND u.entity IN (0, ${entidad}) AND ue.fechaingreso IS NOT NULL
        AND ${filtros}`;
  }

  /** Empleados de nómina activos con fecha de ingreso (listVacaciones). */
  async empleados(
    c: ConsultaGrilla<CampoEmpleados>,
    entidad: number,
    idGrupo: number,
  ): Promise<{ filas: EmpleadoVacacionesFila[]; total: number }> {
    const desde = this.desdeEmpleados(
      entidad,
      idGrupo,
      condicionesGrilla(CAMPOS_EMPLEADOS, c.filtros),
    );
    const orden = ordenGrilla(CAMPOS_EMPLEADOS, c.orden, sql`u.rowid ASC`, 'u.rowid ASC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(DISTINCT u.rowid) AS n ${desde}`),
      this.filas(
        this.db,
        sql`SELECT DISTINCT u.rowid, u.firstname, u.lastname, u.gender, u.salary,
                   ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso, ue.cedula,
                   COALESCE(ue.semana_habil, 1) AS semana_habil, ue.dia_descanso,
                   COALESCE(ue.es_rotativo, 0) AS es_rotativo
            ${desde} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.n),
      filas: datos.map((f) => ({
        id: entero(f.rowid),
        nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
        genero: texto(f.gender),
        salario: texto(f.salary),
        fechaIngreso: texto(f.fechaingreso) ?? '',
        cedula: texto(f.cedula),
        semanaHabil: entero(f.semana_habil),
        diaDescanso: enteroONulo(f.dia_descanso),
        esRotativo: entero(f.es_rotativo) !== 0,
      })),
    };
  }

  /** Empleados de nómina activos (tarjeta de estadísticas). */
  async totalEmpleados(entidad: number, idGrupo: number): Promise<number> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(DISTINCT u.rowid) AS n FROM ${t('user')} u
          INNER JOIN ${t('usergroup_user')} ugu ON ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo}
          WHERE u.statut = 1 AND u.entity IN (0, ${entidad})`,
    );
    return entero(f?.n);
  }

  /** Empleado de la empresa (con FOR UPDATE si se va a registrar algo). */
  async empleado(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<EmpleadoVacaciones | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT u.rowid, u.firstname, u.lastname, u.salary,
                 ${diaSql(sql`ue.fechaingreso`)} AS fechaingreso,
                 ue.semana_habil, ue.dia_descanso, COALESCE(ue.es_rotativo, 0) AS es_rotativo
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim() || 'El empleado',
      fechaIngreso: texto(f.fechaingreso),
      salario: texto(f.salary) ?? '0',
      semanaHabil: enteroONulo(f.semana_habil),
      diaDescanso: enteroONulo(f.dia_descanso),
      esRotativo: entero(f.es_rotativo) !== 0,
    };
  }

  /** Días ya tomados por empleado: dias_vacaciones + dias_anteriores (getVacationsTaken). */
  async tomados(
    ids: readonly number[],
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, SUM(dias_vacaciones + COALESCE(dias_anteriores, 0)) AS dias
          FROM ${t('vacaciones')} WHERE fk_user IN (${listaIds(ids)}) GROUP BY fk_user`,
    );
    return new Map(r.map((f) => [entero(f.fk_user), texto(f.dias) ?? '0']));
  }

  /** Novedades que no cuentan para vacaciones: la lectura única de la base común. */
  noComputables(
    ids: readonly number[],
    desde: string,
    hasta: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, NovedadNoComputable[]>> {
    return this.base.novedadesNoComputables(ids, desde, hasta, ej);
  }

  /** Días con licencia (de cualquier tipo) del empleado: suspenden las vacaciones. */
  async diasLicencia(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<Set<string>> {
    const r = await this.filas(
      ej,
      sql`SELECT ${diaSql(sql`fecha_ida`)} AS ini, ${diaSql(sql`fecha_vuelta`)} AS regreso
          FROM ${t('licencias')}
          WHERE fk_user = ${idUsuario} AND DATE(fecha_vuelta) > ${desde}
            AND DATE(fecha_ida) <= ${hasta}`,
    );
    const out = new Set<string>();
    for (const f of r) {
      const ini = texto(f.ini);
      const regreso = texto(f.regreso);
      if (!ini || !regreso || regreso <= ini) continue;
      for (const d of fechasEntre(ini, masDias(regreso, -1))) out.add(d);
    }
    return out;
  }

  /** ¿Ya tiene vacaciones que se crucen con el rango? */
  async haySolapada(
    tx: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT 1 FROM ${t('vacaciones')}
          WHERE fk_user = ${idUsuario}
            AND DATE(inicia_vacaciones) <= ${fin} AND DATE(vuelve_vacaciones) >= ${inicio}
          LIMIT 1`,
    );
    return r.length > 0;
  }

  /** Registra una vacación; devuelve su rowid. */
  async insertar(tx: LegacyEjecutor, v: NuevaVacacion): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('vacaciones')}
            (tms, fk_user_creat, fk_user, fecha, dias_trabajados, vacaciones_trabajadas,
             inicia_vacaciones, vuelve_vacaciones, dias_vacaciones, dias_anteriores,
             valor_vacaciones)
          VALUES (${v.ahora}, ${v.idAutor}, ${v.idUsuario}, ${v.ahora}, ${v.diasTrabajados},
                  ${v.trabajadas ? 1 : 0}, ${v.inicio}, ${v.fin}, ${v.dias}, ${v.diasAnteriores},
                  ${v.valor})`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  /** Una vacación con el estado de su egreso (FOR UPDATE si se va a borrar). */
  async vacacion(
    ej: LegacyEjecutor,
    id: number,
    bloquear = false,
  ): Promise<VacacionGuardada | null> {
    const { egresos } = await this.tablasPago(ej);
    const [f] = await this.filas(
      ej,
      sql`SELECT v.rowid, v.fk_user, ${diaSql(sql`v.inicia_vacaciones`)} AS ini,
                 ${diaSql(sql`v.vuelve_vacaciones`)} AS fin, v.dias_vacaciones,
                 v.valor_vacaciones, COALESCE(v.fk_egreso, 0) AS fk_egreso,
                 ${egresos ? sql`ce.estado` : sql`NULL`} AS egreso_estado
          FROM ${t('vacaciones')} v
          ${egresos ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = v.fk_egreso` : sql``}
          WHERE v.rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      inicio: texto(f.ini) ?? '',
      fin: texto(f.fin) ?? '',
      dias: entero(f.dias_vacaciones),
      valor: texto(f.valor_vacaciones) ?? '0',
      fkEgreso: entero(f.fk_egreso),
      egresoEstado: enteroONulo(f.egreso_estado),
    };
  }

  /** Pagos por nómina de una vacación con el estado de su liquidación (pagosNomina). */
  async pagosNomina(ej: LegacyEjecutor, idVacacion: number): Promise<PagoNomina[]> {
    if (!(await this.tablasPago(ej)).pagos) return [];
    const r = await this.filas(
      ej,
      sql`SELECT p.dias, lt.ref, lt.status
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = p.fk_nomina_liquidador
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE p.origen = 'nomina' AND p.estado = 1 AND p.fk_vacacion = ${idVacacion}`,
    );
    return r.map((f) => ({
      ref: texto(f.ref),
      status: entero(f.status),
      dias: texto(f.dias) ?? '0',
    }));
  }

  /** Nóminas en borrador que incluyen cada vacación (columna nomina_borrador). */
  async borradoresDe(ids: readonly number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (ids.length === 0 || !(await this.tablasPago()).pagos) return out;
    const r = await this.filas(
      this.db,
      sql`SELECT DISTINCT p.fk_vacacion, lt.ref
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = p.fk_nomina_liquidador
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE p.origen = 'nomina' AND p.estado = 1 AND COALESCE(lt.status, 0) <> 2
            AND lt.ref IS NOT NULL AND p.fk_vacacion IN (${listaIds(ids)})
          ORDER BY lt.ref`,
    );
    for (const f of r) {
      const id = entero(f.fk_vacacion);
      out.set(id, [...(out.get(id) ?? []), texto(f.ref) ?? '']);
    }
    return out;
  }

  /** Borra la vacación. */
  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('vacaciones')} WHERE rowid = ${id}`);
  }
}
