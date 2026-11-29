import { Inject, Injectable } from '@nestjs/common';
import {
  almacenesSucursalTerminal,
  aperturasCaja,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  sucursalesTerminal,
  turnosPos,
} from '@erp/database';
import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';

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

/** Apertura buscada por su ref_local, con lo que devuelven la apertura y las observaciones. */
export interface AperturaPorRef {
  id: number;
  idUsuario: number;
  fechaApertura: string;
  base: number;
  estado: number;
  refLocal: string | null;
  idAlmacen: number | null;
  idTurno: number | null;
  /** Texto de la columna JSON. */
  observacion: string | null;
  /** DECIMAL(15,2) como texto; lo que contó el cajero al cerrar. */
  montoContadoCajero: string | null;
}

/** Apertura completa para el informe de cierre. Los JSON llegan como texto. */
export interface AperturaParaInforme {
  id: number;
  idUsuario: number;
  estado: number;
  fechaApertura: string;
  fechaCierre: string | null;
  base: number;
  totalVentas: number | null;
  ventasMedios: string | null;
  montoContadoCajero: string | null;
  datos: string | null;
  dispositivoApertura: string | null;
  dispositivoCierre: string | null;
  observacion: string | null;
  idAlmacen: number | null;
  idTurno: number | null;
  turno: string | null;
}

/** Datos que se guardan al cerrar la caja. */
export interface CierreApertura {
  fechaCierre: string;
  /** Texto JSON (o null). */
  datos: string | null;
  totalVentas: number;
  /** Texto JSON. */
  ventasMedios: string;
  dispositivo: string;
  montoContadoCajero: string | null;
  efectivoEntregado: string | null;
}

/** Datos de una apertura nueva. */
export interface NuevaApertura {
  idUsuario: number;
  fechaApertura: string;
  base: number;
  refLocal: string | null;
  dispositivo: string;
  idAlmacen: number | null;
  idTurno: number | null;
}

/** Acceso a las aperturas y cierres de caja y a la configuración de sucursales del POS. */
@Injectable()
export class AperturasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** rowid de las aperturas con ese ref_local y/o abiertas (estado 1). */
  async ids(filtro: { refLocal?: string; abiertas?: boolean }): Promise<number[]> {
    const condiciones: SQL[] = [];
    if (filtro.refLocal !== undefined)
      condiciones.push(eq(aperturasCaja.refLocal, filtro.refLocal));
    if (filtro.abiertas) condiciones.push(eq(aperturasCaja.estado, 1));
    const filas = await this.db
      .select({ id: aperturasCaja.rowid })
      .from(aperturasCaja)
      .where(and(...condiciones));
    return filas.map((f) => f.id);
  }

  /** ref_local de esas aperturas. */
  async refLocalesPorIds(ids: number[]): Promise<Map<number, string | null>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db
      .select({ id: aperturasCaja.rowid, refLocal: aperturasCaja.refLocal })
      .from(aperturasCaja)
      .where(inArray(aperturasCaja.rowid, ids));
    return new Map(filas.map((f) => [f.id, f.refLocal]));
  }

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

  // ---- Escrituras (siempre dentro de una transacción) ----

  /**
   * Apertura con ese ref_local. Con `paraActualizar`, la fila queda bloqueada
   * (FOR UPDATE) hasta el fin de la transacción.
   */
  async completaPorRefLocal(
    ej: LegacyEjecutor,
    refLocal: string,
    paraActualizar = false,
  ): Promise<AperturaPorRef | null> {
    const consulta = ej
      .select({
        id: aperturasCaja.rowid,
        idUsuario: aperturasCaja.fkUser,
        fechaApertura: aperturasCaja.fechaApertura,
        base: aperturasCaja.base,
        estado: aperturasCaja.estado,
        refLocal: aperturasCaja.refLocal,
        idAlmacen: aperturasCaja.fkWarehouse,
        idTurno: aperturasCaja.fkTurno,
        observacion: sql<string | null>`cast(${aperturasCaja.observacion} as char)`,
        montoContadoCajero: aperturasCaja.montoContadoCajero,
      })
      .from(aperturasCaja)
      .where(eq(aperturasCaja.refLocal, refLocal))
      .orderBy(asc(aperturasCaja.rowid))
      .limit(1);
    const [fila] = paraActualizar ? await consulta.for('update') : await consulta;
    return fila ?? null;
  }

  /** fecha_apertura de alguna apertura abierta (estado 1) del usuario, o null. */
  async fechaDeAbierta(ej: LegacyEjecutor, idUsuario: number): Promise<string | null> {
    const [fila] = await ej
      .select({ fecha: aperturasCaja.fechaApertura })
      .from(aperturasCaja)
      .where(and(eq(aperturasCaja.fkUser, idUsuario), eq(aperturasCaja.estado, 1)))
      .orderBy(asc(aperturasCaja.rowid))
      .limit(1);
    return fila?.fecha ?? null;
  }

  /** Inserta una apertura abierta (estado 1) y devuelve su rowid. */
  async insertar(tx: LegacyTx, a: NuevaApertura): Promise<number> {
    const [resultado] = await tx.insert(aperturasCaja).values({
      fkUser: a.idUsuario,
      fechaApertura: a.fechaApertura,
      base: a.base,
      fechaCierre: null,
      cierreEfectivoCaja: null,
      totalVentas: null,
      ventasMedios: sql`'[]'`,
      estado: 1,
      fkUserRecibe: null,
      refLocal: a.refLocal,
      deviceApe: a.dispositivo,
      fkWarehouse: a.idAlmacen,
      fkTurno: a.idTurno,
    });
    return resultado.insertId;
  }

  /** Marca la apertura como cerrada (estado 2) con los datos del cierre. */
  async cerrar(tx: LegacyTx, id: number, c: CierreApertura): Promise<void> {
    await tx
      .update(aperturasCaja)
      .set({
        datos: c.datos === null ? null : sql`${c.datos}`,
        fechaCierre: c.fechaCierre,
        cierreEfectivoCaja: 0,
        totalVentas: c.totalVentas,
        ventasMedios: sql`${c.ventasMedios}`,
        estado: 2,
        deviceCierre: c.dispositivo,
        montoContadoCajero: c.montoContadoCajero,
        efectivoEntregado: c.efectivoEntregado,
      })
      .where(eq(aperturasCaja.rowid, id));
  }

  /** Apertura por rowid con todo lo que muestra el informe de cierre. */
  async paraInforme(id: number): Promise<AperturaParaInforme | null> {
    const texto = (c: Parameters<typeof sql>[1]) => sql<string | null>`cast(${c} as char)`;
    const [fila] = await this.db
      .select({
        id: aperturasCaja.rowid,
        idUsuario: aperturasCaja.fkUser,
        estado: aperturasCaja.estado,
        fechaApertura: aperturasCaja.fechaApertura,
        fechaCierre: aperturasCaja.fechaCierre,
        base: aperturasCaja.base,
        totalVentas: aperturasCaja.totalVentas,
        ventasMedios: texto(aperturasCaja.ventasMedios),
        montoContadoCajero: aperturasCaja.montoContadoCajero,
        datos: texto(aperturasCaja.datos),
        dispositivoApertura: aperturasCaja.deviceApe,
        dispositivoCierre: aperturasCaja.deviceCierre,
        observacion: texto(aperturasCaja.observacion),
        idAlmacen: aperturasCaja.fkWarehouse,
        idTurno: aperturasCaja.fkTurno,
        turno: turnosPos.nombre,
      })
      .from(aperturasCaja)
      .leftJoin(turnosPos, eq(turnosPos.rowid, aperturasCaja.fkTurno))
      .where(eq(aperturasCaja.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** Reemplaza el historial de observaciones (texto JSON) de la apertura. */
  async guardarObservacion(tx: LegacyTx, id: number, json: string): Promise<void> {
    await tx
      .update(aperturasCaja)
      .set({ observacion: sql`${json}` })
      .where(eq(aperturasCaja.rowid, id));
  }
}
