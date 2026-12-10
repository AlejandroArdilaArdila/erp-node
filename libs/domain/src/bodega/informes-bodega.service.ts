import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { AlmacenesService, ConsultaStockService } from '@erp/domain/inventario';
import { ProductosService } from '@erp/domain/productos';
import { formatearFecha, Reloj } from '@erp/shared';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import { TIPO_MOVIMIENTO, UbicacionesRepositorio } from './ubicaciones.repositorio.js';

const MSG_EXISTENCIAS = 'No tiene permiso para ver el informe de existencias de la bodega.';
const MSG_MOVIMIENTOS = 'No tiene permiso para ver los movimientos de la bodega.';
/** Movimientos que se traen a la vez; si se llega, se pide acotar las fechas. */
export const MAX_MOVIMIENTOS = 5000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DIAS_MAX = 366;

export interface ExistenciaBodega {
  id: number;
  idProducto: number;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  almacen: string;
  pasillo: string;
  lado: 'izquierdo' | 'derecho';
  nivel: number;
  estiba: number;
}

export interface MovimientoBodega {
  id: number;
  fecha: string;
  tipo: 'Recepción' | 'Movimiento' | 'Salida' | 'Ajuste por conteo';
  idProducto: number | null;
  ref: string;
  etiqueta: string;
  lote: string;
  cantidad: number;
  origen: string;
  destino: string;
  usuario: string;
}

export interface InformeExistencias {
  filas: ExistenciaBodega[];
  puedeExportar: boolean;
}

export interface InformeMovimientos {
  desde: string;
  hasta: string;
  filas: MovimientoBodega[];
  truncado: boolean;
  puedeExportar: boolean;
}

const TIPOS = {
  [TIPO_MOVIMIENTO.recepcion]: 'Recepción',
  [TIPO_MOVIMIENTO.almacen]: 'Movimiento',
  [TIPO_MOVIMIENTO.salida]: 'Salida',
  [TIPO_MOVIMIENTO.conteo]: 'Ajuste por conteo',
} as const;

/**
 * Informes de la bodega de integrosewm: existencias por posición (src/bodega/listado_existencias.php,
 * listExistencias) y movimientos (src/movimientos/listado_movimientos.php, listMovimientos). Solo leen.
 */
@Injectable()
export class InformesBodegaService {
  constructor(
    private readonly repositorio: UbicacionesRepositorio,
    private readonly productos: ProductosService,
    private readonly stock: ConsultaStockService,
    private readonly almacenes: AlmacenesService,
    private readonly usuarios: DirectorioUsuariosService,
    private readonly reloj: Reloj,
  ) {}

  private puede(actor: UsuarioAutenticado, tiene: TienePermisoBodega, clave: string) {
    return actor.admin || tiene(permisoBodega(clave));
  }

  /** Nombre de cada almacén. */
  private async nombresAlmacen(): Promise<Map<number, string>> {
    return new Map((await this.almacenes.todosConEstado()).map((a) => [a.id, a.nombre]));
  }

  async existencias(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
  ): Promise<InformeExistencias> {
    if (!this.puede(actor, tiene, 'ver_existencias')) {
      throw new ForbiddenException({ error: MSG_EXISTENCIAS });
    }
    const [ubicado, almacenes] = await Promise.all([
      this.repositorio.ubicadoTodo(),
      this.nombresAlmacen(),
    ]);
    const filas = ubicado;
    const [basicos, lotes] = await Promise.all([
      this.productos.basicosPorIds(filas.map((f) => f.idProducto)),
      this.stock.lotesPorIds(filas.flatMap((f) => (f.idLote ? [f.idLote] : []))),
    ]);
    return {
      puedeExportar: this.puede(actor, tiene, 'export_existencias'),
      filas: filas.map((u) => ({
        id: u.id,
        idProducto: u.idProducto,
        ref: basicos.get(u.idProducto)?.ref ?? '',
        etiqueta: basicos.get(u.idProducto)?.etiqueta ?? '',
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

  async movimientos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    desdePedido?: string,
    hastaPedido?: string,
  ): Promise<InformeMovimientos> {
    if (!this.puede(actor, tiene, 'ver_movimientos')) {
      throw new ForbiddenException({ error: MSG_MOVIMIENTOS });
    }
    const hoy = this.reloj.ahora();
    const desde = desdePedido || `${formatearFecha(hoy).slice(0, 8)}01`;
    const hasta = hastaPedido || formatearFecha(hoy);
    if (!FECHA.test(desde) || !FECHA.test(hasta)) {
      throw new BadRequestException({ error: 'Las fechas deben tener el formato AAAA-MM-DD.' });
    }
    const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;
    if (Number.isNaN(dias) || dias < 0) {
      throw new BadRequestException({ error: 'La fecha inicial es posterior a la final.' });
    }
    if (dias > DIAS_MAX) {
      throw new BadRequestException({ error: 'Consulte como máximo un año de movimientos.' });
    }
    const [movs, almacenes] = await Promise.all([
      this.repositorio.movimientos(desde, hasta, MAX_MOVIMIENTOS),
      this.nombresAlmacen(),
    ]);
    const filas = movs;
    const [basicos, lotes, usuarios] = await Promise.all([
      this.productos.basicosPorIds(filas.flatMap((f) => (f.idProducto ? [f.idProducto] : []))),
      this.stock.lotesPorIds(filas.flatMap((f) => (f.idLote ? [f.idLote] : []))),
      this.usuarios.nombresPorIds(filas.flatMap((f) => (f.idUsuario ? [f.idUsuario] : []))),
    ]);
    const rack = (r: { lado: string; pasillo: string; idAlmacen: number | null }) =>
      [almacenes.get(r.idAlmacen ?? 0) ?? '', `Pasillo ${r.pasillo}`, r.lado]
        .filter(Boolean)
        .join(' › ');
    const posicion = (m: { nivel: number | null; estiba: number | null }) =>
      m.nivel !== null ? ` › N${m.nivel} E${m.estiba ?? ''}` : '';
    return {
      desde,
      hasta,
      truncado: movs.length >= MAX_MOVIMIENTOS,
      puedeExportar: this.puede(actor, tiene, 'export_movimientos'),
      filas: filas.map((m) => {
        const u = m.idUsuario ? usuarios.get(m.idUsuario) : undefined;
        // La fila del movimiento es la posición de destino (recepción y movimiento) o de origen
        // (salida). Corrige integros: el origen de un movimiento mostraba el nivel y la estiba del
        // destino; la tabla no guarda los del origen, así que se muestra solo el rack.
        const origen =
          m.tipo === TIPO_MOVIMIENTO.recepcion
            ? 'Proveedor'
            : m.tipo === TIPO_MOVIMIENTO.conteo
              ? m.origen
                ? rack(m.origen) + posicion(m)
                : 'Conteo (sobrante)'
              : m.origen
                ? rack(m.origen) + (m.tipo === TIPO_MOVIMIENTO.salida ? posicion(m) : '')
                : '';
        const destino =
          m.tipo === TIPO_MOVIMIENTO.salida
            ? 'Cliente'
            : m.tipo === TIPO_MOVIMIENTO.conteo && !m.destino
              ? 'Conteo (faltante)'
              : m.destino
                ? rack(m.destino) + posicion(m)
                : '';
        return {
          id: m.id,
          fecha: m.fecha,
          tipo: TIPOS[m.tipo as keyof typeof TIPOS] ?? 'Movimiento',
          idProducto: m.idProducto,
          ref: m.idProducto ? (basicos.get(m.idProducto)?.ref ?? '') : '',
          etiqueta: m.idProducto ? (basicos.get(m.idProducto)?.etiqueta ?? '') : '',
          lote: m.idLote ? (lotes.get(m.idLote) ?? '') : '',
          cantidad: m.cantidad,
          origen,
          destino,
          usuario: u ? [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login : '',
        };
      }),
    };
  }
}
