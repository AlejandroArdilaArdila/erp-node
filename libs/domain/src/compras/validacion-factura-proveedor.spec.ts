import { describe, expect, it } from 'vitest';
import {
  costoUnitarioCompra,
  costoVario,
  descuentoPorcentaje,
  factoresObsequio,
  type LineaCosto,
  margenPrecios,
  precioCompra,
} from './costo-compra.js';
import type { TerceroValidar } from './facturas-proveedor-validacion.repositorio.js';
import {
  aammFactura,
  errorFlete,
  esProvisional,
  esRefCopia,
  prefijoCactus,
  revisarTercero,
} from './validacion-factura-proveedor.js';

const linea = (p: Partial<LineaCosto>): LineaCosto => ({
  id: 1,
  idProducto: 10,
  tipo: 0,
  cantidad: 1,
  precio: 1000,
  precioMoneda: 1000,
  descuento: 0,
  iva: 0,
  esRegalo: false,
  fleteLinea: 0,
  descuentoFijo: 0,
  ...p,
});

const tercero = (p: Partial<TerceroValidar> = {}): TerceroValidar => ({
  identificacion: '900123456',
  tipoIdentificacion: 'NIT',
  clasificacion: '2',
  pais: 70,
  ciudad: '169',
  ciudadExtranjera: null,
  ciiu: '1011',
  reteIva: '3',
  ...p,
});

describe('numeración cactus', () => {
  it('prefijo por tipo y aamm de la fecha de la factura', () => {
    expect(prefijoCactus(0)).toBe('SI');
    expect(prefijoCactus(2)).toBe('SA');
    expect(prefijoCactus(3)).toBe('SD');
    expect(aammFactura('2026-11-20')).toBe('2611');
  });

  it('solo la ref provisional se numera', () => {
    expect(esProvisional('(PROV82)')).toBe(true);
    expect(esProvisional('PROV82')).toBe(true);
    expect(esProvisional('')).toBe(true);
    expect(esProvisional('SI2611-0041')).toBe(false);
  });

  it('la ref del proveedor no puede quedar como copia', () => {
    expect(esRefCopia('Copia de FV-100')).toBe(true);
    expect(esRefCopia('FV-100')).toBe(false);
    expect(esRefCopia(null)).toBe(false);
  });
});

describe('revisarTercero (validInfoTercero)', () => {
  it('completo: sin error ni avisos', () => {
    expect(revisarTercero(tercero(), 1, 70)).toEqual({ error: null, avisos: [] });
  });

  it('sin identificación ni tipo: un error con ambos', () => {
    const r = revisarTercero(tercero({ identificacion: '', tipoIdentificacion: '-1' }), 1, 70);
    expect(r.error).toBe(
      'Error de configuración del tercero: No tiene un tipo de identificación asignado. No tiene un número de identificación (NIT/Cédula) asignado.',
    );
  });

  it('extranjero: pide la ciudad extranjera, no la de Colombia', () => {
    expect(revisarTercero(tercero({ pais: 4, ciudad: null }), 1, 70).error).toContain(
      'ciudad extranjera',
    );
    expect(
      revisarTercero(tercero({ pais: 4, ciudad: null, ciudadExtranjera: 'Quito' }), 1, 70).error,
    ).toBeNull();
    expect(revisarTercero(tercero({ ciudad: '-1' }), 1, 70).error).toContain('una ciudad');
  });

  it('sin CIIU ni reteIVA: solo avisos', () => {
    const r = revisarTercero(tercero({ ciiu: '-1', reteIva: '0' }), 1, 70);
    expect(r.error).toBeNull();
    expect(r.avisos).toHaveLength(2);
  });

  it('tercero inexistente', () => {
    expect(revisarTercero(null, 7, 70).error).toBe(
      'Error: No se pudo encontrar al tercero (ID: 7).',
    );
  });
});

describe('errorFlete', () => {
  it('sin flete en la cabecera no revisa', () => {
    expect(errorFlete(0, [100])).toBeNull();
  });

  it('repartido completo (a 2 decimales) pasa', () => {
    expect(errorFlete(30000, [29999.996])).toBeNull();
    // PHP: round(30000 - 29999.995, 2) = 0.01.
    expect(errorFlete(30000, [29999.995])).toContain('$ 0,01');
    expect(errorFlete(30000, [10000, 20000])).toBeNull();
  });

  it('falta o sobra', () => {
    expect(errorFlete(5000, [])).toBe(
      'Distribución de flete incompleta: falta distribuir $ 5.000 de $ 5.000 del flete total.',
    );
    expect(errorFlete(5000, [6000.5])).toBe(
      'Distribución de flete excede el total: se excede en $ 1.000,5. El flete total de la factura es $ 5.000.',
    );
  });
});

describe('costo de compra (vectores del PHP real)', () => {
  it('costoUnitarioCompra: descuento % y flete por unidad', () => {
    expect(costoUnitarioCompra(5256, 0, 0, 10)).toBe(5256);
    expect(costoUnitarioCompra(8403.36134454, 10, 30000, 300)).toBeCloseTo(7663.025210086001, 9);
    expect(costoUnitarioCompra(12345.67, 12.5, 1000, 3)).toBeCloseTo(11135.794583333334, 9);
  });

  it('costoVario: compara redondeado a pesos; sin compra anterior, varió', () => {
    expect(costoVario(5256.4, 5256)).toBe(false);
    expect(costoVario(5256.5, 5256)).toBe(true);
    expect(costoVario(5256, null)).toBe(true);
  });

  it('factoresObsequio: pagadas ÷ (pagadas + obsequio) por producto', () => {
    const f = factoresObsequio([
      linea({ cantidad: 10 }),
      linea({ id: 2, cantidad: 2, descuento: 100 }),
      linea({ id: 3, idProducto: 20, cantidad: 5 }),
      linea({ id: 4, idProducto: 30, tipo: 1, cantidad: 1, esRegalo: true }),
    ]);
    expect(f.get(10)).toBeCloseTo(0.8333333333, 9);
    expect(f.has(20)).toBe(false);
    expect(f.has(30)).toBe(false);
  });

  it('precioCompra: total y unitario a 5 decimales', () => {
    expect(precioCompra(4380 * 10, 10)).toEqual({ precio: 43800, unitario: 4380 });
    expect(precioCompra(2551008.40336, 300).unitario).toBe(8503.36134);
  });

  it('descuentoPorcentaje: el monto fijo pasa a % del precio', () => {
    expect(descuentoPorcentaje(linea({ descuentoFijo: 500 }), 1, 4380)).toBe(11.415525);
    expect(descuentoPorcentaje(linea({ descuento: 7 }), 1, 4380)).toBe(7);
  });

  it('margenPrecios: rentabilidad o utilidad, a 2 decimales', () => {
    expect(margenPrecios(6950, 5256, 'rentabilidad')).toBe(24.37);
    expect(margenPrecios(6950, 5256, 'utilidad')).toBe(32.23);
    expect(margenPrecios(6200, 8503.36134, 'rentabilidad')).toBe(-37.15);
    expect(margenPrecios(0, 5256, 'utilidad')).toBe(0);
  });
});
