import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Reloj } from '../tiempo/reloj.js';

const CLAVE = 'erp:limite-solicitudes';

interface Limite {
  maximo: number;
  minutos: number;
}

/**
 * `->middleware('throttle:maximo,minutos')` de Laravel en una ruta: más de
 * `maximo` solicitudes de la misma IP en la ventana → 429 { message:
 * 'Too Many Attempts.' } con Retry-After. Va con `@UseGuards(LimiteSolicitudesGuard)`.
 *
 * Diferencia con Laravel: el contador es por ruta e IP (Laravel comparte uno
 * por IP entre todas las rutas con throttle), así una ruta no agota a otra.
 */
export const LimiteSolicitudes = (maximo: number, minutos = 1) =>
  SetMetadata(CLAVE, { maximo, minutos } satisfies Limite);

/** Contadores en memoria del proceso (erp-node corre un proceso por cliente). */
@Injectable()
export class LimiteSolicitudesGuard implements CanActivate {
  private readonly ventanas = new Map<string, { inicio: number; cuenta: number }>();

  constructor(
    private readonly reflector: Reflector,
    private readonly reloj: Reloj,
  ) {}

  canActivate(contexto: ExecutionContext): boolean {
    const limite = this.reflector.getAllAndOverride<Limite | undefined>(CLAVE, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    if (!limite) return true;
    const http = contexto.switchToHttp();
    const req = http.getRequest<Request>();
    const ahora = this.reloj.ahora().getTime();
    const duracion = limite.minutos * 60_000;
    if (this.ventanas.size > 10_000) this.limpiar(ahora, duracion);

    const clave = `${contexto.getClass().name}.${contexto.getHandler().name}|${req.ip ?? ''}`;
    let ventana = this.ventanas.get(clave);
    if (!ventana || ahora - ventana.inicio >= duracion) {
      ventana = { inicio: ahora, cuenta: 0 };
      this.ventanas.set(clave, ventana);
    }
    ventana.cuenta++;
    const res = http.getResponse<Response>();
    res.setHeader('X-RateLimit-Limit', String(limite.maximo));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(limite.maximo - ventana.cuenta, 0)));
    if (ventana.cuenta > limite.maximo) {
      res.setHeader('Retry-After', String(Math.ceil((ventana.inicio + duracion - ahora) / 1000)));
      throw new HttpException({ message: 'Too Many Attempts.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  private limpiar(ahora: number, duracion: number): void {
    for (const [clave, v] of this.ventanas) {
      if (ahora - v.inicio >= duracion) this.ventanas.delete(clave);
    }
  }
}
