import { Festivos } from '../comun/calendario.js';
import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { NovedadesRepositorio } from './novedades.repositorio.js';
import { NovedadesService } from './novedades.service.js';
import { Decimal } from '@erp/shared';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import type { SoportesNovedadService } from './soportes-novedad.js';
import type { TurnosService } from '../turnos/turnos.service.js';

const actor = { id: 5, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const novedad = {
  id: 9,
  idUsuario: 3,
  inicio: '2026-12-02',
  regreso: '2026-12-05',
  dias: 3,
  remunerada: false,
  suspendida: false,
  soportes: ['incap.pdf'],
};

function crear(
  sobre: Record<string, unknown> = {},
  soportesSobre: Record<string, unknown> = {},
  parametrosSobre: Record<string, unknown> = {},
) {
  const repo = {
    ejecutorLectura: () => 'db',
    festivos: vi.fn(async () => new Festivos(new Map([['2026-12-08', 'Inmaculada Concepción']]))),
    jornada: vi.fn(async () => null),
    turnosLaborables: vi.fn(async () => new Map()),
    usuario: vi.fn(async () => ({ id: 3, fechaIngreso: '2020-01-01' })),
    periodosLiquidados: vi.fn(async () => [{ inicio: '2026-11-16', fin: '2026-11-30' }]),
    cruce: vi.fn(async () => null),
    existeTipoLicencia: vi.fn(async () => true),
    insertar: vi.fn(async () => 40),
    novedad: vi.fn(async () => ({ ...novedad })),
    actualizar: vi.fn(async () => undefined),
    eliminar: vi.fn(async () => undefined),
    valoresVigentes: vi.fn(async () => ({ smmlv: '1423500', auxilioTransporte: '200000' })),
    liquidacionesAjustables: vi.fn(async () => [
      {
        id: 70,
        periodo: { inicio: '2026-12-01', fin: '2026-12-15' },
        diasTrabajados: 15,
        auxilioTransporte: '100000',
        basico: '1423500',
      },
    ]),
    ajustarLiquidacion: vi.fn(async () => undefined),
    vacacionesCruzadas: vi.fn(async () => []),
    moverFinVacacion: vi.fn(async () => undefined),
    usuarios: vi.fn(async () => ({
      filas: [
        {
          rowid: 3,
          firstname: 'Ana',
          lastname: 'Pérez',
          login: 'ana',
          email: null,
          statut: 1,
          gender: null,
          cedula: '123',
        },
      ],
      total: 1,
    })),
    novedadesDe: vi.fn(
      async () =>
        new Map([
          [
            3,
            {
              incapacidades: [
                {
                  rowid: 1,
                  fechaInicio: '2026-11-28 00:00:00',
                  fechaFin: '2026-12-02 00:00:00',
                  dias: 4,
                  origen: 1,
                  pago_completo: 0,
                  soporte: ['a.pdf'],
                },
              ],
              licencias: [],
              inasistencias: [],
              liquidados: [{ inicio: '2026-11-16', fin: '2026-11-30' }],
            },
          ],
        ]),
    ),
    ...sobre,
  };
  const turnos = {
    sincronizarNovedad: vi.fn(async () => undefined),
    liberarNovedad: vi.fn(async () => 0),
  };
  const soportes = {
    preparar: vi.fn(async () => ({ guardados: [], mover: [] })),
    mover: vi.fn(async () => undefined),
    deshacer: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
    foto: vi.fn(async () => ''),
    soportes: (id: number, nombres: string[]) =>
      nombres.map((n) => ({ name: n, url: `${id}/${n}` })),
    ...soportesSobre,
  };
  // Sin valores del año ni constantes: cae a c_salario_minimo_legal_vigente (como el PHP)
  const parametros = { valoresAnio: vi.fn(async () => null), ...parametrosSobre };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new NovedadesService(
    repo as unknown as NovedadesRepositorio,
    turnos as unknown as TurnosService,
    soportes as unknown as SoportesNovedadService,
    transacciones,
    { ahora: () => new Date(2026, 11, 8, 9, 30, 0) },
    parametros as unknown as ParametrosNominaService,
  );
  return { repo, turnos, soportes, parametros, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

const formulario = {
  tipo: 'inasistencia',
  usuario_id: 3,
  fecha_inicio: '2026-12-04',
  cantidad_dias: 3,
  concepto: 'Calamidad',
  es_remunerado: 0,
  es_suspendido: 1,
  soporte: 'Sin archivo',
};

describe('NovedadesService (api_inasistencias)', () => {
  it('guardar: regreso con la jornada, inserta, pinta Turnos y descuenta la nómina', async () => {
    const { servicio, repo, turnos } = crear();
    const r = await servicio.guardar(actor, formulario);
    expect(r).toEqual({ status: 200, message: 'Novedad guardada y nómina actualizada.', id: 40 });
    expect(repo.usuario).toHaveBeenCalledWith('tx', 3, 1, true);
    // no remunerada: días calendario 4, 5, 6 → siguiente laborable lunes 7
    expect(repo.insertar).toHaveBeenCalledWith(
      'tx',
      'inasistencia',
      expect.objectContaining({
        idUsuario: 3,
        inicio: '2026-12-04',
        regreso: '2026-12-07',
        dias: 3,
        concepto: 'Calamidad',
        remunerada: false,
        suspendida: true,
        soporte: '["Sin archivo"]',
      }),
      5,
      '2026-12-08 09:30:00',
    );
    expect(turnos.sincronizarNovedad).toHaveBeenCalledWith('tx', 'fk_inasistencia', 40, 5);
    // 3 días calendario en la liquidación de la primera quincena
    expect(repo.ajustarLiquidacion).toHaveBeenCalledWith('tx', {
      id: 70,
      diasTrabajados: 12,
      auxilioTransporte: '80000',
    });
  });

  it('guardar: el auxilio que descuenta es el del año de cada liquidación (Corrige Dolibarr)', async () => {
    // Antes: la última fila de c_salario_minimo_legal_vigente, o 200.000 si estaba vacía
    const valores: Record<number, { smmlv: string; auxilio: string }> = {
      2025: { smmlv: '1423500', auxilio: '200000' },
      2026: { smmlv: '1750905', auxilio: '249095' },
    };
    const { servicio, repo, parametros } = crear(
      {
        liquidacionesAjustables: vi.fn(async () => [
          {
            id: 70,
            periodo: { inicio: '2025-12-16', fin: '2025-12-30' },
            diasTrabajados: 15,
            auxilioTransporte: '100000',
            basico: '1423500',
          },
          {
            id: 71,
            periodo: { inicio: '2026-01-01', fin: '2026-01-15' },
            diasTrabajados: 15,
            auxilioTransporte: '124547.50',
            basico: '1750905',
          },
        ]),
      },
      {},
      {
        valoresAnio: vi.fn(async (anio: number) => ({
          smmlv: Decimal.desdeTexto(valores[anio].smmlv),
          auxilio: Decimal.desdeTexto(valores[anio].auxilio),
        })),
      },
    );
    await servicio.guardar(actor, {
      ...formulario,
      fecha_inicio: '2025-12-29',
      cantidad_dias: 4,
      es_suspendido: 0,
    });
    expect(parametros.valoresAnio).toHaveBeenCalledWith(2025, 'tx');
    expect(parametros.valoresAnio).toHaveBeenCalledWith(2026, 'tx');
    expect(repo.valoresVigentes).not.toHaveBeenCalled();
    // 29 y 30 de diciembre con 200.000 (el 31 no está en ninguna quincena); el 1 de enero con
    // 249.095 (8.303,17 por día)
    expect(repo.ajustarLiquidacion).toHaveBeenCalledWith('tx', {
      id: 70,
      diasTrabajados: 13,
      auxilioTransporte: '86666.67',
    });
    expect(repo.ajustarLiquidacion).toHaveBeenCalledWith('tx', {
      id: 71,
      diasTrabajados: 14,
      auxilioTransporte: '116244.33',
    });
  });

  it('guardar: nómina liquidada o cruce 409, antes del ingreso 400, otra empresa 404', async () => {
    const liq = crear();
    expect(
      await error(liq.servicio.guardar(actor, { ...formulario, fecha_inicio: '2026-11-29' })),
    ).toEqual({
      status: 409,
      error: 'No se puede registrar: este período ya tiene una nómina liquidada.',
    });
    expect(liq.repo.insertar).not.toHaveBeenCalled();
    const cruce = crear({ cruce: vi.fn(async () => 'Licencia') });
    expect(await error(cruce.servicio.guardar(actor, formulario))).toEqual({
      status: 409,
      error: 'El usuario ya tiene una Licencia registrada en este rango de fechas.',
    });
    const nuevo = crear({ usuario: vi.fn(async () => ({ id: 3, fechaIngreso: '2026-12-05' })) });
    expect(await error(nuevo.servicio.guardar(actor, formulario))).toMatchObject({ status: 400 });
    const otro = crear({ usuario: vi.fn(async () => null) });
    expect(await error(otro.servicio.guardar(actor, formulario))).toMatchObject({ status: 404 });
  });

  it('guardar: datos inválidos 400', async () => {
    const { servicio, repo } = crear();
    for (const malo of [
      { ...formulario, tipo: 'vacacion' },
      { ...formulario, usuario_id: 'x' },
      { ...formulario, fecha_inicio: '2026-13-01' },
      { ...formulario, cantidad_dias: 0 },
      { ...formulario, tipo: 'incapacitar', fecha_regreso: '2026-12-04' },
      { ...formulario, soporte: ['../../conf.php'] },
    ]) {
      expect(await error(servicio.guardar(actor, malo))).toMatchObject({ status: 400 });
    }
    expect(await error(servicio.guardar(actor, null))).toEqual({
      status: 400,
      error: 'Datos inválidos',
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('guardar incapacidad: el regreso lo da la pantalla; solo la común se paga al 100 %', async () => {
    const { servicio, repo } = crear();
    await servicio.guardar(actor, {
      tipo: 'incapacitar',
      usuario_id: 3,
      fecha_inicio: '2026-12-02',
      fecha_regreso: '05/12/2026',
      cantidad_dias: 3,
      origen_id: 2,
      pago_completo: true,
    });
    expect(repo.insertar).toHaveBeenCalledWith(
      'tx',
      'incapacitar',
      expect.objectContaining({ regreso: '2026-12-05', origen: 2, pagoCompleto: false }),
      5,
      expect.any(String),
    );
  });

  it('guardar licencia: corre las vacaciones que suspende y avisa', async () => {
    const { servicio, repo, turnos } = crear({
      vacacionesCruzadas: vi.fn(async () => [{ id: 12, inicio: '2026-12-01', fin: '2026-12-05' }]),
    });
    const r = await servicio.guardar(actor, {
      ...formulario,
      tipo: 'licencia',
      tipo_licencia_id: 2,
      fecha_inicio: '2026-12-03',
      cantidad_dias: 2,
    });
    // licencia jue 3 y vie 4 → regreso sáb 5; las vacaciones se corren 2 días hábiles
    expect(repo.vacacionesCruzadas).toHaveBeenCalledWith('tx', 3, '2026-12-03', '2026-12-04');
    expect(repo.moverFinVacacion).toHaveBeenCalledWith('tx', 12, '2026-12-09');
    expect(turnos.sincronizarNovedad).toHaveBeenCalledWith('tx', 'fk_vacacion', 12, 5);
    expect(r.message).toBe(
      'Novedad guardada y nómina actualizada. Las vacaciones VAC-00012 quedan suspendidas durante la licencia: 2 día(s) hábil(es) se corren y ahora terminan el 09/12/2026.',
    );
    const sinTipo = crear({ existeTipoLicencia: vi.fn(async () => false) });
    expect(
      await error(sinTipo.servicio.guardar(actor, { ...formulario, tipo: 'licencia' })),
    ).toMatchObject({ status: 400 });
  });

  it('guardar: mueve los soportes al final y los devuelve si falla', async () => {
    const mover = [{ origen: '/d/temp/a.pdf', destino: '/d/users/3/inability/a.pdf' }];
    const { servicio, repo, soportes } = crear(
      {},
      { preparar: vi.fn(async () => ({ guardados: ['a.pdf'], mover })) },
    );
    await servicio.guardar(actor, { ...formulario, soporte: ['a.pdf'] });
    expect(soportes.preparar).toHaveBeenCalledWith(3, ['a.pdf']);
    expect(repo.insertar).toHaveBeenCalledWith(
      'tx',
      'inasistencia',
      expect.objectContaining({ soporte: '["a.pdf"]' }),
      5,
      expect.any(String),
    );
    expect(soportes.mover).toHaveBeenCalledWith(mover);
    expect(soportes.deshacer).not.toHaveBeenCalled();

    const falla = crear({}, { preparar: vi.fn(async () => ({ guardados: ['a.pdf'], mover })) });
    const ejecutar = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      await fn('tx');
      throw new Error('commit');
    });
    (falla.servicio as unknown as { transacciones: { ejecutar: unknown } }).transacciones = {
      ejecutar,
    };
    await expect(falla.servicio.guardar(actor, formulario)).rejects.toThrow('commit');
    expect(falla.soportes.deshacer).toHaveBeenCalledWith(mover);
  });

  it('actualizar: devuelve lo anterior, guarda y descuenta lo nuevo; conserva soportes', async () => {
    const { servicio, repo, turnos, soportes } = crear();
    const { tipo: _t, usuario_id: _u, soporte: _s, ...cambios } = formulario;
    const r = await servicio.actualizar(actor, 'inasistencia', 9, {
      ...cambios,
      fecha_inicio: '2026-12-09',
      cantidad_dias: 1,
    });
    expect(r).toEqual({ status: 200, message: 'Novedad actualizada y nómina ajustada.' });
    expect(repo.novedad).toHaveBeenLastCalledWith('tx', 'inasistencia', 9, true);
    expect(soportes.preparar).not.toHaveBeenCalled();
    expect(repo.cruce).toHaveBeenCalledWith('tx', 3, '2026-12-09', '2026-12-10', {
      tipo: 'inasistencia',
      id: 9,
    });
    expect(repo.actualizar).toHaveBeenCalledWith(
      'tx',
      'inasistencia',
      9,
      expect.objectContaining({ inicio: '2026-12-09', regreso: '2026-12-10', soporte: undefined }),
    );
    expect(turnos.sincronizarNovedad).toHaveBeenCalledWith('tx', 'fk_inasistencia', 9, 5);
    // primero devuelve los 3 días anteriores (02 a 04), luego descuenta 1 (el 9)
    expect(repo.ajustarLiquidacion).toHaveBeenNthCalledWith(1, 'tx', {
      id: 70,
      diasTrabajados: 18,
      auxilioTransporte: '120000',
    });
    expect(repo.ajustarLiquidacion).toHaveBeenNthCalledWith(2, 'tx', {
      id: 70,
      diasTrabajados: 14,
      auxilioTransporte: '93333.33',
    });
  });

  it('actualizar: liquidada antes o después 409, no existe 404', async () => {
    const antes = crear({ novedad: vi.fn(async () => ({ ...novedad, inicio: '2026-11-28' })) });
    expect(await error(antes.servicio.actualizar(actor, 'inasistencia', 9, formulario))).toEqual({
      status: 409,
      error: 'No se puede editar: este período ya tiene una nómina liquidada.',
    });
    const despues = crear();
    expect(
      await error(
        despues.servicio.actualizar(actor, 'inasistencia', 9, {
          ...formulario,
          fecha_inicio: '2026-11-27',
        }),
      ),
    ).toEqual({
      status: 409,
      error: 'No se puede mover la novedad a un período que ya tiene una nómina liquidada.',
    });
    expect(despues.repo.actualizar).not.toHaveBeenCalled();
    const nada = crear({ novedad: vi.fn(async () => null) });
    expect(await error(nada.servicio.actualizar(actor, 'licencia', 9, formulario))).toEqual({
      status: 404,
      error: 'Registro no encontrado',
    });
  });

  it('eliminar: borra, libera Turnos, devuelve los días y luego borra los soportes', async () => {
    const { servicio, repo, turnos, soportes } = crear();
    expect(await servicio.eliminar(actor, 'incapacitar', 9)).toEqual({
      status: 200,
      message: 'Novedad eliminada correctamente',
    });
    expect(repo.eliminar).toHaveBeenCalledWith('tx', 'incapacitar', 9);
    expect(turnos.liberarNovedad).toHaveBeenCalledWith('tx', 'fk_incapacidad', 9, 5);
    // incapacidad 02 a 04 (3 días) en la primera quincena: devuelve 3
    expect(repo.ajustarLiquidacion).toHaveBeenCalledWith('tx', {
      id: 70,
      diasTrabajados: 18,
      auxilioTransporte: '120000',
    });
    expect(soportes.borrar).toHaveBeenCalledWith(3, ['incap.pdf'], 'inability');
  });

  it('eliminar: nómina liquidada 409 sin borrar nada; otra empresa 404; tipo inválido 400', async () => {
    const liq = crear({ novedad: vi.fn(async () => ({ ...novedad, inicio: '2026-11-30' })) });
    expect(await error(liq.servicio.eliminar(actor, 'licencia', 9))).toMatchObject({ status: 409 });
    expect(liq.repo.eliminar).not.toHaveBeenCalled();
    expect(liq.soportes.borrar).not.toHaveBeenCalled();
    const otra = crear({ usuario: vi.fn(async () => null) });
    expect(await error(otra.servicio.eliminar(actor, 'licencia', 9))).toMatchObject({
      status: 404,
    });
    expect(await error(otra.servicio.eliminar(actor, 'otra', 9))).toMatchObject({ status: 400 });
  });

  it('fecha de regreso para el formulario', async () => {
    const { servicio } = crear();
    expect(
      await servicio.fechaRegreso(actor, {
        usuario_id: '3',
        fecha_inicio: '2026-12-04',
        dias: '3',
        excluir: '1',
      }),
    ).toEqual({ status: 1, fecha_regreso: '2026-12-09' });
    expect(await error(servicio.fechaRegreso(actor, { fecha_inicio: '04/12/2026' }))).toEqual({
      status: 400,
      error: 'Fecha inválida',
    });
  });

  it('rotativo: el regreso usa sus turnos', async () => {
    const { servicio, repo } = crear({
      jornada: vi.fn(async () => ({ semanaHabil: null, diaDescanso: null, esRotativo: true })),
      // trabaja el domingo 6, descansa el lunes 7
      turnosLaborables: vi.fn(
        async () =>
          new Map([
            ['2026-12-06', true],
            ['2026-12-07', false],
          ]),
      ),
    });
    expect(
      await servicio.fechaRegreso(actor, {
        usuario_id: 3,
        fecha_inicio: '2026-12-04',
        dias: 3,
        excluir: 1,
      }),
    ).toEqual({ status: 1, fecha_regreso: '2026-12-09' });
    expect(repo.turnosLaborables).toHaveBeenCalledWith('db', 3, '2026-12-04', '2028-01-08');
  });

  it('grilla de empleados con sus novedades bloqueadas por nómina liquidada', async () => {
    const { servicio } = crear();
    const r = await servicio.usuarios(actor, { desde: 0, cantidad: 10 });
    expect(r.count).toBe(1);
    expect(r.rowData[0]).toMatchObject({
      rowid: 3,
      fullname: 'Ana Pérez',
      photo_name: '',
      incapacidades: [{ rowid: 1, bloqueada: 1, soporte: [{ name: 'a.pdf', url: '3/a.pdf' }] }],
    });
    expect(await error(servicio.usuarios(actor, { orden: { campo: 'clave' } }))).toMatchObject({
      status: 400,
    });
  });

  it('períodos de la nómina: fechas inválidas 400; "0" sin fechas todavía', async () => {
    const { servicio } = crear({
      inasistenciasEnRango: vi.fn(async () => []),
      incapacidadesEnRango: vi.fn(async () => []),
      licenciasEnRango: vi.fn(async () => []),
    });
    expect(await servicio.ausenciasPeriodo(actor, '0', '0')).toEqual({});
    expect(await servicio.ausenciasPeriodo(actor, '01/12/2026', '15/12/2026')).toEqual({});
    expect(
      await error(servicio.licenciasPeriodo(actor, '2026-12-15', '2026-12-01', null)),
    ).toMatchObject({
      status: 400,
    });
  });
});
