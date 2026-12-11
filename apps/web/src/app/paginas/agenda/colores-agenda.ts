import type { EstadoEvento } from './agenda-api';

/** Color de cada categoría de la agenda (manuales y automáticos). */
const COLORES: Record<string, string> = {
  reunion: '#1565c0',
  llamada: '#00897b',
  visita: '#6a1b9a',
  correo: '#ef6c00',
  conferencia: '#c2185b',
  otro: '#546e7a',
  ventas: '#2e7d32',
  compras: '#8d6e63',
  ordenes: '#f9a825',
  pedidos: '#00838f',
  presupuestos: '#5e35b1',
  productos: '#7cb342',
  terceros: '#d84315',
  usuarios: '#3949ab',
  pagos: '#00695c',
  sistema: '#757575',
};

const ICONOS: Record<string, string> = {
  reunion: 'groups',
  llamada: 'call',
  visita: 'directions_car',
  correo: 'mail',
  conferencia: 'videocam',
  otro: 'event_note',
  ventas: 'receipt_long',
  compras: 'shopping_cart',
  ordenes: 'assignment',
  pedidos: 'local_shipping',
  presupuestos: 'request_quote',
  productos: 'inventory_2',
  terceros: 'business',
  usuarios: 'badge',
  pagos: 'payments',
  sistema: 'settings',
};

export function colorCategoria(clave: string): string {
  return COLORES[clave] ?? '#757575';
}

export function iconoCategoria(clave: string): string {
  return ICONOS[clave] ?? 'event';
}

export function textoEstado(estado: EstadoEvento, porcentaje: number): string {
  switch (estado) {
    case 'hecho':
      return 'Hecho';
    case 'en_curso':
      return `En curso · ${porcentaje} %`;
    case 'por_hacer':
      return 'Por hacer';
    default:
      return 'Sin seguimiento';
  }
}
