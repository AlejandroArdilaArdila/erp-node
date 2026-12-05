import { diferenciasFoto, numeroLegible } from './toma-web.service.js';

describe('toma web: formato y auditoría', () => {
  it('número legible como integros (miles con punto, decimales con coma)', () => {
    expect(numeroLegible('1234567.5')).toBe('1.234.567,5');
    expect(numeroLegible('-1.50000000')).toBe('-1,5');
    expect(numeroLegible('0')).toBe('0');
  });

  it('diferencias entre fotos: agregadas, cambiadas y borradas; iguales no', () => {
    const f = (v: string) => ({ etiqueta: 'Toma 1: A', valor: v });
    const antes = new Map([
      ['p1', f('Contado: 1')],
      ['p2', f('Contado: 2')],
      ['p3', f('Contado: 3')],
    ]);
    const despues = new Map([
      ['p1', f('Contado: 1')],
      ['p2', f('Contado: 5')],
      ['p4', f('Contado: 4')],
    ]);
    expect(diferenciasFoto(antes, despues)).toEqual([
      { campo: 'p2', etiqueta: 'Toma 1: A', antes: 'Contado: 2', despues: 'Contado: 5' },
      { campo: 'p3', etiqueta: 'Toma 1: A', antes: 'Contado: 3', despues: '' },
      { campo: 'p4', etiqueta: 'Toma 1: A', antes: '', despues: 'Contado: 4' },
    ]);
  });
});
