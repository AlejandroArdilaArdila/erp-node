import { plantillaPorIva } from './plantilla-por-iva';

describe('plantillaPorIva', () => {
  const plantillas = [
    { id: 1, iva: '19' },
    { id: 2, iva: '5' },
    { id: 3, iva: '0' },
    { id: 4, iva: '0' },
  ];
  it('una sola con ese IVA: esa; varias o ninguna: null', () => {
    expect(plantillaPorIva(plantillas, '19.000')).toBe(1);
    expect(plantillaPorIva(plantillas, '0')).toBeNull();
    expect(plantillaPorIva(plantillas, '8')).toBeNull();
    expect(plantillaPorIva(plantillas, null)).toBeNull();
  });
});
