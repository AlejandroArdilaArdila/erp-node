import { HttpException, HttpStatus } from '@nestjs/common';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

export const MENSAJE_OTRO_USUARIO = 'No tiene permiso para consultar los datos de otro usuario.';

/** El usuario autenticado puede ver los datos de `idSolicitado`: es él mismo o es administrador. */
export function puedeVerUsuario(actual: UsuarioAutenticado, idSolicitado: number): boolean {
  return actual.admin || actual.id === idSolicitado;
}

/**
 * Regla del ADR 0008: un endpoint que recibe un id de usuario solo entrega sus
 * datos al dueño de la DOLAPIKEY o a un administrador. Si no, 403.
 * (Corrige apipos, que confiaba en el id que mandaba el cliente.)
 */
export function exigirAccesoAUsuario(actual: UsuarioAutenticado, idSolicitado: number): void {
  if (!puedeVerUsuario(actual, idSolicitado)) {
    throw new HttpException({ message: MENSAJE_OTRO_USUARIO }, HttpStatus.FORBIDDEN);
  }
}
