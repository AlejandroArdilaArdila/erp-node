import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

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

/** Entrada de la bitácora; la hora es la del reloj de la base (NOW()), como la guarda integros. */
export interface EntradaBitacora {
  entidad: number;
  idBloqueo: number | null;
  accion: string;
  idUsuario: number | null;
  origen: string;
  detalle: string;
  /** Documento al que se refiere (doc_ref), si aplica. */
  docRef?: string | null;
  /** doc_type y piece_num del documento, si aplica (intentos rechazados). */
  docType?: string | null;
  idDoc?: number | null;
}

/** Bloqueo con lo que hace falta para operarlo (integrosPeriodoCargarBloqueo). */
export interface BloqueoGestion {
  id: number;
  entidad: number;
  modo: string;
  desde: string;
  hasta: string;
  alcance: string;
  grupos: string[];
  estado: number;
  motivo: string;
  idUsuarioBloqueo: number;
  idUsuarioReapertura: number | null;
  fotoVigente: number | null;
  verificacion: number | null;
}

/** Periodo y alcance sobre el libro (integrosPeriodoWhereLibro); docTypes null = todos. */
export interface AlcanceLibro {
  entidad: number;
  modo: string;
  desde: string;
  hasta: string;
  docTypes: readonly string[] | null;
}

/** Huella de un documento en una foto o en el libro. */
export interface DocumentoFoto {
  docType: string;
  pieceNum: number;
  docRef: string | null;
  debito: string;
  credito: string;
  hash: string;
}

export interface SaldoCuenta {
  cuenta: string;
  debito: string;
  credito: string;
}

/**
 * Huella de un documento: sus filas ordenadas por contenido, así recontabilizarlo con los mismos
 * movimientos no la cambia (integrosPeriodoSqlHashDoc). Necesita group_concat_max_len alto: va con
 * la pista SET_VAR en la misma sentencia (no depende de la sesión de una conexión del pool).
 *
 * Corrige integros: usaba MD5(), que MySQL 9 ya no trae ("FUNCTION MD5 does not exist"): en este
 * servidor ningún bloqueo se podía crear. Ahora los primeros 32 caracteres de SHA-256 (la columna
 * hash es de 32).
 */
const HASH_DOC = sql.raw(
  "LEFT(SHA2(GROUP_CONCAT(CONCAT_WS('|', numero_compte, IFNULL(fk_tercero, ''), IFNULL(fk_centro_costos, ''), ROUND(debit, 2), ROUND(credit, 2), doc_date)" +
    " ORDER BY numero_compte, fk_tercero, fk_centro_costos, debit, credit, doc_date SEPARATOR ';'), 256), 32)",
);
const CONCAT_LARGO = sql.raw('/*+ SET_VAR(group_concat_max_len = 67108864) */');

/** integrosPeriodoWhereLibro: el asiento de cierre anual solo entra en el periodo 13. */
function whereLibro(a: AlcanceLibro): SQL {
  const cierre = sql`(doc_type = 'nota_contable' AND piece_num IN (SELECT nc13.rowid FROM ${t('integros_notas_contables')} nc13 WHERE nc13.tipo_nota = 'cierre_fiscal'))`;
  const tipos =
    a.docTypes === null
      ? sql``
      : a.docTypes.length
        ? sql` AND doc_type IN (${sql.join(
            a.docTypes.map((x) => sql`${x}`),
            sql`, `,
          )})`
        : sql` AND 1 = 0`;
  return sql`entity = ${a.entidad} AND doc_date BETWEEN ${a.desde} AND ${a.hasta}
    AND ${a.modo === 'periodo13' ? cierre : sql`NOT ${cierre}`}${tipos}`;
}

/**
 * Tablas de bloqueos de periodos contables de integros: llx_integros_periodo_bloqueo (+ _grupo, _log,
 * _rango, _foto, _foto_saldo, _foto_doc), las excepciones de naturaleza y los controles (triggers)
 * del libro contable. Lee el libro (llx_integros_accounting_bookkeeping) para las fotos. Las horas
 * se escriben con NOW(): el reloj de la base, como integros y su cron.
 */
@Injectable()
export class BloqueosPeriodosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: ReturnType<typeof sql>, ej: LegacyEjecutor | LegacyDb = this.db) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Bloqueos de la entidad, del más reciente al más antiguo (getPeriodos); con `id`, solo ese. */
  async bloqueos(entidad: number, id?: number): Promise<FilaBloqueo[]> {
    const f = await this.filas(sql`
      SELECT rowid, modo, fecha_desde, fecha_hasta, alcance, estado, motivo, fk_user_bloqueo,
             date_bloqueo, fk_user_reapertura, date_reapertura, motivo_reapertura,
             reapertura_vence, fecha_programada, CAST(total_debito AS DECIMAL(24,8)) AS total_debito,
             CAST(total_credito AS DECIMAL(24,8)) AS total_credito, nb_movimientos, nb_documentos,
             hash_foto, verificacion_estado, date_verificacion
        FROM ${t('integros_periodo_bloqueo')}
       WHERE entity = ${entidad}${id === undefined ? sql`` : sql` AND rowid = ${id}`}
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
  async grupos(ids: number[], ej?: LegacyEjecutor): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (ids.length === 0) return out;
    const f = await this.filas(
      sql`
      SELECT fk_bloqueo, grupo FROM ${t('integros_periodo_bloqueo_grupo')}
       WHERE fk_bloqueo IN (${sql.join(
         ids.map((id) => sql`${id}`),
         sql`, `,
       )})
       ORDER BY rowid`,
      ej ?? this.db,
    );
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

  /** integrosPeriodoLog / integrosPeriodoLogBloqueo (sin documento): una fila de la bitácora. */
  async registrar(tx: LegacyEjecutor, e: EntradaBitacora): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_bloqueo_log')}
        (entity, fk_bloqueo, accion, fk_user, datec, doc_type, fk_doc, doc_ref, origen, detalle)
      VALUES (${e.entidad}, ${e.idBloqueo}, ${e.accion}, ${e.idUsuario}, NOW(), ${e.docType ?? null},
              ${e.idDoc || null},
              ${e.docRef ? e.docRef.slice(0, 300) : null}, ${e.origen}, ${e.detalle})`);
  }

  /** Hora del reloj de la base y su desfase en segundos frente a UTC. */
  async relojBase(): Promise<{ ahora: string; desfase: number }> {
    const [o] = await this.filas(
      sql`SELECT NOW() AS ahora, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS desfase`,
    );
    return { ahora: s(o?.ahora), desfase: n(o?.desfase) };
  }

  /** Rangos cerrados de la entidad (los que leen los controles del libro). */
  async rangos(
    entidad: number,
  ): Promise<Array<{ idBloqueo: number; desde: string; hasta: string; docType: string | null }>> {
    const f = await this.filas(sql`
      SELECT fk_bloqueo, fecha_desde, fecha_hasta, doc_type FROM ${t('integros_periodo_bloqueo_rango')}
       WHERE entity = ${entidad} ORDER BY fecha_desde, rowid`);
    return f.map((o) => ({
      idBloqueo: n(o.fk_bloqueo),
      desde: s(o.fecha_desde),
      hasta: s(o.fecha_hasta),
      docType: sn(o.doc_type),
    }));
  }

  /** Un bloqueo con sus grupos; con `tx` la fila queda bloqueada hasta el commit. */
  async cargar(id: number, entidad: number, tx?: LegacyEjecutor): Promise<BloqueoGestion | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo,
                 fk_user_bloqueo, fk_user_reapertura, fk_foto_vigente, verificacion_estado
            FROM ${t('integros_periodo_bloqueo')}
           WHERE rowid = ${id} AND entity = ${entidad}${tx ? sql` FOR UPDATE` : sql``}`,
      tx ?? this.db,
    );
    if (!o) return null;
    const g = await this.filas(
      sql`SELECT grupo FROM ${t('integros_periodo_bloqueo_grupo')} WHERE fk_bloqueo = ${id} ORDER BY rowid`,
      tx ?? this.db,
    );
    return {
      id: n(o.rowid),
      entidad: n(o.entity),
      modo: s(o.modo),
      desde: s(o.fecha_desde),
      hasta: s(o.fecha_hasta),
      alcance: s(o.alcance),
      grupos: g.map((x) => s(x.grupo)),
      estado: n(o.estado),
      motivo: s(o.motivo),
      idUsuarioBloqueo: n(o.fk_user_bloqueo),
      idUsuarioReapertura: o.fk_user_reapertura === null ? null : n(o.fk_user_reapertura),
      fotoVigente: o.fk_foto_vigente === null ? null : n(o.fk_foto_vigente) || null,
      verificacion: o.verificacion_estado === null ? null : n(o.verificacion_estado),
    };
  }

  /**
   * Bloqueos vigentes o programados cuyo periodo toca [desde, hasta] (integrosPeriodoBloqueoQueSeCruza
   * filtra después por grupos). Los meses y el periodo 13 no se cruzan entre sí.
   */
  async candidatosCruce(
    tx: LegacyEjecutor,
    entidad: number,
    desde: string,
    hasta: string,
    excluirId: number,
    periodo13: boolean,
  ): Promise<
    Array<{
      id: number;
      desde: string;
      hasta: string;
      estado: number;
      alcance: string;
      grupos: string[];
    }>
  > {
    const f = await this.filas(
      sql`SELECT rowid, fecha_desde, fecha_hasta, estado, alcance FROM ${t('integros_periodo_bloqueo')}
           WHERE entity = ${entidad} AND estado IN (1, 2) AND rowid <> ${excluirId}
             AND modo ${periodo13 ? sql`=` : sql`<>`} 'periodo13'
             AND fecha_desde <= ${hasta} AND fecha_hasta >= ${desde}
           ORDER BY rowid`,
      tx,
    );
    const grupos = await this.grupos(
      f.map((o) => n(o.rowid)),
      tx,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      desde: s(o.fecha_desde),
      hasta: s(o.fecha_hasta),
      estado: n(o.estado),
      alcance: s(o.alcance),
      grupos: grupos.get(n(o.rowid)) ?? [],
    }));
  }

  /** Años del rango con el periodo 13 (cierre anual) vigente (integrosPeriodoPeriodo13Vigente). */
  async aniosConPeriodo13(entidad: number, desde: number, hasta: number): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT DISTINCT YEAR(fecha_hasta) AS anio FROM ${t('integros_periodo_bloqueo')}
       WHERE entity = ${entidad} AND modo = 'periodo13' AND estado = 1
         AND MONTH(fecha_hasta) = 12 AND DAY(fecha_hasta) = 31
         AND YEAR(fecha_hasta) BETWEEN ${desde} AND ${hasta}
       ORDER BY anio`);
    return f.map((o) => n(o.anio));
  }

  /** Nuevo bloqueo (estado 1 vigente o 2 programado) con sus grupos. */
  async insertar(
    tx: LegacyEjecutor,
    b: {
      entidad: number;
      modo: string;
      desde: string;
      hasta: string;
      alcance: string;
      estado: number;
      motivo: string;
      idUsuario: number;
      programada: string | null;
      grupos: readonly string[];
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_bloqueo')}
        (entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo, fk_user_bloqueo, date_bloqueo, fecha_programada)
      VALUES (${b.entidad}, ${b.modo}, ${b.desde}, ${b.hasta}, ${b.alcance}, ${b.estado}, ${b.motivo},
              ${b.idUsuario}, NOW(), ${b.programada})`);
    const id = n((r as unknown as { insertId: number }).insertId);
    for (const g of b.grupos) {
      await tx.execute(
        sql`INSERT INTO ${t('integros_periodo_bloqueo_grupo')} (fk_bloqueo, grupo) VALUES (${id}, ${g})`,
      );
    }
    return id;
  }

  /**
   * integrosPeriodoTomarFoto: saldos por cuenta/tercero/centro de costo y huella por documento del
   * periodo tal como está ahora; deja la foto como vigente del bloqueo. Devuelve el id de la foto.
   */
  async tomarFoto(
    tx: LegacyEjecutor,
    idBloqueo: number,
    alcance: AlcanceLibro,
    idUsuario: number,
    motivo: 'bloqueo' | 'rebloqueo',
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_bloqueo_foto')} (fk_bloqueo, fecha, fk_user, motivo, hash)
      VALUES (${idBloqueo}, NOW(), ${idUsuario}, ${motivo}, '')`);
    const idFoto = n((r as unknown as { insertId: number }).insertId);
    const where = whereLibro(alcance);
    await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_bloqueo_foto_saldo')}
        (fk_foto, numero_compte, fk_tercero, fk_centro_costos, debito, credito, nb_mov)
      SELECT ${idFoto}, numero_compte, fk_tercero, fk_centro_costos, SUM(debit), SUM(credit), COUNT(*)
        FROM ${t('integros_accounting_bookkeeping')} WHERE ${where}
       GROUP BY numero_compte, fk_tercero, fk_centro_costos`);
    await tx.execute(sql`
      INSERT ${CONCAT_LARGO} INTO ${t('integros_periodo_bloqueo_foto_doc')}
        (fk_foto, doc_type, piece_num, doc_ref, debito, credito, nb_mov, hash)
      SELECT ${idFoto}, doc_type, piece_num, MAX(doc_ref), SUM(debit), SUM(credit), COUNT(*), ${HASH_DOC}
        FROM ${t('integros_accounting_bookkeeping')} WHERE ${where}
       GROUP BY doc_type, piece_num`);
    await tx.execute(sql`
      UPDATE ${CONCAT_LARGO} ${t('integros_periodo_bloqueo_foto')} f
        JOIN (SELECT COALESCE(SUM(debito), 0) d, COALESCE(SUM(credito), 0) c, COALESCE(SUM(nb_mov), 0) nm,
                     COUNT(*) docs,
                     SHA2(COALESCE(GROUP_CONCAT(CONCAT(doc_type, ':', piece_num, ':', hash)
                          ORDER BY doc_type, piece_num SEPARATOR ','), ''), 256) h
                FROM ${t('integros_periodo_bloqueo_foto_doc')} WHERE fk_foto = ${idFoto}) x
         SET f.total_debito = x.d, f.total_credito = x.c, f.nb_movimientos = x.nm,
             f.nb_documentos = x.docs, f.hash = x.h
       WHERE f.rowid = ${idFoto}`);
    await tx.execute(sql`
      UPDATE ${t('integros_periodo_bloqueo')} b
        JOIN ${t('integros_periodo_bloqueo_foto')} f ON f.rowid = ${idFoto}
         SET b.fk_foto_vigente = f.rowid, b.total_debito = f.total_debito,
             b.total_credito = f.total_credito, b.nb_movimientos = f.nb_movimientos,
             b.nb_documentos = f.nb_documentos, b.hash_foto = f.hash, b.verificacion_estado = 1,
             b.date_verificacion = NOW()
       WHERE b.rowid = ${idBloqueo}`);
    return idFoto;
  }

  /** integrosPeriodoCrearRangos: una fila por doc_type, o una con doc_type NULL (libro completo). */
  async crearRangos(
    tx: LegacyEjecutor,
    b: { id: number; entidad: number; desde: string; hasta: string },
    tipos: ReadonlyArray<string | null>,
  ): Promise<void> {
    for (const tipo of tipos) {
      await tx.execute(sql`
        INSERT INTO ${t('integros_periodo_bloqueo_rango')} (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
        VALUES (${b.entidad}, ${b.id}, ${b.desde}, ${b.hasta}, ${tipo})`);
    }
  }

  /** Programado que se ejecuta: vigente desde ahora. */
  async activar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_periodo_bloqueo')} SET estado = 1, date_bloqueo = NOW() WHERE rowid = ${id}`,
    );
  }

  /** Reapertura: quita los rangos y guarda quién, por qué y hasta cuándo. */
  async reabrir(
    tx: LegacyEjecutor,
    id: number,
    idUsuario: number,
    motivo: string,
    segundos: number,
  ): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_periodo_bloqueo_rango')} WHERE fk_bloqueo = ${id}`,
    );
    await tx.execute(sql`
      UPDATE ${t('integros_periodo_bloqueo')}
         SET estado = 0, fk_user_reapertura = ${idUsuario}, date_reapertura = NOW(),
             motivo_reapertura = ${motivo}, reapertura_vence = NOW() + INTERVAL ${segundos} SECOND
       WHERE rowid = ${id}`);
  }

  async rebloquear(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_periodo_bloqueo')} SET estado = 1, reapertura_vence = NULL WHERE rowid = ${id}`,
    );
  }

  async cancelarProgramado(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_periodo_bloqueo')} SET estado = 3 WHERE rowid = ${id} AND estado = 2`,
    );
  }

  /** integrosPeriodoGuardarRevision: {"fecha": ..., "revision": ...} para el acta. */
  async guardarRevision(tx: LegacyEjecutor, id: number, json: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_periodo_bloqueo')} SET revision_json = ${json} WHERE rowid = ${id}`,
    );
  }

  async marcarVerificacion(tx: LegacyEjecutor, id: number, estado: number): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_periodo_bloqueo')} SET verificacion_estado = ${estado}, date_verificacion = NOW()
       WHERE rowid = ${id}`);
  }

  /** Última entrada de la bitácora del bloqueo. */
  async ultimaBitacora(id: number): Promise<{ accion: string; detalle: string } | null> {
    const [o] = await this.filas(sql`
      SELECT accion, detalle FROM ${t('integros_periodo_bloqueo_log')}
       WHERE fk_bloqueo = ${id} ORDER BY rowid DESC LIMIT 1`);
    return o ? { accion: s(o.accion), detalle: s(o.detalle) } : null;
  }

  /** Programados cuya hora ya llegó, del periodo más antiguo al más reciente. */
  async programadosVencidos(entidad: number): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT rowid FROM ${t('integros_periodo_bloqueo')}
       WHERE entity = ${entidad} AND estado = 2 AND fecha_programada <= NOW()
       ORDER BY fecha_desde, rowid`);
    return f.map((o) => n(o.rowid));
  }

  async reaperturasVencidas(entidad: number): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT rowid FROM ${t('integros_periodo_bloqueo')}
       WHERE entity = ${entidad} AND estado = 0 AND reapertura_vence IS NOT NULL
         AND reapertura_vence <= NOW()
       ORDER BY rowid`);
    return f.map((o) => n(o.rowid));
  }

  async vigentes(entidad: number): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT rowid FROM ${t('integros_periodo_bloqueo')} WHERE entity = ${entidad} AND estado = 1
       ORDER BY rowid`);
    return f.map((o) => n(o.rowid));
  }

  /** Totales del periodo antes de bloquearlo (integrosPeriodoPrevisualizar). */
  async totalesLibro(
    a: AlcanceLibro,
  ): Promise<{ movimientos: number; documentos: number; debito: string; credito: string }> {
    const [o] = await this.filas(sql`
      SELECT COUNT(*) nm, COUNT(DISTINCT doc_type, piece_num) docs,
             CAST(COALESCE(SUM(debit), 0) AS DECIMAL(24,8)) d, CAST(COALESCE(SUM(credit), 0) AS DECIMAL(24,8)) c
        FROM ${t('integros_accounting_bookkeeping')} WHERE ${whereLibro(a)}`);
    return {
      movimientos: n(o?.nm),
      documentos: n(o?.docs),
      debito: s(o?.d) || '0',
      credito: s(o?.c) || '0',
    };
  }

  /** Huellas por documento de una foto, o del libro en vivo (con `tx`, dentro de la transacción). */
  async documentosFoto(idFoto: number, tx?: LegacyEjecutor): Promise<DocumentoFoto[]> {
    return this.documentos(
      sql`SELECT doc_type, piece_num, doc_ref, CAST(debito AS DECIMAL(24,8)) debito,
                 CAST(credito AS DECIMAL(24,8)) credito, hash
            FROM ${t('integros_periodo_bloqueo_foto_doc')} WHERE fk_foto = ${idFoto}
           ORDER BY doc_type, piece_num`,
      tx,
    );
  }

  async documentosLibro(a: AlcanceLibro, tx?: LegacyEjecutor): Promise<DocumentoFoto[]> {
    return this.documentos(
      sql`SELECT ${CONCAT_LARGO} doc_type, piece_num, MAX(doc_ref) doc_ref,
                 CAST(SUM(debit) AS DECIMAL(24,8)) debito, CAST(SUM(credit) AS DECIMAL(24,8)) credito,
                 ${HASH_DOC} hash
            FROM ${t('integros_accounting_bookkeeping')} WHERE ${whereLibro(a)}
           GROUP BY doc_type, piece_num ORDER BY doc_type, piece_num`,
      tx,
    );
  }

  private async documentos(consulta: SQL, tx?: LegacyEjecutor): Promise<DocumentoFoto[]> {
    return (await this.filas(consulta, tx ?? this.db)).map((o) => ({
      docType: s(o.doc_type),
      pieceNum: n(o.piece_num),
      docRef: sn(o.doc_ref),
      debito: s(o.debito),
      credito: s(o.credito),
      hash: s(o.hash),
    }));
  }

  /** Saldos por cuenta de la foto y del libro en vivo (integrosPeriodoSaldosFotoVsActual). */
  async saldosFoto(idFoto: number): Promise<SaldoCuenta[]> {
    return this.saldos(sql`
      SELECT numero_compte, CAST(SUM(debito) AS DECIMAL(24,8)) d, CAST(SUM(credito) AS DECIMAL(24,8)) c
        FROM ${t('integros_periodo_bloqueo_foto_saldo')} WHERE fk_foto = ${idFoto}
       GROUP BY numero_compte`);
  }

  async saldosLibro(a: AlcanceLibro): Promise<SaldoCuenta[]> {
    return this.saldos(sql`
      SELECT numero_compte, CAST(SUM(debit) AS DECIMAL(24,8)) d, CAST(SUM(credit) AS DECIMAL(24,8)) c
        FROM ${t('integros_accounting_bookkeeping')} WHERE ${whereLibro(a)}
       GROUP BY numero_compte`);
  }

  private async saldos(consulta: SQL): Promise<SaldoCuenta[]> {
    return (await this.filas(consulta)).map((o) => ({
      cuenta: s(o.numero_compte),
      debito: s(o.d) || '0',
      credito: s(o.c) || '0',
    }));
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
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_periodo_naturaleza_excepcion')}
        (entity, prefijo, naturaleza, descripcion, fk_user_creat, datec)
      VALUES (${e.entidad}, ${e.prefijo}, ${e.naturaleza}, ${e.descripcion}, ${e.idUsuario},
              NOW())`);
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
