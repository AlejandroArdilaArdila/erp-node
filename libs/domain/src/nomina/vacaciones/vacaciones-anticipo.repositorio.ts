import { type LegacyEjecutor } from '@erp/database';
import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import { Fila, socDe, t } from './vacaciones.sql.js';
import { CuentasContables, EmpleadoAnticipoFila } from './vacaciones.tipos.js';

/**
 * Anticipo de vacaciones: nómina validada que se cruza, datos del empleado, cuentas contables y
 * saldo de la provisión.
 */
@Injectable()
export class VacacionesAnticipoRepositorio {
  constructor(private readonly base: BaseNominaRepositorio) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Anticipo ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Referencia de una nómina validada del empleado cuyo período cruza las fechas
   * (nominaValidadaSolapada); '' si no hay.
   */
  async nominaValidadaSolapada(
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
          ORDER BY nl.periodo_inicio LIMIT 1`,
    );
    return texto(f?.ref) ?? '';
  }

  /** Datos del empleado para el anticipo (salario, contrato, pensionado, rol y entidades). */
  async empleadoAnticipo(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<EmpleadoAnticipoFila | null> {
    const ss = (alias: string) => sql.raw(alias);
    const [f] = await this.filas(
      ej,
      sql`SELECT u.salary, ue.tipo_contrato, ue.pensionado, ue.pensionado_descuenta_salud,
                 ue.rol_nomina, ue.eps, ue.afp, ue.caja, ue.fk_centro_costo,
                 LOWER(COALESCE(tc.descripcion, '')) AS tipo_contrato_d,
                 eps.descripcion AS eps_d, eps.valor AS eps_soc, afp.descripcion AS afp_d,
                 afp.valor AS afp_soc, caja.descripcion AS caja_d, caja.valor AS caja_soc
          FROM ${t('user')} u
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('tc')} ON tc.rowid = ue.tipo_contrato
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('eps')} ON eps.rowid = ue.eps
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('afp')} ON afp.rowid = ue.afp
          LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ${ss('caja')} ON caja.rowid = ue.caja
          WHERE u.rowid = ${idUsuario}`,
    );
    if (!f) return null;
    return {
      salario: texto(f.salary) ?? '0',
      tipoContrato: enteroONulo(f.tipo_contrato),
      tipoContratoTexto: texto(f.tipo_contrato_d) ?? '',
      pensionado: entero(f.pensionado) !== 0,
      pensionadoDescuentaSalud: entero(f.pensionado_descuenta_salud) !== 0,
      rol: enteroONulo(f.rol_nomina) || null,
      eps: { id: enteroONulo(f.eps) || null, nombre: texto(f.eps_d), soc: socDe(f.eps_soc) },
      afp: { id: enteroONulo(f.afp) || null, nombre: texto(f.afp_d), soc: socDe(f.afp_soc) },
      caja: { id: enteroONulo(f.caja) || null, nombre: texto(f.caja_d), soc: socDe(f.caja_soc) },
      centroCostos: enteroONulo(f.fk_centro_costo) || null,
    };
  }

  /** Cuentas de un concepto de nómina en la contabilidad del rol (c_nomina_config_contable). */
  async cuentasConcepto(
    ej: LegacyEjecutor,
    rol: number,
    codigo: string,
  ): Promise<CuentasContables | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT cc.cuenta_debito, cc.cuenta_credito FROM ${t('c_nomina_config_contable')} cc
          INNER JOIN ${t('c_nomina_conceptos')} c ON c.rowid = cc.fk_concepto
          WHERE cc.fk_rol = ${rol} AND c.codigo_concepto = ${codigo}
            AND cc.active = 1 AND c.active = 1 LIMIT 1`,
    );
    return f
      ? { debito: texto(f.cuenta_debito) || null, credito: texto(f.cuenta_credito) || null }
      : null;
  }

  /** Cuentas de una entidad de seguridad social en la contabilidad del rol. */
  async cuentasEntidad(
    ej: LegacyEjecutor,
    rol: number,
    idEntidad: number | null,
  ): Promise<CuentasContables | null> {
    if (!idEntidad) return null;
    const [f] = await this.filas(
      ej,
      sql`SELECT cuenta_debito, cuenta_credito FROM ${t('c_nomina_config_contable_ss')}
          WHERE fk_rol = ${rol} AND fk_entidad_ss = ${idEntidad} AND active = 1 LIMIT 1`,
    );
    return f
      ? { debito: texto(f.cuenta_debito) || null, credito: texto(f.cuenta_credito) || null }
      : null;
  }

  /** Nombre del rol de nómina. */
  async nombreRol(ej: LegacyEjecutor, rol: number): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT descripcion FROM ${t('c_nomina_roles')} WHERE rowid = ${rol}`,
    );
    return texto(f?.descripcion);
  }

  /**
   * Saldo de la provisión de vacaciones del empleado en una cuenta (créditos − débitos), sin notas
   * ni egresos anulados (estado 20). Sin la contabilidad de integros instalada, null.
   */
  async saldoProvision(
    ej: LegacyEjecutor,
    cuenta: string,
    idUsuario: number,
  ): Promise<string | null> {
    const hay = await this.base.tablasExistentes(
      [
        'integros_accounting_bookkeeping',
        'integros_notas_contables',
        'integros_comprobantes_egresos',
      ],
      ej,
    );
    if (hay.size < 3) return null;
    const [f] = await this.filas(
      ej,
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
}
