import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaTipoDomicilio } from './domicilios-pos-web.repositorio.js';
import { DomiciliosPosWebService } from './domicilios-pos-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const fila = (c: Partial<FilaTipoDomicilio> = {}): FilaTipoDomicilio => ({
  rowid: 3,
  tipo: 'Express',
  descripcion: 'Menos de 1 hora',
  fk_product: 120,
  active: 1,
  ref: 'DOM',
  label: 'Domicilio',
  usos: 0,
  ...c,
});

function crear(existente: FilaTipoDomicilio | null = fila()) {
  let actual = existente;
  const repo = {
    listar: vi.fn(async () => (actual ? [actual] : [])),
    unoParaCambiar: vi.fn(async () => actual),
    crear: vi.fn(
      async (_tx: unknown, a: { tipo: string; descripcion: string; fkProduct: number | null }) => {
        actual = fila({
          rowid: 4,
          tipo: a.tipo,
          descripcion: a.descripcion,
          fk_product: a.fkProduct,
        });
        return 4;
      },
    ),
    actualizar: vi.fn(async (_tx: unknown, a: { tipo: string }) => {
      actual = fila({ ...actual, tipo: a.tipo });
    }),
    ponerActivo: vi.fn(async (_tx: unknown, _id: number, activo: boolean) => {
      actual = fila({ ...actual, active: activo ? 1 : 0 });
    }),
    eliminar: vi.fn(async () => {
      actual = null;
    }),
  };
  const catalogos = {
    servicios: vi.fn().mockResolvedValue([{ id: 120, label: 'DOM - Domicilio' }]),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const configuracionPos = { tiposDomicilioPos: vi.fn().mockResolvedValue([{ rowid: 4 }]) };
  const avisos = { avisar: vi.fn() };
  const servicio = new DomiciliosPosWebService(
    repo as never,
    catalogos as never,
    auditoria,
    configuracionPos as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria, avisos };
}

describe('DomiciliosPosWebService', () => {
  it('solo administradores', async () => {
    await expect(crear().servicio.pantalla({ ...admin, admin: false })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('tipo vacío o de espacios; Corrige integrospos: largo y servicio inválido', async () => {
    const { servicio } = crear(null);
    for (const malo of [
      { tipo: '   ' },
      { tipo: 'x'.repeat(101) },
      { tipo: 'Express', fkProduct: 999 },
    ]) {
      await expect(servicio.guardar(admin, null, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('agrega, audita como integros y avisa a las cajas con los tipos del POS', async () => {
    const { servicio, repo, auditoria, avisos } = crear(null);
    const r = await servicio.guardar(admin, null, {
      tipo: ' Express ',
      descripcion: 'Menos de 1 hora',
      fkProduct: 120,
    });
    expect(r.mensaje).toBe('Tipo de domicilio agregado correctamente.');
    expect(repo.crear.mock.calls[0][1]).toMatchObject({ tipo: 'Express', fkProduct: 120 });
    expect(auditoria.registrarAuditoria.mock.calls[0][1].cambios).toEqual([
      {
        campo: 'domicilio_4',
        etiqueta: 'Tipo de domicilio #4',
        antes: '',
        despues: 'Express - Menos de 1 hora · producto: DOM - Domicilio · activo',
      },
    ]);
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({
      evento: 'ConfiguracionPOSCambiada',
      tipo: 'create',
      datos: { mensaje: 'Tipo de domicilio agregado.', config: { domicilios: [{ rowid: 4 }] } },
    });
  });

  it('Corrige integrospos: editar o eliminar uno que no existe es 404 sin aviso', async () => {
    const { servicio, avisos } = crear(null);
    await expect(servicio.guardar(admin, 3, { tipo: 'X' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(NotFoundException);
    expect(avisos.avisar).not.toHaveBeenCalled();
  });

  it('Corrige integrospos: no elimina un tipo usado en domicilios; se desactiva', async () => {
    const { servicio, repo, avisos } = crear(fila({ usos: 2 }));
    await expect(servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.eliminar).not.toHaveBeenCalled();
    const r = await servicio.activar(admin, 3, { activo: false });
    expect(r.mensaje).toBe('Tipo de domicilio desactivado.');
    expect(avisos.avisar).toHaveBeenCalledTimes(1);
  });
});
