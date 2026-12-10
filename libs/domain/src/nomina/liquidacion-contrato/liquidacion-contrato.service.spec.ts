import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { PeriodosCerradosService } from '@erp/domain/contabilidad';
import type { ConstantesService } from '@erp/domain/configuracion';
import { type AppConfig, Decimal } from '@erp/shared';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { CalculoTurnosService } from '../turnos/calculo-turnos.service.js';
import type { LiquidacionContratoRepositorio } from './liquidacion-contrato.repositorio.js';
import { LiquidacionContratoService, mesesAntes } from './liquidacion-contrato.service.js';

const actor = { id: 5, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const D = (v: string | number) => Decimal.desdeTexto(String(v));

function crear(sobre: Record<string, unknown> = {}) {
  const guardada = {
    estado: 0,
    razon: 'Renuncia',
    fecha: '2026-03-15 17:00:00',
    inicioSociales: null,
    promedioVariable: null,
    pendientes: D(0),
    bono: D(0),
    idEgreso: null,
    idNota: null,
    ajustes: null,
  };
  const repo = {
    ejecutorLectura: () => 'db',
    tieneAjustes: vi.fn(async () => true),
    empleado: vi.fn(async () => ({
      id: 3,
      nombre: 'Ana',
      salario: D(2_000_000),
      cargo: null,
      cedula: null,
      fechaIngreso: '2025-07-01',
      tipoContrato: 104,
      viveCerca: false,
      pensionado: false,
      esRotativo: false,
    })),
    guardada: vi.fn(async () => guardada),
    fechasNomina: vi.fn(async () => ({ primera: '2025-07-01', ultima: '2026-02-28' })),
    ultimoAnioCesantias: vi.fn(async () => 2025),
    variableNominas: vi.fn(async () => ({
      totalHoras: D(0),
      totalComision: D(0),
      totalDias: D(0),
      nominas: 0,
      desde: null,
      hasta: null,
    })),
    promedioNeto: vi.fn(async () => null),
    novedadesPeriodo: vi.fn(async () => ({
      incapacidades: [],
      licencias: [],
      inasistencias: [],
      vacaciones: [],
    })),
    nominaPagada: vi.fn(async () => ({ salario: D(0), auxilio: D(0), licencia: D(0) })),
    novedadesNoComputables: vi.fn(async () => []),
    vacacionesTomadas: vi.fn(async () => D(0)),
    pagadoEnNominas: vi.fn(async () => D(0)),
    primaRegistrada: vi.fn(async () => null),
    primaAnticipada: vi.fn(async () => D(0)),
    fechaUltimaPrima: vi.fn(async () => null),
    ultimoLote: vi.fn(async () => 40),
    fechasAsientoNomina: vi.fn(async () => ['2026-02-28']),
    aprobar: vi.fn(async () => undefined),
    reiniciar: vi.fn(async () => undefined),
    ...sobre,
  };
  const parametros = {
    parametros: vi.fn(async () => ({ tipoNomina: 3, horasMes: 240 })),
  } as unknown as ParametrosNominaService;
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['SALARIO_MINIMO', '1500000'],
          ['AUXILIO_TRANSPORTE', '200000'],
        ]),
    ),
  } as unknown as ConstantesService;
  const turnos = {
    recargosRotativos: vi.fn(async () => ({})),
  } as unknown as CalculoTurnosService;
  const periodos = {
    validarFecha: vi.fn(async () => null),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new LiquidacionContratoService(
    repo as unknown as LiquidacionContratoRepositorio,
    parametros,
    constantes,
    turnos,
    periodos as unknown as PeriodosCerradosService,
    transacciones,
    { ahora: () => new Date(2026, 2, 20, 9, 30, 0) },
    { dolibarrDocumentsRoot: '/tmp/no-existe-erp-test' } as unknown as AppConfig,
  );
  return { repo, periodos, servicio, turnos };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('LiquidacionContratoService', () => {
  it('meses antes (fin de mes)', () => {
    expect(mesesAntes('2026-03-15', 12)).toBe('2025-03-15');
    expect(mesesAntes('2026-03-31', 1)).toBe('2026-02-28');
    expect(mesesAntes('2026-08-31', 6)).toBe('2026-02-28');
  });

  it('liquida con la fecha guardada del último PDF y lee el período sin pagar', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.liquidacion(actor, 3, {});
    expect(r.fecha_termina_contrato).toBe('2026-03-15');
    expect(repo.novedadesPeriodo).toHaveBeenCalledWith('db', 3, '2026-03-01', '2026-03-15');
    expect(repo.variableNominas).toHaveBeenCalledWith('db', 3, '2025-03-15', '2026-03-15');
    expect(r.resumen_liquidacion.neto).toBe('2656457');
  });

  it('dice si ya hay una liquidación aprobada y si ya tiene egreso (campo nuevo)', async () => {
    const aprobada = await crear().servicio.liquidacion(actor, 3, {});
    expect(aprobada.aprobacion).toEqual({
      aprobada: true,
      razon: 'Renuncia',
      fecha: '2026-03-15 17:00:00',
      con_egreso: false,
    });
    const sin = crear({
      guardada: vi.fn(async () => ({
        estado: null,
        razon: 'vieja',
        fecha: '2026-03-15 17:00:00',
        inicioSociales: null,
        promedioVariable: null,
        pendientes: D(0),
        bono: D(0),
        idEgreso: null,
        idNota: null,
        ajustes: null,
      })),
    });
    expect((await sin.servicio.liquidacion(actor, 3, {})).aprobacion).toEqual({
      aprobada: false,
      razon: null,
      fecha: null,
      con_egreso: false,
    });
  });

  it('la fecha de la consulta gana (también como timestamp)', async () => {
    const { servicio } = crear();
    const r = await servicio.liquidacion(actor, 3, { finContrato: '2026-03-10' });
    expect(r.fecha_termina_contrato).toBe('2026-03-10');
    const t = Math.floor(new Date(2026, 2, 12, 12, 0, 0).getTime() / 1000);
    const r2 = await servicio.liquidacion(actor, 3, { finContrato: String(t) });
    expect(r2.fecha_termina_contrato).toBe('2026-03-12');
  });

  it('lo pagado en nómina por vacaciones se cuenta desde la fecha "desde" de vacaciones', async () => {
    const { servicio, repo } = crear();
    await servicio.liquidacion(actor, 3, {});
    expect(repo.pagadoEnNominas).toHaveBeenCalledWith(
      'db',
      3,
      'valor_vacaciones_periodo',
      '2025-07-01',
    );
    repo.pagadoEnNominas.mockClear();
    repo.vacacionesTomadas.mockClear();
    await servicio.liquidacion(actor, 3, { desdeVacaciones: '2026-01-01' });
    expect(repo.vacacionesTomadas).toHaveBeenCalledWith('db', 3, '2026-01-01');
    expect(repo.pagadoEnNominas).toHaveBeenCalledWith(
      'db',
      3,
      'valor_vacaciones_periodo',
      '2026-01-01',
    );
  });

  it('empleado de otra entidad o inexistente: 404', async () => {
    const { servicio } = crear({ empleado: vi.fn(async () => null) });
    expect(await error(servicio.liquidacion(actor, 9, {}))).toMatchObject({ status: 404 });
  });

  it('si Turnos falla, liquida sin horas', async () => {
    const { servicio, turnos } = crear();
    vi.mocked(turnos.recargosRotativos).mockRejectedValueOnce(new Error('sin tabla'));
    const r = await servicio.liquidacion(actor, 3, {});
    expect(r.valor_horas_extras).toBe('0');
  });

  it('aprobar guarda los valores y los ajustes, y recalcula con lo aprobado', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.aprobar(actor, 3, {
      razon: ' Renuncia ',
      finContrato: '2026-03-15T17:00',
      pendientes: '50000',
      bono: 10000,
      promedioVariable: '0',
      desdePrima: '2026-01-01',
      sinJustaCausa: 'true',
    });
    expect(repo.guardada).toHaveBeenCalledWith('tx', 3, true, true);
    expect(repo.aprobar).toHaveBeenCalledWith('tx', 3, {
      razon: 'Renuncia',
      fecha: '2026-03-15 17:00:00',
      pendientes: '50000',
      bono: '10000',
      promedioVariable: '0',
      inicioSociales: null,
      ajustes: JSON.stringify({
        horas_extras: null,
        fechas: { prima: '2026-01-01' },
        retiro: { sin_justa_causa: true, fin_pactado: null },
      }),
    });
    expect(r.pdf_pendiente).toBe(true);
    expect(r.liquidacion.razon).toBe('Renuncia');
  });

  it('aprobar sin inicio de prestaciones aprueba lo que se calculó (Corrige Dolibarr)', async () => {
    // Ingreso en 2024 y primera nómina en el sistema en 2025-07: el cálculo usa la primera nómina.
    // El PHP guardaba la fecha de ingreso y, al reabrir, la aprobada salía con otros valores.
    let guardado: Record<string, unknown> = {
      estado: null,
      razon: null,
      fecha: null,
      inicioSociales: null,
      promedioVariable: null,
      pendientes: D(0),
      bono: D(0),
      idEgreso: null,
      idNota: null,
      ajustes: null,
    };
    const { servicio } = crear({
      empleado: vi.fn(async () => ({
        id: 3,
        nombre: 'Ana',
        salario: D(2_000_000),
        cargo: null,
        cedula: null,
        fechaIngreso: '2024-03-01',
        tipoContrato: 104,
        viveCerca: false,
        pensionado: false,
        esRotativo: false,
      })),
      ultimoAnioCesantias: vi.fn(async () => null),
      guardada: vi.fn(async () => guardado),
      aprobar: vi.fn(async (_tx: unknown, _id: number, v: Record<string, string | null>) => {
        guardado = {
          ...guardado,
          estado: 0,
          razon: v.razon,
          fecha: v.fecha,
          inicioSociales: v.inicioSociales,
          promedioVariable: D(v.promedioVariable ?? '0'),
          pendientes: D(v.pendientes ?? '0'),
          bono: D(v.bono ?? '0'),
          ajustes: v.ajustes,
        };
      }),
    });
    const vista = await servicio.liquidacion(actor, 3, { finContrato: '2026-03-15' });
    const r = await servicio.aprobar(actor, 3, {
      razon: 'Renuncia',
      finContrato: '2026-03-15T00:00',
    });
    expect(guardado.inicioSociales).toBeNull();
    expect(r.liquidacion.resumen_liquidacion).toEqual(vista.resumen_liquidacion);
    const reabierta = await servicio.liquidacion(actor, 3, {});
    expect(reabierta.resumen_liquidacion).toEqual(vista.resumen_liquidacion);
  });

  it('aprobar con egreso ya registrado: 409; datos inválidos: 400', async () => {
    const { servicio, repo } = crear({
      guardada: vi.fn(async () => ({ idEgreso: 77, ajustes: null })),
    });
    expect(await error(servicio.aprobar(actor, 3, { razon: 'x' }))).toMatchObject({ status: 409 });
    expect(repo.aprobar).not.toHaveBeenCalled();
    const otro = crear();
    expect(
      await error(otro.servicio.aprobar(actor, 3, { finContrato: '2026-02-30T10:00' })),
    ).toMatchObject({ status: 400 });
    expect(await error(otro.servicio.aprobar(actor, 3, { razon: 'r'.repeat(301) }))).toMatchObject({
      status: 400,
    });
  });

  it('reiniciar: limpia la aprobación si no hay egreso', async () => {
    const { servicio, repo, periodos } = crear();
    expect(await servicio.reiniciar(actor, 3)).toEqual({
      message: 'Liquidación regenerada',
      status: 200,
    });
    expect(periodos.validarFecha).toHaveBeenCalledWith(
      1,
      '2026-02-28',
      'nomina',
      'reiniciar esta liquidación',
      expect.objectContaining({ idUsuario: 5, idDoc: 40 }),
    );
    expect(repo.reiniciar).toHaveBeenCalledWith('tx', 3, true);
  });

  it('reiniciar: periodo contable cerrado o liquidación con egreso: 409', async () => {
    const cerrado = crear();
    cerrado.periodos.validarFecha.mockResolvedValueOnce('Periodo cerrado' as never);
    expect(await error(cerrado.servicio.reiniciar(actor, 3))).toEqual({
      status: 409,
      error: 'Periodo cerrado',
    });
    expect(cerrado.repo.reiniciar).not.toHaveBeenCalled();
    const pagada = crear({ guardada: vi.fn(async () => ({ idEgreso: 77, ajustes: null })) });
    expect(await error(pagada.servicio.reiniciar(actor, 3))).toMatchObject({ status: 409 });
    expect(pagada.repo.reiniciar).not.toHaveBeenCalled();
  });
});
