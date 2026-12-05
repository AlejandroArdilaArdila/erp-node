/**
 * Reglas puras de validar una factura de proveedor (etapa 3a): las revisiones previas de
 * custom/integros/fourn/card.php (confirm_valid) y la numeración de mod_facture_fournisseur_cactus.
 */
import { phpRound } from '@erp/shared';
import type { TerceroValidar } from './facturas-proveedor-validacion.repositorio.js';

/** Prefijo de la máscara cactus por tipo de factura (0 factura, 2 nota crédito, 3 anticipo). */
export function prefijoCactus(tipo: number): string {
  if (tipo === 2) return 'SA';
  if (tipo === 3) return 'SD';
  return 'SI';
}

/** <aamm> de la fecha de la factura (no la de creación ni la de validación). */
export const aammFactura = (fecha: string): string => fecha.slice(2, 4) + fecha.slice(5, 7);

/** Ref provisional: se numera al validar. */
export const esProvisional = (ref: string): boolean => /^\(?PROV/i.test(ref) || ref === '';

const vacio = (v: string | null, ...malos: string[]) =>
  v === null || v.trim() === '' || malos.includes(v.trim());

/**
 * MovimientosErrorServices::validInfoTercero: errores (impiden validar) y avisos. Corrige
 * integros: el mensaje va en texto (integros lo armaba con HTML).
 */
export function revisarTercero(
  t: TerceroValidar | null,
  idTercero: number,
  paisColombia: number,
): { error: string | null; avisos: string[] } {
  if (!t) {
    return {
      error: `Error: No se pudo encontrar al tercero (ID: ${idTercero}).`,
      avisos: [],
    };
  }
  const errores: string[] = [];
  const avisos: string[] = [];
  if (vacio(t.tipoIdentificacion, '0', '-1'))
    errores.push('No tiene un tipo de identificación asignado.');
  if (vacio(t.identificacion, '0')) {
    errores.push('No tiene un número de identificación (NIT/Cédula) asignado.');
  }
  if (vacio(t.clasificacion, '0'))
    errores.push('No cuenta con una clasificación tributaria asignada.');
  if (t.pais !== paisColombia) {
    if (vacio(t.ciudadExtranjera)) {
      errores.push('No tiene una ciudad extranjera asignada en su configuración.');
    }
  } else if (vacio(t.ciudad, '-1')) {
    errores.push('No tiene una ciudad asignada en su configuración.');
  }
  if (vacio(t.ciiu, '0', '-1'))
    avisos.push('No tiene un código CIIU asignado en su configuración.');
  if (vacio(t.reteIva, '0', '-1'))
    avisos.push('El tercero no tiene una Retención de IVA (ReteIVA) asignada.');
  return {
    error: errores.length > 0 ? `Error de configuración del tercero: ${errores.join(' ')}` : null,
    avisos,
  };
}

const pesos = (v: number) =>
  `$ ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(v)}`;

/** El flete de la cabecera debe quedar repartido completo entre las líneas (a 2 decimales). */
export function errorFlete(fleteCabecera: number, fletesLineas: number[]): string | null {
  if (!(fleteCabecera > 0)) return null;
  const suma = fletesLineas.reduce((a, b) => a + b, 0);
  const diferencia = phpRound(fleteCabecera - suma, 2);
  if (diferencia === 0) return null;
  if (diferencia > 0) {
    return `Distribución de flete incompleta: falta distribuir ${pesos(diferencia)} de ${pesos(fleteCabecera)} del flete total.`;
  }
  return `Distribución de flete excede el total: se excede en ${pesos(Math.abs(diferencia))}. El flete total de la factura es ${pesos(fleteCabecera)}.`;
}

/** FactureFournisseur::validate: la ref del proveedor no puede quedar como "Copia de …". */
export const esRefCopia = (refProveedor: string | null): boolean =>
  /^Copia de /.test(refProveedor ?? '');
