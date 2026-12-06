import type { Foto } from './informacion-tributaria.reglas.js';
import type { LineaPlantilla } from './plantillas-contables.repositorio.js';

export const NATURALEZAS = { D: 'Débito', C: 'Crédito' } as const;

/** Cuenta con su nombre: "14350101 - MERCANCÍAS". */
export function cuentaLegible(l: Pick<LineaPlantilla, 'cuenta' | 'nombreCuenta'>): string {
  return `${l.cuenta}${l.nombreCuenta ? ` - ${l.nombreCuenta}` : ''}`;
}

/**
 * Una línea en texto (resumenCuenta de plantillas.services.php):
 * "Tipo documento: … · Tipo contribuyente: … · Cuenta: … · Naturaleza: … · Forma de pago: …".
 */
export function resumenLinea(l: LineaPlantilla): string {
  return [
    `Tipo documento: ${l.tipoDocumento ?? l.idTipoDocumento}`,
    `Tipo contribuyente: ${l.tipoContribuyente ?? l.idTipoContribuyente}`,
    `Cuenta: ${cuentaLegible(l)}`,
    `Naturaleza: ${NATURALEZAS[l.naturaleza]}`,
    `Forma de pago: ${l.formaPago ?? 'Sin forma de pago'}`,
  ].join(' · ');
}

/** Lo que cambió entre dos versiones de una línea, un renglón por campo ("Campo: a → b"). */
export function cambiosLinea(antes: LineaPlantilla, despues: LineaPlantilla): string[] {
  const campos = (l: LineaPlantilla): Array<[string, string]> => [
    ['Tipo documento', l.tipoDocumento ?? String(l.idTipoDocumento)],
    ['Tipo contribuyente', l.tipoContribuyente ?? String(l.idTipoContribuyente)],
    ['Cuenta', cuentaLegible(l)],
    ['Naturaleza', NATURALEZAS[l.naturaleza]],
    ['Rol contable', l.idGrupoOverride === null ? 'El de la cuenta' : (l.grupo ?? '')],
  ];
  const a = campos(antes);
  return campos(despues)
    .map(([campo, valor], i) => [campo, a[i]?.[1] ?? '', valor] as const)
    .filter(([, va, vd]) => va !== vd)
    .map(([campo, va, vd]) => `${campo}: ${va} → ${vd}`);
}

/**
 * integrosPlantillaContableTabsFoto: la referencia, la fecha de creación y un renglón por cuenta,
 * para la auditoría global.
 */
export function fotoPlantilla(
  p: { ref: string; fechaCreacionCompleta: string | null } | null,
  lineas: LineaPlantilla[],
): Foto {
  const f: Foto = new Map();
  if (!p) return f;
  f.set('ref', { etiqueta: 'Referencia', valor: p.ref.trim() });
  f.set('date_creation', { etiqueta: 'Fecha de creación', valor: p.fechaCreacionCompleta ?? '' });
  for (const l of lineas) {
    f.set(`cuenta_${l.id}`, {
      etiqueta: `Cuenta ${l.cuenta} (${NATURALEZAS[l.naturaleza]})`,
      valor: resumenLinea(l),
    });
  }
  return f;
}

/** Bytes que caben en una columna TEXT (con margen). */
export const MAXIMO_DETALLE = 65_000;

/**
 * Recorta el detalle del historial a lo que cabe en la columna TEXT, por renglones enteros, y
 * avisa cuántos se omitieron. Corrige integros: con plantillas grandes el INSERT fallaba y la fila
 * del historial se perdía sin aviso.
 */
export function recortarDetalle(detalle: string, maximo = MAXIMO_DETALLE): string {
  if (Buffer.byteLength(detalle, 'utf8') <= maximo) return detalle;
  const renglones = detalle.split('\n');
  const quedan: string[] = [];
  let bytes = 0;
  for (const r of renglones) {
    const b = Buffer.byteLength(r, 'utf8') + 1;
    if (bytes + b > maximo - 100) break;
    quedan.push(r);
    bytes += b;
  }
  return `${quedan.join('\n')}\n… y ${renglones.length - quedan.length} renglón(es) más`;
}
