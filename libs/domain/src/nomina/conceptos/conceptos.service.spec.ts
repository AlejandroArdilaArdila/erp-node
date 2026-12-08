import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConceptosRepositorio } from './conceptos.repositorio.js';
import { ConceptosService } from './conceptos.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    catalogo: vi.fn(async () => [{ rowid: '1', label: 'AFC', code: '2', active: '1' }]),
    agregarAlCatalogo: vi.fn(async () => 9),
    existeUsuario: vi.fn(async () => true),
    nombresCuentas: vi.fn(async () => new Map([['510527', 'Bonificaciones']])),
    existeCuenta: vi.fn(async () => true),
    bonosVigentes: vi.fn(async () => [{ id: 5, label: 'R', cuenta: null, valor: '100.00' }]),
    bonosUsuario: vi.fn(async () => [
      {
        id: 5,
        label: 'Rodamiento',
        cuenta: '510527',
        idAsignacion: 40,
        valor: '120000.00',
        fechaInicio: null,
        fechaFin: null,
      },
    ]),
    crearBono: vi.fn(async () => 77),
    asignarBono: vi.fn(async () => 1),
    bono: vi.fn(async () => ({ activo: true })),
    desactivarBono: vi.fn(async () => undefined),
    cuentaBono: vi.fn(async () => undefined),
    quitarBonoATodos: vi.fn(async () => undefined),
    asignacionesBono: vi.fn(async () => [40]),
    valorBonoUsuario: vi.fn(async () => undefined),
    valorAsignacionBono: vi.fn(async () => undefined),
    deduccionesAsignadas: vi.fn(async () => []),
    deduccionesSinAsignar: vi.fn(async () => []),
    catalogoDeduccionesConValor: vi.fn(async () => [
      { id: 4, label: 'Préstamo', valor: '30000.00' },
      { id: 6, label: 'Fondo', valor: null },
    ]),
    crearDeduccion: vi.fn(async () => 88),
    asignarDeduccion: vi.fn(async () => 1),
    deduccion: vi.fn(async () => ({ activa: true })),
    desactivarDeduccion: vi.fn(async () => undefined),
    cuentaDeduccion: vi.fn(async () => undefined),
    quitarDeduccionAUsuario: vi.fn(async () => undefined),
    asignacionesDeduccion: vi.fn(async () => []),
    valorAsignacionDeduccion: vi.fn(async () => undefined),
    deduccionesProtegidas: vi.fn(async () => new Map<number, string>()),
    libranzasPendientes: vi.fn(async () => [
      {
        rowid: 3,
        fk_user_creat: 1,
        valor: '50000',
        cuotas: 10,
        cuotas_pagadas: 2,
        descripcion: 'Banco',
        fk_user: 3,
        status: 1,
        fk_tercero: null,
      },
    ]),
    ...sobre,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new ConceptosService(repo as unknown as ConceptosRepositorio, transacciones, {
    ahora: () => new Date(2026, 11, 8, 15, 30, 0),
  });
  return { repo, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('ConceptosService (bonos, deducciones y retenciones de api_nomina)', () => {
  it('catálogos de retención: sistema, semestral, adicionales y agregar', async () => {
    const { servicio, repo } = crear();
    await servicio.catalogo('retenciones');
    expect(repo.catalogo).toHaveBeenLastCalledWith('db', 'retenciones', 1);
    await servicio.catalogoSemestral('rentas-exentas');
    expect(repo.catalogo).toHaveBeenLastCalledWith('db', 'rentasExentasSemestrales', 1);
    await servicio.adicionales('no-constitutivos');
    expect(repo.catalogo).toHaveBeenLastCalledWith('db', 'noConstitutivos', 2);
    const r = await servicio.agregarAdicional('retenciones', { label: '  AFC ' });
    expect(repo.agregarAlCatalogo).toHaveBeenCalledWith('tx', 'retenciones', 'AFC');
    expect(r).toEqual([{ rowid: '1', label: 'AFC', code: '2', active: '1' }]);
    expect(await error(servicio.agregarAdicional('retenciones', { label: ' ' }))).toMatchObject({
      status: 400,
    });
    expect(await error(servicio.catalogo('otro'))).toMatchObject({ status: 404 });
  });

  it('crear bono recurrente: lo asigna con su vigencia y avisa si no aplica en el período', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.crearBono(actor, {
      label: 'Alimentación',
      default: '150000',
      fkuser: '3',
      cuenta: '510527',
      fecha_inicio: '2027-01-01',
      fecha_fin: '',
      inicioPeriodo: '01/12/2026',
      finPeriodo: '31/12/2026',
    });
    expect(repo.crearBono).toHaveBeenCalledWith('tx', {
      label: 'Alimentación',
      activo: true,
      cuenta: '510527',
    });
    expect(repo.asignarBono).toHaveBeenCalledWith('tx', {
      idConcepto: 77,
      idUsuario: 3,
      valor: '150000',
      fechaInicio: '2027-01-01',
      fechaFin: null,
      ahora: '2026-12-08 15:30:00',
    });
    expect(r).toEqual({
      status: 200,
      aResult: {
        '77': {
          rowid: 77,
          label: 'Alimentación',
          value: '150000',
          global: 0,
          fk_user: 3,
          fecha_inicio: '2027-01-01',
          fecha_fin: null,
          cuenta_contable: '510527',
        },
      },
      aplicaEnPeriodo: false,
    });
  });

  it('crear bono de una sola vez: solo el catálogo, inactivo', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.crearBono(actor, { label: 'Prima extra', default: 1000, active: 0 });
    expect(repo.crearBono).toHaveBeenCalledWith('tx', {
      label: 'Prima extra',
      activo: false,
      cuenta: null,
    });
    expect(repo.asignarBono).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: 200, isOneTime: true });
  });

  it('crear bono: valor, fechas, cuenta o empleado inválidos', async () => {
    const { servicio } = crear({
      existeCuenta: vi.fn(async () => false),
      existeUsuario: vi.fn(async () => false),
    });
    const base = { label: 'B', default: '1' };
    expect(await error(servicio.crearBono(actor, { ...base, default: 'x' }))).toMatchObject({
      status: 400,
    });
    expect(
      await error(servicio.crearBono(actor, { ...base, fecha_inicio: '01/12/2026' })),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.crearBono(actor, { ...base, fecha_inicio: '2026-12-31', fecha_fin: '2026-12-01' }),
      ),
    ).toMatchObject({ status: 400 });
    expect(await error(servicio.crearBono(actor, { ...base, cuenta: '999' }))).toEqual({
      status: 400,
      error: 'La cuenta contable no existe.',
    });
    expect(await error(servicio.crearBono(actor, { ...base, fkuser: 99 }))).toMatchObject({
      status: 404,
    });
  });

  it('bonos del empleado con el nombre de la cuenta (getBonuses)', async () => {
    const { servicio } = crear();
    expect(await servicio.bonosUsuario(3)).toEqual({
      '5': {
        rowid: 5,
        label: 'Rodamiento',
        idbonus: 40,
        value: '120000',
        fecha_inicio: null,
        fecha_fin: null,
        cuenta_contable: '510527',
        cuenta_nombre: 'Bonificaciones',
      },
    });
  });

  it('desactivar, cuenta y eliminar un bono; 404 si no existe', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.desactivarBono(5)).toEqual({ status: true, msg: 'Se eliminó el bono' });
    await servicio.cuentaBono(5, { cuenta: '' });
    expect(repo.cuentaBono).toHaveBeenCalledWith('tx', 5, null);
    expect(await servicio.eliminarBono(5)).toEqual({ status: 200 });
    expect(repo.quitarBonoATodos).toHaveBeenCalledWith('tx', 5);
    const nada = crear({ bono: vi.fn(async () => null) });
    expect(await error(nada.servicio.desactivarBono(5))).toMatchObject({ status: 404 });
    expect(nada.repo.desactivarBono).not.toHaveBeenCalled();
  });

  it('valor del bono: actualiza la asignación o la crea (bonus/update)', async () => {
    const { servicio, repo } = crear();
    await servicio.valorBono(actor, 5, 3, { value: '99.5' });
    expect(repo.valorBonoUsuario).toHaveBeenCalledWith('tx', 5, 3, '99.5');
    const sin = crear({ asignacionesBono: vi.fn(async () => []) });
    await sin.servicio.valorBono(actor, 5, 3, { value: 10 });
    expect(sin.repo.asignarBono).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idConcepto: 5, idUsuario: 3, valor: '10' }),
    );
  });

  it('guardar bonos: nuevos, existentes y eliminados (saveBonus)', async () => {
    const { servicio, repo } = crear({
      asignacionesBono: vi.fn(async (_tx: unknown, id: number) => (id === 5 ? [40] : [])),
    });
    await servicio.guardarBonos(actor, 3, {
      aData: {
        '5': { label: 'Rodamiento', value: '$ 120.000' },
        '6': { label: 'Otro', value: '1.000,50' },
        nuevo_0: { label: 'Nuevo', value: '2000' },
      },
      eliminados: ['7'],
    });
    // Corrige Dolibarr: los eliminados se desactivan y se quitan, no se borran del catálogo
    expect(repo.desactivarBono).toHaveBeenCalledWith('tx', 7);
    expect(repo.quitarBonoATodos).toHaveBeenCalledWith('tx', 7);
    expect(repo.valorAsignacionBono).toHaveBeenCalledWith(
      'tx',
      40,
      '120000',
      '2026-12-08 15:30:00',
    );
    expect(repo.asignarBono).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idConcepto: 6, valor: '1000.5' }),
    );
    expect(repo.crearBono).toHaveBeenCalledWith('tx', {
      label: 'Nuevo',
      activo: true,
      cuenta: null,
    });
    expect(repo.asignarBono).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idConcepto: 77, valor: '2000' }),
    );
    expect(
      await error(servicio.guardarBonos(actor, 3, { aData: { nuevo_1: { label: '', value: 1 } } })),
    ).toMatchObject({ status: 400 });
  });

  it('crear deducción recurrente: la asigna y devuelve las vigentes del período', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.crearDeduccion(actor, {
      label: 'Préstamo',
      default: '50000',
      global: 'false',
      fkuser: 3,
      active: 1,
      inicioPeriodo: '01/12/2026',
      finPeriodo: '31/12/2026',
    });
    expect(repo.crearDeduccion).toHaveBeenCalledWith('tx', {
      label: 'Préstamo',
      valor: '50000',
      global: false,
      idUsuario: 3,
      activo: true,
      cuenta: null,
    });
    expect(repo.asignarDeduccion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idConcepto: 88, idUsuario: 3, valor: '50000' }),
    );
    expect(repo.deduccionesAsignadas).toHaveBeenCalledWith('db', 3, '2026-12-01', '2026-12-31');
    expect(r).toEqual({ aResult: {}, sum: '0' });
    // Corrige Dolibarr: sin nombre ya no se acepta aunque traiga valor
    expect(await error(servicio.crearDeduccion(actor, { default: '1' }))).toMatchObject({
      status: 400,
    });
  });

  it('deducción de otro módulo: no se desactiva ni se le cambia la cuenta', async () => {
    const { servicio, repo } = crear({
      deduccionesProtegidas: vi.fn(async () => new Map([[4, 'Cobro del viático V-1']])),
    });
    expect(await servicio.desactivarDeduccion(4)).toEqual({
      status: false,
      msg: 'Cobro del viático V-1',
    });
    expect(await servicio.cuentaDeduccion(4, { cuenta: '1' })).toEqual({
      status: false,
      msg: 'Cobro del viático V-1',
    });
    expect(await servicio.eliminarDeduccion(actor, 4, 3)).toEqual({ status: 300 });
    expect(repo.desactivarDeduccion).not.toHaveBeenCalled();
    const nada = crear({ deduccion: vi.fn(async () => null) });
    expect(await error(nada.servicio.desactivarDeduccion(4))).toMatchObject({ status: 404 });
  });

  it('eliminar deducción: la desactiva y se la quita solo al empleado', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminarDeduccion(actor, 4, 3)).toEqual({ status: 200 });
    expect(repo.desactivarDeduccion).toHaveBeenCalledWith('tx', 4);
    expect(repo.quitarDeduccionAUsuario).toHaveBeenCalledWith('tx', 4, 3);
  });

  it('guardar deducciones: valor suelto o { value }; salta las de otro módulo', async () => {
    const { servicio, repo } = crear({
      asignacionesDeduccion: vi.fn(async (_tx: unknown, id: number) => (id === 4 ? [12] : [])),
      deduccionesProtegidas: vi.fn(
        async (_tx: unknown, ids: number[]) => new Map(ids.includes(8) ? [[8, 'otro']] : []),
      ),
    });
    expect(
      await servicio.guardarDeducciones(actor, 3, {
        aData: { '4': '30000', '9': { label: 'x', rowid: 9, value: '12000' }, '8': 1 },
      }),
    ).toEqual({ message: 'Deducciones guardadas' });
    expect(repo.valorAsignacionDeduccion).toHaveBeenCalledWith(
      'tx',
      12,
      '30000',
      '2026-12-08 15:30:00',
    );
    expect(repo.asignarDeduccion).toHaveBeenCalledTimes(1);
    expect(repo.asignarDeduccion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idConcepto: 9, valor: '12000' }),
    );
    expect(await error(servicio.guardarDeducciones(actor, 3, { aData: {} }))).toMatchObject({
      status: 400,
    });
  });

  it('catálogo de deducciones con el valor del empleado (getDeductions)', async () => {
    const { servicio } = crear();
    expect(await servicio.catalogoDeducciones(3)).toEqual({
      '4': { rowid: 4, label: 'Préstamo', value: '30000' },
      '6': { rowid: 6, label: 'Fondo', value: null },
    });
  });

  it('recurrentes del período por empleado', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.recurrentesPeriodo({
      fk_users: [3, '3', 'x'],
      inicioPeriodo: '01/12/2026',
      finPeriodo: '15/12/2026',
    });
    expect(Object.keys(r)).toEqual(['3']);
    expect(r['3']).toMatchObject({ bonosRecurrentes: '100', deduccionesRecurrentes: '0' });
    expect(repo.bonosVigentes).toHaveBeenCalledWith('db', 3, '2026-12-01', '2026-12-15');
    expect(await error(servicio.recurrentesPeriodo({ fk_users: [3] }))).toMatchObject({
      status: 400,
    });
    expect(
      await error(servicio.recurrentesPeriodo({ fk_users: 3, inicioPeriodo: '01/12/2026' })),
    ).toMatchObject({ status: 400 });
  });

  it('deducciones sin período: las vigentes hoy', async () => {
    const { servicio, repo } = crear();
    await servicio.deducciones(3, {});
    expect(repo.deduccionesAsignadas).toHaveBeenCalledWith('db', 3, '2026-12-08', '2026-12-08');
  });

  it('libranzas con la forma del PHP ({ "0": …, suma })', async () => {
    const { servicio } = crear();
    const r = await servicio.libranzas(3);
    expect(r.suma).toBe('50000');
    expect(r['0']).toMatchObject({ rowid: 3, cuotas_pagadas: 2 });
  });
});
