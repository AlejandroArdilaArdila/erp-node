import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import { correrMes, diasDespues, esMes, limitesMes, TardiosService } from './tardios.service.js';

const actor = { id: 7, login: 'conta', admin: false, entity: 1 } as UsuarioAutenticado;

function crear(
  porMes: Record<string, Record<string, number>> = {},
  constantes: Record<string, string> = {},
) {
  const repo = {
    tardiosPorTipo: vi.fn(
      async (_e: number, desde: string) => new Map(Object.entries(porMes[desde.slice(0, 7)] ?? {})),
    ),
    tardiosDetalle: vi.fn().mockResolvedValue([
      {
        docType: 'supplier_invoice',
        ref: 'FC-9',
        fecha: '2026-10-31',
        registrado: '2026-11-03 08:00:00',
      },
      { docType: 'raro', ref: 'X', fecha: '2026-10-02', registrado: '2026-11-01 00:00:00' },
    ]),
  };
  const bloqueos = { registrar: vi.fn() };
  const guardadas: Record<string, string> = {};
  const cons = {
    valores: vi.fn(async (nombres: string[]) => {
      const m = new Map<string, string>();
      for (const n of nombres) if (constantes[n] !== undefined) m.set(n, constantes[n]);
      return m;
    }),
    guardar: vi.fn(async (_tx: unknown, k: string, v: string) => {
      guardadas[k] = v;
    }),
  };
  const reloj = new Reloj();
  vi.spyOn(reloj, 'ahora').mockReturnValue(new Date(2026, 11, 4, 10, 0, 0));
  const servicio = new TardiosService(
    repo as never,
    bloqueos as never,
    cons as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
    reloj,
  );
  return { servicio, repo, bloqueos, guardadas };
}

describe('fechas de los tardíos', () => {
  it('Corrige integros: el mes anterior sale de la fecha local, no de UTC', () => {
    const { servicio } = crear();
    const reloj = new Reloj();
    // 31/12 a las 8 p. m. en Colombia ya es 1 de enero en UTC
    vi.spyOn(reloj, 'ahora').mockReturnValue(new Date('2027-01-01T01:00:00Z'));
    Object.assign(servicio, { reloj });
    expect(servicio.mesAnterior()).toBe('2026-11');
  });

  it('meses', () => {
    expect([esMes('2026-11'), esMes('2026-13'), esMes('2026-1'), esMes('x')]).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(limitesMes('2024-02')).toEqual({ desde: '2024-02-01', hasta: '2024-02-29' });
    expect([correrMes('2026-01', -1), correrMes('2026-12', 1), correrMes('2026-03', -14)]).toEqual([
      '2025-12',
      '2027-01',
      '2025-01',
    ]);
  });

  it('días después del fin del mes (como integrosTardiosDetalle)', () => {
    expect(diasDespues('2026-11-01 00:00:00', '2026-10-31')).toBe(1);
    expect(diasDespues('2026-11-01 23:59:59', '2026-10-31')).toBe(2);
    expect(diasDespues('2026-11-02 00:00:00', '2026-10-31')).toBe(2);
    expect(diasDespues('2026-11-08 10:00:00', '2026-10-31')).toBe(8);
  });
});

describe('TardiosService', () => {
  it('resumen: historial de los 3 meses anteriores, promedio, sugerido y umbral', async () => {
    const { servicio } = crear(
      {
        '2026-08': { customer_invoice: 1, supplier_invoice: 4 },
        '2026-09': { credit_note_customer: 2, supplier_invoice: 1 },
        '2026-10': { supplier_invoice: 2, nomina: 9, raro: 50 },
        '2026-11': { customer_invoice: 7, supplier_invoice: 3 },
      },
      {
        INTEGROS_BLOQUEO_TARDIOS_UMBRAL: '{"compras":4,"nomina":"x","ajustes":-1}',
        INTEGROS_BLOQUEO_TARDIOS_RESPONSABLES: '{"ventas":[3,"5",0]}',
      },
    );
    const r = await servicio.resumen();
    expect(r.meses).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(r.mesActual).toBe('2026-11');
    const ventas = r.areas.find((a) => a.clave === 'ventas');
    expect(ventas).toEqual({
      clave: 'ventas',
      etiqueta: 'Ventas',
      historial: [1, 2, 0],
      promedio: 1,
      sugerido: 2,
      umbral: 2,
      umbralConfigurado: false,
      actual: 7,
      responsables: [3, 5],
    });
    const compras = r.areas.find((a) => a.clave === 'compras');
    expect([compras?.promedio, compras?.sugerido, compras?.umbral, compras?.actual]).toEqual([
      2.3, 5, 4, 3,
    ]);
    expect(r.areas.find((a) => a.clave === 'nomina')?.umbralConfigurado).toBe(false);
    expect(r.areas.find((a) => a.clave === 'ajustes')?.umbralConfigurado).toBe(false);
    expect((await servicio.excedidos('2026-11')).map((a) => a.clave)).toEqual(['ventas']);
  });

  it('detalle: área, tipo legible y días después; mes inválido = nada', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.detalle('2026-10', 'compras')).toEqual([
      {
        area: 'Compras',
        tipo: 'Factura de compra',
        ref: 'FC-9',
        fecha: '2026-10-31',
        registrado: '2026-11-03 08:00:00',
        diasDespues: 3,
      },
      {
        area: '',
        tipo: 'Documento',
        ref: 'X',
        fecha: '2026-10-02',
        registrado: '2026-11-01 00:00:00',
        diasDespues: 1,
      },
    ]);
    expect(repo.tardiosDetalle).toHaveBeenCalledWith(
      1,
      '2026-10-01',
      '2026-10-31',
      '2026-11-01',
      ['supplier_invoice', 'credit_note_supplier'],
      500,
    );
    await servicio.detalle('2026-10', 'otra');
    expect(repo.tardiosDetalle.mock.calls[1]?.[4]).toBeNull();
    expect(await servicio.detalle('2026-1', null)).toEqual([]);
  });

  it('guardar: umbral vacío = sugerido, "[]" sin umbrales y anota en la bitácora', async () => {
    const { servicio, guardadas, bloqueos } = crear();
    await servicio.guardar(actor, {
      umbrales: { ventas: '', compras: null },
      responsables: { ventas: [3, '3', 'x', -1], nomina: 'no' },
    });
    expect(guardadas).toEqual({
      INTEGROS_BLOQUEO_TARDIOS_UMBRAL: '[]',
      INTEGROS_BLOQUEO_TARDIOS_RESPONSABLES:
        '{"ventas":[3],"compras":[],"tesoreria":[],"nomina":[],"ajustes":[]}',
    });
    expect(bloqueos.registrar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ accion: 'config_tardios', detalle: 'Umbrales: []', idUsuario: 7 }),
    );
    await servicio.guardar(actor, { umbrales: { compras: '4', nomina: 0 } });
    expect(guardadas.INTEGROS_BLOQUEO_TARDIOS_UMBRAL).toBe('{"compras":4,"nomina":0}');
  });

  it('guardar: rechaza un umbral que no es número (regresión: se guardaba 0)', async () => {
    const { servicio } = crear();
    for (const v of ['abc', -1, 100001, 2.5]) {
      await expect(servicio.guardar(actor, { umbrales: { tesoreria: v } })).rejects.toThrow(
        BadRequestException,
      );
    }
    await expect(servicio.guardar(actor, { umbrales: { tesoreria: 'abc' } })).rejects.toMatchObject(
      {
        response: {
          error: 'Revisa el umbral de Tesorería: debe ser un número de 0 en adelante.',
        },
      },
    );
  });
});
