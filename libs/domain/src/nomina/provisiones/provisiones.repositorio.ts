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
import { diaSql, listaIds, listaTextos } from '../comun/sql.js';
import { entero, texto } from '../comun/valores.js';
import {
  Fila,
  CampoProvisiones,
  CAMPOS_PROVISIONES,
  t,
  rangoMes,
  TABLAS_PROVISIONES,
  COLUMNAS_APR,
} from './provisiones.sql.js';

/**
 * SQL de provisiones del empleador (llx_provisiones_empleador y su historial), de las nóminas y
 * liquidaciones de contrato del mes, y de lo contabilizado y pagado a las entidades (solo lectura).
 */
@Injectable()
export class ProvisionesRepositorio {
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

  /** Cuáles de las tablas opcionales están instaladas. */
  tablas(nombres: readonly string[], ej: LegacyEjecutor = this.db): Promise<Set<string>> {
    return this.base.tablasExistentes(nombres, ej);
  }

  // ─── Listado y tarjetas ──────────────────────────────────────────────────

  /** Filas APR filtradas por año y mes (0 = todos) y por la grilla. */
  async listar(
    anio: number,
    mes: number,
    c: ConsultaGrilla<CampoProvisiones>,
  ): Promise<{ filas: Fila[]; total: number }> {
    const fecha = sql.join(
      [
        ...(mes > 0 ? [sql`MONTH(lpe.fecha) = ${mes}`] : []),
        ...(anio > 0 ? [sql`YEAR(lpe.fecha) = ${anio}`] : []),
        sql`1 = 1`,
      ],
      sql` AND `,
    );
    const donde = sql`${fecha} AND ${condicionesGrilla(CAMPOS_PROVISIONES, c.filtros)}`;
    const filas = await this.filas(
      this.db,
      sql`SELECT lpe.ref, lpe.fecha, lpe.rowid, lpe.pension, lpe.riesgos_laborales, lpe.total_neto,
            lpe.provision_vacaciones, lpe.sena, lpe.icbf, lpe.salud, lpe.caja_compensacion,
            lpe.prima_servicios, lpe.cesantias, lpe.interes_cesantias, lpe.total, lpe.tms,
            lpe.fk_user_creat, lpe.fk_user_modif
          FROM ${t('provisiones_empleador')} lpe
          WHERE ${donde}
          ORDER BY ${ordenGrilla(CAMPOS_PROVISIONES, c.orden, sql`lpe.ref DESC, lpe.rowid DESC`, 'lpe.rowid DESC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const [n] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS n FROM ${t('provisiones_empleador')} lpe WHERE ${donde}`,
    );
    return { filas, total: entero(n?.n) };
  }

  /**
   * Estado de la nómina del mes (Liquidador::estadoNominaMes): 2 si hay alguna fila validada,
   * 1 con las referencias en borrador, 0 sin nómina. Sin contratos 106 / 109.
   */
  async estadoNominaMes(anio: number, mes: number): Promise<{ status: number; refs: string[] }> {
    const { desde, hasta } = rangoMes(anio, mes);
    const r = await this.filas(
      this.db,
      sql`SELECT n.status, lt.ref FROM ${t('nomina_liquidador')} n
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = n.fk_liquidaciones_totales
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = n.fk_user
          WHERE n.status IN (1, 2) AND n.periodo_fin >= ${desde} AND n.periodo_fin < ${hasta}
            AND ue.tipo_contrato <> 106 AND ue.tipo_contrato <> 109
          GROUP BY n.status, lt.ref ORDER BY lt.ref`,
    );
    let validadas = false;
    const refs: string[] = [];
    for (const f of r) {
      if (entero(f.status) === 2) validadas = true;
      else if (texto(f.ref)) refs.push(texto(f.ref) as string);
    }
    return { status: validadas ? 2 : refs.length ? 1 : 0, refs: validadas ? [] : refs };
  }

  /** Resumen del año para las tarjetas (stats). */
  async estadisticas(anio: number): Promise<Fila | undefined> {
    const { desde } = rangoMes(anio, 1);
    const { desde: hasta } = rangoMes(anio + 1, 1);
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS meses, COALESCE(SUM(total), 0) AS prestaciones,
            COALESCE(SUM(pension + caja_compensacion + riesgos_laborales + COALESCE(salud, 0)
              + COALESCE(sena, 0) + COALESCE(icbf, 0)), 0) AS aportes,
            COALESCE(SUM(total_neto), 0) AS devengado, MAX(ref) AS ultimo
          FROM ${t('provisiones_empleador')} WHERE fecha >= ${desde} AND fecha < ${hasta}`,
    );
    return f;
  }

  // ─── Lo esperado del mes ─────────────────────────────────────────────────

  /** Liquidaciones cuyo período inicia en el mes: todas las quincenas y centros de costo. */
  async liquidacionesMes(ej: LegacyEjecutor, anio: number, mes: number): Promise<Fila[]> {
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      ej,
      sql`SELECT rowid, ref, status FROM ${t('liquidaciones_totales')}
          WHERE fechainicio >= ${desde} AND fechainicio < ${hasta}
          ORDER BY fechainicio, rowid`,
    );
  }

  /** Filas de nómina (status 1 y 2) de esas liquidaciones, con lo que pide el cálculo. */
  async filasNomina(ej: LegacyEjecutor, idsLiquidaciones: readonly number[]): Promise<Fila[]> {
    if (idsLiquidaciones.length === 0) return [];
    return this.filas(
      ej,
      sql`SELECT nl.rowid, nl.fk_user, ${diaSql(sql`nl.periodo_inicio`)} AS periodo_inicio,
            ${diaSql(sql`nl.periodo_fin`)} AS periodo_fin, nl.fk_liquidaciones_totales,
            nl.total_devengado, nl.auxilio_transporte, nl.valor_prima_periodo,
            nl.valor_vacaciones_periodo, nl.intereses_cesantias, nl.arl, nl.salud, nl.pension,
            nl.fondo_solidaridad, ue.pensionado, u.salary, nl.sueldo_incapacidad_eps,
            nl.sueldo_incapacidad_empresa, nl.sueldo_incapacidad_arl, nl.sueldo_incapacidad_100,
            r.descripcion AS riesgo_d, r.valor AS riesgo_valor,
            CONCAT(u.firstname, ' ', u.lastname) AS nombre
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = nl.fk_user
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} r ON r.rowid = ue.riesgo_arl
          WHERE nl.status IN (1, 2) AND nl.fk_liquidaciones_totales IN (${listaIds(idsLiquidaciones)})
          ORDER BY nombre, nl.fk_liquidaciones_totales, nl.rowid`,
    );
  }

  /**
   * Fecha del primer egreso validado (estado 10) con que se pagó la prima de "Crear Primas" de cada
   * empleado y semestre (NominaContable::primaSemestrePagadaConEgreso). Clave `fk_user-año-semestre`;
   * sin egresos instalados, vacío.
   */
  async pagosPrimaConEgreso(
    ej: LegacyEjecutor,
    claves: ReadonlyArray<{ idUsuario: number; anio: number; semestre: number }>,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (claves.length === 0) return out;
    const tablas = await this.tablas([TABLAS_PROVISIONES.egresos], ej);
    if (!tablas.has(TABLAS_PROVISIONES.egresos)) return out;
    const ids = [...new Set(claves.map((c) => c.idUsuario))];
    const anios = [...new Set(claves.map((c) => c.anio))];
    const filas = await this.filas(
      ej,
      sql`SELECT p.fk_user, YEAR(p.fecha) AS anio, p.semestre,
                 ${diaSql(sql`MIN(ce.fecha_recibido)`)} AS fecha
          FROM ${t('prima')} p
          INNER JOIN ${t('integros_comprobantes_egresos')} ce
            ON ce.rowid = p.fk_egreso AND ce.estado = 10
          WHERE p.fk_user IN (${listaIds(ids)}) AND YEAR(p.fecha) IN (${listaIds(anios)})
          GROUP BY p.fk_user, YEAR(p.fecha), p.semestre`,
    );
    for (const f of filas) {
      const fecha = texto(f.fecha);
      if (fecha) out.set(`${entero(f.fk_user)}-${entero(f.anio)}-${entero(f.semestre)}`, fecha);
    }
    return out;
  }

  /**
   * Vacaciones compensadas en dinero (vacaciones_trabajadas = 1) de los empleados que inician en
   * el rango, sin las que ya se pagaron por anticipado (anticipo vigente con egreso validado).
   */
  async vacacionesCompensadas(
    ej: LegacyEjecutor,
    idsUsuarios: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<Fila[]> {
    if (idsUsuarios.length === 0) return [];
    const tablas = await this.tablas(
      [TABLAS_PROVISIONES.pagosVacaciones, TABLAS_PROVISIONES.egresos],
      ej,
    );
    const sinAnticipo =
      tablas.size === 2
        ? sql`AND NOT EXISTS (SELECT 1 FROM ${t('nomina_vacaciones_pagos')} p
              INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = p.fk_egreso
              WHERE p.fk_vacacion = v.rowid AND p.origen = 'anticipo' AND p.estado = 1
                AND COALESCE(ce.estado, 0) = 10)`
        : sql``;
    return this.filas(
      ej,
      sql`SELECT v.fk_user, ${diaSql(sql`v.inicia_vacaciones`)} AS inicia, v.valor_vacaciones
          FROM ${t('vacaciones')} v
          WHERE v.fk_user IN (${listaIds(idsUsuarios)}) AND v.vacaciones_trabajadas = 1
            AND v.inicia_vacaciones >= ${desde} AND v.inicia_vacaciones <= ${hasta} ${sinAnticipo}`,
    );
  }

  /** Liquidaciones de contrato pagadas (no anuladas) con retiro en el mes; [] sin la tabla. */
  async liquidacionesContrato(ej: LegacyEjecutor, anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.contrato, ej))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    return this.filas(
      ej,
      sql`SELECT lc.fk_user, ${diaSql(sql`lc.fecha_retiro`)} AS fecha_retiro, lc.fk_nota_contable,
            lc.ibc, lc.incapacidades, lc.vacaciones, lc.pension_empleador, lc.arl, lc.caja,
            lc.prima, lc.cesantias, lc.intereses, lc.prov_prima, lc.prov_cesantias,
            lc.prov_intereses, lc.prov_vacaciones, CONCAT(u.firstname, ' ', u.lastname) AS nombre
          FROM ${t('nomina_liquidacion_contrato')} lc
          INNER JOIN ${t('user')} u ON u.rowid = lc.fk_user
          WHERE lc.anulada = 0 AND lc.fecha_retiro >= ${desde} AND lc.fecha_retiro < ${hasta}
          ORDER BY nombre, lc.rowid`,
    );
  }

  /** Empleados liquidados antes del mes que siguen con nómina en él. */
  async retiradosAntes(
    ej: LegacyEjecutor,
    idsUsuarios: readonly number[],
    inicioMes: string,
  ): Promise<Fila[]> {
    if (idsUsuarios.length === 0) return [];
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.contrato, ej))) return [];
    return this.filas(
      ej,
      sql`SELECT lc.fk_user, ${diaSql(sql`MAX(lc.fecha_retiro)`)} AS fr,
            CONCAT(u.firstname, ' ', u.lastname) AS nombre
          FROM ${t('nomina_liquidacion_contrato')} lc
          INNER JOIN ${t('user')} u ON u.rowid = lc.fk_user
          WHERE lc.anulada = 0 AND lc.fk_user IN (${listaIds(idsUsuarios)})
            AND lc.fecha_retiro < ${inicioMes}
          GROUP BY lc.fk_user, nombre ORDER BY nombre`,
    );
  }

  // ─── Fila guardada e historial ───────────────────────────────────────────

  /** Fila APR del mes (la primera), opcionalmente bloqueada. Todas las del mes quedan bloqueadas. */
  async guardado(
    ej: LegacyEjecutor,
    anio: number,
    mes: number,
    bloquear = false,
  ): Promise<Fila | null> {
    const { desde, hasta } = rangoMes(anio, mes);
    const r = await this.filas(
      ej,
      sql`SELECT * FROM ${t('provisiones_empleador')}
          WHERE fecha >= ${desde} AND fecha < ${hasta}
          ORDER BY rowid ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return r[0] ?? null;
  }

  /** Año y mes de una fila APR por su id. */
  async mesDeProvision(id: number): Promise<{ anio: number; mes: number } | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT YEAR(fecha) AS y, MONTH(fecha) AS m FROM ${t('provisiones_empleador')} WHERE rowid = ${id}`,
    );
    return f && f.y !== null ? { anio: entero(f.y), mes: entero(f.m) } : null;
  }

  /** Meses con fila APR o con nóminas, más recientes primero. */
  async mesesAuditables(): Promise<Array<[number, number]>> {
    const r = await this.filas(
      this.db,
      sql`SELECT y, m FROM (
            SELECT YEAR(fecha) y, MONTH(fecha) m FROM ${t('provisiones_empleador')} WHERE fecha IS NOT NULL
            UNION SELECT YEAR(fechainicio), MONTH(fechainicio) FROM ${t('liquidaciones_totales')}
              WHERE fechainicio IS NOT NULL
          ) x GROUP BY y, m ORDER BY y DESC, m DESC`,
    );
    return r.map((f) => [entero(f.y), entero(f.m)]);
  }

  /** Respaldo del recálculo en llx_provisiones_empleador_hist. */
  async insertarHistorial(
    tx: LegacyEjecutor,
    h: {
      idProvision: number | null;
      ref: string;
      fecha: string;
      antes: string | null;
      despues: string | null;
      origen: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('provisiones_empleador_hist')}
            (fk_provision, ref, fecha, datos_antes, datos_despues, origen, fk_user, datec)
          VALUES (${h.idProvision}, ${h.ref}, ${h.fecha}, ${h.antes}, ${h.despues},
            ${h.origen.slice(0, 20)}, ${h.idUsuario}, ${h.ahora})`,
    );
  }

  /** Crea o actualiza la fila APR con los valores (texto decimal). */
  async guardar(
    tx: LegacyEjecutor,
    idExistente: number | null,
    datos: {
      ref: string;
      fecha: string;
      valores: Record<(typeof COLUMNAS_APR)[number], string>;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    const v = datos.valores;
    if (idExistente !== null) {
      const set = sql.join(
        COLUMNAS_APR.map((k) => sql`${sql.raw(k)} = ${v[k]}`),
        sql`, `,
      );
      await tx.execute(
        sql`UPDATE ${t('provisiones_empleador')} SET ${set}, ref = ${datos.ref},
              fk_user_modif = ${datos.idUsuario}, tms = ${datos.ahora}
            WHERE rowid = ${idExistente}`,
      );
      return;
    }
    await tx.execute(
      sql`INSERT INTO ${t('provisiones_empleador')}
            (ref, fecha, fk_user_creat, tms, ${sql.raw(COLUMNAS_APR.join(', '))})
          VALUES (${datos.ref}, ${datos.fecha}, ${datos.idUsuario}, ${datos.ahora},
            ${sql.join(
              COLUMNAS_APR.map((k) => sql`${v[k]}`),
              sql`, `,
            )})`,
    );
  }

  /** Borra la fila APR (el mes ya no tiene nóminas; queda en el historial). */
  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('provisiones_empleador')} WHERE rowid = ${id}`);
  }

  // ─── Lo contabilizado (auditoría) ────────────────────────────────────────

  /** Cuentas crédito y etiqueta de los conceptos de provisión (c_nomina_config_contable). */
  async cuentasConceptos(codigos: readonly string[]): Promise<Fila[]> {
    return this.filas(
      this.db,
      sql`SELECT DISTINCT c.codigo_concepto, c.label_interfaz, cc.cuenta_credito
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.active = 1 AND c.active = 1 AND cc.cuenta_credito <> ''
            AND c.codigo_concepto IN (${listaTextos(codigos)})`,
    );
  }

  /** Cuentas crédito de las entidades por código (c_nomina_config_contable_ss). */
  async cuentasEntidadesSs(codigos: readonly string[]): Promise<Fila[]> {
    return this.filas(
      this.db,
      sql`SELECT DISTINCT ss.code, ccss.cuenta_credito
          FROM ${t('c_nomina_config_contable_ss')} ccss
          INNER JOIN ${t('c_nomina_configuracion_seguridad_social')} ss ON ss.rowid = ccss.fk_entidad_ss
          WHERE ccss.active = 1 AND ccss.cuenta_credito IS NOT NULL AND ccss.cuenta_credito <> ''
            AND ss.code IN (${listaTextos(codigos)})`,
    );
  }

  /**
   * Créditos de los asientos de nómina de esas liquidaciones en esas cuentas, con la etiqueta
   * exacta o que empieza por `prefijo`. Sin libro contable: 0.
   */
  async sumaCreditos(
    idsLiquidaciones: readonly number[],
    cuentas: readonly string[],
    etiqueta: { exacta: string } | { prefijo: string },
  ): Promise<string> {
    if (idsLiquidaciones.length === 0 || cuentas.length === 0) return '0';
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.libro))) return '0';
    const cond =
      'exacta' in etiqueta
        ? sql`label_operation = ${etiqueta.exacta}`
        : sql`label_operation LIKE ${`${etiqueta.prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`;
    const [f] = await this.filas(
      this.db,
      sql`SELECT COALESCE(SUM(credit), 0) AS t FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = 'nomina' AND piece_num IN (${listaIds(idsLiquidaciones)})
            AND numero_compte IN (${listaTextos([...new Set(cuentas)])}) AND ${cond}`,
    );
    return texto(f?.t) ?? '0';
  }

  /**
   * Aportes del empleador de las notas de liquidación de contrato del mes por entidad: el menor
   * entre el débito al gasto y el crédito a la cuenta por pagar, mismo tercero
   * (aportesContabilizadosLiquidaciones).
   */
  async aportesNotasContrato(anio: number, mes: number): Promise<Fila[]> {
    const tablas = await this.tablas([TABLAS_PROVISIONES.contrato, TABLAS_PROVISIONES.libro]);
    if (tablas.size < 2) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    const entidad = (k: 'afp' | 'caja' | 'arl') =>
      sql`SELECT lc.rowid AS lc, ${k} AS tipo, lc.fk_nota_contable, s.valor AS tercero,
            cfg.cuenta_debito, cfg.cuenta_credito
          FROM ${t('nomina_liquidacion_contrato')} lc
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = lc.fk_user
          INNER JOIN ${t('c_nomina_configuracion_seguridad_social')} s ON s.rowid = ue.${sql.raw(k)}
          INNER JOIN ${t('c_nomina_config_contable_ss')} cfg ON cfg.rowid = (
            SELECT MIN(c2.rowid) FROM ${t('c_nomina_config_contable_ss')} c2
            WHERE c2.active = 1 AND c2.fk_rol = ue.rol_nomina AND c2.fk_entidad_ss = ue.${sql.raw(k)})
          WHERE lc.anulada = 0 AND lc.fk_nota_contable > 0
            AND lc.fecha_retiro >= ${desde} AND lc.fecha_retiro < ${hasta}
            AND s.valor > 0 AND cfg.cuenta_debito <> '' AND cfg.cuenta_credito <> ''`;
    return this.filas(
      this.db,
      sql`SELECT x.tipo,
            LEAST(
              COALESCE((SELECT SUM(b.debit) FROM ${t('integros_accounting_bookkeeping')} b
                WHERE b.doc_type = 'nota_contable' AND b.fk_doc = x.fk_nota_contable
                  AND b.fk_tercero = x.tercero AND b.tipo_tercero = 2
                  AND b.numero_compte = x.cuenta_debito), 0),
              COALESCE((SELECT SUM(b.credit) FROM ${t('integros_accounting_bookkeeping')} b
                WHERE b.doc_type = 'nota_contable' AND b.fk_doc = x.fk_nota_contable
                  AND b.fk_tercero = x.tercero AND b.tipo_tercero = 2
                  AND b.numero_compte = x.cuenta_credito), 0)
            ) AS valor
          FROM (${entidad('afp')} UNION ALL ${entidad('caja')} UNION ALL ${entidad('arl')}) x`,
    );
  }
}
