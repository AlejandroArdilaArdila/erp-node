import { describe, expect, it } from 'vitest';
import { cantidadConDecimales } from './preorden-pdf.js';

describe('cantidadConDecimales (corrige B28)', () => {
  it('muestra los decimales solo cuando los hay', () => {
    expect(cantidadConDecimales(3)).toBe('3');
    expect(cantidadConDecimales(2.5)).toBe('2,5');
    expect(cantidadConDecimales(1000)).toBe('1.000');
    expect(cantidadConDecimales(0.125)).toBe('0,125');
    expect(cantidadConDecimales(100)).toBe('100');
  });
});
