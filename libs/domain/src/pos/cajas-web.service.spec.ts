import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FilaCaja } from './cajas-web.repositorio.js';
import { CajasWebService, mascaraCodigo } from './cajas-web.service.js';

const admin = {
  id: 7,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

describe('mascaraCodigo', () => {
  it('T{00}: LIKE, posición del contador y siguiente código', () => {
    const m = mascaraCodigo('T{00}');
    expect(m).toMatchObject({ like: 'T__', inicio: 2, largo: 2 });
    expect(m.armar(null)).toBe('T01');
    expect(m.armar('09')).toBe('T10');
    expect(m.armar('x1')).toBe('T01');
  });

  it('prefijo y sufijo', () => {
    const m = mascaraCodigo('CJ-{000}-A');
    expect(m).toMatchObject({ like: 'CJ-___-A', inicio: 4, largo: 3 });
    expect(m.armar('041')).toBe('CJ-042-A');
  });

  it('Corrige integrospos: al pasar del máximo no repite el código', () => {
    expect(() => mascaraCodigo('T{00}').armar('99')).toThrow(ConflictException);
  });

  it('máscaras con fechas: error claro', () => {
    expect(() => mascaraCodigo('T{yy}{00}')).toThrow(BadRequestException);
  });
});

const caja = (c: Partial<FilaCaja> = {}): FilaCaja => ({
  rowid: 5,
  code: 'T01',
  name: 'Caja <1>',
  activo: 1,
  fk_warehouse_sucursal: null,
  datafono_codigo_terminal: null,
  datafono_codigo_comercio: null,
  datafono_id_cajero: null,
  datafono_numero_caja: null,
  fk_resolucion_factura: null,
  fk_resolucion_pos: 2,
  fk_resolucion_borrador: null,
  almacenes: [1],
  ...c,
});

function crear(
  constantes: Record<string, string> = { MAIN_MODULE_STOCK: '1' },
  existente: FilaCaja | null = null,
) {
  let actual = existente;
  const repo = {
    listar: vi.fn(async () => (actual ? [actual] : [])),
    una: vi.fn(async () => actual),
    leer: vi.fn(async () => actual),
    nombreExiste: vi.fn().mockResolvedValue(false),
    mayorContador: vi.fn().mockResolvedValue('03'),
    mayorContadorLectura: vi.fn().mockResolvedValue('03'),
    crear: vi.fn(async (_tx: unknown, a: { codigo: string; datos: { name: string } }) => {
      actual = caja({ rowid: 9, code: a.codigo, name: a.datos.name });
      return 9;
    }),
    actualizar: vi.fn(),
    guardarAlmacenes: vi.fn(),
    ponerActivo: vi.fn(async (_tx: unknown, a: { activo: boolean }) => {
      actual = caja({ ...actual, activo: a.activo ? 1 : 0 });
    }),
    eliminar: vi.fn(async () => {
      actual = null;
    }),
    almacenes: vi.fn().mockResolvedValue([
      { id: 1, ref: 'Principal', padre: null },
      { id: 2, ref: 'Bodega', padre: null },
      { id: 3, ref: 'Norte', padre: null },
      { id: 4, ref: 'Norte - A', padre: 3 },
      { id: 6, ref: 'Sur', padre: null },
    ]),
    resolucionesPos: vi.fn().mockResolvedValue([{ id: 2, texto: 'POS - 1 (1 a 10)' }]),
    crearAlmacenHijo: vi.fn().mockResolvedValue(50),
    refsAlmacenes: vi.fn().mockResolvedValue(new Map([[1, 'Principal']])),
    textoResolucion: vi.fn().mockResolvedValue('POS · 1'),
  };
  const auditoria = { registrarAuditoria: vi.fn() };
  const avisos = { avisar: vi.fn() };
  const config = { valores: vi.fn(async () => new Map(Object.entries(constantes))) };
  const tx = {
    ejecutar: (fn: (tx: unknown) => unknown) => fn({}),
    ejecutarConBloqueo: (_n: string, fn: (tx: unknown) => unknown) => fn({}),
  };
  const servicio = new CajasWebService(
    repo as never,
    auditoria,
    config as never,
    tx as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, repo, auditoria, avisos };
}

const base = { name: ' Caja 1 ', almacenes: [1], resolucionPos: 2 };

describe('CajasWebService', () => {
  it('crea con el código de la máscara, audita y avisa CajaCambiada con HTML escapado', async () => {
    const { servicio, repo, auditoria, avisos } = crear({
      MAIN_MODULE_STOCK: '1',
      MASK_CODIGO: 'T{00}',
    });
    const r = await servicio.guardar(admin, null, base);
    expect(repo.crear.mock.calls[0][1]).toMatchObject({ codigo: 'T04', datos: { name: 'Caja 1' } });
    expect(repo.guardarAlmacenes).toHaveBeenCalledWith({}, 9, [1]);
    expect(r.code).toBe('T04');
    const cambios = auditoria.registrarAuditoria.mock.calls[0][1].cambios as Array<{
      campo: string;
    }>;
    expect(cambios.map((c) => c.campo)).toEqual([
      'caja_9',
      'caja_9_name',
      'caja_9_activo',
      'caja_9_almacenes',
      'caja_9_fk_resolucion_pos',
    ]);
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({
      evento: 'CajaCambiada',
      tipo: 'create',
      entidad: 'caja',
      datos: { mensaje: 'Caja creada: <b>Caja 1</b> — <i>T04</i>', caja: { rowid: 9 } },
    });
  });

  it('valida nombre, almacén obligatorio con stock, almacenes y resoluciones', async () => {
    const { servicio } = crear();
    for (const malo of [
      { ...base, name: '  ' },
      { ...base, almacenes: [] },
      { ...base, almacenes: [99] },
      { ...base, almacenes: [1, 2] },
      { ...base, resolucionPos: 77 },
      { ...base, datafonoNumeroCaja: '12345678901' },
    ]) {
      await expect(servicio.guardar(admin, null, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('con sucursales: almacenes de la sucursal; una sucursal sin hijos crea el principal al guardar', async () => {
    const { servicio, repo } = crear({ MAIN_MODULE_STOCK: '1', SUCURSALES: '1' });
    await expect(
      servicio.guardar(admin, null, { ...base, fkWarehouseSucursal: 3, almacenes: [1] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await servicio.guardar(admin, null, { ...base, fkWarehouseSucursal: 6, almacenes: [] });
    expect(repo.crearAlmacenHijo.mock.calls[0][1]).toMatchObject({
      sucursal: 6,
      ref: 'Sur - Almacén Principal',
    });
    expect(repo.guardarAlmacenes).toHaveBeenCalledWith({}, 9, [50]);
  });

  it('Corrige integrospos: abrir la pantalla no crea almacenes', async () => {
    const { servicio, repo } = crear({ MAIN_MODULE_STOCK: '1', SUCURSALES: '1' });
    const p = await servicio.pantalla(admin);
    expect(p.catalogo.sucursales.find((s) => s.id === 6)?.hijos).toEqual([]);
    expect(repo.crearAlmacenHijo).not.toHaveBeenCalled();
    expect(p.codigoSugerido).toBe('T04');
  });

  it('nombre repetido', async () => {
    const { servicio, repo } = crear();
    repo.nombreExiste.mockResolvedValue(true);
    await expect(servicio.guardar(admin, null, base)).rejects.toMatchObject({
      response: { error: 'Ya existe una caja con ese nombre' },
    });
  });

  it('Corrige integrospos: activar guarda el valor pedido; sin cambio no avisa', async () => {
    const { servicio, avisos, repo } = crear(undefined, caja());
    await servicio.activar(admin, 5, { activo: true });
    expect(repo.ponerActivo).not.toHaveBeenCalled();
    await servicio.activar(admin, 5, { activo: false });
    expect(avisos.avisar.mock.calls[0][0].datos.mensaje).toBe(
      'Caja desactivada: <b>Caja &lt;1&gt;</b> — <i>T01</i>',
    );
  });

  it('eliminar avisa solo rowid y code; una caja que no existe es 404', async () => {
    const { servicio, avisos } = crear(undefined, caja());
    await servicio.eliminar(admin, 5);
    expect(avisos.avisar.mock.calls[0][0].datos.caja).toEqual({ rowid: 5, code: 'T01' });
    await expect(servicio.eliminar(admin, 5)).rejects.toBeInstanceOf(NotFoundException);
  });
});
