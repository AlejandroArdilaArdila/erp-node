import type { ClaveWidget } from './tablero-api';

/**
 * Color de cada área del tablero (identidad del panel: franja superior y ícono). Todos dan al
 * menos 4.3:1 con el ícono blanco y como texto sobre fondo claro. No se usan para estados
 * (bien/alerta/crítico tienen sus propios colores con ícono y texto, ver widgets.scss).
 */
export const COLOR_AREA = {
  ventas: '#1f6fd1',
  pos: '#6a4ce2',
  dian: '#00897b',
  cobrar: '#1b7f3b',
  pagar: '#c4521a',
  comercial: '#c2185b',
  inventario: '#9a6700',
  agenda: '#0b6e99',
  sistema: '#5f6b7a',
} as const;

export const COLOR_WIDGET: Record<ClaveWidget, string> = {
  indicadores: COLOR_AREA.ventas,
  'movimiento-hoy': COLOR_AREA.ventas,
  'ventas-mensuales': COLOR_AREA.ventas,
  'cajas-pos': COLOR_AREA.pos,
  dian: COLOR_AREA.dian,
  'facturas-clientes': COLOR_AREA.cobrar,
  'facturas-proveedores': COLOR_AREA.pagar,
  'mejores-clientes': COLOR_AREA.comercial,
  'productos-vendidos': COLOR_AREA.comercial,
  pedidos: COLOR_AREA.comercial,
  stock: COLOR_AREA.inventario,
  agenda: COLOR_AREA.agenda,
  actividad: COLOR_AREA.sistema,
};
