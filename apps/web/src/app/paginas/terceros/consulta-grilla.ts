import type { CampoTercero, ConsultaTerceros, FiltroTerceros, Operador } from './terceros-api';

/** Lo que usa de un predicado de Syncfusion (`DataStateChangeEventArgs.where`). */
export interface PredicadoGrilla {
  field?: string;
  operator?: string;
  value?: unknown;
  isComplex?: boolean;
  condition?: string;
  predicates?: PredicadoGrilla[];
}

/** Lo que usa del estado de la grilla en `dataStateChange` (enlace personalizado). */
export interface EstadoGrilla {
  skip?: number;
  take?: number;
  sorted?: Array<{ name?: string; direction?: string }>;
  where?: PredicadoGrilla[];
}

/** Error de un filtro que la API no puede expresar; el texto es para el usuario. */
export class FiltroNoSoportado extends Error {}

const OPERADORES: Record<string, Operador> = {
  contains: 'contiene',
  startswith: 'empiezaCon',
  endswith: 'terminaCon',
  equal: 'igual',
  notequal: 'distinto',
  greaterthan: 'mayor',
  greaterthanorequal: 'mayorIgual',
  lessthan: 'menor',
  lessthanorequal: 'menorIgual',
};

/** Columnas de la grilla que se pueden filtrar y ordenar (campo de la grilla = campo de la API). */
export const CAMPOS_GRILLA: readonly CampoTercero[] = [
  'id',
  'documento',
  'nombre',
  'alias',
  'correo',
  'direccion',
  'telefono',
  'ciudad',
  'departamento',
  'region',
  'pais',
  'tipoTercero',
  'url',
  'codigoCliente',
  'codigoProveedor',
  'fechaCreacion',
  'estado',
];

const dosDigitos = (n: number) => String(n).padStart(2, '0');

/** Valor de un predicado para la API: las fechas como `YYYY-MM-DD` del día local. */
function valorApi(v: unknown): string | number {
  if (v instanceof Date) {
    return `${v.getFullYear()}-${dosDigitos(v.getMonth() + 1)}-${dosDigitos(v.getDate())}`;
  }
  if (typeof v === 'number') return v;
  return String(v ?? '');
}

function hoja(p: PredicadoGrilla): FiltroTerceros {
  const campo = p.field as CampoTercero;
  const operador = OPERADORES[String(p.operator ?? '').toLowerCase()];
  if (!CAMPOS_GRILLA.includes(campo) || !operador) {
    throw new FiltroNoSoportado(`No se puede filtrar así la columna ${p.field ?? ''}.`);
  }
  return { campo, operador, valores: [valorApi(p.value)] };
}

/**
 * Filtros de la grilla → filtros de la API. Las condiciones unidas con AND son filtros aparte; un
 * grupo con OR solo se puede expresar si es la misma columna y el mismo operador (varios valores),
 * porque la API une los filtros con AND.
 */
export function aFiltros(where: PredicadoGrilla[] | undefined): FiltroTerceros[] {
  const filtros: FiltroTerceros[] = [];
  const visitar = (p: PredicadoGrilla): void => {
    if (!p.isComplex) {
      filtros.push(hoja(p));
      return;
    }
    const partes = p.predicates ?? [];
    if (String(p.condition).toLowerCase() !== 'or') {
      partes.forEach(visitar);
      return;
    }
    const simples = partes.map((h) => {
      if (h.isComplex) throw new FiltroNoSoportado('Ese filtro combinado no se puede aplicar.');
      return hoja(h);
    });
    const [primero] = simples;
    if (!primero) return;
    if (simples.some((s) => s.campo !== primero.campo || s.operador !== primero.operador)) {
      throw new FiltroNoSoportado(
        `En ${primero.campo}, "o" solo se puede usar con la misma condición (p. ej. igual a A o igual a B).`,
      );
    }
    filtros.push({ ...primero, valores: simples.flatMap((s) => s.valores) });
  };
  (where ?? []).forEach(visitar);
  return filtros;
}

/**
 * Estado de la grilla + filtros fijos de la pantalla (naturaleza, estado) → consulta de la API.
 * Lanza `FiltroNoSoportado` si un filtro no se puede expresar.
 */
export function aConsulta(estado: EstadoGrilla, fijos: FiltroTerceros[] = []): ConsultaTerceros {
  const [orden] = estado.sorted ?? [];
  const campoOrden = orden?.name as CampoTercero | undefined;
  return {
    desde: Math.max(0, estado.skip ?? 0),
    cantidad: estado.take ?? 50,
    orden:
      campoOrden && campoOrden !== 'naturaleza' && CAMPOS_GRILLA.includes(campoOrden)
        ? { campo: campoOrden, descendente: orden?.direction === 'descending' }
        : null,
    filtros: [...aFiltros(estado.where), ...fijos],
  };
}
