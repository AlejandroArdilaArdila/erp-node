import type { AvisoCosto, LineaListaMateriales } from './fabricacion-api';
import {
  cantidadValida,
  decimalLimpio,
  eficienciaValida,
  horasMinutos,
  segundosDe,
  textoAviso,
  textoCalculo,
  textoDuracion,
  textoEstado,
  textoProducto,
  textoTipo,
} from './textos-lista-materiales';

describe('textos de listas de materiales', () => {
  it('estado y tipo', () => {
    expect(textoEstado(0)).toBe('Borrador');
    expect(textoEstado(1)).toBe('Validada');
    expect(textoEstado(9)).toBe('Cancelada');
    expect(textoEstado(5)).toBe('Estado 5');
    expect(textoTipo(1)).toBe('Desmontaje');
  });

  it('producto que ya no existe', () => {
    expect(textoProducto(null, null, 20)).toBe('Producto no encontrado (#20)');
    expect(textoProducto('001461', 'Gaseosa', 3)).toBe('001461 · Gaseosa');
    expect(textoProducto('001461', null, 3)).toBe('001461');
    expect(textoProducto(null, null, null)).toBe('');
  });

  it('avisos y cálculo sin la palabra del sistema anterior', () => {
    expect(textoAviso('sinUnidad')).toContain('horas');
    const l = { calculo: 'puesto' } as LineaListaMateriales;
    expect(textoCalculo(l)).toContain('tarifa del puesto');
    const avisos: AvisoCosto[] = [
      'productoNoEncontrado',
      'sublistaNoEncontrada',
      'sublistaCiclica',
      'sinUnidad',
      'unidadNoEsDeTiempo',
      'puestoNoEncontrado',
      'eficienciaCero',
    ];
    for (const a of avisos) expect(textoAviso(a).toLowerCase()).not.toContain('dolibarr');
  });

  it('cantidad y eficiencia del formulario', () => {
    expect(cantidadValida('2,5')).toBe(true);
    expect(cantidadValida('0.00000001')).toBe(true);
    expect(cantidadValida('0')).toBe(false);
    expect(cantidadValida('-1')).toBe(false);
    expect(cantidadValida('1.123456789')).toBe(false);
    expect(cantidadValida('')).toBe(false);
    expect(eficienciaValida('0,8')).toBe(true);
    expect(eficienciaValida('1')).toBe(true);
    expect(eficienciaValida('1.01')).toBe(false);
    expect(eficienciaValida('0')).toBe(false);
  });

  it('duración en horas y minutos', () => {
    expect(horasMinutos(9000)).toEqual({ horas: '2', minutos: '30' });
    expect(horasMinutos(null)).toEqual({ horas: '', minutos: '' });
    expect(segundosDe('2', '30')).toBe(9000);
    expect(segundosDe('', '')).toBeNull();
    expect(segundosDe('', '45')).toBe(2700);
    expect(segundosDe('x', '')).toBeNaN();
    expect(textoDuracion(9000)).toBe('2 h 30 min');
    expect(textoDuracion(3600)).toBe('1 h');
    expect(textoDuracion(0)).toBe('0 min');
    expect(textoDuracion(null)).toBe('');
  });

  it('decimal sin ceros de sobra', () => {
    expect(decimalLimpio('2.00000000')).toBe('2');
    expect(decimalLimpio('0.50000000')).toBe('0.5');
    expect(decimalLimpio('10')).toBe('10');
  });
});
