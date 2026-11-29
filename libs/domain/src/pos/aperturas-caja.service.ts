import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { TercerosService } from '@erp/domain/terceros';
import {
  exigirAccesoAUsuario,
  formatearFecha,
  inicioDelDia,
  phpEnteroDeEntrada,
  type PhpJson,
  phpJsonDecode,
  phpVacio,
  Reloj,
  sumarDias,
} from '@erp/shared';
import { AperturasRepositorio } from './aperturas.repositorio.js';
import { textoRecortado } from './entrada.js';
import {
  type FiltroMovimientos,
  MovimientosCajaRepositorio,
} from './movimientos-caja.repositorio.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';

/** Elemento de POST /api.php/integrospos/cashcontrol/cajasHoy (contrato apipos). */
export interface CajaHoyLegado {
  ref_local: string | null;
  fk_apertura: number;
  fecha_apertura: string;
  fecha_cierre: string | null;
  estado: number;
  deviceid: string;
  almacen: string | null;
  turno: string | null;
  sucursal: string | null;
}

/**
 * Nombre (label) de los productos pedidos. Lo entrega el dominio productos,
 * que depende de auth, y auth de pos: por eso llega como función.
 */
export type EtiquetasDeProductos = (ids: number[]) => Promise<Map<number, string>>;

/** Elemento de `movimientos` en POST cashcontrol/movimientos (contrato apipos). */
export interface MovimientoLegado {
  id: number;
  ref: string;
  monto: number;
  tipo: number;
  fecha: string;
  descripcion: string;
  ref_local: string;
  fk_client: number;
  nombre_cliente: string;
  fk_product: number | null;
  label_product: string;
  fk_caja_local: string;
  /** JSON guardado, decodificado como PHP (se responde con `responderJsonPhp`). */
  metodos_pago: PhpJson | never[];
}

export interface MovimientosLegado {
  fk_caja_local: string;
  total: number;
  movimientos: MovimientoLegado[];
}

@Injectable()
export class AperturasCajaService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly ubicaciones: UbicacionesCaja,
    private readonly terceros: TercerosService,
    private readonly movimientosCaja: MovimientosCajaRepositorio,
    private readonly reloj: Reloj,
  ) {}

  /** rowid de las aperturas con ese ref_local y/o abiertas (estado 1), para filtrar facturas. */
  idsAperturas(filtro: { refLocal?: string; abiertas?: boolean }): Promise<number[]> {
    return this.aperturas.ids(filtro);
  }

  /** ref_local (fk_caja_local del POS) de esas aperturas. */
  refLocalesDeAperturas(ids: number[]): Promise<Map<number, string | null>> {
    return this.aperturas.refLocalesPorIds([...new Set(ids)]);
  }

  /**
   * Réplica de AperturaCierreService::movimientos (apipos): entradas y salidas
   * de efectivo de una caja (`fk_caja_local`, el ref_local de la apertura) y/o
   * de un usuario (`byUser`). Con `cerrado: true` (booleano JSON) solo las de
   * aperturas con estado 1, es decir, ABIERTAS (el nombre engaña, igual que en
   * apipos).
   *
   * Corrige apipos (S7, ADR 0008): `byUser` y el dueño de la caja deben ser el
   * usuario de la DOLAPIKEY, salvo que sea administrador; si no, 403.
   */
  async movimientos(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
    etiquetasDe: EtiquetasDeProductos,
  ): Promise<MovimientosLegado> {
    const refCaja = textoRecortado(entrada.fk_caja_local ?? '');
    const idUsuario = phpEnteroDeEntrada(entrada.byUser ?? 0);
    const soloAbiertas = entrada.cerrado === true;

    if (refCaja === '' && !idUsuario) {
      throw new HttpException(
        { error: 'Se requiere fk_caja_local o byUser' },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (idUsuario) exigirAccesoAUsuario(actual, idUsuario);

    const filtro: FiltroMovimientos = { soloAperturasAbiertas: soloAbiertas };
    if (refCaja !== '') {
      const apertura = await this.aperturas.porRefLocal(refCaja);
      if (apertura === null) {
        throw new HttpException(
          { error: `No se encontró la caja con ref_local: ${refCaja}` },
          HttpStatus.NOT_FOUND,
        );
      }
      exigirAccesoAUsuario(actual, apertura.idUsuario);
      filtro.idApertura = apertura.id;
    }
    if (idUsuario) filtro.idUsuario = idUsuario;

    const filas = await this.movimientosCaja.buscar(filtro);
    const ids = (campo: 'idCliente' | 'idProducto') =>
      filas.flatMap((f) => (f[campo] === null ? [] : [f[campo]]));
    const [clientes, productos] = await Promise.all([
      this.terceros.nombresPorIds(ids('idCliente')),
      etiquetasDe(ids('idProducto')),
    ]);

    const movimientos = filas.map((f) => ({
      id: f.id,
      ref: f.ref ?? '',
      // (float) de un INT: json_encode lo escribe igual que el entero.
      monto: f.monto,
      tipo: f.tipo,
      fecha: f.fecha,
      descripcion: f.descripcion,
      ref_local: f.refLocal ?? '',
      fk_client: f.idCliente ?? 0,
      nombre_cliente: (f.idCliente === null ? null : clientes.get(f.idCliente)) ?? '',
      fk_product: f.idProducto,
      label_product: (f.idProducto === null ? null : productos.get(f.idProducto)) ?? '',
      fk_caja_local: f.refLocalApertura ?? '',
      // !empty($json) ? json_decode($json, true) : []
      metodos_pago: phpVacio(f.metodosPago) ? [] : phpJsonDecode(f.metodosPago as string),
    }));

    return { fk_caja_local: refCaja, total: movimientos.length, movimientos };
  }

  /**
   * Réplica de AperturaCierreService::cajasHoy (apipos): aperturas de caja de
   * hoy del usuario `fk_user`, con almacén, turno y sucursal.
   *
   * Corrige apipos (ADR 0008):
   * - B7: "hoy" en hora local; apipos usaba UTC y desde las 7 p. m. de Colombia
   *   no devolvía las cajas abiertas ese día.
   * - B7: una fila por apertura, con `deviceid` = `device_ape` (el equipo que la
   *   abrió). apipos hacía LEFT JOIN con llx_integros_user_token: repetía la
   *   apertura por cada equipo en el que el usuario había iniciado sesión y
   *   ponía el device_id de ese token.
   * - S7: `fk_user` debe ser el usuario de la DOLAPIKEY, salvo administradores.
   */
  async cajasHoy(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<CajaHoyLegado[]> {
    // (int) ($request->input('fk_user') ?? 0)
    const idUsuario = phpEnteroDeEntrada(entrada.fk_user ?? 0);
    if (!idUsuario) {
      throw new HttpException({ error: 'El campo fk_user es requerido' }, HttpStatus.BAD_REQUEST);
    }
    exigirAccesoAUsuario(actual, idUsuario);

    const hoy = inicioDelDia(this.reloj.ahora());
    const filas = await this.aperturas.deUsuarioEntre(
      idUsuario,
      `${formatearFecha(hoy)} 00:00:00`,
      `${formatearFecha(sumarDias(hoy, 1))} 00:00:00`,
    );
    if (filas.length === 0) return [];

    const ubicacion = await this.ubicaciones.describir(filas.map((f) => f.idAlmacen));

    return filas.map((f) => ({
      ref_local: f.refLocal,
      fk_apertura: f.id,
      fecha_apertura: f.fechaApertura,
      fecha_cierre: f.fechaCierre,
      estado: f.estado,
      deviceid: f.dispositivoApertura ?? '',
      almacen: ubicacion(f.idAlmacen).almacen,
      turno: f.turno,
      sucursal: ubicacion(f.idAlmacen).sucursal,
    }));
  }
}
