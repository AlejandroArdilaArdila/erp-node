import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Permiso de llx_rights_def (lo que Dolibarr muestra en la pestaña Permisos). */
export interface DefinicionPermiso {
  id: number;
  libelle: string | null;
  modulo: string;
  posicionModulo: number;
  familia: string | null;
  posicionFamilia: number;
  perms: string | null;
  subperms: string | null;
}

/** Usuario o grupo al que se le conceden permisos. */
export type DestinoPermisos = { tipo: 'usuario'; id: number } | { tipo: 'grupo'; id: number };

/** Qué conceder o quitar: un permiso (con sus dependencias) o todo un módulo. */
export type CriterioPermisos = { idPermiso: number } | { modulo: string };

export interface GrupoFila {
  id: number;
  nombre: string;
  nota: string | null;
  miembros: number;
  permisos: number;
  creado: string | null;
  modificado: string | null;
}

export interface MiembroGrupo {
  id: number;
  login: string;
  nombre: string;
  activo: boolean;
  admin: boolean;
}

type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const NOMBRE_USUARIO = sql`COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstname, u.lastname)), ''), u.login)`;

const ES_LEER = (col: string) => sql`${sql.raw(col)} IN ('lire', 'read')`;

/**
 * Permisos de usuarios y grupos (llx_user_rights, llx_usergroup_rights) y grupos de usuarios
 * (llx_usergroup, llx_usergroup_user), con las mismas reglas que User/UserGroup::addrights y
 * delrights de Dolibarr.
 */
@Injectable()
export class GruposPermisosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Permisos ─────────────────────────────────────────────────────────────────────────────

  async definiciones(entity: number): Promise<DefinicionPermiso[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT id, libelle, module, module_position, family, family_position, perms, subperms
          FROM ${t('rights_def')} WHERE entity = ${entity}
          ORDER BY family_position, module_position, module, id`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      libelle: texto(f.libelle),
      modulo: texto(f.module) ?? '',
      posicionModulo: n(f.module_position),
      familia: texto(f.family),
      posicionFamilia: n(f.family_position),
      perms: texto(f.perms),
      subperms: texto(f.subperms),
    }));
  }

  /**
   * Quién tiene cada permiso del módulo: los grupos (por nombre) y cuántos usuarios lo tienen
   * directamente.
   */
  async titulares(
    modulo: string,
    entity: number,
  ): Promise<Array<{ perms: string; subperms: string; grupos: string[]; usuarios: number }>> {
    const defs = await this.filas(
      this.db,
      sql`SELECT id, perms, subperms FROM ${t('rights_def')}
           WHERE module = ${modulo} AND entity = ${entity} ORDER BY id`,
    );
    if (defs.length === 0) return [];
    const ids = defs.map((d) => n(d.id));
    const grupos = await this.filas(
      this.db,
      sql`SELECT gr.fk_id, g.nom FROM ${t('usergroup_rights')} gr
            INNER JOIN ${t('usergroup')} g ON g.rowid = gr.fk_usergroup
           WHERE gr.fk_id IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )}) AND gr.entity = ${entity}
           ORDER BY g.nom`,
    );
    const usuarios = await this.filas(
      this.db,
      sql`SELECT fk_id, COUNT(DISTINCT fk_user) AS n FROM ${t('user_rights')}
           WHERE fk_id IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )}) AND entity = ${entity}
           GROUP BY fk_id`,
    );
    return defs.map((d) => ({
      perms: texto(d.perms) ?? '',
      subperms: texto(d.subperms) ?? '',
      grupos: [
        ...new Set(grupos.filter((g) => n(g.fk_id) === n(d.id)).map((g) => texto(g.nom) ?? '')),
      ],
      usuarios: n(usuarios.find((u) => n(u.fk_id) === n(d.id))?.n),
    }));
  }

  /** Ids de permisos concedidos directamente al usuario o al grupo. */
  async concedidos(ej: LegacyEjecutor, d: DestinoPermisos, entity: number): Promise<number[]> {
    const filas = await this.filas(
      ej,
      d.tipo === 'usuario'
        ? sql`SELECT fk_id FROM ${t('user_rights')} WHERE fk_user = ${d.id} AND entity = ${entity}`
        : sql`SELECT fk_id FROM ${t('usergroup_rights')} WHERE fk_usergroup = ${d.id} AND entity = ${entity}`,
    );
    return [...new Set(filas.map((f) => n(f.fk_id)))];
  }

  /** Permisos que el usuario recibe por sus grupos: id de permiso → nombres de los grupos. */
  async heredados(idUsuario: number, entity: number): Promise<Map<number, string[]>> {
    const filas = await this.filas(
      this.db,
      sql`SELECT gr.fk_id, g.nom
          FROM ${t('usergroup_user')} gu
          JOIN ${t('usergroup')} g ON g.rowid = gu.fk_usergroup
          JOIN ${t('usergroup_rights')} gr ON gr.fk_usergroup = g.rowid AND gr.entity = ${entity}
          WHERE gu.fk_user = ${idUsuario} AND gu.entity = ${entity}
          ORDER BY g.nom`,
    );
    const mapa = new Map<number, string[]>();
    for (const f of filas) {
      const id = n(f.fk_id);
      const nom = texto(f.nom) ?? '';
      const lista = mapa.get(id) ?? [];
      if (!lista.includes(nom)) lista.push(nom);
      mapa.set(id, lista);
    }
    return mapa;
  }

  /**
   * Ids de llx_rights_def que abarca una acción, con la regla de Dolibarr:
   *  - conceder un permiso agrega también el "leer" del que depende (`perms` lire/read del mismo
   *    módulo, o `subperms` lire/read del mismo perms);
   *  - quitar un "leer" quita también lo que depende de él (todo el módulo si es el leer del
   *    módulo; los subpermisos de ese perms si es un subperms leer);
   *  - con `modulo`: todos los permisos del módulo.
   */
  async idsAfectados(
    ej: LegacyEjecutor,
    accion: 'conceder' | 'quitar',
    c: CriterioPermisos,
    entity: number,
  ): Promise<number[]> {
    let condicion: SQL;
    if ('modulo' in c) {
      condicion = sql`module = ${c.modulo}`;
    } else {
      const [def] = await this.filas(
        ej,
        sql`SELECT module, perms, subperms FROM ${t('rights_def')}
            WHERE id = ${c.idPermiso} AND entity = ${entity}`,
      );
      if (!def) return [];
      const modulo = texto(def.module) ?? '';
      const perms = texto(def.perms);
      const subperms = texto(def.subperms);
      const partes: SQL[] = [sql`id = ${c.idPermiso}`];
      if (accion === 'conceder') {
        if (subperms) {
          partes.push(sql`(module = ${modulo} AND perms = ${perms} AND ${ES_LEER('subperms')})`);
        } else if (perms) {
          partes.push(
            sql`(module = ${modulo} AND ${ES_LEER('perms')} AND (subperms IS NULL OR subperms = ''))`,
          );
        }
      } else {
        if (subperms === 'lire' || subperms === 'read') {
          partes.push(sql`(module = ${modulo} AND perms = ${perms} AND subperms IS NOT NULL)`);
        }
        if (perms === 'lire' || perms === 'read') partes.push(sql`module = ${modulo}`);
      }
      condicion = sql.join(partes, sql` OR `);
    }
    const filas = await this.filas(
      ej,
      sql`SELECT id FROM ${t('rights_def')} WHERE entity = ${entity} AND (${condicion}) ORDER BY id`,
    );
    return filas.map((f) => n(f.id));
  }

  /** Concede (borra y vuelve a insertar, como Dolibarr: sin duplicados) o quita los ids. */
  async aplicar(
    ej: LegacyEjecutor,
    d: DestinoPermisos,
    accion: 'conceder' | 'quitar',
    ids: number[],
    entity: number,
  ): Promise<void> {
    if (ids.length === 0) return;
    const lista = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    const [tabla, columna] =
      d.tipo === 'usuario' ? ['user_rights', 'fk_user'] : ['usergroup_rights', 'fk_usergroup'];
    await ej.execute(sql`
      DELETE FROM ${t(tabla)} WHERE ${sql.raw(columna)} = ${d.id} AND entity = ${entity} AND fk_id IN (${lista})`);
    if (accion === 'quitar') return;
    const valores = sql.join(
      ids.map((id) => sql`(${entity}, ${d.id}, ${id})`),
      sql`, `,
    );
    await ej.execute(sql`
      INSERT INTO ${t(tabla)} (entity, ${sql.raw(columna)}, fk_id) VALUES ${valores}`);
  }

  // ── Grupos ───────────────────────────────────────────────────────────────────────────────

  async listarGrupos(entity: number): Promise<GrupoFila[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT g.rowid AS id, g.nom AS nombre, g.note AS nota,
                 DATE_FORMAT(g.datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(g.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 (SELECT COUNT(*) FROM ${t('usergroup_user')} gu WHERE gu.fk_usergroup = g.rowid) AS miembros,
                 (SELECT COUNT(*) FROM ${t('usergroup_rights')} gr WHERE gr.fk_usergroup = g.rowid) AS permisos
          FROM ${t('usergroup')} g
          WHERE g.entity IN (0, ${entity})
          ORDER BY g.nom`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      nombre: texto(f.nombre) ?? '',
      nota: texto(f.nota),
      miembros: n(f.miembros),
      permisos: n(f.permisos),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
    }));
  }

  async grupo(ej: LegacyEjecutor, id: number, entity: number): Promise<GrupoFila | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT g.rowid AS id, g.nom AS nombre, g.note AS nota,
                 DATE_FORMAT(g.datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(g.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 (SELECT COUNT(*) FROM ${t('usergroup_user')} gu WHERE gu.fk_usergroup = g.rowid) AS miembros,
                 (SELECT COUNT(*) FROM ${t('usergroup_rights')} gr WHERE gr.fk_usergroup = g.rowid) AS permisos
          FROM ${t('usergroup')} g WHERE g.rowid = ${id} AND g.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    return {
      id: n(f.id),
      nombre: texto(f.nombre) ?? '',
      nota: texto(f.nota),
      miembros: n(f.miembros),
      permisos: n(f.permisos),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
    };
  }

  async nombreEnUso(ej: LegacyEjecutor, nombre: string, entity: number, excepto: number | null) {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('usergroup')}
          WHERE nom = ${nombre} AND entity IN (0, ${entity}) AND rowid <> ${excepto ?? 0}`,
    );
    return n(f?.n) > 0;
  }

  async bloquearGrupo(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('usergroup')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async crearGrupo(
    ej: LegacyEjecutor,
    nombre: string,
    nota: string | null,
    entity: number,
    ahora: string,
  ) {
    const [r] = await ej.execute(sql`
      INSERT INTO ${t('usergroup')} (nom, note, entity, datec) VALUES (${nombre}, ${nota}, ${entity}, ${ahora})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizarGrupo(ej: LegacyEjecutor, id: number, nombre: string, nota: string | null) {
    await ej.execute(
      sql`UPDATE ${t('usergroup')} SET nom = ${nombre}, note = ${nota} WHERE rowid = ${id}`,
    );
  }

  /** Igual que UserGroup::delete: sus permisos, sus miembros y el grupo. */
  async eliminarGrupo(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('usergroup_rights')} WHERE fk_usergroup = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('usergroup_user')} WHERE fk_usergroup = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('usergroup')} WHERE rowid = ${id}`);
  }

  async miembros(ej: LegacyEjecutor, idGrupo: number): Promise<MiembroGrupo[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT u.rowid AS id, u.login, ${NOMBRE_USUARIO} AS nombre, u.statut, u.admin
          FROM ${t('usergroup_user')} gu JOIN ${t('user')} u ON u.rowid = gu.fk_user
          WHERE gu.fk_usergroup = ${idGrupo}
          ORDER BY nombre`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      login: texto(f.login) ?? '',
      nombre: texto(f.nombre) ?? '',
      activo: n(f.statut) === 1,
      admin: n(f.admin) === 1,
    }));
  }

  /** Grupos del usuario (id y nombre). */
  async gruposDeUsuario(ej: LegacyEjecutor, idUsuario: number, entity: number) {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT g.rowid AS id, g.nom AS nombre
          FROM ${t('usergroup_user')} gu JOIN ${t('usergroup')} g ON g.rowid = gu.fk_usergroup
          WHERE gu.fk_user = ${idUsuario} AND gu.entity = ${entity}
          ORDER BY g.nom`,
    );
    return filas.map((f) => ({ id: n(f.id), nombre: texto(f.nombre) ?? '' }));
  }

  /** Igual que User::SetInGroup: borra y vuelve a insertar (sin duplicados). */
  async agregarMiembro(ej: LegacyEjecutor, idGrupo: number, idUsuario: number, entity: number) {
    await this.quitarMiembro(ej, idGrupo, idUsuario, entity);
    await ej.execute(sql`
      INSERT INTO ${t('usergroup_user')} (entity, fk_user, fk_usergroup) VALUES (${entity}, ${idUsuario}, ${idGrupo})`);
  }

  async quitarMiembro(ej: LegacyEjecutor, idGrupo: number, idUsuario: number, entity: number) {
    await ej.execute(sql`
      DELETE FROM ${t('usergroup_user')}
      WHERE fk_user = ${idUsuario} AND fk_usergroup = ${idGrupo} AND entity = ${entity}`);
  }

  /** Evento de agenda del grupo (como los AC_USER_* del módulo de auditoría). */
  async registrarEventoGrupo(
    ej: LegacyEjecutor,
    e: {
      codigo: string;
      titulo: string;
      nota: string;
      idGrupo: number;
      idAutor: number;
      ahora: string;
    },
  ): Promise<void> {
    const [tipo] = await this.filas(
      ej,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return;
    const [r] = await ej.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${n(tipo.id)}, ${e.codigo},
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo.slice(0, 255)}, -1, 0, 0, '', 0,
        ${e.idGrupo}, 'usergroup', 1, 0)`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    await ej.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await ej.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, mandatory,
        transparency, answer_status)
      VALUES (${idEvento}, 'user', ${e.idAutor}, 0, 0, 0)`);
  }
}
