/** Unidades de la duración de un servicio (llx_c_units tipo time del ERP clásico). */
export const UNIDADES_DURACION = [
  { valor: 'mn', texto: 'Minutos' },
  { valor: 'h', texto: 'Horas' },
  { valor: 'd', texto: 'Días' },
  { valor: 'w', texto: 'Semanas' },
  { valor: 'm', texto: 'Meses' },
  { valor: 'y', texto: 'Años' },
  { valor: 's', texto: 'Segundos' },
] as const;

/** '8h' → { valor: '8', unidad: 'h' }; 'i' y 'min' (minutos en el ERP clásico) → 'mn'. */
export function partirDuracion(d: string | null | undefined): { valor: string; unidad: string } {
  const m = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(d ?? '');
  if (!m) return { valor: '', unidad: 'h' };
  const unidad = m[2] === 'i' || m[2] === 'min' ? 'mn' : (m[2] ?? 'h');
  return { valor: m[1] ?? '', unidad };
}

/** Valor y unidad del formulario → '8h'; sin valor, null. */
export function unirDuracion(valor: string, unidad: string): string | null {
  const v = valor.trim();
  return v ? `${v}${unidad}` : null;
}
