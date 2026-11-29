import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

/** Usuario y permisos de un módulo para configuracionUsuario (apipos). */
@Injectable()
export class ConfiguracionUsuarioRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async usuario(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT u.rowid, u.login, u.pass_crypted, u.api_key, u.admin, u.firstname, u.lastname,
              (SELECT e.pin_admin FROM ${P}user_extrafields e WHERE e.fk_object = u.rowid ORDER BY e.rowid LIMIT 1) AS pin_admin
         FROM ${P}user u WHERE u.rowid = ?`,
      [id],
    );
    return f ?? null;
  }

  /** Catálogo de permisos del módulo (rights_def), en orden de id. */
  catalogo(modulo: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT perms, subperms FROM ${P}rights_def WHERE module = ? ORDER BY id`,
      [modulo],
    );
  }

  /** Permisos del módulo que el usuario tiene directos o por sus grupos. */
  otorgados(idUsuario: number, modulo: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT r.perms, r.subperms FROM ${P}user_rights ur
         INNER JOIN ${P}rights_def r ON r.id = ur.fk_id
        WHERE ur.fk_user = ? AND r.module = ?
       UNION ALL
       SELECT r.perms, r.subperms FROM ${P}usergroup_user gu
         INNER JOIN ${P}usergroup_rights gr ON gr.fk_usergroup = gu.fk_usergroup
         INNER JOIN ${P}rights_def r ON r.id = gr.fk_id
        WHERE gu.fk_user = ? AND r.module = ?`,
      [idUsuario, modulo, idUsuario, modulo],
    );
  }
}
