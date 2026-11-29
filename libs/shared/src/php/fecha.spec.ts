import { fechaDelPosEnHoraLocal } from './fecha.js';

// Los tests corren con TZ=America/Bogota (vitest.config.ts), como producción.
const AHORA = new Date('2026-11-29T20:15:30Z'); // 3:15:30 p. m. en Bogotá

describe('fechaDelPosEnHoraLocal (normalizarFecha de apipos, corregida)', () => {
  it.each([
    ['2026-07-06T16:00:07.089', '2026-07-06 16:00:07'],
    ['2026-07-06 16:00:07.089123', '2026-07-06 16:00:07'],
    ['2026-07-06', '2026-07-06 00:00:00'],
    ['2026-07-06 08:30', '2026-07-06 08:30:00'],
  ])('sin zona %j → la hora escrita', (texto, esperado) => {
    expect(fechaDelPosEnHoraLocal(texto, AHORA)).toBe(esperado);
  });

  it.each([
    ['2026-07-06T16:00:07.089Z', '2026-07-06 11:00:07'],
    ['2026-07-06T16:00:07-05:00', '2026-07-06 16:00:07'],
    ['2026-07-06T16:00:07+0100', '2026-07-06 10:00:07'],
    ['2026-07-07T02:30:00Z', '2026-07-06 21:30:00'],
  ])('con zona %j → hora local (apipos guardaba la hora escrita)', (texto, esperado) => {
    expect(fechaDelPosEnHoraLocal(texto, AHORA)).toBe(esperado);
  });

  it.each([[null], [undefined], [''], ['0'], ['mañana'], [['2026-07-06']], [{}]])(
    'vacía o inválida (%j) → ahora en hora local',
    (valor) => {
      expect(fechaDelPosEnHoraLocal(valor, AHORA)).toBe('2026-11-29 15:15:30');
    },
  );
});
