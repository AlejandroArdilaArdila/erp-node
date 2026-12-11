import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const fecha = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const d = (x: number) => String(x).padStart(2, '0');
    return `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())} ${d(v.getHours())}:${d(v.getMinutes())}:${d(v.getSeconds())}`;
  }
  return s(v).slice(0, 19);
};
const afectadas = (r: unknown) => (r as { affectedRows?: number }).affectedRows ?? 0;

export const ESTADOS_ENVIO = ['pendiente', 'enviando', 'enviado', 'fallido', 'cancelado'] as const;
export type EstadoEnvio = (typeof ESTADOS_ENVIO)[number];

/** Adjunto guardado: la ruta es relativa a la carpeta de documentos. */
export interface AdjuntoGuardado {
  nombre: string;
  ruta: string;
  bytes: number;
  tipo: string;
}

export interface EnvioFila {
  id: number;
  entidad: number;
  idCuenta: number | null;
  tipo: string;
  idDocumento: number | null;
  refDocumento: string;
  remitente: string;
  para: string[];
  cc: string[];
  cco: string[];
  asunto: string;
  adjuntos: AdjuntoGuardado[];
  estado: EstadoEnvio;
  intentos: number;
  proximoIntento: string | null;
  ultimoError: string;
  idMensaje: string;
  lote: string;
  idUsuario: number | null;
  creado: string;
  enviado: string | null;
}

export interface NuevoEnvio {
  entidad: number;
  idCuenta: number;
  tipo: string;
  idDocumento: number | null;
  refDocumento: string;
  remitente: string;
  para: string[];
  cc: string[];
  cco: string[];
  asunto: string;
  cuerpo: string;
  adjuntos: AdjuntoGuardado[];
  lote: string | null;
  idUsuario: number | null;
  ahora: string;
}

export interface FiltroEnvios {
  desde: string;
  hasta: string;
  estado: EstadoEnvio | null;
  tipo: string | null;
}

const lista = (v: unknown): string[] =>
  s(v)
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');

function adjuntos(v: unknown): AdjuntoGuardado[] {
  try {
    const a = JSON.parse(s(v) || '[]') as unknown;
    return Array.isArray(a) ? (a as AdjuntoGuardado[]) : [];
  } catch {
    return [];
  }
}

/** Sin el cuerpo: la grilla no lo necesita y puede ser grande. */
const COLUMNAS = sql.raw(
  `rowid, entity, fk_cuenta, tipo, fk_documento, ref_documento, remitente, para, cc, cco, asunto,
   adjuntos, estado, intentos, proximo_intento, ultimo_error, id_mensaje, lote, fk_user,
   date_creation, date_envio`,
);

/** Cola e historial de correos (llx_erp_correo_envio). */
@Injectable()
export class EnviosCorreoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private aEnvio(f: Fila): EnvioFila {
    return {
      id: n(f.rowid),
      entidad: n(f.entity),
      idCuenta: f.fk_cuenta === null ? null : n(f.fk_cuenta),
      tipo: s(f.tipo),
      idDocumento: f.fk_documento === null ? null : n(f.fk_documento),
      refDocumento: s(f.ref_documento),
      remitente: s(f.remitente),
      para: lista(f.para),
      cc: lista(f.cc),
      cco: lista(f.cco),
      asunto: s(f.asunto),
      adjuntos: adjuntos(f.adjuntos),
      estado: s(f.estado) as EstadoEnvio,
      intentos: n(f.intentos),
      proximoIntento: fecha(f.proximo_intento),
      ultimoError: s(f.ultimo_error),
      idMensaje: s(f.id_mensaje),
      lote: s(f.lote),
      idUsuario: f.fk_user === null ? null : n(f.fk_user),
      creado: fecha(f.date_creation) ?? '',
      enviado: fecha(f.date_envio),
    };
  }

  async insertar(d: NuevoEnvio): Promise<number> {
    const [r] = await this.db.execute(
      sql`INSERT INTO ${t('erp_correo_envio')}
            (entity, fk_cuenta, tipo, fk_documento, ref_documento, remitente, para, cc, cco,
             asunto, cuerpo, adjuntos, estado, intentos, lote, fk_user, date_creation)
          VALUES (${d.entidad}, ${d.idCuenta}, ${d.tipo}, ${d.idDocumento},
                  ${d.refDocumento || null}, ${d.remitente}, ${d.para.join(', ')},
                  ${d.cc.length ? d.cc.join(', ') : null}, ${d.cco.length ? d.cco.join(', ') : null},
                  ${d.asunto}, ${d.cuerpo}, ${d.adjuntos.length ? JSON.stringify(d.adjuntos) : null},
                  'pendiente', 0, ${d.lote}, ${d.idUsuario}, ${d.ahora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async uno(id: number, entidad: number | null): Promise<EnvioFila | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS} FROM ${t('erp_correo_envio')}
          WHERE rowid = ${id} ${entidad === null ? sql`` : sql`AND entity = ${entidad}`}`,
    );
    return f ? this.aEnvio(f) : null;
  }

  async cuerpo(id: number): Promise<string> {
    const [f] = await this.filas(
      sql`SELECT cuerpo FROM ${t('erp_correo_envio')} WHERE rowid = ${id}`,
    );
    return s(f?.cuerpo);
  }

  /** Ids listos para enviar, en orden de llegada. */
  async listos(ahora: string, limite: number): Promise<number[]> {
    const filas = await this.filas(
      sql`SELECT rowid FROM ${t('erp_correo_envio')}
          WHERE estado = 'pendiente' AND (proximo_intento IS NULL OR proximo_intento <= ${ahora})
          ORDER BY rowid LIMIT ${limite}`,
    );
    return filas.map((f) => n(f.rowid));
  }

  /**
   * Toma el envío para mandarlo (solo si sigue pendiente: dos instancias no lo mandan dos veces).
   * Mientras se envía, `proximo_intento` guarda cuándo se tomó.
   */
  async tomar(id: number, ahora: string): Promise<boolean> {
    const [r] = await this.db.execute(
      sql`UPDATE ${t('erp_correo_envio')} SET estado = 'enviando', proximo_intento = ${ahora}
          WHERE rowid = ${id} AND estado = 'pendiente'`,
    );
    return afectadas(r) === 1;
  }

  /** Los que quedaron "enviando" desde antes de `antes` (el proceso se cayó) vuelven a la cola. */
  async recuperarAtascados(antes: string): Promise<number> {
    const [r] = await this.db.execute(
      sql`UPDATE ${t('erp_correo_envio')} SET estado = 'pendiente', proximo_intento = NULL
          WHERE estado = 'enviando' AND proximo_intento < ${antes}`,
    );
    return afectadas(r);
  }

  async marcarEnviado(
    id: number,
    d: { ahora: string; idMensaje: string | null; idCuenta: number; remitente: string },
  ): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('erp_correo_envio')}
          SET estado = 'enviado', intentos = intentos + 1, date_envio = ${d.ahora},
              proximo_intento = NULL, ultimo_error = NULL, id_mensaje = ${d.idMensaje},
              fk_cuenta = ${d.idCuenta}, remitente = ${d.remitente}
          WHERE rowid = ${id}`,
    );
  }

  async marcarFallo(
    id: number,
    d: { estado: 'pendiente' | 'fallido'; intentos: number; proximo: string | null; error: string },
  ): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('erp_correo_envio')}
          SET estado = ${d.estado}, intentos = ${d.intentos}, proximo_intento = ${d.proximo},
              ultimo_error = ${d.error.slice(0, 1000)}
          WHERE rowid = ${id}`,
    );
  }

  /** Cancela un envío que todavía no sale. */
  async cancelar(id: number, entidad: number): Promise<boolean> {
    const [r] = await this.db.execute(
      sql`UPDATE ${t('erp_correo_envio')} SET estado = 'cancelado', proximo_intento = NULL
          WHERE rowid = ${id} AND entity = ${entidad} AND estado = 'pendiente'`,
    );
    return afectadas(r) === 1;
  }

  private donde(entidad: number, f: FiltroEnvios): SQL {
    return sql`entity = ${entidad}
      AND date_creation >= ${`${f.desde} 00:00:00`} AND date_creation <= ${`${f.hasta} 23:59:59`}
      ${f.tipo ? sql`AND tipo = ${f.tipo}` : sql``}`;
  }

  async listar(
    entidad: number,
    f: FiltroEnvios,
    limite: number,
  ): Promise<{ filas: EnvioFila[]; conteos: Record<string, number> }> {
    const filas = await this.filas(
      sql`SELECT ${COLUMNAS} FROM ${t('erp_correo_envio')}
          WHERE ${this.donde(entidad, f)} ${f.estado ? sql`AND estado = ${f.estado}` : sql``}
          ORDER BY rowid DESC LIMIT ${limite}`,
    );
    const conteos = await this.filas(
      sql`SELECT estado, COUNT(*) AS n FROM ${t('erp_correo_envio')}
          WHERE ${this.donde(entidad, f)} GROUP BY estado`,
    );
    return {
      filas: filas.map((x) => this.aEnvio(x)),
      conteos: Object.fromEntries(conteos.map((c) => [s(c.estado), n(c.n)])),
    };
  }

  /** Envíos de un lote (envío masivo), en el orden en que se encolaron; los de un usuario o todos. */
  async porLote(entidad: number, lote: string, idUsuario: number | null): Promise<EnvioFila[]> {
    const filas = await this.filas(
      sql`SELECT ${COLUMNAS} FROM ${t('erp_correo_envio')}
          WHERE entity = ${entidad} AND lote = ${lote}
          ${idUsuario === null ? sql`` : sql`AND fk_user = ${idUsuario}`}
          ORDER BY rowid LIMIT 2000`,
    );
    return filas.map((x) => this.aEnvio(x));
  }

  /** Envíos de un documento, el más reciente primero. */
  async porDocumento(entidad: number, tipo: string, idDocumento: number): Promise<EnvioFila[]> {
    const filas = await this.filas(
      sql`SELECT ${COLUMNAS} FROM ${t('erp_correo_envio')}
          WHERE entity = ${entidad} AND tipo = ${tipo} AND fk_documento = ${idDocumento}
          ORDER BY rowid DESC LIMIT 100`,
    );
    return filas.map((x) => this.aEnvio(x));
  }
}
