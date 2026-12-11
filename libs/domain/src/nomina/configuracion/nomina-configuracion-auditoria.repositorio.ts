import { LEGACY_DB, type LegacyDb, type LegacyEjecutor } from '@erp/database';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import {
  dineroNomina,
  fechaNomina,
  type Foto,
  numeroAuditoria,
  poner,
} from './auditoria-nomina.js';
import { Fila, n, nulo, t, texto } from './nomina-configuracion.sql.js';
import { RegistroAuditoria } from './nomina-configuracion.tipos.js';

/**
 * Fotos de la configuración antes y después de un cambio, y el registro de la auditoría.
 */
@Injectable()
export class NominaConfiguracionAuditoriaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ------------------------------------------------------------------ fotos de la auditoría

  /** nominaViaticosFotoBonosDeducciones. */
  private async fotoBonosDeducciones(ej: LegacyEjecutor, f: Foto, id: number): Promise<void> {
    const vigencia = (o: Fila) => {
      if (!o.fecha_inicio && !o.fecha_fin) return '';
      const desde = o.fecha_inicio ? `desde ${fechaNomina(texto(o.fecha_inicio))}` : '';
      const hasta = o.fecha_fin ? `hasta ${fechaNomina(texto(o.fecha_fin))}` : '';
      return ` (${desde}${o.fecha_inicio && o.fecha_fin ? ' ' : ''}${hasta})`;
    };
    const inactivo = (o: Fila, sufijo: string) =>
      o.active !== null && o.active !== undefined && n(o.active) === 0 ? sufijo : '';
    for (const o of await this.filas(
      sql`SELECT ub.rowid, ub.value, ub.fecha_inicio, ub.fecha_fin, c.label, c.active
            FROM ${t('user_bonus')} ub LEFT JOIN ${t('c_bonos_recurrentes')} c ON c.rowid = ub.fk_object
           WHERE ub.fk_user = ${id} ORDER BY ub.rowid`,
      ej,
    )) {
      poner(
        f,
        `bono_${n(o.rowid)}`,
        `Bono: ${o.label ? texto(o.label) : `#${n(o.rowid)}`}`,
        dineroNomina(texto(o.value)) + vigencia(o) + inactivo(o, ' - inactivo'),
      );
    }
    for (const o of await this.filas(
      sql`SELECT ud.rowid, ud.value, ud.fecha_inicio, ud.fecha_fin, c.label, c.active
            FROM ${t('user_deductions')} ud LEFT JOIN ${t('c_deducciones_recurrentes')} c ON c.rowid = ud.fk_object
           WHERE ud.fk_user = ${id} ORDER BY ud.rowid`,
      ej,
    )) {
      poner(
        f,
        `deduccion_${n(o.rowid)}`,
        `Deducción: ${o.label ? texto(o.label) : `#${n(o.rowid)}`}`,
        dineroNomina(texto(o.value)) + vigencia(o) + inactivo(o, ' - inactiva'),
      );
    }
    for (const o of await this.filas(
      sql`SELECT c.rowid, c.label, c.value, c.active FROM ${t('c_deducciones_recurrentes')} c
           WHERE c.fk_user = ${id}
             AND NOT EXISTS (SELECT 1 FROM ${t('user_deductions')} ud WHERE ud.fk_object = c.rowid AND ud.fk_user = c.fk_user)`,
      ej,
    )) {
      poner(
        f,
        `deduccion_cat_${n(o.rowid)}`,
        `Deducción: ${texto(o.label)}`,
        dineroNomina(texto(o.value)) + (n(o.active) ? '' : ' - inactiva'),
      );
    }
  }

  /**
   * nominaViaticosFotoEmpleado(id, 'configuracion'): cuenta de la empresa, tipo y número de cuenta
   * (la copia para el ERP clásico), bonos y deducciones.
   */
  async fotoEmpleado(ej: LegacyEjecutor, id: number): Promise<Foto> {
    const f: Foto = new Map();
    const [e] = await this.filas(
      sql`SELECT ue.fk_bank, ue.account_type, ue.account_number, ba.label, ba.bank
            FROM ${t('user_extrafields')} ue LEFT JOIN ${t('bank_account')} ba ON ba.rowid = ue.fk_bank
           WHERE ue.fk_object = ${id}`,
      ej,
    );
    if (e) {
      poner(
        f,
        'fk_bank',
        'Cuenta de la empresa para pagar',
        e.label ? texto(e.label) + (e.bank ? ` - ${texto(e.bank)}` : '') : texto(e.fk_bank),
      );
      poner(f, 'account_type', 'Tipo de cuenta', nulo(e.account_type));
      poner(f, 'account_number', 'N° de cuenta', nulo(e.account_number));
    }
    await this.fotoBonosDeducciones(ej, f, id);
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'seguridad_social'). */
  async fotoSeguridadSocial(ej: LegacyEjecutor, entidad: number): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT ss.rowid, ss.code, ss.descripcion, ss.valor, s.nom
            FROM ${t('c_nomina_configuracion_seguridad_social')} ss
            LEFT JOIN ${t('societe')} s ON s.rowid = ss.valor
           WHERE ss.active = 1 ORDER BY ss.rowid`,
      ej,
    )) {
      const valor = Number(o.valor ?? 0);
      poner(
        f,
        `ss_${n(o.rowid)}`,
        `${texto(o.code)} ${texto(o.descripcion)}: Tercero`,
        valor ? (o.nom ? texto(o.nom) : `#${Math.trunc(valor)}`) : '',
      );
    }
    for (const o of await this.filas(
      sql`SELECT c.fk_entidad_ss, c.fk_rol, c.cuenta_debito, c.cuenta_credito, ss.code, ss.descripcion,
                 r.descripcion AS rol
            FROM ${t('c_nomina_config_contable_ss')} c
            LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ss ON ss.rowid = c.fk_entidad_ss
            LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = c.fk_rol
           WHERE c.entity = ${entidad} ORDER BY c.fk_entidad_ss, c.fk_rol`,
      ej,
    )) {
      const pre = `ssrol_${n(o.fk_entidad_ss)}_${n(o.fk_rol)}`;
      const etq = `${`${texto(o.code)} ${texto(o.descripcion)}`.trim()} - rol ${o.rol ? texto(o.rol) : `#${n(o.fk_rol)}`}`;
      poner(f, `${pre}_debito`, `${etq}: cuenta débito`, nulo(o.cuenta_debito));
      poner(f, `${pre}_credito`, `${etq}: cuenta crédito`, nulo(o.cuenta_credito));
    }
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'conceptos'): solo débito y crédito (no las del 100 %). */
  async fotoConceptos(ej: LegacyEjecutor, entidad: number): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT c.fk_concepto, c.fk_rol, c.cuenta_debito, c.cuenta_credito, k.label_interfaz,
                 r.descripcion AS rol
            FROM ${t('c_nomina_config_contable')} c
            LEFT JOIN ${t('c_nomina_conceptos')} k ON k.rowid = c.fk_concepto
            LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = c.fk_rol
           WHERE c.entity = ${entidad} ORDER BY c.fk_concepto, c.fk_rol`,
      ej,
    )) {
      const pre = `concepto_${n(o.fk_concepto)}_${n(o.fk_rol)}`;
      const etq = `${o.label_interfaz ? texto(o.label_interfaz) : `Concepto #${n(o.fk_concepto)}`} - rol ${o.rol ? texto(o.rol) : `#${n(o.fk_rol)}`}`;
      poner(f, `${pre}_debito`, `${etq}: cuenta débito`, nulo(o.cuenta_debito));
      poner(f, `${pre}_credito`, `${etq}: cuenta crédito`, nulo(o.cuenta_credito));
    }
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'anio'): valores de cada año fiscal. */
  async fotoAnios(ej: LegacyEjecutor): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT anio_fiscal, salario_minimo, auxilio_transporte, uvt, uvt_retencion
            FROM ${t('c_nomina_configuracion')} ORDER BY anio_fiscal`,
      ej,
    )) {
      const anio = texto(o.anio_fiscal);
      const pre = `anio_${anio}_`;
      poner(f, `${pre}smmlv`, `Año ${anio}: salario mínimo`, dineroNomina(nulo(o.salario_minimo)));
      poner(
        f,
        `${pre}aux`,
        `Año ${anio}: auxilio de transporte`,
        dineroNomina(nulo(o.auxilio_transporte)),
      );
      poner(f, `${pre}uvt`, `Año ${anio}: UVT`, dineroNomina(nulo(o.uvt)));
      poner(
        f,
        `${pre}uvt_ret`,
        `Año ${anio}: UVT retención`,
        numeroAuditoria(nulo(o.uvt_retencion)),
      );
    }
    return f;
  }

  /** integrosAuditoriaAgregar: una fila de la auditoría global, sin evento de agenda. */
  async registrarAuditoria(tx: LegacyEjecutor, r: RegistroAuditoria): Promise<void> {
    if (r.cambios.length === 0 || r.idElemento <= 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${r.modulo}, ${r.card}, ${r.elementtype}, ${r.idElemento}, NULL, ${r.idUsuario},
        ${r.ahora}, ${JSON.stringify(r.cambios)})`);
  }
}
