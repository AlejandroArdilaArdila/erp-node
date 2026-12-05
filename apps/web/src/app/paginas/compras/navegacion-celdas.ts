/**
 * Navegación con teclado entre las casillas editables de compras («Pedir» y «Precio negociado»,
 * en compras sugeridas y en el pedido por línea de la orden), como en una hoja de cálculo:
 *  - Flecha abajo / Enter: la casilla siguiente de la misma columna (en «Pedir», cada sede del
 *    reparto es una casilla). Flecha arriba / Mayús+Enter: la anterior.
 *  - Flechas derecha e izquierda: la casilla de la otra columna en la misma fila, según el orden
 *    en pantalla (si la columna tiene varias casillas, la primera).
 * Devuelve null si no hay a dónde ir (primera o última casilla de la página).
 */
export type Columna = 'pedir' | 'negociado';

export const COLUMNAS: readonly Columna[] = ['pedir', 'negociado'];

const selector = (c: Columna): string => `input.celda.${c}`;

const columnaDe = (e: HTMLInputElement): Columna | null =>
  COLUMNAS.find((c) => e.classList.contains(c)) ?? null;

export function celdaDestino(
  actual: HTMLInputElement,
  tecla: { key: string; shiftKey?: boolean },
  raiz: ParentNode,
): HTMLInputElement | null {
  const columna = columnaDe(actual);
  if (!columna) return null;
  const vertical = (paso: 1 | -1): HTMLInputElement | null => {
    const todas = [...raiz.querySelectorAll<HTMLInputElement>(selector(columna))].filter(
      (e) => !e.disabled,
    );
    const i = todas.indexOf(actual);
    return i < 0 ? null : (todas[i + paso] ?? null);
  };
  /** Primera casilla de la columna vecina (a la derecha o a la izquierda) en la misma fila. */
  const enFila = (paso: 1 | -1): HTMLInputElement | null => {
    const fila = [
      ...(actual.closest('tr')?.querySelectorAll<HTMLInputElement>('input.celda') ?? []),
    ].filter((e) => columnaDe(e) !== null && !e.disabled);
    const i = fila.indexOf(actual);
    if (i < 0) return null;
    const vecina = (paso > 0 ? fila.slice(i + 1) : fila.slice(0, i).reverse()).find(
      (e) => columnaDe(e) !== columna,
    );
    if (!vecina) return null;
    const otra = columnaDe(vecina);
    return fila.find((e) => columnaDe(e) === otra) ?? null;
  };

  switch (tecla.key) {
    case 'ArrowDown':
      return vertical(1);
    case 'ArrowUp':
      return vertical(-1);
    case 'Enter':
      return vertical(tecla.shiftKey ? -1 : 1);
    case 'ArrowRight':
      return enFila(1);
    case 'ArrowLeft':
      return enFila(-1);
    default:
      return null;
  }
}

/** Teclas que maneja la navegación (las demás siguen su curso normal en la casilla). */
export const esTeclaDeNavegacion = (key: string): boolean =>
  ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key);
