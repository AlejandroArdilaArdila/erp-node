import { BadRequestException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ActualizacionPosWebService } from './actualizacion-pos-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

function crear(constantes: Record<string, string> = {}) {
  const repo = {
    contar: vi.fn().mockResolvedValue(0),
    historial: vi.fn().mockResolvedValue({ total: 0, filas: [] }),
    todas: vi.fn().mockResolvedValue([]),
    publicar: vi.fn().mockResolvedValue(1),
    marcarNotificada: vi.fn().mockResolvedValue(1),
  };
  const valores = { ...constantes };
  const servicioConstantes = {
    valores: vi.fn(async () => new Map(Object.entries(valores))),
    guardar: vi.fn(async (_tx: unknown, k: string, v: string) => {
      valores[k] = v;
    }),
  };
  const avisos = {
    avisar: vi.fn(async (f: () => Promise<unknown>) => f()),
    receptor: vi.fn().mockResolvedValue({ configurada: true, usuario: { id: 3 } }),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const servicio = new ActualizacionPosWebService(
    repo as never,
    auditoria,
    servicioConstantes as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    avisos as never,
    { urlBaseActualizacionPos: 'https://apipos.ejemplo/' } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, avisos, auditoria, servicioConstantes };
}

describe('ActualizacionPosWebService', () => {
  it('pantalla: forzar marcado si nunca se guardó y URLs de los instaladores', async () => {
    const p = await crear().servicio.pantalla(admin);
    expect(p.forzar).toBe(true);
    expect(p.instaladores).toEqual({
      windows: 'https://apipos.ejemplo/pos.exe',
      linux: 'https://apipos.ejemplo/pos.deb',
    });
  });

  it('publicar: guarda las constantes, el historial, audita y avisa ActualizacionPosCambiada', async () => {
    const { servicio, repo, avisos, auditoria, servicioConstantes } = crear();
    await servicio.guardar(admin, {
      version: '2.4.0',
      build: '240',
      changelog: 'Mejoras',
      forzar: true,
    });
    expect(servicioConstantes.guardar.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ['POS_UPDATE_VERSION', '2.4.0'],
      ['POS_UPDATE_BUILD', '240'],
      ['POS_UPDATE_CHANGELOG', 'Mejoras'],
      ['POS_UPDATE_FORZAR', '1'],
    ]);
    expect(repo.publicar).toHaveBeenCalledTimes(1);
    // Como integros: el sí/no que no existía ya está en la foto de antes ("No"), así que va primero;
    // las constantes nuevas siguen en el orden de la foto de después.
    const cambios = auditoria.registrarAuditoria.mock.calls[0][1].cambios as Array<{
      campo: string;
    }>;
    expect(cambios.map((c) => c.campo)).toEqual([
      'const_POS_UPDATE_FORZAR',
      'const_POS_UPDATE_BUILD',
      'const_POS_UPDATE_CHANGELOG',
      'const_POS_UPDATE_VERSION',
    ]);
    const aviso = await avisos.avisar.mock.results[0].value;
    expect(aviso).toEqual({
      evento: 'ActualizacionPosCambiada',
      tipo: 'update',
      entidad: 'actualizacion_pos',
      datos: { version: '2.4.0', build: 240, changelog: 'Mejoras', forzar: true, idusuario: 3 },
    });
  });

  it('valida versión y build; notificar exige una versión guardada', async () => {
    const { servicio } = crear();
    await expect(servicio.guardar(admin, { version: '', build: '1' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(servicio.guardar(admin, { version: '1', build: 'x' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(servicio.notificar(admin)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('notificar: marca la última publicación y avisa ActualizacionPOSDisponible', async () => {
    const { servicio, repo, avisos } = crear({
      POS_UPDATE_VERSION: '2.4.0',
      POS_UPDATE_BUILD: '240',
      POS_UPDATE_FORZAR: '0',
    });
    await servicio.notificar(admin);
    expect(repo.marcarNotificada).toHaveBeenCalledTimes(1);
    expect(await avisos.avisar.mock.results[0].value).toMatchObject({
      evento: 'ActualizacionPOSDisponible',
      datos: { version: '2.4.0', build: 240, forzar: false },
    });
  });
});
