import { phpEsNumerico } from '@erp/shared';

type Regla =
  | 'required'
  | 'nullable'
  | 'integer'
  | 'numeric'
  | 'string'
  | 'array'
  | 'boolean'
  | `min:${number}`
  | `max:${number}`
  | `in:${string}`;

/** Reglas de BoldController::validar (apipos). */
const REGLAS: Record<string, Regla[]> = {
  idSucursal: ['required', 'integer', 'min:0'],
  monto: ['required', 'numeric', 'min:1'],
  referencia: ['nullable', 'string', 'max:60'],
  descripcion: ['nullable', 'string', 'max:255'],
  refLocal: ['nullable', 'string', 'max:60'],
  idFactura: ['nullable', 'integer'],
  metodoPago: ['nullable', 'string', 'max:30'],
  metodosPago: ['nullable', 'array'],
  formatoQr: ['nullable', 'string', 'in:BASE64,TEXT,base64,text'],
  cliente: ['nullable', 'array'],
  soloBreB: ['nullable', 'boolean'],
};

/** Nombre del atributo en los mensajes de Laravel: idSucursal → "id sucursal". */
const atributo = (campo: string) =>
  campo
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z])/g, '$1 $2')
    .toLowerCase();

const esEntero = (v: unknown) =>
  (typeof v === 'number' && Number.isInteger(v)) ||
  (typeof v === 'string' && /^[+-]?\d+$/.test(v.trim()));
const esArreglo = (v: unknown) => v !== null && typeof v === 'object';
const vacio = (v: unknown) =>
  v === null ||
  v === undefined ||
  (typeof v === 'string' && v.trim() === '') ||
  (Array.isArray(v) && v.length === 0);

/**
 * Validator de Laravel (locale en) para las reglas de Bold: devuelve los
 * errores por campo con los mismos textos, o null si todo es válido.
 */
export function validarCobroBold(datos: Record<string, unknown>): Record<string, string[]> | null {
  const errores: Record<string, string[]> = {};
  for (const [campo, reglas] of Object.entries(REGLAS)) {
    const v = datos[campo];
    const nombre = atributo(campo);
    const mensajes: string[] = [];
    if (vacio(v)) {
      if (reglas.includes('required')) mensajes.push(`The ${nombre} field is required.`);
      if (mensajes.length > 0) errores[campo] = mensajes;
      continue;
    }
    const numerico = reglas.includes('numeric') || reglas.includes('integer');
    for (const regla of reglas) {
      if (regla === 'integer' && !esEntero(v))
        mensajes.push(`The ${nombre} field must be an integer.`);
      else if (regla === 'numeric' && !phpEsNumerico(v))
        mensajes.push(`The ${nombre} field must be a number.`);
      else if (regla === 'string' && typeof v !== 'string')
        mensajes.push(`The ${nombre} field must be a string.`);
      else if (regla === 'array' && !esArreglo(v))
        mensajes.push(`The ${nombre} field must be an array.`);
      else if (regla === 'boolean' && ![true, false, 0, 1, '0', '1'].includes(v as never)) {
        mensajes.push(`The ${nombre} field must be true or false.`);
      } else if (regla.startsWith('min:') || regla.startsWith('max:')) {
        const limite = Number(regla.slice(4));
        const tamano =
          numerico && phpEsNumerico(v)
            ? Number(v)
            : typeof v === 'string'
              ? Array.from(v).length
              : Array.isArray(v)
                ? v.length
                : Number(v);
        if (regla.startsWith('min:') && tamano < limite) {
          mensajes.push(
            `The ${nombre} field must be at least ${limite}${numerico ? '' : ' characters'}.`,
          );
        }
        if (regla.startsWith('max:') && tamano > limite) {
          mensajes.push(
            `The ${nombre} field must not be greater than ${limite}${numerico ? '' : ' characters'}.`,
          );
        }
      } else if (regla.startsWith('in:') && !regla.slice(3).split(',').includes(String(v))) {
        mensajes.push(`The selected ${nombre} is invalid.`);
      }
    }
    if (mensajes.length > 0) errores[campo] = mensajes;
  }
  return Object.keys(errores).length > 0 ? errores : null;
}
