import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import type { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import { type CuentaRrhh, resolverCuentaPago } from '../perfil/cuenta-pago-empleado.js';
import type { CuentaPagoEmpleadoService } from '../perfil/cuenta-pago-empleado.service.js';
import type { PerfilNominaService } from '../perfil/perfil-nomina.service.js';
import type { Foto } from './auditoria-nomina.js';
import type { NominaConfiguracionRepositorio } from './nomina-configuracion.repositorio.js';
import { NominaConfiguracionService } from './nomina-configuracion.service.js';
import type { NominaConfiguracionAuditoriaRepositorio } from './nomina-configuracion-auditoria.repositorio.js';
import type { NominaConfiguracionRecurrentesRepositorio } from './nomina-configuracion-recurrentes.repositorio.js';

const actor = { id: 7, login: 'ana', admin: false, entity: 1 } as unknown as UsuarioAutenticado;
const foto = (valor: string): Foto => new Map([['x', { etiqueta: 'X', valor }]]);

const CUENTA: CuentaRrhh = {
  id: 0,
  banco: 'Bancolombia',
  numero: null,
  predeterminada: false,
  idBancoAch: null,
  nombreBancoAch: null,
  codigoBanco: null,
  tipoCuenta: null,
};

function crear(sobre: Record<string, unknown> = {}) {
  let estado = 'antes';
  const repo = {
    esEmpleado: vi.fn(async () => true),
    bancosAbiertos: vi.fn(async () => [{ id: 2, label: 'Daviplata' }]),
    actualizarCuentaEmpresa: vi.fn(async () => {
      estado = 'después';
    }),
    empleados: vi.fn(async () => ({
      filas: [{ id: 135, nombre: 'Ana', idCuentaEmpresa: '2', cuentaEmpresa: 'Daviplata' }],
      total: 1,
    })),
    fotoEmpleado: vi.fn(async () => foto(estado)),
    fotoSeguridadSocial: vi.fn(async () => foto(estado)),
    fotoConceptos: vi.fn(async () => foto(estado)),
    registrarAuditoria: vi.fn(async () => undefined),
    bonos: vi.fn(async () => []),
    catalogoBonos: vi.fn(async () => []),
    borrarBonos: vi.fn(async () => undefined),
    crearConceptoBono: vi.fn(async () => 9),
    existeConceptoBono: vi.fn(async () => true),
    guardarAsignacion: vi.fn(async () => undefined),
    deducciones: vi.fn(async () => []),
    catalogoDeducciones: vi.fn(async () => []),
    deduccionesDeViaticos: vi.fn(async () => new Map<number, string>()),
    conceptosDeAsignaciones: vi.fn(async () => new Map<number, number>()),
    borrarDeducciones: vi.fn(async () => undefined),
    crearConceptoDeduccion: vi.fn(async () => 11),
    existeConceptoDeduccion: vi.fn(async () => true),
    entidadConfigurable: vi.fn(async () => true),
    terceroActivo: vi.fn(async () => true),
    asignarTerceroSeguridadSocial: vi.fn(async () => undefined),
    conceptoExiste: vi.fn(async () => true),
    rolActivo: vi.fn(async () => true),
    cuentaActiva: vi.fn(async () => true),
    guardarCuentasRol: vi.fn(async () => undefined),
    ...sobre,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const reloj = { ahora: () => new Date(2026, 11, 8, 9, 30, 0) };
  // deduccionesDeViaticos vive en la base común de nómina: el mismo fake hace de las dos.
  const rrhh: CuentaRrhh[] = [
    { ...CUENTA, id: 4, numero: '111', predeterminada: false },
    { ...CUENTA, id: 9, numero: '0222', predeterminada: true, tipoCuenta: 'D' },
  ];
  const cuentaPago = {
    deEmpleados: vi.fn(
      async (ids: number[]) => new Map(ids.map((i) => [i, resolverCuentaPago(rrhh, null)])),
    ),
    detalle: vi.fn(async () => ({ cuentaPago: resolverCuentaPago(rrhh, null), cuentas: rrhh })),
  };
  const perfil = { elegirCuentaPredeterminada: vi.fn(async () => ({ msg: 'ok' })) };
  const servicio = new NominaConfiguracionService(
    repo as unknown as NominaConfiguracionRepositorio,
    repo as unknown as NominaConfiguracionRecurrentesRepositorio,
    repo as unknown as NominaConfiguracionAuditoriaRepositorio,
    transacciones,
    reloj,
    { idGrupoNomina: vi.fn(async () => 5) } as unknown as ParametrosNominaService,
    repo as unknown as BaseNominaRepositorio,
    cuentaPago as unknown as CuentaPagoEmpleadoService,
    perfil as unknown as PerfilNominaService,
  );
  return { repo, servicio, cuentaPago, perfil };
}

const error = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const x = e as { getStatus(): number; getResponse(): { error: string } };
    return { status: x.getStatus(), error: x.getResponse().error };
  }
  throw new Error('no falló');
};

describe('NominaConfiguracionService', () => {
  it('empleados: cada fila lleva su cuenta de pago (la de RRHH y Banco) y las cuentas de la empresa', async () => {
    const { servicio, cuentaPago } = crear();
    const r = await servicio.empleados({ desde: 0, cantidad: 50 });
    expect(cuentaPago.deEmpleados).toHaveBeenCalledWith([135]);
    expect(r.cuentasEmpresa).toEqual([{ id: 2, label: 'Daviplata' }]);
    expect(r.filas[0]).toMatchObject({
      id: 135,
      cuentaEmpresa: 'Daviplata',
      cuentaPago: { origen: 'predeterminada', idCuenta: 9, numero: '0222', tipoCuenta: 'D' },
    });
  });

  it('cuenta de la empresa: audita nomina_empleados con hora local y lo que cambió', async () => {
    const { repo, servicio } = crear();
    await servicio.actualizarCuentaEmpresa(actor, 135, { idCuentaEmpresa: 2 });
    expect(repo.actualizarCuentaEmpresa).toHaveBeenCalledWith('tx', 135, 2);
    expect(repo.registrarAuditoria).toHaveBeenCalledWith('tx', {
      modulo: 'nomina_empleados',
      card: '/custom/nomina/configuracion.php',
      elementtype: 'nomina_empleado',
      idElemento: 135,
      idUsuario: 7,
      ahora: '2026-12-08 09:30:00',
      cambios: [{ campo: 'x', etiqueta: 'X', antes: 'antes', despues: 'después' }],
    });
    await servicio.actualizarCuentaEmpresa(actor, 135, { idCuentaEmpresa: null });
    expect(repo.actualizarCuentaEmpresa).toHaveBeenLastCalledWith('tx', 135, null);
  });

  // Corrige Dolibarr: "actualizar" respondía éxito aunque el usuario no fuera empleado de nómina.
  it('cuenta de la empresa: 404 si no es empleado de nómina', async () => {
    const { servicio } = crear({ esEmpleado: vi.fn(async () => false) });
    expect(await error(servicio.actualizarCuentaEmpresa(actor, 5, { idCuentaEmpresa: 2 }))).toEqual(
      { status: 404, error: 'El empleado no existe o no es de nómina.' },
    );
  });

  it('cuenta de la empresa: rechaza cuentas cerradas o inexistentes', async () => {
    const { servicio, repo } = crear();
    expect(
      (await error(servicio.actualizarCuentaEmpresa(actor, 135, { idCuentaEmpresa: 99 }))).status,
    ).toBe(400);
    expect(repo.actualizarCuentaEmpresa).not.toHaveBeenCalled();
  });

  // Fuente única: el número y el tipo de la cuenta del empleado ya no se guardan en la configuración.
  it('cuenta de la empresa: número o tipo de cuenta del empleado → 400 (se editan en RRHH y Banco)', async () => {
    const { servicio, repo } = crear();
    for (const cuerpo of [
      { numeroCuenta: '1' },
      { idCuentaEmpresa: 2, tipoCuenta: 'Cuenta de ahorro' },
    ]) {
      expect(await error(servicio.actualizarCuentaEmpresa(actor, 135, cuerpo))).toEqual({
        status: 400,
        error: 'El número y el tipo de cuenta del empleado se editan en RRHH y Banco.',
      });
    }
    expect(repo.actualizarCuentaEmpresa).not.toHaveBeenCalled();
  });

  it('cuentas del empleado: la de pago y sus cuentas de RRHH y Banco con la predeterminada', async () => {
    const { servicio } = crear();
    const r = await servicio.cuentasEmpleado(135);
    expect(r.cuentaPago).toMatchObject({ origen: 'predeterminada', idCuenta: 9 });
    expect(r.cuentas).toEqual([
      { id: 4, etiqueta: 'Bancolombia — 111 (Ahorros)', predeterminada: false },
      { id: 9, etiqueta: 'Bancolombia — 0222 (Corriente)', predeterminada: true },
    ]);
    const { servicio: otro } = crear({ esEmpleado: vi.fn(async () => false) });
    expect((await error(otro.cuentasEmpleado(5))).status).toBe(404);
  });

  it('cuenta predeterminada: usa la misma operación del perfil (transacción, candado y copia)', async () => {
    const { servicio, perfil } = crear();
    const r = await servicio.elegirCuentaPredeterminada(actor, 135, { idCuenta: 4 });
    expect(perfil.elegirCuentaPredeterminada).toHaveBeenCalledWith(actor, 135, 4);
    expect(r.cuentas).toHaveLength(2);
    expect(
      (await error(servicio.elegirCuentaPredeterminada(actor, 135, { idCuenta: 'x' }))).status,
    ).toBe(400);
    const { servicio: otro, perfil: p2 } = crear({ esEmpleado: vi.fn(async () => false) });
    expect((await error(otro.elegirCuentaPredeterminada(actor, 5, { idCuenta: 4 }))).status).toBe(
      404,
    );
    expect(p2.elegirCuentaPredeterminada).not.toHaveBeenCalled();
  });

  // Corrige Dolibarr: el valor se convertía con (float) y "abc" quedaba en 0.
  it('bonos: el valor es un decimal exacto (texto) y se rechaza lo que no es número', async () => {
    const { repo, servicio } = crear();
    expect(
      (await error(servicio.guardarBonos(actor, 135, { bonos: [{ idConcepto: 1, valor: 'abc' }] })))
        .status,
    ).toBe(400);
    expect(
      (
        await error(
          servicio.guardarBonos(actor, 135, {
            bonos: [{ idConcepto: 1, valor: '1', desde: '2026-05-01', hasta: '2026-01-01' }],
          }),
        )
      ).error,
    ).toContain('la fecha final es anterior a la inicial');
    await servicio.guardarBonos(actor, 135, {
      bonos: [{ concepto: 'Bono rodamiento', valor: 175000.5, desde: '2026-01-01' }],
    });
    expect(repo.crearConceptoBono).toHaveBeenCalledWith('tx', 'Bono rodamiento');
    expect(repo.guardarAsignacion).toHaveBeenCalledWith('tx', 'user_bonus', {
      id: 0,
      idUsuario: 135,
      idConcepto: 9,
      valor: '175000.5',
      desde: '2026-01-01',
      hasta: null,
      ahora: '2026-12-08 09:30:00',
    });
  });

  it('deducciones: la de Gastos y viáticos no se quita (400 con el motivo del hook)', async () => {
    const { repo, servicio } = crear({
      conceptosDeAsignaciones: vi.fn(async () => new Map([[4, 30]])),
      deduccionesDeViaticos: vi.fn(async () => new Map([[30, 'VIA-0001']])),
    });
    expect(await error(servicio.guardarDeducciones(actor, 112, { eliminados: [4] }))).toEqual({
      status: 400,
      error: 'Cobro del saldo del viático VIA-0001: se gestiona desde Gastos y viáticos.',
    });
    expect(repo.borrarDeducciones).not.toHaveBeenCalled();
  });

  it('deducciones: la de Gastos y viáticos no se cambia; la nueva crea el concepto sin ceros de más', async () => {
    const { repo, servicio } = crear({
      conceptosDeAsignaciones: vi.fn(async () => new Map([[4, 30]])),
      deduccionesDeViaticos: vi.fn(async () => new Map([[30, 'VIA-0001']])),
    });
    await servicio.guardarDeducciones(actor, 112, {
      deducciones: [
        { id: 4, valor: '1' },
        { concepto: 'Libranza Banco', valor: '20000.50' },
      ],
    });
    expect(repo.crearConceptoDeduccion).toHaveBeenCalledWith('tx', 'Libranza Banco', '20000.5');
    expect(repo.guardarAsignacion).toHaveBeenCalledTimes(1);
    expect(repo.guardarAsignacion).toHaveBeenCalledWith(
      'tx',
      'user_deductions',
      expect.objectContaining({ idConcepto: 11, valor: '20000.50' }),
    );
  });

  it('deducciones: el catálogo no ofrece las de Gastos y viáticos y la fila lleva el bloqueo', async () => {
    const { servicio } = crear({
      deducciones: vi.fn(async () => [{ id: 4, idConcepto: 30 }]),
      catalogoDeducciones: vi.fn(async () => [
        { id: 30, label: 'Viático', valor: '1' },
        { id: 31, label: 'Libranza', valor: '2' },
      ]),
      deduccionesDeViaticos: vi.fn(async () => new Map([[30, 'VIA-0001']])),
    });
    const r = await servicio.deducciones(112);
    expect(r.catalogo.map((c) => c.id)).toEqual([31]);
    expect(r.asignadas[0]).toMatchObject({
      bloqueo: 'Cobro del saldo del viático VIA-0001: se gestiona desde Gastos y viáticos.',
    });
  });

  // Corrige Dolibarr: actualizar_seguridad_social pisaba el porcentaje de RIESGO_ARL con un id.
  it('seguridad social: solo EPS, ARL, AFP, CAJA y CESANTIAS reciben un tercero', async () => {
    const { repo, servicio } = crear({ entidadConfigurable: vi.fn(async () => false) });
    expect(await error(servicio.asignarTercero(actor, 60, { idTercero: 3 }))).toEqual({
      status: 404,
      error: 'La entidad de seguridad social no existe.',
    });
    expect(repo.asignarTerceroSeguridadSocial).not.toHaveBeenCalled();
  });

  it('seguridad social: el tercero debe estar activo; audita la pestaña seguridad_social', async () => {
    const { repo, servicio } = crear({ terceroActivo: vi.fn(async () => false) });
    expect((await error(servicio.asignarTercero(actor, 40, { idTercero: 3 }))).status).toBe(400);
    await servicio.asignarTercero(actor, 40, { idTercero: null });
    expect(repo.asignarTerceroSeguridadSocial).toHaveBeenCalledWith('tx', 40, null);
    expect(repo.registrarAuditoria).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        modulo: 'nomina_configuracion',
        card: '/custom/nomina/configuracion.php#seguridad_social',
        idElemento: 1,
      }),
    );
  });

  it('cuentas por rol: valida la cuenta del PUC y el rol; vacío deja NULL', async () => {
    const { repo, servicio } = crear({
      cuentaActiva: vi.fn(async (_tx, c: string) => c === '5105'),
    });
    expect(await error(servicio.cuentasConcepto(actor, 3, 2, { cuentaDebito100: '9999' }))).toEqual(
      { status: 400, error: 'La cuenta 9999 no existe en el PUC o está inactiva.' },
    );
    await servicio.cuentasConcepto(actor, 3, 2, { cuentaDebito: ' 5105 ', cuentaCredito: '' });
    expect(repo.guardarCuentasRol).toHaveBeenCalledWith('tx', 'c_nomina_config_contable', {
      columnaFk: 'fk_concepto',
      idFila: 3,
      idRol: 2,
      entidad: 1,
      cambios: [
        { columna: 'cuenta_debito', valor: '5105' },
        { columna: 'cuenta_credito', valor: null },
      ],
    });
    const otro = crear({ rolActivo: vi.fn(async () => false) });
    expect(
      (await error(otro.servicio.cuentasSeguridadSocial(actor, 45, 9, { cuentaDebito: '5105' })))
        .status,
    ).toBe(400);
  });
});
