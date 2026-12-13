import { LEGACY_DB, type LegacyDb, type LegacyEjecutor } from '@erp/database';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { Fila, n, nulo, t, texto } from './nomina-configuracion.sql.js';
import { BonoAsignado, DeduccionAsignada } from './nomina-configuracion.tipos.js';

/**
 * Bonos y deducciones recurrentes asignados a cada empleado, con sus catálogos.
 */
@Injectable()
export class NominaConfiguracionRecurrentesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ------------------------------------------------------------------ bonos recurrentes

  async catalogoBonos(): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label FROM ${t('c_bonos_recurrentes')} WHERE active = 1`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label) }));
  }

  async bonos(idUsuario: number): Promise<BonoAsignado[]> {
    const f = await this.filas(sql`
      SELECT ub.fk_object, ub.rowid, ub.value, ub.fecha_inicio, ub.fecha_fin, c.label
        FROM ${t('user_bonus')} ub
        INNER JOIN ${t('c_bonos_recurrentes')} c ON c.rowid = ub.fk_object
       WHERE ub.fk_user = ${idUsuario}
       ORDER BY ub.rowid`);
    return f.map((o) => ({
      id: n(o.rowid),
      idConcepto: n(o.fk_object),
      concepto: texto(o.label),
      valor: texto(o.value),
      desde: nulo(o.fecha_inicio),
      hasta: nulo(o.fecha_fin),
    }));
  }

  async existeConceptoBono(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_bonos_recurrentes')} WHERE rowid = ${id}`,
      ej,
    );
    return !!o;
  }

  async crearConceptoBono(tx: LegacyEjecutor, label: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('c_bonos_recurrentes')} (label, active) VALUES (${label}, 1)`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async borrarBonos(tx: LegacyEjecutor, idUsuario: number, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t('user_bonus')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )}) AND fk_user = ${idUsuario}`,
    );
  }

  /** Crea (id 0) o actualiza (solo si es del empleado) una asignación de bono o deducción. */
  async guardarAsignacion(
    tx: LegacyEjecutor,
    tabla: 'user_bonus' | 'user_deductions',
    a: {
      id: number;
      idUsuario: number;
      idConcepto: number;
      valor: string;
      desde: string | null;
      hasta: string | null;
      ahora: string;
    },
  ): Promise<void> {
    if (a.id > 0) {
      await tx.execute(sql`
        UPDATE ${t(tabla)}
           SET value = ${a.valor}, fk_object = ${a.idConcepto}, tms = ${a.ahora},
               fecha_inicio = ${a.desde}, fecha_fin = ${a.hasta}
         WHERE rowid = ${a.id} AND fk_user = ${a.idUsuario}`);
    } else {
      await tx.execute(sql`
        INSERT INTO ${t(tabla)} (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin)
        VALUES (${a.ahora}, ${a.valor}, ${a.idConcepto}, ${a.idUsuario}, ${a.desde}, ${a.hasta})`);
    }
  }

  // ------------------------------------------------------------------ deducciones recurrentes

  /** Catálogo de deducciones activas (con su valor por defecto, texto). */
  async catalogoDeducciones(): Promise<Array<{ id: number; label: string; valor: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, value FROM ${t('c_deducciones_recurrentes')} WHERE active = 1`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label), valor: texto(o.value) }));
  }

  /** Globales y propias del empleado (con su valor personal o el del catálogo). */
  async deducciones(idUsuario: number): Promise<Omit<DeduccionAsignada, 'bloqueo'>[]> {
    const f = await this.filas(sql`
      SELECT c.rowid AS id_concepto, c.label, c.value AS valor_defecto, ud.rowid AS id_asignacion,
             ud.value AS valor_personal, ud.fecha_inicio, ud.fecha_fin
        FROM ${t('c_deducciones_recurrentes')} c
        LEFT JOIN ${t('user_deductions')} ud ON ud.fk_object = c.rowid AND ud.fk_user = ${idUsuario}
       WHERE (c.global = 1 OR ud.fk_user = ${idUsuario}) AND c.active = 1
       ORDER BY c.rowid, ud.rowid`);
    return f.map((o) => ({
      idAsignacion: n(o.id_asignacion),
      idConcepto: n(o.id_concepto),
      concepto: texto(o.label),
      valor:
        o.valor_personal !== null && o.valor_personal !== undefined
          ? texto(o.valor_personal)
          : texto(o.valor_defecto),
      desde: nulo(o.fecha_inicio),
      hasta: nulo(o.fecha_fin),
    }));
  }

  /** Concepto (fk_object) de cada asignación de user_deductions (conceptoDeAsignacion). */
  async conceptosDeAsignaciones(ej: LegacyEjecutor, ids: number[]): Promise<Map<number, number>> {
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT rowid, fk_object FROM ${t('user_deductions')} WHERE rowid IN (${sql.join(
        unicos.map((i) => sql`${i}`),
        sql`, `,
      )})`,
      ej,
    );
    return new Map(f.map((o) => [n(o.rowid), n(o.fk_object)]));
  }

  async existeConceptoDeduccion(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id}`,
      ej,
    );
    return !!o;
  }

  async crearConceptoDeduccion(tx: LegacyEjecutor, label: string, valor: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('c_deducciones_recurrentes')} (label, value, global, active)
          VALUES (${label}, ${valor}, 0, 1)`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async borrarDeducciones(tx: LegacyEjecutor, idUsuario: number, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t('user_deductions')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )}) AND fk_user = ${idUsuario}`,
    );
  }
}
