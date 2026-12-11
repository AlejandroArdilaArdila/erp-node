import {
  aFechaHoraLocal,
  deFechaHoraLocal,
  esCantidadCero,
  ESTADOS_ORDEN,
  problemaFilaProduccion,
  textoAvance,
  textoEstadoOrden,
} from './textos-orden-fabricacion';

describe('textos de la orden de fabricación', () => {
  it('estados del ERP clásico', () => {
    expect(ESTADOS_ORDEN.map((e) => e.valor)).toEqual(['0', '1', '2', '3', '9']);
    expect(textoEstadoOrden(2)).toBe('En curso');
    expect(textoEstadoOrden(3)).toBe('Producida');
    expect(textoEstadoOrden(7)).toBe('Estado 7');
  });

  it('fechas entre el servidor y el input datetime-local', () => {
    expect(aFechaHoraLocal('2026-12-15 08:30:00')).toBe('2026-12-15T08:30');
    expect(aFechaHoraLocal(null)).toBe('');
    expect(deFechaHoraLocal('2026-12-15T08:30')).toBe('2026-12-15 08:30');
    expect(deFechaHoraLocal('  ')).toBeNull();
  });

  it('avance de la línea', () => {
    expect(textoAvance({ hecho: '5', cantidad: '20' })).toBe('5 de 20');
    expect(textoAvance({ hecho: '0', cantidad: '0.41667' })).toBe('0 de 0,41667');
  });

  it('consumir y producir: cantidades en 0, bodega obligatoria y producción no negativa', () => {
    expect(esCantidadCero('')).toBe(true);
    expect(esCantidadCero('0,000')).toBe(true);
    expect(esCantidadCero('0.5')).toBe(false);
    const fila = { cantidad: '2', idBodega: 6, sinStock: false, aProducir: false };
    expect(problemaFilaProduccion(fila)).toBeNull();
    expect(problemaFilaProduccion({ ...fila, cantidad: '0' , idBodega: null })).toBeNull();
    expect(problemaFilaProduccion({ ...fila, idBodega: null })).toBe('Elija la bodega');
    expect(problemaFilaProduccion({ ...fila, idBodega: null, sinStock: true })).toBeNull();
    expect(problemaFilaProduccion({ ...fila, cantidad: '-1' })).toBeNull();
    expect(problemaFilaProduccion({ ...fila, cantidad: '-1', aProducir: true })).toMatch(
      /no puede ser negativa/,
    );
    expect(problemaFilaProduccion({ ...fila, cantidad: '1,2,3' })).toMatch(/Cantidad/);
    expect(problemaFilaProduccion({ ...fila, aProducir: true, costo: '-5' })).toMatch(/Costo/);
  });
});
