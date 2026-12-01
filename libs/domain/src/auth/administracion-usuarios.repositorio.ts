import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { TIPO_TOKENABLE } from './tokens.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Fila del listado de usuarios. Nunca trae claves, api_key ni PIN. */
export interface UsuarioFila {
  id: number;
  login: string;
  nombre: string | null;
  apellido: string | null;
  correo: string | null;
  cargo: string | null;
  admin: boolean;
  empleado: boolean;
  activo: boolean;
  ultimoIngreso: string | null;
}

/** Ficha completa del usuario (lo que se ve y edita). */
export interface UsuarioFicha extends UsuarioFila {
  telefono: string | null;
  movil: string | null;
  idSupervisor: number | null;
  supervisor: string | null;
  creado: string | null;
  modificado: string | null;
  ultimoCambioClave: string | null;
  grupos: string[];
}

/** Campos que se pueden escribir (crear y editar). */
export interface DatosUsuario {
  login: string;
  nombre: string | null;
  apellido: string | null;
  correo: string | null;
  telefono: string | null;
  movil: string | null;
  cargo: string | null;
  admin: boolean;
  empleado: boolean;
  idSupervisor: number | null;
}

/** Columna de la base → campo de DatosUsuario (para escribir y para el detalle de auditoría). */
export const COLUMNAS_USUARIO: Record<keyof DatosUsuario, string> = {
  login: 'login',
  nombre: 'firstname',
  apellido: 'lastname',
  correo: 'email',
  telefono: 'office_phone',
  movil: 'user_mobile',
  cargo: 'job',
  admin: 'admin',
  empleado: 'employee',
  idSupervisor: 'fk_user',
};

/**
 * Tablas con datos PROPIOS del usuario (permisos, grupos, preferencias, favoritos, disposición del
 * inicio de Dolibarr, sesiones): se
 * borran junto con él, como hace User::delete de Dolibarr, y no cuentan como registros. La columna
 * es la que apunta al usuario. Todo lo demás que apunte a él (facturas, movimientos, nómina, cajas,
 * auditoría…) son registros que generó o en los que participa: impide eliminarlo.
 */
export const TABLAS_PROPIAS: Record<string, string> = {
  user_rights: 'fk_user',
  usergroup_user: 'fk_user',
  user_param: 'fk_user',
  bookmark: 'fk_user',
  boxes: 'fk_user',
  user_clicktodial: 'fk_user',
  user_alert: 'fk_user',
  oauth_token: 'fk_user',
  integros_user_token: 'fk_user',
  user_extrafields: 'fk_object',
};

type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

function aFila(f: Fila): UsuarioFila {
  return {
    id: n(f.id),
    login: texto(f.login) ?? '',
    nombre: texto(f.nombre),
    apellido: texto(f.apellido),
    correo: texto(f.correo),
    cargo: texto(f.cargo),
    admin: n(f.admin) === 1,
    empleado: n(f.empleado) === 1,
    activo: n(f.statut) === 1,
    ultimoIngreso: texto(f.ultimoIngreso),
  };
}

const CAMPOS_FILA = sql`u.rowid AS id, u.login, u.firstname AS nombre, u.lastname AS apellido,
  u.email AS correo, u.job AS cargo, u.admin, u.employee AS empleado, u.statut,
  DATE_FORMAT(u.datelastlogin, '%Y-%m-%d %H:%i:%s') AS ultimoIngreso`;

/** Acceso a llx_user para la administración de usuarios de la aplicación web. */
@Injectable()
export class AdministracionUsuariosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Ejecutor para lecturas fuera de una transacción. */
  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async listar(entity: number): Promise<UsuarioFila[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${CAMPOS_FILA} FROM ${t('user')} u
          WHERE u.entity IN (0, ${entity})
          ORDER BY u.statut DESC, u.lastname, u.firstname, u.login`,
    );
    return filas.map(aFila);
  }

  async ficha(ej: LegacyEjecutor, id: number, entity: number): Promise<UsuarioFicha | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${CAMPOS_FILA}, u.office_phone AS telefono, u.user_mobile AS movil,
                 u.fk_user AS idSupervisor,
                 COALESCE(NULLIF(TRIM(CONCAT_WS(' ', s.firstname, s.lastname)), ''), s.login) AS supervisor,
                 DATE_FORMAT(u.datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(u.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 DATE_FORMAT(u.datelastpassvalidation, '%Y-%m-%d %H:%i:%s') AS ultimoCambioClave
          FROM ${t('user')} u
          LEFT JOIN ${t('user')} s ON s.rowid = u.fk_user
          WHERE u.rowid = ${id} AND u.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const grupos = await this.filas(
      ej,
      sql`SELECT g.nom FROM ${t('usergroup_user')} gu JOIN ${t('usergroup')} g ON g.rowid = gu.fk_usergroup
          WHERE gu.fk_user = ${id} ORDER BY g.nom`,
    );
    return {
      ...aFila(f),
      telefono: texto(f.telefono),
      movil: texto(f.movil),
      idSupervisor: f.idSupervisor === null || n(f.idSupervisor) === 0 ? null : n(f.idSupervisor),
      supervisor: texto(f.supervisor),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
      ultimoCambioClave: texto(f.ultimoCambioClave),
      grupos: grupos.map((g) => texto(g.nom) ?? ''),
    };
  }

  /** ¿Otro usuario (de la entidad o de la 0, como valida Dolibarr) ya usa ese login? */
  async loginEnUso(ej: LegacyEjecutor, login: string, entity: number, excepto: number | null) {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('user')}
          WHERE login = ${login} AND entity IN (0, ${entity}) AND rowid <> ${excepto ?? 0}`,
    );
    return n(f?.n) > 0;
  }

  /** ¿El supervisor existe en la entidad? */
  async existeUsuario(ej: LegacyEjecutor, id: number, entity: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    return n(f?.n) > 0;
  }

  /** Administradores activos, sin contar a `excepto` (para no dejar el sistema sin ninguno). */
  async otrosAdminsActivos(ej: LegacyEjecutor, entity: number, excepto: number): Promise<number> {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('user')}
          WHERE admin = 1 AND statut = 1 AND entity IN (0, ${entity}) AND rowid <> ${excepto}`,
    );
    return n(f?.n);
  }

  /** Bloquea la fila del usuario hasta el fin de la transacción (ediciones simultáneas). */
  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} FOR UPDATE`);
  }

  /** Igual que User::create: datec, login, entity y quién lo creó; los demás campos van aparte. */
  async crear(
    ej: LegacyEjecutor,
    d: DatosUsuario,
    hash: string,
    entity: number,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await ej.execute(sql`
      INSERT INTO ${t('user')} (datec, login, ldap_sid, fk_user_creat, entity, statut,
        firstname, lastname, email, office_phone, user_mobile, job, admin, employee, fk_user,
        pass_crypted, pass, datelastpassvalidation, fk_user_modif)
      VALUES (${ahora}, ${d.login}, '', ${idAutor}, ${entity}, 1,
        ${d.nombre}, ${d.apellido}, ${d.correo}, ${d.telefono}, ${d.movil}, ${d.cargo},
        ${d.admin ? 1 : 0}, ${d.empleado ? 1 : 0}, ${d.idSupervisor},
        ${hash}, NULL, ${ahora}, ${idAutor})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(ej: LegacyEjecutor, id: number, d: DatosUsuario, idAutor: number) {
    await ej.execute(sql`
      UPDATE ${t('user')} SET login = ${d.login}, firstname = ${d.nombre}, lastname = ${d.apellido},
        email = ${d.correo}, office_phone = ${d.telefono}, user_mobile = ${d.movil}, job = ${d.cargo},
        admin = ${d.admin ? 1 : 0}, employee = ${d.empleado ? 1 : 0}, fk_user = ${d.idSupervisor},
        fk_user_modif = ${idAutor}
      WHERE rowid = ${id}`);
  }

  async cambiarEstado(ej: LegacyEjecutor, id: number, activo: boolean, idAutor: number) {
    await ej.execute(sql`
      UPDATE ${t('user')} SET statut = ${activo ? 1 : 0}, fk_user_modif = ${idAutor} WHERE rowid = ${id}`);
  }

  /**
   * Igual que User::setPassword: hash nuevo, `pass` y `pass_temp` en NULL, fecha de validación y
   * `flagdelsessionsbefore` (Dolibarr cierra las sesiones abiertas antes de ese momento).
   */
  async cambiarClave(ej: LegacyEjecutor, id: number, hash: string, ahora: string, idAutor: number) {
    await ej.execute(sql`
      UPDATE ${t('user')} SET pass_crypted = ${hash}, pass = NULL, pass_temp = NULL,
        datelastpassvalidation = ${ahora}, flagdelsessionsbefore = ${ahora}, fk_user_modif = ${idAutor}
      WHERE rowid = ${id}`);
  }

  /** Cierra las sesiones del usuario (POS y web): tras desactivarlo o cambiar su clave. */
  async cerrarSesiones(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`
      DELETE FROM ${t('personal_access_tokens')}
      WHERE tokenable_type = ${TIPO_TOKENABLE} AND tokenable_id = ${id}`);
  }

  /** Borra los datos propios (TABLAS_PROPIAS), las sesiones y el usuario. */
  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    for (const [tabla, columna] of Object.entries(TABLAS_PROPIAS)) {
      await ej.execute(sql`DELETE FROM ${t(tabla)} WHERE ${sql.raw(columna)} = ${id}`);
    }
    await this.cerrarSesiones(ej, id);
    await ej.execute(sql`DELETE FROM ${t('user')} WHERE rowid = ${id}`);
  }

  /**
   * Evento de agenda automático (como el módulo de auditoría de integros: AC_USER_*, tipo
   * AC_OTH_AUTO, elemento = el usuario afectado). Nunca lleva la clave.
   */
  async registrarEvento(
    ej: LegacyEjecutor,
    e: {
      codigo: string;
      titulo: string;
      nota: string;
      idUsuario: number;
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
        ${e.idUsuario}, 'user', 1, 0)`);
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
