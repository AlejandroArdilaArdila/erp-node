import type { ClaveWidget, PreferenciasTablero, WidgetCatalogo } from './tablero-api';

/**
 * Cambios de orden, visibilidad, contraído y ancho del tablero. La lista siempre trae todos los
 * widgets permitidos: primero los visibles en su orden y después los ocultos. Cada función
 * devuelve una lista nueva (o la misma si no cambió nada).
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

/** Vuelve a mostrar un widget oculto, al final de los visibles (abierto). */
export function mostrar(widgets: WidgetCatalogo[], clave: ClaveWidget): WidgetCatalogo[] {
  const w = widgets.find((x) => x.clave === clave);
  if (!w?.oculto) return widgets;
  const resto = widgets.filter((x) => x.clave !== clave);
  return [...visibles(resto), { ...w, oculto: false, contraido: false }, ...ocultos(resto)];
}

/** Contrae o abre un widget. */
export function alternarContraido(widgets: WidgetCatalogo[], clave: ClaveWidget): WidgetCatalogo[] {
  return widgets.map((w) => (w.clave === clave ? { ...w, contraido: !w.contraido } : w));
}

/** Contrae o abre todos los visibles. */
export function contraerTodos(widgets: WidgetCatalogo[], contraido: boolean): WidgetCatalogo[] {
  if (visibles(widgets).every((w) => w.contraido === contraido)) return widgets;
  return widgets.map((w) => (w.oculto ? w : { ...w, contraido }));
}

/** Cambia el ancho de un widget (1 = un tercio, 2 = dos tercios, 3 = todo). */
export function cambiarAncho(
  widgets: WidgetCatalogo[],
  clave: ClaveWidget,
  ancho: 1 | 2 | 3,
): WidgetCatalogo[] {
  const w = widgets.find((x) => x.clave === clave);
  if (!w || w.ancho === ancho) return widgets;
  return widgets.map((x) => (x.clave === clave ? { ...x, ancho } : x));
}

/** Lo que se guarda en la API (solo los anchos distintos del de fábrica). */
export function aPreferencias(widgets: WidgetCatalogo[]): PreferenciasTablero {
  const anchos: PreferenciasTablero['anchos'] = {};
  for (const w of widgets) if (w.ancho !== w.anchoPorDefecto) anchos[w.clave] = w.ancho;
  return {
    orden: widgets.map((w) => w.clave),
    ocultos: widgets.filter((w) => w.oculto).map((w) => w.clave),
    contraidos: widgets.filter((w) => w.contraido).map((w) => w.clave),
    anchos,
  };
}
