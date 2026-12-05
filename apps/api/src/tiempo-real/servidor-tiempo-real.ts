import type { IncomingMessage } from 'node:http';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  AutenticacionWssService,
  CanalTiempoReal,
  TiempoRealService,
  type UsuarioWss,
} from '@erp/domain/tiempo-real';
import { Server, type Socket } from 'socket.io';

/** Datos de cada socket: usuario autenticado y API key con que se conectó. */
interface DatosSocket {
  usuario: UsuarioWss;
  apiKey: string;
}

const encabezado = (req: IncomingMessage, nombre: string) => {
  const v = req.headers[nombre];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Servidor Socket.IO del POS y de Dolibarr, en el mismo puerto HTTP de erp-node
 * (ruta /socket.io/). Port de apipos/wss/index.js con el mismo protocolo:
 * autenticación por API key en el handshake, rooms `user:<id>` y `admins`,
 * 'bienvenida', eventos pendientes al conectar y los eventos del servidor local.
 *
 * Corrige el wss: ya no escribe en un archivo cada evento que envía un cliente
 * con sus datos (diagnóstico temporal que guardaba datos del POS en disco).
 */
@Injectable()
export class ServidorTiempoReal implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ServidorTiempoReal.name);
  private io: Server | null = null;

  constructor(
    private readonly adaptador: HttpAdapterHost,
    private readonly auth: AutenticacionWssService,
    private readonly canal: CanalTiempoReal,
    private readonly tiempoReal: TiempoRealService,
  ) {}

  onApplicationBootstrap(): void {
    const http: unknown = this.adaptador.httpAdapter.getHttpServer();
    const io = new Server(http as never, {
      path: '/socket.io',
      cors: { origin: '*' },
      pingInterval: 25000,
      pingTimeout: 20000,
      // La API key se valida en la petición HTTP inicial: una inválida recibe 403 sin sid.
      allowRequest: (req, callback) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const apiKey =
          url.searchParams.get('apiKey') ||
          encabezado(req, 'x-api-key') ||
          encabezado(req, 'dolapikey');
        this.auth
          .usuarioPorApiKey(apiKey)
          .then((usuario) => {
            if (!usuario) {
              this.logger.warn(
                { ip: encabezado(req, 'x-forwarded-for') ?? req.socket.remoteAddress },
                'Conexión de tiempo real rechazada: API key inválida o ausente',
              );
            }
            callback(usuario ? null : 'APIKEY inválida', !!usuario);
          })
          .catch((error: unknown) => {
            this.logger.error({ err: error }, 'Error al autenticar la conexión de tiempo real');
            callback('Error en autenticación', false);
          });
      },
    });

    io.use((socket, next) => {
      const auth = socket.handshake.auth as { apiKey?: unknown };
      const apiKey = auth.apiKey || socket.handshake.query.apiKey;
      this.auth
        .usuarioPorApiKey(apiKey)
        .then((usuario) => {
          if (!usuario) return next(new Error('APIKEY inválida'));
          const datos: DatosSocket = { usuario, apiKey: typeof apiKey === 'string' ? apiKey : '' };
          Object.assign(socket.data as object, datos);
          next();
        })
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'Error al autenticar el socket');
          next(new Error('Error en autenticación'));
        });
    });

    io.on('connection', (socket) => this.alConectar(socket));
    this.canal.vincular(io);
    this.io = io;
  }

  onApplicationShutdown(): void {
    // Solo los clientes: el servidor HTTP lo cierra Nest.
    this.io?.disconnectSockets(true);
    this.io?.engine.close();
  }

  private alConectar(socket: Socket): void {
    const { usuario } = socket.data as DatosSocket;
    const userId = String(usuario.id);
    void socket.join(`user:${userId}`);
    if (Number(usuario.admin) === 1) void socket.join('admins');
    const sesiones = this.canal.registrar(socket, usuario);
    this.logger.debug({ userId, sesiones }, 'Conexión de tiempo real');

    socket.emit('bienvenida', { usuario: usuario.login });
    this.tiempoReal
      .entregarPendientes(usuario.id)
      .then((eventos) => {
        for (const e of eventos) socket.emit(e.evento, e.datos);
      })
      .catch((error: unknown) =>
        this.logger.error({ err: error, userId }, 'No se pudieron entregar los eventos pendientes'),
      );

    socket.on('mensaje', () => {
      socket.emit('respuesta', { msg: 'Mensaje recibido correctamente' });
    });
    socket.on('ejecutar_accion', () => {
      socket.emit('accion_resultado', { ok: true, data: [{ fecha: new Date() }] });
    });

    // Eventos del servidor local (solo el receptor: dueño de INTEGROSPOS_WSS_API_KEY).
    socket.on('terminal_error', (payload: unknown) => {
      if (!usuario.receptor) {
        socket.emit('terminal_error_respuesta', { ok: false, error: 'No autorizado' });
        return;
      }
      void this.tiempoReal
        .registrarErrorTerminal(payload)
        .then((r) => socket.emit(r.evento, r.datos));
    });
    socket.on('terminal_error_estado', (payload: unknown) => {
      if (!usuario.receptor) {
        socket.emit('terminal_error_estado_respuesta', { ok: false, error: 'No autorizado' });
        return;
      }
      void this.tiempoReal
        .cambiarEstadoErrorTerminal(payload)
        .then((r) => socket.emit(r.evento, r.datos));
    });
    socket.on('sincronizacion_pos_erp', (payload: unknown) => {
      if (usuario.receptor) void this.tiempoReal.sincronizacionExitosa(payload);
    });

    // El POS aplicó un cambio de cotización: se reenvía a las demás sesiones (ficha en el ERP).
    socket.on('cambioProvisionalAplicado', (payload: unknown) => {
      socket.broadcast.emit('cambioProvisionalAplicado', payload || {});
    });

    socket.on('disconnect', (razon) => {
      const restantes = this.canal.quitar(socket, usuario);
      this.logger.debug({ userId, razon, restantes }, 'Desconexión de tiempo real');
    });
  }
}
