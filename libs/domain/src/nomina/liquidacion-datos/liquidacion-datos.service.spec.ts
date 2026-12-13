import type { CesantiasService } from '../cesantias/cesantias.service.js';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import type { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import type { LiquidacionDatosRepositorio } from './liquidacion-datos.repositorio.js';
import { LiquidacionDatosBorradorService } from './liquidacion-datos-borrador.service.js';
import { LiquidacionDatosPeriodoService } from './liquidacion-datos-periodo.service.js';
import { LiquidacionDatosRecurrentesService } from './liquidacion-datos-recurrentes.service.js';
import { LiquidacionDatosService } from './liquidacion-datos.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const D = (v: string) => Decimal.desdeTexto(v);

const empleadoBD = {
  rowid: 3,
  nombre: 'Ana Pérez',
  cedula: '123',
  salary: 2500000,
  tipo_contrato: 'Indefinido',
  notlivefar: null,
  id_contrato: '1',
  withholdingpercent: null,
  withholdingmethod: '1',
  housingInterest: null,
  prepaidHealth: null,
  dependents: null,
  ica_uvt: null,
  ica_value: null,
  libranza: '1',
  pensionado: null,
  pensionado_descuenta_salud: '1',
  dias_parcial: null,
  fechaingreso: '2024-02-01',
  dateemploymentend: null,
  statut: 1,
  semana_habil: '2',
  dia_descanso: null,
  es_rotativo: '0',
  fk_centro_costo: null,
};

function crear(sobre: Record<string, unknown> = {}, constantes: Record<string, string> = {}) {
  const repo = {
    tablasExistentes: vi.fn(async (n: string[]) => new Set(n)),
    columnaExiste: vi.fn(async () => true),
    grupoNomina: vi.fn(async () => 9),
    empleadosGrupo: vi.fn(async () => [empleadoBD]),
    empleadosPorId: vi.fn(async () => []),
    libranzas: vi.fn(async () => [
      { rowid: 4, fk_user: 3, valor: '50000.5', cuotas: 10, cuotas_pagadas: 1, pagadas_real: 3 },
    ]),
    bonosVigentes: vi.fn(async () => [
      { idUsuario: 3, id: 2, etiqueta: 'Rodamiento', cuenta: '5105', valor: D('100000') },
      { idUsuario: 3, id: 2, etiqueta: 'Rodamiento', cuenta: '5105', valor: D('50000') },
    ]),
    deduccionesAsignadas: vi.fn(async () => [
      {
        id: 5,
        global: '0',
        idUsuarioCatalogo: null,
        etiqueta: 'Fondo',
        cuenta: '2380',
        valor: '10000',
        idUsuario: 3,
        valorAsignado: '20000',
        desde: '2026-01-01',
        hasta: null,
      },
      {
        id: 5,
        global: '0',
        idUsuarioCatalogo: null,
        etiqueta: 'Fondo',
        cuenta: '2380',
        valor: '10000',
        idUsuario: 3,
        valorAsignado: null,
        desde: '2025-01-01',
        hasta: '2026-07-10',
      },
    ]),
    deduccionesCatalogo: vi.fn(async () => ({
      globales: [
        {
          id: 6,
          global: '1',
          idUsuarioCatalogo: null,
          etiqueta: 'Club',
          cuenta: '',
          valor: '5000',
        },
        {
          id: 5,
          global: '1',
          idUsuarioCatalogo: null,
          etiqueta: 'Fondo',
          cuenta: '2380',
          valor: '1',
        },
      ],
      antiguas: [
        {
          id: 7,
          global: '0',
          idUsuarioCatalogo: '3',
          etiqueta: 'Vieja',
          cuenta: null,
          valor: '700',
          idUsuario: 3,
        },
      ],
    })),
    conceptosConAsignacion: vi.fn(async () => new Set(['3|5'])),
    nombresCuentas: vi.fn(async () => new Map([['2380', 'Acreedores']])),
    jornadasHorario: vi.fn(async () => new Map([[3, { activa: 1, perfil: 'Oficina' }]])),
    centrosCostos: vi.fn(async () => [{ rowid: 1, fk_padre: 0, titulo: 'Ventas' }]),
    valoresAnios: vi.fn(async () => [
      {
        anio_fiscal: 2026,
        salario_minimo: 1423500,
        uvt: 49799,
        uvt_retencion: 95,
        auxilio_transporte: 200000,
      },
      {
        anio_fiscal: 2025,
        salario_minimo: 1300000,
        uvt: 47065,
        uvt_retencion: 95,
        auxilio_transporte: 162000,
      },
    ]),
    liquidacion: vi.fn(async () => ({
      rowid: 12,
      ref: 'NOM-2026-07-II',
      inicio: '2026-07-16',
      pago: '2026-07-30',
      fk_centro_costo: null,
      status: 2,
    })),
    empleadosDeLiquidacion: vi.fn(async () => [3, 8]),
    borrador: vi.fn(async () => []),
    conceptosLiquidacion: vi.fn(async () => []),
    horasDia: vi.fn(async () => []),
    libranzasDescontadas: vi.fn(async () => []),
    festivos: vi.fn(async () => new Festivos()),
    jornadas: vi.fn(async () => new Map()),
    laborablesTurnos: vi.fn(async () => new Map()),
    deduccionesDeViaticos: vi.fn(async () => new Map([[5, 'VIA-0001']])),
    novedadesPeriodo: vi.fn(async () => ({
      inasistencias: [],
      incapacidades: [],
      vacaciones: [],
      licencias: [],
    })),
    vacacionesDelPeriodo: vi.fn(async () => []),
    diasConLicencia: vi.fn(async () => []),
    anticiposVacaciones: vi.fn(async () => []),
    primasSinPagar: vi.fn(
      async () =>
        new Map([
          [3, D('900000')],
          [4, D('100000')],
        ]),
    ),
    primaAnticipada: vi.fn(async () => new Map([[3, D('400000')]])),
    primaPagadaEnOtrasNominas: vi.fn(
      async () =>
        new Map([
          [4, D('150000')],
          [8, D('1')],
        ]),
    ),
    perfilRetencion: vi.fn(async () => ({
      metodo: 1,
      porcentaje: null,
      tipoContrato: 1,
      tarifaConcepto: null,
      fechaIngreso: '2020-01-01',
      dependientes: null,
      interesesVivienda: null,
      medicinaPrepagada: null,
    })),
    sumasLiquidaciones: vi.fn(async () => ({
      devengado: D('0'),
      salud: D('0'),
      pension: D('0'),
      fondo: D('0'),
    })),
    licenciasRetencion: vi.fn(async () => []),
    ...sobre,
  };
  const cesantias = { interesesRegistrados: vi.fn(async () => ({ 3: '123456.78' })) };
  const c = new Map(Object.entries({ TIPO_NOMINA: '2', SEMANA_HABIL: 'L-V', ...constantes }));
  const datos = repo as unknown as LiquidacionDatosRepositorio;
  const base = repo as unknown as BaseNominaRepositorio;
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  const servicio = new LiquidacionDatosService(
    datos,
    base,
    { valores: vi.fn(async () => c) } as unknown as ConstantesService,
    reloj,
    new LiquidacionDatosRecurrentesService(datos, base),
    new LiquidacionDatosBorradorService(datos),
    new LiquidacionDatosPeriodoService(
      datos,
      base,
      reloj,
      cesantias as unknown as CesantiasService,
    ),
  );
  return { repo, servicio, cesantias };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('LiquidacionDatosService (lecturas del liquidador)', () => {
  it('fila de la grilla como buildEmployeeGridRow, con recurrentes, libranza y jornada', async () => {
    const { servicio, repo } = crear();
    const f = await servicio.empleado(actor, 3, '01/07/2026', '15/07/2026');
    expect(repo.empleadosGrupo).toHaveBeenCalledWith(9, 3);
    expect(repo.bonosVigentes).toHaveBeenCalledWith([3], '2026-07-01', '2026-07-15');
    expect(f).toMatchObject({
      rowid: 3,
      nombre: 'Ana Pérez',
      salary: '2500000',
      id_contrato: 1,
      pensionado: 0,
      pensionado_descuenta_salud: 1,
      statut: 1,
      es_rotativo: '0',
      fechaIngreso: '2024-02-01',
      bonosRecurrentes: '150000',
      iac_sched_active: 1,
      iac_sched_label: 'Oficina',
      mostrarRetencion: false,
    });
    expect(f.bonosRecurrentesJson).toEqual({
      2: {
        rowid: 2,
        label: 'Rodamiento',
        value: '150000',
        valueSet: '150000',
        cuenta_contable: '5105',
      },
    });
    expect(f.libranza).toEqual({
      0: { rowid: '4', fk_user: '3', valor: '50000.5', cuotas: '10', cuotas_pagadas: '3' },
      suma: '50000.5',
    });
  });

  it('deducciones recurrentes: vigencias sumadas, globales sin asignación propia y antiguas', async () => {
    const { servicio } = crear();
    const r = await servicio.recurrentesPeriodo({
      fk_users: [3, '3', 0, 'x'],
      inicioPeriodo: '01/07/2026',
      finPeriodo: '15/07/2026',
    });
    expect(Object.keys(r)).toEqual(['3']);
    // 20000 + 10000 (asignada, dos vigencias) + 5000 (global) + 700 (antigua)
    expect(r[3].deduccionesRecurrentes).toBe('35700');
    const j = r[3].deduccionesRecurrentesJson;
    expect(Object.keys(j)).toEqual(['5', '6', '7']);
    expect(j[5]).toMatchObject({
      valueSet: '30000',
      value: '10000',
      fecha_inicio: '2026-01-01',
      bloqueo: 'Cobro del saldo del viático VIA-0001: se gestiona desde Gastos y viáticos.',
      cuenta_nombre: 'Acreedores',
    });
    expect(j[6]).toMatchObject({ valueSet: '5000', cuenta_contable: '', cuenta_nombre: '' });
    expect(j[6]).not.toHaveProperty('bloqueo');
  });

  it('recurrentes sin período: 400; sin Gastos y viáticos no hay bloqueo', async () => {
    const { servicio } = crear({
      deduccionesDeViaticos: vi.fn(async () => new Map<number, string>()),
    });
    expect(await error(servicio.recurrentesPeriodo({ fk_users: [3] }))).toMatchObject({
      status: 400,
    });
    const r = await servicio.recurrentesPeriodo({ fk_users: [3], inicioPeriodo: '16/07/2026' });
    expect(r[3].deduccionesRecurrentesJson[5]).toMatchObject({ bloqueo: '' });
  });

  it('empleado fuera del grupo: se busca por id; si no existe 404', async () => {
    const { servicio, repo } = crear({
      empleadosGrupo: vi.fn(async () => []),
      empleadosPorId: vi.fn(async () => [
        { ...empleadoBD, rowid: 8, libranza: null, statut: null },
      ]),
    });
    const f = await servicio.empleado(actor, 8);
    expect(repo.empleadosPorId).toHaveBeenCalledWith([8]);
    expect(f).toMatchObject({ rowid: 8, libranza: null, statut: 1 });
    // Sin período: vigencia de hoy
    expect(repo.bonosVigentes).toHaveBeenCalledWith([8], '2026-12-08', '2026-12-08');
    const nadie = crear({ empleadosGrupo: vi.fn(async () => []) });
    expect(await error(nadie.servicio.empleado(actor, 99))).toMatchObject({ status: 404 });
  });

  it('pantalla: valores del año, liquidación inicial y configuración', async () => {
    const { servicio, repo } = crear(
      {},
      {
        MAIN_INFO_COSTCENTER: '1',
        SALUD_EMPRESA: '8.5',
        HORAS_MES: '210',
        HORAS_EXTRA_MAX_DIARIA: '0',
        HEREGULAR: '1.25',
      },
    );
    const p = await servicio.pantalla(actor, 12);
    expect(repo.liquidacion).toHaveBeenCalledWith(12);
    expect(p).toMatchObject({
      currentYear: 2026,
      liqInicialId: 12,
      liqInicialRef: 'NOM-2026-07-II',
      mesInicial: 7,
      periodoInicial: 2,
      yearInicial: 2026,
      fechaPagoInicial: '2026-07-30',
      liqInicialReadonly: true,
      semanaHabil: 2,
      payTerm: 2,
      horasMensuales: 210,
      usaCentroCosto: true,
      centrosCostos: [{ rowid: 1, fk_padre: 0, titulo: 'Ventas' }],
      integrosac_activo: false,
    });
    expect(p.configuracion).toMatchObject({
      salarioMinimo: '1423500',
      auxtrans: '200000',
      saludEmpresa: '0.085',
      heRegular: '1.25',
      horasExtraMaxDiaria: '2',
      horaNocturnaInicio: 21,
      retencionModoQuincenal: 'dividida',
    });
    expect(Object.keys(p.configPorAnio).sort()).toEqual(['2025', '2026']);
    expect(p.aData).toHaveLength(1);
    // Hoy (2026-12-08) la ley dice nocturno desde las 19:00 y 42 h (210 h/mes): sin
    // HORA_NOCTURNA_INICIO no hay aviso de jornada nocturna; HORAS_MES 210 coincide
    expect(p.advertenciasHorasExtra).toEqual([]);
  });

  it('pantalla: avisa la configuración de horas extra que no coincide con la ley', async () => {
    const { servicio } = crear(
      {},
      { HORA_NOCTURNA_INICIO: '21', HORAS_MES: '240', JORNADA_MAXIMA_SEMANAL: '46' },
    );
    const p = await servicio.pantalla(actor, 0);
    expect(p.advertenciasHorasExtra).toHaveLength(3);
    expect(p.advertenciasHorasExtra[0]).toContain('21:00–06:00');
    expect(p.advertenciasHorasExtra[0]).toContain('19:00–06:00');
    // Solo aviso: el liquidador sigue recibiendo la configuración
    expect(p.configuracion.horaNocturnaInicio).toBe(21);
  });

  it('pantalla sin valores del año: constantes; sin grupo de nómina: sin empleados', async () => {
    const { servicio } = crear(
      { valoresAnios: vi.fn(async () => []), grupoNomina: vi.fn(async () => null) },
      { SALARIO_MINIMO: '1300000', SALUD_EMPRESA: '0' },
    );
    const p = await servicio.pantalla(actor, 0);
    expect(p.configuracion.salarioMinimo).toBe('1300000');
    expect(p.configuracion.saludEmpresa).toBe('0.085');
    expect(p.configPorAnio).toEqual({
      2026: { salarioMinimo: '1300000', auxilioTransporte: '0', uvt: '0', uvtRetencion: '0' },
    });
    expect(p.aData).toEqual([]);
    expect(p.liqInicialId).toBe(0);
  });

  it('empleados de una liquidación: forzados, aunque ya no estén', async () => {
    const { servicio, repo } = crear({
      empleadosPorId: vi.fn(async () => [empleadoBD]),
    });
    const r = await servicio.empleadosLiquidacion(12, '16/07/2026', '31/07/2026');
    expect(repo.empleadosPorId).toHaveBeenCalledWith([3, 8]);
    expect(r[0]).not.toHaveProperty('iac_sched_active');
    expect(await servicio.empleadosLiquidacion(0)).toEqual([]);
  });

  it('borrador: valores guardados, ocasionales, ajuste de días y libranza de la validada', async () => {
    const { servicio, repo } = crear({
      borrador: vi.fn(async () => [
        {
          fk_nomina: 50,
          fk_user: 3,
          basico: '2500000.00',
          periodo_inicio: '2026-07-01',
          periodo_fin: '2026-07-15',
          no_horas_extras_diurnas: '2.50',
          horas_extras_diurnas: '32552',
          deduccion_ocasional: null,
          status_liquidacion: 2,
        },
      ]),
      conceptosLiquidacion: vi.fn(async () => [
        {
          fk_nomina: 50,
          tipo: 'bono',
          concepto: 'Meta',
          valor: '30000',
          cuenta_contable: '2380',
          fk_concepto: null,
        },
        {
          fk_nomina: 50,
          tipo: 'bono',
          concepto: 'Del catálogo',
          valor: '1',
          cuenta_contable: '',
          fk_concepto: 4,
        },
        {
          fk_nomina: 50,
          tipo: 'ajuste_dia',
          concepto: 'Viejo',
          valor: '1',
          cuenta_contable: null,
          fk_concepto: null,
        },
        {
          fk_nomina: 50,
          tipo: 'ajuste_dia',
          concepto: 'Llegó tarde',
          valor: '2',
          cuenta_contable: null,
          fk_concepto: null,
        },
        {
          fk_nomina: 50,
          tipo: 'ajuste_dia',
          concepto: 'Cero',
          valor: '0',
          cuenta_contable: null,
          fk_concepto: null,
        },
      ]),
      horasDia: vi.fn(async () => [
        { fk_nomina: 50, fecha: '2026-07-03', horas: '2.50', tipo: 'diurna' },
      ]),
      libranzasDescontadas: vi.fn(async () => [
        { fk_nomina: 50, rowid: 4, descripcion: 'Banco', cuotas: 10, valor: '50000' },
      ]),
    });
    const r = await servicio.borrador(12, 3);
    expect(repo.borrador).toHaveBeenCalledWith(12, 3);
    expect(r[3]).toMatchObject({
      salary: '2500000',
      diurna: '2.5',
      diurnaTotal: '32552',
      deduccionOcasional: '0',
      bonosOcasionalesJson: [
        { concepto: 'Meta', valor: '30000', cuenta: '2380', cuentaNombre: 'Acreedores' },
      ],
      deduccionesOcasionalesJson: [],
      heDetalle: [{ fecha: '2026-07-03', horas: '2.5', tipo: 'diurna' }],
      ajusteDias: { dias: '2', motivo: 'Llegó tarde', periodo: '1/7/2026|15/7/2026' },
      libranza: {
        0: { rowid: 4, descripcion: 'Banco', cuotas: '10', valor: '50000' },
        suma: '50000',
      },
    });
    expect(await servicio.borrador(0, null)).toEqual({});
  });

  it('primas del semestre menos anticipos y lo pagado en otras nóminas', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.primas({ inicioPeriodo: '16/06/2026' })).toEqual({ 3: '500000', 4: '0' });
    expect(repo.primasSinPagar).toHaveBeenCalledWith(2026, 1);
    expect(repo.primaPagadaEnOtrasNominas).toHaveBeenCalledWith(2026, 1, '2026-06-16');
    expect(await servicio.primas({})).toEqual({});
  });

  it('intereses de cesantías: del año anterior al período (o a hoy), en pesos enteros', async () => {
    const { servicio, cesantias } = crear();
    expect(await servicio.interesesCesantias({ inicioPeriodo: '16/01/2026' })).toEqual({
      3: '123456',
    });
    expect(cesantias.interesesRegistrados).toHaveBeenLastCalledWith(2025);
    await servicio.interesesCesantias({});
    expect(cesantias.interesesRegistrados).toHaveBeenLastCalledWith(2025);
  });

  it('desglose: sin empleados o período inválido no consulta; rotativos con Turnos', async () => {
    const { servicio, repo } = crear({
      jornadas: vi.fn(
        async () =>
          new Map([
            [3, { semanaHabil: 1, diaDescanso: null, esRotativo: true }],
            [4, { semanaHabil: 1, diaDescanso: null, esRotativo: false }],
          ]),
      ),
    });
    expect(
      await servicio.desglose({
        idUsers: '',
        inicioPeriodo: '01/07/2026',
        finPeriodo: '02/07/2026',
      }),
    ).toEqual({});
    expect(
      await servicio.desglose({ idUsers: '3', inicioPeriodo: 'x', finPeriodo: '02/07/2026' }),
    ).toEqual({});
    const r = await servicio.desglose({
      idUsers: '3, 4,3',
      inicioPeriodo: '01/07/2026',
      finPeriodo: '02/07/2026',
    });
    expect(repo.laborablesTurnos).toHaveBeenCalledWith([3], '2026-07-01', '2026-07-02', true);
    expect(repo.festivos).toHaveBeenCalledWith([2026]);
    expect(Object.keys(r)).toEqual(['3', '4']);
    expect(r[4]['2026-07-01']).toBe('trabajado');
  });

  it('vacaciones: período obligatorio; anticipos solo si están las tablas', async () => {
    const { servicio } = crear();
    expect(await error(servicio.vacaciones({ inicioPeriodo: '01/07/2026' }))).toMatchObject({
      status: 400,
    });
    const conVac = crear({
      vacacionesDelPeriodo: vi.fn(async () => [
        {
          id: 7,
          idUsuario: 3,
          inicio: '2026-07-06',
          fin: '2026-07-10',
          trabajadas: false,
          valor: '0',
          dias: '5',
          semanaHabil: 2,
          diaDescanso: null,
          esRotativo: false,
        },
      ]),
      diasConLicencia: vi.fn(async () => [
        { fk_user: 3, ini: '2026-07-09', regreso: '2026-07-11' },
      ]),
      tablasExistentes: vi.fn(async () => new Set<string>()),
    });
    const r = await conVac.servicio.vacaciones({
      inicioPeriodo: '01/07/2026',
      finPeriodo: '15/07/2026',
    });
    expect(conVac.repo.anticiposVacaciones).not.toHaveBeenCalled();
    // 6..10 sin 9 y 10 (licencia)
    expect(r[3]).toMatchObject({ dias: 3, dias_habiles: 3 });
  });

  it('retención: sin perfil, procedimiento 1 con licencias del mes y año del período', async () => {
    const sin = crear({ perfilRetencion: vi.fn(async () => null) });
    expect(
      await sin.servicio.retencion(3, {
        withholdingmethod: '1',
        inicioPeriodo: '16/06/2025',
        finPeriodo: '30/06/2025',
      }),
    ).toEqual({ withholdingmethod: '1' });

    const { servicio, repo } = crear({
      licenciasRetencion: vi.fn(async () => [
        { ida: '2025-06-20 00:00:00', vuelta: '2025-06-23 00:00:00' },
      ]),
    });
    const r = await servicio.retencion(3, {
      withholdingmethod: '1',
      health: '100,000',
      pension: '100000',
      fondoSolidaridad: '',
      month: '6',
      period: '2',
      inicioPeriodo: '16/06/2025',
      finPeriodo: '30/06/2025',
      periodSalary: '2500000.9',
      ispercent: '',
      tipo_contrato: '1',
    });
    expect(repo.licenciasRetencion).toHaveBeenCalledWith(3, '2025-06-15', '2025-06-30');
    expect(repo.sumasLiquidaciones).toHaveBeenCalledWith(3, {
      desde: '2025-01-01',
      hasta: '2025-12-31',
    });
    expect(r).toMatchObject({
      allsalaries: '2500000',
      allhealth: '100000',
      diasLicencia: 3,
      biannual: true,
      monthsQty: 6,
      allsalariesBiannual: '2500000',
    });
    expect(await error(servicio.retencion(3, { inicioPeriodo: '16/06/2025' }))).toMatchObject({
      status: 400,
    });
  });

  it('retención procedimiento 2: acumula el año antes del período', async () => {
    const { servicio, repo } = crear({
      perfilRetencion: vi.fn(async () => ({
        metodo: 2,
        porcentaje: '7.5',
        tipoContrato: 1,
        tarifaConcepto: null,
        fechaIngreso: '2020-01-01',
        dependientes: null,
        interesesVivienda: null,
        medicinaPrepagada: null,
      })),
    });
    const r = await servicio.retencion(3, {
      inicioPeriodo: '01/03/2026',
      finPeriodo: '15/03/2026',
      periodSalary: '1000',
    });
    expect(repo.sumasLiquidaciones).toHaveBeenCalledWith(3, { anio: 2026, antesDe: '2026-03-01' });
    expect(repo.licenciasRetencion).not.toHaveBeenCalled();
    expect(r).toMatchObject({ allsalaries: '1000', withholdingpercent: '7.5', biannual: false });
  });

  it('festivos del año guardados', async () => {
    const { servicio } = crear({
      festivos: vi.fn(async () => new Festivos(new Map([['2026-07-20', 'Independencia']]))),
    });
    expect(await servicio.festivos(2026)).toEqual({ '2026-07-20': 'Independencia' });
    expect(await servicio.festivos(2027)).toEqual({});
    expect(await error(servicio.festivos(12))).toMatchObject({ status: 400 });
  });
});
