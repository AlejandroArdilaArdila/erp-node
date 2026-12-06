import { EfectosValidacionCompraService } from './efectos-validacion-compra.service.js';

describe('EfectosValidacionCompraService', () => {
  it('corrige integros: la nota crédito no entra a EWM ni toca precios de proveedor ni costos', async () => {
    const repositorio = new Proxy(
      {},
      {
        get: () => {
          throw new Error('la nota crédito no debe leer ni escribir nada');
        },
      },
    );
    const servicio = new EfectosValidacionCompraService(repositorio as never);
    await expect(
      servicio.aplicar(
        'TX' as never,
        { id: 90, idProveedor: 136, tipo: 2, tasaMoneda: '1' },
        [{ idProducto: 40 }] as never,
        {
          idUsuario: 1,
          entidad: 1,
          ahora: '2026-12-06 10:00:00',
          tipoMargen: 'utilidad',
          ewm: true,
          precios: true,
        },
      ),
    ).resolves.toBeUndefined();
  });
});
