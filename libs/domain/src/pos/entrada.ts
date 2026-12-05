import { phpString, phpTrim } from '@erp/shared';

/**
 * `trim((string) $valor)`. Con un array, PHP avisa "Array to string conversion"
 * y Laravel convierte el aviso en excepción: 500, igual que aquí.
 */
export function textoRecortado(valor: unknown): string {
  if (valor !== null && typeof valor === 'object') {
    throw new Error('Array to string conversion');
  }
  return phpTrim(phpString(valor));
}
