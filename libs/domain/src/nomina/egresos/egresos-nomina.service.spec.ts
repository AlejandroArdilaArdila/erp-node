import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaParaPagar } from './egresos-nomina.repositorio.js';
import { EgresosNominaService } from './egresos-nomina.service.js';

const actor = { id: 3, entity: 1, login: 'ana', admin: false } as unknown as UsuarioAutenticado;
const fila = (extra: Partial<FilaParaPagar> = {}): FilaParaPagar => ({
  id: 70,
  idUsuario: 7,
  nombre: 'Ana Pérez',
  refFila: 'LIQ7-2026-06-II',
  idLiquidacion: 9,
  refLiquidacion: 'NOM-2026-6-II',
  estadoLiquidacion: 2,
  status: 2,
  neto: '920000.00',
  inicio: '2026-06-16',
  fin: '2026-06-30',
  primaPeriodo: '500000',
  vacacionesPeriodo: '0',
  licenciaPeriodo: '0',
  idEgreso: null,
  estadoEgreso: null,
  ...extra,
});

function armar(
  o: { fila?: FilaParaPagar | null; cuenta?: string | null; conEgreso?: number[] } = {},
) {
  const llamadas: string[] = [];
  const repo = {
    fila: vi.fn(() => Promise.resolve(o.fila === undefined ? fila() : o.fila)),
    cuentaSalarios: () =>
      Promise.resolve({
        cuenta: o.cuenta === undefined ? '25050501' : o.cuenta,
        idCentroCosto: null,
      }),
    rolEmpleado: () => Promise.resolve({ nombre: 'Ana Pérez', idRol: 1, rol: 'Operativo' }),
    vincularEgreso: (_tx: unknown, id: number, eg: number | null) => (
      llamadas.push(`vincular ${id} ${eg}`),
      Promise.resolve()
    ),
    vincularPrima: (_tx: unknown, d: Record<string, unknown>) => (
      llamadas.push(
        `prima ${String(d.anio)}-${String(d.semestre)} ${String(d.idEgreso)} antes ${String(d.antes)}`,
      ),
      Promise.resolve()
    ),
    bancos: () => Promise.resolve([]),
    filasConEgreso: () =>
      Promise.resolve((o.conEgreso ?? []).map((idEgreso, i) => ({ id: 70 + i, idEgreso }))),
  };
  const historial: Array<Record<string, unknown>> = [];
  const liquidaciones = {
    ejecutorLectura: () => ({}),
    registrarHistorial: (_tx: unknown, h: Record<string, unknown>) => (
      historial.push(h),
      Promise.resolve(1)
    ),
  };
  const libres = {
    registrar: vi.fn(
      async (
        _a: unknown,
        _e: unknown,
        tiene: (p: string) => boolean,
        alRegistrar: (tx: unknown, eg: { idEgreso: number; ref: string }) => Promise<void>,
      ) => {
        llamadas.push(`permiso ${tiene('integros.egresos.write')}`);
        await alRegistrar({}, { idEgreso: 55, ref: 'CE-0055' });
        return { idEgreso: 55, ref: 'CE-0055', pagadas: [] };
      },
    ),
  };
  const egresos = {
    anularEgreso: vi.fn(
      async (
        _a: unknown,
        id: number,
        _t: unknown,
        _r: unknown,
        alAnular: (tx: unknown) => Promise<void>,
      ) => {
        if (id === 99) throw new ConflictException({ error: 'Periodo cerrado.' });
        await alAnular({});
        return { idEgreso: id };
      },
    ),
  };
  const s = new EgresosNominaService(
    repo,
    liquidaciones as never,
    libres as never,
    egresos as never,
    { ahora: () => new Date('2026-07-01T10:00:00') },
  );
  return { s, llamadas, historial, libres };
}

const pago = { idFila: 70, fecha: '2026-07-01', metodosPago: [{ idCuenta: 2, valor: '920000' }] };

describe('EgresosNominaService.pagar', () => {
  it('egreso libre del neto guardado contra salarios por pagar, con vínculo, prima e historial', async () => {
    const { s, llamadas, historial, libres } = armar();
    expect(await s.pagar(actor, pago)).toEqual({
      status: 0,
      msg: 'Egreso y asiento contable generados con éxito.',
      idEgreso: 55,
      ref: 'CE-0055',
    });
    expect(libres.registrar.mock.calls[0][1]).toEqual({
      tipoTercero: 'empleado',
      idTercero: 7,
      fecha: '2026-07-01',
      observacion: 'Pago de nómina - LIQ7-2026-06-II',
      medios: [{ idCuenta: 2, valor: '920000' }],
      lineas: [
        {
          cuenta: '25050501',
          detalle: 'Salarios + Prima por Pagar',
          descripcion: 'Pago de nómina - LIQ7-2026-06-II',
          debito: '920000',
        },
      ],
    });
    expect(llamadas).toEqual(['permiso true', 'vincular 70 55', 'prima 2026-1 55 antes null']);
    expect(historial[0]).toMatchObject({
      accion: 'pago',
      idLiquidacion: 9,
      descripcion: 'Pago registrado para el empleado (id 7), egreso #55',
    });
  });

  it('datos incompletos, sin validar, ya pagada y sin cuenta del rol', async () => {
    expect(await armar().s.pagar(actor, { ...pago, metodosPago: [] })).toEqual({
      status: 1,
      msg: 'Datos incompletos.',
    });
    expect(await armar({ fila: fila({ estadoLiquidacion: 1 }) }).s.pagar(actor, pago)).toEqual({
      status: 1,
      msg: 'La liquidación no está validada: valídala antes de pagar.',
    });
    expect(
      await armar({ fila: fila({ idEgreso: 12, estadoEgreso: 0 }) }).s.pagar(actor, pago),
    ).toEqual({
      status: 1,
      msg: 'La liquidación ya tiene un egreso vinculado (ID: 12).',
    });
    // Un egreso anulado no cuenta
    expect(
      (await armar({ fila: fila({ idEgreso: 12, estadoEgreso: 20 }) }).s.pagar(actor, pago)).status,
    ).toBe(0);
    expect((await armar({ cuenta: null }).s.pagar(actor, pago)).msg).toBe(
      'El rol de nómina "Operativo" (de Ana Pérez) no tiene cuenta crédito para el concepto "Salarios por pagar"; configúrala en la configuración contable de Nómina.',
    );
  });
});

describe('EgresosNominaService.anular', () => {
  it('sin egresos; anula cada uno y desvincula fila y prima pagada por ese egreso', async () => {
    expect(await armar().s.anular(actor, 9)).toEqual({
      status: 0,
      msg: 'No hay egresos activos para anular en esta nómina.',
    });
    const { s, llamadas } = armar({ conEgreso: [55, 56] });
    expect(await s.anular(actor, 9)).toEqual({
      status: 1,
      msg: '2 egresos anulados correctamente.',
    });
    expect(llamadas).toEqual([
      'vincular 70 null',
      'prima 2026-1 null antes 55',
      'vincular 71 null',
      'prima 2026-1 null antes 56',
    ]);
  });

  it('se detiene en el primero que no se puede anular y dice cuántos anuló', async () => {
    expect(await armar({ conEgreso: [55, 99, 57] }).s.anular(actor, 9)).toEqual({
      status: 0,
      msg: '1 anulado(s); no se pudo anular el egreso #99: Periodo cerrado.',
    });
  });
});
