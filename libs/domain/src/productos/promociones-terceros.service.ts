import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import type { PasoPromocion } from './promociones-auditoria.js';
import { PromocionesAuditoriaService } from './promociones-auditoria.service.js';
import { ACTIVA, PromocionesEstadoService } from './promociones-estado.service.js';
import {
  type AuditoriaProducto,
  PromocionesProductosRepositorio,
} from './promociones-productos.repositorio.js';
import {
  type AuditoriaTercero,
  type CategoriaPromocion,
  type CualTerceros,
  PromocionesTercerosRepositorio,
  type TerceroPromocion,
} from './promociones-terceros.repositorio.js';

/** Cuántos terceros devuelve la búsqueda (la pantalla pide afinarla si hay más). */
const LIMITE_BUSQUEDA = 200;

const cual = z.enum(['clientes', 'proveedores']);
const ids = z.array(z.number().int().positive()).min(1).max(5000);
const esquemaTerceros = z
  .object({
    accion: z.enum(['agregar', 'quitar']),
    /** Los elegidos uno a uno… */
    ids: ids.optional(),
    /** …o todos los que coinciden con la búsqueda ("" = todos). */
    busqueda: z.string().trim().max(100).optional(),
  })
  .strict()
  .refine((e) => (e.ids === undefined) !== (e.busqueda === undefined), {
    message: 'Indique ids o busqueda',
  });
const esquemaCategorias = z.object({ accion: z.enum(['agregar', 'quitar']), ids }).strict();

function validar<T extends z.ZodType>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  throw new BadRequestException({
    error: `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : p?.code === 'custom' ? p.message : campo}).`,
  });
}

export function cualTerceros(v: unknown): CualTerceros {
  const r = cual.safeParse(v);
  if (!r.success) throw new BadRequestException({ error: 'Debe ser clientes o proveedores.' });
  return r.data;
}

/** Qué valor de "Aplicar a" / "Proveedores" (paso 1) permite elegir terceros o categorías. */
const ELEGIDOS = 3;
const CATEGORIAS = 2;
const TIPO_AUDITORIA: Record<CualTerceros, { tercero: string; categoria: string }> = {
  clientes: { tercero: 'Cliente', categoria: 'Categoría de cliente' },
  proveedores: { tercero: 'Proveedor', categoria: 'Categoría de proveedor' },
};
const NOMBRE: Record<CualTerceros, { uno: string; varios: string; aplica: string }> = {
  clientes: { uno: 'clientes', varios: 'Clientes', aplica: '"Aplicar a"' },
  proveedores: { uno: 'proveedores', varios: 'Proveedores', aplica: '"Proveedores"' },
};

export interface ResultadoTerceros {
  /** Terceros o categorías que cambiaron. */
  cambios: number;
  /** Productos del paso 4 retirados por quitar a su proveedor. */
  productosRetirados: number;
}

/**
 * Clientes, proveedores y sus categorías de una promoción (pasos 2 y 3 del asistente de integros):
 * procesarClientesPromo (add / remove / addAll / removeAll), procesarCategorias y
 * getCategoriasPromo de custom/integros/class/api_promociones.class.php, con su auditoría de
 * terceros (llx_integros_promociones_terceros_audit) y la global por pasos. Permiso
 * integros.promociones.write (el controlador). Ver docs/promociones.md (etapa 4).
 *
 * Corrige integros:
 *  - quitar un proveedor retiraba **todos los productos de todas las promociones** que tuvieran a
 *    ese proveedor (el DELETE cruzaba por promoción, no por producto); aquí solo se retiran de esta
 *    promoción los productos que ese proveedor surte y ningún otro proveedor elegido;
 *  - los ids iban pegados al SQL (inyección) y no se revisaba ningún permiso;
 *  - una promoción activa no se cambia (hay que suspenderla, como sus parámetros y productos);
 *  - solo se eligen terceros o categorías si la promoción aplica a elegidos o a categorías, solo
 *    terceros que son clientes (o proveedores) y categorías del tipo correcto;
 *  - los clientes que además son potenciales (client = 3) también se pueden elegir;
 *  - un error respondía "status 1" como si hubiera salido bien; todo va en una transacción.
 */
@Injectable()
export class PromocionesTercerosService {
  constructor(
    private readonly repositorio: PromocionesTercerosRepositorio,
    private readonly productos: PromocionesProductosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly auditoriaGlobal: PromocionesAuditoriaService,
    private readonly estado: PromocionesEstadoService,
    private readonly reloj: Reloj,
  ) {}

  /** Búsqueda para el paso 2 o 3 (los elegidos primero). */
  buscar(
    id: number,
    cual: CualTerceros,
    textoBuscado: unknown,
    soloElegidos: boolean,
  ): Promise<{ terceros: TerceroPromocion[]; total: number }> {
    const q = typeof textoBuscado === 'string' ? textoBuscado.trim().slice(0, 100) : '';
    return this.repositorio.buscar(id, cual, q || null, soloElegidos, LIMITE_BUSQUEDA);
  }

  categorias(id: number, cual: CualTerceros): Promise<CategoriaPromocion[]> {
    return this.repositorio.categorias(id, cual);
  }

  /** Agregar o quitar clientes o proveedores elegidos (uno a uno o todos los de la búsqueda). */
  async terceros(
    actor: UsuarioAutenticado,
    id: number,
    cual: CualTerceros,
    entrada: unknown,
  ): Promise<ResultadoTerceros> {
    const e = validar(esquemaTerceros, entrada);
    const tipo = TIPO_AUDITORIA[cual].tercero;
    return this.editar(actor, id, cual, 'terceros', async (tx, terceros, productos) => {
      const pedidos =
        e.ids !== undefined
          ? await this.repositorio.validos(tx, cual, [...new Set(e.ids)])
          : await this.repositorio.coincidentes(tx, cual, e.busqueda || null);
      const ya = await this.repositorio.elegidos(tx, id, cual);
      if (e.accion === 'agregar') {
        const nuevos = pedidos.filter((x) => !ya.has(x));
        await this.repositorio.agregar(tx, id, cual, nuevos);
        for (const x of nuevos) terceros.push([tipo, x, 'Agregado', null]);
        return { cambios: nuevos.length, productosRetirados: 0 };
      }
      const quitar = pedidos.filter((x) => ya.has(x));
      let retirados: number[] = [];
      if (cual === 'proveedores' && quitar.length > 0) {
        const quedan = [...ya].filter((x) => !quitar.includes(x));
        retirados = await this.repositorio.productosSoloDe(tx, id, quitar, quedan);
        await this.productos.quitarPaso4(tx, id, retirados);
        for (const p of retirados)
          productos.push([p, 'Retirado', 'Proveedor retirado', null, null]);
      }
      await this.repositorio.quitar(tx, id, cual, quitar);
      for (const x of quitar) terceros.push([tipo, x, 'Retirado', null]);
      return { cambios: quitar.length, productosRetirados: retirados.length };
    });
  }

  /** Agregar o quitar categorías de clientes o de proveedores (procesarCategorias). */
  async cambiarCategorias(
    actor: UsuarioAutenticado,
    id: number,
    cual: CualTerceros,
    entrada: unknown,
  ): Promise<ResultadoTerceros> {
    const e = validar(esquemaCategorias, entrada);
    const tipo = TIPO_AUDITORIA[cual].categoria;
    return this.editar(actor, id, cual, 'categorias', async (tx, terceros) => {
      const pedidas = await this.repositorio.categoriasValidas(tx, cual, [...new Set(e.ids)]);
      const ya = await this.repositorio.categoriasElegidas(tx, id, cual);
      const cambiar =
        e.accion === 'agregar'
          ? pedidas.filter((x) => !ya.has(x))
          : pedidas.filter((x) => ya.has(x));
      if (e.accion === 'agregar') await this.repositorio.agregarCategorias(tx, id, cual, cambiar);
      else await this.repositorio.quitarCategorias(tx, id, cual, cambiar);
      for (const x of cambiar) {
        terceros.push([tipo, x, e.accion === 'agregar' ? 'Agregado' : 'Retirado', null]);
      }
      return { cambios: cambiar.length, productosRetirados: 0 };
    });
  }

  /**
   * Transacción con la promoción bloqueada: no activa y con el modo correcto en el paso 1; auditoría
   * de terceros, de productos (al quitar proveedores) y global por pasos; aviso a los POS en las de
   * tipo 4 (integros avisa con cualquier cambio de terceros de esas).
   */
  private async editar(
    actor: UsuarioAutenticado,
    id: number,
    cual: CualTerceros,
    que: 'terceros' | 'categorias',
    fn: (
      tx: LegacyEjecutor,
      terceros: AuditoriaTercero[],
      productos: AuditoriaProducto[],
    ) => Promise<ResultadoTerceros>,
  ): Promise<ResultadoTerceros> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    let tipo = 0;
    let auditados = 0;
    const r = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.repositorio.promocion(tx, id);
      if (!p) throw new NotFoundException({ error: 'La promoción no existe.' });
      if (p.status === ACTIVA) {
        throw new ConflictException({
          error: 'No se puede editar una promoción activa. Suspéndala primero.',
        });
      }
      const modo = cual === 'clientes' ? p.clientes : p.proveedores;
      const esperado = que === 'terceros' ? ELEGIDOS : CATEGORIAS;
      if (modo !== esperado) {
        const nombre = NOMBRE[cual];
        throw new ConflictException({
          error:
            que === 'terceros'
              ? `La promoción no aplica a ${nombre.uno} elegidos: cambie ${nombre.aplica} en los parámetros.`
              : `La promoción no aplica a categorías de ${nombre.uno}: cambie ${nombre.aplica} en los parámetros.`,
        });
      }
      tipo = p.tipo;
      const pasos: PasoPromocion[] = [cual, 'productos'];
      const fotos = await this.auditoriaGlobal.antes(tx, id, pasos);
      const terceros: AuditoriaTercero[] = [];
      const productos: AuditoriaProducto[] = [];
      const resultado = await fn(tx, terceros, productos);
      await this.repositorio.auditar(tx, id, actor.id, ahora, terceros);
      await this.productos.auditar(tx, id, actor.id, ahora, productos);
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, ahora);
      auditados = terceros.length + productos.length;
      return resultado;
    });
    if (tipo === 4 && auditados > 0) await this.estado.avisarGuardada(id, 'modify');
    return r;
  }
}
