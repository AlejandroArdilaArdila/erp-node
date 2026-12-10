import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);

/** Viático como está guardado, para editarlo (fechas completas con hora). */
export interface ViaticoGuardado {
  id: number;
  ref: string;
  estado: number;
  idSolicitante: number;
  descripcion: string;
  montoSolicitado: string;
  montoAprobado: string;
  montoGastado: string;
  fechaSolicitud: string | null;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  fechaCierre: string | null;
  idEgreso: number | null;
}

/** Columnas que escribe la solicitud (crear y editar). */
export interface SolicitudEscritura {
  idSolicitante: number;
  montoSolicitado: string;
  montoAprobado: string;
  montoExtendido: string;
  descripcion: string;
  fechaSolicitud: string | null;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  fechaCierre: string | null;
  estado: number;
}

/** Escrituras de la solicitud de viático (gastosviaticos.lib.php: newViatico, updateViatico, deleteViatico). */
@Injectable()
export class SolicitudesViaticoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Usuarios activos que pueden ser solicitantes (getUsuarios). */
  async usuarios(): Promise<Array<{ id: number; nombre: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))) AS nombre, login
            FROM ${t('user')} WHERE statut = 1 ORDER BY nombre, rowid`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nombre) || texto(o.login) }));
  }

  async usuarioActivo(id: number): Promise<boolean> {
    const f = await this.filas(sql`SELECT 1 FROM ${t('user')} WHERE rowid = ${id} AND statut = 1`);
    return f.length > 0;
  }

  /** El viático de la entidad; con `tx`, FOR UPDATE de su fila. */
  async viatico(id: number, entity: number, tx?: LegacyEjecutor): Promise<ViaticoGuardado | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, ref, estado, fk_solicitante, descripcion, monto_solicitado, monto_aprobado, monto_gastado,
                 DATE_FORMAT(fecha_solicitud, '%Y-%m-%d %H:%i:%s') AS fecha_solicitud,
                 DATE_FORMAT(fecha_aprobacion, '%Y-%m-%d %H:%i:%s') AS fecha_aprobacion,
                 DATE_FORMAT(fecha_entrega_dinero, '%Y-%m-%d %H:%i:%s') AS fecha_entrega_dinero,
                 DATE_FORMAT(fecha_cierre, '%Y-%m-%d %H:%i:%s') AS fecha_cierre, fk_egreso
            FROM ${t('gastosviaticos_solicitud_viaticos')}
           WHERE rowid = ${id} AND entity = ${entity} ${tx ? sql`FOR UPDATE` : sql``}`,
      tx,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      estado: n(f.estado),
      idSolicitante: n(f.fk_solicitante),
      descripcion: texto(f.descripcion),
      montoSolicitado: texto(f.monto_solicitado ?? 0),
      montoAprobado: texto(f.monto_aprobado ?? 0),
      montoGastado: texto(f.monto_gastado ?? 0),
      fechaSolicitud: nulo(f.fecha_solicitud),
      fechaAprobacion: nulo(f.fecha_aprobacion),
      fechaEntrega: nulo(f.fecha_entrega_dinero),
      fechaCierre: nulo(f.fecha_cierre),
      idEgreso: n(f.fk_egreso) || null,
    };
  }

  /** Referencias que encajan con la máscara (get_next_value), bajo el candado del consecutivo. */
  async refs(tx: LegacyEjecutor, like: string): Promise<string[]> {
    const f = await this.filas(
      sql`SELECT ref FROM ${t('gastosviaticos_solicitud_viaticos')} WHERE ref LIKE ${like}`,
      tx,
    );
    return f.map((o) => texto(o.ref));
  }

  private columnas(s: SolicitudEscritura): SQL {
    return sql`fk_solicitante = ${s.idSolicitante}, monto_solicitado = ${s.montoSolicitado},
      monto_aprobado = ${s.montoAprobado}, monto_extendido = ${s.montoExtendido},
      descripcion = ${s.descripcion}, fecha_solicitud = ${s.fechaSolicitud},
      fecha_aprobacion = ${s.fechaAprobacion}, fecha_entrega_dinero = ${s.fechaEntrega},
      fecha_cierre = ${s.fechaCierre}, estado = ${s.estado}`;
  }

  async insertar(
    tx: LegacyEjecutor,
    s: SolicitudEscritura & { ref: string; entity: number; idAprobador: number | null },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('gastosviaticos_solicitud_viaticos')}
         SET entity = ${s.entity}, ref = ${s.ref}, fk_aprobador = ${s.idAprobador},
             monto_gastado = 0, ${this.columnas(s)}`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    s: SolicitudEscritura & { idAprobador?: number },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('gastosviaticos_solicitud_viaticos')}
         SET ${this.columnas(s)}${s.idAprobador === undefined ? sql`` : sql`, fk_aprobador = ${s.idAprobador}`}
       WHERE rowid = ${id}`);
  }

  async borrar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('gastosviaticos_solicitud_viaticos')} WHERE rowid = ${id}`,
    );
  }
}
