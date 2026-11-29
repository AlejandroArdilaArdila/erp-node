import { Inject, Injectable } from '@nestjs/common';
import {
  almacenesSucursalTerminal,
  aperturasCaja,
  LEGACY_DB,
  type LegacyDb,
  sucursalesTerminal,
  turnosPos,
} from '@erp/database';
import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';

/** Apertura de caja con el nombre de su turno. */
export interface AperturaDelDia {
  id: number;
  refLocal: string | null;
  fechaApertura: string;
  fechaCierre: string | null;
  estado: number;
  idAlmacen: number | null;
  turno: string | null;
  /** device_ape: equipo que abrió la caja. */
  dispositivoApertura: string | null;
}

/** Apertura abierta con lo que necesita el cierre de caja. */
export interface AperturaAbierta {
  id: number;
  refLocal: string | null;
  fechaApertura: string;
  base: number;
  idAlmacen: number | null;
  turno: string | null;
  dispositivoApertura: string | null;
  /** Texto de la columna JSON, tal como lo recibe PDO. */
  observacion: string | null;
}

/** Acceso a las aperturas y cierres de caja y a la configuración de sucursales del POS. */
@Injectable()
export class AperturasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Aperturas del usuario con `desde <= fecha_apertura < hasta`, por rowid.
   * Equivale al `whereDate(fecha_apertura, dia)` de apipos (`DATE(col) = ?`),
   * pero como rango para que use el índice (fk_user, fecha_apertura).
   */
  async deUsuarioEntre(idUsuario: number, desde: string, hasta: string): Promise<AperturaDelDia[]> {
    return this.db
      .select({
        id: aperturasCaja.rowid,
        refLocal: aperturasCaja.refLocal,
        fechaApertura: aperturasCaja.fechaApertura,
        fechaCierre: aperturasCaja.fechaCierre,
        estado: aperturasCaja.estado,
        idAlmacen: aperturasCaja.fkWarehouse,
        turno: turnosPos.nombre,
        dispositivoApertura: aperturasCaja.deviceApe,
      })
      .from(aperturasCaja)
      .leftJoin(turnosPos, eq(turnosPos.rowid, aperturasCaja.fkTurno))
      .where(
        and(
          eq(aperturasCaja.fkUser, idUsuario),
          gte(aperturasCaja.fechaApertura, desde),
          lt(aperturasCaja.fechaApertura, hasta),
        ),
      )
      .orderBy(asc(aperturasCaja.rowid));
  }

  /**
   * Última apertura abierta (estado 1) del usuario; con `dispositivo`, solo
   * entre las abiertas en ese equipo (device_ape).
   */
  async abiertaDeUsuario(
    idUsuario: number,
    dispositivo: string | null,
  ): Promise<AperturaAbierta | null> {
    const [fila] = await this.db
      .select({
        id: aperturasCaja.rowid,
        refLocal: aperturasCaja.refLocal,
        fechaApertura: aperturasCaja.fechaApertura,
        base: aperturasCaja.base,
        idAlmacen: aperturasCaja.fkWarehouse,
        turno: turnosPos.nombre,
        dispositivoApertura: aperturasCaja.deviceApe,
        observacion: sql<string | null>`cast(${aperturasCaja.observacion} as char)`,
      })
      .from(aperturasCaja)
      .leftJoin(turnosPos, eq(turnosPos.rowid, aperturasCaja.fkTurno))
      .where(
        and(
          eq(aperturasCaja.fkUser, idUsuario),
          eq(aperturasCaja.estado, 1),
          dispositivo === null ? undefined : eq(aperturasCaja.deviceApe, dispositivo),
        ),
      )
      .orderBy(desc(aperturasCaja.rowid))
      .limit(1);
    return fila ?? null;
  }

  /**
   * Apertura con ese ref_local (id de la base local del POS): su rowid y su
   * usuario. Sin ORDER BY, como `->where('ref_local', ...)->first()` de apipos.
   */
  async porRefLocal(refLocal: string): Promise<{ id: number; idUsuario: number } | null> {
    const [fila] = await this.db
      .select({ id: aperturasCaja.rowid, idUsuario: aperturasCaja.fkUser })
      .from(aperturasCaja)
      .where(eq(aperturasCaja.refLocal, refLocal))
      .limit(1);
    return fila ?? null;
  }

  /**
   * Almacén padre (sucursal) de cada bloque de sucursal de terminal que agrupa
   * al almacén, en el orden en que los devuelve MySQL (apipos tampoco ordena).
   */
  async sucursalesDeAlmacen(idAlmacen: number): Promise<number[]> {
    const filas = await this.db
      .select({ idSucursal: sucursalesTerminal.fkWarehouseSucursal })
      .from(almacenesSucursalTerminal)
      .innerJoin(
        sucursalesTerminal,
        eq(sucursalesTerminal.rowid, almacenesSucursalTerminal.fkCashSucursal),
      )
      .where(eq(almacenesSucursalTerminal.fkWarehouse, idAlmacen));
    return filas.map((f) => f.idSucursal);
  }
}
