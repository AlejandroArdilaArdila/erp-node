import { Decimal } from '@erp/shared';
import {
  DeduccionesProgramadasService,
  periodosDeNomina,
} from './deducciones-programadas.service.js';

function crear(fila: unknown = null, tipo?: string) {
  const repo = {
    deduccion: vi.fn().mockResolvedValue(fila),
    crear: vi.fn().mockResolvedValue(9),
    reactivar: vi.fn(),
    cuota: vi.fn(),
    quitarCuotas: vi.fn(),
    anular: vi.fn(),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map(tipo === undefined ? [] : [['TIPO_NOMINA', tipo]])),
  };
  return { s: new DeduccionesProgramadasService(repo as never, constantes as never), repo };
}

describe('periodosDeNomina', () => {
  it('mensual, quincenal y semanal desde el período que contiene la fecha', () => {
    expect(periodosDeNomina(3, '2026-12-20', 2)).toEqual([
      { inicio: '2026-12-01', fin: '2026-12-31' },
      { inicio: '2027-01-01', fin: '2027-01-31' },
    ]);
    expect(periodosDeNomina(2, '2027-02-20', 3)).toEqual([
      { inicio: '2027-02-16', fin: '2027-02-28' },
      { inicio: '2027-03-01', fin: '2027-03-15' },
      { inicio: '2027-03-16', fin: '2027-03-31' },
    ]);
    // 2026-12-10 es jueves: la semana va del lunes 7 al domingo 13.
    expect(periodosDeNomina(1, '2026-12-10', 2)).toEqual([
      { inicio: '2026-12-07', fin: '2026-12-13' },
      { inicio: '2026-12-14', fin: '2026-12-20' },
    ]);
  });
});

describe('DeduccionesProgramadasService', () => {
  it('sin TIPO_NOMINA toma mensual, como la liquidación (corrige el quincenal de viáticos)', async () => {
    expect(await crear().s.tipoNomina()).toBe(3);
    expect(await crear(null, '2').s.tipoNomina()).toBe(2);
  });

  it('reparte en cuotas iguales en pesos y la última se lleva el resto', async () => {
    const { s, repo } = crear();
    const id = await s.programar({} as never, {
      idExistente: null,
      etiqueta: 'Saldo viático VT1 (3 cuotas)',
      cuenta: '13659501',
      idUsuario: 7,
      total: Decimal.desdeTexto('100000'),
      periodos: periodosDeNomina(3, '2026-12-01', 3),
      ahora: '2026-12-10 08:00:00',
    });
    expect(id).toBe(9);
    expect(repo.crear).toHaveBeenCalledWith(
      {},
      { etiqueta: 'Saldo viático VT1 (3 cuotas)', valor: '33333', cuenta: '13659501' },
    );
    const valores = repo.cuota.mock.calls.map((c) => (c[1] as { valor: string }).valor);
    expect(valores).toEqual(['33333', '33333', '33334']);
  });

  it('reutiliza la deducción existente', async () => {
    const { s, repo } = crear();
    await s.programar({} as never, {
      idExistente: 4,
      etiqueta: 'Saldo viático VT1',
      cuenta: '1',
      idUsuario: 7,
      total: Decimal.desdeTexto('5000'),
      periodos: periodosDeNomina(3, '2026-12-01', 1),
      ahora: '2026-12-10 08:00:00',
    });
    expect(repo.crear).not.toHaveBeenCalled();
    expect(repo.reactivar).toHaveBeenCalledWith({}, 4, {
      etiqueta: 'Saldo viático VT1',
      valor: '5000',
    });
  });

  it('estado: aplicado, programado y lo que falta descontar según las nóminas', async () => {
    const { s } = crear({
      activa: true,
      nominas: [
        { validada: true, valor: '20000', inicio: '2026-11-01', fin: '2026-11-30' },
        { validada: false, valor: '30000', inicio: '2026-12-01', fin: '2026-12-31' },
      ],
      cuotas: [
        { id: 1, desde: '2026-11-01', hasta: '2026-11-30', valor: '20000' },
        { id: 2, desde: '2026-12-01', hasta: '2026-12-31', valor: '30000' },
        { id: 3, desde: '2027-01-01', hasta: '2027-01-31', valor: '30000' },
      ],
    });
    const e = (await s.estado({} as never, 4))!;
    expect(e.aplicado.toString()).toBe('20000');
    expect(e.programado.toString()).toBe('30000');
    expect(e.porDescontar.toString()).toBe('60000');
    expect(e.cuotas.map((q) => q.estado)).toEqual(['aplicada', 'en_borrador', 'pendiente']);
  });
});
