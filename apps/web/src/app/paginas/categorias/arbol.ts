/** Lo mínimo de una categoría para armar el árbol. */
export interface NodoBase {
  id: number;
  idPadre: number | null;
  nombre: string;
  /** Código rápido (también se busca por él). */
  codigo?: string | null;
  posicion: number;
}

/** Renglón visible del árbol (lista aplanada con su nivel). */
export interface RenglonArbol<T extends NodoBase> {
  nodo: T;
  nivel: number;
  hijos: number;
  abierto: boolean;
  /** Coincide con la búsqueda (los demás se muestran por ser sus ancestros). */
  coincide: boolean;
}

/** Sin tildes ni mayúsculas, para buscar. */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

const ordenar = <T extends NodoBase>(a: T, b: T) =>
  a.posicion - b.posicion || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });

/**
 * Hijos de cada nodo (clave null = raíces), ordenados por posición y nombre. Un nodo cuyo padre no
 * está en la lista (o que forma un ciclo) se muestra como raíz para que no desaparezca.
 */
export function hijosPorPadre<T extends NodoBase>(lista: readonly T[]): Map<number | null, T[]> {
  const ids = new Map(lista.map((n) => [n.id, n]));
  const enCiclo = (n: T): boolean => {
    const vistos = new Set<number>([n.id]);
    for (let p = n.idPadre; p !== null; p = ids.get(p)?.idPadre ?? null) {
      if (vistos.has(p)) return true;
      if (!ids.has(p)) return false;
      vistos.add(p);
    }
    return false;
  };
  const mapa = new Map<number | null, T[]>();
  for (const n of lista) {
    const padre = n.idPadre !== null && ids.has(n.idPadre) && !enCiclo(n) ? n.idPadre : null;
    mapa.set(padre, [...(mapa.get(padre) ?? []), n]);
  }
  for (const hijos of mapa.values()) hijos.sort(ordenar);
  return mapa;
}

/**
 * Renglones visibles: los hijos de los nodos abiertos. Con búsqueda, los que coinciden y sus
 * ancestros, todos abiertos.
 */
export function renglones<T extends NodoBase>(
  lista: readonly T[],
  abiertos: ReadonlySet<number>,
  busqueda = '',
): Array<RenglonArbol<T>> {
  const mapa = hijosPorPadre(lista);
  const q = normalizar(busqueda);
  const incluidos = new Set<number>();
  const coinciden = new Set<number>();
  if (q) {
    const padres = new Map(lista.map((n) => [n.id, n.idPadre]));
    for (const n of lista) {
      if (!normalizar(n.nombre).includes(q) && !normalizar(n.codigo ?? '').includes(q)) continue;
      coinciden.add(n.id);
      for (
        let x: number | null = n.id;
        x !== null && !incluidos.has(x);
        x = padres.get(x) ?? null
      ) {
        incluidos.add(x);
      }
    }
  }
  const salida: Array<RenglonArbol<T>> = [];
  const recorrer = (padre: number | null, nivel: number) => {
    for (const n of mapa.get(padre) ?? []) {
      if (q && !incluidos.has(n.id)) continue;
      const hijos = mapa.get(n.id)?.length ?? 0;
      const abierto = q ? true : abiertos.has(n.id);
      salida.push({ nodo: n, nivel, hijos, abierto, coincide: !q || coinciden.has(n.id) });
      if (hijos > 0 && abierto) recorrer(n.id, nivel + 1);
    }
  };
  recorrer(null, 0);
  return salida;
}

/** Ruta "Padre › Hija › Nieta" de cada nodo. */
export function rutas<T extends NodoBase>(lista: readonly T[]): Map<number, string> {
  const ids = new Map(lista.map((n) => [n.id, n]));
  const salida = new Map<number, string>();
  for (const n of lista) {
    const partes: string[] = [];
    const vistos = new Set<number>();
    for (let x: T | undefined = n; x && !vistos.has(x.id); x = ids.get(x.idPadre ?? -1)) {
      vistos.add(x.id);
      partes.unshift(x.nombre);
    }
    salida.set(n.id, partes.join(' › '));
  }
  return salida;
}

/** El nodo y todos sus descendientes (no pueden ser su padre). */
export function conDescendientes<T extends NodoBase>(lista: readonly T[], id: number): Set<number> {
  const mapa = hijosPorPadre(lista);
  const salida = new Set<number>([id]);
  const pendientes = [id];
  for (let x = pendientes.pop(); x !== undefined; x = pendientes.pop()) {
    for (const h of mapa.get(x) ?? []) {
      if (!salida.has(h.id)) {
        salida.add(h.id);
        pendientes.push(h.id);
      }
    }
  }
  return salida;
}

/** Ids de los nodos que tienen hijos (para "expandir todo"). */
export function conHijos<T extends NodoBase>(lista: readonly T[]): Set<number> {
  return new Set(lista.map((n) => n.idPadre).filter((x): x is number => x !== null));
}
