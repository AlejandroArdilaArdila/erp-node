import { Injectable, Logger } from '@nestjs/common';
import { ApiKeyService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { TiempoRealRepositorio } from './tiempo-real.repositorio.js';

/** Un aviso a los POS: evento de Socket.IO, tipo (create/modify/delete…) y datos. */
export interface AvisoPos {
  /** Nombre del evento (TerminalCambiada, TerceroCambiado…). */
  evento: string;
  tipo: string;
  /** Columna `entity` de la cola (terminal, tercero…). */
  entidad: string;
  datos: Record<string, unknown>;
}

/** Los eventos que el POS no recibió en tiempo real quedan en cola 48 h (encolarEvento.php). */
const VIGENCIA_COLA_MS = 48 * 3_600_000;

/** Escapa texto para los mensajes HTML de los avisos (el POS los pinta como toast). */
export const escaparHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/**
 * Avisos de cambios del ERP a los POS (integrospos_wss_emit_* + backend/encolarEvento.php de
 * integrospos): POST al WSS `/wss/emitir-evento` para el usuario configurado en
 * INTEGROSPOS_WSS_API_KEY y, si no lo recibió en tiempo real, el evento queda en
 * llx_integrospos_wss_events para entregárselo al conectarse.
 *
 * Con INTEGROSPOS_WSS_EXTERNO no se avisa (lo hace el WSS externo), igual que integrospos.
 *
 * Corrige integrospos: emitía con la api_key de quien editaba (si no tenía, no avisaba nada).
 * Siempre se llama DESPUÉS del commit (CLAUDE.md, concurrencia 1).
 */
@Injectable()
export class AvisosPosService {
  private readonly logger = new Logger(AvisosPosService.name);

  constructor(
    private readonly repositorio: TiempoRealRepositorio,
    private readonly apiKeys: ApiKeyService,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Envía el aviso en segundo plano: nunca hace fallar la operación que lo origina. Con una función,
   * se arma después del commit; si devuelve null no se avisa.
   */
  avisar(aviso: AvisoPos | (() => Promise<AvisoPos | null>)): void {
    void (async () => {
      const a = typeof aviso === 'function' ? await aviso() : aviso;
      // null: no hay nada que avisar (p. ej. un producto que el POS no vende).
      if (a) await this.emitir(a);
    })().catch((e: unknown) =>
      this.logger.warn(`No se pudo avisar a los POS: ${(e as Error).message}`),
    );
  }

  /** API key del receptor WSS (descifrada) y su dueño, si es un usuario activo. */
  private async receptorWss(): Promise<{ apiKey: string; usuario: UsuarioAutenticado | null }> {
    const c = await this.constantes.valores(['INTEGROSPOS_WSS_API_KEY']);
    // dolibarr_set_const guarda cifradas (dolcrypt) las constantes terminadas en _KEY: hay que
    // descifrarla, como getDolGlobalString. Sin esto ningún aviso llegaba al POS ("sin destinatario").
    const apiKey = (
      descifrarDolibarr(c.get('INTEGROSPOS_WSS_API_KEY') ?? '', this.config.dolibarrInstanceKey) ??
      ''
    ).trim();
    return { apiKey, usuario: apiKey ? await this.apiKeys.usuarioPorApiKey(apiKey) : null };
  }

  /** Usuario que recibe los eventos (INTEGROSPOS_WSS_API_KEY), para mostrarlo en la configuración. */
  async receptor(): Promise<{ configurada: boolean; usuario: UsuarioAutenticado | null }> {
    const r = await this.receptorWss();
    return { configurada: r.apiKey !== '', usuario: r.usuario };
  }

  /**
   * integrospos_wss_reasignar_cola: los eventos encolados pasan al dueño de la API key actual (al
   * cambiarla). -1 si la API key no es de un usuario activo.
   */
  async reasignarCola(): Promise<number> {
    const { usuario } = await this.receptorWss();
    return usuario ? this.repositorio.reasignarEventos(usuario.id) : -1;
  }

  async emitir(aviso: AvisoPos): Promise<void> {
    const c = await this.constantes.valores(['INTEGROSPOS_WSS_EXTERNO']);
    // Con un WSS externo, los avisos los manda ese servidor (como los triggers de integrospos).
    if ((c.get('INTEGROSPOS_WSS_EXTERNO') ?? '').trim() !== '') return;
    const { apiKey, usuario: destino } = await this.receptorWss();
    if (!destino) {
      this.logger.warn(
        `${aviso.evento} sin destinatario: configure INTEGROSPOS_WSS_API_KEY con un usuario activo.`,
      );
      return;
    }
    let enviados: string[] = [];
    try {
      const r = await fetch(`${this.config.wssUrl.replace(/\/+$/, '')}/wss/emitir-evento`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ usuarios: [destino.id], evento: aviso.evento, datos: aviso.datos }),
        signal: AbortSignal.timeout(3_000),
      });
      const cuerpo = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        resultados?: { enviados?: unknown[] };
      };
      if (!cuerpo.ok) this.logger.warn(`El WSS no aceptó ${aviso.evento} (${aviso.tipo}).`);
      enviados = (cuerpo.resultados?.enviados ?? []).map((x) => String(x));
    } catch (e) {
      this.logger.warn(`WSS no disponible para ${aviso.evento} (${(e as Error).name}).`);
    }
    if (!enviados.includes(String(destino.id))) {
      const vence = formatearFechaHora(new Date(this.reloj.ahora().getTime() + VIGENCIA_COLA_MS));
      await this.repositorio.encolarEvento({
        evento: aviso.evento,
        tipo: aviso.tipo,
        entidad: aviso.entidad,
        payload: JSON.stringify(aviso.datos),
        idUsuario: destino.id,
        vence,
      });
    }
  }
}
