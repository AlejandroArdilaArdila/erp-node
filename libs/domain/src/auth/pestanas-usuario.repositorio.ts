import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;

export interface NotasUsuario {
  publica: string | null;
  privada: string | null;
}

export interface EventoUsuario {
  id: number;
  fecha: string;
  fin: string | null;
  codigo: string | null;
  tipo: string | null;
  titulo: string;
  nota: string | null;
  porcentaje: number;
  autor: string | null;
  asignado: string | null;
  tercero: string | null;
}

/** Filtro de la pestaña Eventos. */
export type FiltroEventos =
  /** Como Dolibarr: asignados al usuario (fk_user_action) o donde participa (recursos). */
  | 'asignados'
  /** Eventos sobre el usuario (creación, cambios, permisos…: elementtype = 'user'). */
  | 'sobre';

export interface TokenApi {
  id: number;
  servicio: string | null;
  /** Solo los últimos 4 caracteres; nunca el token completo. */
  terminacion: string | null;
  creado: string | null;
  vence: string | null;
  ultimoUso: string | null;
  usosMes: number;
  usosTotales: number;
  ipsPermitidas: string | null;
}

export interface ArchivoIndexado {
  id: number;
  nombre: string;
  fecha: string | null;
  autor: string | null;
}

const NOMBRE = (alias: string) =>
  sql.raw(
    `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${alias}.firstname, ${alias}.lastname)), ''), ${alias}.login)`,
  );

/** Datos de las pestañas de la ficha de usuario (Notas, Eventos, Tokens API, Documentos). */
@Injectable()
export class PestanasUsuarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async notas(id: number): Promise<NotasUsuario | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT note_public, note_private FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return f ? { publica: texto(f.note_public), privada: texto(f.note_private) } : null;
  }

  async guardarNotas(ej: LegacyEjecutor, id: number, notas: NotasUsuario, idAutor: number) {
    await ej.execute(sql`
      UPDATE ${t('user')} SET note_public = ${notas.publica}, note_private = ${notas.privada},
        fk_user_modif = ${idAutor}
      WHERE rowid = ${id}`);
  }

  async eventos(
    id: number,
    filtro: FiltroEventos,
    desde: number,
    cantidad: number,
  ): Promise<{ eventos: EventoUsuario[]; total: number }> {
    const condicion =
      filtro === 'sobre'
        ? sql`a.elementtype = 'user' AND a.fk_element = ${id}`
        : sql`(a.fk_user_action = ${id} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${id}))`;
    const [conteo, filas] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS total FROM ${t('actioncomm')} a WHERE ${condicion}`,
      ),
      this.filas(
        this.db,
        sql`SELECT a.id, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS fecha,
                   DATE_FORMAT(a.datep2, '%Y-%m-%d %H:%i:%s') AS fin, a.code AS codigo,
                   c.libelle AS tipo, a.label AS titulo, a.note AS nota, a.percent AS porcentaje,
                   ${NOMBRE('ua')} AS autor, ${NOMBRE('ub')} AS asignado, s.nom AS tercero
            FROM ${t('actioncomm')} a
            LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
            LEFT JOIN ${t('user')} ua ON ua.rowid = a.fk_user_author
            LEFT JOIN ${t('user')} ub ON ub.rowid = a.fk_user_action
            LEFT JOIN ${t('societe')} s ON s.rowid = a.fk_soc
            WHERE ${condicion}
            ORDER BY a.datep DESC, a.id DESC
            LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      eventos: filas.map((f) => ({
        id: n(f.id),
        fecha: texto(f.fecha) ?? '',
        fin: texto(f.fin),
        codigo: texto(f.codigo),
        tipo: texto(f.tipo),
        titulo: texto(f.titulo) ?? '',
        nota: texto(f.nota),
        porcentaje: n(f.porcentaje),
        autor: texto(f.autor),
        asignado: texto(f.asignado),
        tercero: texto(f.tercero),
      })),
    };
  }

  /** Tokens de llx_oauth_token del usuario; nunca el token completo. */
  async tokens(id: number, entity: number): Promise<TokenApi[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid, service, RIGHT(COALESCE(token, ''), 4) AS terminacion,
                 DATE_FORMAT(datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(expire_at, '%Y-%m-%d %H:%i:%s') AS vence,
                 DATE_FORMAT(lastaccess, '%Y-%m-%d %H:%i:%s') AS ultimo_uso,
                 apicount_month, apicount_total, restricted_ips
          FROM ${t('oauth_token')}
          WHERE fk_user = ${id} AND entity IN (0, ${entity})
          ORDER BY rowid DESC`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      servicio: texto(f.service),
      terminacion: texto(f.terminacion),
      creado: texto(f.creado),
      vence: texto(f.vence),
      ultimoUso: texto(f.ultimo_uso),
      usosMes: n(f.apicount_month),
      usosTotales: n(f.apicount_total),
      ipsPermitidas: texto(f.restricted_ips),
    }));
  }

  /** ¿Tiene clave API (DOLAPIKEY, la que usa el POS)? Nunca se devuelve la clave. */
  async tieneClaveApi(id: number): Promise<boolean> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT (api_key IS NOT NULL AND api_key <> '') AS tiene FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return n(f?.tiene) === 1;
  }

  async revocarToken(ej: LegacyEjecutor, idToken: number, idUsuario: number): Promise<number> {
    const [r] = await ej.execute(sql`
      DELETE FROM ${t('oauth_token')} WHERE rowid = ${idToken} AND fk_user = ${idUsuario}`);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  // ── Índice de documentos (llx_ecm_files), como addFileIntoDatabaseIndex de Dolibarr ─────

  async archivosIndexados(carpeta: string, entity: number): Promise<ArchivoIndexado[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT e.rowid, e.filename, DATE_FORMAT(e.date_c, '%Y-%m-%d %H:%i:%s') AS fecha,
                 ${NOMBRE('u')} AS autor
          FROM ${t('ecm_files')} e LEFT JOIN ${t('user')} u ON u.rowid = e.fk_user_c
          WHERE e.filepath = ${carpeta} AND e.entity = ${entity}`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.filename) ?? '',
      fecha: texto(f.fecha),
      autor: texto(f.autor),
    }));
  }

  async indexarArchivo(
    ej: LegacyEjecutor,
    a: {
      carpeta: string;
      nombre: string;
      nombreOriginal: string;
      idUsuario: number;
      idAutor: number;
      entity: number;
      ahora: string;
      etiqueta: string;
    },
  ): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('ecm_files')} WHERE filepath = ${a.carpeta} AND filename = ${a.nombre} AND entity = ${a.entity}`);
    await ej.execute(sql`
      INSERT INTO ${t('ecm_files')} (label, entity, filepath, filename, src_object_type, src_object_id,
        fullpath_orig, gen_or_uploaded, date_c, fk_user_c, position)
      VALUES (${a.etiqueta}, ${a.entity}, ${a.carpeta}, ${a.nombre}, 'user', ${a.idUsuario},
        ${a.nombreOriginal}, 'uploaded', ${a.ahora}, ${a.idAutor}, 0)`);
  }

  async quitarIndice(carpeta: string, nombre: string, entity: number): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM ${t('ecm_files')} WHERE filepath = ${carpeta} AND filename = ${nombre} AND entity = ${entity}`);
  }
}
