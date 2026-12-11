import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { EventoGuardado } from './agenda-edicion.repositorio.js';
import { AgendaEdicionService, diferencias } from './agenda-edicion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);
const CREA = con('agenda.myactions.create', 'societe.client.voir');

const GUARDADO: EventoGuardado = {
  id: 50,
  entity: 1,
  clase: 'system',
  codigoTipo: 'AC_RDV',
  nombreTipo: 'Rendez-vous',
  idTipo: 5,
  codigo: 'AC_RDV',
  titulo: 'Visita',
  inicio: '2026-12-11 09:00:00',
  fin: '2026-12-11 10:00:00',
  todoElDia: false,
  porcentaje: 0,
  prioridad: 0,
  lugar: '',
  transparencia: 0,
  idTercero: null,
  idContacto: null,
  idProyecto: null,
  idTarea: null,
  idPropietario: 7,
  idAutor: 7,
  elemento: '',
  idElemento: null,
  nota: '',
  usuarios: [7],
  contactos: [],
};

const ENTRADA = {
  tipo: 'AC_RDV',
  titulo: 'Reunión de cierre',
  todoElDia: false,
  inicio: '2026-12-11 09:00',
  fin: '2026-12-11 10:30',
  porcentaje: 0,
  lugar: 'Sala',
  idTercero: 2,
  idContacto: 30,
  asignados: [7, 9],
  nota: 'Llevar informe',
};

function crear(guardado: EventoGuardado | null = GUARDADO) {
  let fila: EventoGuardado | null = guardado ? { ...guardado } : null;
  const repo = {
    tiposManuales: vi.fn().mockResolvedValue([
      { id: 5, codigo: 'AC_RDV', nombre: 'Rendez-vous' },
      { id: 1, codigo: 'AC_TEL', nombre: 'Phone call' },
    ]),
    bloquear: vi.fn().mockImplementation(() => Promise.resolve(fila ? { ...fila } : null)),
    crear: vi.fn().mockImplementation((_tx, d: Record<string, unknown>) => {
      fila = { ...GUARDADO, ...d, id: 51, usuarios: [7, 9], contactos: [30] };
      return Promise.resolve(51);
    }),
    actualizar: vi.fn().mockResolvedValue(undefined),
    mover: vi.fn().mockImplementation((_tx, _id, inicio: string, fin: string | null) => {
      if (fila) fila = { ...fila, inicio, fin };
      return Promise.resolve();
    }),
    porcentaje: vi.fn().mockImplementation((_tx, _id, v: number) => {
      if (fila) fila = { ...fila, porcentaje: v };
      return Promise.resolve();
    }),
    asignar: vi.fn().mockResolvedValue(undefined),
    eliminar: vi.fn().mockResolvedValue(undefined),
    auditar: vi.fn().mockResolvedValue(undefined),
  };
  const transacciones = { ejecutar: (f: (tx: unknown) => unknown) => f({}) };
  const usuarios = {
    activos: vi.fn().mockResolvedValue([]),
    idsActivosEntre: vi.fn().mockImplementation((ids: number[]) => Promise.resolve(ids)),
    nombresPorIds: vi
      .fn()
      .mockImplementation((ids: number[]) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [id, { id, login: `u${id}`, nombre: 'Ana', apellido: `N${id}` }]),
          ),
        ),
      ),
  };
  const terceros = {
    paraAgenda: vi
      .fn()
      .mockImplementation((id: number) =>
        Promise.resolve(id === 2 ? { id: 2, nombre: 'ACME', documento: null } : null),
      ),
    contactosActivos: vi.fn().mockResolvedValue([{ id: 30, nombre: 'Luis' }]),
    nombresPorIds: vi.fn().mockResolvedValue(new Map([[2, 'ACME']])),
    nombresContactosPorIds: vi.fn().mockResolvedValue(new Map([[30, 'Luis']])),
    buscarParaAgenda: vi.fn().mockResolvedValue([]),
  };
  const s = new AgendaEdicionService(
    repo as never,
    transacciones as never,
    usuarios as never,
    terceros as never,
    { ahora: () => new Date(2026, 11, 10, 21, 0, 0) },
  );
  return { s, repo, usuarios, terceros };
}

describe('agenda: edición de eventos', () => {
  it('exige permiso de crear', async () => {
    await expect(crear().s.crear(USUARIO, () => false, ENTRADA)).rejects.toMatchObject(
      e('crear eventos'),
    );
  });

  it('crea con el primer asignado como propietario, contacto como recurso y auditoría', async () => {
    const { s, repo } = crear();
    await expect(s.crear(USUARIO, CREA, ENTRADA)).resolves.toEqual({ id: 51 });
    expect(repo.crear.mock.calls[0]?.[1]).toMatchObject({
      idTipo: 5,
      codigo: 'AC_RDV',
      inicio: '2026-12-11 09:00:00',
      fin: '2026-12-11 10:30:00',
      idTercero: 2,
      idContacto: 30,
      idPropietario: 7,
    });
    expect(repo.crear.mock.calls[0]?.[2]).toEqual({
      entity: 1,
      idAutor: 7,
      ahora: '2026-12-10 21:00:00',
    });
    expect(repo.asignar).toHaveBeenCalledWith({}, 51, [7, 9], [30]);
    const cambios = (repo.auditar.mock.calls[0]?.[1] as { cambios: Array<{ campo: string }> })
      .cambios;
    expect(cambios.map((c) => c.campo)).toEqual([
      'label',
      'fk_action',
      'fulldayevent',
      'datep',
      'datep2',
      'percent',
      'location',
      'fk_user_action',
      'transparency',
      'priority',
      'fk_soc',
      'fk_contact',
      'note',
      'asignados',
    ]);
    expect(cambios).toContainEqual({
      campo: 'asignados',
      etiqueta: 'Asignado a',
      antes: '',
      despues: 'Ana N7 (u7), Ana N9 (u9), Contacto: Luis',
    });
  });

  it('todo el día va de 00:00:00 a 23:59:59', async () => {
    const { s, repo } = crear();
    await s.crear(USUARIO, CREA, {
      ...ENTRADA,
      todoElDia: true,
      inicio: '2026-12-14',
      fin: '2026-12-16',
    });
    expect(repo.crear.mock.calls[0]?.[1]).toMatchObject({
      inicio: '2026-12-14 00:00:00',
      fin: '2026-12-16 23:59:59',
      todoElDia: true,
    });
  });

  it('corrige el ERP clásico: fin antes del inicio, tercero ajeno y contacto de otro tercero', async () => {
    const { s } = crear();
    await expect(
      s.crear(USUARIO, CREA, { ...ENTRADA, fin: '2026-12-11 08:00' }),
    ).rejects.toMatchObject(e('antes del inicio'));
    await expect(s.crear(USUARIO, CREA, { ...ENTRADA, idTercero: 99 })).rejects.toMatchObject(
      e('tercero no existe'),
    );
    await expect(s.crear(USUARIO, CREA, { ...ENTRADA, idContacto: 31 })).rejects.toMatchObject(
      e('contacto no es del tercero'),
    );
    await expect(
      s.crear(USUARIO, CREA, { ...ENTRADA, idTercero: null, idContacto: 30 }),
    ).rejects.toMatchObject(e('primero el tercero'));
  });

  it('una reunión necesita fin; usuarios inactivos se rechazan', async () => {
    const { s, usuarios } = crear();
    await expect(s.crear(USUARIO, CREA, { ...ENTRADA, fin: null })).rejects.toMatchObject(
      e('hora de fin'),
    );
    usuarios.idsActivosEntre.mockResolvedValueOnce([7]);
    await expect(s.crear(USUARIO, CREA, ENTRADA)).rejects.toMatchObject(e('inactivos'));
  });

  it('un evento creado ya hecho y sin fin termina ahora', async () => {
    const { s, repo } = crear();
    await s.crear(USUARIO, CREA, {
      ...ENTRADA,
      tipo: 'AC_TEL',
      inicio: '2026-12-10 18:00',
      fin: null,
      porcentaje: 100,
    });
    expect(repo.crear.mock.calls[0]?.[1]).toMatchObject({ fin: '2026-12-10 21:00:00' });
  });

  it('sin «todos los eventos» solo modifica los propios', async () => {
    const { s } = crear({ ...GUARDADO, idAutor: 3, idPropietario: 3 });
    await expect(s.editar(USUARIO, CREA, 50, ENTRADA)).rejects.toMatchObject(
      e('modificar este evento'),
    );
  });

  it('los automáticos no se modifican', async () => {
    const { s } = crear({ ...GUARDADO, clase: 'systemauto' });
    await expect(
      s.mover(USUARIO, CREA, 50, { inicio: '2026-12-12 09:00', fin: '2026-12-12 10:00' }),
    ).rejects.toMatchObject(e('automáticos no se modifican'));
  });

  it('mover cambia las fechas y audita solo eso', async () => {
    const { s, repo } = crear();
    await s.mover(USUARIO, CREA, 50, { inicio: '2026-12-12T14:00', fin: '2026-12-12T15:00' });
    expect(repo.mover).toHaveBeenCalledWith(
      {},
      50,
      '2026-12-12 14:00:00',
      '2026-12-12 15:00:00',
      7,
    );
    expect(repo.auditar.mock.calls[0]?.[1]).toMatchObject({
      cambios: [
        { campo: 'datep', antes: '2026-12-11 09:00', despues: '2026-12-12 14:00' },
        { campo: 'datep2', antes: '2026-12-11 10:00', despues: '2026-12-12 15:00' },
      ],
    });
  });

  it('marcar hecho pone 100 %; si ya estaba, no escribe', async () => {
    const { s, repo } = crear();
    await s.marcarHecho(USUARIO, CREA, 50, { hecho: true });
    expect(repo.porcentaje).toHaveBeenCalledWith({}, 50, 100, 7);
    expect(repo.auditar.mock.calls[0]?.[1]).toMatchObject({
      cambios: [{ campo: 'percent', antes: 'Por hacer', despues: 'Realizado' }],
    });
    const otro = crear({ ...GUARDADO, porcentaje: 100 });
    await otro.s.marcarHecho(USUARIO, CREA, 50, { hecho: true });
    expect(otro.repo.porcentaje).not.toHaveBeenCalled();
  });

  it('eliminar exige el permiso de eliminar y audita el evento manual', async () => {
    const { s, repo } = crear();
    await expect(s.eliminar(USUARIO, CREA, 50)).rejects.toMatchObject(e('eliminar este evento'));
    await s.eliminar(USUARIO, con('agenda.myactions.delete', 'societe.client.voir'), 50);
    expect(repo.eliminar).toHaveBeenCalledWith({}, 50);
    const cambios = (repo.auditar.mock.calls[0]?.[1] as { cambios: Array<{ despues: string }> })
      .cambios;
    expect(cambios.every((c) => c.despues === '')).toBe(true);
  });

  it('sin «ver todos los clientes» el evento de un tercero ajeno no existe', async () => {
    const { s } = crear({ ...GUARDADO, idTercero: 99 });
    await expect(
      s.marcarHecho(USUARIO, con('agenda.myactions.create'), 50, { hecho: true }),
    ).rejects.toMatchObject(e('no existe'));
  });

  it('diferencias conserva el orden y omite lo igual', () => {
    expect(
      diferencias(
        [
          { campo: 'a', etiqueta: 'A', valor: '1' },
          { campo: 'b', etiqueta: 'B', valor: '2' },
        ],
        [
          { campo: 'a', etiqueta: 'A', valor: '1' },
          { campo: 'b', etiqueta: 'B', valor: '3' },
        ],
      ),
    ).toEqual([{ campo: 'b', etiqueta: 'B', antes: '2', despues: '3' }]);
  });
});
