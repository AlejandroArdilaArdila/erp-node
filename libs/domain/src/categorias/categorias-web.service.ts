import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { FichaProductoService } from '@erp/domain/productos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CategoriaGuardada,
  CategoriasWebRepositorio,
  type DatosCategoria,
  type ElementoCategoria,
} from './categorias-web.repositorio.js';
import {
  CLAVES_TIPO,
  type ClaveTipoCategoria,
  TIPOS_CATEGORIA,
  type TipoCategoria,
  tipoPorClave,
  tipoPorNumero,
} from './tipos-categoria.js';

/** ¿Tiene el permiso? (lo arma el controlador con los permisos de la sesión). */
export type TienePermisoCategoria = (permiso: string) => boolean;

export interface TipoCategoriaWeb {
  clave: ClaveTipoCategoria;
  titulo: string;
  icono: string;
  /** Categorías de este tipo. */
  total: number;
  /** Puede ver los elementos y agregarlos o quitarlos. */
  verElementos: boolean;
  vincular: boolean;
}

export interface CategoriaWeb extends Omit<CategoriaGuardada, 'tipo'> {
  tipo: ClaveTipoCategoria;
}

export interface FichaCategoria extends CategoriaWeb {
  /** De la raíz al padre. */
  ruta: Array<{ id: number; nombre: string }>;
  subcategorias: number;
  verElementos: boolean;
  vincular: boolean;
}

export interface EliminableCategoria {
  eliminable: boolean;
  motivos: string[];
  /** Subcategorías que pasan al padre al eliminarla. */
  subcategorias: string[];
}

/** Mismo candado para crear, editar y eliminar: nombres por nivel y árbol sin ciclos. */
const CANDADO = 'categorias-arbol';
const MAX_VINCULAR = 500;

const esquemaDatos = z
  .object({
    nombre: z
      .string({ error: 'La etiqueta es obligatoria' })
      .trim()
      .min(1, 'La etiqueta es obligatoria')
      .max(180, 'Etiqueta: máximo 180 caracteres'),
    codigo: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toUpperCase() : null))
      .refine(
        (v) => v === null || /^[A-Z0-9]{1,7}$/.test(v),
        'Código rápido: de 1 a 7 letras o números, sin espacios ni tildes',
      ),
    descripcion: z
      .string()
      .trim()
      .max(65_000, 'Descripción: demasiado larga')
      .nullish()
      .transform((v) => (v ? v : null)),
    color: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.replace(/^#/, '').toLowerCase() : null))
      .refine((v) => v === null || /^[0-9a-f]{6}$/.test(v), 'Color inválido (use #rrggbb)'),
    idPadre: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    visible: z.boolean().default(true),
    posicion: z.number().int().min(0).max(999_999).default(0),
  })
  .strict();

const esquemaNueva = esquemaDatos
  .extend({ tipo: z.enum(CLAVES_TIPO, { error: 'Tipo de categoría inválido' }) })
  .strict();

const esquemaIds = z
  .object({
    ids: z
      .array(z.number().int().positive())
      .min(1, 'Elija al menos un elemento')
      .max(MAX_VINCULAR, `Máximo ${MAX_VINCULAR} elementos a la vez`)
      .transform((l) => [...new Set(l)]),
  })
  .strict();

function validar<T>(e: z.ZodType<T>, entrada: unknown): T {
  const r = e.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

const ETIQUETAS: Record<keyof DatosCategoria, string> = {
  nombre: 'Etiqueta',
  codigo: 'Código rápido',
  descripcion: 'Descripción',
  color: 'Color',
  idPadre: 'Categoría padre',
  posicion: 'Posición',
  visible: 'Visible',
};
/** Columna de llx_categorie para el detalle de auditoría (los mismos campos de integros). */
const CAMPO: Record<keyof DatosCategoria, string> = {
  nombre: 'label',
  codigo: 'codigo',
  descripcion: 'description',
  color: 'color',
  idPadre: 'fk_parent',
  posicion: 'position',
  visible: 'visible',
};

/**
 * Categorías de la aplicación web (reemplaza categories/index.php, categorie_list.php, card.php,
 * edit.php y viewcat.php). Mismos datos que Categorie::create/update/delete/add_type/del_type y la
 * auditoría de integros (módulo categorias); los vínculos de productos van a la cola de la tienda
 * en línea, como el trigger CATEGORY_LINK/UNLINK de integrosecommerce. Permisos: categorie.lire /
 * creer / supprimer (los exige el controlador) y, para los elementos, el permiso de su módulo.
 *
 * Corrige Dolibarr (ver docs/pendientes-equipo.md):
 *  - el nombre repetido en el mismo nivel se revisa dentro de un candado (antes, fuera de la
 *    transacción: dos altas a la vez lo repetían);
 *  - eliminar no quita en silencio los elementos ni deja promociones sin categoría: explica qué
 *    la usa;
 *  - renombrar o mover una categoría de productos reenvía sus productos a la tienda (el nombre de la
 *    categoría viaja con el producto y no se actualizaba);
 *  - el padre tiene que ser del mismo tipo y el color un hexadecimal válido.
 */
@Injectable()
export class CategoriasWebService {
  constructor(
    private readonly repositorio: CategoriasWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly productos: FichaProductoService,
    private readonly reloj: Reloj,
  ) {}

  /** Tipos cuyo módulo está encendido, con su total de categorías. */
  async tipos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCategoria,
  ): Promise<TipoCategoriaWeb[]> {
    const activos = await this.tiposActivos();
    const totales = await this.repositorio.totalesPorTipo(actor.entity);
    return activos.map((t) => ({
      clave: t.clave,
      titulo: t.titulo,
      icono: t.icono,
      total: totales.get(t.tipo) ?? 0,
      verElementos: tiene(t.permisoVer),
      vincular: tiene('categorie.creer') && tiene(t.permisoVincular),
    }));
  }

  async arbol(actor: UsuarioAutenticado, clave: string | undefined): Promise<CategoriaWeb[]> {
    const tipo = await this.tipoActivo(clave);
    const filas = await this.repositorio.arbol(tipo, actor.entity);
    return filas.map((f) => ({ ...f, tipo: tipo.clave }));
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCategoria,
  ): Promise<FichaCategoria> {
    const ej = this.repositorio.ejecutorLectura();
    const { tipo, categoria } = await this.cargar(ej, actor, id);
    const [ruta, hijas] = await Promise.all([
      this.repositorio.ancestros(ej, categoria.idPadre),
      this.repositorio.hijas(ej, id),
    ]);
    return {
      ...categoria,
      tipo: tipo.clave,
      ruta: ruta.reverse(),
      subcategorias: hijas.length,
      verElementos: tiene(tipo.permisoVer),
      vincular: tiene('categorie.creer') && tiene(tipo.permisoVincular),
    };
  }

  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCategoria,
  ): Promise<FichaCategoria> {
    const { tipo: clave, ...datos } = validar(esquemaNueva, entrada);
    const tipo = await this.tipoActivo(clave);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const padre = await this.validarPadre(tx, actor, tipo, datos.idPadre, null);
      await this.validarNombre(tx, actor, tipo, datos, null);
      await this.validarCodigo(tx, actor, tipo, datos.codigo, null);
      const nueva = await this.repositorio.crear(tx, datos, {
        tipo: tipo.tipo,
        entity: actor.entity,
        idAutor: actor.id,
        ahora,
      });
      // Como CATEGORY_CREATE de integros: todo lo que tiene queda como "después".
      const cambios = [
        { campo: 'type', etiqueta: 'Tipo', antes: '', despues: tipo.titulo },
        ...diferencias(null, datos, null, padre),
      ];
      await this.repositorio.registrarCambios(tx, {
        idCategoria: nueva,
        idAutor: actor.id,
        ahora,
        card: '/categories/edit.php',
        cambios,
      });
      return nueva;
    });
    return this.ficha(actor, id, tiene);
  }

  async actualizar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCategoria,
  ): Promise<FichaCategoria> {
    const datos = validar(esquemaDatos, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const { tipo, categoria: antes } = await this.cargar(tx, actor, id);
      const padre = await this.validarPadre(tx, actor, tipo, datos.idPadre, id);
      if (datos.nombre !== antes.nombre || datos.idPadre !== antes.idPadre) {
        await this.validarNombre(tx, actor, tipo, datos, id);
      }
      if (datos.codigo !== antes.codigo) {
        await this.validarCodigo(tx, actor, tipo, datos.codigo, id);
      }
      const padreAntes =
        antes.idPadre === null
          ? null
          : ((await this.repositorio.ancestros(tx, antes.idPadre))[0]?.nombre ?? null);
      const cambios = diferencias(antes, datos, padreAntes, padre);
      if (cambios.length === 0) return;
      await this.repositorio.actualizar(tx, id, datos, actor.id);
      await this.repositorio.registrarCambios(tx, {
        idCategoria: id,
        idAutor: actor.id,
        ahora,
        card: '/categories/edit.php',
        cambios,
      });
      // El nombre de la categoría (y la de su padre) viaja con el producto a la tienda.
      if (
        tipo.clave === 'producto' &&
        (datos.nombre !== antes.nombre || datos.idPadre !== antes.idPadre)
      ) {
        await this.reenviarProductos(tx, tipo, id);
      }
    });
    return this.ficha(actor, id, tiene);
  }

  async eliminable(actor: UsuarioAutenticado, id: number): Promise<EliminableCategoria> {
    return this.revisarEliminable(this.repositorio.ejecutorLectura(), actor, id);
  }

  private async revisarEliminable(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<EliminableCategoria & { tipo: TipoCategoria; categoria: CategoriaGuardada }> {
    const { tipo, categoria } = await this.cargar(ej, actor, id);
    const motivos: string[] = [];
    if (categoria.total > 0) {
      motivos.push(
        `${categoria.total} ${categoria.total === 1 ? 'elemento' : 'elementos'} (${tipo.titulo.toLowerCase()}): quítelos en la pestaña Elementos`,
      );
    }
    motivos.push(...(await this.repositorio.otrasReferencias(ej, id)));
    const hijas = await this.repositorio.hijas(ej, id);
    return {
      eliminable: motivos.length === 0,
      motivos,
      subcategorias: hijas.map((h) => h.nombre),
      tipo,
      categoria,
    };
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const r = await this.revisarEliminable(tx, actor, id);
      if (!r.eliminable) {
        throw new ConflictException({ error: `No se puede eliminar: ${r.motivos.join('; ')}.` });
      }
      const { tipo, categoria } = r;
      // Las subcategorías suben un nivel: sus productos cambian de ruta en la tienda.
      const productos =
        tipo.clave === 'producto' && r.subcategorias.length > 0
          ? await this.repositorio.idsElementosDe(
              tx,
              tipo,
              (await this.repositorio.subarbol(tx, id)).filter((x) => x !== id),
            )
          : [];
      const padre =
        categoria.idPadre === null
          ? null
          : ((await this.repositorio.ancestros(tx, categoria.idPadre))[0]?.nombre ?? null);
      await this.repositorio.eliminar(tx, id, tipo, categoria.idPadre);
      await this.repositorio.registrarCambios(tx, {
        idCategoria: id,
        idAutor: actor.id,
        ahora,
        card: '/categories/edit.php',
        cambios: [
          ...diferencias(categoria, null, padre, null),
          ...r.subcategorias.map((s) => ({
            campo: 'subcategoria',
            etiqueta: 'Subcategoría (pasa al padre)',
            antes: s,
            despues: '',
          })),
        ],
      });
      if (productos.length > 0) await this.productos.marcarDatosTienda(tx, productos);
    });
  }

  // ── Elementos (viewcat.php) ─────────────────────────────────────────────────────────────

  async elementos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { buscar?: string; desde?: string; cantidad?: string },
    tiene: TienePermisoCategoria,
  ): Promise<{ total: number; elementos: ElementoCategoria[] }> {
    const { tipo } = await this.cargar(this.repositorio.ejecutorLectura(), actor, id);
    this.exigir(tiene, tipo.permisoVer);
    return this.repositorio.elementos(tipo, id, {
      buscar: (consulta.buscar ?? '').trim().slice(0, 100) || null,
      desde: Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0),
      cantidad: Math.min(200, Math.max(1, Number.parseInt(consulta.cantidad ?? '50', 10) || 50)),
    });
  }

  async candidatos(
    actor: UsuarioAutenticado,
    id: number,
    buscar: string | undefined,
    tiene: TienePermisoCategoria,
  ): Promise<ElementoCategoria[]> {
    const { tipo } = await this.cargar(this.repositorio.ejecutorLectura(), actor, id);
    this.exigir(tiene, tipo.permisoVincular);
    return this.repositorio.candidatos(
      tipo,
      id,
      actor.entity,
      (buscar ?? '').trim().slice(0, 100) || null,
      30,
    );
  }

  /** Agrega elementos (los que ya estaban se ignoran). Devuelve cuántos se agregaron. */
  async vincular(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCategoria,
  ): Promise<{ agregados: number }> {
    const { ids } = validar(esquemaIds, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const { tipo } = await this.cargar(tx, actor, id);
      this.exigir(tiene, tipo.permisoVincular);
      const validos = await this.repositorio.elementosValidos(tx, tipo, ids, actor.entity);
      if (validos.length < ids.length) {
        throw new BadRequestException({
          error: `Algún elemento no existe o no puede tener categorías de ${tipo.titulo.toLowerCase()}.`,
        });
      }
      const ya = new Set((await this.repositorio.vinculados(tx, tipo, id, ids)).map((e) => e.id));
      const nuevos = validos.filter((e) => !ya.has(e.id)).sort((a, b) => a.id - b.id);
      if (nuevos.length === 0) return { agregados: 0 };
      await this.repositorio.vincular(
        tx,
        tipo,
        id,
        nuevos.map((e) => e.id),
      );
      await this.registrarElementos(tx, tipo, id, actor, ahora, nuevos, 'agregar');
      if (tipo.clave === 'producto') {
        await this.productos.marcarDatosTienda(
          tx,
          nuevos.map((e) => e.id),
        );
      }
      return { agregados: nuevos.length };
    });
  }

  /** Quita elementos de la categoría (los que no estaban se ignoran). */
  async desvincular(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCategoria,
  ): Promise<{ quitados: number }> {
    const { ids } = validar(esquemaIds, entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const { tipo } = await this.cargar(tx, actor, id);
      this.exigir(tiene, tipo.permisoVincular);
      const quitar = (await this.repositorio.vinculados(tx, tipo, id, ids)).sort(
        (a, b) => a.id - b.id,
      );
      if (quitar.length === 0) return { quitados: 0 };
      await this.repositorio.desvincular(
        tx,
        tipo,
        id,
        quitar.map((e) => e.id),
      );
      await this.registrarElementos(tx, tipo, id, actor, ahora, quitar, 'quitar');
      if (tipo.clave === 'producto') {
        await this.productos.marcarDatosTienda(
          tx,
          quitar.map((e) => e.id),
        );
      }
      return { quitados: quitar.length };
    });
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  private async tiposActivos(): Promise<TipoCategoria[]> {
    const modulos = [...new Set(TIPOS_CATEGORIA.flatMap((t) => t.modulos))];
    const v = await this.constantes.valores(modulos);
    return TIPOS_CATEGORIA.filter(
      (t) => t.modulos.length === 0 || t.modulos.some((m) => (v.get(m) ?? '') !== ''),
    );
  }

  private async tipoActivo(clave: string | undefined): Promise<TipoCategoria> {
    const tipo = tipoPorClave(clave ?? '');
    if (!tipo || !(await this.tiposActivos()).some((t) => t.clave === tipo.clave)) {
      throw new BadRequestException({ error: 'Tipo de categoría inválido.' });
    }
    return tipo;
  }

  private async cargar(
    ej: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ tipo: TipoCategoria; categoria: CategoriaGuardada }> {
    const numero = await this.repositorio.tipoDe(ej, id, actor.entity);
    const tipo = numero === null ? undefined : tipoPorNumero(numero);
    const categoria = tipo ? await this.repositorio.ficha(ej, id, tipo, actor.entity) : null;
    if (!tipo || !categoria) throw new NotFoundException({ error: 'La categoría no existe.' });
    return { tipo, categoria };
  }

  private exigir(tiene: TienePermisoCategoria, permiso: string): void {
    if (!tiene(permiso)) {
      throw new ForbiddenException({ error: `No tiene el permiso ${permiso}.` });
    }
  }

  /**
   * El padre existe, es del mismo tipo y no es la categoría ni una descendiente (lo que la
   * despegaría del árbol en un ciclo). Devuelve el nombre del padre.
   */
  private async validarPadre(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoCategoria,
    idPadre: number | null,
    id: number | null,
  ): Promise<string | null> {
    if (idPadre === null) return null;
    if (idPadre === id) {
      throw new BadRequestException({ error: 'Una categoría no puede ser su propio padre.' });
    }
    if ((await this.repositorio.tipoDe(tx, idPadre, actor.entity)) !== tipo.tipo) {
      throw new BadRequestException({ error: 'La categoría padre no existe o es de otro tipo.' });
    }
    const cadena = await this.repositorio.ancestros(tx, idPadre);
    if (id !== null && cadena.some((c) => c.id === id)) {
      throw new BadRequestException({
        error: 'No se puede mover una categoría dentro de una de sus subcategorías.',
      });
    }
    return cadena[0]?.nombre ?? null;
  }

  private async validarNombre(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoCategoria,
    d: DatosCategoria,
    excepto: number | null,
  ): Promise<void> {
    const usado = await this.repositorio.nombreEnUso(tx, {
      tipo: tipo.tipo,
      idPadre: d.idPadre,
      nombre: d.nombre,
      entity: actor.entity,
      excepto,
    });
    if (usado) {
      throw new ConflictException({
        error: `Ya existe la categoría "${d.nombre}" en el mismo nivel.`,
      });
    }
  }

  /** El código rápido no se repite entre categorías del mismo tipo (dentro del candado). */
  private async validarCodigo(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoCategoria,
    codigo: string | null,
    excepto: number | null,
  ): Promise<void> {
    if (codigo === null) return;
    const otra = await this.repositorio.codigoEnUso(tx, {
      tipo: tipo.tipo,
      codigo,
      entity: actor.entity,
      excepto,
    });
    if (otra !== null) {
      throw new ConflictException({
        error: `El código rápido ${codigo} ya lo tiene la categoría "${otra}".`,
      });
    }
  }

  private async reenviarProductos(tx: LegacyEjecutor, tipo: TipoCategoria, id: number) {
    const ids = await this.repositorio.idsElementosDe(
      tx,
      tipo,
      await this.repositorio.subarbol(tx, id),
    );
    if (ids.length > 0) await this.productos.marcarDatosTienda(tx, ids);
  }

  /** Un renglón por elemento agregado o quitado (como la foto "elementos" de integros). */
  private async registrarElementos(
    tx: LegacyEjecutor,
    tipo: TipoCategoria,
    id: number,
    actor: UsuarioAutenticado,
    ahora: string,
    elementos: ElementoCategoria[],
    accion: 'agregar' | 'quitar',
  ): Promise<void> {
    const etiqueta = `Elemento (${tipo.titulo})`;
    await this.repositorio.registrarCambios(tx, {
      idCategoria: id,
      idAutor: actor.id,
      ahora,
      card: '/categories/viewcat.php',
      cambios: elementos.map((e) => {
        const nombre = e.detalle ? `${e.texto} - ${e.detalle}` : e.texto;
        return {
          campo: `elem_${e.id}`,
          etiqueta,
          antes: accion === 'quitar' ? nombre : '',
          despues: accion === 'agregar' ? nombre : '',
        };
      }),
    });
  }
}

/**
 * Cambios con valores legibles (como la foto "ficha" de integros): color con '#', padre por nombre,
 * visible Sí/No. `antes` null = categoría nueva; `despues` null = eliminada.
 */
export function diferencias(
  antes: DatosCategoria | null,
  despues: DatosCategoria | null,
  padreAntes: string | null,
  padreDespues: string | null,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const v = (d: DatosCategoria | null, campo: keyof DatosCategoria, padre: string | null) => {
    if (!d) return '';
    if (campo === 'idPadre') return padre ?? '';
    if (campo === 'color') return d.color ? `#${d.color}` : '';
    if (campo === 'visible') return d.visible ? 'Sí' : 'No';
    const x = d[campo];
    return x === null || x === undefined ? '' : String(x);
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS) as Array<keyof DatosCategoria>) {
    const a = v(antes, campo, padreAntes);
    const b = v(despues, campo, padreDespues);
    if (a.trim() !== b.trim()) {
      cambios.push({ campo: CAMPO[campo], etiqueta: ETIQUETAS[campo], antes: a, despues: b });
    }
  }
  return cambios;
}
