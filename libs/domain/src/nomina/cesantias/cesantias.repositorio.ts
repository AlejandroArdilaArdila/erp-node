import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { NovedadNoComputable } from '../prestaciones/index.js';
import { EGRESO_VALIDADO, type EmpleadoCesantias, type ValoresAnio } from './cesantias.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dec = (v: unknown) => Decimal.desdeValorPhp(v ?? 0);

/** Contratos civiles (prestación de servicios, honorarios): sin cesantías. */
const SIN_CESANTIAS = sql`(106, 109)`;

/** Campos filtrables de la grilla "Crear" (listCesantiasUsuarios). */
export const CAMPOS_EMPLEADOS = {
  u_rowid: { sql: 'u.rowid', tipo: 'numero' },
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  u_salary: { sql: 'u.salary', tipo: 'numero' },
  ue_fechaingreso: { sql: 'ue.fechaingreso', tipo: 'fecha' },
  ncss_descripcion: { sql: 'ncss.descripcion', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoEmpleados = keyof typeof CAMPOS_EMPLEADOS;

/** Campos filtrables del historial (Historial). */
export const CAMPOS_HISTORIAL = {
  u_rowid: { sql: 'u.rowid', tipo: 'numero' },
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  ue_fechaingreso: { sql: 'ue.fechaingreso', tipo: 'fecha' },
  c_fecha: { sql: 'c.fecha', tipo: 'fecha' },
  u_salary: { sql: 'c.base_cesantias', tipo: 'numero' },
  ncss_descripcion: { sql: 'ncss.descripcion', tipo: 'texto' },
  c_interes_cesantias: { sql: 'c.interes_cesantias', tipo: 'numero' },
  c_valor_cesantias: { sql: 'c.valor_cesantias', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorial = keyof typeof CAMPOS_HISTORIAL;

/** Campos filtrables de pendientes de egreso (cesantiasPendientesEgreso). */
export const CAMPOS_PENDIENTES = {
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  anio: { sql: 'YEAR(c.fecha)', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoPendientes = keyof typeof CAMPOS_PENDIENTES;

/** Datos del empleado para la grilla (además de lo que necesita el cálculo). */
export interface EmpleadoGrilla extends EmpleadoCesantias {
  nombre: string;
  genero: string | null;
  fondo: string | null;
  idFondo: number;
}

/** Cesantía registrada (llx_cesantias) con su empleado y su egreso. */
export interface CesantiaRegistrada {
  id: number;
  idUsuario: number;
  nombre: string;
  genero: string | null;
  ingreso: string | null;
  viveCerca: number | null;
  fecha: string | null;
  anio: number;
  dias: number;
  base: string;
  valor: string;
  intereses: string;
  idEgreso: number;
  estadoEgreso: number | null;
  refEgreso: string | null;
  fondo: string | null;
  idFondo: number;
}

/** Lo que se inserta en llx_cesantias. */
export interface NuevaCesantia {
  idUsuario: number;
  idAutor: number;
  ahora: string;
  fecha: string;
  dias: number;
  base: string;
  valor: string;
  intereses: string;
}

/**
 * Cesantías e intereses (llx_cesantias) de api_cesantias.class.php. Los datos del cálculo vienen
 * de la nómina liquidada del año (llx_nomina_liquidador) y de las novedades que no computan.
 */
@Injectable()
export class CesantiasRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /**
   * ¿Se puede mirar el egreso de una cesantía? Hace falta integros (integros_comprobantes_egresos)
   * y la columna llx_cesantias.fk_egreso (la agregó una versión posterior del módulo).
   */
  async conEgreso(ej: LegacyEjecutor = this.db): Promise<boolean> {
    return (
      (await this.base.tablaExiste('integros_comprobantes_egresos', ej)) &&
      (await this.base.columnaExiste('cesantias', 'fk_egreso', ej))
    );
  }

  /** Salario mínimo y auxilio del año (o del último año anterior configurado). */
  async valoresAnio(anio: number): Promise<ValoresAnio | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT CAST(salario_minimo AS CHAR) AS smmlv, CAST(auxilio_transporte AS CHAR) AS aux
          FROM ${t('c_nomina_configuracion')} WHERE anio_fiscal <= ${anio}
          ORDER BY anio_fiscal DESC LIMIT 1`,
    );
    return f ? { smmlv: dec(f.smmlv), auxilio: dec(f.aux) } : null;
  }

  /** WHERE común: empleados activos del grupo de nómina con ingreso, con contrato laboral. */
  private empleadosBase(idGrupo: number, entidad: number): SQL {
    return sql`u.statut = 1 AND u.entity IN (0, ${entidad}) AND ue.fechaingreso IS NOT NULL
      AND COALESCE(ue.tipo_contrato, 0) NOT IN ${SIN_CESANTIAS}
      AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                  WHERE ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo})`;
  }

  /**
   * Empleados a los que falta registrar las cesantías del año (listCesantiasUsuarios): activos, del
   * grupo de nómina, con contrato laboral y sin cesantías registradas ese año.
   */
  async empleadosPorLiquidar(
    c: ConsultaGrilla<CampoEmpleados>,
    anio: number,
    idGrupo: number,
    entidad: number,
    idUsuario: number | null,
  ): Promise<{ filas: EmpleadoGrilla[]; total: number }> {
    const where = sql`${this.empleadosBase(idGrupo, entidad)}
      AND NOT EXISTS (SELECT 1 FROM ${t('cesantias')} c
                      WHERE c.fk_user = u.rowid AND c.fecha >= ${`${anio}-01-01`}
                        AND c.fecha < ${`${anio + 1}-01-01`})
      ${idUsuario ? sql`AND u.rowid = ${idUsuario}` : sql``}
      AND ${condicionesGrilla(CAMPOS_EMPLEADOS, c.filtros)}`;
    const desde = sql`FROM ${t('user')} u
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ncss ON ncss.rowid = ue.cesantias
      LEFT JOIN ${t('societe')} s ON s.rowid = ncss.valor`;
    const orden = ordenGrilla(CAMPOS_EMPLEADOS, c.orden, sql`u.rowid ASC`, 'u.rowid ASC');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT u.rowid, u.firstname, u.lastname, u.gender, CAST(u.salary AS CHAR) AS salary,
                   ${diaSql(sql`ue.fechaingreso`)} AS ingreso, ue.notlivefar, ue.tipo_contrato,
                   ncss.descripcion AS fondo, s.rowid AS id_fondo
            ${desde} WHERE ${where} ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const ids = datos.map((f) => entero(f.rowid));
    const [liquidado, novedades] = await Promise.all([
      this.liquidadoAnio(ids, anio),
      this.novedadesNoComputables(ids, `${anio}-01-01`, `${anio}-12-31`),
    ]);
    return {
      total: entero(conteo[0]?.total),
      filas: datos.map((f) => {
        const id = entero(f.rowid);
        const l = liquidado.get(id);
        return {
          idUsuario: id,
          nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
          genero: texto(f.gender),
          ingreso: texto(f.ingreso) ?? '',
          salario: dec(f.salary),
          tipoContrato: enteroONulo(f.tipo_contrato),
          viveCerca: entero(f.notlivefar) === 1,
          devengadoNeto: l?.devengado ?? Decimal.CERO,
          diasLiquidados: l?.dias ?? 0,
          novedades: novedades.get(id) ?? [],
          fondo: texto(f.fondo),
          idFondo: entero(f.id_fondo),
        };
      }),
    };
  }

  /** Un empleado de la grilla (para guardar), bloqueado hasta el final de la transacción. */
  async empleadoParaRegistrar(
    tx: LegacyEjecutor,
    idUsuario: number,
    anio: number,
    idGrupo: number,
    entidad: number,
  ): Promise<EmpleadoCesantias | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT u.rowid, CAST(u.salary AS CHAR) AS salary, ${diaSql(sql`ue.fechaingreso`)} AS ingreso,
                 ue.notlivefar, ue.tipo_contrato
          FROM ${t('user')} u INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${idUsuario} AND ${this.empleadosBase(idGrupo, entidad)}
          FOR UPDATE`,
    );
    if (!f) return null;
    const [liquidado, novedades] = await Promise.all([
      this.liquidadoAnio([idUsuario], anio, tx),
      this.novedadesNoComputables([idUsuario], `${anio}-01-01`, `${anio}-12-31`, tx),
    ]);
    const l = liquidado.get(idUsuario);
    return {
      idUsuario,
      ingreso: texto(f.ingreso) ?? '',
      salario: dec(f.salary),
      tipoContrato: enteroONulo(f.tipo_contrato),
      viveCerca: entero(f.notlivefar) === 1,
      devengadoNeto: l?.devengado ?? Decimal.CERO,
      diasLiquidados: l?.dias ?? 0,
      novedades: novedades.get(idUsuario) ?? [],
    };
  }

  /**
   * Lo liquidado en nómina en el año por empleado (status 1 borrador y 2 validada, como el PHP):
   * devengado menos auxilio de transporte, prima y vacaciones pagadas en la nómina, y los días que
   * paga ese devengado (trabajados + descanso dentro de vacaciones).
   */
  async liquidadoAnio(
    ids: readonly number[],
    anio: number,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, { devengado: Decimal; dias: number }>> {
    const m = new Map<number, { devengado: Decimal; dias: number }>();
    if (ids.length === 0) return m;
    const r = await this.filas(
      ej,
      sql`SELECT fk_user,
                 CAST(COALESCE(SUM(total_devengado), 0) - COALESCE(SUM(auxilio_transporte), 0)
                      - COALESCE(SUM(valor_prima_periodo), 0)
                      - COALESCE(SUM(valor_vacaciones_periodo), 0) AS CHAR) AS devengado,
                 COALESCE(SUM(dias_trabajados + COALESCE(dias_descanso_vacaciones, 0)), 0) AS dias
          FROM ${t('nomina_liquidador')}
          WHERE fk_user IN (${listaIds(ids)}) AND status IN (1, 2)
            AND periodo_inicio >= ${`${anio}-01-01`} AND periodo_inicio < ${`${anio + 1}-01-01`}
          GROUP BY fk_user`,
    );
    for (const f of r)
      m.set(entero(f.fk_user), { devengado: dec(f.devengado), dias: entero(f.dias) });
    return m;
  }

  /** Novedades que no computan para prestaciones: la lectura única de la base común. */
  novedadesNoComputables(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ej: LegacyEjecutor = this.db,
  ): Promise<Map<number, NovedadNoComputable[]>> {
    return this.base.novedadesNoComputables(ids, inicio, fin, ej);
  }

  /** ¿El empleado ya tiene cesantías registradas ese año? */
  async yaRegistrada(tx: LegacyEjecutor, idUsuario: number, anio: number): Promise<boolean> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('cesantias')}
          WHERE fk_user = ${idUsuario} AND fecha >= ${`${anio}-01-01`} AND fecha < ${`${anio + 1}-01-01`}
          LIMIT 1 FOR UPDATE`,
    );
    return !!f;
  }

  async registrar(tx: LegacyEjecutor, c: NuevaCesantia): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('cesantias')}
            (tms, fk_user_creat, fk_user, fecha, dias_trabajados, interes_cesantias,
             valor_cesantias, base_cesantias)
          VALUES (${c.ahora}, ${c.idAutor}, ${c.idUsuario}, ${c.fecha}, ${c.dias}, ${c.intereses},
                  ${c.valor}, ${c.base})`,
    );
  }

  /** SELECT de una cesantía registrada con empleado, fondo y egreso. */
  private registradas(conEgreso: boolean): SQL {
    return sql`SELECT c.rowid, c.fk_user, ${diaSql(sql`c.fecha`)} AS fecha, YEAR(c.fecha) AS anio,
                 c.dias_trabajados, CAST(c.base_cesantias AS CHAR) AS base,
                 CAST(c.valor_cesantias AS CHAR) AS valor, CAST(c.interes_cesantias AS CHAR) AS intereses,
                 ${conEgreso ? sql`COALESCE(c.fk_egreso, 0)` : sql`0`} AS fk_egreso,
                 ${conEgreso ? sql`ce.estado` : sql`NULL`} AS egreso_estado,
                 ${conEgreso ? sql`ce.ref` : sql`NULL`} AS ref_egreso,
                 u.firstname, u.lastname, u.gender, ${diaSql(sql`ue.fechaingreso`)} AS ingreso,
                 ue.notlivefar, ncss.descripcion AS fondo, s.rowid AS id_fondo`;
  }

  private desdeRegistradas(conEgreso: boolean): SQL {
    return sql`FROM ${t('cesantias')} c
      INNER JOIN ${t('user')} u ON u.rowid = c.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ncss ON ncss.rowid = ue.cesantias
      LEFT JOIN ${t('societe')} s ON s.rowid = ncss.valor
      ${conEgreso ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = c.fk_egreso` : sql``}`;
  }

  private aRegistrada(f: Fila): CesantiaRegistrada {
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
      genero: texto(f.gender),
      ingreso: texto(f.ingreso),
      viveCerca: enteroONulo(f.notlivefar),
      fecha: texto(f.fecha),
      anio: entero(f.anio),
      dias: entero(f.dias_trabajados),
      base: dec(f.base).toString(),
      valor: dec(f.valor).toString(),
      intereses: dec(f.intereses).toString(),
      idEgreso: entero(f.fk_egreso),
      estadoEgreso: enteroONulo(f.egreso_estado),
      refEgreso: texto(f.ref_egreso),
      fondo: texto(f.fondo),
      idFondo: entero(f.id_fondo),
    };
  }

  /** Historial: cesantías registradas del año, de empleados del grupo de nómina (Historial). */
  async historial(
    c: ConsultaGrilla<CampoHistorial>,
    anio: number,
    idGrupo: number,
    entidad: number,
    idUsuario: number | null,
    conEgreso: boolean,
  ): Promise<{ filas: CesantiaRegistrada[]; total: number }> {
    const where = sql`${this.empleadosBase(idGrupo, entidad)}
      AND c.fecha >= ${`${anio}-01-01`} AND c.fecha < ${`${anio + 1}-01-01`}
      ${idUsuario ? sql`AND u.rowid = ${idUsuario}` : sql``}
      AND ${condicionesGrilla(CAMPOS_HISTORIAL, c.filtros)}`;
    const orden = ordenGrilla(CAMPOS_HISTORIAL, c.orden, sql`u.rowid ASC`, 'c.rowid ASC');
    const desde = this.desdeRegistradas(conEgreso);
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`${this.registradas(conEgreso)} ${desde} WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: entero(conteo[0]?.total), filas: datos.map((f) => this.aRegistrada(f)) };
  }

  /** Cesantías registradas sin egreso validado (cesantiasPendientesEgreso). */
  async pendientesEgreso(
    c: ConsultaGrilla<CampoPendientes>,
    entidad: number,
    conEgreso: boolean,
  ): Promise<{ filas: CesantiaRegistrada[]; total: number }> {
    const sinValidar = conEgreso
      ? sql`(COALESCE(c.fk_egreso, 0) = 0 OR ce.rowid IS NULL OR COALESCE(ce.estado, 0) <> ${EGRESO_VALIDADO})`
      : sql`1 = 1`;
    const where = sql`u.entity IN (0, ${entidad}) AND ${sinValidar}
      AND ${condicionesGrilla(CAMPOS_PENDIENTES, c.filtros)}`;
    const orden = ordenGrilla(CAMPOS_PENDIENTES, c.orden, sql`c.rowid DESC`, 'c.rowid DESC');
    const desde = this.desdeRegistradas(conEgreso);
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`${this.registradas(conEgreso)} ${desde} WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: entero(conteo[0]?.total), filas: datos.map((f) => this.aRegistrada(f)) };
  }

  /**
   * Cesantías del empleado en el año, bloqueadas, con si alguna tiene egreso validado (eliminar).
   */
  async paraEliminar(
    tx: LegacyEjecutor,
    idUsuario: number,
    anio: number,
    conEgreso: boolean,
  ): Promise<{ ids: number[]; conEgresoValidado: boolean }> {
    const r = await this.filas(
      tx,
      sql`SELECT c.rowid, ${conEgreso ? sql`ce.estado` : sql`NULL`} AS estado
          FROM ${t('cesantias')} c
          ${conEgreso ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = c.fk_egreso` : sql``}
          WHERE c.fk_user = ${idUsuario} AND c.fecha >= ${`${anio}-01-01`}
            AND c.fecha < ${`${anio + 1}-01-01`}
          FOR UPDATE`,
    );
    return {
      ids: r.map((f) => entero(f.rowid)),
      conEgresoValidado: r.some((f) => enteroONulo(f.estado) === EGRESO_VALIDADO),
    };
  }

  async eliminar(tx: LegacyEjecutor, ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(sql`DELETE FROM ${t('cesantias')} WHERE rowid IN (${listaIds(ids)})`);
  }

  /** Intereses registrados del año por empleado (getInteresesCesantias): se pagan en enero. */
  async interesesRegistrados(anio: number): Promise<Map<number, Decimal>> {
    const r = await this.filas(
      this.db,
      sql`SELECT fk_user, CAST(SUM(interes_cesantias) AS CHAR) AS intereses
          FROM ${t('cesantias')}
          WHERE fecha >= ${`${anio}-01-01`} AND fecha < ${`${anio + 1}-01-01`}
            AND interes_cesantias > 0
          GROUP BY fk_user`,
    );
    return new Map(r.map((f) => [entero(f.fk_user), dec(f.intereses)]));
  }
}
