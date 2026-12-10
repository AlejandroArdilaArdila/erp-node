import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AlmacenesService } from '@erp/domain/inventario';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  BodegaRepositorio,
  type CategoriaRack,
  type LadoRack,
  type PasilloFila,
  type PasilloGuardado,
  type RackEscritura,
} from './bodega.repositorio.js';

/** Pregunta si el usuario tiene un permiso de Dolibarr (`modulo.objeto.permiso`). */
export type TienePermisoBodega = (permiso: string) => boolean;

/** Permiso de integrosewm (`integrosewm.integrosewm.<clave>`). */
export const permisoBodega = (clave: string) => `integrosewm.integrosewm.${clave}`;

const MSG_VER = 'No tiene permiso para ver la gestión de bodegas.';
const MSG_EDITAR = 'No tiene permiso para gestionar pasillos.';
/** Permisos con los que se ve el plano de la bodega. */
export const PERMISOS_LECTURA = [
  'ver_bodegas',
  'recepciones',
  'almacenados',
  'salidas',
  'inventario',
];

/** Posición del pasillo en el plano por defecto (sendDataAisleCode). */
const POSICION_INICIAL = { top: 100, left: 100, width: 100, height: 50 };
/** Distancia a la derecha del último pasillo para uno nuevo (un pasillo de dos racks mide 172). */
const SEPARACION_NUEVO = 200;

const entero = (min: number, max: number, campo: string) =>
  z.coerce
    .number({ message: `${campo}: escriba un número.` })
    .int(`${campo}: escriba un número entero.`)
    .min(min, `${campo}: mínimo ${min}.`)
    .max(max, `${campo}: máximo ${max}.`);

const ENTRADA_PASILLO = z.object({
  idAlmacen: z.coerce.number().int().positive('Elija el almacén.'),
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]$/, 'El código del pasillo es una letra de la A a la Z.'),
  tipo: z.string().trim().max(100, 'El tipo admite hasta 100 caracteres.').default(''),
  // Vacía = 0, como integros (floatval / (int) de un texto vacío).
  capacidad: z
    .union([z.literal(''), z.null(), entero(0, 1_000_000, 'Capacidad')])
    .transform((v) => (v === '' || v === null ? 0 : v))
    .default(0),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'El color debe ser #RRGGBB.')
    .default('#ff0000'),
  rackIzquierdo: z.boolean().default(false),
  rackDerecho: z.boolean().default(false),
});

const numero = z.coerce.number().finite();
const ENTRADA_POSICION = z.object({
  left: numero.min(-5000).max(5000),
  top: numero.min(-5000).max(5000),
  angle: numero.min(-360).max(360).default(0),
});

const ENTRADA_RACK = z.object({
  niveles: entero(1, 50, 'Niveles'),
  estibas: entero(1, 200, 'Estibas'),
  capacidad: entero(0, 1_000_000, 'Capacidad'),
  idCategoria: z.coerce.number().int().positive('Elija la categoría del rack.'),
});
const ENTRADA_RACKS = z.object({
  izquierdo: ENTRADA_RACK.nullable().default(null),
  derecho: ENTRADA_RACK.nullable().default(null),
});

const ENTRADA_CATEGORIA = z.object({
  nombre: z
    .string()
    .trim()
    .min(1, 'Escriba el nombre de la categoría.')
    .max(50, 'El nombre admite hasta 50 caracteres.'),
  activa: z.boolean().default(true),
});

export interface AlmacenBodega {
  id: number;
  nombre: string;
  abierto: boolean;
}

export interface VistaBodega {
  almacenes: AlmacenBodega[];
  categorias: CategoriaRack[];
  pasillos: PasilloFila[];
  puedeEditar: boolean;
}

const LADOS: LadoRack[] = ['izquierdo', 'derecho'];
const NOMBRE_LADO: Record<LadoRack, string> = { izquierdo: 'izquierdo', derecho: 'derecho' };

function leerPosicion(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Diseño de la bodega de integrosewm (src/pasillos/pasillosform.php y lib/pasillos.lib.php): los
 * pasillos de cada almacén con su posición en el plano y sus racks (izquierdo y derecho), y las
 * categorías de rack (el diccionario llx_c_categorias_rack).
 */
@Injectable()
export class BodegaService {
  constructor(
    private readonly repositorio: BodegaRepositorio,
    private readonly almacenes: AlmacenesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoBodega, clave: string): boolean {
    return actor.admin || tiene(permisoBodega(clave));
  }

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega, editar: boolean) {
    // El plano también lo necesitan quienes reciben, almacenan o despachan.
    if (!PERMISOS_LECTURA.some((c) => this.puede(actor, tiene, c))) {
      throw new ForbiddenException({ error: MSG_VER });
    }
    if (editar && !this.puede(actor, tiene, 'pasillos')) {
      throw new ForbiddenException({ error: MSG_EDITAR });
    }
  }

  private ahora() {
    return formatearFechaHora(this.reloj.ahora());
  }

  private invalido(e: z.ZodError): never {
    throw new BadRequestException({ error: e.issues[0]?.message ?? 'Datos inválidos.' });
  }

  async vista(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idAlmacen: number | null,
  ): Promise<VistaBodega> {
    this.exigir(actor, tiene, false);
    const [todos, categorias, pasillos] = await Promise.all([
      this.almacenes.todosConEstado(),
      this.repositorio.categorias(),
      this.repositorio.pasillos(idAlmacen),
    ]);
    // Los abiertos, más los cerrados que todavía tienen pasillos (para no perderlos de vista).
    const conPasillos = new Set(
      idAlmacen === null
        ? pasillos.map((p) => p.idAlmacen)
        : (await this.repositorio.pasillos(null)).map((p) => p.idAlmacen),
    );
    const almacenes = todos
      .filter((a) => a.abierto || conPasillos.has(a.id))
      .map((a) => ({ id: a.id, nombre: a.nombre, abierto: a.abierto }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return {
      almacenes,
      categorias,
      pasillos,
      puedeEditar: this.puede(actor, tiene, 'pasillos'),
    };
  }

  /**
   * sendDataAisleCode / updateAisleCodeEdit. Corrige integros: el código no se repite en el almacén
   * (integros solo lo revisaba en el navegador); el almacén debe existir y estar abierto; no se
   * cambia de almacén ni se quita un lado si sus racks tienen producto ubicado (la revisión de
   * integros unía mal las tablas y nunca bloqueaba), y al quitar un lado se borra su rack (integros
   * no lo borraba si se quitaban los dos a la vez).
   */
  async guardarPasillo(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number | null,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigir(actor, tiene, true);
    const e = ENTRADA_PASILLO.safeParse(cuerpo ?? {});
    if (!e.success) this.invalido(e.error);
    const datos = e.data;
    const almacen = (await this.almacenes.todosConEstado()).find((a) => a.id === datos.idAlmacen);
    const ahora = this.ahora();
    return this.transacciones.ejecutar(async (tx) => {
      let actual: PasilloGuardado | null = null;
      if (id !== null) {
        actual = await this.repositorio.pasillo(id, tx);
        if (!actual) throw new NotFoundException({ error: 'El pasillo no existe.' });
      }
      const mismoAlmacen = actual !== null && actual.idAlmacen === datos.idAlmacen;
      if (!almacen || (!almacen.abierto && !mismoAlmacen)) {
        throw new BadRequestException({ error: 'El almacén no existe o está cerrado.' });
      }
      if (await this.repositorio.codigoUsado(tx, datos.idAlmacen, datos.codigo, id)) {
        throw new ConflictException({
          error: `Ya hay un pasillo ${datos.codigo} en el almacén ${almacen.nombre}.`,
        });
      }
      if (actual === null) {
        // Corrige integros: todos los pasillos nuevos quedaban en el mismo punto (100, 100), uno
        // encima de otro; el nuevo va a la derecha del que está más a la derecha.
        const otros = (await this.repositorio.posicionesDelAlmacen(tx, datos.idAlmacen)).map(
          leerPosicion,
        );
        const left =
          otros.length === 0
            ? POSICION_INICIAL.left
            : Math.max(...otros.map((o) => Number(o.left) || 0)) + SEPARACION_NUEVO;
        const posicion = JSON.stringify({ ...POSICION_INICIAL, left, color: datos.color });
        const nuevo = await this.repositorio.crearPasillo(tx, datos, posicion, actor.id, ahora);
        return { id: nuevo, mensaje: `Pasillo ${datos.codigo} creado.` };
      }
      const racks = await this.repositorio.racks(tx, actual.id);
      const stock = await this.repositorio.stockRacks(
        tx,
        racks.map((r) => r.id),
      );
      const conProducto = (lado: LadoRack | null) =>
        racks.some(
          (r) => (lado === null || r.lado === lado) && (stock.get(r.id)?.unidades ?? 0) > 0,
        );
      if (!mismoAlmacen && conProducto(null)) {
        throw new ConflictException({
          error: 'No se puede cambiar de almacén: el pasillo tiene producto ubicado.',
        });
      }
      const quitar: number[] = [];
      for (const lado of LADOS) {
        const sigue = lado === 'izquierdo' ? datos.rackIzquierdo : datos.rackDerecho;
        if (sigue) continue;
        if (conProducto(lado)) {
          throw new ConflictException({
            error: `No se puede quitar el rack ${NOMBRE_LADO[lado]}: tiene producto ubicado.`,
          });
        }
        quitar.push(...racks.filter((r) => r.lado === lado).map((r) => r.id));
      }
      const posicion = JSON.stringify({ ...leerPosicion(actual.posicion), color: datos.color });
      await this.repositorio.editarPasillo(tx, actual.id, datos, posicion, actor.id, ahora);
      await this.repositorio.borrarRacks(tx, quitar);
      return { id: actual.id, mensaje: `Pasillo ${datos.codigo} actualizado.` };
    });
  }

  /**
   * editAction (arrastrar o girar en el plano). Corrige integros: solo cambia la posición y el
   * giro, conserva lo demás del JSON, y exige el permiso de gestionar pasillos (integros solo pedía
   * sesión).
   */
  async moverPasillo(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number,
    cuerpo: unknown,
  ): Promise<{ ok: true }> {
    this.exigir(actor, tiene, true);
    const e = ENTRADA_POSICION.safeParse(cuerpo ?? {});
    if (!e.success) this.invalido(e.error);
    const actual = await this.repositorio.pasillo(id);
    if (!actual) throw new NotFoundException({ error: 'El pasillo no existe.' });
    const redondo = (v: number) => Math.round(v * 100) / 100;
    const posicion = JSON.stringify({
      ...leerPosicion(actual.posicion),
      id,
      left: redondo(e.data.left),
      top: redondo(e.data.top),
      angle: redondo(((e.data.angle % 360) + 360) % 360),
    });
    await this.repositorio.moverPasillo(id, posicion, actor.id, this.ahora());
    return { ok: true };
  }

  /**
   * deletePasillo. Corrige integros: no se elimina un pasillo con producto ubicado, y sus racks se
   * borran con él (integros dejaba los racks sueltos).
   */
  async eliminarPasillo(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, true);
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.pasillo(id, tx);
      if (!actual) throw new NotFoundException({ error: 'El pasillo no existe.' });
      const racks = await this.repositorio.racks(tx, id);
      const stock = await this.repositorio.stockRacks(
        tx,
        racks.map((r) => r.id),
      );
      const unidades = [...stock.values()].reduce((s, x) => s + x.unidades, 0);
      if (unidades > 0) {
        throw new ConflictException({
          error: `No se puede eliminar el pasillo ${actual.codigo}: tiene ${unidades} unidades ubicadas. Sáquelas o muévalas primero.`,
        });
      }
      await this.repositorio.borrarPasillo(tx, id);
      return { mensaje: `Pasillo ${actual.codigo} eliminado.` };
    });
  }

  /**
   * saveconfiguracion. Corrige integros: solo se configuran los lados que tiene el pasillo; los
   * valores son enteros positivos y la categoría existe y está activa (integros armaba el SQL con
   * lo que llegara); no se reducen niveles ni estibas por debajo de una posición con producto; todo
   * o nada en una transacción (integros guardaba lo que podía y respondía éxito).
   */
  async guardarRacks(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idPasillo: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, true);
    const e = ENTRADA_RACKS.safeParse(cuerpo ?? {});
    if (!e.success) this.invalido(e.error);
    const entrada = e.data;
    return this.transacciones.ejecutar(async (tx) => {
      const pasillo = await this.repositorio.pasillo(idPasillo, tx);
      if (!pasillo) throw new NotFoundException({ error: 'El pasillo no existe.' });
      const categorias = new Map(
        (await this.repositorio.categorias(tx)).map((c) => [c.id, c] as const),
      );
      const racks = await this.repositorio.racks(tx, idPasillo);
      const stock = await this.repositorio.stockRacks(
        tx,
        racks.map((r) => r.id),
      );
      let cambios = 0;
      for (const lado of LADOS) {
        const tieneLado = lado === 'izquierdo' ? pasillo.rackIzquierdo : pasillo.rackDerecho;
        const datos: RackEscritura | null = entrada[lado];
        if (!datos) continue;
        if (!tieneLado) {
          throw new BadRequestException({
            error: `El pasillo ${pasillo.codigo} no tiene rack ${NOMBRE_LADO[lado]}.`,
          });
        }
        const categoria = categorias.get(datos.idCategoria);
        if (!categoria)
          throw new BadRequestException({ error: 'La categoría del rack no existe.' });
        const delLado = racks.filter((r) => r.lado === lado);
        const rack = delLado[0];
        if (!rack) {
          if (!categoria.activa) {
            throw new BadRequestException({
              error: `La categoría ${categoria.nombre} está inactiva.`,
            });
          }
          await this.repositorio.crearRack(tx, idPasillo, lado, datos);
          cambios++;
          continue;
        }
        if (!categoria.activa && rack.idCategoria !== categoria.id) {
          throw new BadRequestException({
            error: `La categoría ${categoria.nombre} está inactiva.`,
          });
        }
        const s = stock.get(rack.id);
        if (s && s.nivelMaximo > datos.niveles) {
          throw new ConflictException({
            error: `Rack ${NOMBRE_LADO[lado]}: hay producto en el nivel ${s.nivelMaximo}; no se puede dejar en ${datos.niveles} niveles.`,
          });
        }
        if (s && s.estibaMaxima > datos.estibas) {
          throw new ConflictException({
            error: `Rack ${NOMBRE_LADO[lado]}: hay producto en la estiba ${s.estibaMaxima}; no se puede dejar en ${datos.estibas} estibas.`,
          });
        }
        await this.repositorio.editarRack(tx, rack.id, datos);
        cambios++;
      }
      if (cambios === 0) {
        throw new BadRequestException({ error: 'Configure al menos un rack del pasillo.' });
      }
      return { mensaje: `Racks del pasillo ${pasillo.codigo} guardados.` };
    });
  }

  /**
   * Categorías de rack: en integros solo se editaban en el diccionario de Dolibarr (y sin ninguna,
   * no se podía configurar un rack). Corrige: el nombre no se repite.
   */
  async guardarCategoria(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number | null,
    cuerpo: unknown,
  ): Promise<{ id: number; mensaje: string }> {
    this.exigir(actor, tiene, true);
    const e = ENTRADA_CATEGORIA.safeParse(cuerpo ?? {});
    if (!e.success) this.invalido(e.error);
    const { nombre, activa } = e.data;
    return this.transacciones.ejecutar(async (tx) => {
      const todas = await this.repositorio.categoriasParaEditar(tx);
      const clave = nombre.toLocaleLowerCase('es');
      if (todas.some((c) => c.id !== id && c.nombre.trim().toLocaleLowerCase('es') === clave)) {
        throw new ConflictException({ error: `Ya existe la categoría ${nombre}.` });
      }
      if (id === null) {
        const nuevo = await this.repositorio.crearCategoria(tx, nombre);
        return { id: nuevo, mensaje: `Categoría ${nombre} creada.` };
      }
      if (!todas.some((c) => c.id === id)) {
        throw new NotFoundException({ error: 'La categoría no existe.' });
      }
      await this.repositorio.editarCategoria(tx, id, nombre, activa);
      return { id, mensaje: `Categoría ${nombre} actualizada.` };
    });
  }
}
