import { Injectable } from '@nestjs/common';
import { type PermisoDolibarr, PermisosRepositorio } from './permisos.repositorio.js';

/**
 * Módulos de Dolibarr cuyos permisos carga apipos para los usuarios del POS
 * (UsuariosService::MODULO_INTEGROSPOS, MODULO_INTEGROSAPK y MODULO_INTEGROS).
 */
export const MODULOS_PERMISOS_POS = ['integrospos', 'iapk', 'integros'];

/**
 * Corrige apipos (B1): Dolibarr guarda `subperms = NULL` en los permisos sin
 * subpermiso, y apipos lo comparaba con `''` de forma estricta, así que nadie
 * tenía `tieneDerecho('lire', '')`. Aquí NULL cuenta como ''.
 */
function coincide(permiso: PermisoDolibarr, perms: string, subperms: string): boolean {
  return permiso.perms === perms && (permiso.subperms ?? '') === subperms;
}

@Injectable()
export class PermisosService {
  constructor(private readonly permisos: PermisosRepositorio) {}

  /**
   * Réplica de `Usuario::tieneDerecho($perms, $subperms)` de apipos.
   *
   * - Revisa los permisos de integrospos, iapk e integros, directos o por
   *   grupo, **sin distinguir el módulo**: `tieneDerecho('lire', '')` es
   *   verdadero si el usuario tiene `lire` en cualquiera de los tres.
   * - La comparación distingue mayúsculas, como `===` en PHP. Por eso se
   *   compara aquí y no en SQL, donde la collation de MySQL las ignora.
   * - `subperms` NULL equivale a `''` (ver `coincide`).
   */
  async tieneDerecho(idUsuario: number, perms: string, subperms: string): Promise<boolean> {
    const directos = await this.permisos.directos(idUsuario, MODULOS_PERMISOS_POS);
    if (directos.some((p) => coincide(p, perms, subperms))) {
      return true;
    }
    const deGrupos = await this.permisos.porGrupos(idUsuario, MODULOS_PERMISOS_POS);
    return deGrupos.some((p) => coincide(p, perms, subperms));
  }
}
