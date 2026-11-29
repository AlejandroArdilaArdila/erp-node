import { type ReglaLaravel, validarComoLaravel } from '@erp/shared';

/** Reglas de BoldController::validar (apipos). */
const REGLAS: Record<string, ReglaLaravel[]> = {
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

/** Validator de Laravel para las reglas de BoldController::validar. */
export function validarCobroBold(datos: Record<string, unknown>): Record<string, string[]> | null {
  return validarComoLaravel(datos, REGLAS);
}
