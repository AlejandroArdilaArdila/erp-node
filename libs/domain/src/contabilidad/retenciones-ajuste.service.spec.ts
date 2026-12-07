import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { cuentaDeOtraFila, rangoFila } from './retenciones-ajuste.reglas.js';
import { RetencionesAjusteService } from './retenciones-ajuste.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

function crear(o: { sinDecimales?: boolean; cerrado?: string | null; bancos?: string[] } = {}) {
  const retenciones = {
    cuentasRetencion: vi.fn().mockResolvedValue([
      { codigo: '135517', nombre: 'ReteIVA' },
      { codigo: '135518', nombre: 'ReteIVA 2' },
    ]),
    municipiosPorCuenta: vi.fn().mockResolvedValue(new Map([['135595', 11]])),
    terceroExiste: vi.fn(async (id: number) => id !== 404),
  };
  const conciliacion = {
    periodicidad: vi.fn().mockResolvedValue({ iva: 'bimestral', ica: 'bimestral' }),
  };
  const notasRepo = {
    cuentas: vi.fn(
      async (c: string[]) =>
        new Map(
          c.map((k) => [k, { nombre: `Cuenta ${k}`, activa: k !== '999', conHijas: k === '13' }]),
        ),
    ),
    cuentasConciliables: vi.fn(
      async (c: string[]) =>
        new Map(
          c
            .filter((k) => (o.bancos ?? []).includes(k))
            .map((k) => [
              k,
              [
                { id: 4, label: 'Efectivo' },
                { id: 9, label: 'Credibanco' },
              ],
            ]),
        ),
    ),
    cuentasDeBancos: vi.fn(
      async (c: string[]) =>
        new Map(c.filter((k) => (o.bancos ?? []).includes(k)).map((k) => [k, 'Bancolombia'])),
    ),
  };
  const notas = { empresa: vi.fn().mockResolvedValue('Empresa') };
  const generadas = {
    numeracion: vi
      .fn()
      .mockResolvedValue({ mascara: 'NC{mm}{yy}-{0000}', sinDecimales: !!o.sinDecimales }),
    crearValidada: vi.fn().mockResolvedValue({ idNota: 50, ref: 'NC0326-0001' }),
  };
  const periodos = { validarFecha: vi.fn().mockResolvedValue(o.cerrado ?? null) };
  const transacciones = {
    ejecutarConBloqueo: vi.fn(async (_c: string, fn: (tx: unknown) => unknown) => fn({})),
  };
  const s = new RetencionesAjusteService(
    retenciones as never,
    conciliacion as never,
    notasRepo as never,
    notas as never,
    generadas as never,
    periodos as never,
    transacciones as never,
  );
  return { s, generadas, transacciones };
}

const ENTRADA = {
  idTercero: 5,
  tipo: 'iva',
  idCiudad: 0,
  periodo: '2026-B2',
  cuenta: '135517',
  contrapartida: '130505',
  idTerceroContrapartida: '',
  fecha: '2026-03-31',
  valor: '-12.35',
  nota: 'por certificado',
};

describe('reglas del ajuste', () => {
  const p = { iva: 'bimestral', ica: 'anual' } as const;
  it('rango de la fila: año, periodo según la periodicidad, nada para el saldo inicial', () => {
    expect(rangoFila('iva', '2026', p)).toEqual({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(rangoFila('iva', '2026-B2', p)).toEqual({ desde: '2026-03-01', hasta: '2026-04-30' });
    expect(rangoFila('iva', '2026-C2', p)).toBeNull();
    expect(rangoFila('ica', '2026-B1', p)).toBeNull();
    expect(rangoFila('renta', 'SI-2026', p)).toBeNull();
  });
  it('ReteICA: la cuenta debe ser del municipio de la fila', () => {
    const m = new Map([['135595', 11]]);
    expect(cuentaDeOtraFila('ica', 11, '135595', m)).toBe(false);
    expect(cuentaDeOtraFila('ica', 12, '135595', m)).toBe(true);
    expect(cuentaDeOtraFila('ica', 11, '135596', m)).toBe(true);
    expect(cuentaDeOtraFila('ica', 0, '135596', m)).toBe(false);
    expect(cuentaDeOtraFila('iva', 0, '135595', m)).toBe(false);
  });
});

describe('RetencionesAjusteService.ajustar', () => {
  it('negativo baja lo registrado: crédito a la retención, débito a la contrapartida', async () => {
    const { s, generadas, transacciones } = crear();
    const r = await s.ajustar(actor, ENTRADA);
    expect(r).toEqual({ idNota: 50, refNota: 'NC0326-0001', valor: '-12.35' });
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'notas-contables-consecutivo',
      expect.any(Function),
    );
    const n = generadas.crearValidada.mock.calls[0]?.[2] as {
      tipoNota: string;
      observacion: string;
      lineas: Array<{ cuenta: string; idTercero: number; debito: string; credito: string }>;
    };
    expect(n.tipoNota).toBe('ajuste_retenciones');
    expect(n.observacion).toBe(
      'Ajuste de retención de IVA que le practicaron · Bimestre 2 de 2026 · contra certificado · por certificado',
    );
    expect(n.lineas.map((l) => [l.cuenta, l.idTercero, l.debito, l.credito])).toEqual([
      ['135517', 5, '0.00', '12.35'],
      ['130505', 5, '12.35', '0.00'],
    ]);
  });

  it('una cuenta de banco del grupo de retención no se ofrece ni se acepta', async () => {
    const { s } = crear({ bancos: ['135518'] });
    expect(await s.cuentasRetencion({ tipo: 'iva' })).toEqual([
      { codigo: '135517', nombre: 'ReteIVA' },
    ]);
    await expect(s.ajustar(actor, { ...ENTRADA, cuenta: '135518' })).rejects.toMatchObject(
      error(/cuenta de retención/),
    );
  });

  it('sin decimales redondea; en cero se rechaza', async () => {
    const { s, generadas } = crear({ sinDecimales: true });
    await s.ajustar(actor, { ...ENTRADA, valor: '100.5' });
    const n = generadas.crearValidada.mock.calls[0]?.[2] as { lineas: Array<{ debito: string }> };
    expect(n.lineas[0]?.debito).toBe('101.00');
    await expect(s.ajustar(actor, { ...ENTRADA, valor: '0.4' })).rejects.toMatchObject(
      error(/cero/),
    );
  });

  it('valida fila, fecha, cuentas, terceros y periodo cerrado', async () => {
    const { s } = crear({ bancos: ['111005'] });
    const casos: Array<[Record<string, unknown>, RegExp]> = [
      [{ periodo: 'SI-2026' }, /saldo inicial/],
      [{ periodo: '2026-C1' }, /Periodo de la fila/],
      [{ fecha: '2026-05-01' }, /dentro del periodo/],
      [{ fecha: '2026-02-30' }, /Fecha inválida/],
      [{ cuenta: '135599' }, /cuenta de retención/],
      [{ contrapartida: '135517' }, /otra cuenta/],
      [{ contrapartida: '13' }, /auxiliar/],
      [{ contrapartida: '999' }, /auxiliar/],
      [{ contrapartida: '111005' }, /varios bancos/],
      [{ idTerceroContrapartida: 404 }, /contrapartida no existe/],
      [{ idTercero: 404 }, /agente retenedor/],
      [{ tipo: 'ica', idCiudad: 11 }, /municipio de la fila/],
    ];
    for (const [cambio, r] of casos) {
      await expect(s.ajustar(actor, { ...ENTRADA, ...cambio })).rejects.toMatchObject(error(r));
    }
    const conBanco = crear({ bancos: ['111005'] });
    await conBanco.s.ajustar(actor, {
      ...ENTRADA,
      contrapartida: '111005',
      idBancoContrapartida: 9,
    });
    const nb = conBanco.generadas.crearValidada.mock.calls[0]?.[2] as {
      lineas: Array<{ idBanco?: number | null }>;
    };
    expect(nb.lineas.map((l) => l.idBanco ?? null)).toEqual([null, 9]);

    const cerrado = crear({ cerrado: 'El periodo está cerrado' });
    await expect(cerrado.s.ajustar(actor, ENTRADA)).rejects.toMatchObject(error(/cerrado/));
    expect(cerrado.generadas.crearValidada).not.toHaveBeenCalled();
  });
});
