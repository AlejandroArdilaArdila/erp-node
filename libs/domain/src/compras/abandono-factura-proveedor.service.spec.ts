import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  AbandonoFacturaProveedorService,
  abandonoNoSoportado,
} from './abandono-factura-proveedor.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const CREAR = (p: string) => p === 'fournisseur.facture.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(
  o: {
    factura?: Record<string, unknown>;
    cierre?: Record<string, unknown>;
    pagos?: unknown[];
    egresos?: Array<{ id: number; ref: string }>;
    notas?: Array<{ id: number; ref: string; estado: number }>;
    cerrado?: boolean;
    constantes?: Record<string, string>;
  } = {},
) {
  const orden: string[] = [];
  const marca = (nombre: string) => vi.fn(async () => void orden.push(nombre));
  const repositorio = {
    bloquear: vi.fn().mockResolvedValue({
      id: 64,
      ref: 'SI2610-0020',
      estado: 1,
      tipo: 0,
      idProveedor: 137,
      ...o.factura,
    }),
    cierreFactura: vi
      .fn()
      .mockResolvedValue({ codigoCierre: null, pagada: false, cuentaCobro: false, ...o.cierre }),
    pagosDolibarr: vi.fn().mockResolvedValue(o.pagos ?? []),
    egresosDelDocumento: vi.fn().mockResolvedValue(o.egresos ?? []),
    notasDeFactura: vi.fn().mockResolvedValue(o.notas ?? []),
    fechasAsientoFactura: vi.fn().mockResolvedValue(['2026-10-20']),
    pasarABorrador: marca('borrador'),
    borrarAsientoFactura: marca('asiento'),
    cancelar: marca('cancelar'),
    anteponerNotaPrivada: vi.fn(async (_tx: unknown, _id: number, t: string) => {
      orden.push(`nota:${t}`);
    }),
  };
  const edicion = {
    fotoAuditoria: vi.fn().mockResolvedValue({}),
    eventoABorrador: marca('evento-borrador'),
    auditarAnulada: marca('auditoria'),
  };
  const periodos = {
    asientoCerrado: vi
      .fn()
      .mockResolvedValue(
        o.cerrado ? { fecha: '2026-10-20', idBloqueo: 1, periodo: 'octubre de 2026' } : null,
      ),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const constantes = {
    valores: vi.fn(
      async (claves: string[]) => new Map(claves.map((k) => [k, o.constantes?.[k] ?? ''])),
    ),
  };
  const servicio = new AbandonoFacturaProveedorService(
    repositorio as never,
    edicion as never,
    { ficha: vi.fn().mockResolvedValue({ id: 64 }) } as never,
    { alcance: vi.fn().mockResolvedValue({ entidad: 1 }) } as never,
    periodos as never,
    constantes as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 6, 9, 30, 0) },
  );
  return { servicio, repositorio, orden };
}

describe('AbandonoFacturaProveedorService (integrosAbandonarFacturaFourn)', () => {
  it('borrador con su evento, asiento borrado, abandonada con su motivo, nota privada y auditoría', async () => {
    const { servicio, repositorio, orden } = crear();
    await expect(
      servicio.abandonar(USUARIO, 64, { motivo: 'abandon', comentario: 'Duplicada' }, CREAR),
    ).resolves.toEqual({ ok: true, ref: 'SI2610-0020' });
    expect(orden).toEqual([
      'borrador',
      'evento-borrador',
      'asiento',
      'cancelar',
      'nota:=== FACTURA ABANDONADA 06/12/2026 09:30 AM por c (ID:7) ===\n' +
        'Motivo: abandon — Duplicada\n' +
        'Se borraron sus asientos y se devolvió su stock. "Reabrir" la valida de nuevo.\n' +
        '================================\n',
      'auditoria',
    ]);
    expect(repositorio.cancelar).toHaveBeenCalledWith('TX', 64, 'abandon', 'Duplicada');
  });

  it('los bloqueos de integros, todos en un mensaje', async () => {
    const { servicio, repositorio } = crear({
      pagos: [{ id: 1 }],
      egresos: [{ id: 120, ref: 'CE1226-0000120' }],
      notas: [
        { id: 90, ref: 'SA2612-0001', estado: 1 },
        { id: 91, ref: 'SA2612-0002', estado: 3 },
      ],
      cerrado: true,
    });
    await expect(
      servicio.abandonar(USUARIO, 64, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(
      error(
        /^No se puede abandonar: Tiene pagos\. Tiene egresos: CE1226-0000120\. Tiene notas crédito \(SA2612-0001\)\. Su mes contable \(10\/2026\) está cerrado\. Usa "Anular"/,
      ),
    );
    expect(repositorio.pasarABorrador).not.toHaveBeenCalled();
  });

  it('solo facturas de compra validadas sin pagar; sin stock al validar ni contabilidad de Dolibarr', async () => {
    await expect(
      crear({ factura: { tipo: 2 } }).servicio.abandonar(USUARIO, 64, { motivo: 'abandon' }, CREAR),
    ).rejects.toMatchObject(error(/Solo se abandonan facturas de compra/));
    await expect(
      crear({ cierre: { pagada: true } }).servicio.abandonar(
        USUARIO,
        64,
        { motivo: 'abandon' },
        CREAR,
      ),
    ).rejects.toMatchObject(error(/validada sin pagos/));
    await expect(
      crear({ constantes: { MAIN_MODULE_ACCOUNTING: '1' } }).servicio.abandonar(
        USUARIO,
        64,
        { motivo: 'abandon' },
        CREAR,
      ),
    ).rejects.toMatchObject(error(/en el ERP clásico/));
    await expect(
      crear().servicio.abandonar(USUARIO, 64, { motivo: 'abandon' }, () => false),
    ).rejects.toMatchObject(error(/No tiene permiso/));
  });

  it('abandonoNoSoportado: stock al validar la factura (salvo al recibir la orden) o contabilidad', () => {
    const m = (x: Record<string, string>) => new Map(Object.entries(x));
    expect(abandonoNoSoportado(m({}))).toBe(false);
    expect(abandonoNoSoportado(m({ STOCK_CALCULATE_ON_SUPPLIER_BILL: '1' }))).toBe(true);
    expect(
      abandonoNoSoportado(
        m({ STOCK_CALCULATE_ON_SUPPLIER_BILL: '1', INTEGROS_STOCK_INCREASE_ON_ORDER: '1' }),
      ),
    ).toBe(false);
    expect(abandonoNoSoportado(m({ MAIN_MODULE_ACCOUNTING: '1' }))).toBe(true);
  });
});
