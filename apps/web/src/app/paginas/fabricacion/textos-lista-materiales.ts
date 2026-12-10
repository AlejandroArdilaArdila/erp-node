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
