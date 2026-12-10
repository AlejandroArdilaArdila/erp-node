import {
  textoEstadoPuesto,
  textoTarifa,
  textoTipoPuesto,
  usaMaquinas,
  usaPersonas,
} from './textos-puesto-trabajo';

describe('textos de puestos de trabajo', () => {
  it('tipo y estado', () => {
    expect(textoTipoPuesto('HUMAN')).toBe('Humano');
    expect(textoTipoPuesto('BOTH')).toBe('Humano y máquina');
    expect(textoTipoPuesto('')).toBe('—');
    expect(textoTipoPuesto('X')).toBe('Tipo X');
    expect(textoEstadoPuesto(1)).toBe('Activo');
    expect(textoEstadoPuesto(0)).toBe('Inactivo');
  });

  it('campos según el tipo, como la ficha del ERP clásico', () => {
    expect([usaPersonas('MACHINE'), usaMaquinas('MACHINE')]).toEqual([false, true]);
    expect([usaPersonas('HUMAN'), usaMaquinas('HUMAN')]).toEqual([true, false]);
    expect([usaPersonas('BOTH'), usaMaquinas('BOTH')]).toEqual([true, true]);
  });

  it('tarifa en pesos sin perder decimales', () => {
    expect(textoTarifa(null)).toBe('');
    expect(textoTarifa('12500.5')).toMatch(/^12\.500,50$/);
    expect(textoTarifa('0.125')).toBe('0,125');
  });
});
