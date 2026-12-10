import { Injectable } from '@nestjs/common';

export interface RespuestaTienda {
  status: number;
  ok: boolean;
  datos: Record<string, unknown> | null;
  error: string;
}

/** "https://tienda.com", con barra o con la ruta completa → ".../api/integracion/v1" (normalizeUrl). */
export function baseApiTienda(url: string): string {
  const u = url.trim().replace(/\/+$/, '');
  if (u === '') return '';
  return /\/api\/integracion\/v1$/.test(u) ? u : `${u}/api/integracion/v1`;
}

/**
 * Lecturas a la API de integración de la tienda (EcommerceClient::request del ERP actual, solo
 * GET): "Probar conexión" y la lista de categorías. Nunca dentro de una transacción.
 */
@Injectable()
export class ClienteTienda {
  async obtener(
    url: string,
    clave: string,
    ruta: string,
    milisegundos = 15000,
  ): Promise<RespuestaTienda> {
    const base = baseApiTienda(url);
    const rel = ruta.replace(/^\/+/, '');
    let r: Response;
    try {
      r = await fetch(rel === '' ? base : `${base}/${rel}`, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${clave}`,
          Accept: 'application/json',
          'User-Agent': 'Integros365-ERP/1.0 (erp-node)',
        },
        signal: AbortSignal.timeout(milisegundos),
      });
    } catch (e) {
      const causa =
        e instanceof Error && e.name === 'TimeoutError' ? 'tiempo agotado' : 'error de conexión';
      return { status: 0, ok: false, datos: null, error: `Sin respuesta de la tienda: ${causa}` };
    }
    const texto = await r.text();
    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch {
      datos = null;
    }
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
      return {
        status: r.status,
        ok: false,
        datos: null,
        error: `Respuesta no válida de la tienda (HTTP ${r.status}).`,
      };
    }
    const d = datos as Record<string, unknown>;
    const ok = ((r.status >= 200 && r.status < 300) || r.status === 207) && d.ok !== false;
    const error = ok
      ? ''
      : `${typeof d.error === 'string' ? d.error : `Error HTTP ${r.status}`} [HTTP ${r.status}]`;
    return { status: r.status, ok, datos: d, error };
  }
}
