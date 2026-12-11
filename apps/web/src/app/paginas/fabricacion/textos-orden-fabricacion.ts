import type { LineaOrden } from './fabricacion-api';

/** Estados de una orden de fabricación (llx_mrp_mo.status). */
export const ESTADOS_ORDEN = [
  { valor: '0', texto: 'Borrador' },
  { valor: '1', texto: 'Validada' },
  { valor: '2', texto: 'En curso' },
  { valor: '3', texto: 'Producida' },
  { valor: '9', texto: 'Cancelada' },
];

export const textoEstadoOrden = (e: number) =>
  ESTADOS_ORDEN.find((x) => x.valor === String(e))?.texto ?? `Estado ${e}`;

/** Fecha del servidor ('YYYY-MM-DD HH:mm:ss') al valor de un input datetime-local. */
export function aFechaHoraLocal(t: string | null): string {
  if (!t) return '';
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(t);
  return m ? `${m[1]}T${m[2]}` : '';
}

/** Valor de un input datetime-local ('YYYY-MM-DDTHH:mm') a 'YYYY-MM-DD HH:mm'; vacío → null. */
export function deFechaHoraLocal(v: string): string | null {
  const s = v.trim();
  return s ? s.replace('T', ' ').slice(0, 16) : null;
}

/** Avance de una línea: '5 de 20' (lo consumido o producido de lo planeado). */
export function textoAvance(l: Pick<LineaOrden, 'hecho' | 'cantidad'>): string {
  return `${numeroLegible(l.hecho)} de ${numeroLegible(l.cantidad)}`;
}

/** Texto decimal a número con separadores de es-CO (hasta 8 decimales). */
export function numeroLegible(t: string): string {
  const n = Number(t);
  return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 8 }) : t;
}

const ORIGENES: Record<LineaOrden['origen'], string> = {
  principal: 'Producto de la orden',
  lista: 'De la lista de materiales',
  libre: 'Agregada a mano',
};
export const textoOrigenLinea = (o: LineaOrden['origen']) => ORIGENES[o];
