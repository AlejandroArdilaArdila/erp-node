import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import { RecalculoProvisionNomina } from '../liquidacion/recalculo-provision.js';
import type { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { ProvisionesCalculoService } from './provisiones-calculo.service.js';
import { ProvisionesConsultaService } from './provisiones-consulta.service.js';
import { ProvisionesEntidadesService } from './provisiones-entidades.service.js';
import type { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { ProvisionesService } from './provisiones.service.js';

const actor = { id: 7, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const filaNomina = {
  rowid: 1,
  fk_user: 3,
  periodo_inicio: '2026-12-01',
  periodo_fin: '2026-12-15',
  fk_liquidaciones_totales: 10,
  total_devengado: '1000000.00000000',
  auxilio_transporte: '100000',
  valor_prima_periodo: '0',
  valor_vacaciones_periodo: '300000',
  intereses_cesantias: '0',
  arl: '4698',
  salud: '36000',
  pension: '36000',
  fondo_solidaridad: '0',
  pensionado: null,
  salary: '1000000',
  sueldo_incapacidad_eps: null,
  sueldo_incapacidad_empresa: null,
  sueldo_incapacidad_arl: null,
  sueldo_incapacidad_100: null,
  riesgo_d: 'Clase I',
  riesgo_valor: '0.522',
  nombre: 'Ana Pérez',
};

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    tablas: vi.fn(async (n: string[]) => new Set(n)),
    liquidacionesMes: vi.fn(async () => [{ rowid: 10, ref: 'LIQ-1', status: 2 }]),
    filasNomina: vi.fn(async () => [filaNomina]),
    pagosPrimaConEgreso: vi.fn(async () => new Map<string, string>()),
    vacacionesCompensadas: vi.fn(async () => [
      { fk_user: 3, inicia: '2026-12-05', valor_vacaciones: '100000' },
      { fk_user: 3, inicia: '2026-12-20', valor_vacaciones: '999' }, // fuera del período
    ]),
    liquidacionesContrato: vi.fn(async () => []),
    retiradosAntes: vi.fn(async () => []),
    guardado: vi.fn(async () => ({ rowid: 55, ref: 'APR-2026-12', cesantias: '1' })),
    mesDeProvision: vi.fn(async () => ({ anio: 2026, mes: 12 })),
    mesesAuditables: vi.fn(async () => [
      [2026, 12],
      [2026, 11],
    ]),
    insertarHistorial: vi.fn(async () => undefined),
    guardar: vi.fn(async () => undefined),
    eliminar: vi.fn(async () => undefined),
    cuentasConceptos: vi.fn(async () => []),
    cuentasEntidadesSs: vi.fn(async () => []),
    sumaCreditos: vi.fn(async () => '0'),
    aportesNotasContrato: vi.fn(async () => []),
    cuentasLibranzasYCesantias: vi.fn(async () => ({ libranzas: [], cesantias: [] })),
    tiposPorTercero: vi.fn(async () => []),
    causado: vi.fn(async () => []),
    pagado: vi.fn(async () => []),
    terceros: vi.fn(async () => []),
    pagosMes: vi.fn(async () => []),
    bancos: vi.fn(async () => [{ rowid: 2, label: 'Bancolombia' }]),
    borradoresMes: vi.fn(async () => ['LIQ-2']),
    listar: vi.fn(async () => ({ filas: [], total: 0 })),
    estadoNominaMes: vi.fn(async () => ({ status: 2, refs: [] })),
    estadisticas: vi.fn(async () => ({
      meses: 3,
      prestaciones: '10.5',
      aportes: '2',
      devengado: '100',
      ultimo: 'APR-2026-03',
    })),
    ...sobre,
  };
  const transacciones = {
    ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => Promise<unknown>) =>
      fn('tx'),
    ),
  } as unknown as TransaccionesLegado;
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['CESANTIAS', '0.0833'],
          ['INTERES', '0.12'],
          ['PRIMA', '0.0833'],
          ['VACACIONES', '0.0417'],
          ['SALARIO_MINIMO', '1300000'],
          ['exempt_from_payment', '1'],
        ]),
    ),
  } as unknown as ConstantesService;
  // El mismo fake hace de repositorio de provisiones y de pago a entidades.
  const r = repo as unknown as ProvisionesRepositorio;
  const pagos = repo as unknown as PagosEntidadesRepositorio;
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  const calculo = new ProvisionesCalculoService(r, transacciones, constantes, reloj);
  const entidades = new ProvisionesEntidadesService(r, pagos);
  const servicio = new ProvisionesService(
    calculo,
    new ProvisionesConsultaService(r, calculo, entidades, reloj),
    entidades,
  );
  return { repo, servicio, transacciones };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('ProvisionesService (ProvisionesNomina / api_provisiones)', () => {
  it('recalcularMes: actualiza la fila del mes con candado, bloqueo y respaldo', async () => {
    const { servicio, repo, transacciones } = crear();
    const r = await servicio.recalcularMes(2026, 12, 7, 'setSupplies');
    expect(r).toMatchObject({ status: true, msg: 'Provisión APR-2026-12 recalculada' });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'nomina:provision:APR-2026-12',
      expect.any(Function),
    );
    expect(repo.guardado).toHaveBeenCalledWith('tx', 2026, 12, true);
    // compensadas = solo las que inician en el período de la fila
    expect(repo.vacacionesCompensadas).toHaveBeenCalledWith('tx', [3], '2026-12-01', '2026-12-15');
    const h = (
      repo.insertarHistorial.mock.calls[0] as unknown as [unknown, Record<string, unknown>]
    )[1];
    expect(h).toMatchObject({
      idProvision: 55,
      ref: 'APR-2026-12',
      fecha: '2026-12-01',
      origen: 'setSupplies',
      idUsuario: 7,
      ahora: '2026-12-08 09:30:00',
    });
    expect(JSON.parse(h.antes as string)).toEqual({
      rowid: '55',
      ref: 'APR-2026-12',
      cesantias: '1',
    });
    const despues = JSON.parse(h.despues as string) as Record<string, unknown>;
    expect(Object.keys(despues)[0]).toBe('ref');
    // IBC = 1M − 100k aux − 100k compensadas = 800k; base vacaciones = 800k − 200k disfrutadas
    expect(despues).toMatchObject({
      cesantias: 83300,
      provision_vacaciones: 25020,
      pension: 96000,
    });
    expect(repo.guardar).toHaveBeenCalledWith(
      'tx',
      55,
      expect.objectContaining({
        ref: 'APR-2026-12',
        valores: expect.objectContaining({ cesantias: '83300', total_neto: '1000000' }),
      }),
    );
  });

  it('recalcularMes: crea si no hay fila; borra si el mes ya no tiene nóminas', async () => {
    const nuevo = crear({ guardado: vi.fn(async () => null) });
    await nuevo.servicio.recalcularMes(2026, 12, 7, 'x');
    expect(nuevo.repo.guardar).toHaveBeenCalledWith('tx', null, expect.anything());
    const vacio = crear({
      liquidacionesMes: vi.fn(async () => []),
      filasNomina: vi.fn(async () => []),
    });
    const r = await vacio.servicio.recalcularMes(2026, 12, 7, 'delete');
    expect(r.msg).toBe('Provisión APR-2026-12 eliminada (el mes no tiene nóminas)');
    expect(vacio.repo.eliminar).toHaveBeenCalledWith('tx', 55);
    expect(vacio.repo.insertarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ despues: null }),
    );
  });

  it('recalcularMes sin la tabla de historial: no recalcula', async () => {
    const { servicio, repo } = crear({ tablas: vi.fn(async () => new Set()) });
    expect(await servicio.recalcularMes(2026, 12, 7, 'x')).toEqual({
      status: false,
      msg: 'Falta reinicializar el módulo Nómina (tabla llx_provisiones_empleador_hist).',
    });
    expect(repo.guardar).not.toHaveBeenCalled();
  });

  it('recalcular (Modo Dev): un mes, todos los que difieren, o 400', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.recalcular(actor, { year: 2026, month: 12 })).toMatchObject({
      status: 1,
      msg: '1 mes(es) procesado(s)',
      resultados: [{ ref: 'APR-2026-12', status: true }],
    });
    expect(repo.insertarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ origen: 'dev_recalcular' }),
    );
    // los dos meses auditables difieren (la fila guardada solo tiene cesantías = 1)
    expect((await servicio.recalcular(actor, { todos: 1 })).resultados).toHaveLength(2);
    expect(await error(servicio.recalcular(actor, {}))).toMatchObject({ status: 400 });
  });

  it('supplies: borrador no recalcula; fecha inválida 400; si no, el mes del pago', async () => {
    const { servicio, repo } = crear();
    expect(
      await servicio.recalcularPorNomina(actor, { starttimepayroll: '01/12/2026', status: 0 }),
    ).toEqual({ message: 'Borrador de Nómina guardado', status: 200 });
    expect(repo.guardar).not.toHaveBeenCalled();
    expect(
      await error(servicio.recalcularPorNomina(actor, { starttimepayroll: '2026-12-01' })),
    ).toMatchObject({ status: 400 });
    expect(
      await servicio.recalcularPorNomina(actor, { starttimepayroll: '16/12/2026', status: 1 }),
    ).toEqual({ message: 'Provisión APR-2026-12 recalculada', status: 200 });
  });

  it('updateSupplies: por id, vista previa y 404', async () => {
    const { servicio } = crear();
    const v = await servicio.vistaPrevia(55);
    expect(v.ref).toBe('APR-2026-12');
    expect(v.conceptos[0]).toEqual({ concepto: 'cesantias', label: 'Cesantías', valor: '83300' });
    expect(await servicio.recalcularPorId(actor, 55)).toMatchObject({ status: 200 });
    const sin = crear({ mesDeProvision: vi.fn(async () => null) });
    expect(await error(sin.servicio.recalcularPorId(actor, 9))).toEqual({
      status: 404,
      error: 'No se encontró la provisión',
    });
  });

  it('detalle: 400 sin mes; liquidación ajena al mes = mes completo; sin avisos de PILA', async () => {
    const { servicio } = crear();
    expect(await error(servicio.detalle('2026', '13', undefined))).toMatchObject({ status: 400 });
    const r = await servicio.detalle('2026', '12', '999');
    expect(r.seleccion).toBeNull();
    expect(r.avisos_pila).toEqual([]);
    expect(r.difiere_guardado).toBe(true);
    const emp = (r.empleados as Array<Record<string, Record<string, Record<string, unknown>>>>)[0];
    expect(emp?.conceptos?.cesantias?.valor).toBe('83300');
  });

  it('estadísticas y pago a entidades', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.estadisticas(undefined)).toEqual({
      status: 1,
      year: 2026,
      meses: 3,
      prestaciones: '10.5',
      aportes: '2',
      devengado: '100',
      ultimo: 'APR-2026-03',
    });
    const p = await servicio.pagoEntidades(actor, 2026, 12, false);
    expect(p).toMatchObject({
      status: 1,
      mes: 'Diciembre 2026',
      refs_borrador: ['LIQ-2'],
      entidades: [],
      bancos: [{ id: 2, text: 'Bancolombia' }],
      puede_pagar: 0,
    });
    expect(repo.bancos).toHaveBeenCalledWith(1);
  });

  it('el recálculo que llama la nómina nunca rompe el guardado', async () => {
    const { servicio } = crear();
    const ok = new RecalculoProvisionNomina(servicio);
    expect(await ok.recalcularMes(2026, 12, 7, 'delete')).toEqual({
      status: true,
      msg: 'Provisión APR-2026-12 recalculada',
    });
    const falla = new RecalculoProvisionNomina({
      recalcularMes: vi.fn(async () => {
        throw new Error('Operación en curso, intente de nuevo.');
      }),
    } as unknown as ProvisionesService);
    expect(await falla.recalcularMes(2026, 1, 7, 'delete')).toEqual({
      status: false,
      msg: 'No se pudo recalcular la provisión de 2026-01: recalcúlela desde Provisiones.',
    });
  });
  it('prima del semestre pagada con egreso: no se provisiona desde la nómina que llega a la fecha del pago', async () => {
    const nov = {
      ...filaNomina,
      rowid: 2,
      periodo_inicio: '2026-11-16',
      periodo_fin: '2026-11-30',
    };
    const { servicio, repo } = crear({
      filasNomina: vi.fn(async () => [nov, filaNomina]),
      // Pagada con el egreso del 2026-12-10 (NominaContable::primaSemestrePagadaConEgreso)
      pagosPrimaConEgreso: vi.fn(async () => new Map([['3-2026-2', '2026-12-10']])),
    });
    const p = await servicio.provisionesLiquidacion('tx' as never, 10);
    expect(repo.pagosPrimaConEgreso).toHaveBeenCalledWith('tx', [
      { idUsuario: 3, anio: 2026, semestre: 2 },
      { idUsuario: 3, anio: 2026, semestre: 2 },
    ]);
    // Antes del pago sí provisiona (base prestaciones 1.000.000 × 8,33 %)
    expect(p.get(2)?.prima.toString()).toBe('83300');
    // La quincena que termina el 15/12 ya alcanza el pago: $0
    expect(p.get(1)?.prima.toString()).toBe('0');
  });
});
