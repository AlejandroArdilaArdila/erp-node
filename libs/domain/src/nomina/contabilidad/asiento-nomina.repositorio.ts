import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import { type ColumnaDevengo, COLUMNAS_DEVENGO } from './asiento-nomina.js';
import type {
  ConceptoRol,
  CuentasEntidad,
  EntidadEmpleado,
  LibranzaPagada,
  LineaConCuenta,
  MovimientoNomina,
} from './asiento-nomina.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dinero = (v: unknown) => Decimal.desdeValorPhp(v ?? 0);
const DOC_TYPE = 'nomina';
const ANULADO = 20;
const EGRESO_VALIDADO = 10;

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

/** Cabecera de la liquidación (llx_liquidaciones_totales). */
export interface CabeceraNomina {
  id: number;
  ref: string;
  inicio: string;
  fin: string;
  status: number;
}

/** Fila de un empleado en la liquidación, cruda (la consulta principal de procesar). */
export interface FilaNominaContable {
  id: number;
  ref: string;
  idUsuario: number;
  nombre: string;
  idRol: number | null;
  idCentroCosto: number | null;
  pensionado: boolean;
  eps: EntidadEmpleado;
  arl: EntidadEmpleado;
  afp: EntidadEmpleado;
  caja: EntidadEmpleado;
  cesantias: EntidadEmpleado;
  salarioDevengado: Decimal;
  horasExtras: Decimal;
  auxilioTransporte: Decimal;
  bono: Decimal;
  bonoOcasional: Decimal;
  incapacidadEps: Decimal;
  incapacidadArl: Decimal;
  incapacidad100: Decimal;
  /** Días 1-2 de la incapacidad común a cargo de la empresa (sueldo_incapacidad_empresa). */
  incapacidadEmpresa: Decimal;
  /** Devengos de llx_devengos_nomina (la última fila de la liquidación), por columna. */
  devengos: Partial<Record<ColumnaDevengo, Decimal>>;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  retencionIca: Decimal;
  totalDeducido: Decimal;
  totalNeto: Decimal;
  aporteArl: Decimal;
  anticipos: Decimal;
  sancionPublica: Decimal;
  sancionPrivada: Decimal;
  valorVacacionesPeriodo: Decimal;
  valorLicenciaPeriodo: Decimal;
  valorPrimaPeriodo: Decimal;
  interesesCesantias: Decimal;
}

/** Advertencia de pasivo laboral con saldo a nombre de un tercero (advertenciasPasivosLaborales). */
export interface SaldoPasivoTercero {
  idUsuario: number;
  empleado: string;
  cuenta: string;
  tercero: string;
  saldo: Decimal;
}

type ClaveEntidad = 'eps' | 'arl' | 'afp' | 'caja' | 'ces';

/**
 * Lecturas y escrituras de la contabilización de una liquidación de nómina (NominaContable::procesar,
 * createAsientosContables2 de integros con doc_type 'nomina' y _validarContabilizarNomina). Todo
 * corre dentro de la transacción de quien valida.
 */
@Injectable()
export class AsientoNominaRepositorio {
  /** La cabecera, bloqueada para que dos validaciones de la misma liquidación no se crucen. */
  async cabecera(ej: LegacyEjecutor, id: number): Promise<CabeceraNomina | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid, ref, CAST(DATE(fechainicio) AS CHAR) AS inicio,
            CAST(DATE(fechafin) AS CHAR) AS fin, status
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      ref: texto(f.ref) ?? '',
      inicio: texto(f.inicio) ?? '',
      fin: texto(f.fin) ?? '',
      status: entero(f.status),
    };
  }

  /** Roles activos (c_nomina_roles). */
  async roles(ej: LegacyEjecutor): Promise<Map<number, string>> {
    const r = await filas(
      ej,
      sql`SELECT rowid, descripcion FROM ${t('c_nomina_roles')} WHERE active = 1`,
    );
    return new Map(r.map((f) => [entero(f.rowid), texto(f.descripcion) ?? '']));
  }

  /** Cuentas de cada concepto por rol (c_nomina_config_contable activos). */
  async conceptosPorRol(ej: LegacyEjecutor): Promise<Map<number, Map<string, ConceptoRol>>> {
    const r = await filas(
      ej,
      sql`SELECT cc.fk_rol, c.codigo_concepto, cc.cuenta_debito, cc.cuenta_credito,
            cc.cuenta_debito_100, cc.cuenta_credito_100, c.label_interfaz, c.tipo_naturaleza
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.active = 1 AND c.active = 1
          ORDER BY cc.rowid`,
    );
    const out = new Map<number, Map<string, ConceptoRol>>();
    for (const f of r) {
      const rol = entero(f.fk_rol);
      if (!out.has(rol)) out.set(rol, new Map());
      out.get(rol)?.set(texto(f.codigo_concepto) ?? '', {
        debito: texto(f.cuenta_debito),
        credito: texto(f.cuenta_credito),
        debito100: texto(f.cuenta_debito_100),
        credito100: texto(f.cuenta_credito_100),
        label: texto(f.label_interfaz) ?? '',
        tipo: texto(f.tipo_naturaleza) ?? '',
      });
    }
    return out;
  }

  /** Cuentas de cada entidad de seguridad social por rol (c_nomina_config_contable_ss). */
  async entidadesPorRol(ej: LegacyEjecutor): Promise<Map<number, Map<number, CuentasEntidad>>> {
    const r = await filas(
      ej,
      sql`SELECT ccss.fk_rol, ccss.fk_entidad_ss, ccss.cuenta_debito, ccss.cuenta_credito
          FROM ${t('c_nomina_config_contable_ss')} ccss
          INNER JOIN ${t('c_nomina_configuracion_seguridad_social')} ss ON ss.rowid = ccss.fk_entidad_ss
          WHERE ccss.active = 1 AND ss.code IN ('EPS', 'ARL', 'AFP', 'CAJA')
          ORDER BY ccss.rowid`,
    );
    const out = new Map<number, Map<number, CuentasEntidad>>();
    for (const f of r) {
      const rol = entero(f.fk_rol);
      if (!out.has(rol)) out.set(rol, new Map());
      out.get(rol)?.set(entero(f.fk_entidad_ss), {
        debito: texto(f.cuenta_debito),
        credito: texto(f.cuenta_credito),
      });
    }
    return out;
  }

  /** Plan de cuentas: código → nombre. */
  async cuentas(ej: LegacyEjecutor): Promise<Map<string, string>> {
    const r = await filas(ej, sql`SELECT codigo, nombre FROM ${t('cuentas_contables')}`);
    return new Map(r.map((f) => [texto(f.codigo) ?? '', texto(f.nombre) ?? '']));
  }

  /**
   * Filas de los empleados con sus entidades y terceros. Corrige Dolibarr: no toma las filas
   * eliminadas de la liquidación (status 3), que procesar contabilizaba igual.
   */
  async filas(ej: LegacyEjecutor, id: number): Promise<FilaNominaContable[]> {
    const ss = t('c_nomina_configuracion_seguridad_social');
    const r = await filas(
      ej,
      sql`SELECT nl.rowid, nl.ref, nl.fk_user, u.firstname, u.lastname,
            nl.salario_devengado, nl.auxilio_transporte, nl.bono, nl.bono_ocasional,
            COALESCE(nl.horas_extras_diurnas, 0) + COALESCE(nl.horas_extras_nocturnas, 0)
              + COALESCE(nl.horas_extras_festivas, 0) + COALESCE(nl.horas_extras_festivas_nocturnas, 0)
              + COALESCE(nl.horas_nocturnas, 0) + COALESCE(nl.horas_festivas, 0)
              + COALESCE(nl.horas_festivas_nocturnas, 0) AS horas_extras,
            nl.sueldo_incapacidad_eps, nl.sueldo_incapacidad_arl, nl.sueldo_incapacidad_100,
            nl.sueldo_incapacidad_empresa, nl.salud, nl.pension, nl.fondo_solidaridad, nl.retencion, nl.retencion_ica,
            nl.total_deducido, nl.total_neto, nl.arl, nl.valor_vacaciones_periodo,
            nl.valor_licencia_periodo, nl.valor_prima_periodo, nl.intereses_cesantias,
            dn.anticipos, dn.sancion_publica, dn.sancion_privada,
            dv.auxilios_s AS dev_auxilios_s, dv.auxilios_ns AS dev_auxilios_ns,
            dv.dotacion AS dev_dotacion, dv.apoyo_sostenimiento AS dev_apoyo_sostenimiento,
            dv.teletrabajo AS dev_teletrabajo, dv.bonificacion AS dev_bonificacion,
            dv.indemnizacion AS dev_indemnizacion, dv.reintegro AS dev_reintegro,
            dv.viaticos AS dev_viaticos, dv.viaticos_ns AS dev_viaticos_ns,
            dv.anticipos AS dev_anticipos,
            ue.rol_nomina, ue.fk_centro_costo, ue.pensionado,
            ue.eps AS id_eps, s_eps.rowid AS t_eps, eps.descripcion AS d_eps, eps.code AS c_eps,
            ue.arl AS id_arl, s_arl.rowid AS t_arl, arl.descripcion AS d_arl, arl.code AS c_arl,
            ue.afp AS id_afp, s_afp.rowid AS t_afp, afp.descripcion AS d_afp, afp.code AS c_afp,
            ue.caja AS id_caja, s_caja.rowid AS t_caja, caja.descripcion AS d_caja, caja.code AS c_caja,
            ue.cesantias AS id_ces, s_ces.rowid AS t_ces, ces.descripcion AS d_ces, ces.code AS c_ces
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('user')} u ON u.rowid = nl.fk_user
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('deducciones_nomina')} dn ON dn.fk_nomina = nl.rowid
          LEFT JOIN ${t('devengos_nomina')} dv ON dv.rowid = (
            SELECT MAX(dv2.rowid) FROM ${t('devengos_nomina')} dv2 WHERE dv2.fk_nomina = nl.rowid)
          LEFT JOIN ${ss} arl ON arl.rowid = ue.arl
          LEFT JOIN ${ss} eps ON eps.rowid = ue.eps
          LEFT JOIN ${ss} caja ON caja.rowid = ue.caja
          LEFT JOIN ${ss} afp ON afp.rowid = ue.afp
          LEFT JOIN ${ss} ces ON ces.rowid = ue.cesantias
          LEFT JOIN ${t('societe')} s_eps ON s_eps.rowid = eps.valor
          LEFT JOIN ${t('societe')} s_arl ON s_arl.rowid = arl.valor
          LEFT JOIN ${t('societe')} s_caja ON s_caja.rowid = caja.valor
          LEFT JOIN ${t('societe')} s_afp ON s_afp.rowid = afp.valor
          LEFT JOIN ${t('societe')} s_ces ON s_ces.rowid = ces.valor
          WHERE nl.fk_liquidaciones_totales = ${id} AND nl.status <> 3
          ORDER BY nl.rowid`,
    );
    return r.map((f) => {
      const entidad = (k: ClaveEntidad): EntidadEmpleado => ({
        idConfig: enteroONulo(f[`id_${k}`]) || null,
        idTercero: enteroONulo(f[`t_${k}`]) || null,
        nombre: texto(f[`d_${k}`]),
        code: texto(f[`c_${k}`]),
      });
      const pensionado = texto(f.pensionado);
      return {
        id: entero(f.rowid),
        ref: texto(f.ref) ?? '',
        idUsuario: entero(f.fk_user),
        nombre: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`,
        idRol: enteroONulo(f.rol_nomina) || null,
        idCentroCosto: enteroONulo(f.fk_centro_costo) || null,
        // !empty($obj->pensionado)
        pensionado: pensionado !== null && pensionado !== '' && pensionado !== '0',
        eps: entidad('eps'),
        arl: entidad('arl'),
        afp: entidad('afp'),
        caja: entidad('caja'),
        cesantias: entidad('ces'),
        salarioDevengado: dinero(f.salario_devengado),
        horasExtras: dinero(f.horas_extras),
        auxilioTransporte: dinero(f.auxilio_transporte),
        bono: dinero(f.bono),
        bonoOcasional: dinero(f.bono_ocasional),
        incapacidadEps: dinero(f.sueldo_incapacidad_eps),
        incapacidadArl: dinero(f.sueldo_incapacidad_arl),
        incapacidad100: dinero(f.sueldo_incapacidad_100),
        incapacidadEmpresa: dinero(f.sueldo_incapacidad_empresa),
        devengos: Object.fromEntries(COLUMNAS_DEVENGO.map((c) => [c, dinero(f[`dev_${c}`])])),
        salud: dinero(f.salud),
        pension: dinero(f.pension),
        fondoSolidaridad: dinero(f.fondo_solidaridad),
        retencion: dinero(f.retencion),
        retencionIca: dinero(f.retencion_ica),
        totalDeducido: dinero(f.total_deducido),
        totalNeto: dinero(f.total_neto),
        aporteArl: dinero(f.arl),
        anticipos: dinero(f.anticipos),
        sancionPublica: dinero(f.sancion_publica),
        sancionPrivada: dinero(f.sancion_privada),
        valorVacacionesPeriodo: dinero(f.valor_vacaciones_periodo),
        valorLicenciaPeriodo: dinero(f.valor_licencia_periodo),
        valorPrimaPeriodo: dinero(f.valor_prima_periodo),
        interesesCesantias: dinero(f.intereses_cesantias),
      };
    });
  }

  /**
   * Deducciones con cuenta contable propia de cada fila: recurrentes (cuenta del catálogo) y
   * ocasionales (cuenta elegida en el liquidador), en ese orden.
   */
  async deduccionesConCuenta(
    ej: LegacyEjecutor,
    idsFilas: readonly number[],
  ): Promise<Map<number, LineaConCuenta[]>> {
    const out = new Map<number, LineaConCuenta[]>();
    if (idsFilas.length === 0) return out;
    const ids = sql.join(
      idsFilas.map((i) => sql`${i}`),
      sql`, `,
    );
    const agregar = (fila: number, l: LineaConCuenta) => {
      const lista = out.get(fila);
      if (lista) lista.push(l);
      else out.set(fila, [l]);
    };
    for (const f of await filas(
      ej,
      sql`SELECT d.fk_liquidacion AS fila, c.label, c.cuenta_contable AS cuenta, d.valor
          FROM ${t('deducciones')} d
          INNER JOIN ${t('c_deducciones_recurrentes')} c ON c.rowid = d.fk_c_deducciones_recurrentes
          WHERE d.fk_liquidacion IN (${ids}) AND d.valor > 0
            AND c.cuenta_contable IS NOT NULL AND c.cuenta_contable <> ''
          ORDER BY d.rowid`,
    )) {
      agregar(entero(f.fila), {
        label: `Deducción: ${texto(f.label) ?? ''}`,
        cuenta: texto(f.cuenta) ?? '',
        valor: dinero(f.valor),
      });
    }
    for (const f of await filas(
      ej,
      sql`SELECT fk_nomina AS fila, concepto, cuenta_contable AS cuenta, valor
          FROM ${t('nomina_liquidacion_conceptos')}
          WHERE fk_nomina IN (${ids}) AND tipo = 'deduccion' AND valor > 0
            AND cuenta_contable IS NOT NULL AND cuenta_contable <> ''
          ORDER BY rowid`,
    )) {
      agregar(entero(f.fila), {
        label: `Deducción ocasional: ${texto(f.concepto) ?? ''}`,
        cuenta: texto(f.cuenta) ?? '',
        valor: dinero(f.valor),
      });
    }
    return out;
  }

  /** Lo que realmente se descontó de cada libranza en cada fila (llx_libranzas_pagos). */
  async libranzas(
    ej: LegacyEjecutor,
    idsFilas: readonly number[],
  ): Promise<Map<number, LibranzaPagada[]>> {
    const out = new Map<number, LibranzaPagada[]>();
    if (idsFilas.length === 0) return out;
    for (const f of await filas(
      ej,
      sql`SELECT lp.fk_nomina AS fila, lp.fk_libranza, l.fk_tercero, l.descripcion,
            SUM(lp.value) AS valor
          FROM ${t('libranzas_pagos')} lp
          LEFT JOIN ${t('libranzas')} l ON l.rowid = lp.fk_libranza
          WHERE lp.fk_nomina IN (${sql.join(
            idsFilas.map((i) => sql`${i}`),
            sql`, `,
          )})
          GROUP BY lp.fk_nomina, lp.fk_libranza, l.fk_tercero, l.descripcion
          HAVING SUM(lp.value) > 0
          ORDER BY lp.fk_nomina, lp.fk_libranza`,
    )) {
      const descripcion = texto(f.descripcion);
      const l: LibranzaPagada = {
        label: `Libranza${descripcion ? `: ${descripcion}` : ` #${entero(f.fk_libranza)}`}`,
        idTercero: entero(f.fk_tercero) || null,
        valor: dinero(f.valor),
      };
      const fila = entero(f.fila);
      const lista = out.get(fila);
      if (lista) lista.push(l);
      else out.set(fila, [l]);
    }
    return out;
  }

  /** Bonos con cuenta propia de cada fila: la del liquidador o, si no, la del catálogo. */
  async bonosConCuenta(
    ej: LegacyEjecutor,
    idsFilas: readonly number[],
  ): Promise<Map<number, LineaConCuenta[]>> {
    const out = new Map<number, LineaConCuenta[]>();
    if (idsFilas.length === 0) return out;
    for (const f of await filas(
      ej,
      sql`SELECT t.fk_nomina AS fila, t.concepto, t.valor, t.fk_concepto,
            COALESCE(NULLIF(t.cuenta_contable, ''), c.cuenta_contable) AS cuenta
          FROM ${t('nomina_liquidacion_conceptos')} t
          LEFT JOIN ${t('c_bonos_recurrentes')} c ON c.rowid = t.fk_concepto
          WHERE t.fk_nomina IN (${sql.join(
            idsFilas.map((i) => sql`${i}`),
            sql`, `,
          )}) AND t.tipo = 'bono' AND t.valor > 0
          ORDER BY t.rowid`,
    )) {
      const cuenta = texto(f.cuenta);
      if (cuenta === null || cuenta === '') continue;
      const l: LineaConCuenta = {
        label: `${entero(f.fk_concepto) ? 'Bono: ' : 'Bono ocasional: '}${texto(f.concepto) ?? ''}`,
        cuenta,
        valor: dinero(f.valor),
      };
      const fila = entero(f.fila);
      const lista = out.get(fila);
      if (lista) lista.push(l);
      else out.set(fila, [l]);
    }
    return out;
  }

  private async tablaExiste(ej: LegacyEjecutor, nombre: string): Promise<boolean> {
    const r = await filas(
      ej,
      sql`SELECT 1 FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${PREFIJO_LEGADO + nombre}`,
    );
    return r.length > 0;
  }

  /**
   * Vacaciones que cada fila pagó y que además tienen anticipo vigente con egreso validado
   * (cruceConAnticipo): VAC-00000 por fila.
   */
  async vacacionesDobles(
    ej: LegacyEjecutor,
    idsFilas: readonly number[],
  ): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (idsFilas.length === 0 || !(await this.tablaExiste(ej, 'nomina_vacaciones_pagos'))) {
      return out;
    }
    for (const f of await filas(
      ej,
      sql`SELECT DISTINCT n.fk_nomina_liquidador AS fila, n.fk_vacacion
          FROM ${t('nomina_vacaciones_pagos')} n
          INNER JOIN ${t('nomina_vacaciones_pagos')} a ON a.fk_vacacion = n.fk_vacacion
            AND a.origen = 'anticipo' AND a.estado = 1
          INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = a.fk_egreso
            AND COALESCE(ce.estado, 0) = ${EGRESO_VALIDADO}
          WHERE n.origen = 'nomina' AND n.estado = 1 AND n.fk_nomina_liquidador IN (${sql.join(
            idsFilas.map((i) => sql`${i}`),
            sql`, `,
          )})
          ORDER BY n.fk_vacacion`,
    )) {
      const ref = `VAC-${String(entero(f.fk_vacacion)).padStart(5, '0')}`;
      const fila = entero(f.fila);
      const lista = out.get(fila);
      if (lista) lista.push(ref);
      else out.set(fila, [ref]);
    }
    return out;
  }

  /**
   * Saldo de una cuenta de provisión a nombre del empleado (créditos − débitos), sin notas contables
   * ni egresos anulados, al peso (saldoProvision). Se lee después de borrar el asiento anterior de la
   * liquidación, así que ya no la cuenta a ella misma.
   */
  async saldoProvision(ej: LegacyEjecutor, cuenta: string, idUsuario: number): Promise<number> {
    const [o] = await filas(
      ej,
      sql`SELECT COALESCE(SUM(b.credit) - SUM(b.debit), 0) AS total
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('integros_notas_contables')} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc
          WHERE b.numero_compte = ${cuenta} AND b.fk_tercero = ${idUsuario} AND b.tipo_tercero = 3
            AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> ${ANULADO})
            AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> ${ANULADO})`,
    );
    return Number(dinero(o?.total).redondear(0).toString());
  }

  /**
   * _primaSinLiquidarAlValidar: empleados con derecho a prima (sin aprendices, contratos 106 y 109)
   * y cuántos la tienen liquidada en Crear Primas o pagada con anticipo vigente.
   */
  async primaDelSemestre(
    ej: LegacyEjecutor,
    id: number,
    anio: number,
    semestre: number,
  ): Promise<{ empleados: number; conPrima: number }> {
    const anticipos = (await this.tablaExiste(ej, 'nomina_prima_anticipos'))
      ? sql`OR EXISTS (SELECT 1 FROM ${t('nomina_prima_anticipos')} a
            INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = a.fk_egreso
              AND ce.estado = ${EGRESO_VALIDADO}
            WHERE a.fk_user = nl.fk_user AND a.anio = ${anio} AND a.semestre = ${semestre})`
      : sql``;
    const [o] = await filas(
      ej,
      sql`SELECT COUNT(DISTINCT nl.fk_user) AS empleados,
            COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM ${t('prima')} pr
              WHERE pr.fk_user = nl.fk_user AND YEAR(pr.fecha) = ${anio}
                AND pr.semestre = ${semestre}) ${anticipos} THEN nl.fk_user END) AS con_prima
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = nl.fk_user
          WHERE nl.fk_liquidaciones_totales = ${id} AND nl.status <> 3
            AND COALESCE(ue.tipo_contrato, 0) NOT IN (106, 109)`,
    );
    return { empleados: entero(o?.empleados), conPrima: entero(o?.con_prima) };
  }

  /** Fechas del asiento que ya tiene la liquidación (validarAsientoActualAbierto). */
  async fechasAsiento(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<Array<{ fecha: string; ref: string }>> {
    const r = await filas(
      ej,
      sql`SELECT DISTINCT CAST(doc_date AS CHAR) AS doc_date, doc_ref
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE} AND piece_num = ${id}`,
    );
    return r.map((f) => ({
      fecha: (texto(f.doc_date) ?? '').slice(0, 10),
      ref: texto(f.doc_ref) ?? '',
    }));
  }

  /** eliminarMovimientoAnterior. */
  async borrarAsiento(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE} AND piece_num = ${id}`,
    );
  }

  /**
   * setAsientosContables con doc_type 'nomina': una fila por movimiento con valor, piece_num y
   * fk_doc la liquidación, doc_ref la fila del empleado, tercero la entidad (tipo 2) o el empleado
   * (tipo 3), diario AC.
   */
  async insertarAsiento(
    ej: LegacyEjecutor,
    id: number,
    movimientos: readonly MovimientoNomina[],
    c: { fecha: string; fechaDocumento: string; idUsuario: number },
  ): Promise<void> {
    const conValor = movimientos.filter((m) => m.valor.mayorQue(Decimal.CERO));
    if (conValor.length === 0) return;
    const valor = (m: MovimientoNomina) => m.valor.toString();
    await ej.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      VALUES ${sql.join(
        conValor.map(
          (
            m,
          ) => sql`(1, ${id}, ${c.fecha}, ${DOC_TYPE}, ${m.ref || null}, ${id}, NULL, NULL, 0, NULL,
            NULL, ${m.idTercero ? 2 : 3}, ${m.idTercero ?? m.idUsuario ?? 0}, '0', 'N/A', NULL,
            ${m.cuenta.trim() !== '' ? m.cuenta : '000000'}, ${m.nombreCuenta || 'SIN CUENTA'},
            ${m.label || 'Nómina'}, 0, ${m.naturaleza === 'D' ? valor(m) : '0'},
            ${m.naturaleza === 'D' ? '0' : valor(m)}, NULL, ${m.naturaleza}, CURRENT_TIMESTAMP,
            ${c.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${c.idUsuario}, 'AC',
            'Diario de compras - compras y devoluciones', ${m.idCentroCosto || null}, ${c.fechaDocumento})`,
        ),
        sql`, `,
      )}`);
  }

  /** Estado de la liquidación y de sus filas (sin revivir las eliminadas, status 3). */
  async cambiarEstado(ej: LegacyEjecutor, id: number, status: 1 | 2): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('liquidaciones_totales')} SET status = ${status} WHERE rowid = ${id}`,
    );
    await ej.execute(
      sql`UPDATE ${t('nomina_liquidador')} SET status = ${status}
          WHERE fk_liquidaciones_totales = ${id} AND status <> 3`,
    );
  }

  /** Egresos válidos (ni borrador ni anulados) ya registrados a las filas de la liquidación. */
  async egresosValidos(ej: LegacyEjecutor, id: number): Promise<number> {
    const [o] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = nl.fk_egreso
          WHERE nl.fk_liquidaciones_totales = ${id} AND nl.fk_egreso IS NOT NULL
            AND ce.estado > 0 AND ce.estado <> ${ANULADO}`,
    );
    return entero(o?.n);
  }

  /**
   * Egresos a entidades y notas de cierre de diferencias del mes en Provisiones que no están
   * anulados (pagosActivosMes). Las notas solo existen con las columnas de ajustes (fk_nota).
   */
  async pagosEntidadesMes(ej: LegacyEjecutor, anio: number, mes: number): Promise<number> {
    if (!(await this.tablaExiste(ej, 'nomina_provisiones_pagos'))) return 0;
    const [c] = await filas(
      ej,
      sql`SELECT 1 FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ${`${PREFIJO_LEGADO}nomina_provisiones_pagos`}
            AND column_name = 'fk_nota'`,
    );
    const aj = c !== undefined;
    const [o] = await filas(
      ej,
      aj
        ? sql`SELECT COUNT(DISTINCT pp.fk_egreso, COALESCE(pp.fk_nota, 0)) AS n
            FROM ${t('nomina_provisiones_pagos')} pp
            LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON pp.fk_egreso > 0 AND ce.rowid = pp.fk_egreso
            LEFT JOIN ${t('integros_notas_contables')} nc ON pp.fk_nota > 0 AND nc.rowid = pp.fk_nota
            WHERE pp.anio = ${anio} AND pp.mes = ${mes}
              AND ((ce.rowid IS NOT NULL AND COALESCE(ce.estado, 0) <> ${ANULADO})
                OR (nc.rowid IS NOT NULL AND COALESCE(nc.estado, 0) <> ${ANULADO}))`
        : sql`SELECT COUNT(DISTINCT pp.fk_egreso) AS n
            FROM ${t('nomina_provisiones_pagos')} pp
            INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = pp.fk_egreso
            WHERE pp.anio = ${anio} AND pp.mes = ${mes} AND COALESCE(ce.estado, 0) <> ${ANULADO}`,
    );
    return entero(o?.n);
  }

  /** Empleados y neto de la liquidación para el historial. */
  async resumen(ej: LegacyEjecutor, id: number): Promise<{ empleados: number; neto: string }> {
    const [o] = await filas(
      ej,
      sql`SELECT COUNT(*) AS n, COALESCE(SUM(total_neto), 0) AS neto
          FROM ${t('nomina_liquidador')}
          WHERE fk_liquidaciones_totales = ${id} AND status <> 3`,
    );
    return { empleados: entero(o?.n), neto: texto(o?.neto) ?? '0' };
  }

  /** Líneas, débitos y créditos del asiento de la liquidación (resumen de la simulación). */
  async totalesLibro(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ lineas: number; debito: string; credito: string }> {
    const [o] = await filas(
      ej,
      sql`SELECT COUNT(*) AS lineas, COALESCE(SUM(debit), 0) AS debito, COALESCE(SUM(credit), 0) AS credito
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE} AND piece_num = ${id}`,
    );
    return {
      lineas: entero(o?.lineas),
      debito: texto(o?.debito) ?? '0',
      credito: texto(o?.credito) ?? '0',
    };
  }

  /**
   * advertenciasPasivosLaborales, parte 1: cuentas de pasivo (crédito que empieza por 2) de los
   * conceptos de prestaciones y salarios por pagar, por rol.
   */
  async cuentasPasivo(
    ej: LegacyEjecutor,
  ): Promise<Array<{ rol: number; concepto: string; cuenta: string }>> {
    const r = await filas(
      ej,
      sql`SELECT cc.fk_rol, c.codigo_concepto, cc.cuenta_credito
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.active = 1 AND c.active = 1 AND cc.cuenta_credito LIKE '2%'
            AND c.codigo_concepto IN ('cesantias', 'intereses_cesantias', 'prima', 'vacaciones', 'salarios_por_pagar')`,
    );
    return r.map((f) => ({
      rol: entero(f.fk_rol),
      concepto: texto(f.codigo_concepto) ?? '',
      cuenta: texto(f.cuenta_credito) ?? '',
    }));
  }

  /** Empleados de la liquidación con rol, cédula y fondo de cesantías (tercero). */
  async empleadosPasivos(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<
    Array<{ idUsuario: number; nombre: string; rol: number; cedula: string; fondo: number }>
  > {
    const r = await filas(
      ej,
      sql`SELECT DISTINCT nl.fk_user, CONCAT(u.firstname, ' ', u.lastname) AS nombre,
            ue.rol_nomina, ue.cedula, s_ces.rowid AS fondo
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('user')} u ON u.rowid = nl.fk_user
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = nl.fk_user
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ces ON ces.rowid = ue.cesantias
          LEFT JOIN ${t('societe')} s_ces ON s_ces.rowid = ces.valor
          WHERE nl.fk_liquidaciones_totales = ${id} AND nl.status <> 3`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      nombre: texto(f.nombre) ?? '',
      rol: entero(f.rol_nomina),
      cedula: texto(f.cedula) ?? '',
      fondo: entero(f.fondo),
    }));
  }

  /**
   * Saldos de esas cuentas a nombre de un tercero (tipo 2): el que tiene la cédula del empleado o
   * su fondo de cesantías.
   */
  async saldosTercero(
    ej: LegacyEjecutor,
    cuentas: readonly string[],
    filtro: { cedula: string } | { idTercero: number },
  ): Promise<Array<{ cuenta: string; tercero: string; saldo: Decimal }>> {
    if (cuentas.length === 0) return [];
    const tercero =
      'cedula' in filtro
        ? sql`INNER JOIN ${t('societe')} s ON s.rowid = b.fk_tercero
            AND SUBSTRING_INDEX(REPLACE(REPLACE(TRIM(s.siren), '.', ''), ' ', ''), '-', 1) = ${filtro.cedula}`
        : sql`INNER JOIN ${t('societe')} s ON s.rowid = b.fk_tercero`;
    const condicion = 'idTercero' in filtro ? sql`AND b.fk_tercero = ${filtro.idTercero}` : sql``;
    const r = await filas(
      ej,
      sql`SELECT b.numero_compte, s.nom, SUM(b.credit) - SUM(b.debit) AS saldo
          FROM ${t('integros_accounting_bookkeeping')} b
          ${tercero}
          LEFT JOIN ${t('integros_notas_contables')} nc ON b.doc_type = 'nota_contable' AND nc.rowid = b.fk_doc
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON b.doc_type = 'certificado_egreso' AND ce.rowid = b.fk_doc
          WHERE b.tipo_tercero = 2 ${condicion}
            AND b.numero_compte IN (${sql.join(
              cuentas.map((c) => sql`${c}`),
              sql`, `,
            )})
            AND (b.doc_type <> 'nota_contable' OR COALESCE(nc.estado, 0) <> ${ANULADO})
            AND (b.doc_type <> 'certificado_egreso' OR COALESCE(ce.estado, 0) <> ${ANULADO})
          GROUP BY b.numero_compte, s.nom
          HAVING ABS(SUM(b.credit) - SUM(b.debit)) >= 1`,
    );
    return r.map((f) => ({
      cuenta: texto(f.numero_compte) ?? '',
      tercero: texto(f.nom) ?? '',
      saldo: dinero(f.saldo),
    }));
  }
}
