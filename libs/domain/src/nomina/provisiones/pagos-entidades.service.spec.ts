import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { type EntidadMes, type LineaEntidad, precioDolibarr, repartir } from './pagos-entidades.js';
import { PagosEntidadesCierreService } from './pagos-entidades-cierre.service.js';
import { PagosEntidadesCuentasService } from './pagos-entidades-cuentas.service.js';
import { PagosEntidadesPilaService } from './pagos-entidades-pila.service.js';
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

function armar(
  o: {
    entidades?: EntidadMes[];
    pagadoAhora?: string;
    disponible?: boolean;
    conAjustes?: boolean;
    constantes?: Record<string, string>;
  } = {},
) {
  const registros: Array<Record<string, unknown>> = [];
  const guardadas: Array<[string, string]> = [];
  const plan: Record<string, string> = {
    '53151006': 'Ajuste',
    '53052005': 'Mora',
    '42505005': 'Recup',
  };
  const repo = {
    tablas: () =>
      Promise.resolve(new Set(o.disponible === false ? [] : ['nomina_provisiones_pagos'])),
    conAjustes: () => Promise.resolve(o.conAjustes ?? true),
    ejecutorLectura: () => ({ lectura: true }),
    pagadoEntidad: (ej: { lectura?: boolean }) =>
      Promise.resolve(
        o.pagadoAhora && !ej.lectura
          ? [
              {
                anio: 2026,
                mes: 1,
                cuenta: '23803001',
                fk_centro_costos: null,
                valor: o.pagadoAhora,
              },
            ]
          : [],
      ),
    nombreCuenta: (c: string) => Promise.resolve(plan[c] ?? null),
    mesesConMovimiento: () => Promise.resolve([[2026, 1]]),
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
  const constantes = {
    valores: (nombres: string[]) =>
      Promise.resolve(
        new Map(
          Object.entries(o.constantes ?? { NOMINA_PAGO_ENT_CTA_AJUSTE_PESO: '53151006' }).filter(
            ([k]) => nombres.includes(k),
          ),
        ),
      ),
    guardar: (_tx: unknown, nombre: string, valor: string) => (
      guardadas.push([nombre, valor]),
      Promise.resolve()
    ),
  };
  const reloj = { ahora: () => new Date('2026-02-10T15:00:00Z') };
  // El mismo fake hace de repositorio de provisiones y de pago a entidades.
  const cuentas = new PagosEntidadesCuentasService(
    provisiones as never,
    repo as never,
    repo as never,
    constantes as never,
  );
  const s = new PagosEntidadesService(
    repo as never,
    repo as never,
    libres as never,
    egresos as never,
    reloj,
    cuentas,
    new PagosEntidadesCierreService(
      cuentas,
      repo as never,
      repo as never,
      reloj,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
    new PagosEntidadesPilaService(cuentas, provisiones as never, repo as never, {} as never),
  );
  return { s, libres, egresos, registros, guardadas };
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
    expect((await s.pagar(actor, cuerpo({ valor: '1005000' }))).status).toBe(2);
    expect((await s.pagar(actor, cuerpo({ valor: '500000' }))).msg).toBe(
      'La suma de los medios de pago no coincide con el valor a pagar.',
    );
    expect((await s.pagar(actor, cuerpo({ idTercero: 999 }))).msg).toBe(
      'Esta entidad no tiene valores causados en el mes.',
    );
  });

  it('excedente hasta el margen: ajuste al peso en el egreso y en los pagos (concepto)', async () => {
    const { s, libres, registros, guardadas } = armar();
    const r = await s.pagar(
      actor,
      cuerpo({ valor: '1000300', metodosPago: [{ idCuenta: 1, valor: '1000300' }] }),
    );
    expect(r).toMatchObject({
      status: 1,
      msg: 'Egreso CE-55 generado a Protección SA (ajuste al peso $ 300).',
      valor: '1000300',
    });
    const entrada = libres.registrar.mock.calls[0]?.[1] as { lineas: unknown[] };
    expect(entrada.lineas[2]).toEqual({
      cuenta: '53151006',
      detalle: 'Ajuste al peso - pago Pensión (AFP) enero 2026',
      descripcion: 'Pago Pensión (AFP) - enero 2026',
      debito: '300',
    });
    expect(registros.map((p) => [p.cuenta, p.valor, p.concepto])).toEqual([
      ['23803001', '700000', 'PAGO'],
      ['23803002', '300000', 'PAGO'],
      ['53151006', '300', 'AJUSTE_PESO'],
    ]);
    // La cuenta ya era la sugerida: no se vuelve a guardar
    expect(guardadas).toEqual([]);
  });

  it('excedente mayor al margen sin concepto: status 2 con las opciones', async () => {
    const { s, libres } = armar();
    const r = await s.pagar(
      actor,
      cuerpo({ valor: '1005000', metodosPago: [{ idCuenta: 1, valor: '1005000' }] }),
    );
    expect(r).toMatchObject({ status: 2, requiere_concepto: 1, excedente: '5000', margen: '1000' });
    expect((r.opciones as Array<{ id: string }>).map((x) => x.id)).toEqual([
      'MORA',
      'MAYOR_VALOR',
      'CORRECCION',
    ]);
    expect(libres.registrar).not.toHaveBeenCalled();
  });

  it('intereses de mora con la cuenta elegida: queda sugerida para el próximo pago', async () => {
    const { s, registros, guardadas } = armar();
    const r = await s.pagar(
      actor,
      cuerpo({
        valor: '1005000',
        metodosPago: [{ idCuenta: 1, valor: '1005000' }],
        concepto: 'mora',
        cuentas: { MORA: '53052005' },
      }),
    );
    expect(r.msg).toBe('Egreso CE-55 generado a Protección SA (intereses de mora $ 5.000).');
    expect(registros.at(-1)).toMatchObject({ cuenta: '53052005', valor: '5000', concepto: 'MORA' });
    expect(guardadas).toEqual([['NOMINA_PAGO_ENT_CTA_MORA', '53052005']]);
  });

  it('sin las columnas de ajustes no paga de más (como antes)', async () => {
    const { s } = armar({ conAjustes: false });
    const r = await s.pagar(
      actor,
      cuerpo({ valor: '1000300', metodosPago: [{ idCuenta: 1, valor: '1000300' }] }),
    );
    expect(r.msg).toBe(
      'El valor a pagar ($ 1.000.300) supera lo pendiente con Protección SA. ($ 1.000.000). Para registrar pagos por encima de lo pendiente falta reinicializar el módulo de Nómina.',
    );
  });

  it('simular devuelve el desglose sin guardar', async () => {
    const { s, libres } = armar();
    const r = await s.simular({ anio: 2026, mes: 1, idTercero: 140, valor: '1000300' });
    expect(r).toMatchObject({ status: 1, excedente: '300', queda_pendiente: '0' });
    expect(r.desglose).toEqual([
      {
        concepto: 'PAGO',
        concepto_label: 'Pago',
        cuenta: '23803001',
        mes_label: 'Enero 2026',
        valor: '700000',
      },
      {
        concepto: 'PAGO',
        concepto_label: 'Pago',
        cuenta: '23803002',
        mes_label: 'Enero 2026',
        valor: '300000',
      },
      {
        concepto: 'AJUSTE_PESO',
        concepto_label: 'Ajuste al peso',
        cuenta: '53151006',
        mes_label: 'Enero 2026',
        valor: '300',
      },
    ]);
    expect(libres.registrar).not.toHaveBeenCalled();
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
