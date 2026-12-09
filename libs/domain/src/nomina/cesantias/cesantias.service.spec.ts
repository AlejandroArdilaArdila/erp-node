import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { SoportesNovedadService } from '../novedades/soportes-novedad.js';
import type { CesantiasRepositorio, EmpleadoGrilla } from './cesantias.repositorio.js';
import { CesantiasService } from './cesantias.service.js';

const actor = { id: 5, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const d = (s: string) => Decimal.desdeTexto(s);

const ana: EmpleadoGrilla = {
  idUsuario: 3,
  nombre: 'Ana Pérez',
  genero: 'woman',
  ingreso: '2020-03-01',
  salario: d('2000000'),
  tipoContrato: 104,
  viveCerca: false,
  devengadoNeto: d('24000000'),
  diasLiquidados: 360,
  novedades: [],
  fondo: 'Porvenir',
  idFondo: 40,
};

function crear(sobre: Record<string, unknown> = {}, hoy = new Date(2026, 0, 20, 10, 0, 0)) {
  const repo = {
    conEgreso: vi.fn(async () => true),
    valoresAnio: vi.fn(async () => ({ smmlv: d('1423500'), auxilio: d('200000') })),
    empleadosPorLiquidar: vi.fn(async () => ({ filas: [ana], total: 1 })),
    empleadoParaRegistrar: vi.fn(async () => ana),
    yaRegistrada: vi.fn(async () => false),
    registrar: vi.fn(async () => undefined),
    historial: vi.fn(async () => ({ filas: [], total: 0 })),
    pendientesEgreso: vi.fn(async () => ({
      filas: [
        {
          id: 12,
          idUsuario: 3,
          nombre: 'Ana Pérez',
          genero: null,
          ingreso: '2020-03-01',
          viveCerca: 0,
          fecha: '2025-12-31',
          anio: 2025,
          dias: 360,
          base: '2200000',
          valor: '2200000',
          intereses: '264000',
          idEgreso: 0,
          estadoEgreso: null,
          refEgreso: null,
          fondo: 'Porvenir',
          idFondo: 40,
        },
      ],
      total: 7,
    })),
    paraEliminar: vi.fn(async () => ({ ids: [12], conEgresoValidado: false })),
    eliminar: vi.fn(async () => undefined),
    interesesRegistrados: vi.fn(async () => new Map([[3, d('264000')]])),
    ...sobre,
  };
  // valoresAnio vive en ParametrosNominaService; se arma con el de `sobre` para poder cambiarlo
  const { valoresAnio, ...delRepo } = repo;
  const parametros = { idGrupoNomina: vi.fn(async () => 9), valoresAnio };
  const soportes = { foto: vi.fn(async () => 'ana_mini.jpg') };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new CesantiasService(
    delRepo as unknown as CesantiasRepositorio,
    parametros as unknown as ParametrosNominaService,
    soportes as unknown as SoportesNovedadService,
    transacciones,
    { ahora: () => hoy },
  );
  return { repo: delRepo, parametros, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('CesantiasService (api_cesantias)', () => {
  it('por liquidar: fila calculada en el servidor con las llaves del PHP', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.porLiquidar(actor, { year: 2025, cantidad: 50 });
    expect(repo.empleadosPorLiquidar).toHaveBeenCalledWith(
      expect.objectContaining({ cantidad: 50, desde: 0 }),
      2025,
      9,
      1,
      null,
    );
    expect(r.count).toBe(1);
    expect(r.rowData[0]).toMatchObject({
      u_rowid: 3,
      fullname: 'Ana Pérez',
      photo_name: 'ana_mini.jpg',
      u_salary: '2200000',
      actualYear: '2025-12-31',
      diasTrabajados: 360,
      totalCesantias: '2200000',
      totalCesantiasInteres: '264000',
      fk_fondo_cesantias: 40,
      origenBase: 'promedio',
      proyectado: false,
    });
  });

  it('el año es obligatorio (Corrige Dolibarr: salía de la fecha de hoy) y la consulta se valida', async () => {
    const { servicio } = crear();
    expect(await error(servicio.porLiquidar(actor, {}))).toMatchObject({ status: 400 });
    expect(
      await error(servicio.porLiquidar(actor, { year: 2025, where: '1=1; DROP' })),
    ).toMatchObject({ status: 400 });
  });

  it('sin grupo de nómina: grilla vacía; sin valores del año: 409', async () => {
    const sin = crear();
    sin.parametros.idGrupoNomina.mockResolvedValueOnce(null as unknown as number);
    expect(await sin.servicio.porLiquidar(actor, { year: 2025 })).toEqual({
      rowData: [],
      count: 0,
    });
    const sinValores = crear({ valoresAnio: vi.fn(async () => null) });
    expect(await error(sinValores.servicio.porLiquidar(actor, { year: 2025 }))).toMatchObject({
      status: 409,
    });
  });

  it('calcular con base manual', async () => {
    const { servicio } = crear();
    const f = await servicio.calcular(actor, { year: 2025, idUser: 3, base: '1800000' });
    expect(f).toMatchObject({ base: '1800000', totalCesantias: '1800000', origenBase: 'manual' });
    expect(
      await error(servicio.calcular(actor, { year: 2025, idUser: 3, base: '-1' })),
    ).toMatchObject({ status: 400 });
  });

  it('guardar: recalcula en el servidor, autor de la sesión, corte 31/12 (ignora lo del navegador)', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.guardar(actor, {
      year: 2025,
      userCreate: 99,
      aData: [{ idUser: 3, valueLayoff: 1, interest: 1, workedDays: 1, date: '2025-06-30' }],
    });
    expect(r).toEqual({
      status: 200,
      message: 'Cesantías registradas correctamente',
      rows: 1,
      omitidos: [],
    });
    expect(repo.empleadoParaRegistrar).toHaveBeenCalledWith('tx', 3, 2025, 9, 1);
    expect(repo.registrar).toHaveBeenCalledWith('tx', {
      idUsuario: 3,
      idAutor: 5,
      ahora: '2026-01-20 10:00:00',
      fecha: '2025-12-31',
      dias: 360,
      base: '2200000',
      valor: '2200000',
      intereses: '264000',
    });
  });

  it('guardar: año sin terminar 409, repetida 409, empleado ajeno 404, lote inválido 400', async () => {
    const enCurso = crear({}, new Date(2026, 11, 8));
    expect(
      await error(enCurso.servicio.guardar(actor, { year: 2026, aData: [{ idUser: 3 }] })),
    ).toMatchObject({ status: 409 });
    const repetida = crear({ yaRegistrada: vi.fn(async () => true) });
    expect(
      await error(repetida.servicio.guardar(actor, { year: 2025, aData: [{ idUser: 3 }] })),
    ).toEqual({
      status: 409,
      error: 'El empleado ID 3 ya tiene cesantías registradas para el año 2025.',
    });
    expect(repetida.repo.registrar).not.toHaveBeenCalled();
    const ajeno = crear({ empleadoParaRegistrar: vi.fn(async () => null) });
    expect(
      await error(ajeno.servicio.guardar(actor, { year: 2025, aData: [{ idUser: 3 }] })),
    ).toMatchObject({ status: 404 });
    const { servicio } = crear();
    expect(await error(servicio.guardar(actor, { year: 2025, aData: [] }))).toMatchObject({
      status: 400,
    });
    expect(
      await error(servicio.guardar(actor, { year: 2025, aData: [{ idUser: 3 }, { idUser: 3 }] })),
    ).toMatchObject({ status: 400 });
  });

  it('guardar: cesantías en 0 se omiten (como el PHP)', async () => {
    const { servicio, repo } = crear({
      empleadoParaRegistrar: vi.fn(async () => ({ ...ana, tipoContrato: 106 })),
    });
    const r = await servicio.guardar(actor, { year: 2025, aData: [{ idUser: 3 }] });
    expect(r).toMatchObject({ rows: 0, omitidos: [3] });
    expect(repo.registrar).not.toHaveBeenCalled();
  });

  it('pendientes de egreso: total real y referencia CES', async () => {
    const { servicio } = crear();
    const r = await servicio.pendientesEgreso(actor, { cantidad: 10 });
    expect(r.count).toBe(7);
    expect(r.rowData[0]).toMatchObject({ ces_ref: 'CES-00012', valor_cesantias: '2200000' });
  });

  it('eliminar: con egreso validado 409, sin registros 404', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminar(actor, 3, 2025)).toEqual({
      status: 1,
      msg: 'Registro eliminado correctamente',
    });
    expect(repo.eliminar).toHaveBeenCalledWith('tx', [12]);
    const validado = crear({
      paraEliminar: vi.fn(async () => ({ ids: [12], conEgresoValidado: true })),
    });
    expect(await error(validado.servicio.eliminar(actor, 3, 2025))).toMatchObject({ status: 409 });
    expect(validado.repo.eliminar).not.toHaveBeenCalled();
    const nada = crear({
      paraEliminar: vi.fn(async () => ({ ids: [], conEgresoValidado: false })),
    });
    expect(await error(nada.servicio.eliminar(actor, 3, 2025))).toMatchObject({ status: 404 });
  });

  it('intereses registrados del año para la nómina de enero', async () => {
    const { servicio } = crear();
    expect(await servicio.interesesRegistrados(2025)).toEqual({ 3: '264000' });
  });
});
