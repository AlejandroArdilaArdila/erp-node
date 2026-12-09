import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const ANULADO = 20;
const VALIDADO = 10;

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

/** La fila de un empleado en una liquidación, con lo que necesita su egreso. */
export interface FilaParaPagar {
  id: number;
  idUsuario: number;
  nombre: string;
  /** ref de la fila del empleado (LIQ…). */
  refFila: string;
  idLiquidacion: number;
  refLiquidacion: string;
  estadoLiquidacion: number;
  status: number;
  neto: string;
  inicio: string | null;
  fin: string | null;
  primaPeriodo: string;
  vacacionesPeriodo: string;
  licenciaPeriodo: string;
  idEgreso: number | null;
  estadoEgreso: number | null;
}

/** Lecturas y escrituras del egreso de nómina (registrarEgresoNomina y anularEgresosNomina). */
@Injectable()
export class EgresosNominaRepositorio {
  async fila(ej: LegacyEjecutor, idFila: number): Promise<FilaParaPagar | null> {
    const [f] = await filas(
      ej,
      sql`SELECT nl.rowid, nl.ref AS ref_fila, nl.fk_user, CONCAT(u.firstname, ' ', u.lastname) AS nombre,
            nl.fk_liquidaciones_totales, lt.ref AS ref_liq, lt.status AS estado_liq, nl.status,
            nl.total_neto, CAST(nl.periodo_inicio AS CHAR) AS inicio, CAST(nl.periodo_fin AS CHAR) AS fin,
            COALESCE(nl.valor_prima_periodo, 0) AS prima, COALESCE(nl.valor_vacaciones_periodo, 0) AS vac,
            COALESCE(nl.valor_licencia_periodo, 0) AS lic, nl.fk_egreso, ce.estado AS estado_egreso
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          LEFT JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = nl.fk_egreso
          WHERE nl.rowid = ${idFila} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      nombre: (texto(f.nombre) ?? '').trim(),
      refFila: texto(f.ref_fila) ?? '',
      idLiquidacion: entero(f.fk_liquidaciones_totales),
      refLiquidacion: texto(f.ref_liq) ?? '',
      estadoLiquidacion: entero(f.estado_liq),
      status: entero(f.status),
      neto: texto(f.total_neto) ?? '0',
      inicio: texto(f.inicio),
      fin: texto(f.fin),
      primaPeriodo: texto(f.prima) ?? '0',
      vacacionesPeriodo: texto(f.vac) ?? '0',
      licenciaPeriodo: texto(f.lic) ?? '0',
      idEgreso: entero(f.fk_egreso) || null,
      estadoEgreso:
        f.estado_egreso === null || f.estado_egreso === undefined ? null : entero(f.estado_egreso),
    };
  }

  /** Cuenta crédito de "salarios por pagar" del rol del empleado y su centro de costo. */
  async cuentaSalarios(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<{ cuenta: string | null; idCentroCosto: number | null }> {
    const [f] = await filas(
      ej,
      sql`SELECT cc.cuenta_credito, ue.fk_centro_costo
          FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          INNER JOIN ${t('user_extrafields')} ue ON ue.rol_nomina = cc.fk_rol
          WHERE ue.fk_object = ${idUsuario} AND c.codigo_concepto = 'salarios_por_pagar'
            AND cc.active = 1 AND c.active = 1
          LIMIT 1`,
    );
    return {
      cuenta: texto(f?.cuenta_credito) || null,
      idCentroCosto: entero(f?.fk_centro_costo) || null,
    };
  }

  /** Nombre y rol del empleado para el mensaje de cuenta faltante (nominaErrorCuentaRol). */
  async rolEmpleado(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<{ nombre: string; idRol: number | null; rol: string | null }> {
    const [f] = await filas(
      ej,
      sql`SELECT CONCAT(u.firstname, ' ', u.lastname) AS nombre, ue.rol_nomina, r.descripcion AS rol
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = ue.rol_nomina
          WHERE u.rowid = ${idUsuario} LIMIT 1`,
    );
    return {
      nombre: (texto(f?.nombre) ?? '').trim(),
      idRol: entero(f?.rol_nomina) || null,
      rol: texto(f?.rol),
    };
  }

  async vincularEgreso(ej: LegacyEjecutor, idFila: number, idEgreso: number | null): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('nomina_liquidador')} SET fk_egreso = ${idEgreso} WHERE rowid = ${idFila}`,
    );
  }

  /** La prima del semestre de la fila queda pagada con este egreso (o vuelve a pendiente). */
  async vincularPrima(
    ej: LegacyEjecutor,
    d: {
      idUsuario: number;
      anio: number;
      semestre: number;
      idEgreso: number | null;
      antes: number | null;
    },
  ): Promise<void> {
    await ej.execute(sql`UPDATE ${t('prima')} SET fk_egreso = ${d.idEgreso}
      WHERE fk_user = ${d.idUsuario} AND YEAR(fecha) = ${d.anio} AND semestre = ${d.semestre}
        AND ${d.antes === null ? sql`(fk_egreso IS NULL OR fk_egreso = 0)` : sql`fk_egreso = ${d.antes}`}`);
  }

  /** Filas de la liquidación con egreso activo (ni borrador anulado ni anulado). */
  async filasConEgreso(
    ej: LegacyEjecutor,
    idLiquidacion: number,
  ): Promise<Array<{ id: number; idEgreso: number }>> {
    return (
      await filas(
        ej,
        sql`SELECT nl.rowid, nl.fk_egreso
            FROM ${t('nomina_liquidador')} nl
            INNER JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = nl.fk_egreso
            WHERE nl.fk_liquidaciones_totales = ${idLiquidacion} AND nl.fk_egreso IS NOT NULL
              AND ce.estado <> ${ANULADO}
            ORDER BY nl.rowid`,
      )
    ).map((f) => ({ id: entero(f.rowid), idEgreso: entero(f.fk_egreso) }));
  }

  /** Cuentas bancarias abiertas de la entidad (de donde sale el pago). */
  async bancos(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Array<{ id: number; nombre: string }>> {
    return (
      await filas(
        ej,
        sql`SELECT rowid, label FROM ${t('bank_account')}
            WHERE clos = 0 AND entity = ${entidad} ORDER BY label`,
      )
    ).map((f) => ({ id: entero(f.rowid), nombre: texto(f.label) ?? '' }));
  }

  static readonly VALIDADO = VALIDADO;
}
