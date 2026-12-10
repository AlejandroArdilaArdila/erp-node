import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PedidosEdicionService, prefijoMarbre } from './pedidos-edicion.service.js';

/** Texto `{ error }` de la excepción HTTP. */
const errorDe = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { getResponse: () => { error: string } }) => e.getResponse().error,
  );

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const vendedor = { ...admin, id: 7, admin: false };

function servicio(constantes: Record<string, string> = {}, bloqueado = {}) {
  const repositorio = {
    bloquear: vi.fn().mockResolvedValue({
      id: 5,
      ref: 'SO2612-0001',
      refCliente: null,
      estado: 1,
      facturado: false,
      idTercero: 2,
      totalConIva: '100',
      ...bloqueado,
    }),
    facturasVinculadas: vi.fn().mockResolvedValue(1),
    despachos: vi.fn().mockResolvedValue(0),
    anular: vi.fn(),
    borrar: vi.fn(),
  };
  const s = new PedidosEdicionService(
    repositorio as never,
    {} as never,
    { ficha: vi.fn().mockResolvedValue({ id: 5 }) } as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
    {
      valores: (nombres: string[]) =>
        Promise.resolve(
          new Map(nombres.filter((n) => n in constantes).map((n) => [n, constantes[n]])),
        ),
    } as never,
    {} as never,
    { ahora: () => new Date('2026-12-10T10:00:00') },
  );
  return { s, repositorio };
}

describe('prefijoMarbre', () => {
  it('SO desde Dolibarr 16 fuera de Francia; CO si no', () => {
    const cfg = (v: string, p: string) =>
      new Map([
        ['MAIN_VERSION_LAST_INSTALL', v],
        ['MAIN_INFO_SOCIETE_COUNTRY', p],
      ]);
    expect(prefijoMarbre(cfg('20.0.2', '70:CO:Colombia'))).toBe('SO');
    expect(prefijoMarbre(cfg('20.0.2', '1:FR:France'))).toBe('CO');
    expect(prefijoMarbre(cfg('15.0.3', '70:CO:Colombia'))).toBe('CO');
  });
});

describe('acciones de la ficha', () => {
  it('validado: volver a borrador, entregar, anular, clasificar facturado y facturar', async () => {
    const { s } = servicio({ MAIN_MODULE_FACTURE: '1' });
    const a = await s.acciones(
      admin,
      { estado: 1, facturado: false, totalConIva: '100', lineas: 2 },
      () => true,
    );
    expect(a).toEqual({
      validar: false,
      aBorrador: true,
      cerrar: true,
      anular: true,
      reabrir: false,
      facturado: true,
      noFacturado: false,
      eliminar: true,
      facturar: true,
      editar: true,
      lineas: false,
    });
  });

  it('sin el módulo de facturas o con WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER no se factura', async () => {
    const p = { estado: 1, facturado: false, totalConIva: '100', lineas: 2 };
    expect((await servicio().s.acciones(admin, p, () => true)).facturar).toBe(false);
    const { s } = servicio({
      MAIN_MODULE_FACTURE: '1',
      WORKFLOW_DISABLE_CREATE_INVOICE_FROM_ORDER: '1',
    });
    expect((await s.acciones(admin, p, () => true)).facturar).toBe(false);
  });

  it('borrador sin líneas no se valida; sin «Eliminar» no se elimina', async () => {
    const { s } = servicio();
    const a = await s.acciones(
      vendedor,
      { estado: 0, facturado: false, totalConIva: '0', lineas: 0 },
      (p) => p === 'commande.creer',
    );
    expect(a.validar).toBe(false);
    expect(a.eliminar).toBe(false);
  });

  it('entregado y facturado no se reabre con ORDER_DONT_REOPEN_BILLED', async () => {
    const { s } = servicio({ ORDER_DONT_REOPEN_BILLED: '1' });
    const a = await s.acciones(
      admin,
      { estado: 3, facturado: true, totalConIva: '100', lineas: 1 },
      () => true,
    );
    expect(a.reabrir).toBe(false);
    expect(a.noFacturado).toBe(true);
  });
});

describe('cambios de estado', () => {
  it('solo anula un pedido validado', async () => {
    const { s, repositorio } = servicio({}, { estado: 3 });
    await expect(s.anular(admin, 5, () => true)).rejects.toBeInstanceOf(ConflictException);
    expect(repositorio.anular).not.toHaveBeenCalled();
  });

  it('con stock al validar el pedido, anular sigue en Dolibarr', async () => {
    const { s, repositorio } = servicio({
      MAIN_MODULE_STOCK: '1',
      INTEGROS_STOCK_DECREASE_ON_ORDER: '1',
    });
    Object.assign(repositorio, { lineasConStock: vi.fn().mockResolvedValue(2) });
    expect(await errorDe(s.anular(admin, 5, () => true))).toMatch(/mueve stock/);
    expect(repositorio.anular).not.toHaveBeenCalled();
  });

  it('corrige integros: no elimina un pedido con facturas vinculadas', async () => {
    const { s, repositorio } = servicio();
    expect(await errorDe(s.borrar(admin, 5, () => true))).toMatch(/facturas vinculadas/);
    expect(repositorio.borrar).not.toHaveBeenCalled();
  });

  it('eliminar exige el permiso «Eliminar pedidos»', async () => {
    const { s } = servicio();
    await expect(s.borrar(vendedor, 5, (p) => p === 'commande.creer')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
