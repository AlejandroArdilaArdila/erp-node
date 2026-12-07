import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { NotasGeneradasService } from './notas-generadas.service.js';
import { RetencionesConsolidacionService } from './retenciones-consolidacion.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

function crear(o: { config?: Record<string, string>; avisos?: boolean; cabecera?: unknown } = {}) {
  const config: Record<string, string> = {
    INTEGROS_RET_SIN_CERTIFICADO: o.avisos ? 'avisar' : 'permitir',
    INTEGROS_RET_CUENTA_IVA: '240805',
    INTEGROS_RET_TERCERO_IVA: '77',
    ...o.config,
  };
  const orden: string[] = [];
  const repositorio = {
    consolidadoPorLinea: vi.fn().mockResolvedValue(new Map()),
    insertar: vi.fn(async () => {
      orden.push('insertar');
      return 31;
    }),
    cabecera: vi
      .fn()
      .mockResolvedValue(o.cabecera === undefined ? { estado: 'activa', idNota: 90 } : o.cabecera),
    anular: vi.fn().mockResolvedValue(undefined),
  };
  const retenciones = {
    registrado: vi.fn(async (_e: number, anio: number) =>
      anio === 2026
        ? [
            {
              idTercero: 5,
              cuenta: '135517',
              grupo: 10,
              docType: 'customer_invoice',
              fecha: '2026-03-10',
              idCiudadDocumento: 0,
              valor: '100.00',
              base: '0',
            },
          ]
        : [],
    ),
    municipiosPorCuenta: vi.fn().mockResolvedValue(new Map()),
    terceros: vi.fn().mockResolvedValue(new Map([[5, { nombre: 'Cliente', nit: '900' }]])),
    ciudades: vi.fn().mockResolvedValue(new Map()),
    terceroExiste: vi.fn(async (id: number) => id !== 404),
  };
  const conciliacion = {
    periodicidad: vi.fn().mockResolvedValue({ iva: 'bimestral', ica: 'bimestral' }),
    conciliacion: vi.fn().mockResolvedValue([]),
  };
  const notasRepo = {
    cuentas: vi.fn(
      async (c: string[]) =>
        new Map(c.map((k) => [k, { nombre: `Cuenta ${k}`, activa: true, conHijas: false }])),
    ),
    insertarNota: vi.fn().mockResolvedValue(90),
    reemplazarLineas: vi.fn().mockResolvedValue(undefined),
    refsNota: vi.fn().mockResolvedValue([]),
    cambiarEstado: vi.fn().mockResolvedValue(undefined),
    marcarTipoNota: vi.fn(async () => {
      orden.push('marcarNota');
    }),
    asiento: vi.fn(async () => {
      orden.push('asiento');
    }),
    codigosCliente: vi.fn().mockResolvedValue(new Map()),
  };
  const notas = {
    empresa: vi.fn().mockResolvedValue('Empresa'),
    auditar: vi.fn().mockResolvedValue(undefined),
    generarBanco: vi.fn().mockResolvedValue(undefined),
    anularGenerada: vi.fn().mockResolvedValue(undefined),
  };
  const periodos = {
    fechaParaContabilizar: vi.fn().mockResolvedValue({ fecha: '2026-05-15', original: null }),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const constantes = {
    deEntidad: vi.fn(async (n: string[]) =>
      n.filter((k) => k in config).map((k) => ({ nombre: k, valor: config[k] ?? '' })),
    ),
    valores: vi
      .fn()
      .mockResolvedValue(new Map([['INTEGROS_NOTACONTABLE_MASCARA', 'NC{mm}{yy}-{0000000}']])),
    guardar: vi.fn().mockResolvedValue(undefined),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})),
    ejecutarConBloqueo: vi.fn(async (_c: string, fn: (tx: unknown) => unknown) => fn({})),
  };
  const reloj = { ahora: () => new Date(2026, 11, 6, 10, 0, 0) };
  const generadas = new NotasGeneradasService(
    notasRepo as never,
    notas as never,
    periodos as never,
    constantes as never,
    reloj,
  );
  const s = new RetencionesConsolidacionService(
    repositorio as never,
    retenciones as never,
    conciliacion as never,
    notasRepo as never,
    notas as never,
    generadas,
    constantes as never,
    transacciones as never,
    reloj,
  );
  return { s, repositorio, notasRepo, notas, transacciones, constantes, orden };
}

const ENTRADA = {
  tipo: 'iva',
  periodo: '2026-B2',
  idCiudad: 0,
  fecha: '2026-05-15',
  numeroDeclaracion: '123',
  lineas: [
    { idTercero: 5, cuenta: '135517', idCiudad: 0, periodoOrigen: '2026-B2', valor: '60.50' },
  ],
};

describe('RetencionesConsolidacionService.consolidar', () => {
  it('nota validada, marcada antes del asiento, y registro de lo usado bajo candado', async () => {
    const { s, repositorio, notasRepo, transacciones, orden } = crear();
    const r = await s.consolidar(actor, ENTRADA);
    expect(r).toEqual({ id: 31, refNota: 'NC0526-0000001', total: '60.50' });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'notas-contables-consecutivo',
      expect.any(Function),
    );
    // Lo consolidado se relee dentro de la transacción.
    expect(repositorio.consolidadoPorLinea).toHaveBeenCalledWith(1, 'iva', {});
    expect(orden).toEqual(['marcarNota', 'asiento', 'insertar']);
    const lineas = notasRepo.reemplazarLineas.mock.calls[0]?.[2] as Array<{
      cuenta: string;
      debito: string;
      credito: string;
    }>;
    expect(lineas.map((l) => [l.cuenta, l.debito, l.credito])).toEqual([
      ['135517', '0.00', '60.50'],
      ['240805', '60.50', '0.00'],
    ]);
    expect(repositorio.insertar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        total: '60.50',
        idNota: 90,
        numeroDeclaracion: '123',
        lineas: [expect.objectContaining({ valor: '60.50', soporte: 'ninguno' })],
      }),
    );
  });

  it('sin cuenta o tercero configurado no consolida', async () => {
    const { s } = crear({ config: { INTEGROS_RET_CUENTA_IVA: '' } });
    await expect(s.consolidar(actor, ENTRADA)).rejects.toMatchObject(error(/Configure la cuenta/));
  });

  it('con avisos exige confirmarlos', async () => {
    const { s, notasRepo } = crear({ avisos: true });
    await expect(s.consolidar(actor, ENTRADA)).rejects.toMatchObject(error(/avisos/));
    expect(notasRepo.insertarNota).not.toHaveBeenCalled();
    await s.consolidar(actor, { ...ENTRADA, confirmarAvisos: true });
    expect(notasRepo.insertarNota).toHaveBeenCalled();
  });

  it('valida periodo, municipio de ICA y fecha', async () => {
    const { s } = crear();
    await expect(s.consolidar(actor, { ...ENTRADA, periodo: '2026-B9' })).rejects.toMatchObject(
      error(/periodo/),
    );
    await expect(
      s.consolidar(actor, { ...ENTRADA, tipo: 'ica', idCiudad: 0 }),
    ).rejects.toMatchObject(error(/municipio/));
    await expect(s.consolidar(actor, { ...ENTRADA, fecha: '2026-02-28' })).rejects.toMatchObject(
      error(/anterior al periodo/),
    );
    await expect(s.consolidar(actor, { ...ENTRADA, fecha: '2026-02-30' })).rejects.toMatchObject(
      error(/Fecha inválida/),
    );
  });
});

describe('RetencionesConsolidacionService.anular', () => {
  it('anula la nota y la consolidación', async () => {
    const { s, notas, repositorio } = crear();
    await s.anular(actor, 31);
    expect(notas.anularGenerada).toHaveBeenCalledWith({}, actor, 90, expect.any(String));
    expect(repositorio.anular).toHaveBeenCalledWith({}, 31, 7, expect.any(String));
  });

  it('no existe o ya anulada', async () => {
    await expect(crear({ cabecera: null }).s.anular(actor, 31)).rejects.toMatchObject(
      error(/no existe/),
    );
    await expect(
      crear({ cabecera: { estado: 'anulada', idNota: 90 } }).s.anular(actor, 31),
    ).rejects.toMatchObject(error(/ya está anulada/));
  });
});

describe('RetencionesConsolidacionService.guardarConfig', () => {
  it('la cuenta debe ser auxiliar y el tercero existir', async () => {
    const { s, constantes } = crear();
    const base = {
      sinCertificado: 'avisar',
      icaPeriodosSiguientes: 2,
      cuentas: { renta: '', iva: '240805', ica: '' },
      terceros: { renta: 0, iva: 77, ica: 0 },
    };
    await s.guardarConfig(actor, base);
    expect(constantes.guardar).toHaveBeenCalledWith({}, 'INTEGROS_RET_CUENTA_IVA', '240805', 1);
    await expect(
      s.guardarConfig(actor, { ...base, terceros: { renta: 0, iva: 404, ica: 0 } }),
    ).rejects.toMatchObject(error(/no existe/));
    await expect(s.guardarConfig(actor, { ...base, sinCertificado: 'otro' })).rejects.toMatchObject(
      error(/no válida/),
    );
  });
});
