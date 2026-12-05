import { timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { descifrarDolibarr } from '@erp/dolibarr';
import { ApiKeyService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig } from '@erp/shared';

/** Usuario de una conexión o petición del servidor de tiempo real (el `user` del wss). */
export interface UsuarioWss {
  id: number;
  login: string;
  nombre: string;
  admin: number;
  /** Dueño de INTEGROSPOS_WSS_API_KEY (servidor local del POS). */
  receptor: boolean;
}

/** Igual que CACHE_TTL del wss (60 s): una API key válida no se vuelve a consultar en ese lapso. */
const VIGENCIA_CACHE_MS = 60_000;

/**
 * Autenticación del servidor de tiempo real por API key (DOLAPIKEY).
 *
 * Corrige el wss: validaba cada conexión con un POST a
 * custom/integrospos/validateApiKey.php, que descifra la api_key de TODOS los
 * usuarios activos en cada llamada. Aquí se busca directo en la base, con la
 * misma regla (usuario activo, sin filtrar entidad) y el mismo indicador
 * `receptor` (la clave es la configurada en INTEGROSPOS_WSS_API_KEY).
 */
@Injectable()
export class AutenticacionWssService {
  private readonly cache = new Map<string, { usuario: UsuarioWss; hasta: number }>();

  constructor(
    private readonly apiKeys: ApiKeyService,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  /** Usuario dueño de la API key, o null (sin clave, clave inválida o usuario inactivo). */
  async usuarioPorApiKey(apiKey: unknown): Promise<UsuarioWss | null> {
    if (typeof apiKey !== 'string' || apiKey === '') return null;
    const enCache = this.cache.get(apiKey);
    if (enCache && Date.now() < enCache.hasta) return enCache.usuario;

    const r = await this.apiKeys.validar(apiKey);
    if (!r.ok) return null; // como el wss: los rechazos no se guardan en caché
    const usuario: UsuarioWss = { ...r.user, receptor: await this.esReceptor(apiKey.trim()) };
    this.cache.set(apiKey, { usuario, hasta: Date.now() + VIGENCIA_CACHE_MS });
    this.limpiarVencidos();
    return usuario;
  }

  /** hash_equals(getDolGlobalString('INTEGROSPOS_WSS_API_KEY'), apiKey) de validateApiKey.php. */
  private async esReceptor(apiKey: string): Promise<boolean> {
    const valores = await this.constantes.valores(['INTEGROSPOS_WSS_API_KEY']);
    const guardada = descifrarDolibarr(
      valores.get('INTEGROSPOS_WSS_API_KEY') ?? '',
      this.config.dolibarrInstanceKey,
    );
    if (!guardada) return false;
    const a = Buffer.from(guardada, 'utf8');
    const b = Buffer.from(apiKey, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private limpiarVencidos(): void {
    if (this.cache.size < 1000) return;
    const ahora = Date.now();
    for (const [clave, { hasta }] of this.cache) if (hasta <= ahora) this.cache.delete(clave);
  }
}
