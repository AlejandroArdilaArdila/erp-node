import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AlmacenesService } from '@erp/domain/inventario';
import { phpEnteroDeEntrada, Reloj } from '@erp/shared';
import { AperturasRepositorio } from './aperturas.repositorio.js';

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

const MS_POR_DIA = 86_400_000;

@Injectable()
export class AperturasCajaService {
  constructor(
    private readonly aperturas: AperturasRepositorio,
    private readonly almacenes: AlmacenesService,
    private readonly reloj: Reloj,
  ) {}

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
