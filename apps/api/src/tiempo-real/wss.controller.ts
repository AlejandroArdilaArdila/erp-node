import { Body, Controller, Get, Logger, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  AutenticacionWssService,
  CanalTiempoReal,
  type ResultadoWss,
  type UsuarioWss,
} from '@erp/domain/tiempo-real';
import type { Request, Response } from 'express';

/** API key de la petición, en el mismo orden que el wss. */
function apiKeyDe(req: Request): string {
  const q = req.query as Record<string, unknown>;
  const v = req.headers['x-api-key'] || req.headers['dolapikey'] || q.DOLAPIKEY || q.api_key || '';
  return typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : '';
}

const cuerpoDe = (body: unknown): Record<string, unknown> =>
  body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};

/**
 * Rutas REST del servidor de tiempo real (/wss/*), port de apipos/wss/index.js
 * con el mismo contrato. Las usan Dolibarr, apipos y erp-node para enviar
 * eventos al POS y al servidor local.
 */
@ApiExcludeController()
@Controller('wss')
export class WssController {
  private readonly logger = new Logger(WssController.name);

  constructor(
    private readonly auth: AutenticacionWssService,
    private readonly canal: CanalTiempoReal,
  ) {}

  @Get('usuarios-conectados')
  usuariosConectados(@Req() req: Request, @Res() res: Response) {
    return this.responder(req, res, true, () => this.canal.usuariosConectados());
  }

  @Post('emitir-evento')
  emitirEvento(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    return this.responder(req, res, false, (u) => this.canal.emitirEvento(cuerpoDe(body), u));
  }

  @Post('emitir-admins')
  emitirAdmins(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    return this.responder(req, res, true, () => this.canal.emitirAdmins(cuerpoDe(body)));
  }

  @Post('desconectar')
  desconectar(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    return this.responder(req, res, true, () => this.canal.desconectar(cuerpoDe(body)));
  }

  /** Verifica que el servidor local del receptor responda 'VerificarServidorLocal' (máx. 5 s). */
  @Post('verificar-receptor')
  verificarReceptor(@Req() req: Request, @Res() res: Response) {
    return this.responder(req, res, false, async (u) => {
      const userId = String(u.id);
      const sesiones = await this.canal.solicitarAlReceptor(
        userId,
        apiKeyDe(req),
        'VerificarServidorLocal',
        { solicitadoEn: new Date().toISOString() },
        5000,
      );
      return { status: 200, cuerpo: { ok: true, userId, login: u.login, sesiones } };
    });
  }

  /** Envía un evento con ack al receptor y devuelve lo que respondió cada sesión. */
  @Post('solicitar-receptor')
  solicitarReceptor(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    return this.responder(req, res, false, async (u) => {
      const { evento, datos, timeout } = cuerpoDe(body);
      if (!evento || typeof evento !== 'string') {
        return { status: 400, cuerpo: { ok: false, error: 'evento requerido' } };
      }
      const ms = Math.min(Math.max(Number(timeout) || 15000, 1000), 30000);
      const userId = String(u.id);
      const sesiones = await this.canal.solicitarAlReceptor(
        userId,
        apiKeyDe(req),
        evento,
        datos ?? {},
        ms,
      );
      return { status: 200, cuerpo: { ok: true, userId, login: u.login, evento, sesiones } };
    });
  }

  /** middlewareApiKey (+ soloAdmin) del wss y la operación. */
  private async responder(
    req: Request,
    res: Response,
    soloAdmin: boolean,
    operacion: (u: UsuarioWss) => ResultadoWss | Promise<ResultadoWss>,
  ): Promise<void> {
    let usuario: UsuarioWss | null;
    try {
      usuario = await this.auth.usuarioPorApiKey(apiKeyDe(req));
    } catch (error) {
      this.logger.error({ err: error }, 'Error al autenticar la petición de tiempo real');
      res.status(500).json({ ok: false, error: 'Error en autenticación' });
      return;
    }
    if (!usuario) {
      res.status(401).json({ ok: false, error: 'APIKEY inválida o usuario inactivo' });
      return;
    }
    if (soloAdmin && Number(usuario.admin) !== 1) {
      res.status(403).json({ ok: false, error: 'Requiere usuario administrador' });
      return;
    }
    const { status, cuerpo } = await operacion(usuario);
    res.status(status).json(cuerpo);
  }
}
