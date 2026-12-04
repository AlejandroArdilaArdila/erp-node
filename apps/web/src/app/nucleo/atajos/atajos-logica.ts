/** Tiempo máximo entre bajar y soltar Shift para contarlo como un toque (no como Shift sostenido). */
export const TOQUE_SHIFT_MS = 800;

/**
 * Detecta un toque de Shift solo: bajar y soltar Shift sin otra tecla ni clic en medio, sin Ctrl,
 * Alt ni Meta, y rápido. Escribir una mayúscula (Shift+A) o seleccionar con Shift+clic no cuenta.
 */
export class DetectorShift {
  private inicio: number | null = null;

  /** Tecla bajada. */
  abajo(e: { key: string; repeat: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, ahora: number): void {
    if (e.key === 'Shift' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
      this.inicio = ahora;
    } else if (e.key !== 'Shift') {
      this.inicio = null;
    }
  }

  /** Clic con Shift bajado: es una selección, no un toque. */
  clic(): void {
    this.inicio = null;
  }

  /** Tecla soltada: true si completó un toque de Shift. */
  arriba(e: { key: string }, ahora: number): boolean {
    if (e.key !== 'Shift') return false;
    const inicio = this.inicio;
    this.inicio = null;
    return inicio !== null && ahora - inicio <= TOQUE_SHIFT_MS;
  }
}

/** Normaliza la tecla de un atajo: una letra o número, en mayúscula. */
export function normalizarTecla(tecla: string): string {
  return tecla.trim().toUpperCase();
}

/** Tecla de un evento de teclado como la de un atajo, o null si no es letra ni número. */
export function teclaDeEvento(e: { key: string; code?: string }): string | null {
  // `code` (KeyA, Digit1) no cambia con Shift ni con la distribución del teclado para los números.
  const code = e.code ?? '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  const k = e.key.toUpperCase();
  return /^[A-Z0-9Ñ]$/.test(k) ? k : null;
}

export interface Candidato<T> {
  tecla: string;
  /** 0 = capa de arriba (diálogo, panel lateral); números mayores, más abajo. */
  capa: number;
  /** Orden de registro (desempate dentro de la capa: gana el primero). */
  orden: number;
  valor: T;
}

/**
 * Deja un atajo por tecla: si dos visibles comparten tecla gana el de la capa de arriba (lo que el
 * usuario tiene delante: el panel lateral sobre la grilla) y, en la misma capa, el registrado primero.
 */
export function resolverConflictos<T>(candidatos: Array<Candidato<T>>): Array<Candidato<T>> {
  const ordenados = [...candidatos].sort((a, b) => a.capa - b.capa || a.orden - b.orden);
  const usadas = new Set<string>();
  const salida: Array<Candidato<T>> = [];
  for (const c of ordenados) {
    if (usadas.has(c.tecla)) continue;
    usadas.add(c.tecla);
    salida.push(c);
  }
  return salida;
}

/** Texto visible de un botón sin los nombres de los íconos (las ligaduras de mat-icon). */
export function textoSinIconos(el: Element): string {
  const copia = el.cloneNode(true) as Element;
  copia.querySelectorAll('mat-icon, svg, .contador').forEach((n) => n.remove());
  return (copia.textContent ?? '').replace(/\s+/g, ' ').trim();
}
