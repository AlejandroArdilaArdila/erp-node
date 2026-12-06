import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AnulacionNotaCreditoService } from './anulacion-nota-credito.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const CREAR = (p: string) => p === 'fournisseur.facture.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
// 2026-12-06 15:05 hora local.
const AHORA = new Date(2026, 11, 6, 15, 5, 0);

function crear(
  o: {
    nota?: Record<string, unknown> | null;
    origen?: Record<string, unknown> | null;
    activos?: Array<{ id: number; ref: string }>;
    todos?: Array<{ id: number; ref: string }>;
    pagos?: Array<{ id: number; ref: string; fecha: string | null; monto: string }>;
    cerrado?: (fecha: string) => string | null;
    /** Nota de ajuste de documento soporte. */
    ajuste?: boolean;
  } = {},
) {
  const notas: string[] = [];
  const repositorio = {
    cierreFactura: vi.fn().mockResolvedValue({ cuentaCobro: o.ajuste ?? false }),
    bloquear: vi.fn().mockResolvedValue(
      o.nota === null
        ? null
        : {
            id: 90,
            ref: 'SA2612-0001',
            estado: 1,
            tipo: 2,
            idOrigen: null,
            idProveedor: 137,
            ...o.nota,
          },
    ),
    egresosDelDocumento: vi.fn(async (_tx: unknown, _id: number, soloActivos: boolean) =>
      soloActivos ? (o.activos ?? []) : (o.todos ?? []),
    ),
    anteponerNotaPrivada: vi.fn(async (_tx: unknown, _id: number, t: string) => {
      notas.push(t);
    }),
    facturaOrigenNota: vi
      .fn()
      .mockResolvedValue(
        o.origen === null
          ? null
          : { id: 50, ref: 'SI2611-0007', estado: 1, codigoCierre: null, ...o.origen },
      ),
    fechasAsientoDocumento: vi.fn().mockResolvedValue(['2026-11-20']),
    pagosDolibarr: vi.fn().mockResolvedValue(o.pagos ?? []),
    desvincularPagos: vi.fn(),
    asientoContrario: vi.fn(),
    cancelar: vi.fn(),
  };
  const edicion = {
    fotoAuditoria: vi.fn().mockResolvedValue({}),
    auditarAnulada: vi.fn(),
    auditarReabierta: vi.fn(),
  };
  const periodos = {
    validarFecha: vi.fn(async (_e: number, fecha: string) => (o.cerrado ? o.cerrado(fecha) : null)),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const servicio = new AnulacionNotaCreditoService(
    repositorio as never,
    edicion as never,
    { ficha: vi.fn().mockResolvedValue({ id: 90 }) } as never,
    { alcance: vi.fn().mockResolvedValue({ entidad: 1 }) } as never,
    periodos as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => AHORA },
  );
  return { servicio, repositorio, edicion, periodos, notas };
}

describe('AnulacionNotaCreditoService (confirm_canceled de integros con una nota crédito)', () => {
  it('asiento contrario de hoy (factura y nota), nota privada, abandonada con su motivo y auditoría', async () => {
    const { servicio, repositorio, edicion, notas } = crear({
      todos: [{ id: 120, ref: 'CE1226-0000120' }],
      pagos: [{ id: 33, ref: 'SPAY2612-0002', fecha: '2026-12-01', monto: '-4341876.27' }],
    });
    await expect(
      servicio.anular(USUARIO, 90, { motivo: 'abandon', comentario: 'Repetida' }, CREAR),
    ).resolves.toEqual({ ok: true, ref: 'SA2612-0001' });
    expect(repositorio.desvincularPagos).toHaveBeenCalledWith('TX', 90);
    expect(repositorio.asientoContrario).toHaveBeenCalledWith('TX', 'supplier_invoice', 90, {
      hoy: '2026-12-06',
      idUsuario: 7,
      ahora: '2026-12-06 15:05:00',
    });
    expect(repositorio.asientoContrario).toHaveBeenCalledWith(
      'TX',
      'credit_note_supplier',
      90,
      expect.anything(),
    );
    expect(notas).toEqual([
      '=== NOTA CRÉDITO ANULADA 06/12/2026 03:05 PM por c (ID:7) ===\n' +
        'Motivo de cierre: abandon — Repetida\n' +
        '[PAGOS DESVINCULADOS]\n' +
        '  - SPAY2612-0002 (ID:33) - Monto: -4.341.876,27 - Fecha: 01/12/2026\n' +
        '[EGRESOS VINCULADOS DIRECTAMENTE A ESTE DOCUMENTO]\n' +
        '  - CE1226-0000120 (ID:120)\n' +
        '================================\n',
    ]);
    expect(repositorio.cancelar).toHaveBeenCalledWith('TX', 90, 'abandon', 'Repetida');
    expect(edicion.auditarAnulada).toHaveBeenCalledWith(
      'TX',
      USUARIO,
      { id: 90, ref: 'SA2612-0001', idTercero: 137 },
      {},
      '2026-12-06 15:05:00',
    );
  });

  it('con egresos activos: el intento queda en la nota privada y 409, sin anular', async () => {
    const { servicio, repositorio, notas } = crear({
      activos: [{ id: 120, ref: 'CE1226-0000120' }],
    });
    await expect(
      servicio.anular(USUARIO, 90, { motivo: 'badsupplier' }, CREAR),
    ).rejects.toMatchObject(
      error(
        /tiene egreso\(s\) vinculado\(s\) activos: CE1226-0000120 \(ID:120\)\. Anúlelos primero/,
      ),
    );
    expect(notas[0]).toMatch(
      /^=== INTENTO DE ANULACIÓN BLOQUEADO 06\/12\/2026 03:05 PM por c \(ID:7\) ===\n/,
    );
    expect(notas[0]).toContain('  - CE1226-0000120 (ID:120)\n');
    expect(repositorio.cancelar).not.toHaveBeenCalled();
    expect(repositorio.asientoContrario).not.toHaveBeenCalled();
  });

  it('la que reversa una factura anulada, la de un mes cerrado u hoy cerrado: 409', async () => {
    await expect(
      crear({ nota: { idOrigen: 50 }, origen: { estado: 3 } }).servicio.anular(
        USUARIO,
        90,
        { motivo: 'abandon' },
        CREAR,
      ),
    ).rejects.toMatchObject(error(/reversa la factura anulada SI2611-0007/));
    await expect(
      crear({
        nota: { idOrigen: 50 },
        origen: { estado: 2, codigoCierre: 'abandon' },
      }).servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/reversa la factura anulada/));
    const c = crear({ cerrado: (f) => (f === '2026-11-20' ? 'noviembre está cerrado' : null) });
    await expect(
      c.servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/noviembre está cerrado/));
    expect(c.periodos.validarFecha).toHaveBeenCalledWith(
      1,
      '2026-11-20',
      'supplier_invoice',
      'anular esta nota crédito',
      expect.anything(),
    );
    const h = crear({ cerrado: (f) => (f === '2026-12-06' ? 'diciembre está cerrado' : null) });
    await expect(
      h.servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/diciembre está cerrado/));
    expect(h.repositorio.cancelar).not.toHaveBeenCalled();
  });

  it('solo notas crédito validadas o aplicadas, con motivo y permiso', async () => {
    await expect(
      crear({ nota: { tipo: 0, ref: 'SI1' } }).servicio.anular(
        USUARIO,
        90,
        { motivo: 'abandon' },
        CREAR,
      ),
    ).rejects.toMatchObject(error(/no es una nota crédito/));
    await expect(
      crear({ nota: { estado: 0 } }).servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/en borrador/));
    await expect(
      crear({ nota: { estado: 3 } }).servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/ya está anulada/));
    await expect(
      crear({ ajuste: true }).servicio.anular(USUARIO, 90, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/nota de ajuste de documento soporte/));
    await expect(
      crear().servicio.anular(USUARIO, 90, { motivo: 'otro' }, CREAR),
    ).rejects.toMatchObject(error(/motivo/));
    await expect(
      crear().servicio.anular(USUARIO, 90, { motivo: 'abandon' }, () => false),
    ).rejects.toMatchObject(error(/No tiene permiso/));
  });
});
