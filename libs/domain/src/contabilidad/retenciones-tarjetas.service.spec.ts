import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { LineaNota } from './notas-contables.reglas.js';
import {
  RetencionesTarjetasService,
  type RevisionLiquidacion,
} from './retenciones-tarjetas.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

const RED = {
  id: 4,
  nombre: 'Redeban',
  idTercero: 44,
  tercero: 'Redeban SA',
  nit: '830',
  cuentaPuente: '13809501',
  cuentaBanco: '11100501',
  idBancoBanco: 3,
  idBancoPuente: null as number | null,
  cuentaComision: '53051501',
  cuentaIvaComision: '',
  cuentaRetefuente: '13551501',
  cuentaReteiva: '',
  cuentaReteica: '',
  idCiudadIca: null,
  agrupar: 'mes' as const,
  mapeo: null,
  activo: true,
};

const CSV = [
  'Fecha;Valor compra;Comision;Rete fuente;Neto',
  '2026-03-05;100000;2000;1500;96500',
  '2026-03-20;50000;1000;750;48250',
  '2026-04-02;10000;200;150;9650',
  '2026-04-03;abc;;;',
].join('\n');
const archivo = (texto = CSV, nombre = 'liq.csv') => ({
  originalname: nombre,
  buffer: Buffer.from(texto),
  size: texto.length,
});
const MAPEO = JSON.stringify({ fecha: 0, bruto: 1, comision: 2, retefuente: 3, neto: 4 });

function crear(
  o: {
    activas?: boolean;
    red?: Partial<typeof RED> | null;
    repetido?: string | null;
    conciliables?: Map<string, Array<{ id: number; label: string }>>;
    cerrado?: boolean;
    subirFalla?: boolean;
    cargue?: unknown;
  } = {},
) {
  const red = o.red === null ? null : { ...RED, ...o.red };
  const repositorio = {
    red: vi.fn().mockResolvedValue(red),
    redes: vi.fn().mockResolvedValue(red ? [red] : []),
    saldos: vi.fn().mockResolvedValue(new Map([['13809501', '-150.00']])),
    bancos: vi.fn().mockResolvedValue([{ id: 3, label: 'Bancolombia', cuenta: '11100501' }]),
    cuentaDeBanco: vi.fn(async (id: number) =>
      id === 3 ? '11100501' : id === 8 ? '11050501' : '',
    ),
    ciudadExiste: vi.fn().mockResolvedValue(true),
    insertarRed: vi.fn().mockResolvedValue(12),
    actualizarRed: vi.fn().mockResolvedValue(undefined),
    contarCargues: vi.fn().mockResolvedValue(0),
    desactivarRed: vi.fn().mockResolvedValue(undefined),
    eliminarRed: vi.fn().mockResolvedValue(undefined),
    guardarMapeo: vi.fn().mockResolvedValue(undefined),
    cargueRepetido: vi.fn().mockResolvedValue(o.repetido ?? null),
    insertarCargue: vi.fn().mockResolvedValue(70),
    ponerArchivo: vi.fn().mockResolvedValue(undefined),
    cargues: vi.fn().mockResolvedValue([]),
    cargue: vi.fn().mockResolvedValue(o.cargue ?? null),
    anularCargue: vi.fn().mockResolvedValue(undefined),
  };
  const retenciones = {
    terceroExiste: vi.fn(async (id: number) => id !== 404),
    ciudades: vi.fn().mockResolvedValue(new Map()),
  };
  const notasRepo = {
    cuentas: vi.fn(
      async (c: string[]) =>
        new Map(c.map((k) => [k, { nombre: `Cuenta ${k}`, activa: true, conHijas: k === '1105' }])),
    ),
    cuentasConciliables: vi.fn().mockResolvedValue(o.conciliables ?? new Map()),
  };
  const notas = {
    empresa: vi.fn().mockResolvedValue('Empresa'),
    anularGenerada: vi.fn().mockResolvedValue(undefined),
  };
  let consecutivo = 0;
  const generadas = {
    numeracion: vi.fn().mockResolvedValue({ mascara: 'NC{0000}', sinDecimales: false }),
    crearValidada: vi.fn(async () => {
      consecutivo++;
      return { idNota: 100 + consecutivo, ref: `NC${consecutivo}` };
    }),
  };
  const periodos = {
    modoSinContabilizar: vi.fn().mockResolvedValue('rechazar'),
    rangos: vi
      .fn()
      .mockResolvedValue(
        o.cerrado
          ? [{ idBloqueo: 1, desde: '2026-03-01', hasta: '2026-03-31', docType: null }]
          : [],
      ),
  };
  const documentos = {
    maximoBytes: vi.fn().mockResolvedValue(1024 * 1024),
    subir: vi.fn(async () => {
      if (o.subirFalla) throw new Error('disco lleno');
    }),
    abrir: vi.fn().mockResolvedValue({ flujo: null, nombre: 'liq.csv', tamano: 1 }),
  };
  const constantes = {
    deEntidad: vi.fn(async () =>
      o.activas === false ? [] : [{ nombre: 'INTEGROS_RET_TARJETAS', valor: '1' }],
    ),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})),
    ejecutarConBloqueo: vi.fn(async (_c: string, fn: (tx: unknown) => unknown) => fn({})),
  };
  const reloj = { ahora: () => new Date(2026, 11, 7, 10, 0, 0) };
  const s = new RetencionesTarjetasService(
    repositorio as never,
    retenciones as never,
    notasRepo as never,
    notas as never,
    generadas as never,
    periodos as never,
    documentos as never,
    constantes as never,
    transacciones as never,
    reloj,
  );
  return { s, repositorio, generadas, documentos, notas, transacciones, notasRepo };
}

describe('RetencionesTarjetasService', () => {
  it('apagadas: rechaza todo', async () => {
    const { s } = crear({ activas: false });
    await expect(s.redes(actor)).rejects.toMatchObject(error(/apagadas/));
  });

  it('redes con saldo de la puente y nombres de cuentas, sin el mapeo', async () => {
    const { s } = crear();
    const [r] = await s.redes(actor);
    expect(r).toMatchObject({
      saldoPuente: '-150.00',
      bancoAbono: 'Bancolombia',
      tieneMapeo: false,
      nombres: { cuentaPuente: '13809501 · Cuenta 13809501' },
    });
    expect(r).not.toHaveProperty('mapeo');
  });

  describe('guardarRed', () => {
    const base = {
      nombre: 'Redeban',
      idTercero: 44,
      idBancoBanco: 3,
      cuentaPuente: '13809501',
      cuentaComision: '53051501',
    };

    it('crea con la cuenta contable del banco donde abona', async () => {
      const { s, repositorio } = crear();
      await expect(s.guardarRed(actor, null, base)).resolves.toEqual({ id: 12 });
      expect(repositorio.insertarRed).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ cuentaBanco: '11100501', activo: true, agrupar: 'mes' }),
        1,
        7,
        '2026-12-07 10:00:00',
      );
    });

    it('valida tercero, banco, cuentas auxiliares y que puente ≠ banco', async () => {
      const { s } = crear();
      await expect(s.guardarRed(actor, null, { ...base, idTercero: 404 })).rejects.toMatchObject(
        error(/tercero/),
      );
      await expect(s.guardarRed(actor, null, { ...base, idBancoBanco: 0 })).rejects.toMatchObject(
        error(/cuenta bancaria donde la red abona/),
      );
      await expect(
        s.guardarRed(actor, null, { ...base, cuentaComision: '1105' }),
      ).rejects.toMatchObject(error(/de la comisión no existe o no es auxiliar/));
      await expect(
        s.guardarRed(actor, null, { ...base, cuentaPuente: '11100501' }),
      ).rejects.toMatchObject(error(/distintas/));
      await expect(s.guardarRed(actor, null, { ...base, idBancoPuente: 3 })).rejects.toMatchObject(
        error(/misma cuenta contable/),
      );
    });

    it('corrige integros: puente compartida por varios bancos exige elegir el banco', async () => {
      const conciliables = new Map([
        [
          '11050501',
          [
            { id: 8, label: 'CREDIBANCO' },
            { id: 2, label: 'Efectivo' },
          ],
        ],
      ]);
      const { s } = crear({ conciliables });
      await expect(
        s.guardarRed(actor, null, { ...base, cuentaPuente: '11050501' }),
      ).rejects.toMatchObject(error(/Cuenta puente: la cuenta 11050501 la tienen varios bancos/));
      await expect(
        s.guardarRed(actor, null, { ...base, cuentaPuente: '11050501', idBancoPuente: 8 }),
      ).resolves.toEqual({ id: 12 });
    });

    it('eliminar: con cargues se desactiva', async () => {
      const { s, repositorio } = crear();
      repositorio.contarCargues.mockResolvedValueOnce(2);
      await expect(s.eliminarRed(actor, 4)).resolves.toEqual({ desactivada: true });
      await expect(s.eliminarRed(actor, 4)).resolves.toEqual({ desactivada: false });
      expect(repositorio.eliminarRed).toHaveBeenCalledTimes(1);
    });
  });

  it('leer: columnas, muestra y mapeo sugerido', async () => {
    const { s } = crear();
    const r = await s.leerLiquidacion(actor, { idRed: '4' }, archivo());
    expect(r.filaEncabezado).toBe(1);
    expect(r.columnas.map((c) => c.texto)).toEqual([
      'Fecha',
      'Valor compra',
      'Comision',
      'Rete fuente',
      'Neto',
    ]);
    expect(r.mapeo).toEqual({ fecha: 0, bruto: 1, comision: 2, retefuente: 3, neto: 4 });
    expect(r.muestra[0]).toEqual({
      c0: '2026-03-05',
      c1: '100000',
      c2: '2000',
      c3: '1500',
      c4: '96500',
    });
  });

  it('leer: un PDF sugiere guardarlo como pendiente', async () => {
    const { s } = crear();
    await expect(
      s.leerLiquidacion(actor, { idRed: 4 }, archivo('%PDF', 'liq.pdf')),
    ).rejects.toMatchObject(error(/guárdela como pendiente/));
  });

  it('revisar sin confirmar: vista previa con notas por mes, sin escribir', async () => {
    const { s, generadas, repositorio } = crear();
    const r = await s.revisar(actor, { idRed: '4', mapeo: MAPEO }, archivo());
    expect(r).toMatchObject({
      ok: 3,
      error: 1,
      desde: '2026-03-05',
      hasta: '2026-04-02',
      repetido: '',
      totales: { bruto: '160000.00', neto: '154400.00' },
    });
    expect((r as RevisionLiquidacion).notas.map((g) => [g.clave, g.fecha, g.filas])).toEqual([
      ['2026-03', '2026-03-20', 2],
      ['2026-04', '2026-04-02', 1],
    ]);
    expect(generadas.crearValidada).not.toHaveBeenCalled();
    expect(repositorio.insertarCargue).not.toHaveBeenCalled();
  });

  it('revisar exige las columnas de fecha y bruto', async () => {
    const { s } = crear();
    await expect(
      s.revisar(actor, { idRed: 4, mapeo: JSON.stringify({ fecha: 0 }) }, archivo()),
    ).rejects.toMatchObject(error(/fecha y de valor bruto/));
  });

  it('confirmar: una nota por mes bajo el candado, cargue, mapeo y después el archivo', async () => {
    const { s, generadas, repositorio, documentos, transacciones } = crear();
    const r = await s.revisar(
      actor,
      { idRed: 4, mapeo: MAPEO, confirmar: '1', nota: 'marzo-abril' },
      archivo(),
    );
    expect(r).toEqual({ id: 70, notas: ['NC1', 'NC2'], aviso: null });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'notas-contables-consecutivo',
      expect.any(Function),
    );
    const llamada = generadas.crearValidada.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { fecha: string; observacion: string; tipoNota: string; lineas: LineaNota[] },
    ];
    expect(llamada[2]).toMatchObject({
      fecha: '2026-03-20',
      tipoNota: 'liquidacion_tarjetas',
      observacion: 'Liquidación de tarjetas Redeban · 2026-03 · 2 abono(s) · marzo-abril',
    });
    expect(llamada[2].lineas.map((l) => [l.cuenta, l.debito, l.credito, l.idBanco])).toEqual([
      ['11100501', '144750.00', '0.00', 3],
      ['53051501', '3000.00', '0.00', null],
      ['13551501', '2250.00', '0.00', null],
      ['13809501', '0.00', '150000.00', null],
    ]);
    expect(repositorio.insertarCargue).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idsNotas: [101, 102],
        estado: 'contabilizado',
        filas: 3,
        archivo: 'liq.csv',
        nota: 'marzo-abril',
      }),
    );
    expect(repositorio.guardarMapeo).toHaveBeenCalledWith({}, 4, {
      fecha: 'Fecha',
      bruto: 'Valor compra',
      comision: 'Comision',
      retefuente: 'Rete fuente',
      neto: 'Neto',
    });
    expect(documentos.subir).toHaveBeenCalledWith(
      {
        modulo: 'integros/retenciones_tarjetas',
        id: 70,
        tipoObjeto: 'integros_ret_tarjeta_cargue',
      },
      expect.anything(),
      7,
      1,
    );
  });

  it('confirmar: si el archivo no se guarda, las notas quedan y se avisa', async () => {
    const { s, repositorio } = crear({ subirFalla: true });
    const r = await s.revisar(actor, { idRed: 4, mapeo: MAPEO, confirmar: 'true' }, archivo());
    expect(r).toMatchObject({
      id: 70,
      aviso: expect.stringMatching(/no se pudo guardar el archivo/),
    });
    expect(repositorio.ponerArchivo).toHaveBeenCalledWith(70, null);
  });

  it('corrige integros: la repetida se revisa dentro de la transacción (409 sin forzar)', async () => {
    const { s, repositorio, generadas } = crear();
    repositorio.cargueRepetido.mockResolvedValueOnce(null).mockResolvedValueOnce('2026-12-01');
    await expect(
      s.revisar(actor, { idRed: 4, mapeo: MAPEO, confirmar: '1' }, archivo()),
    ).rejects.toMatchObject({ status: 409, response: { repetido: true } });
    expect(generadas.crearValidada).not.toHaveBeenCalled();
    repositorio.cargueRepetido.mockResolvedValue('2026-12-01');
    await expect(
      s.revisar(actor, { idRed: 4, mapeo: MAPEO, confirmar: '1', forzar: '1' }, archivo()),
    ).resolves.toMatchObject({ id: 70 });
  });

  it('periodo cerrado: la vista previa lo muestra y no se registra', async () => {
    const { s } = crear({ cerrado: true });
    const r = await s.revisar(actor, { idRed: 4, mapeo: MAPEO }, archivo());
    expect((r as RevisionLiquidacion).notas[0]?.bloqueado).toMatch(/registrar la liquidación/);
    expect((r as RevisionLiquidacion).notas[1]?.bloqueado).toBe('');
    await expect(
      s.revisar(actor, { idRed: 4, mapeo: MAPEO, confirmar: '1' }, archivo()),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('red inactiva no carga', async () => {
    const { s } = crear({ red: { activo: false } });
    await expect(s.revisar(actor, { idRed: 4, mapeo: MAPEO }, archivo())).rejects.toMatchObject(
      error(/inactiva/),
    );
  });

  describe('pendiente', () => {
    it('guarda PDF con fechas y sube el archivo', async () => {
      const { s, repositorio, documentos } = crear();
      await expect(
        s.pendiente(
          actor,
          { idRed: '4', fechaDesde: '2026-03-01', fechaHasta: '2026-03-31', nota: 'x' },
          archivo('%PDF-1.4 ...', 'liq.pdf'),
        ),
      ).resolves.toEqual({ id: 70 });
      expect(repositorio.insertarCargue).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ estado: 'pendiente', montos: null, fechaDesde: '2026-03-01' }),
      );
      expect(documentos.subir).toHaveBeenCalled();
    });

    it('corrige integros: contenido, fechas reales y en orden', async () => {
      const { s } = crear();
      await expect(
        s.pendiente(actor, { idRed: 4 }, archivo('MZ...', 'liq.pdf')),
      ).rejects.toMatchObject(error(/PDF, Excel, CSV o imagen/));
      await expect(
        s.pendiente(actor, { idRed: 4, fechaDesde: '2026-02-30' }, archivo('%PDF', 'a.pdf')),
      ).rejects.toMatchObject(error(/Fecha inválida/));
      await expect(
        s.pendiente(
          actor,
          { idRed: 4, fechaDesde: '2026-03-31', fechaHasta: '2026-03-01' },
          archivo('%PDF', 'a.pdf'),
        ),
      ).rejects.toMatchObject(error(/posterior/));
    });

    it('si el archivo no se guarda, la pendiente se descarta', async () => {
      const { s, repositorio } = crear({ subirFalla: true });
      await expect(s.pendiente(actor, { idRed: 4 }, archivo('%PDF', 'a.pdf'))).rejects.toThrow(
        'disco lleno',
      );
      expect(repositorio.anularCargue).toHaveBeenCalledWith({}, 70, 7, '2026-12-07 10:00:00');
    });
  });

  describe('anular', () => {
    it('anula cada nota y el cargue', async () => {
      const { s, notas, repositorio } = crear({
        cargue: { estado: 'contabilizado', notas: [{ id: 101 }, { id: 102 }] },
      });
      await s.anular(actor, 70);
      expect(notas.anularGenerada).toHaveBeenCalledTimes(2);
      expect(notas.anularGenerada).toHaveBeenCalledWith({}, actor, 102, 'retenciones-tarjetas-web');
      expect(repositorio.anularCargue).toHaveBeenCalledWith({}, 70, 7, '2026-12-07 10:00:00');
    });

    it('ya anulado o inexistente', async () => {
      await expect(
        crear({ cargue: { estado: 'anulado', notas: [] } }).s.anular(actor, 70),
      ).rejects.toMatchObject(error(/ya está anulado/));
      await expect(crear().s.anular(actor, 70)).rejects.toMatchObject({ status: 404 });
    });
  });
});
