import { horaValida } from './validacion.js';

describe('Nómina: validación de entrada', () => {
  it('hora HH:MM o HH:MM:SS, normalizada a HH:MM:SS', () => {
    expect(horaValida('08:00')).toBe('08:00:00');
    expect(horaValida(' 23:59:30 ')).toBe('23:59:30');
    expect(horaValida('24:00')).toBeNull();
    expect(horaValida('8:00')).toBeNull();
    expect(horaValida('12:60')).toBeNull();
    expect(horaValida(800)).toBeNull();
  });
});
