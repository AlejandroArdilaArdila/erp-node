import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConsultaStockService } from '@erp/domain/inventario';
import { ProductosService } from '@erp/domain/productos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import { TIPO_MOVIMIENTO, UbicacionesRepositorio } from './ubicaciones.repositorio.js';

const MSG_VER = 'No tiene permiso para ver los productos almacenados.';
const MSG_MOVER = 'No tiene permiso para mover productos en la bodega.';
const MAX_MOVIMIENTOS = 200;

const ENTRADA_MOVIMIENTOS = z.object({
  movimientos: z
    .array(
      z.object({
        idUbicacion: z.coerce.number().int().positive(),
        idRack: z.coerce.number().int().positive('Elija el rack de destino.'),
        nivel: z.coerce.number().int().positive('Nivel inválido.'),
        estiba: z.coerce.number().int().positive('Estiba inválida.'),
        cantidad: z.coerce
          .number({ message: 'Cantidad: escriba un número.' })
          .int('Cantidad: escriba un número entero.')
          .positive('La cantidad debe ser mayor que cero.'),
      }),
    )
    .min(1, 'Marque al menos un movimiento.')
    .max(MAX_MOVIMIENTOS, `Guarde de a ${MAX_MOVIMIENTOS} movimientos como máximo.`),
});

/** Una fila de lo ubicado en el almacén (una posición, producto y lote). */
export interface ProductoAlmacenado {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  idPasillo: number;
  pasillo: string;
  idRack: number;
  lado: 'izquierdo' | 'derecho';
  nivel: number;
  estiba: number;
}

export interface AlmacenadosAlmacen {
  productos: ProductoAlmacenado[];
  puedeMover: boolean;
}

/**
 * Productos almacenados de integrosewm (src/bodega/listado_almacenados.php y setMercanciaAlmacenada):
 * lo ubicado en los racks del almacén y moverlo de una posición a otra del mismo almacén. Solo
 * cambia la ubicación; el stock del almacén no se toca.
 */
@Injectable()
export class AlmacenadosBodegaService {
  constructor(
    private readonly repositorio: UbicacionesRepositorio,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoBodega, clave: string) {
    return actor.admin || tiene(permisoBodega(clave));
  }

  async almacenados(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idAlmacen: number,
  ): Promise<AlmacenadosAlmacen> {
    const puedeMover = this.puede(actor, tiene, 'almacenados');
    if (!puedeMover && !this.puede(actor, tiene, 'ver_bodegas')) {
      throw new ForbiddenException({ error: MSG_VER });
    }
    const filas = await this.repositorio.ubicadoEnAlmacen(idAlmacen);
    const [basicos, lotes] = await Promise.all([
      this.productos.basicosPorIds(filas.map((f) => f.idProducto)),
      this.stock.lotesPorIds(filas.flatMap((f) => (f.idLote ? [f.idLote] : []))),
    ]);
    return {
      puedeMover,
      productos: filas.map((f) => ({
        id: f.id,
        idProducto: f.idProducto,
        ref: basicos.get(f.idProducto)?.ref ?? '',
        etiqueta: basicos.get(f.idProducto)?.etiqueta ?? '',
        lote: f.idLote ? (lotes.get(f.idLote) ?? '') : '',
        cantidad: f.cantidad,
        idPasillo: f.idPasillo,
        pasillo: f.codigoPasillo,
        idRack: f.idRack,
        lado: f.lado,
        nivel: f.nivel,
        estiba: f.estiba,
      })),
    };
  }

  /**
   * Mueve lo marcado de una posición a otra (setMercanciaAlmacenada): resta del origen si alcanza,
   * suma a la fila del mismo producto y lote en el destino (o la crea) y deja el movimiento de
   * almacén. Todo o nada.
   */
  async mover(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; unidades: number }> {
    if (!this.puede(actor, tiene, 'almacenados')) {
      throw new ForbiddenException({ error: MSG_MOVER });
    }
    const leido = ENTRADA_MOVIMIENTOS.safeParse(cuerpo ?? {});
    if (!leido.success) {
      throw new BadRequestException({
        error: leido.error.issues[0]?.message ?? 'Datos inválidos.',
      });
    }
    const { movimientos } = leido.data;
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutar(async (tx) => {
      const origenes = new Map(
        (
          await this.repositorio.ubicacionesParaMover(
            tx,
            [...new Set(movimientos.map((m) => m.idUbicacion))].sort((a, b) => a - b),
          )
        ).map((o) => [o.id, o]),
      );
      const racks = new Map(
        (
          await this.repositorio.racksDePosicion(
            [...new Set(movimientos.map((m) => m.idRack))].sort((a, b) => a - b),
            tx,
          )
        ).map((r) => [r.id, r]),
      );
      const porOrigen = new Map<number, number>();
      for (const m of movimientos) {
        const o = origenes.get(m.idUbicacion);
        if (!o || o.cantidad <= 0) {
          throw new ConflictException({
            error: 'Una de las posiciones de origen ya no tiene producto. Actualice la pantalla.',
          });
        }
        const r = racks.get(m.idRack);
        if (!r) throw new BadRequestException({ error: 'El rack de destino no existe.' });
        if (m.nivel > r.niveles || m.estiba > r.estibas) {
          throw new BadRequestException({
            error: `El rack del pasillo ${r.codigoPasillo} tiene ${r.niveles} niveles y ${r.estibas} estibas.`,
          });
        }
        // Corrige integros: mover a otro almacén cambiaría dónde está el stock sin trasladarlo;
        // eso es un traslado de inventario.
        if (r.idAlmacen !== o.idAlmacen) {
          throw new BadRequestException({
            error:
              'El destino es de otro almacén: para pasar mercancía entre almacenes haga un traslado de inventario.',
          });
        }
        if (r.id === o.idRack && m.nivel === o.nivel && m.estiba === o.estiba) {
          throw new BadRequestException({ error: 'El destino es la misma posición de origen.' });
        }
        porOrigen.set(o.id, (porOrigen.get(o.id) ?? 0) + m.cantidad);
      }
      for (const [id, suma] of porOrigen) {
        const o = origenes.get(id)!;
        if (suma > o.cantidad) {
          throw new ConflictException({
            error: `En pasillo ${o.codigoPasillo}, nivel ${o.nivel}, estiba ${o.estiba} hay ${o.cantidad} y se quieren mover ${suma}.`,
          });
        }
      }
      for (const m of movimientos) {
        const o = origenes.get(m.idUbicacion)!;
        const r = racks.get(m.idRack)!;
        // UPDATE condicionado: si otro lo movió entre tanto, no queda negativo.
        if (!(await this.repositorio.restarUbicacion(tx, o.id, m.cantidad))) {
          throw new ConflictException({
            error: 'La cantidad de origen cambió mientras tanto. Actualice la pantalla.',
          });
        }
        let destino = await this.repositorio.ubicacionExistente(
          tx,
          m.idRack,
          m.nivel,
          m.estiba,
          o.idProducto,
          o.idLote,
        );
        if (destino !== null) await this.repositorio.sumarUbicacion(tx, destino, m.cantidad);
        else {
          destino = await this.repositorio.crearUbicacion(tx, {
            idProducto: o.idProducto,
            idRack: m.idRack,
            idPasillo: r.idPasillo,
            nivel: m.nivel,
            estiba: m.estiba,
            cantidad: m.cantidad,
            idLote: o.idLote,
            ahora,
          });
        }
        await this.repositorio.registrarMovimiento(tx, {
          idUbicacion: destino,
          tipo: TIPO_MOVIMIENTO.almacen,
          cantidad: m.cantidad,
          idRackOrigen: o.idRack,
          idRackDestino: m.idRack,
          ahora,
          idUsuario: actor.id,
        });
      }
      const unidades = movimientos.reduce((s, m) => s + m.cantidad, 0);
      return {
        unidades,
        mensaje: `${unidades} ${unidades === 1 ? 'unidad movida' : 'unidades movidas'} de posición.`,
      };
    });
  }
}
