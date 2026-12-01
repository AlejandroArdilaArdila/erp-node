import { ResumenClienteService } from './resumen-cliente.service.js';

describe('ResumenClienteService', () => {
  it('saldo pendiente y vencido en decimal exacto; sin saldo positivo no cuenta', async () => {
    const vacio = { cantidad: 0, ultimos: [] };
    const servicio = new ResumenClienteService(
      {
        descuentosDisponibles: async () => '10000.00',
        cotizaciones: async () => ({ ...vacio, totalAbiertas: '0.00' }),
        pedidos: async () => ({ ...vacio, totalEnCurso: '0.00', porFacturar: 0 }),
        facturas: async () => vacio,
      } as never,
      {
        noPagadasDe: async () => [
          // vencida: 0,1 + 0,2 exacto
          { total: '100.30', pagos: '0.1', notasCredito: '0.1', fechaLimite: '2026-11-01' },
          // al día
          { total: '50', pagos: '0', notasCredito: '0', fechaLimite: '2026-12-31' },
          // pagada de más: no resta
          { total: '10', pagos: '20', notasCredito: '0', fechaLimite: '2026-01-01' },
        ],
      } as never,
      { ahora: () => new Date(2026, 11, 1, 11, 0, 0) },
    );
    const r = await servicio.resumen(10, 1);
    expect(r).toMatchObject({
      saldoPendiente: '150.10',
      saldoVencido: '100.10',
      descuentosDisponibles: '10000.00',
    });
  });
});
