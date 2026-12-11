import { Inject, Injectable } from '@nestjs/common';
import {
  ConsultasPdoLegado,
  LEGACY_DB,
  type LegacyDb,
  PREFIJO_LEGADO,
  usuarios,
  usuariosExtrafields,
} from '@erp/database';
import type { CredencialesDolibarr } from '@erp/dolibarr';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { nombreVisible, type UsuarioAutenticado } from './usuario-autenticado.js';

export interface FiltroApiKey {
  /** Valores posibles de llx_user.api_key (texto plano y cifrado). */
  apiKeys: string[];
  /** Limitar a estas entidades (Dolibarr multicompañía). Sin valor = todas. */
  entidades?: number[];
}

/** Nombre y apellido tal como están en llx_user (pueden ser NULL). */
export interface NombreUsuario {
  id: number;
  login: string;
  nombre: string | null;
  apellido: string | null;
  /** Solo en nombresPorIds (para firmar correos). */
  email?: string | null;
}

/** Usuario con los datos que necesita el login (incluye credenciales: NO exponer). */
export interface UsuarioParaLogin extends UsuarioAutenticado {
  statut: number;
  credenciales: CredencialesDolibarr;
  /** llx_user.api_key tal como está guardada (cifrada o en texto plano). */
  apiKeyGuardada: string | null;
}

/**
 * Columnas que NUNCA salen en una respuesta. apipos ocultaba pass,
 * pass_crypted y api_key; erp-node también oculta pass_temp (contraseña
 * temporal), que apipos exponía en /me. Ver docs/adr/0005.
 */
const COLUMNAS_OCULTAS = ['pass', 'pass_crypted', 'pass_temp', 'api_key'];

const camposUsuario = {
  rowid: usuarios.rowid,
  login: usuarios.login,
  firstname: usuarios.firstname,
  lastname: usuarios.lastname,
  admin: usuarios.admin,
  entity: usuarios.entity,
};

type FilaUsuario = {
  rowid: number;
  login: string;
  firstname: string | null;
  lastname: string | null;
  admin: number;
  entity: number;
};

function aUsuario(fila: FilaUsuario): UsuarioAutenticado {
  return {
    id: fila.rowid,
    login: fila.login,
    nombre: nombreVisible(fila.firstname, fila.lastname, fila.login),
    admin: fila.admin === 1,
    entity: entidadDeTrabajo(fila.entity),
    // Superadministrador de Dolibarr: administrador de todas las entidades (entity = 0).
    superadmin: fila.admin === 1 && fila.entity === 0,
  };
}

/**
 * Entidad en la que trabaja el usuario. El superadministrador de Dolibarr tiene entity = 0 ("todas
 * las entidades") y trabaja en la entidad 1 ($conf->entity). Usar el 0 como filtro dejaba fuera
 * los datos de la entidad 1 (p. ej. "El tercero no existe" para todos los terceros).
 */
export function entidadDeTrabajo(entity: number): number {
  return entity > 0 ? entity : 1;
}

/**
 * Acceso a llx_user. Es el ÚNICO lugar del dominio auth que conoce la tabla;
 * el resto trabaja con `UsuarioAutenticado`.
 */
@Injectable()
export class UsuariosRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly consultasPdo: ConsultasPdoLegado,
  ) {}

  async buscarActivoPorApiKey({
    apiKeys,
    entidades,
  }: FiltroApiKey): Promise<UsuarioAutenticado | null> {
    const [fila] = await this.db
      .select(camposUsuario)
      .from(usuarios)
      .where(
        and(
          eq(usuarios.statut, 1),
          inArray(usuarios.apiKey, apiKeys),
          entidades ? inArray(usuarios.entity, entidades) : undefined,
        ),
      )
      .limit(1);
    return fila ? aUsuario(fila) : null;
  }

  /**
   * Nombre y apellido de los usuarios dados, sin filtrar estado ni entidad
   * (como una relación belongsTo de Eloquent). Los ids que no existen no
   * aparecen en el resultado.
   */
  /**
   * Usuario activo (statut 1) dueño de ese PIN de autorización
   * (llx_user_extrafields.pin_admin, con índice único).
   */
  async activoPorPin(pin: string): Promise<NombreUsuario | null> {
    const [fila] = await this.db
      .select({
        rowid: usuarios.rowid,
        login: usuarios.login,
        firstname: usuarios.firstname,
        lastname: usuarios.lastname,
      })
      .from(usuariosExtrafields)
      .innerJoin(usuarios, eq(usuarios.rowid, usuariosExtrafields.fkObject))
      .where(and(eq(usuariosExtrafields.pinAdmin, pin), eq(usuarios.statut, 1)))
      .limit(1);
    return fila
      ? { id: fila.rowid, login: fila.login, nombre: fila.firstname, apellido: fila.lastname }
      : null;
  }

  async nombresPorIds(ids: number[]): Promise<NombreUsuario[]> {
    if (ids.length === 0) {
      return [];
    }
    const filas = await this.db
      .select({
        rowid: usuarios.rowid,
        login: usuarios.login,
        firstname: usuarios.firstname,
        lastname: usuarios.lastname,
        email: usuarios.email,
      })
      .from(usuarios)
      .where(inArray(usuarios.rowid, ids));
    return filas.map((f) => ({
      id: f.rowid,
      login: f.login,
      nombre: f.firstname,
      apellido: f.lastname,
      email: f.email,
    }));
  }

  /** Usuarios activos de la entidad (y los de todas las entidades), por nombre. */
  async activos(entity: number): Promise<NombreUsuario[]> {
    const filas = await this.db
      .select({
        rowid: usuarios.rowid,
        login: usuarios.login,
        firstname: usuarios.firstname,
        lastname: usuarios.lastname,
      })
      .from(usuarios)
      .where(and(eq(usuarios.statut, 1), inArray(usuarios.entity, [0, entity])))
      .orderBy(asc(usuarios.firstname), asc(usuarios.lastname), asc(usuarios.login));
    return filas.map((f) => ({
      id: f.rowid,
      login: f.login,
      nombre: f.firstname,
      apellido: f.lastname,
    }));
  }

  /** De esos ids, los usuarios activos (statut 1), en orden de id. */
  async idsActivosEntre(ids: number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const filas = await this.db
      .select({ rowid: usuarios.rowid })
      .from(usuarios)
      .where(and(eq(usuarios.statut, 1), inArray(usuarios.rowid, ids)))
      .orderBy(asc(usuarios.rowid));
    return filas.map((f) => f.rowid);
  }

  /**
   * Usuarios activos de la entidad que son administradores o tienen el permiso (directo o por
   * grupo), en orden de id. Sin el permiso en llx_rights_def, ninguno.
   */
  async idsConPermiso(
    entity: number,
    modulo: string,
    perms: string,
    subperms: string,
  ): Promise<number[]> {
    const P = (t: string) => sql.raw(`${PREFIJO_LEGADO}${t}`);
    const [derechos] = await this.db.execute(sql`
      SELECT id FROM ${P('rights_def')}
       WHERE module = ${modulo} AND perms = ${perms} AND subperms = ${subperms}
         AND entity IN (0, ${entity})
       ORDER BY entity DESC LIMIT 1`);
    const derecho = (derechos as unknown as Array<{ id: number }>)[0];
    if (!derecho) return [];
    const [filas] = await this.db.execute(sql`
      SELECT DISTINCT u.rowid FROM ${P('user')} u
        LEFT JOIN ${P('user_rights')} ur
               ON ur.fk_user = u.rowid AND ur.fk_id = ${derecho.id} AND ur.entity IN (0, ${entity})
        LEFT JOIN ${P('usergroup_user')} gu ON gu.fk_user = u.rowid
        LEFT JOIN ${P('usergroup_rights')} gr
               ON gr.fk_usergroup = gu.fk_usergroup AND gr.fk_id = ${derecho.id}
              AND gr.entity IN (0, ${entity})
       WHERE u.statut = 1 AND u.entity IN (0, ${entity})
         AND (u.admin = 1 OR ur.fk_id IS NOT NULL OR gr.fk_id IS NOT NULL)
       ORDER BY u.rowid`);
    return (filas as unknown as Array<{ rowid: number }>).map((f) => Number(f.rowid));
  }

  /** Usuario por id, sin filtrar estado (como `tokenable` de Sanctum). */
  async buscarPorId(id: number): Promise<UsuarioParaLogin | null> {
    return this.buscarConCredenciales(eq(usuarios.rowid, id));
  }

  /** Usuario por login en las entidades 0 y 1 (como AuthService::login de apipos). */
  async buscarParaLogin(login: string): Promise<UsuarioParaLogin | null> {
    return this.buscarConCredenciales(
      and(eq(usuarios.login, login), inArray(usuarios.entity, [0, 1])),
    );
  }

  /**
   * Fila completa de llx_user, sin columnas sensibles, con los tipos que
   * entregaba Eloquent (respuesta de GET /me).
   */
  async filaPublica(id: number): Promise<Record<string, unknown> | null> {
    const [fila] = await this.consultasPdo.filas(
      `SELECT * FROM \`${PREFIJO_LEGADO}user\` WHERE rowid = ? LIMIT 1`,
      [id],
    );
    if (!fila) {
      return null;
    }
    for (const columna of COLUMNAS_OCULTAS) {
      delete fila[columna];
    }
    return fila;
  }

  private async buscarConCredenciales(
    condicion: ReturnType<typeof and>,
  ): Promise<UsuarioParaLogin | null> {
    const [fila] = await this.db
      .select({
        ...camposUsuario,
        statut: usuarios.statut,
        pass: usuarios.pass,
        passCrypted: usuarios.passCrypted,
        apiKey: usuarios.apiKey,
      })
      .from(usuarios)
      .where(condicion)
      .limit(1);
    if (!fila) {
      return null;
    }
    return {
      ...aUsuario(fila),
      statut: fila.statut,
      credenciales: { passCrypted: fila.passCrypted, passPlano: fila.pass },
      apiKeyGuardada: fila.apiKey,
    };
  }
}
