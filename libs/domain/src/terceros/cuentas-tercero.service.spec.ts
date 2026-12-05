import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { CuentaTercero } from './cuentas-tercero.repositorio.js';
import { CuentasTerceroService, enmascarar } from './cuentas-tercero.service.js';

const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const arg = (fn: { mock: { calls: unknown[][] } }, i: number, llamada = 0): unknown =>
  fn.mock.calls[llamada]?.[i];
const cuenta = (o: Partial<CuentaTercero>): CuentaTercero => ({
  id: 1,
  etiqueta: 'Pagos',
  banco: 'Bancolombia',
  numero: '12345678901',
  titular: null,
  idBancoAch: 7,
  tipoCuenta: 'S',
  iban: null,
  bic: null,
  principal: true,
  creada: null,
  ...o,
});

function crear(o: { cuentas?: CuentaTercero[]; usos?: number } = {}) {
  let cuentas = o.cuentas ?? [];
  const repo = {
    ejecutorLectura: () => 'DB',
    deTercero: vi.fn(async () => cuentas),
    bloquearTercero: vi.fn(),
    crear: vi.fn(async () => 9),
    actualizar: vi.fn(),
    guardarExtras: vi.fn(),
    marcarPrincipal: vi.fn(),
    eliminar: vi.fn(async (_tx: unknown, id: number) => {
      cuentas = cuentas.filter((c) => c.id !== id);
    }),
    usos: vi.fn(async () => o.usos ?? 0),
    bancosAch: vi.fn(async () => [{ id: 7, codigo: '1007', texto: 'BANCOLOMBIA' }]),
  };
  const terceros = {
    ejecutorLectura: () => 'DB',
    ficha: vi.fn(async (_e: unknown, id: number) => (id === 404 ? null : { id })),
    registrarCambios: vi.fn(),
  };
  const servicio = new CuentasTerceroService(
    repo as never,
    terceros as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, repo, terceros };
}

describe('CuentasTerceroService', () => {
  it('la primera cuenta queda principal (corrige integros: los lotes ACH salían sin cuenta)', async () => {
    const { servicio, repo, terceros } = crear();
    await servicio.crear(actor, 10, {
      etiqueta: 'Pagos',
      numero: '123-4567 8901',
      idBancoAch: 7,
    });
    expect(arg(repo.crear, 2)).toMatchObject({
      numero: '12345678901',
      banco: 'BANCOLOMBIA',
      tipoCuenta: 'S',
    });
    expect(arg(repo.crear, 3)).toBe(true);
    // La auditoría nunca guarda el número completo.
    expect(JSON.stringify(arg(terceros.registrarCambios, 1))).not.toContain('12345678901');
    expect(arg(terceros.registrarCambios, 1)).toMatchObject({
      card: '/societe/paymentmodes.php',
      cambios: [{ despues: '****8901 (principal)' }],
    });
  });

  it('la segunda no es principal hasta que se marque', async () => {
    const { servicio, repo } = crear({ cuentas: [cuenta({})] });
    await servicio.crear(actor, 10, { etiqueta: 'Otra', numero: '99998888' });
    expect(arg(repo.crear, 3)).toBe(false);
    await expect(servicio.marcarPrincipal(actor, 10, 55)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('eliminar la principal pasa la marca a la siguiente', async () => {
    const { servicio, repo } = crear({
      cuentas: [cuenta({}), cuenta({ id: 2, principal: false, etiqueta: 'Otra' })],
    });
    await servicio.eliminar(actor, 10, 1);
    expect(repo.marcarPrincipal).toHaveBeenCalledWith('TX', 2, 10);
  });

  it('no elimina una cuenta usada en facturas recurrentes u órdenes de débito', async () => {
    const { servicio, repo } = crear({ cuentas: [cuenta({})], usos: 1 });
    await expect(servicio.eliminar(actor, 10, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.eliminar).not.toHaveBeenCalled();
  });

  it('valida etiqueta, número, tipo y banco ACH en el servidor', async () => {
    const { servicio } = crear();
    for (const malo of [
      { etiqueta: '', numero: '12345678' },
      { etiqueta: 'x', numero: '12' },
      { etiqueta: 'x', numero: '12345678', tipoCuenta: 'X' },
      { etiqueta: 'x', numero: '12345678', idBancoAch: 99 },
    ]) {
      await expect(servicio.crear(actor, 10, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      servicio.crear(actor, 404, { etiqueta: 'x', numero: '12345678' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('enmascarar deja solo los últimos 4', () => {
    expect(enmascarar('12345678901')).toBe('****8901');
  });
});
