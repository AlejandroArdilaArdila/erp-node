import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

export interface PlantillaFila {
  id: number;
  entidad: number;
  tipoPlantilla: string;
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
  predeterminada: boolean;
  activa: boolean;
  privada: boolean;
  idUsuario: number | null;
  posicion: number;
  modulo: string;
}

export interface DatosPlantilla {
  tipoPlantilla: string;
  nombre: string;
  asunto: string;
  contenido: string;
  adjuntar: boolean;
  activa: boolean;
  privada: boolean;
  posicion: number;
}

/**
 * Plantillas de correo del ERP clásico (llx_c_email_templates): las mismas que usa su
 * "Plantillas de correo", de la entidad o de todas (entity 0), públicas o del usuario.
 */
@Injectable()
export class PlantillasCorreoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private aPlantilla(f: Fila): PlantillaFila {
    return {
      id: n(f.rowid),
      entidad: n(f.entity),
      tipoPlantilla: s(f.type_template),
      nombre: s(f.label),
      asunto: s(f.topic),
      contenido: s(f.content),
      adjuntar: s(f.joinfiles) === '1',
      predeterminada: n(f.defaultfortype) === 1,
      activa: n(f.active) === 1,
      privada: n(f.private) === 1,
      idUsuario: f.fk_user === null || f.fk_user === undefined ? null : n(f.fk_user),
      posicion: n(f.position),
      modulo: s(f.module),
    };
  }

  private visibles(entidad: number, idUsuario: number): SQL {
    // Sin las de fábrica de Dolibarr (entity 0, nombre «(Clave)» y textos por traducir).
    return sql`entity IN (0, ${entidad}) AND (private = 0 OR fk_user = ${idUsuario})
      AND (lang IS NULL OR lang = '' OR lang IN ('es_CO', 'es_ES'))
      AND NOT (entity = 0 AND label LIKE '(%')`;
  }

  /** Plantillas de esos tipos que el usuario puede ver (activas o no). */
  async deTipos(entidad: number, idUsuario: number, tipos: string[]): Promise<PlantillaFila[]> {
    if (tipos.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT rowid, entity, module, type_template, label, topic, content, joinfiles,
                 defaultfortype, active, private, fk_user, position
          FROM ${t('c_email_templates')}
          WHERE ${this.visibles(entidad, idUsuario)}
            AND type_template IN (${sql.join(
              tipos.map((x) => sql`${x}`),
              sql`, `,
            )})
          ORDER BY position ASC, label ASC, rowid ASC`,
    );
    return filas.map((f) => this.aPlantilla(f));
  }

  async una(
    id: number,
    entidad: number,
    idUsuario: number,
    ej: LegacyEjecutor = this.db,
    bloquear = false,
  ): Promise<PlantillaFila | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, entity, module, type_template, label, topic, content, joinfiles,
                 defaultfortype, active, private, fk_user, position
          FROM ${t('c_email_templates')}
          WHERE rowid = ${id} AND ${this.visibles(entidad, idUsuario)}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
      ej,
    );
    return f ? this.aPlantilla(f) : null;
  }

  async nombreUsado(
    entidad: number,
    tipoPlantilla: string,
    nombre: string,
    exceptoId: number,
  ): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('c_email_templates')}
          WHERE entity IN (0, ${entidad}) AND type_template = ${tipoPlantilla} AND label = ${nombre}
            AND rowid <> ${exceptoId} LIMIT 1`,
    );
    return !!f;
  }

  async crear(
    ej: LegacyEjecutor,
    entidad: number,
    idUsuario: number,
    d: DatosPlantilla,
    ahora: string,
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('c_email_templates')}
            (entity, module, type_template, lang, private, fk_user, datec, label, position,
             defaultfortype, enabled, active, topic, joinfiles, content)
          VALUES (${entidad}, 'erp', ${d.tipoPlantilla}, '', ${d.privada ? 1 : 0},
                  ${d.privada ? idUsuario : null}, ${ahora}, ${d.nombre}, ${d.posicion}, 0, '1',
                  ${d.activa ? 1 : 0}, ${d.asunto}, ${d.adjuntar ? '1' : '0'}, ${d.contenido})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editar(
    ej: LegacyEjecutor,
    id: number,
    idUsuario: number,
    d: DatosPlantilla,
  ): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('c_email_templates')}
          SET type_template = ${d.tipoPlantilla}, label = ${d.nombre}, topic = ${d.asunto},
              content = ${d.contenido}, joinfiles = ${d.adjuntar ? '1' : '0'},
              active = ${d.activa ? 1 : 0}, private = ${d.privada ? 1 : 0},
              fk_user = ${d.privada ? idUsuario : null}, position = ${d.posicion}
          WHERE rowid = ${id}`,
    );
  }

  async eliminar(id: number): Promise<void> {
    await this.db.execute(sql`DELETE FROM ${t('c_email_templates')} WHERE rowid = ${id}`);
  }

  /** Deja `id` como la única predeterminada de su tipo. */
  async fijarPredeterminada(
    ej: LegacyEjecutor,
    entidad: number,
    tipoPlantilla: string,
    id: number,
  ): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('c_email_templates')} SET defaultfortype = IF(rowid = ${id}, 1, 0)
          WHERE entity IN (0, ${entidad}) AND type_template = ${tipoPlantilla}
          ORDER BY rowid`,
    );
  }

  async quitarPredeterminada(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('c_email_templates')} SET defaultfortype = 0 WHERE rowid = ${id}`,
    );
  }
}
