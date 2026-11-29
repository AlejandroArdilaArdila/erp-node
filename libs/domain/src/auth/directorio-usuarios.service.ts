import { Injectable } from '@nestjs/common';
import { SesionesDispositivoRepositorio } from './sesiones-dispositivo.repositorio.js';
import { type NombreUsuario, UsuariosRepositorio } from './usuarios.repositorio.js';

export type { NombreUsuario };

/**
 * Datos públicos de los usuarios de Dolibarr para otros dominios, que no
 * pueden consultar llx_user directamente. Nunca expone credenciales.
 */
@Injectable()
export class DirectorioUsuariosService {
  constructor(
    private readonly usuarios: UsuariosRepositorio,
    private readonly sesiones: SesionesDispositivoRepositorio,
  ) {}

  /** Nombre y apellido por id. Los ids repetidos se consultan una sola vez. */
  async nombresPorIds(ids: number[]): Promise<Map<number, NombreUsuario>> {
    const unicos = [...new Set(ids)];
    const encontrados = await this.usuarios.nombresPorIds(unicos);
    return new Map(encontrados.map((u) => [u.id, u]));
  }

  /**
   * Dispositivos (device_id de llx_integros_user_token) en los que el usuario
   * inició sesión alguna vez, en orden de registro. Nunca incluye tokens.
   */
  dispositivosDeUsuario(idUsuario: number): Promise<string[]> {
    return this.sesiones.dispositivosDeUsuario(idUsuario);
  }
}
