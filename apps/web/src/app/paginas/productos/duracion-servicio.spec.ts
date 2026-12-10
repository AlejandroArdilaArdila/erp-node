import { partirDuracion, unirDuracion } from './duracion-servicio';

describe('duración del servicio (formato del ERP clásico)', () => {
  it('parte el valor guardado en número y unidad', () => {
    expect(partirDuracion('8h')).toEqual({ valor: '8', unidad: 'h' });
    expect(partirDuracion('30mn')).toEqual({ valor: '30', unidad: 'mn' });
    expect(partirDuracion('45i')).toEqual({ valor: '45', unidad: 'mn' });
    expect(partirDuracion('2min')).toEqual({ valor: '2', unidad: 'mn' });
    expect(partirDuracion(null)).toEqual({ valor: '', unidad: 'h' });
    expect(partirDuracion(undefined)).toEqual({ valor: '', unidad: 'h' });
  });

  it('une número y unidad; sin número no hay duración', () => {
    expect(unirDuracion('8', 'h')).toBe('8h');
    expect(unirDuracion(' 2 ', 'd')).toBe('2d');
    expect(unirDuracion('', 'h')).toBeNull();
    expect(unirDuracion('  ', 'mn')).toBeNull();
  });
});
