import { describe, expect, it, vi } from 'vitest';
import { observaciones } from './aperturas-web.reglas.js';
import type { AperturaWeb } from './aperturas-web.repositorio.js';
import { AperturasWebService } from './aperturas-web.service.js';

const apertura = (extra: Partial<AperturaWeb>): AperturaWeb => ({
  id: 1,
  idUsuario: 4,
  refLocal: '4-0001',
  idAlmacen: null,
  turno: null,
  base: '100000',
  fechaApertura: '2026-12-02 08:00:00',
  fechaCierre: '2026-12-02 18:00:00',
  dispositivoApertura: 'PC1',
  dispositivoCierre: 'PC1',
  estado: 2,
  contadoCajero: null,
  efectivoEntregado: null,
  observacion: null,
  cuadreCerrado: false,
  ...extra,
});

function servicio(o: {
  aperturas: AperturaWeb[];
  facturas?: Array<{
    idApertura: number;
    tipo: number;
    total: string;
    metodoPago: string | null;
    medioEditado?: boolean;
  }>;
  movimientos?: Array<{ idApertura: number; tipo: number; total: string }>;
  errores?: Array<{ idUsuario: number; fecha: string; cantidad: number }>;
}) {
  const repo = {
    aperturas: vi.fn(() => Promise.resolve(o.aperturas)),
    movimientos: vi.fn(() => Promise.resolve(o.movimientos ?? [])),
    erroresSincronizacion: vi.fn(() => Promise.resolve(o.errores ?? [])),
  };
  const facturas = {
    deAperturas: vi.fn(() =>
      Promise.resolve((o.facturas ?? []).map((f) => ({ medioEditado: false, ...f }))),
    ),
    todasLasCuentas: () =>
      Promise.resolve([
        { id: 1, nombre: 'Efectivo' },
        { id: 2, nombre: 'Bancolombia' },
      ]),
  };
  const directorio = {
    nombresPorIds: () =>
      Promise.resolve(new Map([[4, { id: 4, nombre: 'Ana', apellido: 'Ruiz' }]])),
  };
  const ubicaciones = {
    describir: () => Promise.resolve(() => ({ almacen: 'Principal', sucursal: null })),
  };
  const informes = { informe: vi.fn(() => Promise.resolve(null)) };
  const s = new AperturasWebService(
    repo as never,
    facturas as never,
    directorio as never,
    ubicaciones as never,
    informes as never,
    { ahora: () => new Date('2026-12-07T10:00:00') },
  );
  return { s, repo };
}

const pago = (...p: Array<[number, number]>) =>
  JSON.stringify(p.map(([idMetodo, valor]) => ({ idMetodo, valor })));

describe('AperturasWebService', () => {
  it('total de la caja: base + medios + entradas − salidas − notas, y la diferencia', async () => {
    const { s } = servicio({
      aperturas: [apertura({ contadoCajero: '250000.00' })],
      facturas: [
        { idApertura: 1, tipo: 0, total: '100000', metodoPago: pago([1, 60000], [2, 40000]) },
        { idApertura: 1, tipo: 0, total: '50000.50', metodoPago: pago([1, 50000.5]) },
        { idApertura: 1, tipo: 2, total: '-20000', metodoPago: null },
      ],
      movimientos: [
        { idApertura: 1, tipo: 1, total: '30000' },
        { idApertura: 1, tipo: 2, total: '5000' },
      ],
    });
    const r = await s.lista('2026-12-01', '2026-12-07');
    const x = r.sesiones[0];
    expect(x.medios).toEqual([
      { medio: 'Efectivo', valor: '110000.5' },
      { medio: 'Bancolombia', valor: '40000' },
    ]);
    expect(x.notasCredito).toBe('20000');
    expect(x.totalCaja).toBe('255000.5');
    expect(x.diferencia).toBe('-5000.5');
    expect(x.usuario).toBe('Ana Ruiz');
    expect(r.totalVentas).toBe('150000.5');
  });

  it('sin medios de pago usa el total de las facturas', async () => {
    const { s } = servicio({
      aperturas: [apertura({})],
      facturas: [{ idApertura: 1, tipo: 0, total: '70000', metodoPago: null }],
    });
    const x = (await s.lista('2026-12-01', '2026-12-07')).sesiones[0];
    expect(x.totalCaja).toBe('170000');
    expect(x.diferencia).toBeNull();
  });

  it('agrupa por cajero y día; abierto si alguna sesión lo está (integros: MAX(estado))', async () => {
    const { s } = servicio({
      aperturas: [
        apertura({
          id: 2,
          refLocal: '4-0002',
          fechaApertura: '2026-12-02 14:00:00',
          estado: 1,
          fechaCierre: null,
        }),
        apertura({ id: 1, contadoCajero: '0.00' }),
        apertura({ id: 3, idUsuario: 9, fechaApertura: '2026-12-02 07:00:00' }),
      ],
      facturas: [
        { idApertura: 1, tipo: 0, total: '10', metodoPago: pago([1, 10]), medioEditado: true },
        { idApertura: 2, tipo: 0, total: '5', metodoPago: pago([1, 5]) },
      ],
      errores: [{ idUsuario: 4, fecha: '2026-12-02', cantidad: 3 }],
    });
    const r = await s.lista('2026-12-01', '2026-12-07');
    expect(r.dias.map((d) => [d.clave, d.sesiones, d.estadoTexto])).toEqual([
      ['4_2026-12-02', 2, 'Abierta'],
      ['9_2026-12-02', 1, 'Cerrada'],
    ]);
    const d = r.dias[0];
    expect(d.base).toBe('200000');
    expect(d.medios).toEqual([{ medio: 'Efectivo', valor: '15' }]);
    expect(d.mediosEditados).toBe(1);
    expect(d.fechaCierre).toBeNull();
    expect(d.refsLocales).toBe('4-0001 / 4-0002');
    expect(d.syncPendientes).toBe(3);
    expect(d.contadoCajero).toBe('0');
    expect(d.idsSesiones).toEqual([2, 1]);
    expect(r.dias[1].usuario).toBe('Usuario 9');
  });

  it('rechaza fechas inválidas, al revés o de más de un año', async () => {
    const { s } = servicio({ aperturas: [] });
    const error = (p: Promise<unknown>) =>
      p.then(
        () => '',
        (e: { getResponse(): { error: string } }) => e.getResponse().error,
      );
    expect(await error(s.lista('2026-02-30', '2026-03-01'))).toBe('Fechas inválidas.');
    expect(await error(s.lista('2026-12-07', '2026-12-01'))).toBe(
      'La fecha final es anterior a la inicial.',
    );
    expect(await error(s.lista('2025-01-01', '2026-12-07'))).toBe(
      'Elija un rango de hasta un año.',
    );
  });

  it('sin fechas toma los últimos 30 días', async () => {
    const { s, repo } = servicio({ aperturas: [] });
    const r = await s.lista();
    expect([r.desde, r.hasta]).toEqual(['2026-11-07', '2026-12-07']);
    expect(repo.aperturas).toHaveBeenCalledWith('2026-11-07', '2026-12-07');
  });

  it('informe de una apertura que no existe: 404', async () => {
    const { s } = servicio({ aperturas: [] });
    await expect(s.informe(77)).rejects.toThrow();
  });

  it('observaciones del POS', () => {
    expect(
      observaciones(
        '[{"obs":"Abrió en otro equipo","fecha":"2026-11-28 01:12:37","deviceid":"PC2"}]',
      ),
    ).toEqual([
      { fecha: '2026-11-28 01:12:37', dispositivo: 'PC2', texto: 'Abrió en otro equipo' },
    ]);
    expect(observaciones(null)).toEqual([]);
  });
});
