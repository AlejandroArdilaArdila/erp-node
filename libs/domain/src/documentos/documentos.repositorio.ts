import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;

export interface ArchivoIndexado {
  nombre: string;
  fecha: string | null;
  /** Nombre de quien lo subió (solo para mostrar). */
  autor: string | null;
}

/**
 * Índice de documentos de Dolibarr (llx_ecm_files), como addFileIntoDatabaseIndex y
 * deleteFileFromDatabaseIndex. El nombre del autor se lee de llx_user solo para mostrarlo (este
 * dominio no puede importar auth, que lo usa).
 */
@Injectable()
export class DocumentosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async indexados(carpeta: string, entity: number): Promise<ArchivoIndexado[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT e.filename, DATE_FORMAT(e.date_c, '%Y-%m-%d %H:%i:%s') AS fecha,
                 COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstname, u.lastname)), ''), u.login) AS autor
          FROM ${t('ecm_files')} e LEFT JOIN ${t('user')} u ON u.rowid = e.fk_user_c
          WHERE e.filepath = ${carpeta} AND e.entity = ${entity}`,
    );
    return filas.map((f) => ({
      nombre: texto(f.filename) ?? '',
      fecha: texto(f.fecha),
      autor: texto(f.autor),
    }));
  }

  async indexar(
    ej: LegacyEjecutor,
    a: {
      carpeta: string;
      nombre: string;
      nombreOriginal: string;
      tipoObjeto: string;
      idObjeto: number;
      idAutor: number;
      entity: number;
      ahora: string;
    },
  ): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('ecm_files')} WHERE filepath = ${a.carpeta} AND filename = ${a.nombre} AND entity = ${a.entity}`);
    await ej.execute(sql`
      INSERT INTO ${t('ecm_files')} (label, entity, filepath, filename, src_object_type, src_object_id,
        fullpath_orig, gen_or_uploaded, date_c, fk_user_c, position)
      VALUES (${a.nombre.slice(0, 128)}, ${a.entity}, ${a.carpeta}, ${a.nombre}, ${a.tipoObjeto},
        ${a.idObjeto}, ${a.nombreOriginal}, 'uploaded', ${a.ahora}, ${a.idAutor}, 0)`);
  }

  async quitar(carpeta: string, nombre: string, entity: number): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM ${t('ecm_files')} WHERE filepath = ${carpeta} AND filename = ${nombre} AND entity = ${entity}`);
  }

  /**
   * La carpeta cambió de nombre (validar un documento en borrador: (PROV12) → PO2612-0001), como
   * CommandeFournisseur::valid: los archivos que empiezan por la ref vieja toman la nueva.
   */
  async moverCarpeta(a: {
    origen: string;
    destino: string;
    refVieja: string;
    refNueva: string;
    entity: number;
  }): Promise<void> {
    await this.db.execute(sql`
      UPDATE ${t('ecm_files')}
         SET filename = CONCAT(${a.refNueva}, SUBSTR(filename, ${a.refVieja.length + 1})), filepath = ${a.destino}
       WHERE filepath = ${a.origen} AND entity = ${a.entity} AND LEFT(filename, ${a.refVieja.length}) = ${a.refVieja}`);
    await this.db.execute(sql`
      UPDATE ${t('ecm_files')} SET filepath = ${a.destino}
       WHERE filepath = ${a.origen} AND entity = ${a.entity}`);
  }

  /** El índice de toda una carpeta (el objeto se eliminó). */
  async quitarCarpeta(carpeta: string, entity: number): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM ${t('ecm_files')} WHERE filepath = ${carpeta} AND entity = ${entity}`);
  }
}
