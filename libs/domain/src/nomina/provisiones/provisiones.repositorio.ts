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
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds, listaTextos } from '../comun/sql.js';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
export type Fila = Record<string, unknown>;

/** Columnas de la grilla del listado de provisiones (listProvisiones). */
export const CAMPOS_PROVISIONES = {
  lpe_ref: { sql: 'lpe.ref', tipo: 'texto' },
  lpe_fecha: { sql: 'lpe.fecha', tipo: 'fecha' },
  lpe_rowid: { sql: 'lpe.rowid', tipo: 'numero' },
  lpe_pension: { sql: 'lpe.pension', tipo: 'numero' },
  lpe_riesgos_laborales: { sql: 'lpe.riesgos_laborales', tipo: 'numero' },
  lpe_total_neto: { sql: 'lpe.total_neto', tipo: 'numero' },
  lpe_provision_vacaciones: { sql: 'lpe.provision_vacaciones', tipo: 'numero' },
  lpe_sena: { sql: 'lpe.sena', tipo: 'numero' },
  lpe_icbf: { sql: 'lpe.icbf', tipo: 'numero' },
  lpe_salud: { sql: 'lpe.salud', tipo: 'numero' },
  lpe_caja_compensacion: { sql: 'lpe.caja_compensacion', tipo: 'numero' },
  lpe_prima_servicios: { sql: 'lpe.prima_servicios', tipo: 'numero' },
  lpe_cesantias: { sql: 'lpe.cesantias', tipo: 'numero' },
  lpe_interes_cesantias: { sql: 'lpe.interes_cesantias', tipo: 'numero' },
  lpe_total: { sql: 'lpe.total', tipo: 'numero' },
  lpe_tms: { sql: 'lpe.tms', tipo: 'fecha' },
  lpe_fk_user_creat: { sql: 'lpe.fk_user_creat', tipo: 'numero' },
  lpe_fk_user_modif: { sql: 'lpe.fk_user_modif', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoProvisiones = keyof typeof CAMPOS_PROVISIONES;

/** Conceptos que se guardan en la fila APR (mismo orden que el PHP). */
const COLUMNAS_APR = [
  'cesantias',
  'interes_cesantias',
  'prima_servicios',
  'provision_vacaciones',
  'pension',
  'caja_compensacion',
  'riesgos_laborales',
  'salud',
  'sena',
  'icbf',
  'total',
  'total_neto',
] as const;

/** Tablas opcionales (módulo sin reinicializar o sin contabilidad de integros). */
export const TABLAS_PROVISIONES = {
  hist: 'provisiones_empleador_hist',
  contrato: 'nomina_liquidacion_contrato',
  pagosVacaciones: 'nomina_vacaciones_pagos',
  pagosEntidades: 'nomina_provisiones_pagos',
  libro: 'integros_accounting_bookkeeping',
  notas: 'integros_notas_contables',
  egresos: 'integros_comprobantes_egresos',
} as const;

/** Primer día del mes y del mes siguiente (AAAA-MM-DD). */
export function rangoMes(anio: number, mes: number): { desde: string; hasta: string } {
  const sig = mes === 12 ? [anio + 1, 1] : [anio, mes + 1];
  const f = (a: number, m: number) =>
    `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  return { desde: f(anio, mes), hasta: f(sig[0], sig[1]) };
}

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

  // ─── Pago a entidades (solo lectura) ─────────────────────────────────────

  /** Cuentas crédito del concepto libranzas y de los conceptos / entidades de cesantías. */
  async cuentasLibranzasYCesantias(): Promise<{ libranzas: string[]; cesantias: string[] }> {
    const lib = await this.filas(
      this.db,
      sql`SELECT DISTINCT cc.cuenta_credito AS cuenta
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.active = 1 AND c.active = 1 AND c.codigo_concepto = 'libranzas'
            AND cc.cuenta_credito IS NOT NULL AND cc.cuenta_credito <> ''`,
    );
    const ces = await this.filas(
      this.db,
      sql`SELECT DISTINCT cuenta FROM (
            SELECT ccss.cuenta_credito AS cuenta FROM ${t('c_nomina_config_contable_ss')} ccss
            INNER JOIN ${t('c_nomina_configuracion_seguridad_social')} ss ON ss.rowid = ccss.fk_entidad_ss
            WHERE ccss.active = 1 AND ss.code = 'CESANTIAS'
            UNION
            SELECT cc.cuenta_credito FROM ${t('c_nomina_config_contable')} cc
            INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
            WHERE cc.active = 1
              AND c.codigo_concepto IN ('cesantias', 'intereses_cesantias', 'cesantias_consolidadas')
          ) x WHERE cuenta IS NOT NULL AND cuenta <> ''`,
    );
    return {
      libranzas: lib.map((f) => texto(f.cuenta) ?? ''),
      cesantias: ces.map((f) => texto(f.cuenta) ?? ''),
    };
  }

  /** Tipo de cada tercero según la configuración de entidades. */
  async tiposPorTercero(): Promise<Fila[]> {
    return this.filas(
      this.db,
      sql`SELECT valor, code FROM ${t('c_nomina_configuracion_seguridad_social')}
          WHERE code IN ('EPS', 'AFP', 'ARL', 'CAJA') AND valor > 0 ORDER BY rowid`,
    );
  }

  /**
   * Líneas causadas del mes (créditos − débitos) en esas cuentas: nóminas validadas que inician
   * en el mes + notas de las liquidaciones de contrato (no anuladas) con retiro en el mes.
   */
  async causado(anio: number, mes: number, cuentas: readonly string[]): Promise<Fila[]> {
    if (cuentas.length === 0) return [];
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.libro))) return [];
    const { desde, hasta } = rangoMes(anio, mes);
    const liqs = await this.filas(
      this.db,
      sql`SELECT rowid FROM ${t('liquidaciones_totales')}
          WHERE status = 2 AND fechainicio >= ${desde} AND fechainicio < ${hasta}`,
    );
    const partes: SQL[] = [];
    if (liqs.length > 0) {
      partes.push(
        sql`(b.doc_type = 'nomina' AND b.piece_num IN (${listaIds(liqs.map((f) => entero(f.rowid)))}))`,
      );
    }
    const tablas = await this.tablas([TABLAS_PROVISIONES.contrato, TABLAS_PROVISIONES.notas]);
    if (tablas.size === 2) {
      const notas = await this.filas(
        this.db,
        sql`SELECT lc.fk_nota_contable FROM ${t('nomina_liquidacion_contrato')} lc
            INNER JOIN ${t('integros_notas_contables')} nc ON nc.rowid = lc.fk_nota_contable
            WHERE lc.anulada = 0 AND lc.fk_nota_contable > 0 AND COALESCE(nc.estado, 0) <> 20
              AND lc.fecha_retiro >= ${desde} AND lc.fecha_retiro < ${hasta}`,
      );
      if (notas.length > 0) {
        partes.push(
          sql`(b.doc_type = 'nota_contable' AND b.fk_doc IN (${listaIds(notas.map((f) => entero(f.fk_nota_contable)))}))`,
        );
      }
    }
    if (partes.length === 0) return [];
    return this.filas(
      this.db,
      sql`SELECT b.fk_tercero, b.numero_compte, b.fk_centro_costos,
            SUM(b.credit) - SUM(b.debit) AS valor
          FROM ${t('integros_accounting_bookkeeping')} b
          WHERE (${sql.join(partes, sql` OR `)})
            AND b.numero_compte IN (${listaTextos(cuentas)}) AND b.tipo_tercero = 2 AND b.fk_tercero > 0
          GROUP BY b.fk_tercero, b.numero_compte, b.fk_centro_costos
          ORDER BY b.fk_tercero, b.numero_compte, b.fk_centro_costos`,
    );
  }

  /**
   * Si llx_nomina_provisiones_pagos ya tiene las columnas de ajustes (concepto, fk_nota, observacion;
   * Dolibarr e8e951d): sin ellas los pagos siguen como antes y las opciones nuevas quedan apagadas.
   */
  async conAjustes(ej: LegacyEjecutor = this.db): Promise<boolean> {
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.pagosEntidades, ej))) return false;
    return this.base.columnaExiste(TABLAS_PROVISIONES.pagosEntidades, 'fk_nota', ej);
  }

  /** Egreso y nota de cada fila de pagos (la nota solo existe con las columnas de ajustes). */
  private joinDocumentos(conAjustes: boolean): SQL {
    return sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON pp.fk_egreso > 0 AND ce.rowid = pp.fk_egreso
      ${conAjustes ? sql`LEFT JOIN ${t('integros_notas_contables')} nc ON pp.fk_nota > 0 AND nc.rowid = pp.fk_nota` : sql``}`;
  }

  /** Fila vigente: su egreso o su nota existe y no está anulado. */
  private condicionActivo(conAjustes: boolean): SQL {
    const eg = sql`(ce.rowid IS NOT NULL AND COALESCE(ce.estado, 0) <> 20)`;
    return conAjustes
      ? sql`(${eg} OR (nc.rowid IS NOT NULL AND COALESCE(nc.estado, 0) <> 20))`
      : eg;
  }

  /** Solo lo que se imputa a la cuenta por pagar (PAGO, CORRECCION y CIERRE). */
  private condicionPagado(conAjustes: boolean): SQL {
    return conAjustes
      ? sql`AND COALESCE(pp.concepto, 'PAGO') IN ('PAGO', 'CORRECCION', 'CIERRE')`
      : sql``;
  }

  /**
   * Lo pagado del mes por línea (pagadoLineas): filas PAGO, CORRECCION y CIERRE cuyo egreso o nota
   * no está anulado; [] sin la tabla de pagos.
   */
  async pagado(anio: number, mes: number, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const tablas = await this.tablas(
      [TABLAS_PROVISIONES.pagosEntidades, TABLAS_PROVISIONES.egresos],
      ej,
    );
    if (tablas.size < 2) return [];
    const aj = await this.conAjustes(ej);
    return this.filas(
      ej,
      sql`SELECT pp.fk_soc, pp.cuenta, pp.fk_centro_costos, SUM(pp.valor) AS valor
          FROM ${t('nomina_provisiones_pagos')} pp
          ${this.joinDocumentos(aj)}
          WHERE pp.anio = ${anio} AND pp.mes = ${mes} AND ${this.condicionActivo(aj)}
            ${this.condicionPagado(aj)}
          GROUP BY pp.fk_soc, pp.cuenta, pp.fk_centro_costos`,
    );
  }

  /** Nombre y NIT de los terceros. */
  async terceros(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.filas(
      this.db,
      sql`SELECT rowid, nom, siren FROM ${t('societe')} WHERE rowid IN (${listaIds(ids)})`,
    );
  }

  /** Meses con nóminas validadas, liquidaciones de contrato o pagos registrados. */
  async mesesConMovimiento(anio: number | null): Promise<Array<[number, number]>> {
    const partes: SQL[] = [
      sql`SELECT fechainicio AS f FROM ${t('liquidaciones_totales')} WHERE status = 2`,
    ];
    const tablas = await this.tablas([
      TABLAS_PROVISIONES.contrato,
      TABLAS_PROVISIONES.pagosEntidades,
    ]);
    if (tablas.has(TABLAS_PROVISIONES.contrato)) {
      partes.push(
        sql`SELECT fecha_retiro FROM ${t('nomina_liquidacion_contrato')} WHERE anulada = 0 AND fk_nota_contable > 0`,
      );
    }
    if (tablas.has(TABLAS_PROVISIONES.pagosEntidades)) {
      partes.push(
        sql`SELECT STR_TO_DATE(CONCAT(anio, '-', mes, '-01'), '%Y-%m-%d') FROM ${t('nomina_provisiones_pagos')}`,
      );
    }
    const r = await this.filas(
      this.db,
      sql`SELECT DISTINCT YEAR(f) AS y, MONTH(f) AS m FROM (${sql.join(partes, sql` UNION ALL `)}) x
          WHERE f IS NOT NULL ${anio ? sql`AND YEAR(f) = ${anio}` : sql``}
          ORDER BY y DESC, m DESC`,
    );
    return r.map((f) => [entero(f.y), entero(f.m)]);
  }

  /**
   * Lo pagado a una entidad (todos los meses: un pago puede imputar una corrección a otro mes), leído
   * en la transacción del pago o del cierre para ver si otro entró mientras tanto. No hace falta FOR
   * UPDATE: el pago corre bajo el candado de los egresos y el cierre bajo el de las notas, que ponen
   * en fila los pagos, los cierres y las anulaciones de la entidad.
   */
  async pagadoEntidad(tx: LegacyEjecutor, idTercero: number): Promise<Fila[]> {
    const aj = await this.conAjustes(tx);
    return this.filas(
      tx,
      sql`SELECT pp.anio, pp.mes, pp.cuenta, pp.fk_centro_costos, SUM(pp.valor) AS valor
          FROM ${t('nomina_provisiones_pagos')} pp
          ${this.joinDocumentos(aj)}
          WHERE pp.fk_soc = ${idTercero} AND ${this.condicionActivo(aj)} ${this.condicionPagado(aj)}
          GROUP BY pp.anio, pp.mes, pp.cuenta, pp.fk_centro_costos`,
    );
  }

  /**
   * Una fila de llx_nomina_provisiones_pagos (insertarFila): sin las columnas de ajustes solo se
   * registran pagos.
   */
  async registrarPagoEntidad(
    tx: LegacyEjecutor,
    p: {
      anio: number;
      mes: number;
      idTercero: number;
      tipo: string;
      cuenta: string;
      centroCostos: number | null;
      valor: string;
      idEgreso: number;
      idUsuario: number;
      ahora: string;
      concepto?: string;
      idNota?: number;
      observacion?: string | null;
    },
    conAjustes: boolean,
  ): Promise<void> {
    const cc = p.centroCostos && p.centroCostos > 0 ? p.centroCostos : null;
    if (!conAjustes) {
      await tx.execute(
        sql`INSERT INTO ${t('nomina_provisiones_pagos')} (entity, anio, mes, fk_soc, tipo, cuenta,
              fk_centro_costos, valor, fk_egreso, fk_user_creat, datec)
            VALUES (1, ${p.anio}, ${p.mes}, ${p.idTercero}, ${p.tipo}, ${p.cuenta}, ${cc}, ${p.valor},
              ${p.idEgreso}, ${p.idUsuario}, ${p.ahora})`,
      );
      return;
    }
    const obs = p.observacion ? [...p.observacion].slice(0, 255).join('') : null;
    await tx.execute(
      sql`INSERT INTO ${t('nomina_provisiones_pagos')} (entity, anio, mes, fk_soc, tipo, cuenta,
            fk_centro_costos, valor, fk_egreso, fk_user_creat, datec, concepto, fk_nota, observacion)
          VALUES (1, ${p.anio}, ${p.mes}, ${p.idTercero}, ${p.tipo}, ${p.cuenta}, ${cc}, ${p.valor},
            ${p.idEgreso}, ${p.idUsuario}, ${p.ahora}, ${p.concepto ?? 'PAGO'},
            ${p.idNota && p.idNota > 0 ? p.idNota : null}, ${obs})`,
    );
  }

  /** El pago a entidad de un egreso: su estado y ref (null si el egreso no es de Provisiones). */
  async pagoDeEgreso(idEgreso: number): Promise<{ estado: number; ref: string } | null> {
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.pagosEntidades))) return null;
    const [f] = await this.filas(
      this.db,
      sql`SELECT ce.estado, ce.ref FROM ${t('nomina_provisiones_pagos')} pp
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = pp.fk_egreso
          WHERE pp.fk_egreso = ${idEgreso} AND pp.fk_egreso > 0 LIMIT 1`,
    );
    return f ? { estado: entero(f.estado), ref: texto(f.ref) ?? '' } : null;
  }

  /** El cierre de diferencia de una nota: su estado y ref (null si la nota no es de Provisiones). */
  async cierreDeNota(idNota: number): Promise<{ estado: number; ref: string } | null> {
    if (!(await this.conAjustes())) return null;
    const [f] = await this.filas(
      this.db,
      sql`SELECT nc.estado, nc.ref FROM ${t('nomina_provisiones_pagos')} pp
          INNER JOIN ${t('integros_notas_contables')} nc ON nc.rowid = pp.fk_nota
          WHERE pp.fk_nota = ${idNota} LIMIT 1`,
    );
    return f ? { estado: entero(f.estado), ref: texto(f.ref) ?? '' } : null;
  }

  /**
   * Egresos y notas de cierre registrados del mes (pagosMes): valor = lo del documento imputado a
   * este mes (pago + ajustes); conceptos = "CONCEPTO:valor|…" para el detalle de los ajustes.
   */
  async pagosMes(anio: number, mes: number): Promise<Fila[]> {
    if (!(await this.base.tablaExiste(TABLAS_PROVISIONES.pagosEntidades))) return [];
    const aj = await this.conAjustes();
    return this.filas(
      this.db,
      sql`SELECT pp.fk_egreso, ${aj ? sql`COALESCE(pp.fk_nota, 0)` : sql`0`} AS fk_nota,
            COALESCE(MAX(ce.ref), ${aj ? sql`MAX(nc.ref)` : sql`NULL`}) AS ref,
            ${diaSql(sql`COALESCE(MAX(ce.fecha_recibido), ${aj ? sql`MAX(nc.fecha_recibido)` : sql`NULL`})`)} AS fecha,
            COALESCE(MAX(ce.estado), ${aj ? sql`MAX(nc.estado)` : sql`NULL`}, 0) AS estado,
            pp.fk_soc, s.nom, pp.tipo, SUM(pp.valor) AS valor, MIN(pp.datec) AS datec,
            MAX(ba.label) AS banco,
            ${aj ? sql`GROUP_CONCAT(CONCAT(COALESCE(pp.concepto, 'PAGO'), ':', pp.valor) SEPARATOR '|')` : sql`''`} AS conceptos,
            ${aj ? sql`MAX(pp.observacion)` : sql`NULL`} AS observacion
          FROM ${t('nomina_provisiones_pagos')} pp
          ${this.joinDocumentos(aj)}
          LEFT JOIN ${t('societe')} s ON s.rowid = pp.fk_soc
          LEFT JOIN ${t('integros_comprobantes_egresos_metodos_pago')} mp ON pp.fk_egreso > 0 AND mp.fk_egreso = pp.fk_egreso
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
          WHERE pp.anio = ${anio} AND pp.mes = ${mes}
          GROUP BY pp.fk_egreso, ${aj ? sql`pp.fk_nota, ` : sql``}pp.fk_soc, s.nom, pp.tipo
          ORDER BY MIN(pp.datec) DESC, pp.fk_egreso DESC`,
    );
  }

  /** Nombre de una cuenta activa del plan de cuentas (null si no existe). */
  async nombreCuenta(cuenta: string, ej: LegacyEjecutor = this.db): Promise<string | null> {
    if (cuenta === '') return null;
    const [f] = await this.filas(
      ej,
      sql`SELECT nombre FROM ${t('cuentas_contables')} WHERE codigo = ${cuenta} AND estado = 1 LIMIT 1`,
    );
    return f ? (texto(f.nombre) ?? '') : null;
  }

  /** Cuentas activas del plan de cuentas por código (prefijo) o nombre, máximo 40. */
  async buscarCuentas(filtro: string): Promise<Fila[]> {
    const f = filtro.trim();
    return this.filas(
      this.db,
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')} WHERE estado = 1
          ${f !== '' ? sql`AND (codigo LIKE ${`${f}%`} OR nombre LIKE ${`%${f}%`})` : sql``}
          ORDER BY codigo LIMIT 40`,
    );
  }

  /** Entidad (rowid del diccionario de seguridad social) → tercero. */
  async tercerosDeEntidades(ids: readonly number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.filas(
      this.db,
      sql`SELECT rowid, valor FROM ${t('c_nomina_configuracion_seguridad_social')} WHERE rowid IN (${listaIds(ids)})`,
    );
  }

  /** Cuentas de banco abiertas de la entidad. */
  async bancos(entidad: number): Promise<Fila[]> {
    return this.filas(
      this.db,
      sql`SELECT rowid, label FROM ${t('bank_account')}
          WHERE clos = 0 AND entity = ${entidad} ORDER BY label`,
    );
  }

  /** Referencias de las nóminas del mes sin validar (aún no tienen asiento). */
  async borradoresMes(anio: number, mes: number): Promise<string[]> {
    const { desde, hasta } = rangoMes(anio, mes);
    const r = await this.filas(
      this.db,
      sql`SELECT ref FROM ${t('liquidaciones_totales')}
          WHERE status = 1 AND fechainicio >= ${desde} AND fechainicio < ${hasta}
          ORDER BY fechainicio, rowid`,
    );
    return r.map((f) => texto(f.ref) ?? '');
  }
}
