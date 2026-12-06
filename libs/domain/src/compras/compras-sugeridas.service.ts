import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { MAX_FILAS_GRILLA, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AlmacenesService } from '@erp/domain/inventario';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import {
  CAMPOS_COMPRA_SUGERIDA,
  ComprasSugeridasRepositorio,
  type FilaCompraSugerida,
  FUENTES_PRECIO_COMPRA,
  type FuentePrecioCompra,
  type PeriodoProyeccion,
  type RamaProyeccion,
} from './compras-sugeridas.repositorio.js';

export const PERIODOS_COMPRAS = ['week', '15d', 'month'] as const;
export type PeriodoComprasSugeridas = (typeof PERIODOS_COMPRAS)[number];

/** _periodConfigsCompras de integros: ventana, divisor, mitad reciente y umbrales en días. */
const PERIODOS: Record<
  PeriodoComprasSugeridas,
  {
    ventana: number;
    divisor: number;
    reciente: number;
    critico: number;
    alerta: number;
    unidad: number;
  }
> = {
  week: { ventana: 56, divisor: 8, reciente: 28, critico: 7, alerta: 14, unidad: 7 },
  '15d': { ventana: 60, divisor: 4, reciente: 30, critico: 15, alerta: 30, unidad: 15 },
  month: { ventana: 90, divisor: 3, reciente: 45, critico: 30, alerta: 60, unidad: 30 },
};

/** FUENTES_PRECIO_COMPRA de integros: etiqueta, descripción y si se muestra con IVA. */
export const FUENTES: Record<
  FuentePrecioCompra,
  { etiqueta: string; conIva: boolean; descripcion: string }
> = {
  pmp: {
    etiqueta: 'Costo promedio (PMP)',
    conIva: false,
    descripcion:
      'Costo promedio ponderado del producto (campo PMP de la ficha). Dolibarr lo recalcula con cada entrada de inventario por compra, promediando el costo de lo que ya había con el de lo que entra. Es el costo real de lo que tienes en bodega. Ya incluye los impuestos especiales (ICUI, IBUA, ICL, ADV, impuesto al consumo, otros) y el flete de las compras.',
  },
  ultima_factura: {
    etiqueta: 'Última factura de compra',
    conIva: true,
    descripcion:
      'Precio unitario de la línea más reciente del producto en una factura de compra validada: el total de la línea (ya con su descuento) más sus impuestos especiales (ICUI, IBUA, ICL, ADV, impuesto al consumo, otros) y su flete, dividido por la cantidad. Es lo último que realmente se pagó. Se muestra con IVA.',
  },
  ultimo_proveedor: {
    etiqueta: 'Último precio de proveedor',
    conIva: true,
    descripcion:
      'El precio de compra registrado más recientemente en la pestaña "Precios de proveedor" del producto, de cualquier proveedor, más los impuestos especiales por unidad (ICUI, IBUA, ICL, ADV, impuesto al consumo, otros) guardados en ese precio. Se muestra con IVA.',
  },
  mejor_proveedor: {
    etiqueta: 'Mejor precio de proveedor',
    conIva: true,
    descripcion:
      'El precio unitario más bajo entre todos los proveedores registrados en "Precios de proveedor" del producto, más los impuestos especiales por unidad (ICUI, IBUA, ICL, ADV, impuesto al consumo, otros) de ese precio. Se muestra con IVA.',
  },
  costo: {
    etiqueta: 'Precio de costo de la ficha',
    conIva: false,
    descripcion:
      'El campo "Precio de costo" que se escribe a mano en la ficha del producto, más los impuestos especiales activos de la ficha (ICUI, IBUA, ICL, ADV, impuesto al consumo, otros).',
  },
};

/** Días máximos de un rango personalizado (el cálculo recorre los movimientos del rango). */
const MAX_DIAS_RANGO = 1100;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ids = z.array(z.number().int().positive()).max(200).default([]);
const PARAMETROS = z
  .object({
    periodo: z.enum(PERIODOS_COMPRAS).default('week'),
    fechaInicio: z.string().regex(FECHA).nullable().default(null),
    fechaFin: z.string().regex(FECHA).nullable().default(null),
    almacenes: ids,
    categoriasProducto: ids,
    categoriasProveedor: ids,
    soloPendientes: z.boolean().default(false),
  })
  .strict();
export type ParametrosPantallaCompras = z.infer<typeof PARAMETROS>;

export interface AlmacenCompras {
  id: number;
  nombre: string;
  hijos: Array<{ id: number; nombre: string }>;
}

export interface OpcionesComprasSugeridas {
  periodos: Array<{ codigo: PeriodoComprasSugeridas; etiqueta: string }>;
  fuente: { codigo: FuentePrecioCompra; etiqueta: string; conIva: boolean };
  /** Las fuentes del precio de compra que se pueden elegir (configuración de la grilla). */
  fuentes: Array<{
    codigo: FuentePrecioCompra;
    etiqueta: string;
    conIva: boolean;
    descripcion: string;
  }>;
  /** Puede cambiar la fuente del precio y si el negociado va con IVA (quien crea órdenes). */
  puedeConfigurar: boolean;
  tipoMargen: 'rentabilidad' | 'utilidad';
  /** El precio negociado al crear órdenes se escribe con IVA (INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA). */
  negociadoConIva: boolean;
  /**
   * global: un solo cálculo con todas las bodegas; elegir: el usuario elige sedes o almacenes
   * (obligatorio con más de una sede); fijo: el de la sede del usuario.
   */
  almacenes: {
    modo: 'global' | 'elegir' | 'fijo';
    obligatorio: boolean;
    opciones: AlmacenCompras[];
    fijo: string | null;
  };
  categoriasProducto: Array<{ id: number; nombre: string }>;
  categoriasProveedor: Array<{ id: number; nombre: string }>;
}

export interface ResultadoComprasSugeridas {
  filas: FilaCompraSugerida[];
  total: number;
  /** Hay que elegir al menos un almacén (varias sedes): no se calculó nada. */
  almacenRequerido: boolean;
}

type TipoMargen = 'rentabilidad' | 'utilidad';
const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
const DIA = 86_400_000;
const aDia = (t: string) => Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10));
const deDia = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Arbol = Awaited<ReturnType<AlmacenesService['todosConEstado']>>;

/**
 * Compras sugeridas (integros src/commande/comprasSugeridas.php y su API): qué comprar según el
 * consumo de cada producto. Calcula y lista (crear órdenes: ComprasSugeridasOrdenesService;
 * configuración de la grilla: ConfiguracionComprasSugeridasService; fórmulas:
 * FormulasComprasSugeridasService; historial: HistorialComprasSugeridasService; Excel por
 * proveedor: ExcelComprasSugeridasService).
 */
@Injectable()
export class ComprasSugeridasService {
  constructor(
    private readonly repositorio: ComprasSugeridasRepositorio,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly almacenes: AlmacenesService,
    private readonly reloj: Reloj,
  ) {}

  private async config(): Promise<{
    fuente: FuentePrecioCompra;
    tipoMargen: TipoMargen;
    ocultarDescodificados: boolean;
    negociadoConIva: boolean;
  }> {
    const v = await this.constantes.valores([
      'INTEGROS_COMPRAS_SUGERIDAS_PRECIO',
      'PRECIOS_TIPO_MARGEN',
      'INFORMES_OCULTAR_DESCODIFICADOS',
      'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA',
    ]);
    const f = (v.get('INTEGROS_COMPRAS_SUGERIDAS_PRECIO') ?? '').trim();
    const fuente = (FUENTES_PRECIO_COMPRA as readonly string[]).includes(f)
      ? (f as FuentePrecioCompra)
      : 'pmp';
    return {
      fuente,
      tipoMargen: v.get('PRECIOS_TIPO_MARGEN') === 'rentabilidad' ? 'rentabilidad' : 'utilidad',
      ocultarDescodificados: activa(v.get('INFORMES_OCULTAR_DESCODIFICADOS')),
      negociadoConIva:
        (Number.parseInt(v.get('INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA') ?? '', 10) || 0) === 1,
    };
  }

  /** Sedes (almacenes sin padre, de cualquier estado: integrosGetAlmacenesPadre) y su árbol. */
  private sedes(arbol: Arbol): Map<number, string> {
    return new Map(arbol.filter((a) => a.idPadre <= 0).map((a) => [a.id, a.nombre]));
  }

  /** El almacén y sus hijos directos, de cualquier estado (integrosGetAlmacenConHijos). */
  private conHijos(arbol: Arbol, id: number): number[] {
    return [id, ...arbol.filter((a) => a.idPadre === id).map((a) => a.id)];
  }

  /** Raíz de un almacén subiendo por el padre (integrosGetAlmacenRaiz). */
  private raiz(arbol: Arbol, id: number): number {
    const padres = new Map(arbol.map((a) => [a.id, a.idPadre]));
    let actual = id;
    const vistos = new Set<number>();
    while (!vistos.has(actual)) {
      vistos.add(actual);
      const padre = padres.get(actual) ?? 0;
      if (padre <= 0) return actual;
      actual = padre;
    }
    return actual;
  }

  /**
   * Modo de almacenes del usuario (_resolverAlmacenesFiltroCompras y _almacenObligatorio): sin
   * compras por almacén, global; con `integros.almacenes.cualquiera`, elige; si no, su sede.
   */
  private async modoAlmacenes(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!(await this.alcances.comprasPorAlmacen())) {
      return { modo: 'global' as const, arbol: [] as Arbol, fija: null };
    }
    const arbol = await this.almacenes.todosConEstado();
    if (actor.admin || tiene('integros.almacenes.cualquiera')) {
      return { modo: 'elegir' as const, arbol, fija: null };
    }
    const sedes = this.sedes(arbol);
    const sede = await this.almacenes.sucursalDeUsuario(actor.id);
    const fija: RamaProyeccion | null =
      sede > 0 && sedes.has(sede)
        ? { idAlmacen: sede, etiqueta: sedes.get(sede) ?? '', bodegas: this.conHijos(arbol, sede) }
        : null;
    return { modo: fija ? ('fijo' as const) : ('global' as const), arbol, fija };
  }

  /** Ramas del cálculo con los almacenes elegidos por quien puede elegir. */
  private ramasElegidas(arbol: Arbol, elegidos: number[]): RamaProyeccion[] {
    const sedes = this.sedes(arbol);
    const abiertos = new Map(arbol.filter((a) => a.abierto).map((a) => [a.id, a.nombre]));
    const ramas: RamaProyeccion[] = [];
    const incluidos = new Set<number>();
    for (const id of new Set(elegidos)) {
      if (sedes.has(id)) {
        const hijos = arbol.filter((a) => a.idPadre === id && a.abierto);
        if (hijos.length === 1) {
          // Sede con un solo almacén: va directo a él (es el que se surte), con el stock de los dos.
          const hijo = hijos[0];
          if (incluidos.has(hijo.id)) continue;
          incluidos.add(hijo.id);
          ramas.push({
            idAlmacen: hijo.id,
            etiqueta: `${sedes.get(id)} / ${hijo.nombre}`,
            bodegas: this.conHijos(arbol, id),
          });
          continue;
        }
        if (incluidos.has(id)) continue;
        incluidos.add(id);
        ramas.push({
          idAlmacen: id,
          etiqueta: sedes.get(id) ?? '',
          bodegas: this.conHijos(arbol, id),
        });
      } else if (abiertos.has(id)) {
        if (incluidos.has(id)) continue;
        const raiz = this.raiz(arbol, id);
        if (!sedes.has(raiz)) continue;
        incluidos.add(id);
        ramas.push({
          idAlmacen: id,
          etiqueta: `${sedes.get(raiz)} / ${abiertos.get(id)}`,
          bodegas: this.conHijos(arbol, id),
        });
      }
    }
    return ramas;
  }

  private periodo(p: ParametrosPantallaCompras): PeriodoProyeccion {
    const c = PERIODOS[p.periodo];
    if (p.fechaInicio === null && p.fechaFin === null) {
      const { ventana, divisor, reciente, critico, alerta } = c;
      return { tipo: 'fijo', ventana, divisor, reciente, critico, alerta };
    }
    if (p.fechaInicio === null || p.fechaFin === null) {
      throw new BadRequestException({ error: 'El rango de fechas necesita inicio y fin.' });
    }
    const inicio = aDia(p.fechaInicio);
    const fin = aDia(p.fechaFin);
    if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) {
      throw new BadRequestException({ error: 'El rango de fechas no es válido.' });
    }
    const dias = Math.round((fin - inicio) / DIA) + 1;
    if (dias > MAX_DIAS_RANGO) {
      throw new BadRequestException({ error: 'El rango de fechas no puede pasar de tres años.' });
    }
    return {
      tipo: 'rango',
      inicio: p.fechaInicio,
      finExclusivo: deDia(fin + DIA),
      dias,
      unidad: c.unidad,
      critico: c.critico,
      alerta: c.alerta,
    };
  }

  async opciones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
  ): Promise<OpcionesComprasSugeridas> {
    const [cfg, modo, catProducto, catProveedor] = await Promise.all([
      this.config(),
      this.modoAlmacenes(actor, tiene),
      this.repositorio.categorias(actor.entity, 0),
      this.repositorio.categorias(actor.entity, 1),
    ]);
    const sedes = modo.arbol.filter((a) => a.idPadre <= 0);
    const opciones: AlmacenCompras[] =
      modo.modo === 'elegir'
        ? sedes.map((s) => ({
            id: s.id,
            nombre: s.nombre,
            hijos: modo.arbol
              .filter((a) => a.idPadre === s.id && a.abierto)
              .map((a) => ({ id: a.id, nombre: a.nombre })),
          }))
        : [];
    return {
      periodos: [
        { codigo: 'week', etiqueta: 'Semanal' },
        { codigo: '15d', etiqueta: 'Quincenal' },
        { codigo: 'month', etiqueta: 'Mensual' },
      ],
      fuente: {
        codigo: cfg.fuente,
        etiqueta: FUENTES[cfg.fuente].etiqueta,
        conIva: FUENTES[cfg.fuente].conIva,
      },
      fuentes: FUENTES_PRECIO_COMPRA.map((codigo) => ({ codigo, ...FUENTES[codigo] })),
      puedeConfigurar:
        actor.admin || tiene('fournisseur.commande.creer') || tiene('supplier_order.creer'),
      tipoMargen: cfg.tipoMargen,
      negociadoConIva: cfg.negociadoConIva,
      almacenes: {
        modo: modo.modo,
        obligatorio: modo.modo === 'elegir' && sedes.filter((s) => s.abierto).length > 1,
        opciones,
        fijo: modo.fija?.etiqueta ?? null,
      },
      categoriasProducto: rutas(catProducto),
      categoriasProveedor: rutas(catProveedor),
    };
  }

  async consultar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoComprasSugeridas> {
    const { parametros, ...grilla } = (cuerpo ?? {}) as { parametros?: unknown };
    const consulta = validarConsulta(CAMPOS_COMPRA_SUGERIDA, grilla);
    const r = PARAMETROS.safeParse(parametros ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: `Parámetros inválidos${p ? ` (${p.path.join('.') || 'cuerpo'}: ${p.message})` : ''}.`,
      });
    }
    const pantalla = r.data;
    const periodo = this.periodo(pantalla);
    const modo = await this.modoAlmacenes(actor, tiene);

    let ramas: RamaProyeccion[] = [{ idAlmacen: 0, etiqueta: null, bodegas: null }];
    if (modo.modo === 'fijo' && modo.fija) ramas = [modo.fija];
    if (modo.modo === 'elegir') {
      const elegidas = this.ramasElegidas(modo.arbol, pantalla.almacenes);
      const sedesAbiertas = modo.arbol.filter((a) => a.idPadre <= 0 && a.abierto).length;
      if (elegidas.length) ramas = elegidas;
      else if (sedesAbiertas > 1) return { filas: [], total: 0, almacenRequerido: true };
    }

    const [cfg, estructura] = await Promise.all([this.config(), this.repositorio.estructura()]);
    const { filas, total } = await this.repositorio.consultar(
      {
        entidad: actor.entity,
        ahora: formatearFechaHora(this.reloj.ahora()),
        periodo,
        ramas,
        fuente: cfg.fuente,
        conIva: FUENTES[cfg.fuente].conIva,
        tipoMargen: cfg.tipoMargen,
        impuestos: estructura.impuestos,
        tablas: estructura.tablas,
        ocultarDescodificados: cfg.ocultarDescodificados,
        categoriasProducto: pantalla.categoriasProducto,
        categoriasProveedor: pantalla.categoriasProveedor,
        soloPendientes: pantalla.soloPendientes,
      },
      consulta,
    );
    return { filas, total, almacenRequerido: false };
  }

  /**
   * Para la grilla de una orden de compra: consumo, stock, sugerencia (ya sin lo que está en camino)
   * y margen de estos productos en el almacén de la orden (o en todos, si la empresa no compra por
   * almacén). Mismo cálculo que la pantalla de compras sugeridas, período semanal.
   */
  async paraProductos(
    actor: UsuarioAutenticado,
    idsProductos: number[],
    idAlmacen: number | null,
  ): Promise<Map<number, FilaCompraSugerida>> {
    if (idsProductos.length === 0) return new Map();
    let ramas: RamaProyeccion[] = [{ idAlmacen: 0, etiqueta: null, bodegas: null }];
    if (idAlmacen !== null && (await this.alcances.comprasPorAlmacen())) {
      const elegidas = this.ramasElegidas(await this.almacenes.todosConEstado(), [idAlmacen]);
      if (elegidas.length) ramas = elegidas;
    }
    const [cfg, estructura] = await Promise.all([this.config(), this.repositorio.estructura()]);
    const { ventana, divisor, reciente, critico, alerta } = PERIODOS.week;
    const { filas } = await this.repositorio.consultar(
      {
        entidad: actor.entity,
        ahora: formatearFechaHora(this.reloj.ahora()),
        periodo: { tipo: 'fijo', ventana, divisor, reciente, critico, alerta },
        ramas,
        fuente: cfg.fuente,
        conIva: FUENTES[cfg.fuente].conIva,
        tipoMargen: cfg.tipoMargen,
        impuestos: estructura.impuestos,
        tablas: estructura.tablas,
        // La orden muestra todo lo que se pidió; descodificados incluidos.
        ocultarDescodificados: false,
        categoriasProducto: [],
        categoriasProveedor: [],
        soloPendientes: false,
        idsProductos,
      },
      { desde: 0, cantidad: MAX_FILAS_GRILLA, orden: null, filtros: [] },
    );
    return new Map(filas.map((f) => [f.id, f]));
  }

  /**
   * Almacén de una orden creada desde la grilla (crearOrdenDesdeComprasPendientes): sin compras
   * por almacén, ninguno; quien no puede elegir, su sede (lo que mande se ignora, como integros);
   * quien elige, el almacén de la fila (una sede con un solo almacén va directo a él). La etiqueta
   * es la del historial ("SEDE / ALMACÉN").
   */
  async almacenDeOrden(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
    idAlmacen: number | null,
  ): Promise<{ idAlmacen: number | null; etiqueta: string | null }> {
    const modo = await this.modoAlmacenes(actor, tiene);
    if (modo.modo === 'global') {
      if (await this.alcances.comprasPorAlmacen()) {
        throw new ConflictException({
          error: 'Configura un almacén para tu usuario antes de crear órdenes de compra.',
        });
      }
      return { idAlmacen: null, etiqueta: null };
    }
    if (modo.modo === 'fijo' && modo.fija) {
      return { idAlmacen: modo.fija.idAlmacen, etiqueta: modo.fija.etiqueta };
    }
    const [rama] = idAlmacen ? this.ramasElegidas(modo.arbol, [idAlmacen]) : [];
    if (!rama)
      throw new BadRequestException({ error: 'Elige el almacén de cada orden de compra.' });
    return { idAlmacen: rama.idAlmacen, etiqueta: rama.etiqueta };
  }

  /**
   * Precio de compra (neto sin IVA) e IVA de la fuente configurada, por producto: los de la grilla.
   * `deProveedor`: la fuente es un precio de proveedor (último o mejor), así que el registrado para
   * el proveedor de la orden va primero. `negociadoConIva`: INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA.
   */
  async preciosParaOrden(
    actor: UsuarioAutenticado,
    idsProductos: number[],
  ): Promise<{
    precios: Map<number, { precio: string; iva: string }>;
    deProveedor: boolean;
    negociadoConIva: boolean;
  }> {
    const [filas, cfg] = await Promise.all([
      this.paraProductos(actor, idsProductos, null),
      this.config(),
    ]);
    return {
      precios: new Map(
        [...filas.values()].map((f) => [f.id, { precio: f.precioCompra, iva: f.iva }]),
      ),
      deProveedor: cfg.fuente === 'ultimo_proveedor' || cfg.fuente === 'mejor_proveedor',
      negociadoConIva: cfg.negociadoConIva,
    };
  }

  /** Tipo de margen de la empresa (PRECIOS_TIPO_MARGEN): sobre la venta o sobre el costo. */
  async tipoMargen(): Promise<TipoMargen> {
    return (await this.config()).tipoMargen;
  }
}

/** Categorías con su ruta ("Padre / Hija"), en orden de ruta. */
export function rutas(
  categorias: Array<{ id: number; nombre: string; idPadre: number }>,
): Array<{ id: number; nombre: string }> {
  const porId = new Map(categorias.map((c) => [c.id, c]));
  const ruta = (id: number): string => {
    const partes: string[] = [];
    const vistos = new Set<number>();
    let actual = porId.get(id);
    while (actual && !vistos.has(actual.id)) {
      vistos.add(actual.id);
      partes.unshift(actual.nombre);
      actual = actual.idPadre > 0 ? porId.get(actual.idPadre) : undefined;
    }
    return partes.join(' / ');
  };
  return categorias
    .map((c) => ({ id: c.id, nombre: ruta(c.id) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
