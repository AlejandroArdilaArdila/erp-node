import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { MotorEgresosService } from '@erp/domain/compras';
import { OrigenAnticipoVacaciones } from './origen-anticipo-vacaciones.js';
import { OrigenCesantiasFondo } from './origen-cesantias-fondo.js';
import { OrigenPrima } from './origen-prima.js';
import { calculoAnticipoEjemplo } from './pagos-nomina.ejemplo.js';
import { MENSAJE_PERIODO_CERRADO, PagosNominaService } from './pagos-nomina.service.js';

const ACTOR: UsuarioAutenticado = { id: 9, login: 'nom', nombre: 'N', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const AHORA = () => new Date(2026, 11, 9, 10, 0, 0);

/** PUC de las pruebas: todas las cuentas de las líneas existen, son hoja y están activas. */
const PUC = [
  '261005',
  '510506',
  '510503',
  '237005',
  '238030',
  '510570',
  '510572',
  '237010',
  '250505',
  '261010',
  '510530',
  '510536',
];

type Sobre = {
  cuentaSinContable?: boolean;
  cesantiaPagada?: boolean;
  anticipoVigente?: { idEgreso: number; idNota: number | null; refEgreso: string } | null;
  conciliada?: boolean;
  periodoCerrado?: boolean;
  saldoPasivo?: string;
  sinColumnaTercero?: boolean;
  calculo?: ReturnType<typeof calculoAnticipoEjemplo>;
  primaPagada?: boolean;
  primaEnNomina?: number;
  anticipadoPrima?: string;
  saldosPrima?: Record<string, string>;
};

function crear(o: Sobre = {}) {
  const orden: string[] = [];
  const libres = {
    tercero: vi.fn(async (_tx: unknown, tipo: number, id: number) => ({
      id,
      nombre: tipo === 3 ? 'Ana Pérez' : 'Porvenir',
      codigo: tipo === 2 ? 'FONDO1' : null,
      documento: null,
    })),
    cuentas: vi.fn(async (_tx: unknown, codigos: string[]) => {
      const m = new Map();
      for (const c of codigos) {
        if (PUC.includes(c))
          m.set(c, { codigo: c, nombre: `Cuenta ${c}`, grupo: 6, hoja: true, activa: true });
      }
      return m;
    }),
    bancosPorCuenta: vi.fn(async () => new Map()),
  };
  const egresos = {
    cuentasBancariasPorId: vi.fn(async (_tx: unknown, ids: number[]) =>
      ids.map((id) => ({
        id,
        nombre: `Banco ${id}`,
        cerrada: false,
        caja: false,
        numeroCuenta: '11100505',
        contable:
          o.cuentaSinContable && id === 4
            ? null
            : { codigo: '11100505', nombre: 'Bancos', grupo: 2 },
      })),
    ),
    facturas: vi.fn(async () => []),
    crearEgreso: vi.fn(async () => {
      orden.push('egreso');
      return 300;
    }),
    metodoEgreso: vi.fn(),
    movimientoEgreso: vi.fn<(tx: unknown, m: Record<string, unknown>) => Promise<void>>(),
    refsEgreso: vi.fn(async () => []),
    validarEgreso: vi.fn(),
    asiento: vi.fn<
      (
        tx: unknown,
        a: {
          tipoTercero?: number;
          idProveedor: number;
          movimientos: Array<{
            cuenta: string;
            naturaleza: string;
            valor: string;
            tercero?: { tipo: number; id: number } | null;
          }>;
        },
      ) => Promise<void>
    >(),
    lineaBanco: vi.fn(async () => 1),
    auditoriaEgreso: vi.fn(),
    marcarPagada: vi.fn(),
    // Anular
    egresoParaAnular: vi.fn(async (_tx: unknown, id: number) => ({
      id,
      ref: 'CE1226-0000001',
      estado: 10,
      tipo: 3,
      tipoTercero: 3,
      idTercero: 3,
      idPagoEncabezado: 0,
      total: '1012000',
      fecha: '2026-12-09',
      complejo: false,
    })),
    facturasDelEgreso: vi.fn(async () => []),
    fechasAsiento: vi.fn(async () => [{ fecha: '2026-12-09', documento: '2026-12-09' }]),
    lineasBanco: vi.fn(async () => [
      {
        id: 77,
        idCuenta: 3,
        monto: '-1012000',
        conciliada: o.conciliada ?? false,
        etiqueta: 'x',
        tipo: 'VIR',
        numero: 'CE1226-0000001',
        fecha: '2026-12-09',
        extracto: '2026-12',
        banco: 'Banco 3',
        libre: true,
      },
    ]),
    pagosDolibarr: vi.fn(async () => []),
    borrarAsiento: vi.fn(async () => orden.push('borrarAsiento')),
    borrarLineaBanco: vi.fn(),
    asientoContrario: vi.fn(),
    reversarLineaBanco: vi.fn(),
    marcarAnulado: vi.fn(async () => orden.push('anulado')),
    anticiposDelEgreso: vi.fn(async () => []),
  };
  const periodos = {
    validarFecha: vi.fn(async () => null),
    fechaParaContabilizar: vi.fn(async (_tx: unknown, _e: number, fecha: string) => ({
      fecha,
      original: null,
    })),
    mensajeDesdeError: vi.fn(async () => null),
    asientoCerrado: vi.fn(async () =>
      o.periodoCerrado ? { idBloqueo: 1, periodo: 'noviembre de 2026' } : null,
    ),
    anotarReversa: vi.fn(),
  };
  const constantes = {
    valores: async () => new Map([['INTEGROS_COMPROBANTEEGRESOS_MASCARA', 'CE{mm}{yy}-{0000000}']]),
  };
  const motor = new MotorEgresosService(
    libres as never,
    egresos as never,
    constantes as never,
    periodos as never,
    { ahora: AHORA },
  );
  const generadas = {
    numeracion: vi.fn(async () => ({ mascara: 'NC{yy}-{0000}', sinDecimales: false })),
    crearValidada: vi.fn(async (_tx: unknown, _a: unknown, n: { lineas: unknown[] }) => {
      orden.push('nota');
      void n;
      return { idNota: 55, ref: 'NC26-0001' };
    }),
  };
  const notas = {
    empresa: vi.fn(async () => 'Empresa'),
    anularGenerada: vi.fn(async () => {
      orden.push('anularNota');
    }),
  };
  const candados: string[][] = [];
  const transacciones = {
    ejecutarConBloqueos: vi.fn(async (nombres: string[], fn: (tx: unknown) => unknown) => {
      candados.push([...nombres]);
      return fn('TX');
    }),
  };

  // Vacaciones
  const calculo = o.calculo ?? calculoAnticipoEjemplo();
  const vacaciones = { calcularAnticipo: vi.fn(async () => calculo) };
  const repoVacaciones = {
    tablasPago: vi.fn(async () => ({ egresos: true, pagos: true })),
    columnasAnticipo: vi.fn(async () => true),
    vacacion: vi.fn(async () => calculo.vacacion),
    empleado: vi.fn(async () => ({ nombre: 'Ana' })),
    pagosNomina: vi.fn(async () => [{ ref: 'NOM-0005', status: 0, dias: '3' }]),
  };
  // Cesantías
  const cesantias = { conEgreso: vi.fn(async () => true) };
  const repo = {
    anticipoVigente: vi.fn(async () => o.anticipoVigente ?? null),
    refEgreso: vi.fn(async () => 'CE1226-0000001'),
    nominaValidadaConVacaciones: vi.fn(async () => ''),
    vincularVacacion: vi.fn(async () => orden.push('vincularVacacion')),
    registrarPagoVacacion: vi.fn<(tx: unknown, p: Record<string, unknown>) => Promise<void>>(),
    lineasEgresoConTercero: vi.fn(async () => !o.sinColumnaTercero),
    empleadoRol: vi.fn(async () => ({ nombre: 'Ana', rol: 2, nombreRol: 'Operativo' })),
    cuentasConceptoEmpleado: vi.fn(async (_tx: unknown, _u: number, codigo: string) =>
      codigo === 'cesantias_consolidadas'
        ? { debito: '261010', credito: '', centroCostos: 7 }
        : { debito: '510530', credito: '261005', centroCostos: 7 },
    ),
    cesantiaParaPago: vi.fn(async () => ({
      id: 4,
      idUsuario: 3,
      nombre: 'Ana',
      fecha: '2025-12-31',
      anio: 2025,
      valor: '1000000.00',
      idEgreso: o.cesantiaPagada ? 301 : 0,
      estadoEgreso: o.cesantiaPagada ? 10 : null,
      refEgreso: o.cesantiaPagada ? 'CE1226-0000002' : null,
      fondo: 'Porvenir',
      idFondo: 800,
    })),
    saldoPasivoCesantias: vi.fn(async () => o.saldoPasivo ?? '900000'),
    vincularCesantia: vi.fn(async () => orden.push('vincularCesantia')),
    primaParaPago: vi.fn(async () => ({
      id: 12,
      idUsuario: 3,
      nombre: 'Ana Pérez',
      anio: 2026,
      semestre: 2,
      valor: '1500000',
      idEgreso: o.primaPagada ? 302 : 0,
      estadoEgreso: o.primaPagada ? 10 : null,
      refEgreso: o.primaPagada ? 'CE1226-0000003' : null,
    })),
    nominasConPrima: vi.fn(async () => o.primaEnNomina ?? 0),
    saldoProvisionEmpleado: vi.fn(
      async (_tx: unknown, cuenta: string) => (o.saldosPrima ?? {})[cuenta] ?? '0',
    ),
    vincularPrima: vi.fn(async () => orden.push('vincularPrima')),
  };
  const repoPrimas = {
    anticiposVigentes: vi.fn(
      async () => new Map([[3, Decimal.desdeTexto(o.anticipadoPrima ?? '0')]]),
    ),
  };
  const servicio = new PagosNominaService(
    new OrigenAnticipoVacaciones(vacaciones as never, repoVacaciones as never, repo as never),
    new OrigenCesantiasFondo(cesantias as never, repo as never),
    new OrigenPrima(repoPrimas as never, repo as never),
    motor,
    generadas as never,
    notas as never,
    transacciones as never,
    { ahora: AHORA },
  );
  return { servicio, egresos, generadas, notas, repo, vacaciones, candados, orden, periodos };
}

const MEDIOS_VAC = { fecha: '2026-12-09', medios: [{ idCuenta: 3, valor: '1012000' }] };

describe('PagosNominaService: anticipo de vacaciones', () => {
  it('nota de causación + egreso del neto + vínculo, en una transacción con candados en orden', async () => {
    const { servicio, egresos, generadas, repo, candados, orden } = crear();
    const r = await servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, MEDIOS_VAC);
    expect(r).toEqual({
      idEgreso: 300,
      refEgreso: 'CE1226-0000001',
      idNota: 55,
      refNota: 'NC26-0001',
      neto: '1012000',
      mensaje:
        'Nota de causación y egreso generados con éxito. La nómina en borrador NOM-0005 incluye esta vacación: vuelve a guardarla para que no la pague otra vez.',
    });
    expect(candados).toEqual([['egresos-consecutivo', 'notas-contables-consecutivo']]);
    expect(orden).toEqual(['nota', 'egreso', 'vincularVacacion']);
    // Nota con los nombres del PUC y el tercero de cada línea; sin tipo (sin máscara por tipo).
    const n = generadas.crearValidada.mock.calls[0]?.[2] as unknown as {
      lineas: Array<{ cuenta: string; nombreCuenta: string; tipoTercero: number }>;
      tipoNota: unknown;
    };
    expect(n.tipoNota).toBeNull();
    expect(n.lineas).toHaveLength(10);
    expect(n.lineas[3]).toMatchObject({
      cuenta: '237005',
      nombreCuenta: 'Cuenta 237005',
      tipoTercero: 2,
    });
    // Egreso a nombre del empleado, una línea a salarios por pagar sin tercero propio.
    expect(egresos.crearEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ tipo: 3, tipoTercero: 3, idProveedor: 3, total: '1012000' }),
    );
    expect(egresos.movimientoEgreso.mock.calls.map((c) => c[1])).toEqual([
      expect.objectContaining({
        cuenta: '250505',
        debito: '1012000',
        credito: '0',
        centroCostos: 7,
      }),
    ]);
    expect(egresos.movimientoEgreso.mock.calls[0]?.[1]).not.toHaveProperty('tercero');
    expect(repo.registrarPagoVacacion).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        idVacacion: 12,
        idEgreso: 300,
        idNota: 55,
        neto: '1012000',
        provisionUsada: '800000',
        gasto: '200000',
        fecha: '2026-12-09',
      }),
    );
  });

  it('el monto del cliente se ignora: el egreso usa el neto del servidor', async () => {
    const { servicio, egresos } = crear();
    await servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, { ...MEDIOS_VAC, totalNeto: 5000000 });
    expect(egresos.crearEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ total: '1012000' }),
    );
  });

  it('los medios deben sumar exactamente el neto (sin escribir nada)', async () => {
    const { servicio, egresos, generadas } = crear();
    await expect(
      servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, {
        medios: [{ idCuenta: 3, valor: '1011999' }],
        totalNeto: 1011999,
      }),
    ).rejects.toMatchObject(error(/suman \$ 1\.011\.999 y el neto a pagar es \$ 1\.012\.000/));
    expect(generadas.crearValidada).not.toHaveBeenCalled();
    expect(egresos.crearEgreso).not.toHaveBeenCalled();
  });

  it('banco sin cuenta contable → {error} antes de la nota y del egreso', async () => {
    const { servicio, egresos, generadas } = crear({ cuentaSinContable: true });
    await expect(
      servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, {
        medios: [
          { idCuenta: 3, valor: '1000000' },
          { idCuenta: 4, valor: '12000' },
        ],
      }),
    ).rejects.toMatchObject(error(/Banco 4 no tiene cuenta contable/));
    expect(generadas.crearValidada).not.toHaveBeenCalled();
    expect(egresos.crearEgreso).not.toHaveBeenCalled();
  });

  it('cuenta de la nota fuera del PUC → 409 sin escribir nada (Corrige Dolibarr)', async () => {
    const base = calculoAnticipoEjemplo();
    const { servicio, egresos, generadas } = crear({
      calculo: { ...base, cuentas: { ...base.cuentas, sueldo: '999999' } },
    });
    await expect(
      servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, MEDIOS_VAC),
    ).rejects.toMatchObject(error(/línea 3: la cuenta 999999 no existe en el plan de cuentas/));
    expect(generadas.crearValidada).not.toHaveBeenCalled();
    expect(egresos.crearEgreso).not.toHaveBeenCalled();
  });

  it('no paga dos veces: con un anticipo vigente responde 409', async () => {
    const { servicio, egresos } = crear({
      anticipoVigente: { idEgreso: 300, idNota: 55, refEgreso: 'CE1226-0000001' },
    });
    await expect(
      servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, MEDIOS_VAC),
    ).rejects.toMatchObject({
      status: 409,
      response: { error: 'VAC-00012 ya tiene un egreso validado (CE1226-0000001).' },
    });
    expect(egresos.crearEgreso).not.toHaveBeenCalled();
  });

  it('no paga una vacación con egreso validado de antes de la tabla de pagos', async () => {
    const base = calculoAnticipoEjemplo();
    const { servicio } = crear({
      calculo: { ...base, vacacion: { ...base.vacacion, fkEgreso: 280, egresoEstado: 10 } },
    });
    await expect(
      servicio.pagar(ACTOR, 'anticipo-vacaciones', 12, MEDIOS_VAC),
    ).rejects.toMatchObject(error(/ya tiene un egreso validado/));
  });

  it('origen desconocido → 404; id inválido → 400', async () => {
    const { servicio } = crear();
    await expect(servicio.pagar(ACTOR, 'nomina-completa', 1, MEDIOS_VAC)).rejects.toMatchObject({
      status: 404,
    });
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 0)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('anular: reversa del egreso y de la nota de causación', async () => {
    const { servicio, egresos, notas, orden } = crear({
      anticipoVigente: { idEgreso: 300, idNota: 55, refEgreso: 'CE1226-0000001' },
    });
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 12)).resolves.toEqual({
      idEgreso: 300,
      refEgreso: 'CE1226-0000001',
      idNota: 55,
      mensaje:
        'Pago anticipado anulado: la vacación vuelve a quedar pendiente de pago. La nómina en borrador NOM-0005 la incluye: vuelve a guardarla para que la pague.',
    });
    expect(orden).toEqual(['borrarAsiento', 'anulado', 'anularNota']);
    expect(egresos.borrarLineaBanco).toHaveBeenCalledWith('TX', 77);
    expect(notas.anularGenerada).toHaveBeenCalledWith(
      'TX',
      ACTOR,
      55,
      'nomina-pagos',
      MENSAJE_PERIODO_CERRADO,
    );
  });

  it('anular con el banco conciliado → {error} sin tocar nada', async () => {
    const { servicio, egresos, notas } = crear({
      anticipoVigente: { idEgreso: 300, idNota: 55, refEgreso: 'CE1226-0000001' },
      conciliada: true,
    });
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 12)).rejects.toMatchObject(
      error(/ya está conciliada/),
    );
    expect(egresos.marcarAnulado).not.toHaveBeenCalled();
    expect(notas.anularGenerada).not.toHaveBeenCalled();
  });

  it('anular con el periodo cerrado → {error} claro (no asiento contrario)', async () => {
    const { servicio, egresos } = crear({
      anticipoVigente: { idEgreso: 300, idNota: 55, refEgreso: 'CE1226-0000001' },
      periodoCerrado: true,
    });
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 12)).rejects.toMatchObject({
      status: 409,
      response: { error: MENSAJE_PERIODO_CERRADO },
    });
    expect(egresos.asientoContrario).not.toHaveBeenCalled();
    expect(egresos.marcarAnulado).not.toHaveBeenCalled();
  });

  it('anular sin anticipo vigente → 409', async () => {
    const { servicio } = crear();
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 12)).rejects.toMatchObject(
      error(/no tiene un pago anticipado vigente/),
    );
  });

  it('anular bloqueado si una nómina validada ya descontó los días', async () => {
    const { servicio, repo } = crear({
      anticipoVigente: { idEgreso: 300, idNota: 55, refEgreso: 'CE1226-0000001' },
    });
    repo.nominaValidadaConVacaciones.mockResolvedValueOnce('NOM-0009');
    await expect(servicio.anular(ACTOR, 'anticipo-vacaciones', 12)).rejects.toMatchObject(
      error(/la nómina validada NOM-0009 ya descontó/),
    );
  });
});

describe('PagosNominaService: cesantías al fondo', () => {
  const MEDIOS = { fecha: '2026-02-10', medios: [{ idCuenta: 3, valor: '1000000' }] };

  it('egreso a nombre del fondo con las líneas a nombre del empleado; sin nota', async () => {
    const { servicio, egresos, generadas, candados, orden, repo } = crear();
    await expect(servicio.pagar(ACTOR, 'cesantias-fondo', 4, MEDIOS)).resolves.toMatchObject({
      idEgreso: 300,
      idNota: null,
      neto: '1000000',
      mensaje: 'Egreso y asiento contable generados con éxito.',
    });
    expect(generadas.numeracion).not.toHaveBeenCalled();
    expect(candados).toEqual([['egresos-consecutivo', 'notas-contables-consecutivo']]);
    expect(orden).toEqual(['egreso', 'vincularCesantia']);
    expect(repo.saldoPasivoCesantias).toHaveBeenCalledWith('TX', '261010', 3, '2025-12-31');
    expect(egresos.crearEgreso).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ tipoTercero: 2, idProveedor: 800, total: '1000000' }),
    );
    expect(egresos.movimientoEgreso.mock.calls.map((c) => c[1])).toEqual([
      expect.objectContaining({ cuenta: '261010', debito: '900000', tercero: { tipo: 3, id: 3 } }),
      expect.objectContaining({ cuenta: '510530', debito: '100000', tercero: { tipo: 3, id: 3 } }),
    ]);
    // Asiento: el banco a nombre del fondo y las líneas a nombre del empleado.
    const a = egresos.asiento.mock.calls[0]?.[1];
    expect(a?.tipoTercero).toBe(2);
    expect(a?.idProveedor).toBe(800);
    expect(a?.movimientos.map((m) => [m.cuenta, m.naturaleza, m.valor, m.tercero ?? null])).toEqual(
      expect.arrayContaining([
        ['11100505', 'C', '1000000', null],
        ['261010', 'D', '900000', { tipo: 3, id: 3 }],
        ['510530', 'D', '100000', { tipo: 3, id: 3 }],
      ]),
    );
  });

  it('no paga dos veces una cesantía con egreso vigente', async () => {
    const { servicio, egresos } = crear({ cesantiaPagada: true });
    await expect(servicio.pagar(ACTOR, 'cesantias-fondo', 4, MEDIOS)).rejects.toMatchObject({
      status: 409,
      response: { error: 'Esta cesantía ya tiene un egreso validado (CE1226-0000002).' },
    });
    expect(egresos.crearEgreso).not.toHaveBeenCalled();
  });

  it('el valor sale de la cesantía registrada: medios distintos → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.pagar(ACTOR, 'cesantias-fondo', 4, {
        medios: [{ idCuenta: 3, valor: '1200000' }],
        totalNeto: 1200000,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('sin las columnas de tercero en las líneas del egreso → pide reiniciar integros', async () => {
    const { servicio } = crear({ sinColumnaTercero: true });
    await expect(servicio.pagar(ACTOR, 'cesantias-fondo', 4, MEDIOS)).rejects.toMatchObject(
      error(/Falta actualizar el módulo Integros/),
    );
  });

  it('Corrige Dolibarr: el pago al fondo se puede anular (reversa del motor)', async () => {
    const { servicio, egresos, notas } = crear({ cesantiaPagada: true });
    await expect(servicio.anular(ACTOR, 'cesantias-fondo', 4)).resolves.toMatchObject({
      idEgreso: 301,
      idNota: null,
      mensaje: 'Pago al fondo anulado: la cesantía vuelve a quedar pendiente de pago.',
    });
    expect(egresos.egresoParaAnular).toHaveBeenCalledWith('TX', 301);
    expect(egresos.marcarAnulado).toHaveBeenCalled();
    expect(notas.anularGenerada).not.toHaveBeenCalled();
  });

  it('anular sin pago vigente, conciliado o con periodo cerrado → {error}', async () => {
    await expect(crear().servicio.anular(ACTOR, 'cesantias-fondo', 4)).rejects.toMatchObject(
      error(/no tiene un pago al fondo vigente/),
    );
    await expect(
      crear({ cesantiaPagada: true, conciliada: true }).servicio.anular(
        ACTOR,
        'cesantias-fondo',
        4,
      ),
    ).rejects.toMatchObject(error(/conciliada/));
    await expect(
      crear({ cesantiaPagada: true, periodoCerrado: true }).servicio.anular(
        ACTOR,
        'cesantias-fondo',
        4,
      ),
    ).rejects.toMatchObject({ response: { error: MENSAJE_PERIODO_CERRADO } });
  });
});

describe('Pago de la prima creada (registrarEgresoPrima, 31d7b63)', () => {
  /** Cuentas del rol: provisión en la crédito de Prima (261005) y en Primas consolidadas (261010). */
  const cuentasPrima = (codigo: string) =>
    codigo === 'prima'
      ? { debito: '510536', credito: '261005', centroCostos: 7 }
      : codigo === 'primas_consolidadas'
        ? { debito: '261010', credito: '', centroCostos: 8 }
        : codigo === 'salarios_por_pagar'
          ? { debito: '', credito: '250505', centroCostos: 7 }
          : null;
  const MEDIOS = (valor: string) => ({ fecha: '2026-12-11', medios: [{ idCuenta: 3, valor }] });

  function crearPrima(o: Sobre = {}) {
    const c = crear(o);
    c.repo.cuentasConceptoEmpleado.mockImplementation(
      async (_tx: unknown, _u: number, codigo: string) => cuentasPrima(codigo) as never,
    );
    return c;
  }

  it('prima $ 1.500.000 con $ 300.000 anticipados: paga $ 1.200.000, provisión de las dos cuentas', async () => {
    const { servicio, generadas, repo, orden } = crearPrima({
      anticipadoPrima: '300000',
      saldosPrima: { '261005': '700000.4', '261010': '900000' },
    });
    const r = await servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1200000'));
    expect(r).toMatchObject({ idEgreso: 300, idNota: 55, neto: '1200000' });
    expect(r.mensaje).toBe('Nota de causación y egreso generados con éxito.');
    const nota = generadas.crearValidada.mock.calls[0]?.[2] as unknown as {
      observacion: string;
      lineas: Array<{ cuenta: string; debito: string; credito: string; idTercero: number }>;
    };
    expect(nota.observacion).toBe('Causación de pago prima de servicios - PRI-00012');
    // Primero la crédito de Prima (al peso: 700.000) y lo que falta de Primas consolidadas
    expect(nota.lineas.map((l) => [l.cuenta, l.debito, l.credito])).toEqual([
      ['261005', '700000', '0'],
      ['261010', '500000', '0'],
      ['250505', '0', '1200000'],
    ]);
    expect(nota.lineas.every((l) => l.idTercero === 3)).toBe(true);
    expect(repo.vincularPrima).toHaveBeenCalledWith('TX', 12, 300, 55);
    expect(orden).toEqual(['nota', 'egreso', 'vincularPrima']);
  });

  it('sin provisión suficiente el faltante va al gasto de Prima; un saldo negativo no se usa', async () => {
    const { servicio, generadas } = crearPrima({
      saldosPrima: { '261005': '-50000', '261010': '400000' },
    });
    await servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1500000'));
    const nota = generadas.crearValidada.mock.calls[0]?.[2] as unknown as {
      lineas: Array<{ cuenta: string; debito: string; credito: string }>;
    };
    expect(nota.lineas.map((l) => [l.cuenta, l.debito, l.credito])).toEqual([
      ['261010', '400000', '0'],
      ['510536', '1100000', '0'],
      ['250505', '0', '1500000'],
    ]);
  });

  it('los medios deben sumar el saldo del servidor (el totalNeto del navegador se ignora)', async () => {
    const { servicio } = crearPrima({ anticipadoPrima: '300000' });
    await expect(
      servicio.pagar(ACTOR, 'prima', 12, { ...MEDIOS('1500000'), totalNeto: 1500000 }),
    ).rejects.toMatchObject(error(/neto a pagar es \$ 1\.200\.000/));
  });

  it('no paga dos veces: egreso validado o prima ya en una nómina del semestre', async () => {
    await expect(
      crearPrima({ primaPagada: true }).servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1500000')),
    ).rejects.toMatchObject(error(/ya tiene un egreso validado \(CE1226-0000003\)/));
    const c = crearPrima({ primaEnNomina: 1 });
    await expect(c.servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1500000'))).rejects.toMatchObject(
      error(/incluida en una nómina del semestre: se paga allí/),
    );
    expect(c.repo.nominasConPrima).toHaveBeenCalledWith('TX', 3, '2026-07-01', '2026-12-31');
  });

  it('todo anticipado: no hay saldo; sin cuentas del rol: el mensaje del PHP', async () => {
    await expect(
      crearPrima({ anticipadoPrima: '1500000' }).servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1')),
    ).rejects.toMatchObject(error(/PRI-00012 no tiene saldo por pagar/));
    const c = crear();
    c.repo.cuentasConceptoEmpleado.mockImplementation(async () => null as never);
    await expect(c.servicio.pagar(ACTOR, 'prima', 12, MEDIOS('1500000'))).rejects.toMatchObject(
      error(
        /rol de nómina "Operativo" \(de Ana Pérez\) no tiene cuenta crédito para el concepto "Prima"/,
      ),
    );
  });

  it('anular no se ofrece (el ERP clásico tampoco lo permite)', async () => {
    await expect(crearPrima().servicio.anular(ACTOR, 'prima', 12)).rejects.toMatchObject(
      error(/no se anula desde Nómina/),
    );
  });
});
