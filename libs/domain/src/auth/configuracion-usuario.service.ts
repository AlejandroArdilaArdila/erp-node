import { Injectable, Logger } from '@nestjs/common';
import { ConfiguracionApkService } from '@erp/domain/configuracion';
import { AppConfig, phpEntero, phpEsFalso, phpTrim } from '@erp/shared';
import { ConfiguracionUsuarioRepositorio } from './configuracion-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

const MODULO_INTEGROSAPK = 'iapk';
const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';

/**
 * GET integrosone/configuracionUsuario (ConfiguracionUsuarioService de
 * apipos, réplica de configuracionUsuario() del módulo integrosapk).
 */
@Injectable()
export class ConfiguracionUsuarioService {
  private readonly logger = new Logger(ConfiguracionUsuarioService.name);

  constructor(
    private readonly repositorio: ConfiguracionUsuarioRepositorio,
    private readonly apk: ConfiguracionApkService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Configuración del usuario de la DOLAPIKEY: sus datos de acceso (los mismos
   * que apipos, para el ingreso sin conexión de la APK), permisos iapk, setup,
   * métodos de pago y almacenes.
   *
   * Corrige apipos (S16): el aviso por WebSocket ("Configuración usuarios
   * actualizada") llevaba el hash de la clave, la api_key y el PIN de
   * supervisor del usuario a TODOS los conectados (solo funcionaba con
   * administradores: el WSS rechaza "all" a los demás). Ahora el aviso va sin
   * esos campos, y solo se envía cuando el WSS lo aceptaría (administrador).
   */
  async obtener(actual: UsuarioAutenticado, apiKey: string) {
    const [fila, catalogo, otorgados, setup, almacenes] = await Promise.all([
      this.repositorio.usuario(actual.id),
      this.repositorio.catalogo(MODULO_INTEGROSAPK),
      this.repositorio.otorgados(actual.id, MODULO_INTEGROSAPK),
      this.apk.setup(),
      this.apk.almacenes(),
    ]);
    const usuarios = fila
      ? [
          {
            rowid: phpEntero(fila.rowid),
            login: fila.login,
            pass_crypted: fila.pass_crypted,
            api_key: fila.api_key,
            admin: phpEntero(fila.admin ?? 0) === 1,
            fullname: phpTrim(`${texto(fila.firstname)} ${texto(fila.lastname)}`),
            pin_admin: phpEsFalso(fila.pin_admin ?? null) ? 0 : fila.pin_admin,
            permisos: this.permisos(phpEntero(fila.admin ?? 0) === 1, catalogo, otorgados),
          },
        ]
      : [];
    const resultado = {
      ok: true,
      total: usuarios.length,
      usuarios,
      setup,
      metodos: await this.apk.metodosPago(setup),
      almacenes,
    };
    if (actual.admin) {
      const seguros = usuarios.map(
        ({ pass_crypted: _c, api_key: _k, pin_admin: _p, ...resto }) => resto,
      );
      void this.emitirWss(apiKey, { ...resultado, usuarios: seguros });
    }
    return resultado;
  }

  /** obtenerParaProveedor de apipos: solo el setup, sin aviso por WebSocket. */
  async paraProveedor() {
    return {
      ok: true,
      total: 0,
      usuarios: [],
      setup: await this.apk.setup(),
      metodos: [],
      almacenes: [],
    };
  }

  /** mapaPermisosApk: todo true si es admin; si no, el catálogo cruzado con lo otorgado. */
  private permisos(
    admin: boolean,
    catalogo: Record<string, unknown>[],
    otorgados: Record<string, unknown>[],
  ): Record<string, boolean> | [] {
    const permisos: Record<string, boolean> = {};
    const clave = (p: Record<string, unknown>) => `${texto(p.perms)}|${texto(p.subperms)}`;
    const tiene = new Set(otorgados.map(clave));
    for (const p of catalogo) permisos[texto(p.perms)] = admin || tiene.has(clave(p));
    // Un arreglo vacío de PHP se codifica como [] (no {}).
    return Object.keys(permisos).length > 0 ? permisos : [];
  }

  private async emitirWss(apiKey: string, result: unknown): Promise<void> {
    try {
      await fetch(`${this.config.wssUrl.replace(/\/+$/, '')}/wss/emitir-evento`, {
        method: 'POST',
        headers: {
          DOLAPIKEY: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          usuarios: 'all',
          evento: 'update',
          datos: { mensaje: 'Configuración usuarios actualizada', result },
        }),
        signal: AbortSignal.timeout(3_000),
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo emitir el evento de configuracionUsuario por WebSocket (${(error as Error).name})`,
      );
    }
  }
}
