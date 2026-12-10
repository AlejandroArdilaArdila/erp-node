import type { AvisoCosto, LineaListaMateriales } from './fabricacion-api';
import {
  textoAviso,
  textoCalculo,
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
});
