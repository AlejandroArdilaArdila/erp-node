import { Injectable } from '@nestjs/common';

export interface RespuestaTienda {
  status: number;
  ok: boolean;
  datos: Record<string, unknown> | null;
  error: string;
}

/** Respuesta de un envío: `red` = fallo de red o del servidor que vale la pena reintentar. */
export interface RespuestaEnvioTienda extends RespuestaTienda {
  campos: Record<string, unknown>;
  red: boolean;
}

/** "Hay datos no válidos. (precio: No válido; categoria: Obligatoria) [HTTP 422]" (formatError). */
export function errorTienda(
  error: string,
  campos: Record<string, unknown>,
  status: number,
): string {
  let txt = error;
  const partes = Object.entries(campos).map(
    ([k, v]) =>
      `${k}: ${typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v)}`,
  );
  if (partes.length > 0) txt += ` (${partes.join('; ')})`;
  if (status) txt += ` [HTTP ${status}]`;
  return txt;
}

/** "https://tienda.com", con barra o con la ruta completa → ".../api/integracion/v1" (normalizeUrl). */
export function baseApiTienda(url: string): string {
  const u = url.trim().replace(/\/+$/, '');
  if (u === '') return '';
  return /\/api\/integracion\/v1$/.test(u) ? u : `${u}/api/integracion/v1`;
}

/**
 * API de integración de la tienda (EcommerceClient::request del ERP clásico): "Probar conexión",
 * la lista de categorías y el envío de productos, clientes y promociones. Nunca dentro de una
 * transacción.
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

  /**
   * GET, POST o DELETE con cuerpo JSON (request del ERP clásico). Se reintentan (red = true) la
   * falta de respuesta, 5xx, 429 y los errores de clave (401/403); los 4xx de datos no.
   */
  async enviar(
    url: string,
    clave: string,
    metodo: 'GET' | 'POST' | 'DELETE',
    ruta: string,
    cuerpo?: unknown,
    milisegundos = 60000,
  ): Promise<RespuestaEnvioTienda> {
    const base = baseApiTienda(url);
    if (base === '' || clave === '') {
      const error = 'La tienda no está configurada (URL o clave de API).';
      return { status: 0, ok: false, datos: null, error, campos: {}, red: false };
    }
    const rel = ruta.replace(/^\/+/, '');
    const cabeceras: Record<string, string> = {
      Authorization: `Bearer ${clave}`,
      Accept: 'application/json',
      'User-Agent': 'Integros365-ERP/1.0 (erp-node)',
    };
    if (cuerpo !== undefined) cabeceras['Content-Type'] = 'application/json; charset=utf-8';
    let r: Response;
    try {
      r = await fetch(rel === '' ? base : `${base}/${rel}`, {
        method: metodo,
        redirect: 'manual',
        headers: cabeceras,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(milisegundos),
      });
    } catch (e) {
      const causa =
        e instanceof Error && e.name === 'TimeoutError' ? 'tiempo agotado' : 'error de conexión';
      const error = `Sin respuesta de la tienda: ${causa}`;
      return { status: 0, ok: false, datos: null, error, campos: {}, red: true };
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
        campos: {},
        red: r.status >= 500 || r.status === 404 || r.status === 429,
      };
    }
    const d = datos as Record<string, unknown>;
    const ok = (r.status >= 200 && r.status < 300) || r.status === 207;
    let error = '';
    let campos: Record<string, unknown> = {};
    if (!ok || d.ok === false) {
      if (d.campos && typeof d.campos === 'object' && !Array.isArray(d.campos)) {
        campos = d.campos as Record<string, unknown>;
      }
      error = errorTienda(
        typeof d.error === 'string' ? d.error : `Error HTTP ${r.status}`,
        campos,
        r.status,
      );
    }
    return {
      status: r.status,
      ok,
      datos: d,
      error,
      campos,
      red: r.status >= 500 || r.status === 429 || r.status === 401 || r.status === 403,
    };
  }
}
