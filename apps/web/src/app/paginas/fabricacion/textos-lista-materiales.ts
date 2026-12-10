import type { AvisoCosto, LineaListaMateriales } from './fabricacion-api';

/** Estados de una lista de materiales (llx_bom_bom.status). */
export const ESTADOS_LISTA = [
  { valor: '0', texto: 'Borrador' },
  { valor: '1', texto: 'Validada' },
  { valor: '9', texto: 'Cancelada' },
];

/** Tipos de lista (bomtype). */
export const TIPOS_LISTA = [
  { valor: '0', texto: 'Fabricación' },
  { valor: '1', texto: 'Desmontaje' },
];

export const textoEstado = (e: number) =>
  ESTADOS_LISTA.find((x) => x.valor === String(e))?.texto ?? `Estado ${e}`;
export const textoTipo = (t: number) =>
  TIPOS_LISTA.find((x) => x.valor === String(t))?.texto ?? `Tipo ${t}`;

/** Producto a fabricar o de una línea, o el aviso si ya no existe. */
export function textoProducto(
  ref: string | null,
  nombre: string | null,
  id: number | null,
): string {
  if (id === null) return '';
  if (ref === null) return `Producto no encontrado (#${id})`;
  return nombre ? `${ref} · ${nombre}` : ref;
}

const AVISOS: Record<AvisoCosto, string> = {
  productoNoEncontrado: 'El producto ya no existe: cuenta sin costo (o a precio de proveedor).',
  sublistaNoEncontrada: 'La lista de materiales hija no existe: la línea no suma costo.',
  sublistaCiclica: 'La lista hija vuelve a usar esta lista (ciclo): la línea no suma costo.',
  sinUnidad: 'Sin unidad de tiempo: no se pueden calcular las horas de la línea.',
  unidadNoEsDeTiempo: 'La unidad no es de tiempo: no se pueden calcular las horas de la línea.',
  puestoNoEncontrado: 'El puesto de trabajo no existe: la línea no suma costo.',
  eficienciaCero: 'Eficiencia 0: la línea no suma costo.',
};
export const textoAviso = (a: AvisoCosto) => AVISOS[a];

const ORIGENES: Record<LineaListaMateriales['origenCosto'], string> = {
  precioCosto: 'Precio de costo',
  pmp: 'Precio medio ponderado',
  proveedor: 'Menor precio de proveedor',
  sinCosto: 'Sin costo',
};
export const textoOrigen = (o: LineaListaMateriales['origenCosto']) => ORIGENES[o];

/** Cómo se calculó el costo de la línea, para la pestaña Costo. */
export function textoCalculo(l: LineaListaMateriales): string {
  switch (l.calculo) {
    case 'producto':
      return 'Costo × cantidad / eficiencia';
    case 'sublista':
      return 'Costo unitario de la lista hija × cantidad / eficiencia';
    case 'puesto':
      return 'Horas × tarifa del puesto (operario + máquina)';
    case 'duracion':
      return 'Horas / duración del servicio × costo';
    case 'cantidad':
      return 'Cantidad × costo (servicio sin duración)';
  }
}

/** Cantidad del formulario: mayor que 0, hasta 15 enteros y 8 decimales (coma o punto). */
const CANTIDAD = /^\d{1,15}([.,]\d{1,8})?$/;
export function cantidadValida(texto: string): boolean {
  const s = texto.trim();
  return CANTIDAD.test(s) && Number(s.replace(',', '.')) > 0;
}

/** Eficiencia de una línea de producto: mayor que 0 y hasta 1. */
export function eficienciaValida(texto: string): boolean {
  const s = texto.trim();
  if (!CANTIDAD.test(s)) return false;
  const n = Number(s.replace(',', '.'));
  return n > 0 && n <= 1;
}

/** Segundos de la duración estimada a horas y minutos del formulario. */
export function horasMinutos(segundos: number | null): { horas: string; minutos: string } {
  if (segundos === null) return { horas: '', minutos: '' };
  const total = Math.floor(segundos / 60);
  return { horas: String(Math.floor(total / 60)), minutos: String(total % 60) };
}

/** Horas y minutos del formulario a segundos; null si ambos vacíos, NaN si no son válidos. */
export function segundosDe(horas: string, minutos: string): number | null {
  const h = horas.trim();
  const m = minutos.trim();
  if (!h && !m) return null;
  if ((h && !/^\d{1,6}$/.test(h)) || (m && !/^\d{1,4}$/.test(m))) return Number.NaN;
  return (Number(h || '0') * 60 + Number(m || '0')) * 60;
}

/** Duración en segundos como texto ('2 h 30 min'). */
export function textoDuracion(segundos: number | null): string {
  if (segundos === null) return '';
  const { horas, minutos } = horasMinutos(segundos);
  const partes = [];
  if (horas !== '0') partes.push(`${horas} h`);
  if (minutos !== '0' || partes.length === 0) partes.push(`${minutos} min`);
  return partes.join(' ');
}

/** Texto decimal del servidor sin ceros de sobra: '2.00000000' → '2'; '0.50000000' → '0.5'. */
export function decimalLimpio(t: string): string {
  return t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
}
