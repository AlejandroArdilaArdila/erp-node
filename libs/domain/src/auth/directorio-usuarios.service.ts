import { Injectable } from '@nestjs/common';
import { type NombreUsuario, UsuariosRepositorio } from './usuarios.repositorio.js';

export type { NombreUsuario };

/**
 * Datos públicos de los usuarios de Dolibarr para otros dominios, que no
 * pueden consultar llx_user directamente. Nunca expone credenciales.
 */
@Injectable()
export class DirectorioUsuariosService {
  constructor(private readonly usuarios: UsuariosRepositorio) {}

  /** Nombre y apellido por id. Los ids repetidos se consultan una sola vez. */
  async nombresPorIds(ids: number[]): Promise<Map<number, NombreUsuario>> {
    const unicos = [...new Set(ids)];
    const encontrados = await this.usuarios.nombresPorIds(unicos);
    return new Map(encontrados.map((u) => [u.id, u]));
  }

  /** Usuarios activos de la entidad (para elegir comerciales, responsables…). */
  activos(entity: number): Promise<NombreUsuario[]> {
    return this.usuarios.activos(entity);
  }

  /** De esos ids, los usuarios activos, en orden de id. */
  idsActivosEntre(ids: number[]): Promise<number[]> {
    return this.usuarios.idsActivosEntre([...new Set(ids)]);
  }

  /**
   * Usuarios activos que pueden usar un permiso de Dolibarr ("modulo.perms.subperms"): los
   * administradores y quienes lo tienen directo o por grupo. Para elegir a quién avisar.
   */
  idsConPermiso(entity: number, permiso: string): Promise<number[]> {
    const [modulo = '', perms = '', subperms = ''] = permiso.split('.');
    return this.usuarios.idsConPermiso(entity, modulo, perms, subperms);
  }
}
