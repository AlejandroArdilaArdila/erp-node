import { Injectable, Logger } from '@nestjs/common';

/**
 * Llamadas HTTP al facturador electrónico (getToken y el curl de enviarFactura de Dolibarr).
 * Separado del servicio para reemplazarlo en las pruebas: las pruebas nunca llaman al real.
 *
 * Corrige Dolibarr: `CURLOPT_TIMEOUT => 0` (sin límite: un facturador colgado dejaba el lote
 * esperando para siempre). Ahora 30 s para el token y 120 s para el envío (la DIAN puede
 * tardar en validar). Si el envío vence el tiempo, el documento queda pendiente y, si la DIAN
 * sí lo recibió, el siguiente intento recibe la regla 90 "procesado anteriormente", que ya se
 * maneja.
 */

export const LIMITE_TOKEN_MS = 30_000;
export const LIMITE_ENVIO_MS = 120_000;

/** Resultado de una llamada: sin conexión, HTTP distinto de 200 o 200 con su cuerpo. */
export type RespuestaFacturador =
  | { tipo: 'conexion'; detalle: string }
  | { tipo: 'http'; status: number }
  | { tipo: 'ok'; cuerpo: unknown };

@Injectable()
export class FacturadorDianCliente {
  private readonly logger = new Logger(FacturadorDianCliente.name);

  /** POST {url}/login_check con {"username","password"}. */
  login(url: string, usuario: string, clave: string): Promise<RespuestaFacturador> {
    return this.post(
      `${url}/login_check`,
      JSON.stringify({ username: usuario, password: clave }),
      {},
      LIMITE_TOKEN_MS,
    );
  }

  /** POST {url}/{endpoint} con el JSON del documento y el token. */
  enviar(url: string, endpoint: string, json: string, token: string): Promise<RespuestaFacturador> {
    return this.post(
      `${url}/${endpoint}`,
      json,
      { Authorization: `Bearer ${token}` },
      LIMITE_ENVIO_MS,
    );
  }

  private async post(
    url: string,
    cuerpo: string,
    cabeceras: Record<string, string>,
    limiteMs: number,
  ): Promise<RespuestaFacturador> {
    let respuesta: Response;
    try {
      respuesta = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...cabeceras },
        body: cuerpo,
        redirect: 'follow',
        signal: AbortSignal.timeout(limiteMs),
      });
    } catch (error) {
      // Sin la URL ni el cuerpo en el log (llevan credenciales o el token).
      const nombre = error instanceof Error ? error.name : 'error';
      const causa =
        error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
      this.logger.warn(`Sin conexión con el facturador ${new URL(url).pathname}: ${nombre}`);
      return {
        tipo: 'conexion',
        detalle:
          nombre === 'TimeoutError'
            ? `Sin respuesta del facturador en ${limiteMs / 1000} s`
            : `Sin conexión con el facturador${causa}`,
      };
    }
    const texto = await respuesta.text().catch(() => '');
    if (respuesta.status !== 200) return { tipo: 'http', status: respuesta.status };
    try {
      return { tipo: 'ok', cuerpo: JSON.parse(texto) as unknown };
    } catch {
      return { tipo: 'ok', cuerpo: null };
    }
  }
}
