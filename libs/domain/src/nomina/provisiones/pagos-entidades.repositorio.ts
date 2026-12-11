import { LEGACY_DB, type LegacyDb, type LegacyEjecutor } from '@erp/database';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql, listaIds, listaTextos } from '../comun/sql.js';
import { entero, texto } from '../comun/valores.js';
import { Fila, rangoMes, t, TABLAS_PROVISIONES } from './provisiones.sql.js';

/**
 * Pago a las entidades de seguridad social y parafiscales: lo causado y lo pagado en la
 * contabilidad de integros (libro, notas y egresos), terceros y cuentas, y el registro de cada pago
 * (llx_nomina_provisiones_pagos).
 */
@Injectable()
export class PagosEntidadesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  tablas(nombres: readonly string[], ej: LegacyEjecutor = this.db): Promise<Set<string>> {
    return this.base.tablasExistentes(nombres, ej);
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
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
