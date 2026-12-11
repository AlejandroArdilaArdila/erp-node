import type { HttpException } from '@nestjs/common';
import type { PuestoLeido, UsosPuesto } from './puestos-trabajo.repositorio.js';
import { PuestosTrabajoService, textoUsos } from './puestos-trabajo.service.js';

const ACTOR = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const PUESTO: PuestoLeido = {
  id: 1,
  ref: 'WKSTATION-0001',
  etiqueta: 'PRUEBA',
  tipo: 'HUMAN',
  operarios: 1,
  tarifaOperario: null,
  tarifaMaquina: null,
  estado: 1,
  creado: '2026-11-25 16:51:53',
  modificado: '2026-11-25 16:51:53',
  creadoPor: 'admin',
  modificadoPor: null,
};

function crear(o: { addon?: string; refUsada?: boolean; usos?: Partial<UsosPuesto> } = {}) {
  const pasos: string[] = [];
  const repositorio = {
    ejecutorLectura: () => 'DB',
    consultar: vi.fn(async () => ({ filas: [], total: 0 })),
    puesto: vi.fn(async (_e: unknown, id: number) =>
      id === 1 || id === 2 ? { ...PUESTO, id } : null,
    ),
    grupos: vi.fn(async () => [{ id: 8, nombre: 'SUPERVISORES' }]),
    recursos: vi.fn(async () => []),
    recursosDisponibles: vi.fn(async () => [{ id: 3, nombre: 'Horno' }]),
    siguienteRef: vi.fn(async (e: unknown) => {
      pasos.push(`siguienteRef:${String(e)}`);
      return 'WKSTATION-0002';
    }),
    refEnUso: vi.fn(async () => o.refUsada ?? false),
    recursosExistentes: vi.fn(async (_e: unknown, ids: number[]) => ids.filter((i) => i === 3)),
    bloquear: vi.fn(async () => {
      pasos.push('bloquear');
    }),
    crear: vi.fn(async () => {
      pasos.push('crear');
      return 2;
    }),
    actualizar: vi.fn(async () => {
      pasos.push('actualizar');
    }),
    cambiarEstado: vi.fn(async () => {
      pasos.push('estado');
    }),
    reemplazarGrupos: vi.fn(async () => {
      pasos.push('grupos');
    }),
    reemplazarRecursos: vi.fn(async () => {
      pasos.push('recursos');
    }),
    usos: vi.fn(async () => ({ productos: 0, lineasLista: 0, lineasOrden: 0, ...o.usos })),
    eliminar: vi.fn(async () => {
      pasos.push('eliminar');
    }),
  };
  const grupos = {
    listarGrupos: vi.fn(async () => [
      { id: 8, nombre: 'SUPERVISORES' },
      { id: 9, nombre: 'COMPRAS' },
    ]),
  };
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map(o.addon === undefined ? [] : [['WORKSTATION_WORKSTATION_ADDON', o.addon]]),
    ),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (t: unknown) => unknown) => fn('TX')),
    ejecutarConBloqueo: vi.fn(async (nombre: string, fn: (t: unknown) => unknown) => {
      pasos.push(`candado:${nombre}`);
      return fn('TX');
    }),
  };
  const reloj = { ahora: () => new Date(2026, 11, 10, 9, 30, 0) };
  const servicio = new PuestosTrabajoService(
    repositorio as never,
    grupos as never,
    constantes as never,
    transacciones as never,
    reloj,
  );
  return { servicio, repositorio, grupos, transacciones, pasos };
}

const errorDe = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const h = e as HttpException;
    return { status: h.getStatus(), error: (h.getResponse() as { error: string }).error };
  }
  throw new Error('no falló');
};

const DATOS = { etiqueta: 'Ensamble', tipo: 'BOTH' as const };

describe('PuestosTrabajoService', () => {
  it('crear sin ref: siguiente número bajo el candado, entidad, usuario, fecha local y grupos', async () => {
    const { servicio, repositorio, pasos } = crear();
    const f = await servicio.crear(ACTOR, {
      ...DATOS,
      operarios: 2,
      tarifaOperario: '12500,5',
      tarifaMaquina: 3000,
      grupos: [8, 8],
      recursos: [3],
    });
    expect(pasos).toEqual([
      'candado:puestos-trabajo',
      'siguienteRef:TX',
      'crear',
      'grupos',
      'recursos',
    ]);
    expect(repositorio.crear).toHaveBeenCalledWith('TX', {
      ref: 'WKSTATION-0002',
      etiqueta: 'Ensamble',
      tipo: 'BOTH',
      operarios: 2,
      tarifaOperario: '12500.5',
      tarifaMaquina: '3000',
      estado: 1,
      entity: 1,
      idUsuario: 7,
      ahora: '2026-12-10 09:30:00',
    });
    expect(repositorio.reemplazarGrupos).toHaveBeenCalledWith('TX', 2, [8]);
    expect(repositorio.reemplazarRecursos).toHaveBeenCalledWith('TX', 2, [3]);
    expect(f).toMatchObject({ id: 2, grupos: [{ id: 8, nombre: 'SUPERVISORES' }] });
  });

  it('ref escrita: se limpia como dol_string_nospecial y no se numera; inactivo si se pide', async () => {
    const { servicio, repositorio } = crear();
    await servicio.crear(ACTOR, { ...DATOS, ref: ' Línea 1/A ', estado: 0 });
    expect(repositorio.siguienteRef).not.toHaveBeenCalled();
    expect(repositorio.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        ref: 'Línea_1_A',
        estado: 0,
        operarios: null,
        tarifaOperario: null,
      }),
    );
  });

  it('Corrige Dolibarr: ref repetida → 409 sin escribir', async () => {
    const { servicio, repositorio } = crear({ refUsada: true });
    expect(await errorDe(servicio.crear(ACTOR, { ...DATOS, ref: 'WKSTATION-0001' }))).toEqual({
      status: 409,
      error: 'Ya existe un puesto de trabajo con la referencia WKSTATION-0001.',
    });
    expect(repositorio.crear).not.toHaveBeenCalled();
  });

  it('otra numeración configurada: exige la ref; con ref sí crea', async () => {
    const { servicio, repositorio } = crear({ addon: 'mod_workstation_advanced' });
    expect((await errorDe(servicio.crear(ACTOR, DATOS))).status).toBe(400);
    await servicio.crear(ACTOR, { ...DATOS, ref: 'MAQ-1' });
    expect(repositorio.crear).toHaveBeenCalledOnce();
    expect((await servicio.opciones(ACTOR)).siguienteRef).toBeNull();
  });

  it('validaciones: etiqueta, tipo, operarios y tarifas (Corrige Dolibarr: negativos)', async () => {
    const { servicio, repositorio } = crear();
    const casos: Array<[unknown, string]> = [
      [{ tipo: 'HUMAN', etiqueta: '  ' }, 'La etiqueta es obligatoria.'],
      [
        { ...DATOS, tipo: 'ROBOT' },
        'Tipo: HUMAN (humano), MACHINE (máquina) o BOTH (humano y máquina).',
      ],
      [{ ...DATOS, operarios: -1 }, 'Operarios requeridos: número mayor o igual a 0.'],
      [{ ...DATOS, operarios: 1.5 }, 'Operarios requeridos: número entero.'],
      [
        { ...DATOS, tarifaOperario: '-5' },
        'Tarifa por hora del operario: número mayor o igual a 0, con hasta 8 decimales.',
      ],
      [
        { ...DATOS, tarifaMaquina: 'abc' },
        'Tarifa por hora de la máquina: número mayor o igual a 0, con hasta 8 decimales.',
      ],
      [{ ...DATOS, nota: 'x' }, 'Dato inválido (nota).'],
      [{ ...DATOS, grupos: [5] }, 'El grupo de usuarios #5 no existe.'],
      [{ ...DATOS, recursos: [4] }, 'El recurso #4 no existe.'],
    ];
    for (const [entrada, error] of casos) {
      expect(await errorDe(servicio.crear(ACTOR, entrada))).toEqual({ status: 400, error });
    }
    expect(repositorio.crear).not.toHaveBeenCalled();
  });

  it('editar: bloquea, revisa la ref sin contarse a sí mismo y conserva grupos omitidos', async () => {
    const { servicio, repositorio, pasos } = crear();
    await servicio.editar(ACTOR, 1, { ...DATOS, ref: 'WKSTATION-0001', operarios: null });
    expect(pasos).toEqual(['candado:puestos-trabajo', 'bloquear', 'actualizar']);
    expect(repositorio.refEnUso).toHaveBeenCalledWith('TX', 'WKSTATION-0001', 1, 1);
    expect(repositorio.actualizar).toHaveBeenCalledWith('TX', 1, {
      ref: 'WKSTATION-0001',
      etiqueta: 'Ensamble',
      tipo: 'BOTH',
      operarios: null,
      tarifaOperario: null,
      tarifaMaquina: null,
      idUsuario: 7,
    });
    await servicio.editar(ACTOR, 1, { ...DATOS, ref: 'X', grupos: [], recursos: [] });
    expect(repositorio.reemplazarGrupos).toHaveBeenCalledWith('TX', 1, []);
    expect(repositorio.reemplazarRecursos).toHaveBeenCalledWith('TX', 1, []);
  });

  it('editar: Corrige Dolibarr, ref vacía → 400; 404 si no existe', async () => {
    const { servicio, repositorio } = crear();
    expect(await errorDe(servicio.editar(ACTOR, 1, { ...DATOS, ref: '' }))).toEqual({
      status: 400,
      error: 'La referencia es obligatoria.',
    });
    expect((await errorDe(servicio.editar(ACTOR, 99, { ...DATOS, ref: 'A' }))).status).toBe(404);
    expect(repositorio.actualizar).not.toHaveBeenCalled();
  });

  it('estado: activar o desactivar con la fila bloqueada', async () => {
    const { servicio, repositorio, pasos } = crear();
    await servicio.cambiarEstado(ACTOR, 1, { activo: false });
    expect(pasos).toEqual(['bloquear', 'estado']);
    expect(repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 1, 0);
    expect((await errorDe(servicio.cambiarEstado(ACTOR, 1, { activo: 'no' }))).status).toBe(400);
  });

  it('eliminar: sin usos borra; usado por listas u órdenes → 409 con el detalle', async () => {
    const libre = crear();
    await libre.servicio.eliminar(ACTOR, 1);
    expect(libre.pasos).toEqual(['bloquear', 'eliminar']);

    const usado = crear({ usos: { lineasLista: 2, lineasOrden: 1 } });
    expect(await errorDe(usado.servicio.eliminar(ACTOR, 1))).toEqual({
      status: 409,
      error:
        'No se puede eliminar el puesto WKSTATION-0001: lo usan 2 líneas de listas de materiales y 1 línea de orden de fabricación. Desactívelo o quítelo de allí primero.',
    });
    expect(usado.repositorio.eliminar).not.toHaveBeenCalled();
    expect((await errorDe(libre.servicio.eliminar(ACTOR, 99))).status).toBe(404);
  });

  it('textoUsos', () => {
    expect(textoUsos({ productos: 1, lineasLista: 1, lineasOrden: 3 })).toBe(
      '1 línea de lista de materiales, 3 líneas de órdenes de fabricación y 1 producto o servicio (puesto por defecto)',
    );
  });

  it('opciones: grupos de auth, recursos y la siguiente ref', async () => {
    const { servicio } = crear({ addon: 'mod_workstation_standard' });
    expect(await servicio.opciones(ACTOR)).toEqual({
      grupos: [
        { id: 8, nombre: 'SUPERVISORES' },
        { id: 9, nombre: 'COMPRAS' },
      ],
      recursos: [{ id: 3, nombre: 'Horno' }],
      siguienteRef: 'WKSTATION-0002',
    });
  });
});
