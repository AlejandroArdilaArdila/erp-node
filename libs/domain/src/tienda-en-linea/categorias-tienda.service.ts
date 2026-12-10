import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { CategoriasTiendaRepositorio } from './categorias-tienda.repositorio.js';
import { type CategoriaDeLaTienda, TiendaConfigService } from './tienda-config.service.js';

const malo = (error: string) => new BadRequestException({ error });

/**
 * Categoría de productos del ERP (CategoriasWebService.arbol). La entrega el controlador: este
 * dominio no importa Categorías porque Categorías → Productos → Inventario ya importa la tienda.
 */
export interface CategoriaErpTienda {
  id: number;
  nombre: string;
  idPadre: number | null;
  total: number;
}

/** Fila de la pantalla: una categoría de productos del ERP y su categoría de la tienda. */
export interface CategoriaTiendaFila {
  id: number;
  nombre: string;
  /** De la raíz a la categoría ("Pasillos › Lácteos › Quesos"). */
  ruta: string;
  /** Productos vinculados directamente. */
  productos: number;
  /** "slug/subslug", "slug/" (toda la categoría) o "" (sin asociar). */
  valor: string;
  /** Sugerida por nombre y no revisada. */
  auto: boolean;
}

export interface PantallaCategoriasTienda {
  /** null si no se pudieron leer (sin conexión): la pantalla no deja editar, como el ERP actual. */
  categoriasTienda: CategoriaDeLaTienda[] | null;
  error: string | null;
  filas: CategoriaTiendaFila[];
  /** Hay categoría de e-commerce: solo se listan las que están dentro de ella. */
  conRaiz: boolean;
  /** Categorías con productos sin categoría de la tienda. */
  sinAsociar: number;
}

const esquemaGuardar = z.object({
  cambios: z
    .array(z.object({ id: z.number().int().positive(), valor: z.string().trim().max(250) }))
    .max(5000),
  reenviar: z.boolean().default(true),
});

/** integrosecommerce_norm: sin tildes, minúsculas y guiones. */
export function normalizarNombreTienda(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[øØ]/g, 'o')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * autoMapCategories: para una categoría del ERP, la subcategoría de la tienda con el mismo nombre
 * (si es única) o, si no, la categoría (pasillo) con ese nombre. null si no hay.
 */
export function sugerirCategoriaTienda(
  nombre: string,
  tienda: CategoriaDeLaTienda[],
): { categoria: string; subcategoria: string } | null {
  const clave = normalizarNombreTienda(nombre);
  const subs = tienda.flatMap((a) =>
    a.subcategorias
      .filter((s) => normalizarNombreTienda(s.nombre) === clave)
      .map((s) => ({ categoria: a.slug, subcategoria: s.slug })),
  );
  if (subs.length === 1) return subs[0] ?? null;
  // Como el ERP actual: si dos pasillos se llaman igual, gana el último.
  const pasillo = [...tienda].reverse().find((a) => normalizarNombreTienda(a.nombre) === clave);
  return pasillo ? { categoria: pasillo.slug, subcategoria: '' } : null;
}

/**
 * Tienda en línea · Categorías de la tienda (custom/integrosecommerce/admin/categorias.php): a qué
 * categoría o subcategoría de la tienda va cada categoría de productos del ERP. Solo
 * administradores. Las categorías de la tienda se leen de su API (solo GET).
 */
@Injectable()
export class CategoriasTiendaService {
  constructor(
    private readonly repo: CategoriasTiendaRepositorio,
    private readonly config: TiendaConfigService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) throw new ForbiddenException({ error: 'No autorizado' });
  }

  /** Categorías de productos del ERP (dentro de la de e-commerce, si hay) con su ruta. */
  private async categoriasErp(todas: CategoriaErpTienda[]): Promise<{
    filas: Array<{ id: number; nombre: string; ruta: string; productos: number }>;
    conRaiz: boolean;
  }> {
    const v = await this.constantes.valores(['INTEGROSECOMMERCE_CATEGORIA_RAIZ']);
    const raiz = Number.parseInt(v.get('INTEGROSECOMMERCE_CATEGORIA_RAIZ') ?? '', 10) || 0;
    const porId = new Map(todas.map((c) => [c.id, c]));
    const cadena = (id: number): number[] => {
      const ids: number[] = [];
      let actual = porId.get(id);
      for (let i = 0; actual && i < 30; i++) {
        ids.unshift(actual.id);
        actual = actual.idPadre ? porId.get(actual.idPadre) : undefined;
      }
      return ids;
    };
    const filas = todas
      // integrosecommerce_category_under: la raíz misma no se lista, solo lo que está dentro.
      .filter((c) => raiz === 0 || (c.id !== raiz && cadena(c.id).includes(raiz)))
      .map((c) => ({
        id: c.id,
        nombre: c.nombre,
        ruta: cadena(c.id)
          .map((id) => porId.get(id)?.nombre ?? '')
          .join(' › '),
        productos: c.total,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre) || a.id - b.id);
    return { filas, conRaiz: raiz > 0 };
  }

  async pantalla(
    actor: UsuarioAutenticado,
    todas: CategoriaErpTienda[],
  ): Promise<PantallaCategoriasTienda> {
    this.exigirAdmin(actor);
    const [tienda, erp, asociaciones] = await Promise.all([
      this.config.arbolTienda(),
      this.categoriasErp(todas),
      this.repo.asociaciones(null),
    ]);
    const porCategoria = new Map(asociaciones.map((a) => [a.idCategoria, a]));
    const filas = erp.filas.map((c) => {
      const a = porCategoria.get(c.id);
      const valor = a && a.categoria !== '' ? `${a.categoria}/${a.subcategoria}` : '';
      return { ...c, valor, auto: !!a?.auto && valor !== '' };
    });
    return {
      categoriasTienda: tienda.categorias,
      error: tienda.error,
      filas,
      conRaiz: erp.conRaiz,
      sinAsociar: filas.filter((f) => f.valor === '' && f.productos > 0).length,
    };
  }

  private async exigirTienda(): Promise<CategoriaDeLaTienda[]> {
    const t = await this.config.arbolTienda();
    if (!t.categorias) {
      throw new ServiceUnavailableException({
        error: `No se pudieron leer las categorías de la tienda: ${t.error ?? ''}`,
      });
    }
    return t.categorias;
  }

  /** action=save: guarda las que cambiaron y, si se pide, deja pendientes sus productos. */
  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
    todas: CategoriaErpTienda[],
  ): Promise<{ actualizadas: number; productos: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const r = esquemaGuardar.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    // Fuera de la transacción: la lectura a la tienda (ADR 0004).
    const tienda = await this.exigirTienda();
    const validos = new Set(
      tienda.flatMap((a) => [`${a.slug}/`, ...a.subcategorias.map((s) => `${a.slug}/${s.slug}`)]),
    );
    const permitidas = new Set((await this.categoriasErp(todas)).filas.map((f) => f.id));
    const cambios = new Map<number, string>();
    for (const c of r.data.cambios) {
      // Corrige el ERP actual: una categoría de la tienda que ya no existe se saltaba sin avisar.
      if (c.valor !== '' && !validos.has(c.valor.includes('/') ? c.valor : `${c.valor}/`)) {
        throw malo(
          `La categoría de la tienda "${c.valor}" no existe (¿la borraron en la tienda?).`,
        );
      }
      if (!permitidas.has(c.id)) throw malo(`La categoría ${c.id} no se puede asociar aquí.`);
      cambios.set(c.id, c.valor);
    }
    const res = await this.transacciones.ejecutar(async (tx) => {
      const antes = new Map(
        (await this.repo.asociaciones(tx)).map((a) => [
          a.idCategoria,
          `${a.categoria}/${a.subcategoria}`,
        ]),
      );
      const cambiadas: number[] = [];
      for (const id of [...cambios.keys()].sort((a, b) => a - b)) {
        const valor = cambios.get(id) ?? '';
        const [categoria = '', subcategoria = ''] = valor === '' ? [] : valor.split('/', 2);
        if ((antes.get(id) ?? '/') === `${categoria}/${subcategoria}`) continue;
        await this.repo.guardar(tx, { idCategoria: id, categoria, subcategoria, auto: false });
        cambiadas.push(id);
      }
      const productos =
        r.data.reenviar && cambiadas.length > 0
          ? await this.repo.marcarDatosDeCategorias(tx, cambiadas)
          : 0;
      return { actualizadas: cambiadas.length, productos };
    });
    return {
      ...res,
      mensaje: `${res.actualizadas} categorías actualizadas.${res.productos ? ` ${res.productos} productos quedaron pendientes de enviar.` : ''}`,
    };
  }

  /** action=auto: asocia por nombre las categorías que aún no tienen categoría de la tienda. */
  async asociarPorNombre(
    actor: UsuarioAutenticado,
    todas: CategoriaErpTienda[],
  ): Promise<{ asociadas: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const tienda = await this.exigirTienda();
    const erp = await this.categoriasErp(todas);
    const asociadas = await this.transacciones.ejecutar(async (tx) => {
      const con = new Set(
        (await this.repo.asociaciones(tx))
          .filter((a) => a.categoria !== '')
          .map((a) => a.idCategoria),
      );
      let n = 0;
      for (const c of [...erp.filas].sort((a, b) => a.id - b.id)) {
        if (con.has(c.id)) continue;
        const s = sugerirCategoriaTienda(c.nombre, tienda);
        if (!s) continue;
        await this.repo.guardar(tx, { idCategoria: c.id, ...s, auto: true });
        n++;
      }
      return n;
    });
    return {
      asociadas,
      mensaje: `${asociadas} categorías asociadas por nombre. Revísalas antes de sincronizar.`,
    };
  }
}
