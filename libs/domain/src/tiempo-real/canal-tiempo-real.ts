import { Injectable } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import type { UsuarioWss } from './autenticacion-wss.service.js';

/** Sesión registrada de un usuario (una por socket). */
interface SesionWss {
  login: string;
  nombre: string;
  admin: boolean;
  connectedAt: string;
}

/** Respuesta de una sesión del receptor a un evento con ack. */
export interface RespuestaReceptor {
  socketId: string;
  connectedAt: string | null;
  mismaApiKey: boolean;
  respondio: boolean;
  respuesta: unknown;
}

/** Resultado de una operación REST del wss: status HTTP y cuerpo. */
export interface ResultadoWss {
  status: number;
  cuerpo: Record<string, unknown>;
}

/** Nombre de evento (el wss lo pasaba tal cual a socket.emit). */
const nombreEvento = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : JSON.stringify(v);

const ERROR_USUARIOS = '"usuarios" debe ser un array de IDs o la cadena "all"';

/**
 * Estado y operaciones del servidor de tiempo real (port de apipos/wss/index.js):
 * usuarios conectados (varias sesiones por usuario), rooms `user:<id>` y
 * `admins`, y lo que hacen las rutas REST /wss/*.
 *
 * El estado vive en memoria: un solo proceso de erp-node por cliente (ADR 0007).
 * Con varios procesos haría falta el adaptador de Redis de Socket.IO.
 */
@Injectable()
export class CanalTiempoReal {
  private io: Server | null = null;
  /** userId → (socketId → sesión). */
  private readonly conectados = new Map<string, Map<string, SesionWss>>();

  /** Lo llama el servidor Socket.IO al arrancar. */
  vincular(io: Server): void {
    this.io = io;
  }

  private servidor(): Server {
    if (!this.io) throw new Error('El servidor de tiempo real no está iniciado');
    return this.io;
  }

  registrar(socket: Socket, usuario: UsuarioWss): number {
    const id = String(usuario.id);
    let sesiones = this.conectados.get(id);
    if (!sesiones) {
      sesiones = new Map();
      this.conectados.set(id, sesiones);
    }
    sesiones.set(socket.id, {
      login: usuario.login,
      nombre: usuario.nombre || usuario.login,
      admin: Number(usuario.admin) === 1,
      connectedAt: new Date().toISOString(),
    });
    return sesiones.size;
  }

  quitar(socket: Socket, usuario: UsuarioWss): number {
    const id = String(usuario.id);
    const sesiones = this.conectados.get(id);
    if (sesiones) {
      sesiones.delete(socket.id);
      if (sesiones.size === 0) this.conectados.delete(id);
    }
    return this.conectados.get(id)?.size ?? 0;
  }

  /** GET /wss/usuarios-conectados */
  usuariosConectados(): ResultadoWss {
    const usuarios = [];
    for (const [userId, sesiones] of this.conectados) {
      for (const [socketId, d] of sesiones) {
        usuarios.push({
          userId,
          socketId,
          login: d.login,
          nombre: d.nombre,
          connectedAt: d.connectedAt,
        });
      }
    }
    return { status: 200, cuerpo: { ok: true, total: usuarios.length, usuarios } };
  }

  /** POST /wss/emitir-evento */
  emitirEvento(cuerpo: Record<string, unknown>, emisor: UsuarioWss): ResultadoWss {
    const { usuarios, evento, datos } = cuerpo;
    if (!evento) {
      return { status: 400, cuerpo: { ok: false, error: 'El campo "evento" es requerido' } };
    }
    const nombre = nombreEvento(evento);
    const resultados = {
      enviados: [] as string[],
      no_conectados: [] as string[],
      total_enviados: 0,
    };
    if (usuarios === 'all' && Number(emisor.admin) !== 1) {
      return { status: 403, cuerpo: { ok: false, error: '"all" requiere usuario administrador' } };
    }
    if (usuarios === 'all') {
      this.servidor().emit(nombre, datos ?? {});
      resultados.enviados = [...this.conectados.keys()];
      resultados.total_enviados = this.conectados.size;
    } else if (Array.isArray(usuarios) && usuarios.length > 0) {
      for (const uid of usuarios as unknown[]) {
        const userId = String(uid);
        if (!this.conectados.get(userId)?.size) {
          resultados.no_conectados.push(userId);
          continue;
        }
        this.servidor()
          .to(`user:${userId}`)
          .emit(nombre, datos ?? {});
        resultados.enviados.push(userId);
        resultados.total_enviados++;
      }
    } else {
      return { status: 400, cuerpo: { ok: false, error: ERROR_USUARIOS } };
    }
    return { status: 200, cuerpo: { ok: true, evento, resultados } };
  }

  /** Evento a las sesiones de un usuario, desde el propio servidor; false si no está conectado. */
  emitirAUsuario(idUsuario: number, evento: string, datos: Record<string, unknown>): boolean {
    if (!this.io || !this.conectados.get(String(idUsuario))?.size) return false;
    this.io.to(`user:${idUsuario}`).emit(evento, datos);
    return true;
  }

  /** POST /wss/emitir-admins */
  emitirAdmins(cuerpo: Record<string, unknown>): ResultadoWss {
    const { evento, datos } = cuerpo;
    if (!evento) return { status: 400, cuerpo: { ok: false, error: 'evento requerido' } };
    let totalAdmins = 0;
    for (const sesiones of this.conectados.values()) {
      // Por usuario, no por sesión.
      if ([...sesiones.values()].some((s) => s.admin)) totalAdmins++;
    }
    this.servidor()
      .to('admins')
      .emit(nombreEvento(evento), datos ?? {});
    return {
      status: 200,
      cuerpo: { ok: true, enviado_a: 'admins', total_admins_conectados: totalAdmins },
    };
  }

  /** POST /wss/desconectar */
  desconectar(cuerpo: Record<string, unknown>): ResultadoWss {
    const { usuarios, motivo } = cuerpo;
    const mensaje = motivo || 'Sesión terminada por el servidor';
    const resultados = { desconectados: [] as string[], no_conectados: [] as string[] };
    const forzar = (uid: unknown) => {
      const clave = String(uid);
      const sesiones = this.conectados.get(clave);
      if (!sesiones?.size) {
        resultados.no_conectados.push(clave);
        return;
      }
      const io = this.servidor();
      io.to(`user:${clave}`).emit('forzar_desconexion', { motivo: mensaje });
      for (const socketId of [...sesiones.keys()])
        io.sockets.sockets.get(socketId)?.disconnect(true);
      resultados.desconectados.push(clave);
    };
    if (usuarios === 'all') {
      for (const id of [...this.conectados.keys()]) forzar(id);
    } else if (Array.isArray(usuarios) && usuarios.length > 0) {
      for (const id of usuarios as unknown[]) forzar(id);
    } else {
      return { status: 400, cuerpo: { ok: false, error: ERROR_USUARIOS } };
    }
    return { status: 200, cuerpo: { ok: true, resultados } };
  }

  /**
   * Envía `evento` con ack a cada sesión del usuario (el receptor dueño de la API
   * key) y espera las respuestas (POST /wss/verificar-receptor y /wss/solicitar-receptor).
   */
  async solicitarAlReceptor(
    userId: string,
    apiKey: string,
    evento: string,
    datos: unknown,
    esperaMs: number,
  ): Promise<RespuestaReceptor[]> {
    const io = this.servidor();
    const sockets = [...(io.sockets.adapter.rooms.get(`user:${userId}`) ?? [])]
      .map((id) => io.sockets.sockets.get(id))
      .filter((s): s is Socket => s !== undefined);
    return Promise.all(
      sockets.map(async (s) => {
        const base = {
          socketId: s.id,
          connectedAt: this.conectados.get(userId)?.get(s.id)?.connectedAt ?? null,
          mismaApiKey: (s.data as { apiKey?: string }).apiKey === apiKey,
        };
        try {
          const respuesta: unknown = await s.timeout(esperaMs).emitWithAck(evento, datos);
          return { ...base, respondio: true, respuesta: respuesta ?? null };
        } catch {
          return { ...base, respondio: false, respuesta: null };
        }
      }),
    );
  }
}
