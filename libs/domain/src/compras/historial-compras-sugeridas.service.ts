import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import type { Urgencia } from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import {
  HistorialComprasSugeridasRepositorio,
  type ResumenAnalisis,
} from './historial-compras-sugeridas.repositorio.js';

/** Las etiquetas de urgencia que guarda integros en el detalle. */
const URGENCIA_INTEGROS: Record<Urgencia, string> = {
  quiebre: 'Quiebre',
  critico: 'Critico',
  alerta: 'Alerta',
  ok: 'OK',
  sin_historia: 'Sin historia',
};
const PERIODOS: Record<string, string> = { week: 'Semanal', '15d': 'Quincenal', month: 'Mensual' };
/** Tope de productos de un análisis (el cálculo se pide por páginas de 500). */
const MAX_PRODUCTOS = 50_000;

const GUARDAR = z
  .object({
    notas: z
      .string()
      .max(500, 'Las notas admiten hasta 500 caracteres.')
      .default('')
      .transform((v) => v.trim()),
    /** Lo mismo que la grilla envía a /consulta (filtros de columna, orden y parámetros). */
    consulta: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/** Un producto del análisis: las claves de integros (ref … margen) y las de erp-node. */
export interface ProductoAnalisis {
  ref: string;
  nombre: string;
  stock: string;
  suger: string;
  urgencia: string;
  margen: string | null;
  enCamino?: string;
  almacen?: string | null;
  proveedor?: string | null;
}

export interface DetalleAnalisis extends ResumenAnalisis {
  /** Filtros con los que se calculó (null en los que guardó integros). */
  filtros: {
    fuente: string;
    almacenes: string[];
    categoriasProducto: string[];
    categoriasProveedor: string[];
    soloPendientes: boolean;
    columnas: unknown[];
  } | null;
  productos: ProductoAnalisis[];
  puedeBorrar: boolean;
}

/**
 * Historial de análisis de Compras sugeridas (integros api_compraspendientes guardarHistorial,
 * listHistorial, getHistorialDetalle y deleteHistorial). "Guardar análisis" recalcula la grilla
 * con los mismos filtros (también los de columna) y guarda los conteos por urgencia y el detalle.
 *
 * Corrige integros: el detalle se puede ver; guarda también los filtros, los almacenes, lo que
 * viene en camino y el almacén de cada fila (en el mismo JSON, sin cambiar la tabla); borrar exige
 * ser quien lo guardó o administrador (integros dejaba a cualquiera); la fecha se guarda en hora
 * local (integros usaba CURRENT_TIMESTAMP del MySQL, en UTC); el proveedor ya no se llena con el
 * proveedor elegido para la orden, que no filtraba el análisis.
 */
@Injectable()
export class HistorialComprasSugeridasService {
  constructor(
    private readonly repositorio: HistorialComprasSugeridasRepositorio,
    private readonly sugeridas: ComprasSugeridasService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  async listar(
    q: unknown,
    desde: unknown,
    cantidad: unknown,
  ): Promise<{ filas: ResumenAnalisis[]; total: number }> {
    const n = (v: unknown, def: number, max: number) => {
      const x = Number.parseInt(
        typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '',
        10,
      );
      return Number.isFinite(x) && x >= 0 ? Math.min(x, max) : def;
    };
    return this.repositorio.listar(
      typeof q === 'string' ? q.trim().slice(0, 100) : '',
      n(desde, 0, 1_000_000),
      Math.max(1, n(cantidad, 50, 200)),
    );
  }

  async ver(actor: UsuarioAutenticado, id: number): Promise<DetalleAnalisis> {
    const h = await this.repositorio.uno(null, id);
    if (!h) throw new NotFoundException({ error: 'El análisis no existe.' });
    const { detalle, ...resumen } = h;
    let datos: unknown;
    try {
      datos = detalle ? JSON.parse(detalle) : null;
    } catch {
      datos = null;
    }
    // Integros guardaba solo el arreglo de productos; erp-node, { version: 2, filtros, productos }.
    const v2 =
      datos && typeof datos === 'object' && !Array.isArray(datos)
        ? (datos as { filtros?: DetalleAnalisis['filtros']; productos?: ProductoAnalisis[] })
        : null;
    return {
      ...resumen,
      filtros: v2?.filtros ?? null,
      productos: v2
        ? (v2.productos ?? [])
        : Array.isArray(datos)
          ? (datos as ProductoAnalisis[])
          : [],
      puedeBorrar: this.puedeBorrar(actor, resumen.idUsuario),
    };
  }

  private puedeBorrar(actor: UsuarioAutenticado, idUsuario: number): boolean {
    return actor.admin || (idUsuario > 0 && idUsuario === actor.id);
  }

  async guardar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; total: number }> {
    const r = GUARDAR.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const { notas, consulta } = r.data;
    const parametros = (consulta.parametros ?? {}) as Record<string, unknown>;

    // El mismo cálculo de la grilla, todas las filas filtradas (por páginas de 500).
    const filas: Awaited<ReturnType<ComprasSugeridasService['consultar']>>['filas'] = [];
    for (let desde = 0; ; desde += 500) {
      const p = await this.sugeridas.consultar(actor, { ...consulta, desde, cantidad: 500 }, tiene);
      if (p.almacenRequerido) {
        throw new BadRequestException({ error: 'Seleccione al menos un almacén.' });
      }
      filas.push(...p.filas);
      if (filas.length >= p.total || p.filas.length === 0) break;
      if (filas.length >= MAX_PRODUCTOS) {
        throw new BadRequestException({
          error: `El análisis tiene más de ${MAX_PRODUCTOS} productos: filtre más para guardarlo.`,
        });
      }
    }
    if (filas.length === 0) {
      throw new BadRequestException({ error: 'Sin datos para guardar.' });
    }

    const op = await this.sugeridas.opciones(actor, tiene);
    const nombres = (lista: Array<{ id: number; nombre: string }>, ids: unknown) =>
      (Array.isArray(ids) ? ids : []).map(
        (id) => lista.find((x) => x.id === id)?.nombre ?? `#${String(id)}`,
      );
    const almacenesTodos = op.almacenes.opciones.flatMap((s) => [
      { id: s.id, nombre: s.nombre },
      ...s.hijos.map((h) => ({ id: h.id, nombre: `${s.nombre} › ${h.nombre}` })),
    ]);
    const almacenes =
      op.almacenes.modo === 'fijo' && op.almacenes.fijo
        ? [op.almacenes.fijo]
        : nombres(almacenesTodos, parametros.almacenes);
    const cuenta = (u: Urgencia) => filas.filter((f) => f.urgencia === u).length;
    const periodo = typeof parametros.periodo === 'string' ? parametros.periodo : 'week';
    const fechaInicio = typeof parametros.fechaInicio === 'string' ? parametros.fechaInicio : null;
    const fechaFin = typeof parametros.fechaFin === 'string' ? parametros.fechaFin : null;
    const detalle = JSON.stringify({
      version: 2,
      filtros: {
        fuente: op.fuente.etiqueta,
        almacenes,
        categoriasProducto: nombres(op.categoriasProducto, parametros.categoriasProducto),
        categoriasProveedor: nombres(op.categoriasProveedor, parametros.categoriasProveedor),
        soloPendientes: parametros.soloPendientes === true,
        columnas: Array.isArray(consulta.filtros) ? consulta.filtros : [],
      },
      productos: filas.map((f): ProductoAnalisis => ({
        ref: f.ref,
        nombre: f.producto ?? '',
        stock: f.stock,
        suger: f.sugerencia,
        urgencia: URGENCIA_INTEGROS[f.urgencia],
        margen: f.margen,
        enCamino: f.enCamino,
        almacen: f.almacen,
        proveedor: f.proveedor,
      })),
    });
    const ahora = formatearFechaHora(this.reloj.ahora());
    const conteos = {
      total: filas.length,
      quiebre: cuenta('quiebre'),
      critico: cuenta('critico'),
      alerta: cuenta('alerta'),
      ok: cuenta('ok'),
    };
    return this.transacciones.ejecutar(async (tx) => {
      const id = await this.repositorio.insertar(tx, {
        idUsuario: actor.id,
        ahora,
        periodo,
        fechaInicio,
        fechaFin,
        ...conteos,
        notas,
        detalle,
      });
      const h = await this.repositorio.uno(tx, id);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: this.cambios(null, h),
      });
      return { id, total: conteos.total };
    });
  }

  async borrar(actor: UsuarioAutenticado, id: number): Promise<{ ok: true }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const h = await this.repositorio.uno(tx, id);
      if (!h) throw new NotFoundException({ error: 'El análisis no existe.' });
      if (!this.puedeBorrar(actor, h.idUsuario)) {
        throw new ForbiddenException({
          error: 'Solo quien guardó el análisis o un administrador puede eliminarlo.',
        });
      }
      await this.repositorio.borrar(tx, id);
      await this.repositorio.auditar(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        cambios: this.cambios(h, null),
      });
      return { ok: true as const };
    });
  }

  /** integrosConfigVariosFotoComprasHistorial e integrosAuditoriaDiff (sin los valores iguales). */
  private cambios(antes: ResumenAnalisis | null, despues: ResumenAnalisis | null) {
    const foto = (h: ResumenAnalisis | null): Array<[string, string, string]> =>
      h
        ? [
            ['nombre_proveedor', 'Proveedor', h.proveedor ?? 'Todos'],
            ['periodo', 'Período', PERIODOS[h.periodo] ?? h.periodo],
            ['fecha_inicio', 'Fecha inicio', h.fechaInicio ?? ''],
            ['fecha_fin', 'Fecha fin', h.fechaFin ?? ''],
            ['total_productos', 'Total productos', String(h.total)],
            [
              'urgencias',
              'Quiebre / Crítico / Alerta / OK',
              `${h.quiebre} / ${h.critico} / ${h.alerta} / ${h.ok}`,
            ],
            ['notas', 'Notas', h.notas.trim()],
            ['usuario', 'Guardado por', h.usuario ?? ''],
          ]
        : [];
    const a = foto(antes);
    const d = foto(despues);
    const base = d.length ? d : a;
    return base
      .map(([campo, etiqueta], i) => ({
        campo,
        etiqueta,
        antes: a[i]?.[2] ?? '',
        despues: d[i]?.[2] ?? '',
      }))
      .filter((c) => c.antes !== c.despues);
  }
}
