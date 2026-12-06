import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

export interface ResumenAnalisis {
  id: number;
  /** Fecha y hora en que se guardó. */
  fecha: string;
  idUsuario: number;
  usuario: string | null;
  proveedor: string | null;
  periodo: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  total: number;
  quiebre: number;
  critico: number;
  alerta: number;
  ok: number;
  notas: string;
}

const COLUMNAS = sql`h.rowid AS id, DATE_FORMAT(h.tms, '%Y-%m-%d %H:%i:%s') AS fecha, h.fk_user,
  u.login, h.nombre_proveedor, h.periodo, DATE_FORMAT(h.fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
  DATE_FORMAT(h.fecha_fin, '%Y-%m-%d') AS fecha_fin, h.total_productos, h.cnt_quiebre, h.cnt_critico,
  h.cnt_alerta, h.cnt_ok, h.notas`;

const aResumen = (f: Fila): ResumenAnalisis => ({
  id: Number(f.id),
  fecha: texto(f.fecha),
  idUsuario: Number(f.fk_user ?? 0),
  usuario: texto(f.login) || null,
  proveedor: texto(f.nombre_proveedor) || null,
  periodo: texto(f.periodo),
  fechaInicio: texto(f.fecha_inicio) || null,
  fechaFin: texto(f.fecha_fin) || null,
  total: Number(f.total_productos ?? 0),
  quiebre: Number(f.cnt_quiebre ?? 0),
  critico: Number(f.cnt_critico ?? 0),
  alerta: Number(f.cnt_alerta ?? 0),
  ok: Number(f.cnt_ok ?? 0),
  notas: texto(f.notas),
});

/** Historial de análisis de Compras sugeridas (llx_informes_compras_historial de integros). */
@Injectable()
export class HistorialComprasSugeridasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async listar(
    q: string,
    desde: number,
    cantidad: number,
  ): Promise<{ filas: ResumenAnalisis[]; total: number }> {
    const donde =
      q === ''
        ? sql`1 = 1`
        : sql`(h.notas LIKE ${`%${q}%`} OR h.nombre_proveedor LIKE ${`%${q}%`} OR u.login LIKE ${`%${q}%`})`;
    const [r] = await this.db.execute(sql`
      SELECT ${COLUMNAS}
      FROM ${t('informes_compras_historial')} h
      LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user
      WHERE ${donde}
      ORDER BY h.tms DESC, h.rowid DESC
      LIMIT ${cantidad} OFFSET ${desde}`);
    const [c] = await this.db.execute(sql`
      SELECT COUNT(*) AS n FROM ${t('informes_compras_historial')} h
      LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user
      WHERE ${donde}`);
    return {
      filas: (r as unknown as Fila[]).map(aResumen),
      total: Number((c as unknown as Fila[])[0]?.n ?? 0),
    };
  }

  async uno(
    ejecutor: LegacyEjecutor | null,
    id: number,
  ): Promise<(ResumenAnalisis & { detalle: string }) | null> {
    const [r] = await (ejecutor ?? this.db).execute(sql`
      SELECT ${COLUMNAS}, h.detalle
      FROM ${t('informes_compras_historial')} h
      LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user
      WHERE h.rowid = ${id}
      ${ejecutor ? sql`FOR UPDATE` : sql``}`);
    const f = (r as unknown as Fila[])[0];
    return f ? { ...aResumen(f), detalle: texto(f.detalle) } : null;
  }

  async insertar(
    tx: LegacyEjecutor,
    a: {
      idUsuario: number;
      ahora: string;
      periodo: string;
      fechaInicio: string | null;
      fechaFin: string | null;
      total: number;
      quiebre: number;
      critico: number;
      alerta: number;
      ok: number;
      notas: string;
      detalle: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('informes_compras_historial')} (tms, fk_user, fk_soc, nombre_proveedor, periodo,
        fecha_inicio, fecha_fin, total_productos, cnt_quiebre, cnt_critico, cnt_alerta, cnt_ok, notas, detalle)
      VALUES (${a.ahora}, ${a.idUsuario}, NULL, NULL, ${a.periodo}, ${a.fechaInicio}, ${a.fechaFin},
        ${a.total}, ${a.quiebre}, ${a.critico}, ${a.alerta}, ${a.ok}, ${a.notas}, ${a.detalle})`);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('informes_compras_historial')} WHERE rowid = ${id}`);
  }

  /** integrosAuditoriaAgregar de compras_sugeridas_historial (sin evento; el documento es el análisis). */
  async auditar(
    tx: LegacyEjecutor,
    a: {
      id: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('compras_sugeridas_historial', '/custom/integros/src/commande/comprasSugeridas.php#historial',
        'compras_sugeridas_historial', ${a.id}, NULL, ${a.idUsuario}, ${a.ahora},
        ${JSON.stringify(a.cambios)})`);
  }
}
