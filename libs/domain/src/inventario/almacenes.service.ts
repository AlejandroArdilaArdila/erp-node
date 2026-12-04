import { Injectable } from '@nestjs/common';
import { type Almacen, AlmacenesRepositorio } from './almacenes.repositorio.js';

/** Elemento de GET /api.php/integrospos/pos/almacenes/jerarquia (contrato apipos). */
export interface SucursalLegado {
  id: number;
  nombre: string;
  hijos: Array<{ id: number; nombre: string }>;
}

@Injectable()
export class AlmacenesService {
  constructor(private readonly almacenes: AlmacenesRepositorio) {}

  /**
   * Réplica de ConfiguracionService::almacenesJerarquia (apipos): sucursales
   * (almacenes abiertos sin padre) con sus almacenes hijos abiertos, todo en
   * orden de ref.
   *
   * Igual que el original, solo hay dos niveles: un almacén cuyo padre está
   * cerrado, o cuyo padre es a su vez hijo de otro, no aparece en el resultado.
   */
  async jerarquia(): Promise<SucursalLegado[]> {
    const abiertos = await this.almacenes.abiertos();

    const hijosPorPadre = new Map<number, Almacen[]>();
    for (const almacen of abiertos) {
      if (almacen.idPadre > 0) {
        const hijos = hijosPorPadre.get(almacen.idPadre) ?? [];
        hijos.push(almacen);
        hijosPorPadre.set(almacen.idPadre, hijos);
      }
    }

    return abiertos
      .filter((a) => a.idPadre <= 0)
      .map((sucursal) => ({
        id: sucursal.id,
        nombre: sucursal.nombre,
        hijos: (hijosPorPadre.get(sucursal.id) ?? []).map((h) => ({ id: h.id, nombre: h.nombre })),
      }));
  }

  /**
   * ref (nombre) de cada almacén pedido, de cualquier estado. Los que no
   * existen no aparecen en el mapa. Los ids repetidos se consultan una vez.
   */
  async refsPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.almacenes.refsPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.ref]));
  }

  /** Sucursales (almacenes sin padre, de cualquier estado) por ref: integrosGetAlmacenesPadre. */
  async sucursales(): Promise<Map<number, string>> {
    const todos = await this.almacenes.todos();
    return new Map(todos.filter((a) => a.idPadre <= 0).map((a) => [a.id, a.nombre]));
  }

  /** Todos los almacenes (de cualquier estado) con su padre y si están abiertos. */
  todosConEstado(): Promise<
    Array<{ id: number; nombre: string; idPadre: number; abierto: boolean }>
  > {
    return this.almacenes.todosConEstado();
  }

  /**
   * Almacenes en que opera un usuario sin el permiso integros.almacenes.cualquiera: el asignado y
   * sus hijos directos (integrosResolverAlmacenOperacion + integrosGetAlmacenConHijos). Vacío si no
   * tiene almacén asignado.
   */
  async permitidosDeUsuario(idUsuario: number): Promise<number[]> {
    const asignado = await this.almacenes.asignadoA(idUsuario);
    if (asignado <= 0) return [];
    const hijos = (await this.almacenes.todos())
      .filter((a) => a.idPadre === asignado)
      .map((a) => a.id);
    return [asignado, ...hijos];
  }

  /**
   * Sucursal (almacén raíz) del almacén asignado al usuario, o 0 si no tiene
   * (integrosGetAlmacenUsuario + integrosGetAlmacenRaiz; un ciclo corta en el último visto).
   */
  async sucursalDeUsuario(idUsuario: number): Promise<number> {
    const asignado = await this.almacenes.asignadoA(idUsuario);
    if (asignado <= 0) return 0;
    const padres = new Map((await this.almacenes.todos()).map((a) => [a.id, a.idPadre]));
    let actual = asignado;
    const vistos = new Set<number>();
    while (!vistos.has(actual)) {
      vistos.add(actual);
      const padre = padres.get(actual);
      if (padre === undefined) return vistos.size === 1 ? 0 : actual;
      if (padre <= 0) return actual;
      actual = padre;
    }
    return actual;
  }
}
