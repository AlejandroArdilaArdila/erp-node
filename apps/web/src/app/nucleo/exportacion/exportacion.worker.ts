/// <reference lib="webworker" />
import {
  type Celda,
  type ColumnaExportacion,
  crearEscritor,
  type EscritorExportacion,
  type FormatoExportacion,
} from './escritor-exportacion';

/**
 * Hilo aparte que arma el archivo de una exportación (ver ExportacionesService): la página sigue
 * respondiendo mientras se escriben cientos de miles de filas.
 */
export type MensajeAlHilo =
  | { tipo: 'inicio'; formato: FormatoExportacion; columnas: ColumnaExportacion[] }
  | { tipo: 'filas'; filas: Celda[][] }
  | { tipo: 'fin' };

export type MensajeDelHilo = { tipo: 'listo'; archivo: Blob } | { tipo: 'error'; mensaje: string };

let escritor: EscritorExportacion | null = null;

addEventListener('message', ({ data }: MessageEvent<MensajeAlHilo>) => {
  try {
    if (data.tipo === 'inicio') escritor = crearEscritor(data.formato, data.columnas);
    else if (data.tipo === 'filas') escritor?.agregar(data.filas);
    else if (escritor) {
      postMessage({ tipo: 'listo', archivo: escritor.terminar() } satisfies MensajeDelHilo);
      escritor = null;
    }
  } catch (e) {
    escritor = null;
    postMessage({
      tipo: 'error',
      mensaje: e instanceof Error ? e.message : 'No se pudo armar el archivo.',
    } satisfies MensajeDelHilo);
  }
});
