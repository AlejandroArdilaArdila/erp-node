import { HttpException, HttpStatus } from '@nestjs/common';

/** Lo mínimo del usuario autenticado que necesita la regla (UsuarioAutenticado de auth). */
export interface UsuarioConRol {
  id: number;
  admin: boolean;
}

export const MENSAJE_OTRO_USUARIO = 'No tiene permiso para consultar los datos de otro usuario.';

/** El usuario autenticado puede ver los datos de `idSolicitado`: es él mismo o es administrador. */
export function puedeVerUsuario(actual: UsuarioConRol, idSolicitado: number): boolean {
  return actual.admin || actual.id === idSolicitado;
}

/**
 * Regla del ADR 0008: un endpoint que recibe un id de usuario solo entrega sus
 * datos al dueño de la DOLAPIKEY o a un administrador. Si no, 403.
 * (Corrige apipos, que confiaba en el id que mandaba el cliente.)
 *
 * Vive en @erp/shared y no en el dominio auth para que cualquier dominio la use
 * sin importar `@erp/domain/auth` (auth importa pos y terceros: sería un ciclo).
 */
export function exigirAccesoAUsuario(actual: UsuarioConRol, idSolicitado: number): void {
  if (!puedeVerUsuario(actual, idSolicitado)) {
    throw new HttpException({ message: MENSAJE_OTRO_USUARIO }, HttpStatus.FORBIDDEN);
  }
}
