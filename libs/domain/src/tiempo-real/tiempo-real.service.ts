import { Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { TiempoRealRepositorio } from './tiempo-real.repositorio.js';

/** Respuesta de un evento del socket: nombre del evento y datos a emitir al mismo socket. */
export interface RespuestaSocket {
  evento: string;
  datos: unknown;
}

/** Falsy de JavaScript (`!valor` en el wss). */
const vacio = (v: unknown) =>
  v === undefined || v === null || v === false || v === 0 || v === '' || Number.isNaN(v);

/** Texto como lo pone un template string de JavaScript (`${v}`). */
const comoTexto = (v: unknown): string =>
  typeof v === 'string' ? v : v === undefined || v === null ? String(v) : JSON.stringify(v);

/**
 * Lógica del servidor de tiempo real (port de apipos/wss/index.js): entrega de
 * eventos pendientes y errores de sincronización del servidor local del POS.
 */
@Injectable()
export class TiempoRealService {
  private readonly logger = new Logger(TiempoRealService.name);

  constructor(
    private readonly repo: TiempoRealRepositorio,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /**
   * Eventos pendientes del usuario, agrupados por `type` (un emit por tipo con el
   * arreglo de payloads), y borrados al entregarlos.
   *
   * Corrige el wss: (1) se leen y borran en una transacción con FOR UPDATE, así
   * dos sesiones que se conectan a la vez no reciben los mismos eventos dos
   * veces; (2) un payload que no es JSON se entrega como texto en vez de abortar
   * la entrega de todos (que ya estaban borrados y se perdían).
   */
  async entregarPendientes(idUsuario: number): Promise<RespuestaSocket[]> {
    const filas = await this.transacciones.ejecutar(async (tx) => {
      const pendientes = await this.repo.pendientesParaEntregar(tx, idUsuario);
      await this.repo.borrarEventos(
        tx,
        pendientes.map((f) => f.rowid),
      );
      return pendientes;
    });
    const grupos = new Map<string, { evento: string; payloads: unknown[] }>();
    for (const f of filas) {
      let grupo = grupos.get(f.type);
      if (!grupo) {
        grupo = { evento: f.evento, payloads: [] };
        grupos.set(f.type, grupo);
      }
      grupo.payloads.push(
        comoJson(f.payload, () =>
          this.logger.warn({ rowid: f.rowid }, 'Evento pendiente con payload que no es JSON'),
        ),
      );
    }
    return [...grupos.values()].map((g) => ({ evento: g.evento, datos: g.payloads }));
  }

  /** Evento 'terminal_error' (solo el receptor): registra o actualiza el error, o lo borra si se sincronizó. */
  async registrarErrorTerminal(payload: unknown): Promise<RespuestaSocket> {
    const p = objeto(payload);
    try {
      let dataObj: unknown = p.data;
      if (typeof p.data === 'string') {
        try {
          dataObj = JSON.parse(p.data) as unknown;
        } catch {
          dataObj = null;
        }
      }
      // Sincronización exitosa (statusCode 200): se elimina el registro en vez de actualizarlo.
      if (!vacio(p.id_local) && !vacio(p.tipo) && Number(objeto(dataObj).statusCode) === 200) {
        const borrados = await this.repo.borrarErroresTerminal(p.id_local, p.tipo);
        return {
          evento: 'terminal_error_estado',
          datos: { ok: true, eliminado: borrados > 0, numero_local: p.id_local, modulo: p.tipo },
        };
      }
      if (
        vacio(p.deviceid) ||
        vacio(p.id_local) ||
        vacio(p.tipo) ||
        p.data === undefined ||
        vacio(p.error_erp)
      ) {
        return {
          evento: 'terminal_error_respuesta',
          datos: {
            ok: false,
            error: 'Campos requeridos: deviceid, id_local, tipo, data, error_erp',
          },
        };
      }
      const dataJson = typeof p.data === 'string' ? p.data : JSON.stringify(p.data);
      const tirilla = typeof p.tirilla === 'string' && p.tirilla.length > 0 ? p.tirilla : null;
      const existente = await this.repo.idErrorTerminal(p.id_local, p.tipo);
      if (existente !== null) {
        await this.repo.actualizarErrorTerminal(existente, dataJson, p.error_erp);
        const registro = await this.repo.errorTerminal(existente);
        return { evento: 'terminal_error_respuesta', datos: { ok: true, updated: true, registro } };
      }
      const id = await this.repo.insertarErrorTerminal({
        deviceid: p.deviceid,
        userId: p.user_id,
        idLocal: p.id_local,
        tipo: p.tipo,
        dataJson,
        errorErp: p.error_erp,
        // Corrige el wss: fk_caja_local es NOT NULL y sin ella el registro fallaba (B38).
        fkCajaLocal: p.fk_caja_local ?? '',
        tirilla,
      });
      const registro = await this.repo.errorTerminal(id);
      return { evento: 'terminal_error_respuesta', datos: { ok: true, updated: false, registro } };
    } catch (error) {
      this.logger.error({ err: error }, 'No se pudo registrar el error de terminal');
      return {
        evento: 'terminal_error_respuesta',
        datos: { ok: false, error: 'Error interno al registrar el error de terminal' },
      };
    }
  }

  /** Evento 'terminal_error_estado' (solo el receptor): cambia el estado o borra (estado 2). */
  async cambiarEstadoErrorTerminal(payload: unknown): Promise<RespuestaSocket> {
    const p = objeto(payload);
    const responder = (datos: unknown) => ({ evento: 'terminal_error_estado_respuesta', datos });
    try {
      if (
        vacio(p.id_local) ||
        vacio(p.tipo) ||
        p.estado === undefined ||
        p.estado === null ||
        p.nuevo_estado === undefined ||
        p.nuevo_estado === null
      ) {
        return responder({
          ok: false,
          error: 'Campos requeridos: id_local, tipo, estado, nuevo_estado',
        });
      }
      const rowid = await this.repo.idErrorTerminal(p.id_local, p.tipo, p.estado);
      if (rowid === null) {
        return responder({
          ok: false,
          error: `No se encontró ningún registro con id_local=${comoTexto(p.id_local)}, tipo=${comoTexto(p.tipo)}, estado=${comoTexto(p.estado)}`,
        });
      }
      // Estado 2 (Corregido) = éxito: el registro ya no hace falta y se elimina.
      const eliminar = Number(p.nuevo_estado) === 2;
      const registro = await this.repo.errorTerminal(rowid);
      const afectadas = eliminar
        ? await this.repo.borrarErrorTerminal(rowid)
        : await this.repo.cambiarEstadoErrorTerminal(rowid, p.nuevo_estado);
      if (afectadas === 0) {
        return responder({
          ok: false,
          error: `No se pudo ${eliminar ? 'eliminar' : 'actualizar'} el registro rowid=${rowid}`,
        });
      }
      if (!eliminar && registro) registro.estado = p.nuevo_estado;
      return responder({ ok: true, rowid, estado: p.nuevo_estado, eliminado: eliminar, registro });
    } catch (error) {
      this.logger.error({ err: error }, 'No se pudo actualizar el estado del error de terminal');
      return responder({ ok: false, error: 'Error interno al actualizar el estado' });
    }
  }

  /** Evento 'sincronizacion_pos_erp' (solo el receptor): borra los errores de ese documento. Sin respuesta. */
  async sincronizacionExitosa(payload: unknown): Promise<void> {
    const p = objeto(payload);
    if (vacio(p.numero_local) || vacio(p.modulo)) return;
    try {
      await this.repo.borrarErroresTerminal(p.numero_local, p.modulo);
    } catch (error) {
      this.logger.error({ err: error }, 'No se pudieron borrar los errores sincronizados');
    }
  }
}

function objeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function comoJson(texto: string, siFalla: () => void): unknown {
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    siFalla();
    return texto;
  }
}
