import { partirCambios } from './cambios-historial';

describe('partirCambios', () => {
  it('parte "Campo: antes → después" separados por punto y coma', () => {
    expect(partirCambios('Salud: 36103 → 35198; Total neto: 954921 → 934104')).toEqual([
      { campo: 'Salud', antes: '36103', despues: '35198' },
      { campo: 'Total neto', antes: '954921', despues: '934104' },
    ]);
  });

  it('sin flecha o sin texto', () => {
    expect(partirCambios('Recargó la pantalla')).toEqual([
      { campo: 'Recargó la pantalla', antes: '', despues: '' },
    ]);
    expect(partirCambios(null)).toEqual([]);
  });
});
