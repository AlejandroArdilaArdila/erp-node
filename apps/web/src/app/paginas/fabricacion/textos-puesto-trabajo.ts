import type { TipoPuesto } from './fabricacion-api';

/** Tipos de puesto (llx_workstation_workstation.type), con los nombres del ERP clásico. */
export const TIPOS_PUESTO: Array<{ valor: TipoPuesto; texto: string; icono: string }> = [
  { valor: 'HUMAN', texto: 'Humano', icono: 'engineering' },
  { valor: 'MACHINE', texto: 'Máquina', icono: 'precision_manufacturing' },
  { valor: 'BOTH', texto: 'Humano y máquina', icono: 'handyman' },
];

/** Estados (status): 1 activo, 0 inactivo. */
export const ESTADOS_PUESTO = [
  { valor: '1', texto: 'Activo' },
  { valor: '0', texto: 'Inactivo' },
];

export const textoTipoPuesto = (t: string | null) =>
  TIPOS_PUESTO.find((x) => x.valor === t)?.texto ?? (t ? `Tipo ${t}` : '—');
export const textoEstadoPuesto = (e: number) => (e === 1 ? 'Activo' : 'Inactivo');

/** Como la ficha del clásico: un puesto de máquina no tiene operarios ni grupos de usuarios. */
export const usaPersonas = (t: string | null) => t !== 'MACHINE';
/** ... y uno humano no tiene recursos (máquinas). */
export const usaMaquinas = (t: string | null) => t !== 'HUMAN';

/** Tarifa por hora para mostrar ('12500.5' → '12.500,50'); vacío si no tiene. */
export function textoTarifa(t: string | null): string {
  if (t === null || t === '') return '';
  const n = Number(t);
  return Number.isFinite(n)
    ? n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
    : t;
}
