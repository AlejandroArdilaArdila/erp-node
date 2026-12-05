/**
 * Lo que auth necesita de otros dominios, como contratos propios: auth no importa `pos` ni
 * `terceros` (así esos dominios sí pueden importar auth sin dependencias circulares). Los
 * implementa la aplicación (`apps/api/src/auth/fuentes-auth.module.ts`) con los servicios de
 * esos dominios.
 */

/** Terminal POS del usuario (pos). */
export interface TerminalParaAuth {
  id: number;
  /** Otro usuario la tiene abierta. */
  enUso: boolean;
}

/** Estado de caja del usuario al iniciar sesión (pos, réplica de AuthService::estadoCaja). */
export interface EstadoCajaParaAuth {
  apertura: boolean;
  cierre: boolean;
  continuar: boolean;
}

/** Caja del POS: terminal asignada y estado de caja (lo implementa `CajaService` de pos). */
export abstract class CajaParaAuth {
  abstract terminalDeUsuario(idUsuario: number): Promise<TerminalParaAuth | null>;
  abstract estadoCaja(idUsuario: number): Promise<EstadoCajaParaAuth>;
}

/** Proveedores (terceros): los asignados a un usuario y la clave del portal de proveedores. */
export abstract class ProveedoresParaAuth {
  /** Se devuelven tal cual en la respuesta del login y de getUsersOne. */
  abstract proveedoresAsignados(idUsuario: number): Promise<unknown[]>;
  abstract apiKeyValida(apiKey: string): Promise<boolean>;
}
