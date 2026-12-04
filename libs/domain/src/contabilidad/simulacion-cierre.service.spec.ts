import { BadRequestException } from '@nestjs/common';
import { Reloj } from '@erp/shared';
import { SimulacionCierreService } from './simulacion-cierre.service.js';

describe('SimulacionCierreService', () => {
  it('Corrige integros: rechaza el mes 13 y los meses mal escritos', async () => {
    const operacion = { previsualizar: vi.fn() };
    const s = new SimulacionCierreService(
      {} as never,
      operacion as never,
      {} as never,
      {} as never,
      new Reloj(),
    );
    for (const mes of ['2026-13', '2026-00', '2026-1', '']) {
      await expect(s.simular(mes)).rejects.toThrow(BadRequestException);
    }
    await expect(s.simular('2026-13')).rejects.toMatchObject({
      response: { error: 'Elige el mes que quieres simular.' },
    });
    expect(operacion.previsualizar).not.toHaveBeenCalled();
  });
});
