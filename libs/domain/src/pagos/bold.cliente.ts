import { Injectable, Logger } from '@nestjs/common';

/** Respuesta de Bold: [status HTTP, JSON] (0 si no hubo conexión). */
export type RespuestaBold = [number, Record<string, unknown>];

/**
 * Llamadas HTTP a Bold y al servidor WSS del POS (llamarBold / avisarCajero de
 * apipos). Separado del servicio para reemplazarlo en las pruebas.
 */
@Injectable()
export class BoldCliente {
  private readonly logger = new Logger(BoldCliente.name);

  async llamar(
    metodo: 'get' | 'post',
    url: string,
    llave: string,
    cuerpo?: unknown,
  ): Promise<RespuestaBold> {
    try {
      const respuesta = await fetch(url, {
        method: metodo.toUpperCase(),
        headers: {
          Authorization: `x-api-key ${llave}`,
          Accept: 'application/json',
          ...(metodo === 'post' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(metodo === 'post' ? { body: JSON.stringify(cuerpo ?? {}) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
      const texto = await respuesta.text();
      let json: unknown;
      try {
        json = JSON.parse(texto);
      } catch {
        json = null;
      }
      return [
        respuesta.status,
        json !== null && typeof json === 'object'
          ? (json as Record<string, unknown>)
          : { respuesta: texto },
      ];
    } catch (error) {
      // Corrige apipos: no se devuelve el texto interno de la excepción.
      this.logger.warn(`Error llamando a Bold ${new URL(url).pathname} (${(error as Error).name})`);
      return [0, { errors: [{ message: 'Sin conexion con Bold.' }] }];
    }
  }

  /** POST <WSS_URL>/wss/emitir-evento con la DOLAPIKEY indicada (3 s, sin propagar errores). */
  async emitirWss(base: string, apiKey: string, cuerpo: unknown): Promise<void> {
    try {
      await fetch(`${base.replace(/\/+$/, '')}/wss/emitir-evento`, {
        method: 'POST',
        headers: {
          DOLAPIKEY: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(3_000),
      });
    } catch (error) {
      this.logger.warn(`No se pudo avisar por WSS el pago Bold (${(error as Error).name})`);
    }
  }
}
