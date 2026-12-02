import { ForbiddenException } from '@nestjs/common';
import type { ConsultasPdoLegado, SesionLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FacturaContableWebRepositorio } from './factura-contable-web.repositorio.js';
import { FacturaContableWebService } from './factura-contable-web.service.js';
import type { FacturasWebRepositorio } from './facturas-web.repositorio.js';

const generar = vi.fn();
vi.mock('./venta-pos-asientos.js', () => ({
  generarAsientosContables: (...a: unknown[]) => generar(...a) as unknown,
}));

const actor = { id: 7, admin: false, entity: 1 } as UsuarioAutenticado;

function crear(opciones: { registrados?: unknown[]; filasPrevia?: unknown[] } = {}) {
  const repo = {
    asientoRegistrado: vi.fn().mockResolvedValue(opciones.registrados ?? []),
    errorContable: vi.fn().mockResolvedValue('El método de pago id [3] no tiene cuenta.'),
    nombresTerceros: vi.fn().mockResolvedValue(new Map([[2, 'CONSUMIDOR FINAL']])),
    utilidad: vi
      .fn()
      .mockResolvedValue({ venta: '1000', costoProductos: '600', vinculados: '150' }),
    costos: vi.fn().mockResolvedValue([
      {
        id: 1,
        tipo: 'Mano de obra',
        manoObra: true,
        tipoHora: 'NOCTURNA',
        recargo: '35.00000000',
        valorUnitario: '9000',
        total: '18000',
      },
      {
        id: 2,
        tipo: 'Envío',
        manoObra: false,
        tipoHora: null,
        valorUnitario: '5000',
        total: '5000',
      },
    ]),
  };
  const facturas = { ficha: vi.fn().mockResolvedValue({ id: 3638, tipo: 0 }) };
  const s = {
    iniciar: vi.fn(),
    deshacer: vi.fn(),
    filas: vi.fn().mockResolvedValue(opciones.filasPrevia ?? []),
  } as unknown as SesionLegado;
  const consultas = {
    sesion: (fn: (s: SesionLegado) => Promise<unknown>) => fn(s),
  } as unknown as ConsultasPdoLegado;
  const servicio = new FacturaContableWebService(
    repo as unknown as FacturaContableWebRepositorio,
    facturas as unknown as FacturasWebRepositorio,
    consultas,
  );
  return { servicio, repo, s };
}

describe('FacturaContableWebService.movimientos', () => {
  beforeEach(() => generar.mockReset());

  it('con asiento registrado lo devuelve sin calcular la vista previa', async () => {
    const { servicio } = crear({
      registrados: [
        { cuenta: '1', debito: '100', credito: '0' },
        { cuenta: '2', debito: '0', credito: '100' },
      ],
    });
    const r = await servicio.movimientos(actor, 3638);
    expect(r.estado).toBe('registrado');
    expect(r.totalDebito).toBe('100');
    expect(generar).not.toHaveBeenCalled();
  });

  it('sin asiento: vista previa en una transacción que siempre se deshace, sin filas en cero', async () => {
    generar.mockResolvedValue([1, 'OK']);
    const { servicio, s } = crear({
      filasPrevia: [
        {
          numero_compte: '13050501',
          label_compte: 'DEUDORES',
          fk_tercero: 2,
          debit: '36400.00000000',
          credit: '0.00000000',
        },
        {
          numero_compte: '99',
          label_compte: 'Cero',
          fk_tercero: 2,
          debit: '0.00000000',
          credit: '0.00000000',
        },
        {
          numero_compte: '41359501',
          label_compte: 'Ventas',
          fk_tercero: 2,
          debit: '0.00000000',
          credit: '36400.00000000',
        },
      ],
    });
    const r = await servicio.movimientos(actor, 3638);
    expect(r.estado).toBe('vista_previa');
    expect(r.movimientos.map((m) => m.cuenta)).toEqual(['13050501', '41359501']);
    expect(r.movimientos[0].tercero).toBe('CONSUMIDOR FINAL');
    expect([r.totalDebito, r.totalCredito]).toEqual(['36400', '36400']);
    expect(s.deshacer).toHaveBeenCalled();
  });

  it('si la configuración no permite generarlo devuelve el motivo (y también deshace)', async () => {
    generar.mockResolvedValue([2, 'El método de pago id [3] no tiene account_number configurado.']);
    const { servicio, s } = crear();
    const r = await servicio.movimientos(actor, 3643);
    expect(r.estado).toBe('error');
    expect(r.mensaje).toContain('account_number');
    expect(s.deshacer).toHaveBeenCalled();
  });
});

describe('FacturaContableWebService.costos', () => {
  it('exige integros.costosfactura.read', async () => {
    const { servicio } = crear();
    await expect(servicio.costos(actor, 1, () => false)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('utilidad y margen; sin ver_salario oculta el valor hora de las horas calculadas', async () => {
    const { servicio } = crear();
    const r = await servicio.costos(actor, 1, (p) => p === 'integros.costosfactura.read');
    expect(r.resumen).toEqual({
      venta: '1000',
      costoProductos: '600',
      costosVinculados: '150',
      costoTotal: '750',
      utilidad: '250',
      margen: '25',
    });
    expect(r.costos[0]).toMatchObject({
      valorUnitario: null,
      tipoHoraTexto: 'Ordinaria nocturna (35 %)',
    });
    expect(r.costos[1]).toMatchObject({ valorUnitario: '5000', tipoHoraTexto: null });
  });
});
