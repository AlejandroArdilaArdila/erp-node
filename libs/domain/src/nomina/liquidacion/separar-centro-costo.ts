import { Decimal } from '@erp/shared';

/**
 * Separar una liquidación "Todos" (sin centro de costo) en una por centro de costo PADRE (raíz del
 * árbol) de cada empleado (_planSeparacionPorCC de custom/nomina/class/api_nomina.class.php).
 * Función pura: la revisión y los grupos; el servicio crea los encabezados y mueve las filas.
 */

export interface LiquidacionASeparar {
  id: number;
  ref: string;
  status: number;
  idCentroCosto: number;
}

export interface FilaASeparar {
  id: number;
  idUsuario: number;
  nombre: string;
  idCentroCosto: number;
  neto: Decimal;
}

export interface CentroCosto {
  id: number;
  idPadre: number;
  titulo: string;
}

export interface GrupoSeparacion {
  fk_cc: number;
  titulo: string;
  ref: string;
  empleados: number;
  neto: string;
  filas: number[];
}

export interface PlanSeparacion {
  puede: boolean;
  errores: string[];
  ref: string | null;
  grupos: GrupoSeparacion[];
}

/** Raíz del árbol: sube mientras el padre exista (y sin ciclos), como el PHP. */
export function raizCentroCosto(cc: number, padres: ReadonlyMap<number, number>): number {
  const vistos = new Set<number>();
  let actual = cc;
  for (;;) {
    const padre = padres.get(actual) ?? 0;
    if (actual <= 0 || !padre || !padres.has(padre) || vistos.has(actual)) return actual;
    vistos.add(actual);
    actual = padre;
  }
}

export function planSeparacion(d: {
  liquidacion: LiquidacionASeparar | null;
  filas: readonly FilaASeparar[];
  centros: readonly CentroCosto[];
  /** Liquidaciones del mismo período ya con ese centro de costo: fk_cc → {ref, status}. */
  existentes: ReadonlyMap<number, { ref: string; status: number }>;
}): PlanSeparacion {
  const plan: PlanSeparacion = { puede: false, errores: [], ref: null, grupos: [] };
  const l = d.liquidacion;
  if (!l) {
    plan.errores.push('La liquidación no existe.');
    return plan;
  }
  plan.ref = l.ref;
  if (l.status === 2) {
    plan.errores.push('La liquidación ya está validada: no se puede separar.');
    return plan;
  }
  if (l.idCentroCosto > 0) {
    plan.errores.push('La liquidación ya es de un centro de costo.');
    return plan;
  }
  const padres = new Map(d.centros.map((c) => [c.id, c.idPadre]));
  const titulos = new Map(d.centros.map((c) => [c.id, c.titulo]));
  const sinCC: string[] = [];
  const grupos = new Map<number, GrupoSeparacion & { suma: Decimal }>();
  for (const f of d.filas) {
    if (f.idCentroCosto <= 0 || !titulos.has(f.idCentroCosto)) {
      sinCC.push(f.nombre.trim() || `#${f.idUsuario}`);
      continue;
    }
    const r = raizCentroCosto(f.idCentroCosto, padres);
    let g = grupos.get(r);
    if (!g) {
      g = {
        fk_cc: r,
        titulo: titulos.get(r) ?? `#${r}`,
        ref: `${l.ref}-CC${r}`,
        empleados: 0,
        neto: '0',
        filas: [],
        suma: Decimal.CERO,
      };
      grupos.set(r, g);
    }
    g.empleados++;
    g.suma = g.suma.sumar(f.neto);
    g.filas.push(f.id);
  }
  if (grupos.size === 0 && sinCC.length === 0)
    plan.errores.push('La liquidación no tiene empleados.');
  if (sinCC.length) {
    sinCC.sort();
    plan.errores.push(
      `${sinCC.length} empleado(s) sin centro de costo en su perfil (asígneselo y vuelva a intentar): ${sinCC.join(', ')}`,
    );
  }
  for (const g of grupos.values()) {
    const ex = d.existentes.get(g.fk_cc);
    if (ex) {
      plan.errores.push(
        `El centro de costo ${g.titulo} ya tiene la liquidación ${ex.ref}${ex.status === 2 ? ' (validada)' : ''} en este período.`,
      );
    }
  }
  plan.grupos = [...grupos.values()]
    .sort((a, b) => a.fk_cc - b.fk_cc)
    .map(({ suma, ...g }) => ({ ...g, neto: suma.toString() }));
  plan.puede = plan.errores.length === 0;
  return plan;
}
