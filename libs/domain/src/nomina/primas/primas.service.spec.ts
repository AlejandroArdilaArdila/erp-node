import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import type { EmpleadoPrima, PrimaCreadaFila, PrimasRepositorio } from './primas.repositorio.js';
import type { FilaNominaPrima } from './primas.js';
import { PrimasService } from './primas.service.js';

const actor = { id: 9, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const d = (v: number | string) => Decimal.desdeTexto(String(v));

const ana: EmpleadoPrima = {
  id: 3,
  nombre: 'Ana Pérez',
  genero: 'woman',
  salario: d(2_000_000),
  ingreso: '2020-01-01',
  cedula: '123',
  viveCerca: false,
  tipoContrato: 104,
};

const semestre1: FilaNominaPrima[] = ['01', '02', '03', '04', '05', '06'].flatMap((m) =>
  ['01', '16'].map((q) => ({
    inicio: `2026-${m}-${q}`,
    fin: `2026-${m}-${q === '01' ? '15' : '30'}`,
    dias: 15,
    devengado: d(1_100_000),
    vacaciones: d(0),
    prima: d(0),
    auxilio: d(100_000),
    basico: d(2_000_000),
  })),
);

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    pendientesDeRegistrar: vi.fn(async () => ({ filas: [ana], total: 1 })),
    empleadoPorId: vi.fn(async () => ana),
    nominas: vi.fn(async () => new Map([[3, semestre1]])),
    noComputables: vi.fn(async () => ({ inasistencias: new Map(), licencias: new Map() })),
    vacaciones: vi.fn(async () => new Map()),
    bonosRecurrentes: vi.fn(async () => new Map()),
    anticiposVigentes: vi.fn(async () => new Map()),
    anticipos: vi.fn(async () => new Map()),
    primasCreadas: vi.fn(async () => new Map()),
    valoresAnio: vi.fn(async () => ({ smmlv: d(1_750_905), auxilio: d(249_095) })),
    conPrimaRegistrada: vi.fn(async () => new Set<number>()),
    bloquearUsuarios: vi.fn(async () => undefined),
    insertarPrima: vi.fn(async () => 41),
    cuentaConcepto: vi.fn(async () => ({ debito: '261005', credito: '510536', centroCosto: 2 })),
    rolDe: vi.fn(async () => ({ nombre: 'Ana Pérez', idRol: 4, rol: 'Ventas' })),
    saldoProvision: vi.fn(async () => d(400_000)),
    pendientesDeEgreso: vi.fn(async () => ({ filas: [], total: 0 })),
    historial: vi.fn(async () => ({ grupos: [], total: 0 })),
    detalleHistorial: vi.fn(async () => []),
    primasDelSemestre: vi.fn(async () => ({ ids: [1, 2], conEgresoValidado: 0 })),
    borrarPrimas: vi.fn(async () => 2),
    empleadosAnticipos: vi.fn(async () => ({ filas: [ana], total: 1 })),
    metodosPago: vi.fn(async () => []),
    empleadosDelGrupo: vi.fn(async () => 12),
    resumenSemestre: vi.fn(async () => ({
      registros: 5,
      pendientes: 2,
      valorPendiente: d(1_234_567),
    })),
    ...sobre,
  };
  // valoresAnio vive en ParametrosNominaService; se arma con el de `sobre` para poder cambiarlo
  const { valoresAnio, ...delRepo } = repo;
  const parametros = { idGrupoNomina: vi.fn(async () => 7), valoresAnio };
  const soportes = { foto: vi.fn(async () => 'ana_mini.jpg') };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new PrimasService(
    delRepo as unknown as PrimasRepositorio,
    parametros as unknown as ParametrosNominaService,
    soportes as unknown as SoportesNovedadService,
    transacciones,
    { ahora: () => new Date(2027, 0, 10, 8, 0, 0) },
  );
  return { repo: delRepo, parametros, servicio, transacciones };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('PrimasService (api_primas)', () => {
  it('grilla de pendientes: días, base con auxilio y prima', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.pendientesDeRegistrar(actor, { year: 2026, semestre: 1 });
    expect(repo.pendientesDeRegistrar).toHaveBeenCalledWith(
      7,
      { desde: '2026-01-01', hasta: '2026-06-30', anio: 2026, semestre: 1 },
      { desde: 0, cantidad: 100 },
    );
    expect(r.count).toBe(1);
    expect(r.rowData[0]).toMatchObject({
      u_rowid: 3,
      photo_name: 'ana_mini.jpg',
      u_salary: '2000000',
      auxilio_transporte: '249095',
      base_calculo: '2249095',
      dias_trabajados: 180,
      dias_liquidados: 180,
      // 2.249.095 × 180 / 360 = 1.124.547,5
      pagoPrima: '1124548',
      periodo: 'Enero - Junio 2026',
      has_variation: false,
    });
  });

  it('sin grupo de nómina no hay empleados; año o semestre inválidos 400', async () => {
    const { servicio, parametros } = crear();
    parametros.idGrupoNomina.mockResolvedValueOnce(null as unknown as number);
    expect(await servicio.pendientesDeRegistrar(actor, { year: 2026, semestre: 1 })).toEqual({
      rowData: [],
      count: 0,
    });
    expect(await error(servicio.pendientesDeRegistrar(actor, { semestre: 3 }))).toMatchObject({
      status: 400,
    });
    expect(await error(servicio.pendientesDeRegistrar(actor, { year: 'x' }))).toMatchObject({
      status: 400,
    });
  });

  it('registrar: recalcula en el servidor y guarda con fecha dentro del semestre', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.registrar(actor, {
      year: 2026,
      semestre: 1,
      // Lo que manda el navegador (prima, días) se ignora; la base igual a la calculada no es manual
      aData: [{ idUser: 3, base: 2249095, workedDays: 999, prima: 1, annotation: 'Nota' }],
    });
    expect(r).toEqual({ status: 200, message: 'Primas registradas correctamente', registradas: 1 });
    expect(repo.bloquearUsuarios).toHaveBeenCalledWith('tx', [3]);
    expect(repo.conPrimaRegistrada).toHaveBeenCalledWith([3], 2026, 1, 'tx', true);
    expect(repo.insertarPrima).toHaveBeenCalledWith('tx', {
      idAutor: 9,
      semestre: 1,
      idUsuario: 3,
      fecha: '2026-06-30',
      tms: '2027-01-10 08:00:00',
      acumulado: d(2_249_095),
      dias: 180,
      valor: d(1_124_548),
      base: d(2_249_095),
      novedades: 'Nota',
    });
  });

  it('registrar con base manual', async () => {
    const { servicio, repo } = crear();
    await servicio.registrar(actor, {
      year: 2026,
      semestre: 1,
      aData: [{ idUser: 3, base: '3000000' }],
    });
    expect(repo.insertarPrima).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ base: d(3_000_000), valor: d(1_500_000) }),
    );
  });

  it('registrar: ya registrada o sin causar 409; ya registrada en la transacción 409', async () => {
    const { servicio, repo } = crear({
      pendientesDeRegistrar: vi.fn(async () => ({ filas: [], total: 0 })),
    });
    expect(
      await error(servicio.registrar(actor, { year: 2026, semestre: 1, aData: [{ idUser: 3 }] })),
    ).toMatchObject({ status: 409 });
    expect(repo.insertarPrima).not.toHaveBeenCalled();

    const otra = crear({ conPrimaRegistrada: vi.fn(async () => new Set([3])) });
    expect(
      await error(
        otra.servicio.registrar(actor, { year: 2026, semestre: 1, aData: [{ idUser: 3 }] }),
      ),
    ).toEqual({
      status: 409,
      error: 'El empleado ID 3 ya tiene prima registrada para el semestre 1 de 2026.',
    });
    expect(otra.repo.insertarPrima).not.toHaveBeenCalled();
  });

  it('registrar: sin cuenta de Primas consolidadas en el rol 400; lote o base inválidos 400', async () => {
    const { servicio } = crear({ cuentaConcepto: vi.fn(async () => null) });
    expect(
      await error(servicio.registrar(actor, { year: 2026, semestre: 1, aData: [{ idUser: 3 }] })),
    ).toEqual({
      status: 400,
      error:
        'El rol de nómina "Ventas" (de Ana Pérez) no tiene cuenta débito para el concepto "Primas consolidadas"; configúrala en la configuración contable de Nómina.',
    });
    const ok = crear();
    expect(
      await error(ok.servicio.registrar(actor, { year: 2026, semestre: 1, aData: [] })),
    ).toMatchObject({
      status: 400,
    });
    expect(
      await error(
        ok.servicio.registrar(actor, {
          year: 2026,
          semestre: 1,
          aData: [{ idUser: 3, base: 'abc' }],
        }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        ok.servicio.registrar(actor, { year: 2026, semestre: 1, aData: [{ idUser: 'x' }] }),
      ),
    ).toMatchObject({ status: 400 });
  });

  it('eliminar: borra el semestre; con egreso validado 409; sin primas 404', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminar(actor, { year: 2026, semester: 1 })).toEqual({
      status: 1,
      msg: 'Registros eliminados correctamente (2)',
    });
    expect(repo.borrarPrimas).toHaveBeenCalledWith('tx', [1, 2]);
    const validada = crear({
      primasDelSemestre: vi.fn(async () => ({ ids: [1], conEgresoValidado: 1 })),
    });
    expect(
      await error(validada.servicio.eliminar(actor, { year: 2026, semester: 1 })),
    ).toMatchObject({
      status: 409,
    });
    expect(validada.repo.borrarPrimas).not.toHaveBeenCalled();
    const vacio = crear({
      primasDelSemestre: vi.fn(async () => ({ ids: [], conEgresoValidado: 0 })),
    });
    expect(await error(vacio.servicio.eliminar(actor, { year: 2026, semester: 1 }))).toMatchObject({
      status: 404,
    });
    expect(await error(servicio.eliminar(actor, {}))).toMatchObject({ status: 400 });
  });

  it('pendientes de egreso: saldo después de anticipos', async () => {
    const { servicio } = crear({
      pendientesDeEgreso: vi.fn(async () => ({
        total: 1,
        filas: [
          {
            id: 12,
            idUsuario: 3,
            nombre: 'Ana Pérez',
            genero: null,
            semestre: 1,
            anio: 2026,
            dias: 180,
            base: d(2_000_000),
            valor: d(1_000_000),
            anticipado: d(300_000),
            idEgreso: 0,
          },
        ],
      })),
    });
    const r = await servicio.pendientesDeEgreso(actor, {});
    expect(r.count).toBe(1);
    expect(r.rowData[0]).toMatchObject({ pri_ref: 'PRI-00012', valor_prima: '700000' });
    expect(await error(servicio.pendientesDeEgreso(actor, { where: 'x' }))).toMatchObject({
      status: 400,
    });
  });

  it('historial: agrupa el detalle por semestre', async () => {
    const { servicio } = crear({
      historial: vi.fn(async () => ({
        total: 1,
        grupos: [{ anio: 2026, semestre: 1, valor: d(5_000_000), empleados: 2 }],
      })),
      detalleHistorial: vi.fn(async () => [
        {
          id: 1,
          idUsuario: 3,
          nombre: 'Ana',
          cedula: '1',
          ingreso: '2020-01-01',
          dias: 180,
          base: d(1),
          valor: d(2),
          tms: null,
          idEgreso: 0,
          estadoEgreso: null,
          refEgreso: null,
          anio: 2026,
          semestre: 1,
        },
      ]),
    });
    const r = await servicio.historial(actor, { year: 2026 });
    expect(r.rowData[0]).toMatchObject({
      ref: '2026-1',
      valor_prima: '5000000',
      total_empleados: 2,
    });
    expect(r.rowData[0]?.usuarios).toHaveLength(1);
  });

  it('anticipos: causado al corte, anticipado y disponible', async () => {
    const { servicio, repo } = crear({
      anticiposVigentes: vi.fn(async () => new Map([[3, d(200_000)]])),
    });
    const r = await servicio.anticipos(actor, { year: 2026, semestre: 2 });
    // Hoy (10/01/2027) es posterior al semestre: corte = 31/12/2026
    expect(r.corte).toBe('2026-12-31');
    expect(repo.empleadosAnticipos).toHaveBeenCalledWith(7, '2026-12-31', {
      desde: 0,
      cantidad: 50,
      orden: null,
      filtros: [],
    });
    expect(r.rowData[0]).toMatchObject({ fk_user: 3, anticipado: '200000', liquidada: false });
    expect(r.rowData[0]?.prima_creada).toBeNull();
  });

  it('anticipos: la prima creada y sin pagar se ofrece para pagar con egreso (31d7b63)', async () => {
    const creada = {
      id: 12,
      valor: d(1_500_000),
      dias: 180,
      pagada: false,
      refEgreso: null,
      enNomina: 0,
    };
    const caso = async (p: PrimaCreadaFila) => {
      const { servicio } = crear({
        anticiposVigentes: vi.fn(async () => new Map([[3, d(300_000)]])),
        conPrimaRegistrada: vi.fn(async () => new Set([3])),
        primasCreadas: vi.fn(async () => new Map([[3, p]])),
      });
      return (await servicio.anticipos(actor, { year: 2026, semestre: 2 })).rowData[0];
    };
    expect(await caso(creada)).toMatchObject({
      liquidada: true,
      disponible: '0',
      prima_creada: { id: 12, ref: 'PRI-00012', saldo: '1200000', pagable: true },
      nota: 'Prima creada en "Crear Primas" sin pagar: págala aquí con egreso o en la nómina.',
    });
    expect(await caso({ ...creada, pagada: true, refEgreso: 'CE1226-0000003' })).toMatchObject({
      prima_creada: { pagable: false },
      nota: 'Prima del semestre pagada con el egreso CE1226-0000003.',
    });
    expect(await caso({ ...creada, enNomina: 1 })).toMatchObject({
      prima_creada: { pagable: false },
      nota: 'Prima del semestre incluida en la nómina.',
    });
  });

  it('liquidar un anticipo: provisión hasta su saldo, el resto al gasto', async () => {
    const { servicio } = crear();
    const r = await servicio.liquidarAnticipo(actor, {
      fkUser: 3,
      fecha: '2026-03-31',
      valor: 300000,
      retencion: 10000,
    });
    expect(r).toMatchObject({
      status: 1,
      dias: 90,
      valor: '300000',
      neto: '290000',
      provision_usada: '300000',
      gasto: '0',
    });
    const corto = crear({ saldoProvision: vi.fn(async () => d(100_000)) });
    expect(
      await corto.servicio.liquidarAnticipo(actor, {
        fkUser: 3,
        fecha: '2026-03-31',
        valor: 300000,
      }),
    ).toMatchObject({ status: 1, provision_usada: '100000', gasto: '200000' });
  });

  it('liquidar un anticipo: prima ya registrada, contrato civil, sin cuentas, sin empleado', async () => {
    const reg = crear({ conPrimaRegistrada: vi.fn(async () => new Set([3])) });
    expect(
      await reg.servicio.liquidarAnticipo(actor, { fkUser: 3, fecha: '2026-03-31' }),
    ).toMatchObject({
      status: 0,
      msg: expect.stringContaining('ya está liquidada'),
    });
    const civil = crear({ empleadoPorId: vi.fn(async () => ({ ...ana, tipoContrato: 106 })) });
    expect(
      await civil.servicio.liquidarAnticipo(actor, { fkUser: 3, fecha: '2026-03-31' }),
    ).toMatchObject({
      status: 0,
    });
    const sinCuentas = crear({ cuentaConcepto: vi.fn(async () => null) });
    expect(
      await sinCuentas.servicio.liquidarAnticipo(actor, { fkUser: 3, fecha: '2026-03-31' }),
    ).toMatchObject({ status: 0, sin_rol: false });
    const nadie = crear({ empleadoPorId: vi.fn(async () => null) });
    expect(
      await error(nadie.servicio.liquidarAnticipo(actor, { fkUser: 3, fecha: '2026-03-31' })),
    ).toMatchObject({ status: 404 });
    expect(
      await error(nadie.servicio.liquidarAnticipo(actor, { fkUser: 3, fecha: '31/03/2026' })),
    ).toMatchObject({ status: 400 });
  });

  it('estadísticas del semestre de hoy', async () => {
    const { servicio } = crear();
    expect(await servicio.estadisticas(actor, {})).toEqual({
      empleados: 12,
      total_registros: 5,
      pendientes_pago: 2,
      valor_pendiente: '$1.234.567',
      semestre: 1,
      year: 2027,
    });
  });
});
