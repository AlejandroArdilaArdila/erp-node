/**
 * Navegación con teclado entre las casillas editables de compras sugeridas («Pedir» y «Precio
 * negociado»), como en una hoja de cálculo:
 *  - Flecha abajo / Enter: la casilla siguiente de la misma columna (en «Pedir», cada sede del
 *    reparto es una casilla). Flecha arriba / Mayús+Enter: la anterior.
 *  - Flecha derecha: de «Pedir» al precio negociado de la misma fila. Flecha izquierda: del precio
 *    negociado a la primera cantidad de la fila.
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
  const enFila = (otra: Columna): HTMLInputElement | null =>
    actual.closest('tr')?.querySelector<HTMLInputElement>(selector(otra)) ?? null;

  switch (tecla.key) {
    case 'ArrowDown':
      return vertical(1);
    case 'ArrowUp':
      return vertical(-1);
    case 'Enter':
      return vertical(tecla.shiftKey ? -1 : 1);
    case 'ArrowRight':
      return columna === 'pedir' ? enFila('negociado') : null;
    case 'ArrowLeft':
      return columna === 'negociado' ? enFila('pedir') : null;
    default:
      return null;
  }
}

/** Teclas que maneja la navegación (las demás siguen su curso normal en la casilla). */
export const esTeclaDeNavegacion = (key: string): boolean =>
  ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key);
