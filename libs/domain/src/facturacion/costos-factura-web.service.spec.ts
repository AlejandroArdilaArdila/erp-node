import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CostosFacturaWebService } from './costos-factura-web.service.js';

const admin = {
  id: 1,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const cajero = { ...admin, id: 7, admin: false };

function crear(opciones: { tipoFactura?: number; constantes?: Record<string, string> } = {}) {
  const repo = {
    factura: vi
      .fn()
      .mockResolvedValue({ ref: 'F1', refCliente: null, tipo: opciones.tipoFactura ?? 0 }),
    costos: vi.fn().mockResolvedValue([]),
    tipos: vi.fn().mockResolvedValue([
      { id: 1, nombre: 'Envío', porHoras: false, activo: true, usos: 0 },
      { id: 2, nombre: 'Mano de obra', porHoras: true, activo: true, usos: 0 },
    ]),
    salario: vi.fn().mockResolvedValue('1423500'),
    insertar: vi.fn().mockResolvedValue(9),
    lineaDeFactura: vi.fn().mockResolvedValue(true),
    registrarEvento: vi.fn().mockResolvedValue(50),
    registrarAuditoria: vi.fn(),
  };
  const c = {
    MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY: '1',
    MAIN_MODULE_AGENDA: '1',
    ...opciones.constantes,
  };
  const constantes = {
    valores: vi.fn(
      async (n: string[]) =>
        new Map(n.filter((k) => k in c).map((k) => [k, c[k as keyof typeof c]])),
    ),
  };
  const transacciones = {
    ejecutarConBloqueo: (_n: string, fn: (tx: unknown) => unknown) => fn({}),
  };
  const servicio = new CostosFacturaWebService(
    repo as never,
    constantes as never,
    transacciones as never,
    { ahora: () => new Date(2026, 11, 2) },
  );
  return { servicio, repo };
}

describe('CostosFacturaWebService', () => {
  it('exige integros.costosfactura.write para registrar', async () => {
    const { servicio } = crear();
    await expect(
      servicio.guardar(
        cajero,
        1,
        null,
        { idTipo: 1, fecha: '2026-12-02', cantidad: '1' },
        () => false,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('cantidad × valor con decimal exacto (0,1 × 3 = 0,30)', async () => {
    const { servicio, repo } = crear();
    // Antes sin costos; después, el nuevo (hay cambio: auditoría y evento de la factura).
    repo.costos.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 9,
        idTipo: 1,
        tipo: 'Envío',
        fecha: '2026-12-02',
        descripcion: null,
        tipoHora: null,
        cantidad: '3',
        valorUnitario: '0.1',
        total: '0.3',
        idEmpleado: null,
        empleado: null,
        centro: null,
        idLinea: null,
        lineaRef: null,
        lineaDescripcion: null,
        origen: 'manual',
        salarioBase: null,
        horasMes: null,
        recargo: null,
      },
    ]);
    await servicio.guardar(
      admin,
      1,
      null,
      { idTipo: 1, fecha: '2026-12-02', cantidad: '3', valorUnitario: '0.1' },
      () => true,
    );
    expect(repo.insertar.mock.calls[0][1].datos.total).toBe('0.3');
    expect(repo.registrarEvento).toHaveBeenCalled();
  });

  it('horas: salario / HORAS_MES × (1 + recargo); guarda salario y recargo', async () => {
    const { servicio, repo } = crear({ constantes: { HORAS_MES: '220', HENOCTURNA: '35' } });
    await servicio.guardar(
      admin,
      1,
      null,
      { idTipo: 2, idEmpleado: 4, tipoHora: 'NOCTURNA', fecha: '2026-12-02', cantidad: '2' },
      () => true,
    );
    const d = repo.insertar.mock.calls[0][1].datos;
    // 1.423.500 / 220 × 1,35 = 8.735,1136… → valor hora 8.735,11; total 2 × 8.735,1136… = 17.470,23
    expect([d.valorUnitario, d.total, d.recargo, d.salarioBase]).toEqual([
      '8735.11',
      '17470.23',
      '35',
      '1423500',
    ]);
  });

  it('no registra costos en una nota crédito', async () => {
    const { servicio } = crear({ tipoFactura: 2 });
    await expect(
      servicio.guardar(
        admin,
        1,
        null,
        { idTipo: 1, fecha: '2026-12-02', cantidad: '1', valorUnitario: '5' },
        () => true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
