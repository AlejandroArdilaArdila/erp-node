import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ResolucionesWebService } from './resoluciones-web.service.js';

const admin = {
  id: 1,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const base = {
  prefijo: 'FE',
  resolucion: '187640001',
  claveTecnica: 'k1',
  tipoFactura: 1,
  desde: 1,
  hasta: 100,
  fechaDesde: '2026-12-01',
  fechaHasta: '2027-12-01',
};

function crear(usos = { documentos: 0, cajas: 0 }) {
  const guardada = {
    id: 5,
    ...base,
    claveTecnica: 'k1',
    infoQr: null,
    activa: true,
  };
  const repo = {
    insertar: vi.fn().mockResolvedValue(5),
    actualizar: vi.fn(),
    eliminar: vi.fn(),
    estado: vi.fn(),
    una: vi.fn().mockResolvedValue(guardada),
    usos: vi.fn().mockResolvedValue(usos),
    registrarAuditoria: vi.fn(),
  };
  const transacciones = {
    ejecutarConBloqueo: (_n: string, fn: (tx: unknown) => unknown) => fn({}),
  };
  const servicio = new ResolucionesWebService(repo as never, transacciones as never, {
    ahora: () => new Date(2026, 11, 2),
  });
  return { servicio, repo };
}

describe('ResolucionesWebService', () => {
  it('solo administradores', async () => {
    const { servicio } = crear();
    await expect(servicio.crear({ ...admin, admin: false }, 1, base)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('valida prefijo, rango y vigencia', async () => {
    const { servicio } = crear();
    for (const malo of [
      { ...base, prefijo: '' },
      { ...base, desde: 200 },
      { ...base, fechaHasta: '2026-01-01' },
      { ...base, fechaDesde: null },
      { ...base, resolucion: '12a' },
    ]) {
      await expect(servicio.crear(admin, 1, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('borrador: fechas opcionales; notas crédito de borrador sin fechas', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(admin, 7, { ...base, fechaDesde: null, fechaHasta: null });
    expect(repo.insertar.mock.calls[0][2]).toMatchObject({ fechaDesde: null, fechaHasta: null });
    await servicio.crear(admin, 8, base);
    expect(repo.insertar.mock.calls[1][2]).toMatchObject({ fechaDesde: null });
  });

  it('editar con la clave técnica vacía conserva la guardada', async () => {
    const { servicio, repo } = crear();
    await servicio.editar(admin, 1, 5, { ...base, claveTecnica: '' });
    expect(repo.actualizar.mock.calls[0][3]).toMatchObject({ claveTecnica: 'k1' });
  });

  it('no elimina una resolución con documentos o cajas', async () => {
    const { servicio, repo } = crear({ documentos: 3, cajas: 1 });
    await expect(servicio.eliminar(admin, 1, 5)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.eliminar).not.toHaveBeenCalled();
  });
});
