import type { FiltroApi } from './filtros';

/** Lo que usa del estado de la grilla en `dataStateChange` (enlace personalizado). */
export interface EstadoPagina {
  skip?: number;
  take?: number;
  sorted?: Array<{ name?: string; direction?: string }>;
}

/** Consulta de un listado del servidor (contrato común de `POST /api/web/<listado>/consulta`). */
export interface ConsultaServidor {
  desde: number;
  cantidad: number;
  orden: { campo: string; descendente: boolean } | null;
  filtros: FiltroApi[];
}

/**
 * Estado de la grilla (página y orden) + filtros de las columnas → consulta del servidor. Solo se
 * ordena por las columnas que el servidor permite (`ordenables`).
 */
export function aConsultaServidor(
  estado: EstadoPagina,
  filtros: FiltroApi[],
  ordenables: readonly string[],
): ConsultaServidor {
  const [orden] = estado.sorted ?? [];
  const campo = orden?.name;
  return {
    desde: Math.max(0, estado.skip ?? 0),
    cantidad: estado.take ?? 50,
    orden:
      campo && ordenables.includes(campo)
        ? { campo, descendente: orden?.direction === 'descending' }
        : null,
    filtros,
  };
}
