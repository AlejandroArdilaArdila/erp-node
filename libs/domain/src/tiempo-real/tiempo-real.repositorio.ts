import { Inject, Injectable } from '@nestjs/common';
import {
  erroresTerminal,
  eventosWss,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
} from '@erp/database';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

/** Evento pendiente de llx_integrospos_wss_events. */
export interface EventoPendiente {
  rowid: number;
  type: string;
  evento: string;
  payload: string;
}

/** Fila de llx_integrospos_terminal_error, como la devolvía el wss (`SELECT *` de mysql2). */
export interface RegistroErrorTerminal {
  rowid: number;
  deviceid: string;
  user_id: number;
  id_local: string;
  tipo: string;
  data: unknown;
  data_historial: unknown;
  error_erp: string;
  /** mysql2 entregaba DATETIME como Date (hora local): al JSON sale en ISO UTC. */
  fecha: Date;
  estado: unknown;
  fk_caja_local: string;
  tirilla_data: string | null;
}

/** Datos del POS para registrar un error de terminal (valores tal como llegan). */
export interface ErrorTerminalNuevo {
  deviceid: unknown;
  userId: unknown;
  idLocal: unknown;
  tipo: unknown;
  dataJson: string;
  errorErp: unknown;
  fkCajaLocal: unknown;
  tirilla: string | null;
}

/** Valor del cliente enlazado sin conversión (como mysql2 en el wss). */
const crudo = (v: unknown) => sql`${v as string}`;

/** Tablas del servidor de tiempo real: eventos pendientes y errores de terminal. */
@Injectable()
export class TiempoRealRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Eventos pendientes del usuario, bloqueados para entregarlos una sola vez. */
  async pendientesParaEntregar(ej: LegacyEjecutor, idUsuario: number): Promise<EventoPendiente[]> {
    return ej
      .select({
        rowid: eventosWss.rowid,
        type: eventosWss.type,
        evento: eventosWss.evento,
        payload: eventosWss.payload,
      })
      .from(eventosWss)
      .where(eq(eventosWss.idusuario, idUsuario))
      .orderBy(asc(eventosWss.rowid))
      .for('update');
  }

  /** Evento pendiente para un usuario que no estaba conectado (encolarEvento.php de integrospos). */
  async encolarEvento(e: {
    evento: string;
    tipo: string;
    entidad: string;
    payload: string;
    idUsuario: number;
    vence: string;
  }): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO ${eventosWss} (evento, type, entity, payload, idusuario, expires_at)
      VALUES (${e.evento}, ${e.tipo}, ${e.entidad}, ${e.payload}, ${e.idUsuario}, ${e.vence})`);
  }

  /** Los eventos encolados de otros usuarios pasan a este (integrospos_wss_reasignar_cola). */
  async reasignarEventos(idUsuario: number): Promise<number> {
    const [r] = await this.db.execute(
      sql`UPDATE ${eventosWss} SET idusuario = ${idUsuario} WHERE idusuario <> ${idUsuario}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  async borrarEventos(ej: LegacyEjecutor, ids: number[]): Promise<void> {
    if (ids.length > 0) await ej.delete(eventosWss).where(inArray(eventosWss.rowid, ids));
  }

  async idErrorTerminal(idLocal: unknown, tipo: unknown, estado?: unknown): Promise<number | null> {
    const condiciones = [
      sql`${erroresTerminal.idLocal} = ${crudo(idLocal)}`,
      sql`${erroresTerminal.tipo} = ${crudo(tipo)}`,
    ];
    if (estado !== undefined) condiciones.push(sql`${erroresTerminal.estado} = ${crudo(estado)}`);
    const [fila] = await this.db
      .select({ rowid: erroresTerminal.rowid })
      .from(erroresTerminal)
      .where(and(...condiciones))
      .limit(1);
    return fila?.rowid ?? null;
  }

  async borrarErroresTerminal(idLocal: unknown, tipo: unknown): Promise<number> {
    const [r] = await this.db
      .delete(erroresTerminal)
      .where(
        and(
          sql`${erroresTerminal.idLocal} = ${crudo(idLocal)}`,
          sql`${erroresTerminal.tipo} = ${crudo(tipo)}`,
        ),
      );
    return r.affectedRows;
  }

  async borrarErrorTerminal(rowid: number): Promise<number> {
    const [r] = await this.db.delete(erroresTerminal).where(eq(erroresTerminal.rowid, rowid));
    return r.affectedRows;
  }

  async cambiarEstadoErrorTerminal(rowid: number, estado: unknown): Promise<number> {
    const [r] = await this.db
      .update(erroresTerminal)
      .set({ estado: crudo(estado) })
      .where(eq(erroresTerminal.rowid, rowid));
    return r.affectedRows;
  }

  async actualizarErrorTerminal(rowid: number, dataJson: string, errorErp: unknown): Promise<void> {
    await this.db
      .update(erroresTerminal)
      .set({ data: sql`${dataJson}`, errorErp: crudo(errorErp), fecha: sql`NOW()` })
      .where(eq(erroresTerminal.rowid, rowid));
  }

  async insertarErrorTerminal(e: ErrorTerminalNuevo): Promise<number> {
    const [r] = await this.db.insert(erroresTerminal).values({
      deviceid: crudo(e.deviceid),
      userId: crudo(e.userId),
      idLocal: crudo(e.idLocal),
      tipo: crudo(e.tipo),
      data: sql`${e.dataJson}`,
      errorErp: crudo(e.errorErp),
      fkCajaLocal: crudo(e.fkCajaLocal),
      tirillaData: e.tirilla,
      fecha: sql`NOW()`,
      estado: 1,
    });
    return r.insertId;
  }

  async errorTerminal(rowid: number): Promise<RegistroErrorTerminal | null> {
    const [f] = await this.db
      .select()
      .from(erroresTerminal)
      .where(eq(erroresTerminal.rowid, rowid));
    if (!f) return null;
    return {
      rowid: f.rowid,
      deviceid: f.deviceid,
      user_id: f.userId,
      id_local: f.idLocal,
      tipo: f.tipo,
      data: comoJson(f.data),
      data_historial: comoJson(f.dataHistorial),
      error_erp: f.errorErp,
      fecha: new Date(f.fecha.replace(' ', 'T')),
      estado: f.estado,
      fk_caja_local: f.fkCajaLocal,
      tirilla_data: f.tirillaData,
    };
  }
}

/** Columna JSON: mysql2 la entrega ya convertida (objeto) o como texto según la versión. */
function comoJson(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v) as unknown;
  } catch {
    return v;
  }
}
