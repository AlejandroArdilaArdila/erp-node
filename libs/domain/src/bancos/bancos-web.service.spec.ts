import { NotFoundException } from '@nestjs/common';
import { BancosWebService, descripcionMovimiento } from './bancos-web.service.js';

const actor = { id: 1, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

describe('BancosWebService', () => {
  it('traduce las claves de Dolibarr y deja el resto igual', () => {
    expect(descripcionMovimiento('(CustomerInvoicePayment)')).toBe('Pago de cliente');
    expect(descripcionMovimiento('(InitialBankBalance)')).toBe('Saldo inicial');
    expect(descripcionMovimiento('Consignación manual')).toBe('Consignación manual');
    expect(descripcionMovimiento(null)).toBeNull();
  });

  it('cuenta inexistente → 404; movimientos con límites y fechas válidas', async () => {
    const repo = {
      ficha: vi.fn(async (id: number) => (id === 9 ? { id: 9, ref: 'CAJA' } : null)),
      movimientos: vi.fn(async () => ({
        total: 1,
        movimientos: [{ id: 1, descripcion: '(SupplierInvoicePayment)', monto: '-5.00' }],
      })),
    };
    const s = new BancosWebService(repo as never, {} as never);
    await expect(s.ficha(actor, 3)).rejects.toBeInstanceOf(NotFoundException);
    const r = await s.movimientos(actor, 9, {
      desde: '-4',
      cantidad: '9999',
      fechaDesde: '2026-11-01',
      fechaHasta: 'mañana',
    });
    expect(repo.movimientos).toHaveBeenCalledWith(9, 0, 500, { desde: '2026-11-01', hasta: null });
    expect(r.movimientos[0]?.descripcion).toBe('Pago a proveedor');
  });
});
