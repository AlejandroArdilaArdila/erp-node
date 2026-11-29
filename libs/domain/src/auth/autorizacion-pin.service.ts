import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { phpString, phpTrim, Reloj } from '@erp/shared';
import { UsuariosRepositorio } from './usuarios.repositorio.js';

/** Constante (llx_const) con los intentos fallidos permitidos; 0 = sin límite. */
export const CONSTANTE_MAX_INTENTOS_PIN = 'INTEGROSPOS_PIN_MAX_INTENTOS';
/** Minutos que queda bloqueada la autorización por PIN después de agotar los intentos. */
export const CONSTANTE_MINUTOS_BLOQUEO_PIN = 'INTEGROSPOS_PIN_MINUTOS_BLOQUEO';
const MAX_INTENTOS_POR_DEFECTO = 5;
const MINUTOS_BLOQUEO_POR_DEFECTO = 5;

/** Entero >= 0 de la constante, o el valor por defecto si no existe o no es un número. */
function enteroDeConstante(valor: string | undefined, porDefecto: number): number {
  const n = Number(valor?.trim());
  return valor !== undefined && valor.trim() !== '' && Number.isInteger(n) && n >= 0
    ? n
    : porDefecto;
}

interface Intentos {
  fallidos: number;
  /** epoch ms hasta el que está bloqueado (0 = no). */
  bloqueadoHasta: number;
}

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
  /**
   * Intentos fallidos por usuario de la DOLAPIKEY (el cajero que digita el PIN).
   * En memoria del proceso: erp-node corre en un solo proceso por cliente (PM2).
   */
  private readonly intentos = new Map<number, Intentos>();

  constructor(
    private readonly usuarios: UsuariosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de UsuariosService::autorizarPin (apipos). El permiso `backend`
   * lo exige el controlador (409, como apipos).
   *
   * Corrige apipos (ADR 0008):
   * - un PIN vacío no autoriza: apipos buscaba `pin_admin = ''` y aprobaba con
   *   el usuario que tuviera el PIN en blanco;
   * - solo autoriza el PIN de un usuario activo: apipos aceptaba el de un
   *   usuario dado de baja.
   * - S10: limita los intentos fallidos por cajero (`INTEGROSPOS_PIN_MAX_INTENTOS`,
   *   5 por defecto, 0 = sin límite). Al agotarlos responde 429 durante
   *   `INTEGROSPOS_PIN_MINUTOS_BLOQUEO` minutos (5 por defecto); un PIN válido
   *   reinicia la cuenta. apipos permitía probar PIN sin límite.
   */
  async autorizar(
    entrada: Record<string, unknown>,
    idCajero: number,
  ): Promise<RespuestaAutorizacionPin> {
    const ahora = this.reloj.ahora().getTime();
    const previo = this.intentos.get(idCajero);
    if (previo && previo.bloqueadoHasta > ahora) throw this.bloqueado(previo.bloqueadoHasta, ahora);

    const pin = phpString(entrada.pin);
    const usuario = pin === '' ? null : await this.usuarios.activoPorPin(pin);

    if (!usuario) {
      await this.registrarFallo(idCajero, ahora);
      if ('bandera' in entrada) return { message: 'Pin no encontrado', status: 1 };
      throw new HttpException({ message: 'Pin no autorizado' }, HttpStatus.CONFLICT);
    }
    this.intentos.delete(idCajero);
    if (mismoUsuario(entrada.user, usuario.id)) {
      return { message: 'Pin valido para este usuario', status: 1 };
    }
    return {
      message: 'Pin valido',
      nombre: phpTrim(`${usuario.nombre ?? ''} ${usuario.apellido ?? ''}`),
      status: 0,
    };
  }

  private async registrarFallo(idCajero: number, ahora: number): Promise<void> {
    const valores = await this.constantes.valores([
      CONSTANTE_MAX_INTENTOS_PIN,
      CONSTANTE_MINUTOS_BLOQUEO_PIN,
    ]);
    const maximo = enteroDeConstante(
      valores.get(CONSTANTE_MAX_INTENTOS_PIN),
      MAX_INTENTOS_POR_DEFECTO,
    );
    if (maximo === 0) return;
    const previo = this.intentos.get(idCajero);
    // Un bloqueo vencido empieza una cuenta nueva.
    const fallidos = (previo && previo.bloqueadoHasta === 0 ? previo.fallidos : 0) + 1;
    if (fallidos < maximo) {
      this.intentos.set(idCajero, { fallidos, bloqueadoHasta: 0 });
      return;
    }
    const minutos = enteroDeConstante(
      valores.get(CONSTANTE_MINUTOS_BLOQUEO_PIN),
      MINUTOS_BLOQUEO_POR_DEFECTO,
    );
    this.intentos.set(idCajero, {
      fallidos,
      bloqueadoHasta: ahora + Math.max(minutos, 1) * 60_000,
    });
  }

  private bloqueado(hasta: number, ahora: number): HttpException {
    const minutos = Math.ceil((hasta - ahora) / 60_000);
    return new HttpException(
      {
        message: `Demasiados intentos de PIN fallidos. Intente de nuevo en ${minutos} minuto${minutos === 1 ? '' : 's'}.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
