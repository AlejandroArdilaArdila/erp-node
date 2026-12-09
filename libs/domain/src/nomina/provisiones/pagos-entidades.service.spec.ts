import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { type EntidadMes, type LineaEntidad, precioDolibarr, repartir } from './pagos-entidades.js';
import { PagosEntidadesService } from './pagos-entidades.service.js';

const D = (v: string) => Decimal.desdeTexto(v);
const actor = { id: 3, entity: 1, login: 'ana', admin: false } as unknown as UsuarioAutenticado;
const linea = (cuenta: string, pendiente: string, cc: number | null = null): LineaEntidad => ({
  fk_soc: 140,
  cuenta,
  fk_centro_costos: cc,
  valor: D(pendiente),
  pagado: Decimal.CERO,
  pendiente: D(pendiente),
});
const entidad = (
  lineas: LineaEntidad[] = [linea('23803001', '700000'), linea('23803002', '300000')],
): EntidadMes => ({
  fk_soc: 140,
  nombre: 'Protección SA.',
  nit: '800',
  tipo: 'AFP',
  tipo_label: 'Pensión (AFP)',
  causado: lineas.reduce((s, l) => s.sumar(l.valor), Decimal.CERO),
  pagado: Decimal.CERO,
  pendiente: lineas.reduce((s, l) => s.sumar(l.pendiente), Decimal.CERO),
  lineas,
});

describe('Pago a entidades: repartir', () => {
  const lineas = [linea('A', '700000'), linea('B', '300000'), linea('C', '-5000')];

  it('con el valor completo cada línea paga su pendiente exacto (las negativas no)', () => {
    const r = repartir(lineas, D('1000000'));
    expect(r.map((l) => [l.cuenta, l.pagar.toString()])).toEqual([
      ['A', '700000'],
      ['B', '300000'],
    ]);
  });

  it('un abono se reparte en proporción, al peso, y la última línea absorbe el redondeo', () => {
    const r = repartir(
      [linea('A', '333333'), linea('B', '333333'), linea('C', '333334')],
      D('100000'),
    );
    expect(r.map((l) => l.pagar.toString())).toEqual(['33333', '33333', '33334']);
    const r2 = repartir(lineas, D('100000.5'));
    expect(r2.map((l) => l.pagar.toString())).toEqual(['70000', '30000.5']);
  });

  it('sin líneas pendientes no reparte', () => {
    expect(repartir([linea('A', '0')], D('10'))).toEqual([]);
  });

  it('precioDolibarr: miles con punto y siempre dos decimales', () => {
    expect(precioDolibarr(D('1234567'))).toBe('1.234.567,00');
    expect(precioDolibarr(D('1234.5'))).toBe('1.234,50');
  });
});

function armar(o: { entidades?: EntidadMes[]; pagadoAhora?: string; disponible?: boolean } = {}) {
  const registros: Array<Record<string, unknown>> = [];
  const repo = {
    tablas: () =>
      Promise.resolve(new Set(o.disponible === false ? [] : ['nomina_provisiones_pagos'])),
    pagadoEntidad: () =>
      Promise.resolve(
        o.pagadoAhora ? [{ cuenta: '23803001', fk_centro_costos: null, valor: o.pagadoAhora }] : [],
      ),
    registrarPagoEntidad: (_tx: unknown, p: Record<string, unknown>) => (
      registros.push(p),
      Promise.resolve()
    ),
    pagoDeEgreso: (id: number) =>
      Promise.resolve(
        id === 9 ? { estado: 10, ref: 'CE-9' } : id === 8 ? { estado: 20, ref: 'CE-8' } : null,
      ),
  };
  const provisiones = {
    entidadesDelMes: () => Promise.resolve(o.entidades ?? [entidad()]),
  };
  const libres = {
    registrar: vi.fn(
      async (
        _a: unknown,
        _e: unknown,
        _t: unknown,
        alRegistrar: (tx: unknown, eg: { idEgreso: number; ref: string }) => Promise<void>,
        _opciones?: unknown,
      ) => {
        await alRegistrar({}, { idEgreso: 55, ref: 'CE-55' });
        return { idEgreso: 55, ref: 'CE-55', pagadas: [] };
      },
    ),
  };
  const egresos = {
    anularEgreso: vi.fn((_a: unknown, id: number, _tipos?: unknown) =>
      id === 9 ? Promise.resolve({}) : Promise.reject(new ConflictException({ error: 'Cerrado' })),
    ),
  };
  const reloj = { ahora: () => new Date('2026-02-10T15:00:00Z') };
  const s = new PagosEntidadesService(
    provisiones as never,
    repo as never,
    libres as never,
    egresos as never,
    reloj,
  );
  return { s, libres, egresos, registros };
}

const cuerpo = (extra: Record<string, unknown> = {}) => ({
  anio: 2026,
  mes: 1,
  idTercero: 140,
  fecha: '2026-02-10',
  metodosPago: [{ idCuenta: 1, valor: '1000000' }],
  ...extra,
});

describe('PagosEntidadesService.pagar', () => {
  it('paga todo lo pendiente: egreso con una línea por cuenta y los pagos registrados', async () => {
    const { s, libres, registros } = armar();
    const r = await s.pagar(actor, cuerpo());
    expect(r).toMatchObject({
      status: 1,
      msg: 'Egreso CE-55 generado a Protección SA.',
      idEgreso: 55,
    });
    const entrada = libres.registrar.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(entrada).toMatchObject({
      tipoTercero: 'proveedor',
      idTercero: 140,
      observacion: 'Pago Pensión (AFP) - enero 2026',
      lineas: [
        { cuenta: '23803001', debito: '700000', detalle: 'Pensión (AFP) por pagar - enero 2026' },
        { cuenta: '23803002', debito: '300000' },
      ],
    });
    expect(libres.registrar.mock.calls[0]?.[4]).toEqual({ terceroActivo: true });
    expect(registros.map((p) => [p.cuenta, p.valor, p.tipo, p.idEgreso])).toEqual([
      ['23803001', '700000', 'AFP', 55],
      ['23803002', '300000', 'AFP', 55],
    ]);
  });

  it('validaciones en el orden del PHP', async () => {
    const { s } = armar();
    expect((await s.pagar(actor, cuerpo({ idTercero: 0 }))).msg).toBe('Datos incompletos.');
    expect((await s.pagar(actor, cuerpo({ fecha: '2026-02-30' }))).msg).toBe(
      'Indica la fecha del egreso.',
    );
    expect((await s.pagar(actor, cuerpo({ fecha: '2025-12-31' }))).msg).toBe(
      'La fecha del egreso no puede ser anterior a enero 2026, el mes que se está pagando.',
    );
    expect((await s.pagar(actor, cuerpo({ metodosPago: [] }))).msg).toBe('Elige el medio de pago.');
    expect((await s.pagar(actor, cuerpo({ valor: '0' }))).msg).toBe(
      'El valor a pagar debe ser mayor que cero.',
    );
    expect((await s.pagar(actor, cuerpo({ valor: '1000001' }))).msg).toBe(
      'El valor a pagar (1.000.001,00) supera lo pendiente con Protección SA. (1.000.000,00).',
    );
    expect((await s.pagar(actor, cuerpo({ valor: '500000' }))).msg).toBe(
      'La suma de los medios de pago no coincide con el valor a pagar.',
    );
    expect((await s.pagar(actor, cuerpo({ idTercero: 999 }))).msg).toBe(
      'Esta entidad no tiene saldo pendiente en el mes.',
    );
  });

  it('sin la tabla de pagos no paga', async () => {
    const { s } = armar({ disponible: false });
    expect((await s.pagar(actor, cuerpo())).status).toBe(0);
  });

  it('con centro de costo no paga (el egreso web aún no lo lleva)', async () => {
    const { s, libres } = armar({ entidades: [entidad([linea('23803001', '1000000', 4)])] });
    const r = await s.pagar(actor, cuerpo());
    expect(r.status).toBe(0);
    expect(r.msg).toContain('centro de costo');
    expect(libres.registrar).not.toHaveBeenCalled();
  });

  it('corrige Dolibarr: si otro pago entró mientras tanto, no paga de más', async () => {
    const { s, registros } = armar({ pagadoAhora: '700000' });
    const r = await s.pagar(actor, cuerpo());
    expect(r.status).toBe(0);
    expect(r.msg).toContain('Otro pago a Protección SA.');
    expect(registros).toEqual([]);
  });
});

describe('PagosEntidadesService.anular', () => {
  it('anula el egreso del pago y lo devuelve a pendiente', async () => {
    const { s, egresos } = armar();
    expect(await s.anular(actor, 9)).toEqual({
      status: 1,
      msg: 'Egreso CE-9 anulado. Su valor vuelve a quedar pendiente.',
    });
    expect(egresos.anularEgreso.mock.calls[0]?.[2]).toEqual([3]);
  });

  it('egreso ajeno, ya anulado o con error al anular', async () => {
    const { s } = armar();
    expect((await s.anular(actor, 7)).msg).toBe(
      'Ese egreso no es un pago a entidades de Provisiones.',
    );
    expect((await s.anular(actor, 8)).msg).toBe('El egreso CE-8 ya está anulado.');
  });
});
