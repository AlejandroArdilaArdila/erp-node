

/** Opción de una lista: id y texto. */
export interface Opcion {
  id: number;
  label: string;
}

/** Respuesta de las grillas del liquidador (como api_nomina): filas y total. */
export interface PaginaNomina<T> {
  rowData: T[];
  count: number;
}

export const pagina = <T>(r: PaginaNomina<T>) => ({ filas: r.rowData, total: r.count });

export const BASE = '/api/web/nomina';

export const NOMINAS = `${BASE}/nominas`;
