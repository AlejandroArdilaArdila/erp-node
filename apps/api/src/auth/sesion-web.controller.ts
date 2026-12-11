import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  CABECERA_WEB,
  COOKIE_SESION_WEB,
  HORAS_SESION,
  leerCookie,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
  type UsuarioWeb,
} from '@erp/domain/auth';
import { ControlAccesoService } from '@erp/domain/control-acceso';
import { AppConfig, LimiteSolicitudes, LimiteSolicitudesGuard } from '@erp/shared';
import type { CookieOptions, Request, Response } from 'express';

/**
 * Sesión de la aplicación web nueva (apps/web, ADR 0009). API nueva, no el contrato de apipos.
 * El token viaja solo en la cookie httpOnly `erp_sesion` (Path=/api, SameSite=Strict y, en
 * producción, Secure). Las peticiones que cambian datos llevan la cabecera `x-erp-web: 1`.
 */
@ApiTags('Web: sesión')
@Controller('web/sesion')
export class SesionWebController {
  constructor(
    private readonly sesiones: SesionWebService,
    private readonly config: AppConfig,
    private readonly acceso: ControlAccesoService,
  ) {}

  private opcionesCookie(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.esProduccion,
      sameSite: 'strict',
      path: `/${this.config.http.prefijo}`,
    };
  }

  @Post()
  @HttpCode(200)
  @UseGuards(LimiteSolicitudesGuard)
  @LimiteSolicitudes(20)
  @ApiOperation({ summary: 'Iniciar sesión con el usuario y la clave del ERP' })
  @ApiBody({ schema: { example: { usuario: 'cajero1', clave: '********' } } })
  @ApiResponse({ status: 200, description: '{ usuario: { id, login, nombre, admin } } + cookie' })
  @ApiResponse({ status: 401, description: '{ error: "Usuario o clave incorrectos." }' })
  @ApiResponse({
    status: 403,
    description:
      '{ error: "Tu dirección IP (…) no está autorizada para acceder." } (control de acceso)',
  })
  @ApiResponse({ status: 429, description: 'Demasiados intentos' })
  async iniciar(
    @Body() cuerpo: { usuario?: unknown; clave?: unknown } | undefined,
    @Headers(CABECERA_WEB) cabecera: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ usuario: UsuarioWeb }> {
    if (cabecera !== '1') throw new ForbiddenException({ error: 'Petición no permitida.' });
    const ip = req.ip ?? null;
    const navegador = req.headers['user-agent'] ?? '';
    const r = await this.sesiones.iniciar(cuerpo?.usuario, cuerpo?.clave, ip, (u) =>
      this.acceso.verificarInicio(u, ip, navegador),
    );
    if (!r.ok) throw new HttpException({ error: r.error }, r.status);
    res.cookie(COOKIE_SESION_WEB, r.token, {
      ...this.opcionesCookie(),
      // Hasta que vence la sesión (antes de HORAS_SESION si termina el horario de acceso).
      maxAge: Math.max(60_000, Math.min(HORAS_SESION * 3_600_000, r.vence.getTime() - Date.now())),
    });
    return { usuario: r.usuario };
  }

  @Get()
  @UseGuards(SesionWebGuard)
  @ApiOperation({
    summary:
      'Quién soy: usuario, permisos ("modulo.permiso[.subpermiso]") y funciones del ERP encendidas en este cliente (p. ej. "nomina")',
  })
  @ApiResponse({ status: 401, description: '{ error: "Sesión vencida o no iniciada." }' })
  async perfil(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ usuario: UsuarioWeb; permisos: string[]; funciones: string[] }> {
    const perfil = await this.sesiones.perfil(usuario);
    // Funciones que el cliente enciende por entorno: el menú web solo muestra sus pantallas si lo están.
    const funciones = this.config.nominaWeb ? ['nomina'] : [];
    return { ...perfil, funciones };
  }

  @Get('horario')
  @UseGuards(SesionWebGuard)
  @ApiOperation({
    summary:
      'Revisa la sesión contra el horario de acceso (check_session.php): si terminó, la cierra; si no, dice cuándo vence y con cuántos minutos avisar',
  })
  @ApiResponse({
    status: 200,
    description:
      '{ cerrada: false, vence: "2026-12-11T22:30:00.000Z" | null, porHorario, avisoMinutos, ahora } o { cerrada: true, mensaje }',
  })
  async horario(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<
    | {
        cerrada: false;
        vence: string | null;
        porHorario: boolean;
        avisoMinutos: number;
        ahora: string;
      }
    | { cerrada: true; mensaje: string }
  > {
    const token = leerCookie(req.headers.cookie, COOKIE_SESION_WEB) ?? '';
    const sesion = await this.sesiones.usuarioDeToken(token);
    const r = await this.acceso.revisarSesion(
      usuario,
      req.ip ?? null,
      req.headers['user-agent'] ?? '',
    );
    if (!r.ok) {
      if (token) await this.sesiones.cerrar(token);
      res.clearCookie(COOKIE_SESION_WEB, this.opcionesCookie());
      return { cerrada: true, mensaje: r.error };
    }
    // Con control por horario, la sesión termina con la franja: se avisa antes del cierre aunque
    // la sesión venza primero (p. ej. le alargaron el horario después de entrar).
    const porHorario = r.vence !== null;
    let vence = sesion?.vence ?? null;
    if (r.vence && (vence === null || r.vence < vence)) {
      // Le cambiaron el horario a uno que termina antes: la sesión se acorta.
      if (sesion) await this.sesiones.acortar(sesion.idToken, r.vence);
      vence = r.vence;
    }
    return {
      cerrada: false,
      vence: vence ? vence.toISOString() : null,
      porHorario,
      avisoMinutos: r.avisoMinutos,
      ahora: new Date().toISOString(),
    };
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Cerrar sesión' })
  async cerrar(
    @Headers(CABECERA_WEB) cabecera: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (cabecera !== '1') throw new ForbiddenException({ error: 'Petición no permitida.' });
    const token = leerCookie(req.headers.cookie, COOKIE_SESION_WEB);
    if (token) await this.sesiones.cerrar(token);
    res.clearCookie(COOKIE_SESION_WEB, this.opcionesCookie());
  }
}
