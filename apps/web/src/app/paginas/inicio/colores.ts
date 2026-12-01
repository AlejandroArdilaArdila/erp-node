import type { ClaveWidget, ColorTablero, WidgetCatalogo } from './tablero-api';

/**
 * Paleta del tablero (franja, ícono y gráficos de cada panel). Todos dan al menos 4.3:1 con el
 * ícono blanco y como texto sobre fondo claro. Rojo y ámbar no están: quedan para los estados
 * (vencida, rechazado, sin cerrar), que van siempre con ícono y texto (ver widgets.scss).
 * Los nombres son los que acepta la API (COLORES_TABLERO en el backend).
 */
export const PALETA: Record<ColorTablero, { hex: string; nombre: string }> = {
  azul: { hex: '#1f6fd1', nombre: 'Azul' },
  violeta: { hex: '#6a4ce2', nombre: 'Violeta' },
  turquesa: { hex: '#00897b', nombre: 'Turquesa' },
  verde: { hex: '#1b7f3b', nombre: 'Verde' },
  naranja: { hex: '#c4521a', nombre: 'Naranja' },
  magenta: { hex: '#c2185b', nombre: 'Magenta' },
  ocre: { hex: '#9a6700', nombre: 'Ocre' },
  petroleo: { hex: '#0b6e99', nombre: 'Azul petróleo' },
  gris: { hex: '#5f6b7a', nombre: 'Gris' },
};
export const COLORES = Object.keys(PALETA) as ColorTablero[];

/** Color de fábrica de cada panel, según su área. */
export const COLOR_POR_DEFECTO: Record<ClaveWidget, ColorTablero> = {
  indicadores: 'azul',
  'movimiento-hoy': 'azul',
  'ventas-mensuales': 'azul',
  'cajas-pos': 'violeta',
  dian: 'turquesa',
  'facturas-clientes': 'verde',
  'facturas-proveedores': 'naranja',
  'mejores-clientes': 'magenta',
  'productos-vendidos': 'magenta',
  pedidos: 'magenta',
  stock: 'ocre',
  agenda: 'petroleo',
  actividad: 'gris',
};

/** Nombre del color del panel: el que eligió el usuario o el de su área. */
export function colorDe(w: Pick<WidgetCatalogo, 'clave' | 'color'>): ColorTablero {
  return w.color ?? COLOR_POR_DEFECTO[w.clave];
}

/** Hexadecimal del color del panel. */
export function hexDe(w: Pick<WidgetCatalogo, 'clave' | 'color'>): string {
  return PALETA[colorDe(w)].hex;
}
