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
    const nombre =
      /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'archivo';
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
