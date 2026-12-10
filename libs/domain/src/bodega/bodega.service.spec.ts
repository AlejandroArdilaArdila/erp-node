import type { UsuarioAutenticado } from '@erp/domain/auth';
import { BodegaService } from './bodega.service.js';
import type { PasilloGuardado, RackGuardado, StockRack } from './bodega.repositorio.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const LECTOR: UsuarioAutenticado = { id: 7, login: 'l', nombre: 'L', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const todo = () => true;

const PASILLO: PasilloGuardado = {
  id: 5,
  idAlmacen: 2,
  codigo: 'A',
  tipo: '',
  capacidad: null,
  color: '#ff0000',
  rackIzquierdo: true,
  rackDerecho: true,
  posicion: '{"top":100,"left":100,"width":100,"height":50,"color":"#ff0000","niveles":4}',
};
const RACK_I: RackGuardado = {
  id: 11,
  idPasillo: 5,
  lado: 'izquierdo',
  niveles: 4,
  estibas: 10,
  capacidad: 100,
  idCategoria: 1,
};

function crear(
  opciones: {
    pasillo?: PasilloGuardado | null;
    racks?: RackGuardado[];
    stock?: Array<[number, StockRack]>;
    codigoUsado?: boolean;
  } = {},
) {
  const repo = {
    pasillos: vi.fn().mockResolvedValue([]),
    pasillo: vi.fn().mockResolvedValue(opciones.pasillo === undefined ? PASILLO : opciones.pasillo),
    codigoUsado: vi.fn().mockResolvedValue(opciones.codigoUsado ?? false),
    posicionesDelAlmacen: vi.fn().mockResolvedValue([]),
    crearPasillo: vi.fn().mockResolvedValue(9),
    editarPasillo: vi.fn(),
    moverPasillo: vi.fn(),
    borrarPasillo: vi.fn(),
    racks: vi.fn().mockResolvedValue(opciones.racks ?? []),
    stockRacks: vi.fn().mockResolvedValue(new Map(opciones.stock ?? [])),
    crearRack: vi.fn(),
    editarRack: vi.fn(),
    borrarRacks: vi.fn(),
    categorias: vi.fn().mockResolvedValue([
      { id: 1, nombre: 'Secos', activa: true },
      { id: 2, nombre: 'Viejos', activa: false },
    ]),
    categoriasParaEditar: vi.fn().mockResolvedValue([{ id: 1, nombre: 'Secos', activa: true }]),
    crearCategoria: vi.fn().mockResolvedValue(3),
    editarCategoria: vi.fn(),
  };
  const almacenes = {
    todosConEstado: vi.fn().mockResolvedValue([
      { id: 2, nombre: 'Bodega Principal', idPadre: 0, abierto: true },
      { id: 3, nombre: 'Cerrado', idPadre: 0, abierto: false },
    ]),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 15, 30, 0) };
  return {
    s: new BodegaService(repo as never, almacenes as never, transacciones as never, reloj),
    repo,
  };
}

const lleno = (unidades: number, nivel = 2, estiba = 3): StockRack => ({
  unidades,
  posiciones: 1,
  nivelMaximo: nivel,
  estibaMaxima: estiba,
});

describe('diseño de la bodega', () => {
  it('ver exige «Ver gestión de bodegas» y cambiar, «Gestionar pasillos»', async () => {
    const { s } = crear();
    await expect(s.vista(LECTOR, () => false, null)).rejects.toMatchObject(e('ver la gestión'));
    const soloVer = (p: string) => p === 'integrosewm.integrosewm.ver_bodegas';
    const v = await s.vista(LECTOR, soloVer, 2);
    expect(v.puedeEditar).toBe(false);
    expect(v.almacenes.map((a) => a.nombre)).toEqual(['Bodega Principal']);
    await expect(s.guardarPasillo(LECTOR, soloVer, null, {})).rejects.toMatchObject(
      e('gestionar pasillos'),
    );
  });

  it('crea el pasillo con la posición inicial y la hora local', async () => {
    const { s, repo } = crear();
    const r = await s.guardarPasillo(ADMIN, todo, null, {
      idAlmacen: 2,
      codigo: 'b',
      color: '#00ff00',
      rackIzquierdo: true,
    });
    expect(r).toEqual({ id: 9, mensaje: 'Pasillo B creado.' });
    const [, datos, posicion, usuario, ahora] = repo.crearPasillo.mock.calls[0] as unknown[];
    expect(datos).toMatchObject({ codigo: 'B', rackIzquierdo: true, rackDerecho: false });
    expect(JSON.parse(posicion as string)).toEqual({
      top: 100,
      left: 100,
      width: 100,
      height: 50,
      color: '#00ff00',
    });
    expect([usuario, ahora]).toEqual([1, '2026-12-10 15:30:00']);
  });

  it('corrige integros: el pasillo nuevo va a la derecha de los que hay, no encima', async () => {
    const { s, repo } = crear();
    repo.posicionesDelAlmacen.mockResolvedValue(['{"left":100,"top":100}', '{"left":320}', null]);
    await s.guardarPasillo(ADMIN, todo, null, { idAlmacen: 2, codigo: 'C' });
    const posicion = repo.crearPasillo.mock.calls[0][2] as string;
    expect(JSON.parse(posicion)).toMatchObject({ left: 520, top: 100 });
  });

  it('corrige integros: el código no se repite en el almacén ni se usa un almacén cerrado', async () => {
    await expect(
      crear({ codigoUsado: true }).s.guardarPasillo(ADMIN, todo, null, {
        idAlmacen: 2,
        codigo: 'A',
      }),
    ).rejects.toMatchObject(e('Ya hay un pasillo A'));
    await expect(
      crear().s.guardarPasillo(ADMIN, todo, null, { idAlmacen: 3, codigo: 'A' }),
    ).rejects.toMatchObject(e('cerrado'));
    await expect(
      crear().s.guardarPasillo(ADMIN, todo, null, { idAlmacen: 2, codigo: 'AB' }),
    ).rejects.toMatchObject(e('una letra'));
  });

  it('corrige integros: no quita un lado con producto; uno vacío se borra con su rack', async () => {
    const conProducto = crear({ racks: [RACK_I], stock: [[11, lleno(5)]] });
    await expect(
      conProducto.s.guardarPasillo(ADMIN, todo, 5, {
        idAlmacen: 2,
        codigo: 'A',
        rackIzquierdo: false,
        rackDerecho: true,
      }),
    ).rejects.toMatchObject(e('No se puede quitar el rack izquierdo'));

    const vacio = crear({ racks: [RACK_I] });
    await vacio.s.guardarPasillo(ADMIN, todo, 5, {
      idAlmacen: 2,
      codigo: 'A',
      color: '#123456',
      rackIzquierdo: false,
      rackDerecho: true,
    });
    expect(vacio.repo.borrarRacks).toHaveBeenCalledWith({}, [11]);
    const posicion = vacio.repo.editarPasillo.mock.calls[0][3] as string;
    expect(JSON.parse(posicion)).toMatchObject({ niveles: 4, color: '#123456' });
  });

  it('mover conserva el resto del plano y normaliza el giro', async () => {
    const { s, repo } = crear();
    await s.moverPasillo(ADMIN, todo, 5, { left: 250.456, top: 40, angle: -90 });
    const [, json] = repo.moverPasillo.mock.calls[0] as [number, string];
    expect(JSON.parse(json)).toMatchObject({
      id: 5,
      left: 250.46,
      top: 40,
      angle: 270,
      niveles: 4,
    });
  });

  it('corrige integros: no elimina un pasillo con producto; si está vacío borra sus racks', async () => {
    await expect(
      crear({ racks: [RACK_I], stock: [[11, lleno(8)]] }).s.eliminarPasillo(ADMIN, todo, 5),
    ).rejects.toMatchObject(e('tiene 8 unidades ubicadas'));
    const { s, repo } = crear({ racks: [RACK_I] });
    expect(await s.eliminarPasillo(ADMIN, todo, 5)).toEqual({ mensaje: 'Pasillo A eliminado.' });
    expect(repo.borrarPasillo).toHaveBeenCalledWith({}, 5);
  });

  it('racks: crea el lado nuevo, edita el existente y revisa categoría y posiciones ocupadas', async () => {
    const { s, repo } = crear({ racks: [RACK_I] });
    await s.guardarRacks(ADMIN, todo, 5, {
      izquierdo: { niveles: 5, estibas: 10, capacidad: 200, idCategoria: 1 },
      derecho: { niveles: 3, estibas: 6, capacidad: 90, idCategoria: 1 },
    });
    expect(repo.editarRack).toHaveBeenCalledWith({}, 11, {
      niveles: 5,
      estibas: 10,
      capacidad: 200,
      idCategoria: 1,
    });
    expect(repo.crearRack).toHaveBeenCalledWith({}, 5, 'derecho', {
      niveles: 3,
      estibas: 6,
      capacidad: 90,
      idCategoria: 1,
    });

    const sinDerecho = crear({ pasillo: { ...PASILLO, rackDerecho: false } });
    await expect(
      sinDerecho.s.guardarRacks(ADMIN, todo, 5, {
        derecho: { niveles: 3, estibas: 6, capacidad: 90, idCategoria: 1 },
      }),
    ).rejects.toMatchObject(e('no tiene rack derecho'));

    await expect(
      crear().s.guardarRacks(ADMIN, todo, 5, {
        izquierdo: { niveles: 3, estibas: 6, capacidad: 90, idCategoria: 2 },
      }),
    ).rejects.toMatchObject(e('inactiva'));

    await expect(
      crear({ racks: [RACK_I], stock: [[11, lleno(4, 4, 3)]] }).s.guardarRacks(ADMIN, todo, 5, {
        izquierdo: { niveles: 3, estibas: 10, capacidad: 90, idCategoria: 1 },
      }),
    ).rejects.toMatchObject(e('hay producto en el nivel 4'));

    await expect(
      crear().s.guardarRacks(ADMIN, todo, 5, {
        izquierdo: { niveles: 0, estibas: 6, capacidad: 90, idCategoria: 1 },
      }),
    ).rejects.toMatchObject(e('Niveles: mínimo 1'));
  });

  it('categorías: no repite el nombre', async () => {
    const { s, repo } = crear();
    await expect(
      s.guardarCategoria(ADMIN, todo, null, { nombre: ' secos ' }),
    ).rejects.toMatchObject(e('Ya existe la categoría secos'));
    expect(await s.guardarCategoria(ADMIN, todo, null, { nombre: 'Congelados' })).toEqual({
      id: 3,
      mensaje: 'Categoría Congelados creada.',
    });
    await s.guardarCategoria(ADMIN, todo, 1, { nombre: 'Secos', activa: false });
    expect(repo.editarCategoria).toHaveBeenCalledWith({}, 1, 'Secos', false);
  });
});
