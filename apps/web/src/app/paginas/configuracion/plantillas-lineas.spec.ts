import { describe, expect, it } from 'vitest';
import type { LineaPlantilla } from './plantillas-api';
import { filtrarLineas } from './plantillas-lineas';

const l = (id: number, tipo: number, cuenta: string, nombre: string): LineaPlantilla => ({
  id,
  idTipoDocumento: tipo,
  tipoDocumento: tipo === 1 ? 'Factura de compra' : 'Factura de venta',
  idTipoContribuyente: 2,
  tipoContribuyente: 'Responsable IVA',
  cuenta,
  nombreCuenta: nombre,
  naturaleza: 'D',
  idGrupoOverride: null,
  grupo: 'Normal',
  idFormaPago: null,
  formaPago: null,
});

describe('filtrarLineas', () => {
  const lineas = [l(1, 1, '14350101', 'MERCANCÍAS'), l(2, 2, '41350501', 'VENTAS')];

  it('filtra por texto en cuenta o nombre sin importar mayúsculas', () => {
    expect(filtrarLineas(lineas, 'ventas', '').map((x) => x.id)).toEqual([2]);
    expect(filtrarLineas(lineas, '1435', '').map((x) => x.id)).toEqual([1]);
  });

  it('filtra por tipo de documento y combina con el texto', () => {
    expect(filtrarLineas(lineas, '', '1').map((x) => x.id)).toEqual([1]);
    expect(filtrarLineas(lineas, 'ventas', '1')).toEqual([]);
    expect(filtrarLineas(lineas, '  ', '')).toHaveLength(2);
  });
});
