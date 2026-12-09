import { aFilaOrdenCreada, ORDENABLES_ORDENES_CREADAS } from './compras-sugeridas-api';

describe('Órdenes creadas desde Compras sugeridas', () => {
  it('la fila trae los textos de período, estado y facturada, y el total numérico', () => {
    const f = aFilaOrdenCreada({
      id: 1,
      fecha: '2026-12-08 10:00:00',
      usuario: 'ana',
      proveedor: 'Granos SA',
      idOrden: 9,
      ref: 'PO2612-0001',
      almacen: 'Sede',
      periodo: '15d',
      productos: 4,
      total: '125000.50',
      estado: 'recibida_parcial',
      facturada: false,
    });
    expect(f).toMatchObject({
      totalN: 125000.5,
      periodoTexto: 'Quincenal',
      estadoTexto: 'Recibida parcialmente',
      facturadaTexto: 'No',
    });
  });

  it('ordena por las columnas que la API acepta (no por id ni por la orden)', () => {
    expect(ORDENABLES_ORDENES_CREADAS).not.toContain('id' as never);
    expect(ORDENABLES_ORDENES_CREADAS).toContain('estado');
  });
});
