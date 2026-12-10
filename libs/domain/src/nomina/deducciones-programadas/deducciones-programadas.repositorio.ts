import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

export interface FilaDeduccion {
  activa: boolean;
  nominas: Array<{ validada: boolean; valor: string; inicio: string | null; fin: string | null }>;
  cuotas: Array<{ id: number; desde: string; hasta: string; valor: string }>;
}

/**
 * Deducciones recurrentes de nómina que otros procesos programan por cuotas
 * (llx_c_deducciones_recurrentes + llx_user_deductions) y lo que las nóminas ya descontaron
 * (llx_deducciones de cada liquidación).
 */
@Injectable()
export class DeduccionesProgramadasRepositorio {
  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** La deducción (bloqueada) con lo descontado por nómina y sus cuotas; null si no existe. */
  async deduccion(tx: LegacyEjecutor, id: number): Promise<FilaDeduccion | null> {
    const [c] = await this.filas(
      tx,
      sql`SELECT active FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id} FOR UPDATE`,
    );
    if (!c) return null;
    const nominas = await this.filas(
      tx,
      sql`SELECT lt.status, DATE_FORMAT(nl.periodo_inicio, '%Y-%m-%d') AS ini,
                 DATE_FORMAT(nl.periodo_fin, '%Y-%m-%d') AS fin, CAST(SUM(d.valor) AS CHAR) AS valor
            FROM ${t('deducciones')} d
            INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = d.fk_liquidacion
            INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
           WHERE d.fk_c_deducciones_recurrentes = ${id}
           GROUP BY lt.rowid, lt.status, nl.periodo_inicio, nl.periodo_fin
           ORDER BY lt.fechainicio`,
    );
    const cuotas = await this.filas(
      tx,
      sql`SELECT rowid, DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS desde,
                 DATE_FORMAT(fecha_fin, '%Y-%m-%d') AS hasta, CAST(value AS CHAR) AS value
            FROM ${t('user_deductions')} WHERE fk_object = ${id}
           ORDER BY fecha_inicio, rowid FOR UPDATE`,
    );
    return {
      activa: n(c.active) === 1,
      nominas: nominas.map((o) => ({
        validada: n(o.status) === 2,
        valor: texto(o.valor) || '0',
        inicio: o.ini ? texto(o.ini) : null,
        fin: o.fin ? texto(o.fin) : null,
      })),
      cuotas: cuotas.map((o) => ({
        id: n(o.rowid),
        desde: texto(o.desde),
        hasta: texto(o.hasta),
        valor: texto(o.value) || '0',
      })),
    };
  }

  async crear(
    tx: LegacyEjecutor,
    d: { etiqueta: string; valor: string; cuenta: string },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('c_deducciones_recurrentes')} (label, value, active, global, fk_user, cuenta_contable)
      VALUES (${d.etiqueta}, ${d.valor}, 1, 0, NULL, ${d.cuenta})`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  /** Reutiliza la deducción: nueva etiqueta y valor, y otra vez activa. */
  async reactivar(
    tx: LegacyEjecutor,
    id: number,
    d: { etiqueta: string; valor: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('c_deducciones_recurrentes')} SET label = ${d.etiqueta}, value = ${d.valor}, active = 1
       WHERE rowid = ${id}`);
  }

  async cuota(
    tx: LegacyEjecutor,
    c: {
      idDeduccion: number;
      idUsuario: number;
      desde: string;
      hasta: string;
      valor: string;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('user_deductions')} (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin)
      VALUES (${c.ahora}, ${c.valor}, ${c.idDeduccion}, ${c.idUsuario}, ${c.desde}, ${c.hasta})`);
  }

  async quitarCuotas(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(sql`
      DELETE FROM ${t('user_deductions')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`);
  }

  /** Quita todas las cuotas y desactiva la deducción. */
  async anular(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('user_deductions')} WHERE fk_object = ${id}`);
    await tx.execute(
      sql`UPDATE ${t('c_deducciones_recurrentes')} SET active = 0 WHERE rowid = ${id}`,
    );
  }
}
