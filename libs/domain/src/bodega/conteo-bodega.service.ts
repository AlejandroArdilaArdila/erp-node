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

const MSG_CONTEO = 'No tiene permiso para hacer el inventario de la bodega.';
const MAX_AJUSTES = 1000;

const ENTRADA_CONTEO = z.object({
  ajustes: z
    .array(
      z.object({
        idUbicacion: z.coerce.number().int().positive(),
        sistema: z.coerce.number().int().min(0),
        contado: z.coerce
          .number({ message: 'Contado: escriba un número.' })
          .int('Contado: escriba un número entero.')
          .min(0, 'Lo contado no puede ser negativo.'),
      }),
    )
    .min(1, 'No hay diferencias para ajustar.')
    .max(MAX_AJUSTES, `Ajuste de a ${MAX_AJUSTES} posiciones como máximo.`),
});

export interface PosicionConteo {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  idPasillo: number;
  pasillo: string;
  lado: 'izquierdo' | 'derecho';
  nivel: number;
  estiba: number;
}

/**
 * Inventario de la bodega (Bodega (EWM) › Inventario de bodega): se cuenta lo que hay en cada
 * posición y se ajusta lo ubicado a lo contado, con un movimiento de «ajuste por conteo». Reemplaza
 * src/inventario/ de integrosewm, que nunca quedó terminado (decisión del usuario, 2026-12-10).
 * Solo cambia la ubicación: el stock del almacén se ajusta en los inventarios de Productos.
 */
@Injectable()
export class ConteoBodegaService {
  constructor(
    private readonly repositorio: UbicacionesRepositorio,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    if (!actor.admin && !tiene(permisoBodega('inventario'))) {
      throw new ForbiddenException({ error: MSG_CONTEO });
    }
  }

  /** Lo ubicado en el almacén para contar: una fila por posición, producto y lote. */
  async posiciones(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    idAlmacen: number,
  ): Promise<PosicionConteo[]> {
    this.exigir(actor, tiene);
    const filas = await this.repositorio.ubicadoEnAlmacen(idAlmacen);
    const [basicos, lotes] = await Promise.all([
      this.productos.basicosPorIds(filas.map((f) => f.idProducto)),
      this.stock.lotesPorIds(filas.flatMap((f) => (f.idLote ? [f.idLote] : []))),
    ]);
    return filas.map((u) => ({
      id: u.id,
      idProducto: u.idProducto,
      ref: basicos.get(u.idProducto)?.ref ?? '',
      etiqueta: basicos.get(u.idProducto)?.etiqueta ?? '',
      lote: u.idLote ? (lotes.get(u.idLote) ?? '') : '',
      cantidad: u.cantidad,
      idPasillo: u.idPasillo,
      pasillo: u.codigoPasillo,
      lado: u.lado,
      nivel: u.nivel,
      estiba: u.estiba,
    }));
  }

  async ajustar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; posiciones: number; sobrantes: number; faltantes: number }> {
    this.exigir(actor, tiene);
    const leido = ENTRADA_CONTEO.safeParse(cuerpo ?? {});
    if (!leido.success) {
      throw new BadRequestException({
        error: leido.error.issues[0]?.message ?? 'Datos inválidos.',
      });
    }
    const porId = new Map<number, { sistema: number; contado: number }>();
    for (const a of leido.data.ajustes) {
      if (porId.has(a.idUbicacion)) {
        throw new BadRequestException({ error: 'Una posición viene dos veces en el conteo.' });
      }
      if (a.contado !== a.sistema) porId.set(a.idUbicacion, a);
    }
    if (porId.size === 0)
      throw new BadRequestException({ error: 'No hay diferencias para ajustar.' });
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutar(async (tx) => {
      const ids = [...porId.keys()].sort((a, b) => a - b);
      const filas = new Map(
        (await this.repositorio.ubicacionesParaMover(tx, ids)).map((u) => [u.id, u]),
      );
      let sobrantes = 0;
      let faltantes = 0;
      for (const id of ids) {
        const a = porId.get(id)!;
        const u = filas.get(id);
        if (!u)
          throw new ConflictException({
            error: 'Una de las posiciones ya no existe. Actualice la pantalla.',
          });
        if (
          u.cantidad !== a.sistema ||
          !(await this.repositorio.fijarCantidad(tx, id, a.sistema, a.contado))
        ) {
          throw new ConflictException({
            error: `En pasillo ${u.codigoPasillo}, nivel ${u.nivel}, estiba ${u.estiba} la cantidad cambió mientras contaba (ahora hay ${u.cantidad}). Actualice la pantalla.`,
          });
        }
        const diferencia = a.contado - a.sistema;
        if (diferencia > 0) sobrantes += diferencia;
        else faltantes -= diferencia;
        await this.repositorio.registrarMovimiento(tx, {
          idUbicacion: id,
          tipo: TIPO_MOVIMIENTO.conteo,
          cantidad: Math.abs(diferencia),
          // Sobrante: entra a la posición; faltante: sale de ella.
          idRackOrigen: diferencia < 0 ? u.idRack : null,
          idRackDestino: diferencia > 0 ? u.idRack : null,
          ahora,
          idUsuario: actor.id,
        });
      }
      return {
        posiciones: ids.length,
        sobrantes,
        faltantes,
        mensaje: `Conteo guardado: ${ids.length} ${ids.length === 1 ? 'posición ajustada' : 'posiciones ajustadas'} (sobran ${sobrantes}, faltan ${faltantes}).`,
      };
    });
  }
}
