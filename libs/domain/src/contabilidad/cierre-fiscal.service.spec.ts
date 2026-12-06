import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { SaldoResultado } from './cierre-fiscal.reglas.js';
import type { CierreCabecera } from './cierre-fiscal.repositorio.js';
import { CierreFiscalService } from './cierre-fiscal.service.js';
import type { LineaNota } from './notas-contables.reglas.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

const saldo = (cuenta: string, s: string, tipo: 0 | 2 | 3 = 0, id = 0): SaldoResultado => ({
  cuenta,
  nombreCuenta: `CUENTA ${cuenta}`,
  tipoTercero: tipo,
  idTercero: id,
  tercero: id ? `T${id}` : '',
  saldo: s,
});

interface Opciones {
  saldos?: SaldoResultado[];
  constantes?: Record<string, string>;
  rangos?: Array<{ idBloqueo: number; desde: string; hasta: string; docType: string | null }>;
  periodo13?: number[];
  cruzados?: Array<{ ref: string; estado: number }>;
  depreciaciones?: Array<{ ref: string; nombre: string; cuotas: number }>;
  cabecera?: CierreCabecera | null;
}

function crear(o: Opciones = {}) {
  const constantes: Record<string, string> = {
    INTEGROS_NOTACONTABLE_MASCARA: 'NC{mm}{yy}-{0000000}',
    CIERRE_FISCAL_CUENTA_UTILIDAD: '36050501',
    CIERRE_FISCAL_CUENTA_PERDIDA: '36100501',
    ...o.constantes,
  };
  const escrito: { lineas: LineaNota[]; marcado: unknown[]; asiento: unknown; estado: unknown[] } =
    { lineas: [], marcado: [], asiento: null, estado: [] };
  const repo = {
    saldos: vi.fn().mockResolvedValue(o.saldos ?? []),
    cierresCruzados: vi.fn().mockResolvedValue(o.cruzados ?? []),
    depreciacionesPendientes: vi.fn().mockResolvedValue(o.depreciaciones ?? []),
    marcarCierre: vi.fn(async (...a: unknown[]) => {
      escrito.marcado = a.slice(1);
    }),
    cabecera: vi.fn().mockResolvedValue(o.cabecera ?? null),
    ultimoFin: vi.fn().mockResolvedValue(null),
    historial: vi.fn().mockResolvedValue([]),
  };
  const notasRepo = {
    cuentas: vi.fn(
      async (codigos: string[]) =>
        new Map(
          codigos.map((c) => [
            c,
            { nombre: `CUENTA ${c}`, activa: c !== '36100599', conHijas: c === '3605' },
          ]),
        ),
    ),
    insertarNota: vi.fn().mockResolvedValue(50),
    reemplazarLineas: vi.fn(async (_tx: unknown, _id: number, ls: LineaNota[]) => {
      escrito.lineas = ls;
    }),
    refsNota: vi.fn().mockResolvedValue(['NC1226-0000004']),
    cambiarEstado: vi.fn(async (_tx: unknown, _id: number, a: unknown) => {
      escrito.estado.push(a);
    }),
    codigosCliente: vi.fn().mockResolvedValue(new Map()),
    asiento: vi.fn(async (_tx: unknown, a: unknown) => {
      escrito.asiento = a;
    }),
    borrarAsiento: vi.fn().mockResolvedValue(undefined),
  };
  const notas = {
    empresa: vi.fn().mockResolvedValue('Empresa'),
    foto: vi.fn().mockResolvedValue(new Map()),
    auditar: vi.fn().mockResolvedValue(undefined),
  };
  const bloqueos = { aniosConPeriodo13: vi.fn().mockResolvedValue(o.periodo13 ?? []) };
  const periodos = {
    rangos: vi.fn().mockResolvedValue(o.rangos ?? []),
    fechaParaContabilizar: vi.fn(async (_tx: unknown, _e: number, fecha: string) => ({
      fecha,
      original: null,
    })),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const cons = {
    valores: vi.fn(async (nombres: string[]) => {
      return new Map(nombres.filter((n) => n in constantes).map((n) => [n, constantes[n]]));
    }),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres.filter((n) => n in constantes).map((n) => ({ nombre: n, valor: constantes[n] })),
    ),
    guardar: vi.fn(async (_tx: unknown, n: string, v: string) => {
      constantes[n] = v;
    }),
  };
  const tx = {};
  const transacciones = {
    ejecutar: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    ejecutarConBloqueo: vi.fn(async (_c: string, fn: (t: unknown) => unknown) => fn(tx)),
  };
  const reloj = { ahora: () => new Date(2026, 11, 6, 10, 0, 0) };
  const servicio = new CierreFiscalService(
    repo as never,
    notasRepo as never,
    notas as never,
    bloqueos as never,
    periodos as never,
    cons as never,
    transacciones as never,
    reloj,
  );
  return { servicio, repo, notasRepo, periodos, cons, escrito, transacciones };
}

const SALDOS = [
  saldo('41350501', '-1000.00', 2, 9),
  saldo('51050601', '300.00', 3, 4),
  saldo('61350501', '450.00'),
];
const GENERAR = { desde: '2025-01-01', hasta: '2025-12-31', fecha: '2025-12-31' };

describe('CierreFiscalService.vistaPrevia', () => {
  it('líneas, resumen y la línea de la cuenta de utilidad', async () => {
    const { servicio } = crear({ saldos: SALDOS });
    const r = await servicio.vistaPrevia(actor, { desde: '2025-01-01', hasta: '2025-12-31' });
    expect(r.resumen).toMatchObject({ resultado: '250.00', tipo: 'utilidad' });
    expect(r.resultado).toMatchObject({ cuenta: '36050501', credito: '250.00' });
    expect(r.cuentaFaltante).toBe(false);
  });

  it('rango al revés o fecha inexistente', async () => {
    const { servicio } = crear();
    await expect(
      servicio.vistaPrevia(actor, { desde: '2025-12-31', hasta: '2025-01-01' }),
    ).rejects.toMatchObject(error(/posterior/));
    await expect(
      servicio.vistaPrevia(actor, { desde: '2025-02-30', hasta: '2025-12-31' }),
    ).rejects.toMatchObject(error(/Fecha inválida/));
  });
});

describe('CierreFiscalService.generar', () => {
  it('nota validada con ref de la fecha de la nota, tipo cierre y asiento cierre_anual', async () => {
    const { servicio, escrito, periodos, notasRepo } = crear({ saldos: SALDOS });
    const r = await servicio.generar(actor, GENERAR);
    expect(r).toEqual({ id: 50, ref: 'NC1225-0000005', lineas: 4 });
    expect(escrito.lineas.map((l) => [l.cuenta, l.tipoTercero, l.debito, l.credito])).toEqual([
      ['41350501', 2, '1000.00', '0.00'],
      ['51050601', 3, '0.00', '300.00'],
      ['61350501', 0, '0.00', '450.00'],
      ['36050501', 0, '0.00', '250.00'],
    ]);
    expect(escrito.marcado).toEqual([50, '2025-01-01', '2025-12-31']);
    expect(periodos.fechaParaContabilizar).toHaveBeenCalledWith(
      expect.anything(),
      1,
      '2025-12-31',
      'cierre_anual',
      expect.anything(),
    );
    expect(escrito.asiento).toMatchObject({ entidad: 1, ref: 'NC1225-0000005' });
    // tipo_nota se marca antes del asiento (los triggers lo leen).
    expect(notasRepo.asiento.mock.invocationCallOrder[0]).toBeGreaterThan(
      notasRepo.cambiarEstado.mock.invocationCallOrder[0],
    );
  });

  it('la fecha de la nota debe estar dentro del periodo (corrige integros)', async () => {
    const { servicio } = crear({ saldos: SALDOS });
    await expect(
      servicio.generar(actor, { ...GENERAR, fecha: '2026-01-15' }),
    ).rejects.toMatchObject(error(/dentro del periodo/));
  });

  it('un cierre en borrador que se cruza también impide generar (corrige integros)', async () => {
    const { servicio } = crear({
      saldos: SALDOS,
      cruzados: [{ ref: '(PROV9)', estado: 0 }],
    });
    await expect(servicio.generar(actor, GENERAR)).rejects.toMatchObject(
      error(/en borrador .*PROV9/),
    );
  });

  it('con bloqueos: periodo 13 cerrado y meses abiertos', async () => {
    const rangos = [{ idBloqueo: 1, desde: '2025-01-01', hasta: '2025-06-30', docType: null }];
    const a = crear({ saldos: SALDOS, rangos, periodo13: [2025] });
    await expect(a.servicio.generar(actor, GENERAR)).rejects.toMatchObject(
      error(/periodo 13.*reábralo/),
    );
    const b = crear({ saldos: SALDOS, rangos });
    await expect(b.servicio.generar(actor, GENERAR)).rejects.toMatchObject(
      error(/Faltan: julio de 2025/),
    );
  });

  it('depreciaciones pendientes, sin saldos y cuenta de pérdida sin configurar', async () => {
    const a = crear({
      saldos: SALDOS,
      depreciaciones: [{ ref: 'AF1', nombre: 'Camión', cuotas: 2 }],
    });
    await expect(a.servicio.generar(actor, GENERAR)).rejects.toMatchObject(
      error(/AF1 — Camión \(2\)/),
    );
    const b = crear();
    await expect(b.servicio.generar(actor, GENERAR)).rejects.toMatchObject(error(/No hay saldos/));
    const c = crear({
      saldos: [saldo('51050601', '80.00')],
      constantes: { CIERRE_FISCAL_CUENTA_PERDIDA: '' },
    });
    await expect(c.servicio.generar(actor, GENERAR)).rejects.toMatchObject(
      error(/cuenta de pérdida/),
    );
  });

  it('la cuenta de resultado debe estar activa (corrige integros)', async () => {
    const { servicio } = crear({
      saldos: [saldo('51050601', '80.00')],
      constantes: { CIERRE_FISCAL_CUENTA_PERDIDA: '36100599' },
    });
    await expect(servicio.generar(actor, GENERAR)).rejects.toMatchObject(error(/inactiva/));
  });
});

describe('CierreFiscalService.guardarCuentas', () => {
  it('rechaza cuentas con subcuentas y guarda las auxiliares', async () => {
    const { servicio, cons } = crear();
    await expect(
      servicio.guardarCuentas(actor, { utilidad: '3605', perdida: '36100501' }),
    ).rejects.toMatchObject(error(/subcuentas/));
    const r = await servicio.guardarCuentas(actor, { utilidad: '36050502', perdida: '36100502' });
    expect(cons.guardar).toHaveBeenCalledTimes(2);
    expect(r.utilidad?.codigo).toBe('36050502');
  });
});

describe('CierreFiscalService.anular', () => {
  const cab = (c: Partial<CierreCabecera> = {}): CierreCabecera => ({
    id: 50,
    ref: 'NC1225-0000005',
    estado: 10,
    esCierre: true,
    hasta: '2025-12-31',
    ...c,
  });

  it('borra el asiento y deja la nota anulada', async () => {
    const { servicio, notasRepo, escrito } = crear({ cabecera: cab() });
    await servicio.anular(actor, 50);
    expect(notasRepo.borrarAsiento).toHaveBeenCalledWith(expect.anything(), 50);
    expect(escrito.estado).toEqual([expect.objectContaining({ estado: 20 })]);
  });

  it('periodo 13 cerrado, otra nota o ya anulada', async () => {
    await expect(
      crear({ cabecera: cab(), periodo13: [2025] }).servicio.anular(actor, 50),
    ).rejects.toMatchObject(error(/periodo 13/));
    await expect(
      crear({ cabecera: cab({ esCierre: false }) }).servicio.anular(actor, 50),
    ).rejects.toMatchObject(error(/no es un cierre fiscal/));
    await expect(
      crear({ cabecera: cab({ estado: 20 }) }).servicio.anular(actor, 50),
    ).rejects.toMatchObject(error(/ya está anulado/));
  });
});
