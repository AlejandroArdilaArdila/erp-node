import { Injectable, signal } from '@angular/core';
import { mensajeDeError } from '../sesion.service';
import {
  type Celda,
  type ColumnaExportacion,
  crearEscritor,
  type FormatoExportacion,
} from './escritor-exportacion';
import type { MensajeAlHilo, MensajeDelHilo } from './exportacion.worker';

/** Un bloque de filas de una exportación y cuántas hay en total (para el avance). */
export interface PaginaExportacion {
  filas: object[];
  total: number;
}

/** Columna a exportar: de dónde sale el valor de cada fila y cómo se escribe. */
export interface ColumnaOrigen extends ColumnaExportacion {
  /** Valor de la fila (ya resuelto el campo, p. ej. con puntos). */
  valor: (fila: object) => unknown;
}

export interface PedidoExportacion {
  /** Nombre del archivo sin extensión. */
  archivo: string;
  /** Texto para el panel (qué se exporta). */
  titulo: string;
  formato: FormatoExportacion;
  columnas: ColumnaOrigen[];
  /** Las filas por bloques; debe dejar de pedir si la señal se aborta. */
  paginas: (senal: AbortSignal) => AsyncIterable<PaginaExportacion>;
}

export type EstadoExportacion = 'leyendo' | 'armando' | 'listo' | 'error' | 'cancelado';

export interface TrabajoExportacion {
  id: number;
  titulo: string;
  archivo: string;
  formato: FormatoExportacion;
  estado: EstadoExportacion;
  procesadas: number;
  /** null mientras no llega el primer bloque. */
  total: number | null;
  inicio: number;
  error?: string;
  url?: string;
}

/**
 * Exportaciones a Excel o CSV en segundo plano, para toda la aplicación: piden las filas por
 * bloques, arman el archivo en un hilo aparte (Web Worker) y lo descargan al terminar. Siguen aunque
 * el usuario cambie de pantalla; el avance se ve en el panel de exportaciones (PanelExportaciones).
 */
@Injectable({ providedIn: 'root' })
export class ExportacionesService {
  readonly trabajos = signal<TrabajoExportacion[]>([]);
  private siguiente = 0;
  private readonly cancelar = new Map<number, AbortController>();

  /** Empieza una exportación; devuelve en cuanto arranca (el avance va en `trabajos`). */
  iniciar(pedido: PedidoExportacion): number {
    const id = ++this.siguiente;
    const control = new AbortController();
    this.cancelar.set(id, control);
    const extension = pedido.formato === 'excel' ? 'xlsx' : 'csv';
    this.trabajos.update((t) => [
      ...t,
      {
        id,
        titulo: pedido.titulo,
        archivo: `${pedido.archivo}.${extension}`,
        formato: pedido.formato,
        estado: 'leyendo',
        procesadas: 0,
        total: null,
        inicio: Date.now(),
      },
    ]);
    void this.correr(id, pedido, control.signal);
    return id;
  }

  /** Detiene una exportación en curso. */
  detener(id: number): void {
    this.cancelar.get(id)?.abort();
  }

  /** Quita un trabajo terminado del panel (y libera su archivo). */
  quitar(id: number): void {
    const t = this.trabajos().find((x) => x.id === id);
    if (t && (t.estado === 'leyendo' || t.estado === 'armando')) this.detener(id);
    if (t?.url) URL.revokeObjectURL(t.url);
    this.trabajos.update((l) => l.filter((x) => x.id !== id));
  }

  /** Vuelve a descargar un archivo ya armado. */
  descargar(id: number): void {
    const t = this.trabajos().find((x) => x.id === id);
    if (t?.url) descargarUrl(t.url, t.archivo);
  }

  private actualizar(id: number, cambio: Partial<TrabajoExportacion>): void {
    this.trabajos.update((l) => l.map((t) => (t.id === id ? { ...t, ...cambio } : t)));
  }

  private async correr(id: number, pedido: PedidoExportacion, senal: AbortSignal): Promise<void> {
    const armador = crearArmador();
    try {
      armador.enviar({
        tipo: 'inicio',
        formato: pedido.formato,
        columnas: pedido.columnas.map(({ titulo, tipo }) => ({ titulo, tipo })),
      });
      let procesadas = 0;
      for await (const pagina of pedido.paginas(senal)) {
        if (senal.aborted) break;
        armador.enviar({ tipo: 'filas', filas: pagina.filas.map((f) => aCeldas(f, pedido.columnas)) });
        procesadas += pagina.filas.length;
        this.actualizar(id, { procesadas, total: Math.max(pagina.total, procesadas) });
      }
      if (senal.aborted) {
        armador.cerrar();
        this.actualizar(id, { estado: 'cancelado' });
        return;
      }
      this.actualizar(id, { estado: 'armando' });
      const archivo = await armador.terminar();
      const url = URL.createObjectURL(archivo);
      this.actualizar(id, { estado: 'listo', url, procesadas, total: procesadas });
      descargarUrl(url, `${pedido.archivo}.${pedido.formato === 'excel' ? 'xlsx' : 'csv'}`);
      // El aviso de «lista» se va solo; el archivo sigue disponible mientras el aviso esté.
      setTimeout(() => this.quitar(id), CERRAR_LISTO_MS);
    } catch (e) {
      armador.cerrar();
      if (senal.aborted) this.actualizar(id, { estado: 'cancelado' });
      else this.actualizar(id, { estado: 'error', error: mensajeDeError(e) });
    } finally {
      this.cancelar.delete(id);
    }
  }
}

const CERRAR_LISTO_MS = 20_000;

/** Fila → celdas en el orden de las columnas (fechas en hora local, nunca UTC). */
export function aCeldas(fila: object, columnas: readonly ColumnaOrigen[]): Celda[] {
  return columnas.map((c) => aCelda(c.valor(fila), c.tipo));
}

const dos = (n: number) => String(n).padStart(2, '0');

export function aCelda(v: unknown, tipo: ColumnaExportacion['tipo']): Celda {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const f = `${v.getFullYear()}-${dos(v.getMonth() + 1)}-${dos(v.getDate())}`;
    return {
      f: tipo === 'fecha' ? f : `${f} ${dos(v.getHours())}:${dos(v.getMinutes())}:${dos(v.getSeconds())}`,
    };
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'string') {
    if (tipo === 'numero' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
    if ((tipo === 'fecha' || tipo === 'fechaHora') && /^\d{4}-\d{2}-\d{2}/.test(v)) {
      return { f: tipo === 'fecha' ? v.slice(0, 10) : v.replace('T', ' ').slice(0, 19) };
    }
    return v;
  }
  return String(v);
}

function descargarUrl(url: string, nombre: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Quien arma el archivo: el Web Worker o, si el navegador no lo permite, la propia página. */
interface Armador {
  enviar(m: MensajeAlHilo): void;
  terminar(): Promise<Blob>;
  cerrar(): void;
}

function crearArmador(): Armador {
  let hilo: Worker | null = null;
  try {
    hilo = new Worker(new URL('./exportacion.worker', import.meta.url), { type: 'module' });
  } catch {
    hilo = null;
  }
  if (!hilo) return armadorEnPagina();
  const w = hilo;
  return {
    enviar: (m) => w.postMessage(m),
    terminar: () =>
      new Promise<Blob>((resolver, rechazar) => {
        w.onmessage = ({ data }: MessageEvent<MensajeDelHilo>) => {
          w.terminate();
          if (data.tipo === 'listo') resolver(data.archivo);
          else rechazar(new Error(data.mensaje));
        };
        w.onerror = () => {
          w.terminate();
          rechazar(new Error('No se pudo armar el archivo.'));
        };
        w.postMessage({ tipo: 'fin' } satisfies MensajeAlHilo);
      }),
    cerrar: () => w.terminate(),
  };
}

function armadorEnPagina(): Armador {
  let escritor: ReturnType<typeof crearEscritor> | null = null;
  return {
    enviar: (m) => {
      if (m.tipo === 'inicio') escritor = crearEscritor(m.formato, m.columnas);
      else if (m.tipo === 'filas') escritor?.agregar(m.filas);
    },
    terminar: async () => {
      if (!escritor) throw new Error('Exportación sin iniciar.');
      return escritor.terminar();
    },
    cerrar: () => (escritor = null),
  };
}
