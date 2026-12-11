import { Injectable } from '@nestjs/common';

export interface RespuestaHttp {
  status: number;
  texto: string;
}

/** fetch con tiempo máximo, aparte para reemplazarlo en las pruebas. Nunca dentro de una transacción. */
@Injectable()
export class HttpCorreo {
  async enviar(
    url: string,
    init: { method: string; headers: Record<string, string>; body: string | Buffer },
    milisegundos = 30_000,
  ): Promise<RespuestaHttp> {
    const r = await fetch(url, {
      ...init,
      body: typeof init.body === 'string' ? init.body : new Uint8Array(init.body),
      redirect: 'manual',
      signal: AbortSignal.timeout(milisegundos),
    });
    return { status: r.status, texto: await r.text() };
  }
}
