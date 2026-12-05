import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { MENSAJE_OTRO_USUARIO } from '../seguridad/acceso-usuario.js';
import { HttpExceptionFilter } from './http-exception.filter.js';

function host(usuario?: { id: number }) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const req = { id: 'r1', method: 'POST', path: '/api/x', originalUrl: '/api/x?a=1', usuario };
  return {
    res,
    host: { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) } as never,
  };
}

describe('HttpExceptionFilter: negaciones de datos de otro usuario', () => {
  it('registra usuario y ruta (sin consulta ni datos) y responde 403 igual', () => {
    const aviso = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { res, host: h } = host({ id: 7 });
    new HttpExceptionFilter(false).catch(
      new HttpException({ message: MENSAJE_OTRO_USUARIO }, HttpStatus.FORBIDDEN),
      h,
    );
    expect(aviso).toHaveBeenCalledWith(
      { requestId: 'r1', ruta: 'POST /api/x', usuario: 7 },
      'Acceso a datos de otro usuario denegado',
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ message: MENSAJE_OTRO_USUARIO, requestId: 'r1' });
    aviso.mockRestore();
  });

  it('otros 403 no se registran', () => {
    const aviso = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    new HttpExceptionFilter(false).catch(
      new HttpException({ message: 'otro' }, HttpStatus.FORBIDDEN),
      host().host,
    );
    expect(aviso).not.toHaveBeenCalled();
    aviso.mockRestore();
  });
});
