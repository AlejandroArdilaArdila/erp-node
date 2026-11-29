import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { phpString, phpTrim } from '@erp/shared';
import { UsuariosRepositorio } from './usuarios.repositorio.js';

/** Respuesta de POST pos/autorizacion (UsuariosService::autorizarPin de apipos). */
export type RespuestaAutorizacionPin =
  { message: string; status: 1 } | { message: string; nombre: string; status: 0 };

/**
 * `$userId == $rowid` de PHP 8 para lo que manda el POS: número, texto
 * numérico o booleano. Un texto no numérico nunca es igual a un entero.
 */
function mismoUsuario(valor: unknown, rowid: number): boolean {
  if (typeof valor === 'number') return valor === rowid;
  if (typeof valor === 'boolean') return valor === (rowid !== 0);
  if (typeof valor === 'string') {
    const texto = phpTrim(valor);
    return texto !== '' && Number.isFinite(Number(texto)) && Number(texto) === rowid;
  }
  return false;
}

/**
 * Autorización por PIN del POS: un supervisor digita su PIN para aprobar una
 * acción restringida del cajero (abrir cajón, reimprimir, devolución...).
 */
@Injectable()
export class AutorizacionPinService {
  constructor(private readonly usuarios: UsuariosRepositorio) {}

  /**
   * Portado de UsuariosService::autorizarPin (apipos). El permiso `backend`
   * lo exige el controlador (409, como apipos).
   *
   * Corrige apipos (ADR 0008):
   * - un PIN vacío no autoriza: apipos buscaba `pin_admin = ''` y aprobaba con
   *   el usuario que tuviera el PIN en blanco;
   * - solo autoriza el PIN de un usuario activo: apipos aceptaba el de un
   *   usuario dado de baja.
   */
  async autorizar(entrada: Record<string, unknown>): Promise<RespuestaAutorizacionPin> {
    const pin = phpString(entrada.pin);
    const usuario = pin === '' ? null : await this.usuarios.activoPorPin(pin);

    if (!usuario) {
      if ('bandera' in entrada) return { message: 'Pin no encontrado', status: 1 };
      throw new HttpException({ message: 'Pin no autorizado' }, HttpStatus.CONFLICT);
    }
    if (mismoUsuario(entrada.user, usuario.id)) {
      return { message: 'Pin valido para este usuario', status: 1 };
    }
    return {
      message: 'Pin valido',
      nombre: phpTrim(`${usuario.nombre ?? ''} ${usuario.apellido ?? ''}`),
      status: 0,
    };
  }
}
