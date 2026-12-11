import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AlmacenesService, ConsultaStockService } from '@erp/domain/inventario';
import { ProductosService } from '@erp/domain/productos';
import { TercerosService } from '@erp/domain/terceros';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import {
  REMISION_CERRADA,
  REMISION_VALIDADA,
  TIPO_MOVIMIENTO,
  UbicacionesRepositorio,
} from './ubicaciones.repositorio.js';

const MSG_SALIDAS = 'No tiene permiso para registrar salidas de la bodega.';
const MSG_NO_EXISTE = 'La remisión no existe.';
const MAX_TOMAS = 500;

const ENTRADA_SALIDA = z.object({
  tomas: z
    .array(
      z.object({
        clave: z.string().regex(/^\d+-\d+$/, 'Renglón inválido.'),
        idUbicacion: z.coerce.number().int().positive(),
        cantidad: z.coerce
          .number({ message: 'Cantidad: escriba un número.' })
          .int('Cantidad: escriba un número entero.')
          .positive('La cantidad debe ser mayor que cero.'),
      }),
    )
    .min(1, 'Indique de qué posiciones sale la mercancía.')
    .max(MAX_TOMAS, `Guarde de a ${MAX_TOMAS} posiciones como máximo.`),
});

export interface RemisionSalida {
  id: number;
  ref: string;
  cliente: string;
  fecha: string;
  lineas: number;
  unidades: number;
}

/** Un renglón por despachar: la línea de la remisión, o cada lote de la línea. */
export interface RenglonSalida {
  clave: string;
  idLinea: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  idLote: number | null;
  lote: string;
  cantidad: number;
}

/** Dónde hay producto para despachar. */
export interface UbicacionSalida {
  id: number;
  idProducto: number;
  idLote: number | null;
  lote: string;
  cantidad: number;
  almacen: string;
  pasillo: string;
  lado: 'izquierdo' | 'derecho';
  nivel: number;
  estiba: number;
}

export interface DetalleSalida {
  remision: { id: number; ref: string; cliente: string };
  renglones: RenglonSalida[];
  ubicaciones: UbicacionSalida[];
}

interface Renglon {
  clave: string;
  idLinea: number;
  idProducto: number;
  idLote: number | null;
  cantidad: number;
}

/** Los renglones de las líneas: uno por lote del detalle_lotes, o la línea entera. */
function renglonesDe(
  lineas: Array<{ id: number; idProducto: number; cantidad: number; lotes: string }>,
): Renglon[] {
  return lineas.flatMap((l): Renglon[] => {
    let lotes: Array<{ loteId?: unknown; cantidad?: unknown }> = [];
    try {
      const v = JSON.parse(l.lotes || '[]') as unknown;
      if (Array.isArray(v)) lotes = v as typeof lotes;
    } catch {
      lotes = [];
    }
    const conLote = lotes.filter((x) => Number(x?.loteId) > 0 && Number(x?.cantidad) > 0);
    if (conLote.length === 0) {
      return [
        {
          clave: `${l.id}-0`,
          idLinea: l.id,
          idProducto: l.idProducto,
          idLote: null,
          cantidad: l.cantidad,
        },
      ];
    }
    return conLote.map((x) => ({
      clave: `${l.id}-${Number(x.loteId)}`,
      idLinea: l.id,
      idProducto: l.idProducto,
      idLote: Number(x.loteId),
      cantidad: Number(x.cantidad),
    }));
  });
}

/**
 * Salidas de la bodega de integrosewm (src/bodega/listado_salidas.php y setMercanciaDespachada): la
 * remisión de salida se despacha sacando su mercancía de las posiciones de los racks; queda marcada
 * como despachada (estado 1). Solo cambia la ubicación: el stock del almacén lo mueve la venta.
 */
@Injectable()
export class SalidasBodegaService {
  constructor(
    private readonly repositorio: UbicacionesRepositorio,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly almacenes: AlmacenesService,
    private readonly terceros: TercerosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    if (!actor.admin && !tiene(permisoBodega('salidas'))) {
      throw new ForbiddenException({ error: MSG_SALIDAS });
    }
  }

  /** Remisiones por despachar (getRemisiones). */
  async remisiones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
  ): Promise<RemisionSalida[]> {
    this.exigir(actor, tiene);
    const filas = await this.repositorio.remisionesPorDespachar(actor.entity);
    const nombres = await this.terceros.nombresPorIds(filas.map((f) => f.idTercero));
    return filas.map((f) => ({
      id: f.id,
      ref: f.ref,
      cliente: nombres.get(f.idTercero) ?? '',
      fecha: f.fecha,
      lineas: f.lineas,
      unidades: f.unidades,
    }));
  }

  /** Lo que hay que despachar de la remisión y dónde está (listProductosRemision). */
  async detalle(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number,
  ): Promise<DetalleSalida> {
    this.exigir(actor, tiene);
    const remision = await this.repositorio.remision(actor.entity, id);
    if (!remision) throw new NotFoundException({ error: MSG_NO_EXISTE });
    const renglones = renglonesDe(await this.repositorio.lineasRemision(id));
    const ubicado = await this.repositorio.ubicadoDeProductos([
      ...new Set(renglones.map((r) => r.idProducto)),
    ]);
    const [basicos, lotes, nombres, almacenes] = await Promise.all([
      this.productos.basicosPorIds(renglones.map((r) => r.idProducto)),
      this.stock.lotesPorIds([
        ...renglones.flatMap((r) => (r.idLote ? [r.idLote] : [])),
        ...ubicado.flatMap((u) => (u.idLote ? [u.idLote] : [])),
      ]),
      this.terceros.nombresPorIds([remision.idTercero]),
      this.almacenes.refsPorIds(ubicado.flatMap((u) => (u.idAlmacen ? [u.idAlmacen] : []))),
    ]);
    return {
      remision: { id, ref: remision.ref, cliente: nombres.get(remision.idTercero) ?? '' },
      renglones: renglones.map((r) => ({
        ...r,
        ref: basicos.get(r.idProducto)?.ref ?? '',
        etiqueta: basicos.get(r.idProducto)?.etiqueta ?? '',
        lote: r.idLote ? (lotes.get(r.idLote) ?? '') : '',
      })),
      ubicaciones: ubicado.map((u) => ({
        id: u.id,
        idProducto: u.idProducto,
        idLote: u.idLote,
        lote: u.idLote ? (lotes.get(u.idLote) ?? '') : '',
        cantidad: u.cantidad,
        almacen: u.idAlmacen ? (almacenes.get(u.idAlmacen) ?? '') : '',
        pasillo: u.codigoPasillo,
        lado: u.lado,
        nivel: u.nivel,
        estiba: u.estiba,
      })),
    };
  }

  /**
   * Despacha la remisión (setMercanciaDespachada): resta de cada posición elegida (si alcanza),
   * deja el movimiento de salida y marca la remisión despachada. Todo o nada.
   */
  async despachar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; unidades: number }> {
    this.exigir(actor, tiene);
    const leido = ENTRADA_SALIDA.safeParse(cuerpo ?? {});
    if (!leido.success) {
      throw new BadRequestException({
        error: leido.error.issues[0]?.message ?? 'Datos inválidos.',
      });
    }
    const { tomas } = leido.data;
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutar(async (tx) => {
      const remision = await this.repositorio.remision(actor.entity, id, tx);
      if (!remision) throw new NotFoundException({ error: MSG_NO_EXISTE });
      // Corrige integros: solo se despachan remisiones validadas o cerradas, una sola vez.
      if (remision.estado !== 0) {
        throw new ConflictException({ error: `La remisión ${remision.ref} ya fue despachada.` });
      }
      if (remision.fkStatut !== REMISION_VALIDADA && remision.fkStatut !== REMISION_CERRADA) {
        throw new ConflictException({
          error: `La remisión ${remision.ref} no está validada: no se puede despachar.`,
        });
      }
      const renglones = new Map(
        renglonesDe(await this.repositorio.lineasRemision(id, tx)).map((r) => [r.clave, r]),
      );
      const ubicaciones = new Map(
        (
          await this.repositorio.ubicacionesParaMover(
            tx,
            [...new Set(tomas.map((t) => t.idUbicacion))].sort((a, b) => a - b),
          )
        ).map((u) => [u.id, u]),
      );
      const porRenglon = new Map<string, number>();
      const porUbicacion = new Map<number, number>();
      for (const t of tomas) {
        const r = renglones.get(t.clave);
        if (!r)
          throw new BadRequestException({ error: 'Uno de los renglones no es de la remisión.' });
        const u = ubicaciones.get(t.idUbicacion);
        if (!u || u.idProducto !== r.idProducto || (r.idLote !== null && u.idLote !== r.idLote)) {
          throw new BadRequestException({
            error: 'Una de las posiciones no tiene el producto (o el lote) del renglón.',
          });
        }
        porRenglon.set(t.clave, (porRenglon.get(t.clave) ?? 0) + t.cantidad);
        porUbicacion.set(u.id, (porUbicacion.get(u.id) ?? 0) + t.cantidad);
      }
      // Corrige integros: la remisión quedaba despachada aunque faltaran productos.
      for (const r of renglones.values()) {
        const tomado = porRenglon.get(r.clave) ?? 0;
        if (tomado !== r.cantidad) {
          throw new ConflictException({
            error: `Un producto de la remisión pide ${r.cantidad} y se tomaron ${tomado}: complete todos los productos.`,
          });
        }
      }
      for (const [idU, suma] of porUbicacion) {
        const u = ubicaciones.get(idU)!;
        if (suma > u.cantidad) {
          throw new ConflictException({
            error: `En pasillo ${u.codigoPasillo}, nivel ${u.nivel}, estiba ${u.estiba} hay ${u.cantidad} y se quieren sacar ${suma}.`,
          });
        }
      }
      for (const [idU, suma] of [...porUbicacion].sort((a, b) => a[0] - b[0])) {
        const u = ubicaciones.get(idU)!;
        if (!(await this.repositorio.restarUbicacion(tx, idU, suma))) {
          throw new ConflictException({
            error: 'La cantidad de una posición cambió mientras tanto. Actualice la pantalla.',
          });
        }
        await this.repositorio.registrarMovimiento(tx, {
          idUbicacion: idU,
          tipo: TIPO_MOVIMIENTO.salida,
          cantidad: suma,
          idRackOrigen: u.idRack,
          idRackDestino: null,
          ahora,
          idUsuario: actor.id,
        });
      }
      if (!(await this.repositorio.marcarDespachada(tx, id))) {
        throw new ConflictException({ error: `La remisión ${remision.ref} ya fue despachada.` });
      }
      const unidades = tomas.reduce((s, t) => s + t.cantidad, 0);
      return {
        unidades,
        mensaje: `Remisión ${remision.ref} despachada: ${unidades} ${unidades === 1 ? 'unidad' : 'unidades'}.`,
      };
    });
  }
}
