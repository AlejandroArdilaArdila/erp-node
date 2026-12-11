import type { UsuarioAutenticado } from '@erp/domain/auth';
import { minutosFranja, revisarFranja } from './perfiles-horario.js';
import { PerfilesHorarioService } from './perfiles-horario.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const TIPOS = [
  { id: 1, codigo: 'entrada', descripcion: 'Entrada' },
  { id: 2, codigo: 'sal_almuerzo', descripcion: 'Salida almuerzo' },
  { id: 3, codigo: 'ret_almuerzo', descripcion: 'Retorno almuerzo' },
  { id: 4, codigo: 'ent_break', descripcion: 'Inicio break' },
  { id: 5, codigo: 'sal_break', descripcion: 'Fin break' },
  { id: 6, codigo: 'salida', descripcion: 'Salida' },
];
const m = (idTipo: number, hora: string) => ({
  idTipo,
  hora,
  toleranciaMin: 10,
  toleranciaMarcacionMin: 0,
});
const SEMANA = [m(1, '08:00'), m(2, '12:00'), m(3, '13:00'), m(6, '17:00')];

describe('perfiles de horario: reglas de la franja', () => {
  it('arma la franja de entrada a salida para varios días, sin repetir días', () => {
    const r = revisarFranja({ dias: [5, 1, 1, 3], marcaciones: SEMANA }, TIPOS);
    expect(r).toMatchObject({
      ok: true,
      franja: { dias: [1, 3, 5], inicio: '08:00', fin: '17:00' },
    });
  });

  it('exige entrada y salida, y la entrada antes de la salida', () => {
    expect(revisarFranja({ dias: [1], marcaciones: [m(6, '17:00')] }, TIPOS)).toMatchObject({
      error: 'Falta la hora de Entrada.',
    });
    expect(
      revisarFranja({ dias: [1], marcaciones: [m(1, '18:00'), m(6, '17:00')] }, TIPOS),
    ).toMatchObject({ ok: false, error: expect.stringContaining('anterior') as string });
    expect(revisarFranja({ dias: [], marcaciones: SEMANA }, TIPOS)).toMatchObject({ ok: false });
    expect(revisarFranja({ dias: [9], marcaciones: SEMANA }, TIPOS)).toMatchObject({
      error: 'Día no válido.',
    });
  });

  it('corrige el ERP clásico: descansos a medias, al revés o fuera de la franja', () => {
    const medio = revisarFranja(
      { dias: [1], marcaciones: [m(1, '08:00'), m(2, '12:00'), m(6, '17:00')] },
      TIPOS,
    );
    expect(medio).toMatchObject({
      ok: false,
      error: expect.stringContaining('Almuerzo') as string,
    });
    const reves = revisarFranja(
      { dias: [1], marcaciones: [m(1, '08:00'), m(2, '13:00'), m(3, '12:00'), m(6, '17:00')] },
      TIPOS,
    );
    expect(reves).toMatchObject({
      ok: false,
      error: expect.stringContaining('anterior') as string,
    });
    const fuera = revisarFranja(
      { dias: [1], marcaciones: [m(1, '08:00'), m(4, '18:00'), m(5, '18:15'), m(6, '17:00')] },
      TIPOS,
    );
    expect(fuera).toMatchObject({ ok: false, error: expect.stringContaining('fuera') as string });
  });

  it('rechaza tipos inexistentes, repetidos, horas y tolerancias inválidas', () => {
    expect(revisarFranja({ dias: [1], marcaciones: [m(99, '08:00')] }, TIPOS)).toMatchObject({
      ok: false,
    });
    expect(
      revisarFranja(
        { dias: [1], marcaciones: [m(1, '08:00'), m(1, '09:00'), m(6, '17:00')] },
        TIPOS,
      ),
    ).toMatchObject({ error: expect.stringContaining('repetida') as string });
    expect(
      revisarFranja({ dias: [1], marcaciones: [m(1, '8:00'), m(6, '17:00')] }, TIPOS),
    ).toMatchObject({
      ok: false,
    });
    expect(
      revisarFranja(
        { dias: [1], marcaciones: [{ ...m(1, '08:00'), toleranciaMin: 1.5 }, m(6, '17:00')] },
        TIPOS,
      ),
    ).toMatchObject({ ok: false });
  });

  it('acceso hasta medianoche: sin marcaciones y termina 24:00', () => {
    expect(
      revisarFranja(
        { dias: [6, 0], marcaciones: [], hastaMedianoche: true, desde: '00:00' },
        TIPOS,
      ),
    ).toEqual({
      ok: true,
      franja: { dias: [0, 6], inicio: '00:00', fin: '24:00', marcaciones: [] },
    });
    expect(
      revisarFranja(
        { dias: [1], marcaciones: [m(1, '08:00')], hastaMedianoche: true, desde: '00:00' },
        TIPOS,
      ),
    ).toMatchObject({ ok: false });
  });

  it('cuenta los minutos de trabajo sin el almuerzo ni el break', () => {
    const marc = [
      { codigo: 'entrada', hora: '08:00' },
      { codigo: 'sal_almuerzo', hora: '12:00' },
      { codigo: 'ret_almuerzo', hora: '13:00' },
      { codigo: 'ent_break', hora: '15:00' },
      { codigo: 'sal_break', hora: '15:15' },
      { codigo: 'salida', hora: '17:00' },
    ];
    expect(minutosFranja('08:00', '17:00', marc)).toBe(465);
    expect(minutosFranja('00:00', '24:00', [])).toBe(1440);
  });
});

function crear(
  opciones: { cfg?: Record<string, string>; usuarios?: number; jornadas?: number } = {},
) {
  const valores = new Map(Object.entries(opciones.cfg ?? {}));
  const perfil = {
    id: 5,
    nombre: 'Administrativo',
    descripcion: '',
    activo: true,
    creado: null,
    dias: 5,
    franjas: 5,
    usuarios: opciones.usuarios ?? 0,
  };
  const repo = {
    perfiles: vi.fn().mockResolvedValue([perfil]),
    perfil: vi.fn().mockImplementation((id: number) => Promise.resolve(id === 5 ? perfil : null)),
    bloquearPerfil: vi
      .fn()
      .mockImplementation((_t: unknown, id: number) => Promise.resolve(id === 5)),
    nombreUsado: vi.fn().mockImplementation((n: string) => Promise.resolve(n === 'Comercial')),
    franjas: vi.fn().mockResolvedValue([
      {
        id: 40,
        dia: 1,
        inicio: '08:00',
        fin: '17:00',
        marcaciones: [
          { idTipo: 6, hora: '17:00', toleranciaMin: 0, toleranciaMarcacionMin: 0 },
          { idTipo: 1, hora: '08:00', toleranciaMin: 10, toleranciaMarcacionMin: 0 },
          { idTipo: 2, hora: '12:00', toleranciaMin: 0, toleranciaMarcacionMin: 0 },
          { idTipo: 3, hora: '13:00', toleranciaMin: 0, toleranciaMarcacionMin: 0 },
        ],
      },
      { id: 41, dia: 0, inicio: '00:00', fin: '24:00', marcaciones: [] },
    ]),
    crear: vi.fn().mockResolvedValue(9),
    editar: vi.fn(),
    eliminar: vi.fn(),
    quitarDias: vi.fn().mockResolvedValue(2),
    crearFranjas: vi.fn(),
  };
  const acceso = { instalado: vi.fn().mockResolvedValue(true) };
  const constantes = {
    valores: vi
      .fn()
      .mockImplementation((ks: string[]) =>
        Promise.resolve(new Map(ks.filter((k) => valores.has(k)).map((k) => [k, valores.get(k)!]))),
      ),
  };
  const jornadas = { usosPerfilHorario: vi.fn().mockResolvedValue(opciones.jornadas ?? 0) };
  const tiempo = {
    tiposMarcacion: vi.fn().mockResolvedValue(
      TIPOS.map((t) => ({
        ...t,
        orden: t.id,
        visible: true,
        hora: null,
        toleranciaMin: 0,
        toleranciaOperador: '>=',
        esSalida: false,
        toleranciaMarcacionMin: 0,
        color: '#185FA5',
        icono: '',
      })),
    ),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 11, 8, 30, 0) };
  return {
    s: new PerfilesHorarioService(
      repo as never,
      acceso as never,
      constantes as never,
      jornadas as never,
      tiempo as never,
      transacciones as never,
      reloj,
    ),
    repo,
    acceso,
  };
}

describe('perfiles de horario: servicio', () => {
  it('solo el administrador, y con las tablas instaladas', async () => {
    await expect(crear().s.listar(CAJERO)).rejects.toMatchObject(e('Solo el administrador'));
    const { s, acceso } = crear();
    acceso.instalado.mockResolvedValue(false);
    await expect(s.listar(ADMIN)).rejects.toMatchObject(e('2026-12-11_control-acceso.sql'));
  });

  it('arma la semana de lunes a domingo con marcaciones en orden y minutos', async () => {
    const d = await crear({ cfg: { IAC_PERFIL_24H_ID: '5' } }).s.detalle(ADMIN, 5);
    expect(d.dias.map((x) => x.dia)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(d.dias[0].franjas[0].marcaciones.map((x) => x.codigo)).toEqual([
      'entrada',
      'sal_almuerzo',
      'ret_almuerzo',
      'salida',
    ]);
    expect(d.dias[0].minutos).toBe(480);
    expect(d.dias[6].minutos).toBe(1440);
    expect(d.minutosSemana).toBe(1920);
    expect(d.es24Horas).toBe(true);
    await expect(crear().s.detalle(ADMIN, 77)).rejects.toMatchObject(e('no existe'));
  });

  it('crea con fecha local y no repite nombres', async () => {
    const { s, repo } = crear();
    expect(await s.crear(ADMIN, { nombre: ' Turno noche ' })).toMatchObject({ id: 9 });
    expect(repo.crear).toHaveBeenCalledWith(
      {},
      { nombre: 'Turno noche', descripcion: '', idUsuario: 1, ahora: '2026-12-11 08:30:00' },
    );
    await expect(s.crear(ADMIN, { nombre: 'Comercial' })).rejects.toMatchObject(e('Ya hay'));
    await expect(s.crear(ADMIN, { nombre: '  ' })).rejects.toMatchObject(e('nombre'));
  });

  it('guarda varios días de una vez: quita lo que tenían y crea la franja', async () => {
    const { s, repo } = crear();
    const r = await s.guardarDias(ADMIN, 5, { dias: [1, 2], marcaciones: SEMANA });
    expect(r.mensaje).toBe('Lunes, Martes: 08:00–17:00 guardado.');
    expect(repo.quitarDias).toHaveBeenCalledWith({}, 5, [1, 2]);
    expect(repo.crearFranjas).toHaveBeenCalledWith(
      {},
      5,
      expect.objectContaining({ dias: [1, 2], inicio: '08:00', fin: '17:00' }),
    );
  });

  it('una franja inválida no borra nada', async () => {
    const { s, repo } = crear();
    await expect(
      s.guardarDias(ADMIN, 5, { dias: [1], marcaciones: [m(1, '08:00')] }),
    ).rejects.toMatchObject(e('Salida'));
    expect(repo.quitarDias).not.toHaveBeenCalled();
    await expect(
      s.guardarDias(ADMIN, 77, { dias: [1], marcaciones: SEMANA }),
    ).rejects.toMatchObject(e('no existe'));
    expect(repo.crearFranjas).not.toHaveBeenCalled();
  });

  it('corrige el ERP clásico: no elimina perfiles con usuarios o jornadas de nómina', async () => {
    await expect(crear({ usuarios: 2 }).s.eliminar(ADMIN, 5)).rejects.toMatchObject(
      e('Lo tienen 2 usuarios'),
    );
    await expect(crear({ jornadas: 1 }).s.eliminar(ADMIN, 5)).rejects.toMatchObject(
      e('jornada de nómina'),
    );
    await expect(
      crear({ cfg: { IAC_PERFIL_24H_ID: '5', IAC_NUEVOS_USUARIOS_24H: '1' } }).s.eliminar(ADMIN, 5),
    ).rejects.toMatchObject(e('acceso 24 horas'));
    const { s, repo } = crear({ cfg: { IAC_PERFIL_24H_ID: '5' } });
    expect((await s.eliminar(ADMIN, 5)).mensaje).toContain('eliminado');
    expect(repo.eliminar).toHaveBeenCalledWith({}, 5);
  });

  it('deja días sin horario', async () => {
    const { s, repo } = crear();
    expect((await s.quitarDias(ADMIN, 5, { dias: [0, 6] })).mensaje).toBe(
      'Sábado, Domingo quedaron sin horario (sin acceso).',
    );
    expect(repo.quitarDias).toHaveBeenCalledWith({}, 5, [0, 6]);
    repo.quitarDias.mockResolvedValue(0);
    expect((await s.quitarDias(ADMIN, 5, { dias: [3] })).mensaje).toContain('no tenían');
  });
});
