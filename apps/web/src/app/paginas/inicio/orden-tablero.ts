import type { ClaveWidget, WidgetCatalogo } from './tablero-api';

/**
 * Cambios de orden y visibilidad del tablero. La lista siempre trae todos los widgets permitidos:
 * primero los visibles en su orden y después los ocultos.
 */
const visibles = (w: WidgetCatalogo[]) => w.filter((x) => !x.oculto);
const ocultos = (w: WidgetCatalogo[]) => w.filter((x) => x.oculto);

/** Mueve un widget visible de una posición a otra (índices dentro de los visibles). */
export function moverVisible(
  widgets: WidgetCatalogo[],
  desde: number,
  hasta: number,
): WidgetCatalogo[] {
  const v = visibles(widgets);
  if (desde < 0 || desde >= v.length || desde === hasta) return widgets;
  const destino = Math.max(0, Math.min(v.length - 1, hasta));
  const [movido] = v.splice(desde, 1);
  v.splice(destino, 0, movido!);
  return [...v, ...ocultos(widgets)];
}

/** Oculta un widget (queda entre los ocultos). */
export function ocultar(widgets: WidgetCatalogo[], clave: ClaveWidget): WidgetCatalogo[] {
  const lista = widgets.map((w) => (w.clave === clave ? { ...w, oculto: true } : w));
  return [...visibles(lista), ...ocultos(lista)];
}

/** Vuelve a mostrar un widget oculto, al final de los visibles. */
export function mostrar(widgets: WidgetCatalogo[], clave: ClaveWidget): WidgetCatalogo[] {
  const w = widgets.find((x) => x.clave === clave);
  if (!w?.oculto) return widgets;
  const resto = widgets.filter((x) => x.clave !== clave);
  return [...visibles(resto), { ...w, oculto: false }, ...ocultos(resto)];
}

/** Lo que se guarda en la API. */
export function aPreferencias(widgets: WidgetCatalogo[]): {
  orden: ClaveWidget[];
  ocultos: ClaveWidget[];
} {
  return {
    orden: widgets.map((w) => w.clave),
    ocultos: widgets.filter((w) => w.oculto).map((w) => w.clave),
  };
}
