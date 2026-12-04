import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const sn = (v: unknown): string | null => (v === null || v === undefined ? null : s(v));

/** Fila de llx_integros_periodo_bloqueo (los totales double llegan como texto). */
export interface FilaBloqueo {
  id: number;
  modo: string;
  desde: string;
  hasta: string;
  alcance: string;
  estado: number;
  motivo: string;
  idUsuarioBloqueo: number;
  fechaBloqueo: string;
  idUsuarioReapertura: number | null;
  fechaReapertura: string | null;
  motivoReapertura: string | null;
  reaperturaVence: string | null;
  fechaProgramada: string | null;
  totalDebito: string;
  totalCredito: string;
  movimientos: number;
  documentos: number;
  huella: string;
  verificacion: number | null;
  fechaVerificacion: string | null;
}

export interface FilaBitacora {
  fecha: string;
  accion: string;
  idUsuario: number | null;
  documento: string;
  detalle: string;
}

export interface ExcepcionNaturaleza {
  id: number;
  prefijo: string;
  naturaleza: string;
  descripcion: string;
}

export interface EntradaBitacora {
  entidad: number;
  idBloqueo: number | null;
  accion: string;
  idUsuario: number;
  fecha: string;
  origen: string;
  detalle: string;
}

/**
 * Tablas de bloqueos de periodos contables de integros: llx_integros_periodo_bloqueo (+ _grupo, _log)
 * y las excepciones de naturaleza; y los controles (triggers) del libro contable.
 */
@Injectable()
export class BloqueosPeriodosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: ReturnType<typeof sql>, ej: LegacyEjecutor | LegacyDb = this.db) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Bloqueos de la entidad, del más reciente al más antiguo (getPeriodos). */
  async bloqueos(entidad: number): Promise<FilaBloqueo[]> {
    const f = await this.filas(sql`
      SELECT rowid, modo, fecha_desde, fecha_hasta, alcance, estado, motivo, fk_user_bloqueo,
             date_bloqueo, fk_user_reapertura, date_reapertura, motivo_reapertura,
             reapertura_vence, fecha_programada, CAST(total_debito AS DECIMAL(24,8)) AS total_debito,
             CAST(total_credito AS DECIMAL(24,8)) AS total_credito, nb_movimientos, nb_documentos,
             hash_foto, verificacion_estado, date_verificacion
        FROM ${t('integros_periodo_bloqueo')}
       WHERE entity = ${entidad}
       ORDER BY fecha_desde DESC, rowid DESC`);
    return f.map((o) => ({
      id: n(o.rowid),
      modo: s(o.modo),
      desde: s(o.fecha_desde),
      hasta: s(o.fecha_hasta),
      alcance: s(o.alcance),
      estado: n(o.estado),
      motivo: s(o.motivo),
      idUsuarioBloqueo: n(o.fk_user_bloqueo),
      fechaBloqueo: s(o.date_bloqueo),
      idUsuarioReapertura: o.fk_user_reapertura === null ? null : n(o.fk_user_reapertura),
      fechaReapertura: sn(o.date_reapertura),
      motivoReapertura: sn(o.motivo_reapertura),
      reaperturaVence: sn(o.reapertura_vence),
      fechaProgramada: sn(o.fecha_programada),
      totalDebito: s(o.total_debito) || '0',
      totalCredito: s(o.total_credito) || '0',
      movimientos: n(o.nb_movimientos),
      documentos: n(o.nb_documentos),
      huella: s(o.hash_foto),
      verificacion: o.verificacion_estado === null ? null : n(o.verificacion_estado),
      fechaVerificacion: sn(o.date_verificacion),
    }));
  }

  /** Grupos de cada bloqueo, en el orden en que se guardaron. */
  async grupos(ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (ids.length === 0) return out;
    const f = await this.filas(sql`
      SELECT fk_bloqueo, grupo FROM ${t('integros_periodo_bloqueo_grupo')}
       WHERE fk_bloqueo IN (${sql.join(
         ids.map((id) => sql`${id}`),
         sql`, `,
       )})
       ORDER BY rowid`);
    for (const o of f) {
      const id = n(o.fk_bloqueo);
      out.set(id, [...(out.get(id) ?? []), s(o.grupo)]);
    }
    return out;
  }

  async existeBloqueo(id: number, entidad: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('integros_periodo_bloqueo')} WHERE rowid = ${id} AND entity = ${entidad}`,
    );
    return Boolean(o);
  }

  /** Bitácora de un bloqueo, de la más reciente a la más antigua (getHistorial). */
  async bitacora(idBloqueo: number): Promise<FilaBitacora[]> {
    const f = await this.filas(sql`
      SELECT datec, accion, fk_user, doc_ref, detalle
        FROM ${t('integros_periodo_bloqueo_log')}
       WHERE fk_bloqueo = ${idBloqueo}
       ORDER BY datec DESC, rowid DESC`);
    return f.map((o) => ({
      fecha: s(o.datec),
      accion: s(o.accion),
      idUsuario: o.fk_user === null ? null : n(o.fk_user),
      documento: s(o.doc_ref),
      detalle: s(o.detalle),
    }));
  }

  /** integrosPeriodoLog (sin documento): una fila de la bitácora. */
  async registrar(tx: LegacyEjecutor, e: EntradaBitacora): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_bloqueo_log')}
        (entity, fk_bloqueo, accion, fk_user, datec, doc_type, fk_doc, doc_ref, origen, detalle)
      VALUES (${e.entidad}, ${e.idBloqueo}, ${e.accion}, ${e.idUsuario}, ${e.fecha}, NULL, NULL,
              NULL, ${e.origen}, ${e.detalle})`);
  }

  /** Controles instalados en el libro contable (getEstadoBd). */
  async controlesLibro(): Promise<number> {
    const [o] = await this.filas(sql`
      SELECT COUNT(*) AS n FROM information_schema.TRIGGERS
       WHERE EVENT_OBJECT_SCHEMA = DATABASE()
         AND EVENT_OBJECT_TABLE = ${`${PREFIJO_LEGADO}integros_accounting_bookkeeping`}`);
    return n(o?.n);
  }

  /** Excepciones de naturaleza visibles para la entidad (las globales también). */
  async excepciones(entidad: number): Promise<ExcepcionNaturaleza[]> {
    const f = await this.filas(sql`
      SELECT rowid, prefijo, naturaleza, descripcion
        FROM ${t('integros_periodo_naturaleza_excepcion')}
       WHERE entity IN (0, ${entidad})
       ORDER BY prefijo`);
    return f.map((o) => ({
      id: n(o.rowid),
      prefijo: s(o.prefijo),
      naturaleza: s(o.naturaleza),
      descripcion: s(o.descripcion),
    }));
  }

  /** Excepción de la entidad, bloqueada para editarla o eliminarla. */
  async excepcion(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<ExcepcionNaturaleza | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, prefijo, naturaleza, descripcion
            FROM ${t('integros_periodo_naturaleza_excepcion')}
           WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
      tx,
    );
    return o
      ? {
          id: n(o.rowid),
          prefijo: s(o.prefijo),
          naturaleza: s(o.naturaleza),
          descripcion: s(o.descripcion),
        }
      : null;
  }

  /** ¿Otra excepción de la entidad ya usa el prefijo? */
  async prefijoOcupado(
    tx: LegacyEjecutor,
    entidad: number,
    prefijo: string,
    excluirId: number,
  ): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('integros_periodo_naturaleza_excepcion')}
           WHERE entity = ${entidad} AND prefijo = ${prefijo} AND rowid <> ${excluirId}
           FOR UPDATE`,
      tx,
    );
    return Boolean(o);
  }

  async crearExcepcion(
    tx: LegacyEjecutor,
    e: {
      entidad: number;
      prefijo: string;
      naturaleza: string;
      descripcion: string;
      idUsuario: number;
      fecha: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_naturaleza_excepcion')}
        (entity, prefijo, naturaleza, descripcion, fk_user_creat, datec)
      VALUES (${e.entidad}, ${e.prefijo}, ${e.naturaleza}, ${e.descripcion}, ${e.idUsuario},
              ${e.fecha})`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  async editarExcepcion(
    tx: LegacyEjecutor,
    e: { id: number; entidad: number; prefijo: string; naturaleza: string; descripcion: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_periodo_naturaleza_excepcion')}
         SET prefijo = ${e.prefijo}, naturaleza = ${e.naturaleza}, descripcion = ${e.descripcion}
       WHERE rowid = ${e.id} AND entity = ${e.entidad}`);
  }

  async eliminarExcepcion(tx: LegacyEjecutor, id: number, entidad: number): Promise<void> {
    await tx.execute(sql`
      DELETE FROM ${t('integros_periodo_naturaleza_excepcion')}
       WHERE rowid = ${id} AND entity = ${entidad}`);
  }
}
