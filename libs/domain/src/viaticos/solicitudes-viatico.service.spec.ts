import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ViaticoGuardado } from './solicitudes-viatico.repositorio.js';
import { SolicitudesViaticoService } from './solicitudes-viatico.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const P = (c: string) => `gastosviaticos.solicitudes.${c}`;
const con =
  (...claves: string[]) =>
  (x: string) =>
    claves.map(P).includes(x);

const GUARDADO: ViaticoGuardado = {
  id: 5,
  ref: 'VT2612-0005',
  estado: 1,
  idSolicitante: 7,
  descripcion: 'Viaje',
  montoSolicitado: '500000',
  montoAprobado: '0',
  montoGastado: '0',
  fechaSolicitud: '2026-12-01 08:30:00',
  fechaAprobacion: null,
  fechaEntrega: null,
  fechaCierre: null,
  idEgreso: null,
};

function crear(v: ViaticoGuardado | null = GUARDADO, mascara: string | null = 'VT{yy}{mm}-{0000}') {
  const repo = {
    usuarios: vi.fn().mockResolvedValue([
      { id: 7, nombre: 'Ana' },
      { id: 9, nombre: 'Beto' },
    ]),
    usuarioActivo: vi.fn().mockResolvedValue(true),
    viatico: vi.fn().mockResolvedValue(v),
    refs: vi.fn().mockResolvedValue(['VT2612-0004']),
    insertar: vi.fn().mockResolvedValue(11),
    actualizar: vi.fn(),
    borrar: vi.fn(),
  };
  const tx = {};
  const transacciones = {
    ejecutar: (fn: (t: unknown) => unknown) => fn(tx),
    ejecutarConBloqueo: (_: string, fn: (t: unknown) => unknown) => fn(tx),
  };
  const constantes = {
    valores: vi
      .fn()
      .mockResolvedValue(new Map(mascara ? [['GASTOS_VIATICOS_MASCARA', mascara]] : [])),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 21, 15, 0) };
  return {
    s: new SolicitudesViaticoService(
      repo as never,
      transacciones as never,
      constantes as never,
      reloj,
    ),
    repo,
  };
}

describe('SolicitudesViaticoService · crear', () => {
  it('sin permiso de crear: 403', async () => {
    const { s } = crear();
    await expect(s.crear(USUARIO, {}, () => false)).rejects.toMatchObject({ status: 403 });
  });

  it('solicitado: toma el consecutivo con la máscara, la entidad y la hora local', async () => {
    const { s, repo } = crear();
    const r = await s.crear(
      USUARIO,
      { montoSolicitado: '500000', descripcion: ' Viaje ', fechaSolicitud: '2026-12-09' },
      con('create_viatico'),
    );
    expect(r).toEqual({ id: 11, ref: 'VT2612-0005', mensaje: 'Viático guardado exitosamente.' });
    expect(repo.refs.mock.calls[0]?.[1]).toBe('VT____-%');
    expect(repo.insertar.mock.calls[0]?.[1]).toMatchObject({
      ref: 'VT2612-0005',
      entity: 1,
      idSolicitante: 7,
      idAprobador: null,
      estado: 1,
      montoSolicitado: '500000',
      montoAprobado: '0',
      descripcion: 'Viaje',
      fechaSolicitud: '2026-12-09 21:15:00',
      fechaAprobacion: null,
      fechaEntrega: null,
      fechaCierre: null,
    });
  });

  it('borrador: sin fechas de aprobación, entrega ni cierre (el PHP les ponía hoy)', async () => {
    const { s, repo } = crear();
    await s.crear(USUARIO, { estado: 0, montoAprobado: '9' }, con('create_viatico'));
    expect(repo.insertar.mock.calls[0]?.[1]).toMatchObject({
      estado: 0,
      montoSolicitado: '0',
      montoAprobado: '0',
      fechaSolicitud: '2026-12-10 21:15:00',
      fechaAprobacion: null,
      fechaCierre: null,
    });
  });

  it('aprobado: exige «Aprobar» y un aprobado entre 1 y lo solicitado', async () => {
    const { s, repo } = crear();
    const d = { estado: 2, montoSolicitado: '500000', montoAprobado: '600000' };
    await expect(s.crear(USUARIO, d, con('create_viatico'))).rejects.toMatchObject({
      response: { error: 'No tienes permiso para aprobar viáticos: créalo como solicitado.' },
    });
    const ok = con('create_viatico', 'aprobar_viatico');
    await expect(s.crear(USUARIO, d, ok)).rejects.toMatchObject({
      response: { error: 'El monto aprobado no puede ser mayor al solicitado.' },
    });
    await expect(s.crear(USUARIO, { ...d, montoAprobado: '0' }, ok)).rejects.toMatchObject({
      response: { error: 'Debe especificar un monto aprobado mayor a cero.' },
    });
    await s.crear(USUARIO, { ...d, montoAprobado: '450000' }, ok);
    expect(repo.insertar.mock.calls[0]?.[1]).toMatchObject({
      estado: 2,
      montoAprobado: '450000',
      idAprobador: 7,
      fechaAprobacion: '2026-12-10 21:15:00',
    });
  });

  it('solicitante: otro solo con «a nombre de otros» y si está activo', async () => {
    const { s, repo } = crear();
    const d = { idSolicitante: 9, montoSolicitado: '1000' };
    await s.crear(USUARIO, d, con('create_viatico'));
    expect(repo.insertar.mock.calls[0]?.[1]).toMatchObject({ idSolicitante: 7 });
    await s.crear(USUARIO, d, con('create_viatico', 'crear_viatico_otros'));
    expect(repo.insertar.mock.calls[1]?.[1]).toMatchObject({ idSolicitante: 9 });
    repo.usuarioActivo.mockResolvedValue(false);
    await expect(
      s.crear(USUARIO, d, con('create_viatico', 'crear_viatico_otros')),
    ).rejects.toMatchObject({ response: { error: 'El solicitante no existe o está inactivo.' } });
  });

  it('montos con decimales, desembolsado de una vez o sin máscara: rechazado', async () => {
    const { s } = crear();
    await expect(
      s.crear(USUARIO, { montoSolicitado: '1000.5' }, con('create_viatico')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(s.crear(USUARIO, { estado: 3 }, con('create_viatico'))).rejects.toMatchObject({
      status: 409,
    });
    const sin = crear(GUARDADO, null);
    await expect(
      sin.s.crear(USUARIO, { montoSolicitado: '1' }, con('create_viatico')),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('SolicitudesViaticoService · editar', () => {
  const EDITAR = con('edit_viatico');

  it('ajeno sin «ver todos»: 403; inexistente o de otra entidad: 404', async () => {
    const { s, repo } = crear({ ...GUARDADO, idSolicitante: 9 });
    await expect(s.editar(USUARIO, 5, {}, EDITAR)).rejects.toMatchObject({
      response: { error: 'Solo puedes trabajar con tus propios viáticos.' },
    });
    expect(repo.viatico.mock.calls[0]?.slice(0, 2)).toEqual([5, 1]);
    repo.viatico.mockResolvedValue(null);
    await expect(s.editar(USUARIO, 5, {}, EDITAR)).rejects.toMatchObject({ status: 404 });
  });

  it('un borrador se edita sin cambiar de estado (el PHP decía «Estado no válido»)', async () => {
    const { s, repo } = crear({ ...GUARDADO, estado: 0 });
    await s.editar(USUARIO, 5, { descripcion: 'Otro', montoSolicitado: '7' }, EDITAR);
    expect(repo.actualizar.mock.calls[0]?.[2]).toMatchObject({
      estado: 0,
      descripcion: 'Otro',
      montoSolicitado: '7',
      fechaSolicitud: '2026-12-01 08:30:00',
    });
  });

  it('aprobar: con el permiso; guarda aprobador, monto y fecha; el aprobador no cambia luego', async () => {
    const { s, repo } = crear();
    const d = { estado: 2, montoAprobado: '450000', fechaAprobacion: '2026-12-02' };
    await expect(s.editar(USUARIO, 5, d, EDITAR)).rejects.toMatchObject({ status: 403 });
    await s.editar(USUARIO, 5, d, con('edit_viatico', 'aprobar_viatico'));
    expect(repo.actualizar.mock.calls[0]?.[2]).toMatchObject({
      estado: 2,
      montoAprobado: '450000',
      fechaAprobacion: '2026-12-02 21:15:00',
      idAprobador: 7,
    });
    const ya = crear({ ...GUARDADO, estado: 2, montoAprobado: '450000' });
    await ya.s.editar(USUARIO, 5, { descripcion: 'x' }, con('edit_viatico', 'aprobar_viatico'));
    expect(ya.repo.actualizar.mock.calls[0]?.[2]).not.toHaveProperty('idAprobador');
  });

  it('fecha de aprobación anterior a la solicitud: rechazada', async () => {
    const { s } = crear();
    await expect(
      s.editar(
        USUARIO,
        5,
        { estado: 2, montoAprobado: '1', fechaAprobacion: '2026-11-30' },
        con('edit_viatico', 'aprobar_viatico'),
      ),
    ).rejects.toMatchObject({
      response: { error: 'La fecha de aprobación no puede ser anterior a la solicitud.' },
    });
  });

  it('sin «Aprobar» no cambia el monto aprobado ni las fechas', async () => {
    const { s, repo } = crear({ ...GUARDADO, estado: 2, montoAprobado: '450000' });
    await s.editar(USUARIO, 5, { montoAprobado: '1', fechaSolicitud: '2026-12-05' }, EDITAR);
    expect(repo.actualizar.mock.calls[0]?.[2]).toMatchObject({
      montoAprobado: '450000',
      fechaSolicitud: '2026-12-01 08:30:00',
    });
  });

  it('anular: con el permiso y queda la fecha de cierre (el PHP la dejaba vacía)', async () => {
    const { s, repo } = crear();
    await expect(s.editar(USUARIO, 5, { estado: 5 }, EDITAR)).rejects.toMatchObject({
      response: { error: 'No tienes permiso para anular viáticos.' },
    });
    await s.editar(USUARIO, 5, { estado: 5 }, con('edit_viatico', 'anular_viatico'));
    expect(repo.actualizar.mock.calls[0]?.[2]).toMatchObject({
      estado: 5,
      fechaCierre: '2026-12-10 21:15:00',
    });
  });

  it('volver atrás, desembolsar, legalizado o anulado: rechazado', async () => {
    const ok = con('edit_viatico', 'aprobar_viatico', 'anular_viatico');
    const a = crear({ ...GUARDADO, estado: 2, montoAprobado: '1' });
    await expect(a.s.editar(USUARIO, 5, { estado: 1 }, ok)).rejects.toMatchObject({
      response: { error: 'No se puede cambiar el estado a uno anterior.' },
    });
    await expect(a.s.editar(USUARIO, 5, { estado: 3 }, ok)).rejects.toMatchObject({
      status: 409,
    });
    const d = crear({ ...GUARDADO, estado: 3, montoAprobado: '400' });
    await expect(d.s.editar(USUARIO, 5, { estado: 5 }, ok)).rejects.toMatchObject({
      response: {
        error: 'El viático tiene un desembolso vigente: anúlalo primero desde el listado.',
      },
    });
    await expect(d.s.editar(USUARIO, 5, { montoAprobado: '500' }, ok)).rejects.toMatchObject({
      status: 409,
    });
    for (const estado of [4, 5]) {
      const x = crear({ ...GUARDADO, estado });
      await expect(x.s.editar(USUARIO, 5, {}, ok)).rejects.toMatchObject({ status: 409 });
    }
  });
});

describe('SolicitudesViaticoService · eliminar y opciones', () => {
  it('solo antes del desembolso', async () => {
    for (const estado of [3, 4, 5]) {
      const { s, repo } = crear({ ...GUARDADO, estado });
      await expect(s.eliminar(USUARIO, 5, con('delete_viatico'))).rejects.toMatchObject({
        status: 409,
      });
      expect(repo.borrar).not.toHaveBeenCalled();
    }
    const { s, repo } = crear();
    await expect(s.eliminar(USUARIO, 5, () => false)).rejects.toMatchObject({ status: 403 });
    expect(await s.eliminar(USUARIO, 5, con('delete_viatico'))).toMatchObject({
      ok: true,
      ref: 'VT2612-0005',
    });
    expect(repo.borrar).toHaveBeenCalledWith({}, 5);
  });

  it('sin «a nombre de otros» el único solicitante es él mismo', async () => {
    const { s } = crear();
    expect((await s.opciones(USUARIO, () => false)).solicitantes).toEqual([
      { id: 7, nombre: 'Ana' },
    ]);
    const todos = await s.opciones(USUARIO, con('crear_viatico_otros', 'aprobar_viatico'));
    expect(todos).toMatchObject({ elegirSolicitante: true, aprobar: true, anular: false });
    expect(todos.solicitantes).toHaveLength(2);
  });
});
