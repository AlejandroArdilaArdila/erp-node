import { describe, expect, it } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { LiquidacionDatosService } from '../liquidacion-datos/liquidacion-datos.service.js';
import type { NovedadesService } from '../novedades/novedades.service.js';
import { LiquidadorService } from './liquidador.service.js';

const actor = { id: 1, admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const pantalla = {
  payTerm: 2,
  horasMensuales: 240,
  configuracion: {
    salarioMinimo: '1750905',
    auxtrans: '249095',
    smTransporte: '2',
    salud: '0.04',
    pension: '0.04',
    uvt: '49799',
    heRegular: '25',
    heNocturna: '35',
    heNexocturna: '75',
    hedfRegular: '75',
    hedfNocturna: '110',
    hedfExregular: '100',
    hedfExnocturna: '150',
    retencionModoQuincenal: 'dividida',
    retencionQuincenaCompleta: 2,
  },
  configPorAnio: {},
  centrosCostos: [{ rowid: 5, fk_padre: 0, titulo: 'Ventas' }],
  aData: [
    { rowid: 1, nombre: 'Ana', salary: '2400000', fk_centro_costo: 5 },
    { rowid: 2, nombre: 'Luis', salary: '1750905', fk_centro_costo: null },
    { rowid: 3, nombre: 'Eva', salary: '3000000', fechaingreso: '2026-05-01' },
  ],
};

function servicio(extra: Record<string, unknown> = {}) {
  const datos = {
    pantalla: (_a: unknown, id: number) =>
      Promise.resolve({
        ...pantalla,
        liqInicialId: id,
        liqInicialRef: id ? 'NOM-2026-4-I' : '',
        liqInicialReadonly: false,
        yearInicial: 2026,
        mesInicial: 4,
        periodoInicial: 1,
        liqInicialCentroCosto: 0,
        fechaPagoInicial: '2026-04-15',
      }),
    empleadosLiquidacion: () =>
      Promise.resolve([{ rowid: 9, nombre: 'Inactivo', salary: '2000000', statut: 0 }]),
    borrador: () =>
      Promise.resolve({
        1: {
          salary: '2300000',
          diurna: '2',
          bonoOcasional: '50000',
          bonosOcasionalesJson: [{ concepto: 'Meta', valor: '50000', cuenta: '' }],
          ajusteDias: { dias: '1', motivo: 'Permiso' },
          heDetalle: [],
        },
        9: { salary: '2000000' },
      }),
    vacaciones: () => Promise.resolve({}),
    primas: () => Promise.resolve({}),
    interesesCesantias: () => Promise.resolve({}),
    recurrentesPeriodo: () =>
      Promise.resolve({
        2: {
          bonosRecurrentes: '100000',
          bonosRecurrentesJson: { 4: { rowid: 4, value: '100000', valueSet: '100000' } },
          deduccionesRecurrentes: '0',
          deduccionesRecurrentesJson: {},
        },
      }),
    retencion: () => Promise.resolve({}),
    ...extra,
  } as unknown as LiquidacionDatosService;
  const novedades = {
    ausenciasPeriodo: () => Promise.resolve({ 1: { dias: '2', diasIncapacidad: '0' } }),
    licenciasPeriodo: () => Promise.resolve({}),
  } as unknown as NovedadesService;
  return new LiquidadorService(datos, novedades);
}

describe('LiquidadorService.calcular', () => {
  it('calcula el período: novedades, recurrentes, horas extra y valores digitados', async () => {
    const r = await servicio().calcular(actor, {
      anio: 2026,
      mes: 4,
      periodo: 1,
      empleados: { '1': { horas: { diurna: 2 }, valores: { bonoOcasional: '50000' } } },
    });
    expect(r.inicioPeriodo).toBe('01/04/2026');
    expect(r.filas.map((f) => f.rowid)).toEqual([1, 2]); // Eva ingresa en mayo
    const ana = r.filas[0].fila;
    expect(ana.diasTrabajados).toBe('13');
    expect(ana.diurnaTotal).toBe('25000');
    expect(ana.salarioDevengado).toBe('1040000');
    const luis = r.filas[1].fila;
    expect(luis.bonosRecurrentes).toBe('100000');
  });
  it('centro de costo y empleados excluidos', async () => {
    const cc = await servicio().calcular(actor, { anio: 2026, mes: 4, periodo: 1, centroCosto: 5 });
    expect(cc.filas.map((f) => f.rowid)).toEqual([1]);
    const ex = await servicio().calcular(actor, {
      anio: 2026,
      mes: 4,
      periodo: 1,
      empleados: { '1': { excluido: true } },
    });
    expect(ex.filas.map((f) => f.rowid)).toEqual([2]);
  });
  it('valida el período y los montos', async () => {
    await expect(servicio().calcular(actor, { anio: 2026, mes: 13, periodo: 1 })).rejects.toThrow();
    await expect(servicio().calcular(actor, { anio: 2026, mes: 4, periodo: 3 })).rejects.toThrow();
    await expect(
      servicio().calcular(actor, {
        anio: 2026,
        mes: 4,
        periodo: 1,
        empleados: { '1': { valores: { bonoOcasional: '-5' } } },
      }),
    ).rejects.toThrow();
  });

  it('desgloses para el guardado: recurrentes, ocasionales y vacaciones', async () => {
    const r = await servicio().calcular(actor, {
      anio: 2026,
      mes: 4,
      periodo: 1,
      empleados: { '1': { valores: { bonoOcasional: '30000' } } },
    });
    const ana = r.filas[0].fila;
    expect(ana.bonosOcasionalesJson).toEqual([
      { concepto: 'Bono%20ocasional', valor: '30000', cuenta: '' },
    ]);
    expect(ana.vacacionesDetalle).toEqual([]);
    const luis = r.filas[1].fila;
    expect(luis.bonosRecurrentesDetalle).toEqual([{ id: 4, valor: '100000' }]);
    expect(luis.deduccionesRecurrentesJson).toEqual({});
  });
});

describe('LiquidadorService.abrir', () => {
  it('lo digitado de cada empleado, el salario guardado y los activos que no estaban, excluidos', async () => {
    const a = await servicio().abrir(actor, 7);
    expect(a).toMatchObject({ id: 7, ref: 'NOM-2026-4-I', anio: 2026, mes: 4, periodo: 1 });
    expect(a.empleados['1']).toMatchObject({
      horas: { diurna: 2 },
      valores: { bonoOcasional: '50000' },
      salario: '2300000',
      ajusteDias: 1,
      ajusteMotivo: 'Permiso',
    });
    expect(a.empleados['2']).toEqual({ excluido: true });
    expect(a.empleados['3']).toEqual({ excluido: true });
  });
  it('al calcular la editada entran los guardados inactivos y el salario guardado', async () => {
    const s = servicio();
    const a = await s.abrir(actor, 7);
    const r = await s.calcular(actor, {
      anio: 2026,
      mes: 4,
      periodo: 1,
      idLiquidacion: 7,
      empleados: a.empleados,
    });
    expect(r.filas.map((f) => f.rowid)).toEqual([1, 9]);
    expect(r.filas[0].fila.salary).toBe('2300000');
    expect(r.filas[0].fila.bonosOcasionalesJson).toEqual([
      { concepto: 'Meta', valor: '50000', cuenta: '' },
    ]);
  });
});

describe('LiquidadorService: retención con los catálogos del asistente', () => {
  it('procedimiento 1: detalle, retención aplicada y lo digitado como "id-valor"', async () => {
    const s = servicio({
      retencion: () => Promise.resolve({ withholdingmethod: '1', allsalaries: '9000000' }),
    });
    const r = await s.calcular(actor, {
      anio: 2026,
      mes: 4,
      periodo: 1,
      empleados: { '1': { retencion: { catalogos: { exentas: { '4': '100000', '5': '' } } } } },
    });
    const f = r.filas[0];
    expect(f.retencion).toBe('procedimiento-1');
    expect(f.catalogosRetencion).toBe('mensual');
    const json = f.fila.retencionJson as Record<string, unknown>;
    expect(json.ExemptIncomesDefault).toEqual(['4-100000']);
    expect(json.withHoldingDefault).toEqual([]);
    expect(json.withholdingbasepractice).toBe(f.fila.retencion);
    expect(f.fila.retfntconfiguration).toBeUndefined();
  });
});
