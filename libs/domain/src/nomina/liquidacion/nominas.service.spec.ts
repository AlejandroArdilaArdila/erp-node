import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { DatosSnapshot } from './liquidacion-historial.reglas.js';
import type { LiquidacionDetalleRepositorio } from './liquidacion-detalle.repositorio.js';
import type { LiquidacionRepositorio } from './liquidacion.repositorio.js';
import { NominasService } from './nominas.service.js';

const actor = { id: 7, login: 'nomina', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const TODAS = [
  'deducciones_nomina',
  'devengos_nomina',
  'nomina_liquidacion_conceptos',
  'nomina_liquidacion_horas_dia',
  'retenciones_renta_trabajo',
  'retenciones_no_constitutivos',
  'retenciones_rentas_exentas',
  'libranzas_pagos',
  'deducciones',
  'retenciones',
  'retenciones_semestrales',
  'horas_extras',
  'nomina_vacaciones_pagos',
  'nomina_base_cotizacion',
];

const foto = (neto: string): DatosSnapshot => ({
  fila: { total_neto: neto, dias_trabajados: '15' },
  deducciones: [],
  conceptos: [],
  devengos: null,
  deduccionesNomina: null,
  horasDia: [],
});

function crear(sobre: Record<string, unknown> = {}, constantes: Record<string, string> = {}) {
  let siguiente = 100;
  const repo = {
    tablasExistentes: vi.fn(async () => new Set(TODAS)),
    existeColumna: vi.fn(async () => true),
    bloquearPeriodo: vi.fn(async () => []),
    validadasEnPeriodo: vi.fn(async () => ['NOM-2026-12-I (1 empleado(s))']),
    porcentajesArl: vi.fn(async () => new Map([[3, '0.522']])),
    insertarFilaEmpleado: vi.fn(async () => ++siguiente),
    eliminarFilaEmpleado: vi.fn(async () => undefined),
    datosSnapshot: vi.fn(async (_tx: unknown, id: number) => foto(id === 50 ? '900' : '805417.5')),
    insertarRetencion: vi.fn(async () => undefined),
    insertarRetencionSemestral: vi.fn(async () => undefined),
    actualizarPorcentajeRetencion: vi.fn(async () => undefined),
    insertarListaRetencion: vi.fn(async () => undefined),
    insertarPagosLibranza: vi.fn(async () => undefined),
    insertarDeduccionesNomina: vi.fn(async () => undefined),
    insertarDevengos: vi.fn(async () => undefined),
    insertarHorasExtras: vi.fn(async () => undefined),
    insertarDeduccionesRecurrentes: vi.fn(async () => undefined),
    nombresBonos: vi.fn(async () => new Map()),
    insertarConceptos: vi.fn(async () => undefined),
    insertarHorasDia: vi.fn(async () => undefined),
    insertarPagosVacaciones: vi.fn(async () => undefined),
    devengadoDelMes: vi.fn(async () => '2000000'),
    insertarBaseCotizacion: vi.fn(async () => undefined),
    filasRetiradas: vi.fn(async () => []),
    liquidacionDelPeriodo: vi.fn(async () => null),
    crearLiquidacion: vi.fn(async () => 12),
    actualizarLiquidacion: vi.fn(async () => undefined),
    asignarLiquidacion: vi.fn(async () => undefined),
    recalcularTotales: vi.fn(async () => undefined),
    registrarHistorial: vi.fn(async () => 40),
    registrarCambiosCampos: vi.fn(async () => undefined),
    crearBorrador: vi.fn(async () => 13),
    filaEmpleado: vi.fn(async () => ({
      id: 50,
      idUsuario: 3,
      idLiquidacion: 12,
      estado: 1,
      inicio: '2026-12-01',
      fin: '2026-12-15',
      inicioLiquidacion: '2026-12-01',
      estadoLiquidacion: 1,
    })),
    marcarEliminada: vi.fn(async () => undefined),
    liquidacionConFilas: vi.fn(async () => ({
      ref: 'NOM-2026-12-16',
      inicio: '2026-12-16',
      fin: '2027-01-15',
      estado: 1,
      filas: [
        { id: 50, estado: 1, neto: '1000.5' },
        { id: 51, estado: 3, neto: '2000' },
      ],
    })),
    eliminarLiquidacion: vi.fn(async () => undefined),
    ...sobre,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
    ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => Promise<unknown>) =>
      fn('tx'),
    ),
  };
  const cfg = {
    TIPO_NOMINA: '2',
    SALARIO_MINIMO: '1423500',
    RIESGO_ARL_MINIMO: '0.522',
    ...constantes,
  };
  const valores = { valores: vi.fn(async () => new Map(Object.entries(cfg))) };
  const provisiones = {
    recalcularMes: vi.fn(async (a: number, m: number) => ({
      status: false,
      msg: `pendiente ${a}-${m}`,
    })),
  };
  const servicio = new NominasService(
    repo as unknown as LiquidacionRepositorio,
    repo as unknown as LiquidacionDetalleRepositorio,
    transacciones as unknown as TransaccionesLegado,
    valores as unknown as ConstantesService,
    provisiones,
    { ahora: () => new Date(2026, 11, 8, 15, 4, 5) },
  );
  return { repo, transacciones, provisiones, servicio };
}

const empleado = {
  rowid: 3,
  nombre: 'Ana Pérez',
  username: 'ana',
  salary: 1750905,
  totalDevengado: 875453,
  salarioDevengado: 875453,
  auxTransporte: 0,
  salud: 35018,
  pension: 35018,
  pagoNeto: '805417.5',
  diasTrabajados: 15,
  deduccionesRecurrentes: 0,
  bonosRecurrentes: 0,
  id_contrato: 1,
};

const cuerpo = (extra: Record<string, unknown> = {}, filas: unknown[] = [empleado]) => ({
  starttimepayroll: '01/12/2026',
  endtimepay: '15/12/2026',
  paytime: '2026-12-15',
  status: 1,
  centroCosto: 0,
  user_id: 999,
  aPayroll: Buffer.from(JSON.stringify(filas)).toString('base64'),
  ...extra,
});

const error = async (p: Promise<unknown>): Promise<Record<string, unknown> | null> =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('NominasService: guardar la nómina (setNewPayroll + totalPayroll)', () => {
  it('nueva: fila del empleado, detalles, liquidación, historial una vez y totales', async () => {
    const { servicio, repo, transacciones } = crear();
    const r = await servicio.guardar(
      actor,
      cuerpo({}, [
        {
          ...empleado,
          helpPay: 1000,
          heDetalle: [{ fecha: '2026-12-05', horas: 2, tipo: 'diurna' }],
          bonosOcasionalesJson: [{ concepto: 'Meta', valor: 5000 }],
          deduccionesRecurrentesJson: { 4: { valueSet: 3000 } },
          vacacionesDetalle: [{ fk_vacacion: 8, dias_habiles_periodo: 1 }],
        },
      ]),
    );
    expect(r).toEqual({
      status: 200,
      message: 'Nóminas agregadas',
      id: 101,
      id_liquidacion: 12,
      totalArl: 4570,
      usuarios_ingresados: { 3: 'ana' },
      usuarios_rechazados: [],
    });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'nomina:liquidacion:2026-12-01:2026-12-15',
      expect.any(Function),
    );
    expect(repo.insertarFilaEmpleado).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        tms: '2026-12-08 15:04:05',
        fk_user_creat: 7,
        fk_user: 3,
        status: 1,
        periodo_inicio: '2026-12-01',
        periodo_fin: '2026-12-15',
        fecha_liquidacion: '2026-12-15',
        ref: 'LIQ3-2026-12-I',
        total_neto: '805417.5',
        arl: '4570',
      }),
    );
    expect(repo.insertarDevengos).toHaveBeenCalledWith(
      'tx',
      7,
      101,
      expect.objectContaining({ auxilios_s: '1000' }),
    );
    expect(repo.insertarDeduccionesNomina).not.toHaveBeenCalled();
    expect(repo.insertarDeduccionesRecurrentes).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idNomina: 101, idUsuario: 3 }),
      [{ idConcepto: 4, valor: 3000 }],
    );
    expect(repo.insertarConceptos).toHaveBeenCalledWith('tx', expect.anything(), [
      { tipo: 'bono', idConcepto: null, concepto: 'Meta', valor: '5000', cuenta: null },
    ]);
    expect(repo.insertarHorasDia).toHaveBeenCalledTimes(1);
    expect(repo.insertarPagosVacaciones).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ fechaPago: '2026-12-15' }),
      [{ idVacacion: 8, desde: null, hasta: null, dias: '1', valor: '58364' }],
    );
    expect(repo.crearLiquidacion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        ref: 'NOM-2026-12-I',
        idAutor: 7,
        totales: expect.objectContaining({ pagosnetos: '805417.5', salariosdevengados: '875453' }),
      }),
    );
    expect(repo.asignarLiquidacion).toHaveBeenCalledWith('tx', [101], 12);
    expect(repo.registrarHistorial).toHaveBeenCalledTimes(1);
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        accion: 'crear',
        descripcion: '1 empleado(s), neto $805.418',
        textoLog: 'Creó la liquidación de nómina NOM-2026-12-I - 1 empleado(s), neto $805.418',
      }),
    );
    expect(repo.recalcularTotales).toHaveBeenCalledWith('tx', 12);
    expect(repo.insertarBaseCotizacion).not.toHaveBeenCalled();
  });

  it('volver a guardar: borra la fila anterior con sus detalles y registra qué cambió', async () => {
    const { servicio, repo } = crear({
      bloquearPeriodo: vi.fn(async () => [{ id: 50, idUsuario: 3, idLiquidacion: 12, estado: 1 }]),
      liquidacionDelPeriodo: vi.fn(async () => 12),
    });
    await servicio.guardar(actor, cuerpo());
    expect(repo.eliminarFilaEmpleado).toHaveBeenCalledWith('tx', 50, expect.any(Set));
    expect(repo.crearLiquidacion).not.toHaveBeenCalled();
    expect(repo.actualizarLiquidacion).toHaveBeenCalledWith(
      'tx',
      12,
      expect.objectContaining({ estado: 1, fechaPago: '2026-12-15' }),
    );
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        accion: 'editar',
        descripcion: 'Cambios en 1 empleado(s): Ana Pérez (Total neto)',
      }),
    );
    expect(repo.registrarCambiosCampos).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        idHistorial: 40,
        idLiquidacion: 12,
        idEmpleado: 3,
        ref: 'LIQ3-2026-12-I',
        cambios: 'Total neto: 900 → 805417.5',
        conFkHistorial: true,
        textoLog:
          'Editó datos de nómina del empleado #3 (LIQ3-2026-12-I): Total neto: 900 → 805417.5',
      }),
    );
  });

  it('nómina validada en el período: 409 sin escribir nada', async () => {
    const { servicio, repo } = crear({
      bloquearPeriodo: vi.fn(async () => [{ id: 50, idUsuario: 3, idLiquidacion: 12, estado: 2 }]),
    });
    const e = await error(servicio.guardar(actor, cuerpo()));
    expect(e).toMatchObject({ status: 409 });
    expect(String(e?.error)).toContain(
      'Este período ya tiene la nómina validada NOM-2026-12-I (1 empleado(s))',
    );
    expect(repo.insertarFilaEmpleado).not.toHaveBeenCalled();
  });

  it('estado 0: guarda la fila sin detalles; id null', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.guardar(actor, cuerpo({ status: '0' }));
    expect(r.id).toBeNull();
    expect(repo.insertarDevengos).not.toHaveBeenCalled();
    expect(repo.crearLiquidacion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ estado: 0 }),
    );
  });

  it('cuerpo inválido: 400', async () => {
    const { servicio, repo } = crear();
    for (const malo of [
      cuerpo({ starttimepayroll: '2026-12-01' }),
      cuerpo({ endtimepay: '31/11/2026' }),
      cuerpo({ paytime: '15/12/2026' }),
      cuerpo({ status: 2 }),
      cuerpo({}, []),
      cuerpo({}, [empleado, empleado]),
      cuerpo({}, [{ ...empleado, totalDevengado: 'mucho' }]),
    ]) {
      expect(await error(servicio.guardar(actor, malo))).toMatchObject({ status: 400 });
    }
    expect(repo.insertarFilaEmpleado).not.toHaveBeenCalled();
  });

  it('editar una liquidación: borra a los empleados que ya no vienen y lo deja en el historial', async () => {
    const { servicio, repo } = crear({
      filasRetiradas: vi.fn(async () => [{ id: 60, idUsuario: 9, nombre: 'Luis Gómez' }]),
      liquidacionDelPeriodo: vi.fn(async () => 12),
    });
    await servicio.guardar(actor, cuerpo({ idLiquidacion: 12 }));
    expect(repo.filasRetiradas).toHaveBeenCalledWith('tx', 12, [3]);
    expect(repo.eliminarFilaEmpleado).toHaveBeenCalledWith('tx', 60, expect.any(Set));
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        descripcion: 'Cambios en 1 empleado(s): Empleado retirado de la liquidación: Luis Gómez',
      }),
    );
    expect(repo.registrarCambiosCampos).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        idEmpleado: 9,
        ref: null,
        cambios:
          'Retirado de la liquidación: (sí) → (borrado); Días trabajados: 15 → (vacío); Total neto: 805417.5 → (vacío)',
      }),
    );
  });

  it('base de cotización automática en el último período (quincenal)', async () => {
    const { servicio, repo } = crear();
    await servicio.guardar(actor, cuerpo({ lastPeriod: 2 }));
    expect(repo.devengadoDelMes).toHaveBeenCalledWith('tx', 3, '2026-12-01', '2026-12-31');
    expect(repo.insertarBaseCotizacion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        idNomina: 101,
        basico: '1750905',
        total: '2000000',
        mes: 12,
        anio: 2026,
      }),
    );
  });

  it('contratos 106/109 no suman al total de ARL; centro de costo en la referencia', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.guardar(
      actor,
      cuerpo({ centroCosto: 4 }, [{ ...empleado, id_contrato: '106' }]),
    );
    expect(r.totalArl).toBe(0);
    expect(repo.liquidacionDelPeriodo).toHaveBeenCalledWith('tx', '2026-12-01', '2026-12-15', 4);
    expect(repo.crearLiquidacion).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ ref: 'NOM-2026-12-I-CC4' }),
    );
  });
});

describe('NominasService: borrador, eliminar y auditoría', () => {
  it('borrador con el JSON de la pantalla', async () => {
    const { servicio, repo } = crear();
    expect(
      await servicio.borrador(actor, {
        starttimepayroll: '01/12/2026',
        endtimepay: '30/02/2026',
        dataJson: [{ rowid: 3, deduccionesRecurrentesJson: '{"4":{"valueSet":1}}' }],
      }),
    ).toEqual({ status: true, message: 'Borrador creado', id: 13 });
    expect(repo.crearBorrador).toHaveBeenCalledWith('tx', {
      ahora: '2026-12-08 15:04:05',
      idAutor: 7,
      ref: 'NOM-2026-12-01',
      inicio: '2026-12-01',
      fin: '2026-02-28',
      json: '[{"rowid":3,"deduccionesRecurrentesJson":{"4":{"valueSet":1}}}]',
    });
    expect(await error(servicio.borrador(actor, { dataJson: [] }))).toEqual({
      status: 400,
      error: 'El periodo de pago es obligatorio.',
    });
  });

  it('eliminar la nómina de un empleado (status 3): historial, totales y aviso de provisión', async () => {
    const { servicio, repo, provisiones } = crear();
    expect(await servicio.eliminarNominaEmpleado(actor, 50)).toEqual({
      status: true,
      msg: 'Se eliminó el registro de nómina, pero no se pudo actualizar la provisión: pendiente 2026-12',
    });
    expect(repo.marcarEliminada).toHaveBeenCalledWith('tx', 50);
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        accion: 'eliminar',
        idLiquidacion: 12,
        descripcion: 'Eliminación de la nómina del empleado (id 3) dentro de la liquidación',
      }),
    );
    expect(repo.recalcularTotales).toHaveBeenCalledWith('tx', 12);
    expect(provisiones.recalcularMes).toHaveBeenCalledWith(2026, 12, 7, 'delete');
  });

  it('eliminar: no existe 404, validada 409', async () => {
    const nada = crear({ filaEmpleado: vi.fn(async () => null) });
    expect(await error(nada.servicio.eliminarNominaEmpleado(actor, 1))).toMatchObject({
      status: 404,
    });
    expect(await error(nada.servicio.eliminarFilaEmpleado(actor, 1))).toMatchObject({
      status: 404,
    });
    const validada = crear({
      filaEmpleado: vi.fn(async () => ({
        id: 50,
        idUsuario: 3,
        idLiquidacion: 12,
        estado: 2,
        estadoLiquidacion: 2,
      })),
      liquidacionConFilas: vi.fn(async () => ({
        ref: 'X',
        inicio: null,
        fin: null,
        estado: 2,
        filas: [],
      })),
    });
    expect(await error(validada.servicio.eliminarNominaEmpleado(actor, 50))).toMatchObject({
      status: 409,
    });
    expect(await error(validada.servicio.eliminarFilaEmpleado(actor, 50))).toMatchObject({
      status: 409,
    });
    expect(await error(validada.servicio.eliminarLiquidacion(actor, 12))).toMatchObject({
      status: 409,
    });
    expect(validada.repo.marcarEliminada).not.toHaveBeenCalled();
  });

  it('borrar la fila de un empleado con sus detalles', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminarFilaEmpleado(actor, 50)).toEqual({
      status: 1,
      msg: 'Registro eliminado',
    });
    expect(repo.eliminarFilaEmpleado).toHaveBeenCalledWith('tx', 50, expect.any(Set));
    expect(repo.recalcularTotales).toHaveBeenCalledWith('tx', 12);
  });

  it('eliminar la liquidación completa: filas, historial y provisión de cada mes', async () => {
    const { servicio, repo } = crear();
    expect(await servicio.eliminarLiquidacion(actor, 12)).toEqual({
      status: true,
      msg: 'Registro eliminado. | pendiente 2026-12 | pendiente 2027-1',
      updates: [
        { mes: '2026-12', status: false, msg: 'pendiente 2026-12' },
        { mes: '2027-01', status: false, msg: 'pendiente 2027-1' },
      ],
    });
    expect(repo.eliminarFilaEmpleado).toHaveBeenCalledTimes(2);
    expect(repo.eliminarLiquidacion).toHaveBeenCalledWith('tx', 12);
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        ref: 'NOM-2026-12-16',
        descripcion: 'Liquidación eliminada. Tenía 2 empleado(s), neto $3.001',
      }),
    );
  });

  it('auditoría de pantalla con el detalle por empleado', async () => {
    const { servicio, repo } = crear();
    expect(
      await servicio.auditoria(actor, {
        accion: 'pantalla',
        fk_liquidacion: '12',
        inicioPeriodo: '01/12/2026',
        finPeriodo: '15/12/2026',
        descripcion: 'Ajustes:',
        empleados: [
          { fk_user: 3, nombre: 'Ana', cambios: [{ campo: 'Días', antes: 15, despues: '14.50' }] },
          { fk_user: 4, nombre: '', cambios: [] },
          { fk_user: 0 },
        ],
      }),
    ).toEqual({ status: 1, fk_historial: 40 });
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        accion: 'pantalla',
        idLiquidacion: 12,
        inicio: '2026-12-01',
        fin: '2026-12-15',
        descripcion: 'Ajustes: Ana (Días); #4',
      }),
    );
    expect(repo.registrarCambiosCampos).toHaveBeenCalledTimes(1);
    expect(repo.registrarCambiosCampos).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({ idEmpleado: 3, cambios: 'Días: 15 → 14.5', idHistorial: 40 }),
    );
    expect(await error(servicio.auditoria(actor, { accion: 'crear' }))).toEqual({
      status: 400,
      error: 'Acción de historial no válida',
    });
  });

  it('registrar una acción externa (correo del desprendible) en su transacción', async () => {
    const { repo, transacciones, servicio } = crear();
    expect(
      await servicio.registrarAccion(7, {
        accion: 'correo',
        idLiquidacion: 12,
        ref: 'NOM-2026-12-I',
        inicio: '2026-12-01',
        fin: '2026-12-15',
        descripcion: 'Ana Pérez <ana@x.co>',
      }),
    ).toBe(40);
    expect(transacciones.ejecutar).toHaveBeenCalled();
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        accion: 'correo',
        idAutor: 7,
        ahora: '2026-12-08 15:04:05',
        textoLog:
          'Envió por correo el desprendible de la liquidación de nómina NOM-2026-12-I - Ana Pérez <ana@x.co>',
      }),
    );
  });
});
