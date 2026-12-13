import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Estado "validado" de un comprobante de egreso de integros. */
export const EGRESO_VIGENTE = 10;

/** Anticipo de vacaciones vigente (egreso validado) con su nota de causación. */
export interface AnticipoVigente {
  idEgreso: number;
  idNota: number | null;
  refEgreso: string | null;
}

/** Cesantía bloqueada para pagarla al fondo o anular su pago. */
export interface CesantiaParaPago {
  id: number;
  idUsuario: number;
  nombre: string;
  fecha: string | null;
  anio: number;
  valor: string;
  idEgreso: number;
  estadoEgreso: number | null;
  refEgreso: string | null;
  /** Fondo de cesantías del empleado (descripción) y su tercero (societe). */
  fondo: string | null;
  idFondo: number;
}

/** Prima de "Crear Primas" (llx_prima) bloqueada para pagarla con egreso. */
export interface PrimaParaPago {
  id: number;
  idUsuario: number;
  nombre: string;
  anio: number;
  semestre: number;
  /** valor_prima (entero en la tabla). */
  valor: string;
  idEgreso: number;
  estadoEgreso: number | null;
  refEgreso: string | null;
}

/** Cuentas de un concepto en la contabilidad del rol del empleado, con su centro de costos. */
export interface CuentasConceptoEmpleado {
  debito: string;
  credito: string;
  centroCostos: number | null;
}

/** Valores del anticipo que se guardan en llx_nomina_vacaciones_pagos. */
export interface PagoVacacionAnticipo {
  idUsuarioCrea: number;
  idVacacion: number;
  idUsuario: number;
  idEgreso: number;
  idNota: number | null;
  fecha: string;
  desde: string;
  hasta: string;
  dias: number;
  valor: string;
  provisionUsada: string;
  gasto: string;
  salud: string;
  pension: string;
  fondoSolidaridad: string;
  retencion: string;
  neto: string;
  aportePensionEmpresa: string;
  aporteCaja: string;
  diasDescanso: number;
  valorDescanso: string;
}

/**
 * SQL del orquestador de pagos de nómina: bloqueo de las filas origen, egresos vigentes y vínculos
 * (fk_egreso, fk_nota) en las tablas que ya existen en Dolibarr. Nunca cambia el esquema.
 */
@Injectable()
export class PagosNominaRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Comunes ─────────────────────────────────────────────────────────────────────────────────

  /**
   * ¿Las líneas libres del egreso tienen tercero propio (fk_soc, tipo_tercero)? Las agregó un
   * reinicio de integros (ContabilidadPagos::egresoLineaTieneTercero).
   */
  async lineasEgresoConTercero(ej: LegacyEjecutor = this.db): Promise<boolean> {
    return this.base.columnaExiste('integros_comprobantes_egresos_movimientos', 'tipo_tercero', ej);
  }

  /** Nombre del empleado, su rol de nómina y el nombre del rol (nominaErrorCuentaRol). */
  async empleadoRol(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<{ nombre: string; rol: number | null; nombreRol: string | null } | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre,
                 ue.rol_nomina, r.descripcion AS rol
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = ue.rol_nomina
          WHERE u.rowid = ${idUsuario} LIMIT 1`,
    );
    if (!f) return null;
    return {
      nombre: texto(f.nombre) ?? '',
      rol: enteroONulo(f.rol_nomina) || null,
      nombreRol: texto(f.rol),
    };
  }

  /**
   * Cuentas de un concepto de nómina en la contabilidad del rol del empleado, con su centro de
   * costos (getCuentaYCentroCostosPorConceptoRol de api_cesantias).
   */
  async cuentasConceptoEmpleado(
    ej: LegacyEjecutor,
    idUsuario: number,
    codigo: string,
  ): Promise<CuentasConceptoEmpleado | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT cc.cuenta_credito, cc.cuenta_debito, ue.fk_centro_costo
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          INNER JOIN ${t('user_extrafields')} ue ON ue.rol_nomina = cc.fk_rol
          WHERE ue.fk_object = ${idUsuario} AND c.codigo_concepto = ${codigo}
            AND cc.active = 1 AND c.active = 1
          LIMIT 1`,
    );
    if (!f) return null;
    return {
      debito: (texto(f.cuenta_debito) ?? '').trim(),
      credito: (texto(f.cuenta_credito) ?? '').trim(),
      centroCostos: enteroONulo(f.fk_centro_costo) || null,
    };
  }

  // ── Anticipo de vacaciones ──────────────────────────────────────────────────────────────────

  /** Anticipo vigente de la vacación (anticiposVigentes): pago 'anticipo' con egreso validado. */
  async anticipoVigente(ej: LegacyEjecutor, idVacacion: number): Promise<AnticipoVigente | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT p.fk_egreso, p.fk_nota, ce.ref
          FROM ${t('nomina_vacaciones_pagos')} p
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = p.fk_egreso
          WHERE p.origen = 'anticipo' AND p.estado = 1 AND COALESCE(ce.estado, 0) = ${EGRESO_VIGENTE}
            AND p.fk_vacacion = ${idVacacion}
          ORDER BY p.rowid DESC LIMIT 1`,
    );
    if (!f) return null;
    return {
      idEgreso: entero(f.fk_egreso),
      idNota: enteroONulo(f.fk_nota) || null,
      refEgreso: texto(f.ref),
    };
  }

  /** Ref de un egreso (para los mensajes). */
  async refEgreso(ej: LegacyEjecutor, idEgreso: number): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ref FROM ${t('integros_comprobantes_egresos')} WHERE rowid = ${idEgreso}`,
    );
    return texto(f?.ref);
  }

  /**
   * Nómina validada del empleado cuyo período cruza la vacación y que descontó días de vacaciones
   * (nominaValidadaSolapada con soloConVacaciones); '' si no hay.
   */
  async nominaValidadaConVacaciones(
    ej: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<string> {
    const [f] = await this.filas(
      ej,
      sql`SELECT lt.ref FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.fk_user = ${idUsuario} AND lt.status = 2 AND nl.status <> 3
            AND nl.periodo_inicio <= ${hasta} AND nl.periodo_fin >= ${desde}
            AND (COALESCE(nl.dias_vacaciones, 0) > 0 OR COALESCE(nl.dias_vacaciones_cal, 0) > 0)
          ORDER BY nl.periodo_inicio LIMIT 1`,
    );
    return texto(f?.ref) ?? '';
  }

  /** La vacación queda con su egreso (vacaciones.fk_egreso). */
  async vincularVacacion(tx: LegacyEjecutor, idVacacion: number, idEgreso: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('vacaciones')} SET fk_egreso = ${idEgreso} WHERE rowid = ${idVacacion}`,
    );
  }

  /** Registro del pago anticipado (nomina_vacaciones_pagos, origen 'anticipo'). */
  async registrarPagoVacacion(tx: LegacyEjecutor, p: PagoVacacionAnticipo): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('nomina_vacaciones_pagos')}
            (fk_user_creat, fk_vacacion, fk_user, origen, fk_egreso, fecha_pago, desde, hasta, dias, valor,
             provision_usada, gasto, salud, pension, fondo_solidaridad, retencion, neto,
             aporte_pension_empresa, aporte_caja, dias_descanso, valor_descanso, fk_nota)
          VALUES (${p.idUsuarioCrea}, ${p.idVacacion}, ${p.idUsuario}, 'anticipo', ${p.idEgreso}, ${p.fecha},
             ${p.desde}, ${p.hasta}, ${p.dias}, ${p.valor}, ${p.provisionUsada}, ${p.gasto}, ${p.salud},
             ${p.pension}, ${p.fondoSolidaridad}, ${p.retencion}, ${p.neto}, ${p.aportePensionEmpresa},
             ${p.aporteCaja}, ${p.diasDescanso}, ${p.valorDescanso}, ${p.idNota})`,
    );
  }

  // ── Cesantías al fondo ──────────────────────────────────────────────────────────────────────

  /** La cesantía, bloqueada (FOR UPDATE), con su egreso y el fondo del empleado. */
  async cesantiaParaPago(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<CesantiaParaPago | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT c.rowid, c.fk_user, ${diaSql(sql`c.fecha`)} AS fecha, YEAR(c.fecha) AS anio,
                 CAST(c.valor_cesantias AS CHAR) AS valor, COALESCE(c.fk_egreso, 0) AS fk_egreso,
                 ce.estado AS egreso_estado, ce.ref AS ref_egreso,
                 TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre,
                 ncss.descripcion AS fondo, s.rowid AS id_fondo
          FROM ${t('cesantias')} c
          INNER JOIN ${t('user')} u ON u.rowid = c.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ncss ON ncss.rowid = ue.cesantias
          LEFT JOIN ${t('societe')} s ON s.rowid = ncss.valor
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = c.fk_egreso
          WHERE c.rowid = ${id} AND u.entity IN (0, ${entidad})
          FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      nombre: texto(f.nombre) ?? '',
      fecha: texto(f.fecha),
      anio: entero(f.anio),
      valor: texto(f.valor) ?? '0',
      idEgreso: entero(f.fk_egreso),
      estadoEgreso: enteroONulo(f.egreso_estado),
      refEgreso: texto(f.ref_egreso),
      fondo: texto(f.fondo),
      idFondo: entero(f.id_fondo),
    };
  }

  /**
   * Saldo de la cuenta de pasivo de cesantías del empleado hasta la fecha de corte (créditos −
   * débitos, tercero empleado), sin notas ni egresos anulados.
   */
  async saldoPasivoCesantias(
    tx: LegacyEjecutor,
    cuenta: string,
    idUsuario: number,
    corte: string,
  ): Promise<string> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COALESCE(SUM(b.credit) - SUM(b.debit), 0) AS total
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('integros_notas_contables')} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc
          WHERE b.numero_compte = ${cuenta} AND b.fk_tercero = ${idUsuario} AND b.tipo_tercero = 3
            AND b.doc_date <= ${corte}
            AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> 20)
            AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> 20)`,
    );
    return texto(f?.total) ?? '0';
  }

  /** La cesantía queda con su egreso (cesantias.fk_egreso). */
  async vincularCesantia(tx: LegacyEjecutor, id: number, idEgreso: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('cesantias')} SET fk_egreso = ${idEgreso} WHERE rowid = ${id}`);
  }
  // ── Prima creada en "Crear Primas" ──────────────────────────────────────────────────────────

  /** La prima, bloqueada (FOR UPDATE), con el estado de su egreso. Solo de la empresa del actor. */
  async primaParaPago(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<PrimaParaPago | null> {
    const egresos = await this.base.tablaExiste('integros_comprobantes_egresos', tx);
    const [f] = await this.filas(
      tx,
      sql`SELECT p.rowid, p.fk_user, YEAR(p.fecha) AS anio, p.semestre,
                 CAST(COALESCE(p.valor_prima, 0) AS CHAR) AS valor, COALESCE(p.fk_egreso, 0) AS fk_egreso,
                 ${egresos ? sql`ce.estado AS egreso_estado, ce.ref AS ref_egreso` : sql`NULL AS egreso_estado, NULL AS ref_egreso`},
                 TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre
          FROM ${t('prima')} p
          INNER JOIN ${t('user')} u ON u.rowid = p.fk_user
          ${egresos ? sql`LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = p.fk_egreso` : sql``}
          WHERE p.rowid = ${id} AND u.entity IN (0, ${entidad})
          FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      nombre: texto(f.nombre) ?? '',
      anio: entero(f.anio),
      semestre: entero(f.semestre),
      valor: texto(f.valor) ?? '0',
      idEgreso: entero(f.fk_egreso),
      estadoEgreso: enteroONulo(f.egreso_estado),
      refEgreso: texto(f.ref_egreso),
    };
  }

  /**
   * Nóminas del semestre (también en borrador; no las anuladas, status 3) que ya incluyen la prima
   * del empleado (valor_prima_periodo > 0): en ellas se paga.
   */
  async nominasConPrima(
    tx: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<number> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${idUsuario} AND status <> 3 AND valor_prima_periodo > 0
            AND periodo_inicio BETWEEN ${desde} AND ${`${hasta} 23:59:59`}`,
    );
    return entero(f?.n);
  }

  /**
   * Saldo de una cuenta de provisión del empleado (créditos − débitos, tercero empleado), sin notas
   * ni egresos anulados (el motor borra el asiento de un egreso anulado; la nota anulada queda).
   */
  async saldoProvisionEmpleado(
    tx: LegacyEjecutor,
    cuenta: string,
    idUsuario: number,
  ): Promise<string> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COALESCE(SUM(b.credit) - SUM(b.debit), 0) AS total
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('integros_notas_contables')} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc
          WHERE b.numero_compte = ${cuenta} AND b.fk_tercero = ${idUsuario} AND b.tipo_tercero = 3
            AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> 20)
            AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> 20)`,
    );
    return texto(f?.total) ?? '0';
  }

  /** La prima queda con su egreso y su nota de causación (prima.fk_egreso, fk_nota si existe). */
  async vincularPrima(
    tx: LegacyEjecutor,
    id: number,
    idEgreso: number,
    idNota: number | null,
  ): Promise<void> {
    const conNota = await this.base.columnaExiste('prima', 'fk_nota', tx);
    await tx.execute(
      conNota
        ? sql`UPDATE ${t('prima')} SET fk_egreso = ${idEgreso}, fk_nota = ${idNota} WHERE rowid = ${id}`
        : sql`UPDATE ${t('prima')} SET fk_egreso = ${idEgreso} WHERE rowid = ${id}`,
    );
  }
}
