import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { BloqueoGestion, DocumentoFoto } from './bloqueos-periodos.repositorio.js';
import type { Revision } from './bloqueos-periodos.reglas.js';
import { comparar, OperacionBloqueosService } from './operacion-bloqueos.service.js';

const actor = { id: 7, login: 'conta', admin: false, entity: 1 } as UsuarioAutenticado;
const LIMPIA: Revision = { puede_cerrar: true, bloqueantes: [], alertas: [] };

function bloqueo(b: Partial<BloqueoGestion> = {}): BloqueoGestion {
  return {
    id: 5,
    entidad: 1,
    modo: 'mes',
    desde: '2026-09-01',
    hasta: '2026-09-30',
    alcance: 'todo',
    grupos: [],
    estado: 1,
    motivo: 'Cierre de septiembre',
    idUsuarioBloqueo: 8,
    idUsuarioReapertura: null,
    fotoVigente: 40,
    verificacion: 1,
    ...b,
  };
}

const doc = (docType: string, pieceNum: number, hash: string, debito = '10.00000000') => ({
  docType,
  pieceNum,
  docRef: `R${pieceNum}`,
  debito,
  credito: debito,
  hash,
});

function crear(
  opciones: {
    bloqueo?: BloqueoGestion | null;
    cruces?: Array<{
      id: number;
      desde: string;
      hasta: string;
      estado: number;
      alcance: string;
      grupos: string[];
    }>;
    revision?: Revision;
    anios13?: number[];
    ultima?: { accion: string; detalle: string } | null;
  } = {},
) {
  let siguiente = 100;
  const b = opciones.bloqueo === undefined ? bloqueo() : opciones.bloqueo;
  const repo = {
    relojBase: vi.fn().mockResolvedValue({ ahora: '2026-12-04 15:00:00', desfase: 0 }),
    candidatosCruce: vi.fn().mockResolvedValue(opciones.cruces ?? []),
    insertar: vi.fn(
      async (
        _tx: unknown,
        _b: {
          desde: string;
          hasta: string;
          estado: number;
          grupos: readonly string[];
          programada: string | null;
        },
      ) => siguiente++,
    ),
    tomarFoto: vi.fn().mockResolvedValue(41),
    crearRangos: vi.fn(),
    guardarRevision: vi.fn(),
    registrar: vi.fn(
      (_tx: unknown, _e: { accion: string; detalle: string; idUsuario: number | null }) =>
        Promise.resolve(),
    ),
    cargar: vi.fn(async () => (b ? { ...b } : null)),
    aniosConPeriodo13: vi.fn().mockResolvedValue(opciones.anios13 ?? []),
    reabrir: vi.fn(),
    rebloquear: vi.fn(),
    activar: vi.fn(),
    cancelarProgramado: vi.fn(),
    marcarVerificacion: vi.fn(),
    ultimaBitacora: vi.fn().mockResolvedValue(opciones.ultima ?? null),
    documentosFoto: vi.fn(async (id: number) =>
      id === 40 ? [doc('nomina', 1, 'a'), doc('nomina', 2, 'b')] : [doc('nomina', 1, 'z')],
    ),
    documentosLibro: vi.fn().mockResolvedValue([doc('nomina', 1, 'a'), doc('nomina', 2, 'b')]),
    saldosFoto: vi.fn().mockResolvedValue([
      { cuenta: '1105', debito: '100.10000000', credito: '0' },
      { cuenta: '4135', debito: '0', credito: '100.10000000' },
    ]),
    saldosLibro: vi.fn().mockResolvedValue([
      { cuenta: '1105', debito: '100.30000000', credito: '0.10000000' },
      { cuenta: '11', debito: '5', credito: '0' },
    ]),
    totalesLibro: vi.fn(),
  };
  const revision = {
    revisarCierre: vi.fn().mockResolvedValue(opciones.revision ?? LIMPIA),
    revisarPeriodo13: vi.fn().mockResolvedValue(opciones.revision ?? LIMPIA),
    revisarBloqueo: vi.fn().mockResolvedValue(opciones.revision ?? LIMPIA),
  };
  const constantes = {
    valores: vi.fn(async () => new Map([['INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS', '5']])),
  };
  const tx = {};
  const transacciones = {
    ejecutar: (fn: (t: unknown) => unknown) => fn(tx),
    ejecutarConBloqueo: (_n: string, fn: (t: unknown) => unknown) => fn(tx),
  };
  const servicio = new OperacionBloqueosService(
    repo as never,
    revision as never,
    constantes as never,
    transacciones as never,
    { ahora: () => new Date(2026, 11, 4, 10, 0, 0) },
  );
  const bitacora = () => repo.registrar.mock.calls.map((c) => [c[1].accion, c[1].detalle]);
  return { servicio, repo, revision, bitacora };
}

const mensaje = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return ((e as BadRequestException).getResponse() as { error: string }).error;
  }
  throw new Error('no falló');
};

describe('OperacionBloqueosService', () => {
  it('bloquea por mes: un bloqueo con foto, rangos y revisión por cada mes', async () => {
    const { servicio, repo, bitacora } = crear();
    const r = await servicio.crear(actor, {
      modo: 'mes',
      desde: '2026-07',
      hasta: '2026-09',
      motivo: ' Cierre del trimestre ',
    });
    expect(r).toEqual({ mensaje: 'Se bloquearon 3 meses.', ids: [100, 101, 102] });
    expect(repo.insertar.mock.calls.map((c) => [c[1].desde, c[1].hasta, c[1].estado])).toEqual([
      ['2026-07-01', '2026-07-31', 1],
      ['2026-08-01', '2026-08-31', 1],
      ['2026-09-01', '2026-09-30', 1],
    ]);
    expect(repo.crearRangos.mock.calls[0]?.[2]).toEqual([null]);
    expect(repo.guardarRevision.mock.calls[0]?.[2]).toBe(
      JSON.stringify({ fecha: '2026-12-04 15:00:00', revision: LIMPIA }),
    );
    expect(bitacora()[0]).toEqual(['bloqueo', 'Cierre del trimestre']);
  });

  it('por grupos: un rango por tipo de documento; un grupo desconocido no cuenta', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(actor, {
      modo: 'rango',
      desde: '2026-09-05',
      hasta: '2026-09-20',
      alcance: 'grupos',
      grupos: ['ventas', 'inventado'],
      motivo: 'm',
    });
    expect(repo.insertar.mock.calls[0]?.[1].grupos).toEqual(['ventas']);
    expect(repo.crearRangos.mock.calls[0]?.[2]).toEqual([
      'customer_invoice',
      'credit_note_customer',
    ]);
    expect(
      await mensaje(
        servicio.crear(actor, { modo: 'mes', alcance: 'grupos', grupos: ['x'], motivo: 'm' }),
      ),
    ).toBe('Revisa las fechas: la fecha inicial debe ser anterior o igual a la final.');
  });

  it('validaciones con los textos de integros', async () => {
    const { servicio } = crear();
    expect(await mensaje(servicio.crear(actor, {}))).toBe(
      'Elige si vas a bloquear por mes, por rango o todo hasta una fecha.',
    );
    expect(
      await mensaje(servicio.crear(actor, { modo: 'mes', desde: '2026-09', hasta: '2026-09' })),
    ).toBe('Escribe el motivo del bloqueo (por ejemplo, "Cierre contable de septiembre").');
    expect(
      await mensaje(
        servicio.crear(actor, {
          modo: 'rango',
          desde: '2026-09-01',
          hasta: '2026-09-30',
          alcance: 'grupos',
          motivo: 'm',
        }),
      ),
    ).toBe('Elige al menos un grupo de documentos o bloquea el libro completo.');
    expect(
      await mensaje(
        servicio.crear(actor, {
          modo: 'mes',
          desde: '2026-09',
          hasta: '2026-09',
          motivo: 'm',
          programada: '2026-12-04 09:59',
        }),
      ),
    ).toBe('Esa fecha y hora ya pasó: bloquea de una vez o elige un momento futuro.');
  });

  it('Corrige integros: el programado guarda la hora local en el reloj de la base, sin foto', async () => {
    const { servicio, repo, revision, bitacora } = crear();
    const r = await servicio.crear(actor, {
      modo: 'mes',
      desde: '2026-11',
      hasta: '2026-11',
      motivo: 'Cierre de noviembre',
      programada: '2026-12-08T06:00',
    });
    expect(r.mensaje).toBe('Bloqueo programado para el 08/12/2026 06:00.');
    expect(repo.insertar.mock.calls[0]?.[1]).toMatchObject({
      estado: 2,
      programada: '2026-12-08 11:00:00',
    });
    expect(repo.tomarFoto).not.toHaveBeenCalled();
    expect(revision.revisarCierre).not.toHaveBeenCalled();
    expect(bitacora()).toEqual([
      ['programado', 'Se bloqueará el 08/12/2026 06:00. Cierre de noviembre'],
    ]);
  });

  it('un bloqueo que se cruza o los pendientes impiden crear', async () => {
    const cruce = crear({
      cruces: [
        {
          id: 3,
          desde: '2026-09-01',
          hasta: '2026-09-30',
          estado: 2,
          alcance: 'grupos',
          grupos: ['nomina'],
        },
      ],
    });
    // Grupos distintos: no se cruzan
    await cruce.servicio.crear(actor, {
      modo: 'mes',
      desde: '2026-09',
      hasta: '2026-09',
      alcance: 'grupos',
      grupos: ['ventas'],
      motivo: 'm',
    });
    expect(
      await mensaje(
        cruce.servicio.crear(actor, {
          modo: 'mes',
          desde: '2026-09',
          hasta: '2026-09',
          motivo: 'm',
        }),
      ),
    ).toBe(
      'Ya hay un bloqueo programado que cubre septiembre de 2026. Cancela esa programación o elige otro periodo.',
    );

    const pendiente: Revision = {
      puede_cerrar: false,
      bloqueantes: [
        {
          codigo: 'borradores',
          titulo: 'Facturas en borrador',
          descripcion: '',
          cantidad: 2,
          columnas: {},
          filas: [],
        },
      ],
      alertas: [],
    };
    const { servicio, repo } = crear({ revision: pendiente });
    const e = await servicio
      .crear(actor, { modo: 'mes', desde: '2026-09', hasta: '2026-09', motivo: 'm' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BadRequestException);
    expect((e as BadRequestException).getResponse()).toEqual({
      error: 'No se puede cerrar todavía. Facturas en borrador: 2.',
      revision: pendiente,
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('reabrir: tope de horas, cierre anual del año y mensaje con las horas', async () => {
    const { servicio, repo, bitacora } = crear();
    expect(await mensaje(servicio.reabrir(actor, 5, { motivo: 'x', horas: 6 }))).toBe(
      'Una reapertura puede durar máximo 5 h. Si necesitas más tiempo, al vencer pide otra reapertura con su motivo.',
    );
    expect(await mensaje(servicio.reabrir(actor, 5, { motivo: '', horas: 1 }))).toBe(
      'Escribe por qué reabres el periodo; queda en el historial.',
    );
    expect(await mensaje(servicio.reabrir(actor, 5, { motivo: 'x' }))).toBe(
      'Elige en cuánto tiempo se vuelve a bloquear el periodo.',
    );
    const r = await servicio.reabrir(actor, 5, { motivo: 'Corregir FV-1', horas: 0.5 });
    expect(r.mensaje).toBe('Periodo reabierto. Se volverá a bloquear solo en 0.5 h.');
    expect(repo.reabrir).toHaveBeenCalledWith({}, 5, 7, 'Corregir FV-1', 1800);
    expect(bitacora()).toEqual([['reapertura', 'Corregir FV-1 (vence en 0.5 h)']]);

    const conCierre = crear({ anios13: [2026] });
    expect(await mensaje(conCierre.servicio.reabrir(actor, 5, { motivo: 'x', horas: 1 }))).toMatch(
      /^El año 2026 ya tiene el cierre anual \(periodo 13\) cerrado/,
    );
    expect(
      await mensaje(crear({ bloqueo: bloqueo({ estado: 0 }) }).servicio.reabrir(actor, 5, {})),
    ).toBe('Ese periodo no está bloqueado.');
    await expect(crear({ bloqueo: null }).servicio.reabrir(actor, 5, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rebloqueo automático: foto nueva comparada con la anterior y prefijo en la bitácora', async () => {
    const { servicio, repo, bitacora } = crear({
      bloqueo: bloqueo({ estado: 0, idUsuarioReapertura: 9 }),
    });
    const r = await servicio.rebloquear(null, 5);
    expect(repo.tomarFoto).toHaveBeenCalledWith({}, 5, expect.anything(), 9, 'rebloqueo');
    expect(r.mensaje).toBe(
      'Periodo bloqueado de nuevo. 2 documento(s) distintos a la foto: 1 cambiados, 0 nuevos, 1 eliminados.',
    );
    expect(bitacora()).toEqual([
      [
        'rebloqueo',
        'Rebloqueo automático al vencer la reapertura. 2 documento(s) distintos a la foto: 1 cambiados, 0 nuevos, 1 eliminados.',
      ],
    ]);
    expect(repo.registrar.mock.calls[0]?.[1].idUsuario).toBeNull();
    expect(await mensaje(crear().servicio.rebloquear(actor, 5))).toBe(
      'Ese periodo no está reabierto.',
    );
  });

  it('programado con pendientes: queda programado y el motivo se anota una sola vez', async () => {
    const pendiente: Revision = {
      puede_cerrar: false,
      bloqueantes: [
        {
          codigo: 'd',
          titulo: 'Comprobantes descuadrados',
          descripcion: '',
          cantidad: 1,
          columnas: {},
          filas: [],
        },
      ],
      alertas: [],
    };
    const primero = crear({ bloqueo: bloqueo({ estado: 2 }), revision: pendiente });
    expect(await primero.servicio.activarProgramado(5)).toBe(false);
    expect(primero.bitacora()).toEqual([
      ['programado_fallido', 'No se puede cerrar todavía. Comprobantes descuadrados: 1.'],
    ]);
    const repetido = crear({
      bloqueo: bloqueo({ estado: 2 }),
      revision: pendiente,
      ultima: {
        accion: 'programado_fallido',
        detalle: 'No se puede cerrar todavía. Comprobantes descuadrados: 1.',
      },
    });
    expect(await repetido.servicio.activarProgramado(5)).toBe(false);
    expect(repetido.repo.registrar).not.toHaveBeenCalled();

    const bien = crear({ bloqueo: bloqueo({ estado: 2 }) });
    expect(await bien.servicio.activarProgramado(5)).toBe(true);
    expect(bien.repo.activar).toHaveBeenCalled();
    expect(bien.bitacora()).toEqual([
      ['bloqueo', 'Bloqueo programado ejecutado. Cierre de septiembre'],
    ]);
  });

  it('verificar: anota en la bitácora solo cuando cambia el resultado', async () => {
    const igual = crear();
    expect((await igual.servicio.verificar(actor, 5)).igual).toBe(true);
    expect(igual.repo.marcarVerificacion).toHaveBeenCalledWith({}, 5, 1);
    expect(igual.repo.registrar).not.toHaveBeenCalled();
    const cambio = crear({ bloqueo: bloqueo({ verificacion: 2 }) });
    await cambio.servicio.verificar(actor, 5);
    expect(cambio.bitacora()).toEqual([
      ['verificacion_ok', 'Sin cambios frente a la foto anterior.'],
    ]);
    expect(
      await mensaje(
        crear({ bloqueo: bloqueo({ fotoVigente: null }) }).servicio.verificar(actor, 5),
      ),
    ).toBe('Ese bloqueo no tiene foto para comparar.');
  });

  it('saldos por cuenta con diferencia exacta y orden de texto', async () => {
    expect(await crear().servicio.saldos(5)).toEqual([
      {
        cuenta: '11',
        debitoFoto: '0',
        creditoFoto: '0',
        debitoActual: '5',
        creditoActual: '0',
        diferencia: '5',
      },
      {
        cuenta: '1105',
        debitoFoto: '100.10000000',
        creditoFoto: '0',
        debitoActual: '100.30000000',
        creditoActual: '0.10000000',
        diferencia: '0.1',
      },
      {
        cuenta: '4135',
        debitoFoto: '0',
        creditoFoto: '100.10000000',
        debitoActual: '0',
        creditoActual: '0',
        diferencia: '100.1',
      },
    ]);
  });

  it('comparar: cambiados por huella, nuevos y eliminados', () => {
    const a: DocumentoFoto[] = [doc('nomina', 1, 'a'), doc('nomina', 2, 'b')];
    const b: DocumentoFoto[] = [doc('nomina', 1, 'x', '20'), doc('recibo_caja', 3, 'c')];
    const d = comparar(a, b);
    expect(d.cambiados).toEqual([
      {
        docType: 'nomina',
        tipo: 'nómina',
        numero: 1,
        ref: 'R1',
        debitoAntes: '10.00000000',
        creditoAntes: '10.00000000',
        debitoDespues: '20',
        creditoDespues: '20',
      },
    ]);
    expect(d.nuevos.map((x) => [x.tipo, x.debitoAntes])).toEqual([['recibo de caja', null]]);
    expect(d.eliminados.map((x) => [x.numero, x.debitoDespues])).toEqual([[2, null]]);
  });
});
