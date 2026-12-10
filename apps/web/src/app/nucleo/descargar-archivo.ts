import { type HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

/**
 * Descarga un archivo de la API (PDF, Excel, ZIP). Con `cuerpo` se pide por POST. Con error, la
 * respuesta llega como Blob: se lee el JSON para mostrar el mensaje del servidor.
 */
export async function descargarArchivo(
  http: HttpClient,
  url: string,
  cuerpo?: unknown,
): Promise<void> {
  try {
    const r = await firstValueFrom(
      cuerpo === undefined
        ? http.get(url, { responseType: 'blob', observe: 'response' })
        : http.post(url, cuerpo, { responseType: 'blob', observe: 'response' }),
    );
    const nombre = nombreDeArchivo(r.headers.get('Content-Disposition'));
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(r.body ?? new Blob());
    enlace.download = nombre;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
  } catch (e) {
    if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
      let cuerpo: unknown = null;
      try {
        cuerpo = JSON.parse(await e.error.text());
      } catch {
        // sin JSON: mensaje genérico
      }
      throw new HttpErrorResponse({ error: cuerpo, status: e.status, statusText: e.statusText });
    }
    throw e;
  }
}

/**
 * Nombre del archivo en Content-Disposition: `filename*=UTF-8''<codificado>` (RFC 5987, el que usan
 * los nombres con tildes) o `filename="<nombre>"`; sin ninguno, 'archivo'.
 */
export function nombreDeArchivo(cabecera: string | null): string {
  const c = cabecera ?? '';
  const extendido = /filename\*=UTF-8''([^;]+)/i.exec(c)?.[1];
  if (extendido) {
    try {
      return decodeURIComponent(extendido.trim());
    } catch {
      // codificación inválida: se intenta el nombre simple
    }
  }
  return /filename="([^"]+)"/.exec(c)?.[1] ?? 'archivo';
}
