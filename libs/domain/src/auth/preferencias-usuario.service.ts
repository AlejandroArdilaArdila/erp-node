import { Injectable } from '@nestjs/common';
import { PreferenciasUsuarioRepositorio } from './preferencias-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

/**
 * Preferencias de la aplicación web por usuario (orden del tablero, columnas de grillas…). Solo
 * claves que empiezan por `ERP_WEB_`, para no pisar las de Dolibarr que viven en la misma tabla.
 * El valor lo arma y valida el dominio que la usa; aquí solo se limita el tamaño.
 */
export const PREFIJO_PREFERENCIA = 'ERP_WEB_';
const MAX_VALOR = 20_000;

@Injectable()
export class PreferenciasUsuarioService {
  constructor(private readonly repositorio: PreferenciasUsuarioRepositorio) {}

  leer(usuario: UsuarioAutenticado, clave: string): Promise<string | null> {
    return this.repositorio.leer(usuario.id, usuario.entity, validarClave(clave));
  }

  async guardar(usuario: UsuarioAutenticado, clave: string, valor: string): Promise<void> {
    if (valor.length > MAX_VALOR) throw new Error(`Preferencia ${clave} demasiado grande`);
    await this.repositorio.guardar(usuario.id, usuario.entity, validarClave(clave), valor);
  }

  async borrar(usuario: UsuarioAutenticado, clave: string): Promise<void> {
    await this.repositorio.borrar(usuario.id, usuario.entity, validarClave(clave));
  }
}

function validarClave(clave: string): string {
  if (!clave.startsWith(PREFIJO_PREFERENCIA) || clave.length > 180) {
    throw new Error(`Clave de preferencia inválida: ${clave}`);
  }
  return clave;
}
