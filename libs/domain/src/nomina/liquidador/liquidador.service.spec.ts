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

function servicio() {
  const datos = {
    pantalla: () => Promise.resolve(pantalla),
    vacaciones: () => Promise.resolve({}),
    primas: () => Promise.resolve({}),
    interesesCesantias: () => Promise.resolve({}),
    recurrentesPeriodo: () =>
      Promise.resolve({ 2: { bonosRecurrentes: '100000', deduccionesRecurrentes: '0' } }),
    retencion: () => Promise.resolve({}),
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
});
