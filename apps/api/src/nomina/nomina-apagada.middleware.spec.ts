import { NotFoundException } from '@nestjs/common';
import type { AppConfig } from '@erp/shared';
import { NominaApagadaMiddleware } from './nomina-apagada.middleware.js';

describe('rutas de nómina apagadas', () => {
  const con = (nominaWeb: boolean) => new NominaApagadaMiddleware({ nominaWeb } as AppConfig);

  it('con NOMINA_WEB apagada responde 404 sin seguir', () => {
    const next = vi.fn();
    expect(() => con(false).use({}, {}, next)).toThrow(NotFoundException);
    expect(next).not.toHaveBeenCalled();
  });

  it('encendida deja pasar la petición', () => {
    const next = vi.fn();
    con(true).use({}, {}, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
