import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaTurno } from './turnos-pos-web.repositorio.js';
import { sinHtml, TurnosPosWebService } from './turnos-pos-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;
const fila = (c: Partial<FilaTurno> = {}): FilaTurno => ({
  rowid: 3,
  nombre: 'Mañana',
  hora_inicio: '06:00',
  hora_fin: '14:00',
  activo: 1,
  usos: 0,
  ...c,
});

function crear(existente: FilaTurno | null = fila()) {
  let actual = existente;
  const repo = {
    listar: vi.fn(async () => (actual ? [actual] : [])),
    unoParaCambiar: vi.fn(async () => actual),
    horaRepetida: vi.fn().mockResolvedValue(false),
    crear: vi.fn(async (_tx: unknown, a: { nombre: string; inicio: string; fin: string }) => {
      actual = fila({ rowid: 4, nombre: a.nombre, hora_inicio: a.inicio, hora_fin: a.fin });
      return 4;
    }),
    actualizar: vi.fn(),
    ponerActivo: vi.fn(async (_tx: unknown, a: { activo: boolean }) => {
      actual = fila({ ...actual, activo: a.activo ? 1 : 0 });
    }),
    eliminar: vi.fn(async () => {
      actual = null;
    }),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const avisos = { avisar: vi.fn() };
  const servicio = new TurnosPosWebService(
    repo as never,
    auditoria,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria, avisos };
}

describe('TurnosPosWebService', () => {
  it('nombre como GETPOST alphanohtml de integros', () => {
    expect(sinHtml(' Tarde & "noche" <b>x</b> ')).toBe('Tarde & noche x');
  });

  it('valida nombre, horas y horas iguales', async () => {
    const { servicio } = crear(null);
    for (const malo of [
      { nombre: ' ', horaInicio: '06:00', horaFin: '07:00' },
      { nombre: 'A', horaInicio: '24:00', horaFin: '07:00' },
      { nombre: 'A', horaInicio: '06:00', horaFin: '06:00' },
      { nombre: 'x'.repeat(61), horaInicio: '06:00', horaFin: '07:00' },
    ]) {
      await expect(servicio.guardar(admin, null, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('crea, audita como integros y avisa TurnoCambiado con hora 12 h y nombre escapado', async () => {
    const { servicio, auditoria, avisos } = crear(null);
    await servicio.guardar(admin, null, {
      nombre: 'Mañana',
      horaInicio: '06:00',
      horaFin: '14:30',
    });
    expect(auditoria.registrarAuditoria.mock.calls[0][1].cambios).toEqual([
      {
        campo: 'turno_4',
        etiqueta: 'Turno #4',
        antes: '',
        despues: 'Mañana · 06:00 a 14:30 · activo',
      },
    ]);
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({
      evento: 'TurnoCambiado',
      tipo: 'create',
      entidad: 'turno',
      datos: { mensaje: 'Turno creado: <b>Ma&ntilde;ana</b> — <i>6:00 AM a 2:30 PM</i>' },
    });
  });

  it('Corrige integrospos: 404 si no existe; no elimina un turno usado; activar guarda el valor', async () => {
    await expect(crear(null).servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(NotFoundException);
    const { servicio, repo, avisos } = crear(fila({ usos: 5 }));
    await expect(servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(ConflictException);
    await servicio.activar(admin, 3, { activo: true });
    expect(repo.ponerActivo).not.toHaveBeenCalled();
    await servicio.activar(admin, 3, { activo: false });
    expect(avisos.avisar.mock.calls[0][0].datos.mensaje).toMatch(/^Turno desactivado/);
  });
});
