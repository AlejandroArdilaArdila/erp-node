import { phpTrim } from '@erp/shared';
import type { CuentaPuc } from './puc.repositorio.js';

/** Niveles del PUC por cantidad de dígitos: clase, grupo, cuenta, subcuenta, auxiliar (y 10). */
export const NIVELES_PUC = [1, 2, 4, 6, 8, 10] as const;

/**
 * Código de la cuenta padre (getCuentaPadre de integros): el código sin sus 2 últimos dígitos; los
 * de 2 dígitos cuelgan de la clase (1 dígito) y la clase no tiene padre. null si el nivel no es
 * válido. Corrige integros: acepta auxiliares de 10 dígitos (la importación ya los permitía).
 */
export function codigoPadre(codigo: string): string | null {
  const largo = codigo.length;
  if (!(NIVELES_PUC as readonly number[]).includes(largo) || largo === 1) return null;
  return codigo.slice(0, largo === 2 ? 1 : largo - 2);
}

export function esNivelValido(codigo: string): boolean {
  return /^\d+$/.test(codigo) && (NIVELES_PUC as readonly number[]).includes(codigo.length);
}

const IMPUESTOS: Record<number, string> = { 1: 'No aplica', 2: 'Cuenta exenta', 3: 'Aplica' };
const CONCEPTOS: Record<number, string> = { 1: 'Fuente/Renta', 2: 'ICA', 3: 'Especial' };
const siNo = (v: boolean) => (v ? 'Sí' : 'No');

/** integrosPucTabsFoto: campos legibles de una cuenta para la auditoría. */
export function fotoCuenta(
  c: CuentaPuc,
  nombrePadre: string | null,
): Map<string, { etiqueta: string; valor: string }> {
  const f = new Map<string, { etiqueta: string; valor: string }>();
  const poner = (campo: string, etiqueta: string, valor: string) =>
    // trim de PHP: conserva el espacio duro (hay nombres del plan que terminan en él).
    f.set(campo, { etiqueta, valor: phpTrim(valor) });
  poner('codigo', 'Código de la cuenta', c.codigo);
  poner('nombre', 'Nombre de la cuenta', c.nombre);
  poner(
    'fk_cuenta_padre',
    'Cuenta padre',
    c.codigoPadre && c.codigoPadre !== '0'
      ? `${c.codigoPadre}${nombrePadre ? ` - ${nombrePadre}` : ''}`
      : '',
  );
  poner('fk_tipo_cuenta', 'Tipo de cuenta', c.tipo ?? (c.idTipo === null ? '' : String(c.idTipo)));
  poner(
    'fk_grupo_cuenta',
    'Grupo de cuentas',
    c.grupo ?? (c.idGrupo === null ? '' : String(c.idGrupo)),
  );
  poner(
    'fk_clasificacion',
    'Clasificación',
    c.clasificacion ?? (c.idClasificacion === null ? '' : String(c.idClasificacion)),
  );
  poner('base', 'Base (UVT)', String(c.base));
  poner('porcentaje', 'Porcentaje', `${String(Math.round(Number(c.porcentaje) * 10000) / 10000)}%`);
  poner(
    'fk_impuesto',
    'Impuesto bancario',
    c.impuesto === null ? '' : (IMPUESTOS[c.impuesto] ?? String(c.impuesto)),
  );
  poner(
    'fk_tercero',
    'Tercero asociado',
    c.idTercero === null ? '' : `${c.idTercero}${c.nombreTercero ? ` - ${c.nombreTercero}` : ''}`,
  );
  poner(
    'concepto_autorretencion',
    'Concepto de autorretención',
    c.conceptoAutorretencion === null
      ? ''
      : (CONCEPTOS[c.conceptoAutorretencion] ?? String(c.conceptoAutorretencion)),
  );
  poner('oculto', 'Oculto', siNo(c.oculta));
  poner('tercero', '¿Maneja tercero?', siNo(c.manejaTercero));
  poner('inflacion', 'Ajuste de inflación', siNo(c.inflacion));
  poner('estado', 'Estado', c.activa ? 'Activa' : 'Inactiva');
  poner('moneda_extranjera', '¿Maneja moneda ext?', siNo(c.monedaExtranjera));
  return f;
}
