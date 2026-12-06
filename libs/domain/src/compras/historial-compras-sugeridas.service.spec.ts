import type { UsuarioAutenticado } from '@erp/domain/auth';
import { HistorialComprasSugeridasService } from './historial-compras-sugeridas.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const TODOS = () => true;
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const fila = (n: number, urgencia: string) => ({
  ref: `P${n}`,
  producto: `Producto ${n}`,
  stock: '2',
  sugerencia: '5',
  urgencia,
  margen: '20.00',
  enCamino: '1',
  almacen: null,
  proveedor: 'Prov',
});

const RESUMEN = {
  id: 9,
  fecha: '2026-12-07 09:00:00',
  idUsuario: 7,
  usuario: 'c',
  proveedor: null,
  periodo: 'week',
  fechaInicio: null,
  fechaFin: null,
  total: 3,
  quiebre: 1,
  critico: 1,
  alerta: 0,
  ok: 1,
  notas: 'Semanal',
};

function crear(o: { filas?: unknown[]; guardado?: Record<string, unknown> | null } = {}) {
  const filas = o.filas ?? [fila(1, 'quiebre'), fila(2, 'critico'), fila(3, 'ok')];
  const repositorio = {
    insertar: vi.fn().mockResolvedValue(9),
    uno: vi
      .fn()
      .mockResolvedValue(o.guardado === undefined ? { ...RESUMEN, detalle: '' } : o.guardado),
    borrar: vi.fn(),
    auditar: vi.fn(),
    listar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
  };
  const sugeridas = {
    consultar: vi.fn(async (_a: unknown, c: { desde: number }) => ({
      filas: c.desde === 0 ? filas : [],
      total: filas.length,
      almacenRequerido: false,
    })),
    opciones: vi.fn().mockResolvedValue({
      fuente: { etiqueta: 'Costo promedio (PMP)' },
      almacenes: { modo: 'global', opciones: [], fijo: null },
      categoriasProducto: [{ id: 4, nombre: 'Licores' }],
      categoriasProveedor: [],
    }),
  };
  const servicio = new HistorialComprasSugeridasService(
    repositorio as never,
    sugeridas as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 7, 9, 0, 0) },
  );
  return { servicio, repositorio, sugeridas };
}

describe('HistorialComprasSugeridasService (guardarHistorial / deleteHistorial)', () => {
  it('recalcula con los filtros de la grilla, guarda conteos, filtros y detalle, y audita como integros', async () => {
    const { servicio, repositorio, sugeridas } = crear();
    const consulta = { filtros: [], parametros: { periodo: 'week', categoriasProducto: [4] } };
    await expect(
      servicio.guardar(USUARIO, { notas: ' Semanal ', consulta }, TODOS),
    ).resolves.toEqual({
      id: 9,
      total: 3,
    });
    expect(sugeridas.consultar).toHaveBeenCalledWith(
      USUARIO,
      { ...consulta, desde: 0, cantidad: 500 },
      TODOS,
    );
    const a = repositorio.insertar.mock.calls[0][1];
    expect(a).toMatchObject({
      idUsuario: 7,
      ahora: '2026-12-07 09:00:00',
      periodo: 'week',
      total: 3,
      quiebre: 1,
      critico: 1,
      alerta: 0,
      ok: 1,
      notas: 'Semanal',
    });
    const d = JSON.parse(a.detalle);
    expect(d.filtros).toMatchObject({
      fuente: 'Costo promedio (PMP)',
      categoriasProducto: ['Licores'],
    });
    expect(d.productos[0]).toEqual({
      ref: 'P1',
      nombre: 'Producto 1',
      stock: '2',
      suger: '5',
      urgencia: 'Quiebre',
      margen: '20.00',
      enCamino: '1',
      almacen: null,
      proveedor: 'Prov',
    });
    expect(repositorio.auditar.mock.calls[0][1].cambios).toEqual([
      { campo: 'nombre_proveedor', etiqueta: 'Proveedor', antes: '', despues: 'Todos' },
      { campo: 'periodo', etiqueta: 'Período', antes: '', despues: 'Semanal' },
      { campo: 'total_productos', etiqueta: 'Total productos', antes: '', despues: '3' },
      {
        campo: 'urgencias',
        etiqueta: 'Quiebre / Crítico / Alerta / OK',
        antes: '',
        despues: '1 / 1 / 0 / 1',
      },
      { campo: 'notas', etiqueta: 'Notas', antes: '', despues: 'Semanal' },
      { campo: 'usuario', etiqueta: 'Guardado por', antes: '', despues: 'c' },
    ]);
  });

  it('sin filas o sin almacén no guarda', async () => {
    await expect(crear({ filas: [] }).servicio.guardar(USUARIO, {}, TODOS)).rejects.toMatchObject(
      error(/Sin datos/),
    );
    const c = crear();
    c.sugeridas.consultar.mockResolvedValueOnce({ filas: [], total: 0, almacenRequerido: true });
    await expect(c.servicio.guardar(USUARIO, {}, TODOS)).rejects.toMatchObject(error(/almacén/));
  });

  it('borra quien lo guardó o un administrador (corrige integros), con la foto en la auditoría', async () => {
    const otro = crear({ guardado: { ...RESUMEN, idUsuario: 3, detalle: '' } });
    await expect(otro.servicio.borrar(USUARIO, 9)).rejects.toMatchObject(
      error(/Solo quien guardó/),
    );
    expect(otro.repositorio.borrar).not.toHaveBeenCalled();
    await expect(otro.servicio.borrar({ ...USUARIO, admin: true }, 9)).resolves.toEqual({
      ok: true,
    });

    const propio = crear();
    await propio.servicio.borrar(USUARIO, 9);
    expect(propio.repositorio.borrar).toHaveBeenCalledWith('TX', 9);
    expect(propio.repositorio.auditar.mock.calls[0][1].cambios[1]).toEqual({
      campo: 'periodo',
      etiqueta: 'Período',
      antes: 'Semanal',
      despues: '',
    });
    await expect(crear({ guardado: null }).servicio.borrar(USUARIO, 9)).rejects.toMatchObject(
      error(/no existe/),
    );
  });

  it('ver: el detalle nuevo y el arreglo que guardaba integros', async () => {
    const nuevo = crear({
      guardado: {
        ...RESUMEN,
        detalle: JSON.stringify({
          version: 2,
          filtros: { fuente: 'X' },
          productos: [{ ref: 'P1' }],
        }),
      },
    });
    await expect(nuevo.servicio.ver(USUARIO, 9)).resolves.toMatchObject({
      filtros: { fuente: 'X' },
      productos: [{ ref: 'P1' }],
      puedeBorrar: true,
    });
    const viejo = crear({ guardado: { ...RESUMEN, idUsuario: 0, detalle: '[{"ref":"P2"}]' } });
    await expect(viejo.servicio.ver(USUARIO, 9)).resolves.toMatchObject({
      filtros: null,
      productos: [{ ref: 'P2' }],
      puedeBorrar: false,
    });
  });
});
