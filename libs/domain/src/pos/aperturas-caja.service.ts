import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AlmacenesService } from '@erp/domain/inventario';
import { TercerosService } from '@erp/domain/terceros';
import {
  phpEnteroDeEntrada,
  type PhpJson,
  phpJsonDecode,
  phpString,
  phpTrim,
  phpVacio,
  Reloj,
} from '@erp/shared';
import { AperturasRepositorio } from './aperturas.repositorio.js';
import {
  type FiltroMovimientos,
  MovimientosCajaRepositorio,
} from './movimientos-caja.repositorio.js';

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
 * Dispositivos en los que el usuario inició sesión (los entrega el dominio auth,
 * que ya depende de pos; por eso llega como función y no como dependencia).
 */
export type DispositivosDeUsuario = (idUsuario: number) => Promise<string[]>;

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

const MS_POR_DIA = 86_400_000;

/**
 * `trim((string) $valor)`. Con un array, PHP avisa "Array to string conversion"
 * y Laravel convierte el aviso en excepción: 500, igual que aquí.
 */
function textoRecortado(valor: unknown): string {
  if (valor !== null && typeof valor === 'object') {
    throw new Error('Array to string conversion');
  }
  return phpTrim(phpString(valor));
}

@Injectable()
export class AperturasCajaService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly almacenes: AlmacenesService,
    private readonly terceros: TercerosService,
    private readonly movimientosCaja: MovimientosCajaRepositorio,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Réplica de AperturaCierreService::movimientos (apipos): entradas y salidas
   * de efectivo de una caja (`fk_caja_local`, el ref_local de la apertura) y/o
   * de un usuario (`byUser`). Con `cerrado: true` (booleano JSON) solo las de
   * aperturas con estado 1, es decir, ABIERTAS (el nombre engaña, igual que en
   * apipos). No verifica que `byUser` sea el dueño de la DOLAPIKEY (S7).
   */
  async movimientos(
    entrada: Record<string, unknown>,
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

    const filtro: FiltroMovimientos = { soloAperturasAbiertas: soloAbiertas };
    if (refCaja !== '') {
      const idApertura = await this.aperturas.idPorRefLocal(refCaja);
      if (idApertura === null) {
        throw new HttpException(
          { error: `No se encontró la caja con ref_local: ${refCaja}` },
          HttpStatus.NOT_FOUND,
        );
      }
      filtro.idApertura = idApertura;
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
   * Se mantiene igual que apipos (ver docs/pendientes-equipo.md, B7 y S7):
   * - "hoy" es la fecha UTC (app.timezone = 'UTC'): desde las 7 p. m. hora de
   *   Colombia devuelve las aperturas de mañana, es decir, ninguna;
   * - el LEFT JOIN con llx_integros_user_token repite cada apertura una vez
   *   por dispositivo en el que el usuario inició sesión alguna vez, y
   *   `deviceid` es el de ese token, no el de la apertura (`device_ape`);
   * - no verifica que `fk_user` sea el dueño de la DOLAPIKEY.
   */
  async cajasHoy(
    entrada: Record<string, unknown>,
    dispositivosDe: DispositivosDeUsuario,
  ): Promise<CajaHoyLegado[]> {
    // (int) ($request->input('fk_user') ?? 0)
    const idUsuario = phpEnteroDeEntrada(entrada.fk_user ?? 0);
    if (!idUsuario) {
      throw new HttpException({ error: 'El campo fk_user es requerido' }, HttpStatus.BAD_REQUEST);
    }

    const hoyUtc = this.reloj.ahora().getTime();
    const dia = (ms: number) => `${new Date(ms).toISOString().slice(0, 10)} 00:00:00`;
    const filas = await this.aperturas.deUsuarioEntre(
      idUsuario,
      dia(hoyUtc),
      dia(hoyUtc + MS_POR_DIA),
    );
    if (filas.length === 0) return [];

    const [dispositivos, refs] = await Promise.all([
      dispositivosDe(idUsuario),
      this.almacenes.refsPorIds(filas.flatMap((f) => (f.idAlmacen ? [f.idAlmacen] : []))),
    ]);
    const sucursales = await this.sucursalesPorAlmacen(filas.map((f) => f.idAlmacen));

    // LEFT JOIN: sin tokens queda una fila con deviceid ''.
    const devices = dispositivos.length > 0 ? dispositivos : [''];
    return filas.flatMap((f) =>
      devices.map((deviceid) => ({
        ref_local: f.refLocal,
        fk_apertura: f.id,
        fecha_apertura: f.fechaApertura,
        fecha_cierre: f.fechaCierre,
        estado: f.estado,
        deviceid,
        almacen: f.idAlmacen === null ? null : (refs.get(f.idAlmacen) ?? null),
        turno: f.turno,
        sucursal: f.idAlmacen ? (sucursales.get(f.idAlmacen) ?? null) : null,
      })),
    );
  }

  /**
   * nombreSucursal() de apipos: almacén → pos_cash_sucursal_almacen →
   * pos_cash_sucursal → entrepot.ref, con INNER JOIN y `->value()` (la primera
   * fila). Un almacén sin sucursal (o 0/NULL) no aparece en el mapa.
   */
  private async sucursalesPorAlmacen(ids: Array<number | null>): Promise<Map<number, string>> {
    const unicos = [...new Set(ids.filter((id): id is number => !!id))];
    const candidatas = new Map(
      await Promise.all(
        unicos.map(async (id) => [id, await this.aperturas.sucursalesDeAlmacen(id)] as const),
      ),
    );
    const refs = await this.almacenes.refsPorIds([...candidatas.values()].flat());

    const resultado = new Map<number, string>();
    for (const [idAlmacen, idsSucursal] of candidatas) {
      // El INNER JOIN con entrepot descarta las sucursales que ya no existen.
      const ref = idsSucursal.map((id) => refs.get(id)).find((r) => r !== undefined);
      if (ref !== undefined) resultado.set(idAlmacen, ref);
    }
    return resultado;
  }
}
