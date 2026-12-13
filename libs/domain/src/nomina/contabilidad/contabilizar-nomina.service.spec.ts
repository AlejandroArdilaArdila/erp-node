import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import type { ConceptoRol } from './asiento-nomina.js';
import type { CabeceraNomina, FilaNominaContable } from './asiento-nomina.repositorio.js';
import { ContabilizarNominaService } from './contabilizar-nomina.service.js';

const d = (t: string | number) => Decimal.desdeTexto(String(t));
const C = Decimal.CERO;
const usuario = { id: 3, entity: 1, login: 'ana' } as unknown as UsuarioAutenticado;
const ent = (idConfig: number, idTercero: number, nombre: string, code: string) => ({
  idConfig,
  idTercero,
  nombre,
  code,
});

const CODIGOS: Array<[string, string, string | null, string | null]> = [
  ['sueldo', 'D', '510506', null],
  ['horas_extras', 'D', '510515', null],
  ['auxilio_transporte', 'D', '510527', null],
  ['bonificaciones', 'D', '510548', null],
  ['cesantias', 'DC', '510530', '261005'],
  ['intereses_cesantias', 'DC', '510533', '261010'],
  ['prima', 'DC', '510536', '261020'],
  ['vacaciones', 'DC', '510539', '261015'],
  ['retencion', 'C', null, '236505'],
  ['otras_deducciones', 'C', null, '238030'],
  ['salarios_por_pagar', 'C', null, '250505'],
  ['libranzas', 'C', null, '238095'],
  ['vacaciones_consolidadas', 'D', '510540', null],
  ['licencias_remuneradas', 'D', '510541', null],
];
const conceptos = new Map<string, ConceptoRol>(
  CODIGOS.map(([c, tipo, debito, credito]) => [
    c,
    { debito, credito, debito100: null, credito100: null, label: c, tipo },
  ]),
);

function filaNomina(extra: Partial<FilaNominaContable> = {}): FilaNominaContable {
  return {
    id: 70,
    ref: 'LIQ7-2026-03-I',
    idUsuario: 7,
    nombre: 'Ana Pérez',
    idRol: 1,
    idCentroCosto: null,
    pensionado: false,
    eps: ent(10, 100, 'Nueva EPS', 'EPS'),
    arl: ent(20, 200, 'Sura', 'ARL'),
    afp: ent(30, 300, 'Protección', 'AFP'),
    caja: ent(40, 400, 'Compensar', 'CAJA'),
    cesantias: ent(50, 500, 'Porvenir', 'CESANTIAS'),
    salarioDevengado: d(1000000),
    horasExtras: C,
    auxilioTransporte: C,
    bono: C,
    bonoOcasional: C,
    incapacidadEps: C,
    incapacidadArl: C,
    incapacidad100: C,
    incapacidadEmpresa: C,
    devengos: {},
    salud: d(40000),
    pension: d(40000),
    fondoSolidaridad: C,
    retencion: C,
    retencionIca: C,
    totalDeducido: d(80000),
    totalNeto: d(920000),
    aporteArl: C,
    anticipos: C,
    sancionPublica: C,
    sancionPrivada: C,
    valorVacacionesPeriodo: C,
    valorLicenciaPeriodo: C,
    valorPrimaPeriodo: C,
    interesesCesantias: C,
    ...extra,
  };
}

function armar(o: {
  cabecera?: Partial<CabeceraNomina> | null;
  filas?: FilaNominaContable[];
  prima?: { empleados: number; conPrima: number };
  cerrado?: string | null;
  egresos?: number;
}) {
  const cab =
    o.cabecera === null
      ? null
      : {
          id: 9,
          ref: 'NOM-2026-3-I',
          inicio: '2026-03-01',
          fin: '2026-03-15',
          status: 1,
          ...o.cabecera,
        };
  const llamadas: string[] = [];
  const insertados: unknown[] = [];
  const repo = {
    cabecera: vi.fn(() => Promise.resolve(cab)),
    primaDelSemestre: vi.fn(() => Promise.resolve(o.prima ?? { empleados: 1, conPrima: 1 })),
    fechasAsiento: () => Promise.resolve([{ fecha: '2026-03-15', ref: 'LIQ7' }]),
    borrarAsiento: () => (llamadas.push('borrar'), Promise.resolve()),
    roles: () => Promise.resolve(new Map([[1, 'Operativo']])),
    conceptosPorRol: () => Promise.resolve(new Map([[1, conceptos]])),
    entidadesPorRol: () =>
      Promise.resolve(
        new Map([
          [
            1,
            new Map([
              [10, { debito: null, credito: '237005' }],
              [20, { debito: '510568', credito: '237006' }],
              [30, { debito: '510570', credito: '238030' }],
              [40, { debito: '510572', credito: '237010' }],
            ]),
          ],
        ]),
      ),
    cuentas: () => Promise.resolve(new Map([['510506', 'Sueldos']])),
    filas: () => Promise.resolve(o.filas ?? [filaNomina()]),
    deduccionesConCuenta: () => Promise.resolve(new Map()),
    libranzas: () => Promise.resolve(new Map()),
    bonosConCuenta: () => Promise.resolve(new Map()),
    vacacionesDobles: () => Promise.resolve(new Map()),
    saldoProvision: () => Promise.resolve(0),
    insertarAsiento: (_tx: unknown, id: number, m: unknown[], c: unknown) => (
      llamadas.push('insertar'),
      insertados.push({ id, m, c }),
      Promise.resolve()
    ),
    cambiarEstado: (_tx: unknown, _id: number, s: number) => (
      llamadas.push(`estado ${s}`),
      Promise.resolve()
    ),
    resumen: () => Promise.resolve({ empleados: 1, neto: '920000.00' }),
    totalesLibro: () => Promise.resolve({ lineas: 4, debito: '1000000', credito: '1000000' }),
    cuentasPasivo: () => Promise.resolve([]),
    empleadosPasivos: () => Promise.resolve([]),
    saldosTercero: () => Promise.resolve([]),
    egresosValidos: () => Promise.resolve(o.egresos ?? 0),
    pagosEntidadesMes: () => Promise.resolve(0),
  };
  const historial: Array<Record<string, unknown>> = [];
  const transacciones = {
    deshechas: 0,
    async ejecutar<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      try {
        return await fn({});
      } catch (e) {
        this.deshechas++;
        throw e;
      }
    },
  };
  const s = new ContabilizarNominaService(
    repo as never,
    {
      provisionesLiquidacion: () =>
        Promise.resolve(
          new Map([
            [
              70,
              {
                cesantias: d(83300),
                intereses: d(9996),
                prima: d(83300),
                vacaciones: d(41700),
                pensionPatronal: d(120000),
                caja: d(40000),
              },
            ],
          ]),
        ),
    } as never,
    {
      registrarHistorial: (_tx: unknown, h: Record<string, unknown>) => (
        historial.push(h),
        Promise.resolve(1)
      ),
    } as never,
    {
      validarFecha: () => Promise.resolve(o.cerrado ?? null),
      fechaParaContabilizar: (_tx: unknown, _e: number, fecha: string) =>
        Promise.resolve({ fecha, original: null }),
      mensajeDesdeError: () => Promise.resolve(null),
    } as never,
    transacciones as never,
    { ahora: () => new Date('2026-03-16T09:00:00') },
  );
  return { s, repo, llamadas, insertados, historial, transacciones };
}

describe('ContabilizarNominaService.validar', () => {
  it('contabiliza, pasa a validada y deja historial en la misma transacción', async () => {
    const { s, llamadas, insertados, historial, transacciones } = armar({});
    const r = await s.validar(usuario, 9);
    expect(r).toEqual({
      status: 1,
      msg: 'Movimiento confirmado en el libro contable.',
      advertencias: [],
    });
    expect(llamadas).toEqual(['borrar', 'insertar', 'estado 2']);
    const ins = insertados[0] as { m: Array<{ cuenta: string }>; c: { fecha: string } };
    expect(ins.c).toEqual({ fecha: '2026-03-15', fechaDocumento: '2026-03-15', idUsuario: 3 });
    // Agrupado por cuenta como integros: las dos líneas de 238030 (pensión) quedan juntas
    const cuentas = ins.m.map((x) => x.cuenta);
    expect(cuentas.indexOf('238030') + 1).toBe(cuentas.lastIndexOf('238030'));
    expect(historial[0]).toMatchObject({
      accion: 'validar',
      idAutor: 3,
      idLiquidacion: 9,
      descripcion: 'Validada y contabilizada: 1 empleado(s), neto $920.000',
      textoLog:
        'Validó la liquidación de nómina NOM-2026-3-I - Validada y contabilizada: 1 empleado(s), neto $920.000',
    });
    expect(transacciones.deshechas).toBe(0);
  });

  it('simular: hace todo, devuelve el resumen y deshace la transacción', async () => {
    const { s, llamadas, transacciones } = armar({});
    const r = await s.validar(usuario, 9, true);
    expect(r).toMatchObject({
      status: 1,
      simulado: true,
      resumen: { lineas: 4, debito: '1000000', credito: '1000000' },
    });
    expect(llamadas).toContain('estado 2');
    expect(transacciones.deshechas).toBe(1);
  });

  it('ya validada: no toca nada', async () => {
    const { s, llamadas } = armar({ cabecera: { status: 2 } });
    expect(await s.validar(usuario, 9)).toEqual({
      status: 0,
      msg: 'La nómina ya está validada. No se pueden generar asientos ni cambiar el estado.',
    });
    expect(llamadas).toEqual([]);
  });

  it('la última de junio sin prima liquidada para nadie: bloquea', async () => {
    const { s, llamadas } = armar({
      cabecera: { fin: '2026-06-30' },
      prima: { empleados: 3, conPrima: 0 },
    });
    const r = await s.validar(usuario, 9);
    expect(r.status).toBe(0);
    expect(r.msg).toContain('La prima de servicios (enero a junio de 2026) no está liquidada');
    expect(llamadas).toEqual([]);
  });

  it('errores de configuración: los devuelve y deshace el borrado del asiento anterior', async () => {
    const { s, transacciones } = armar({ filas: [filaNomina({ idRol: null })] });
    const r = await s.validar(usuario, 9);
    expect(r).toMatchObject({ status: 0, errores: [{ tipo: 'Rol', empleado: 'Ana Pérez' }] });
    expect(transacciones.deshechas).toBe(1);
  });

  it('descuadre: dice qué empleado no cuadra', async () => {
    const { s } = armar({ filas: [filaNomina({ totalNeto: d(800000) })] });
    const r = await s.validar(usuario, 9);
    expect(r.status).toBe(0);
    expect(r.msg).toMatch(/^Error\. No hay partida doble en el registro del documento\. \[Debito/);
    expect(r).toMatchObject({ errores: [{ tipo: 'Descuadre', entidad: 'LIQ7-2026-03-I' }] });
  });

  it('asiento anterior en un período cerrado: no se recontabiliza', async () => {
    const { s, llamadas } = armar({ cerrado: 'El periodo está cerrado.' });
    expect(await s.validar(usuario, 9)).toEqual({ status: 0, msg: 'El periodo está cerrado.' });
    expect(llamadas).toEqual([]);
  });
});

describe('ContabilizarNominaService.revertir', () => {
  it('borra el asiento, vuelve a activa y deja historial', async () => {
    const { s, llamadas, historial } = armar({ cabecera: { status: 2 } });
    expect(await s.revertir(usuario, 9)).toEqual({
      status: 1,
      msg: 'Contabilidad revertida. La nómina volvió a estado Activa.',
    });
    expect(llamadas).toEqual(['borrar', 'estado 1']);
    expect(historial[0]).toMatchObject({ accion: 'revertir', idLiquidacion: 9 });
  });

  it('no está validada o tiene egresos: no revierte', async () => {
    expect(await armar({}).s.revertir(usuario, 9)).toEqual({
      status: 0,
      msg: 'La nómina no está en estado Liquidada.',
    });
    const { s, llamadas } = armar({ cabecera: { status: 2 }, egresos: 2 });
    expect((await s.revertir(usuario, 9)).msg).toBe(
      'No se puede revertir: la nómina tiene egresos registrados. Elimínalos primero.',
    );
    expect(llamadas).toEqual([]);
  });
});
