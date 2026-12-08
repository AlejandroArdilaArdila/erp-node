import { Injectable, Logger } from '@nestjs/common';
import { ResumenCierreProductosRepositorio } from './resumen-cierre-productos.repositorio.js';

/**
 * Productos y categorías de los resúmenes informativos del cierre de caja
 * (_contextoResumenesCierre y _categoriaPrincipalProductos de CierresApi en integrospos).
 */
@Injectable()
export class ResumenCierreProductosService {
  private readonly log = new Logger(ResumenCierreProductosService.name);

  constructor(private readonly repositorio: ResumenCierreProductosRepositorio) {}

  /**
   * Productos o servicios «externos» (marcados resumen_cierre_caja): id → nombre. Sin el
   * extrafield en la base (otra empresa), ninguno, como integros cuando la consulta falla.
   */
  async externos(): Promise<Map<number, string>> {
    try {
      return await this.repositorio.marcados();
    } catch (e) {
      this.log.warn(`Sin productos de resumen de cierre: ${(e as Error).message}`);
      return new Map();
    }
  }

  /**
   * Categoría principal de cada producto: la hija directa de `padre` (CATEGORIA_INFORME_CIERRE)
   * que sea ancestro o igual de alguna de sus categorías; con varias, la de la categoría asignada
   * de menor id; sin rama bajo el padre, «Sin categoría». null si el padre no existe (la sección
   * no se arma).
   */
  async categoriaPrincipal(
    padre: number,
    productos: number[],
  ): Promise<Map<number, string> | null> {
    if (padre <= 0) return null;
    const cats = await this.repositorio.categorias();
    if (!cats.has(padre)) return null;
    const asignadas = new Map<number, number[]>();
    for (const a of await this.repositorio.categoriasDe(productos.filter((p) => p > 0))) {
      if (!cats.has(a.categoria)) continue;
      asignadas.set(a.producto, [...(asignadas.get(a.producto) ?? []), a.categoria]);
    }
    // Sube por el padre hasta la hija directa; 0 si no cuelga de él (protegido contra ciclos).
    const hijaDe = (id: number) => {
      const visto = new Set<number>();
      let c = id;
      while (c && cats.has(c) && !visto.has(c)) {
        visto.add(c);
        const cat = cats.get(c)!;
        if (cat.padre === padre) return c;
        c = cat.padre;
      }
      return 0;
    };
    const r = new Map<number, string>();
    for (const p of productos) {
      let etiqueta = 'Sin categoría';
      for (const c of asignadas.get(p) ?? []) {
        const hija = hijaDe(c);
        if (hija) {
          etiqueta = cats.get(hija)!.nombre;
          break;
        }
      }
      r.set(p, etiqueta);
    }
    return r;
  }
}
