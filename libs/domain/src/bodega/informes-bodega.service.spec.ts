import type { UsuarioAutenticado } from '@erp/domain/auth';
import { InformesBodegaService, MAX_MOVIMIENTOS } from './informes-bodega.service.js';
import type { MovimientoBodegaFila, UbicadoConPosicion } from './ubicaciones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...claves: string[]) =>
  (p: string) =>
    claves.some((c) => p === `integrosewm.integrosewm.${c}`);

const UBICADO: UbicadoConPosicion = {
  id: 1,
  idRack: 11,
  nivel: 2,
  estiba: 3,
  idProducto: 101,
  idLote: 9,
  cantidad: 12,
  lado: 'derecho',
  idPasillo: 1,
  codigoPasillo: 'A',
  idAlmacen: 2,
};
const rackA = { lado: 'izquierdo' as const, pasillo: 'A', idAlmacen: 2 };
const rackB = { lado: 'derecho' as const, pasillo: 'B', idAlmacen: 2 };
const mov = (o: Partial<MovimientoBodegaFila>): MovimientoBodegaFila => ({
  id: 1,
  tipo: 1,
  cantidad: 4,
  fecha: '2026-12-10 15:30:00',
  idUsuario: 7,
  idProducto: 101,
  idLote: null,
  nivel: 3,
  estiba: 1,
  origen: rackA,
  destino: rackB,
  ...o,
});

function crear(movs: MovimientoBodegaFila[] = [mov({})]) {
  const repo = {
    ubicadoTodo: vi.fn().mockResolvedValue([UBICADO]),
    movimientos: vi.fn().mockResolvedValue(movs),
  };
  const s = new InformesBodegaService(
    repo as never,
    {
      basicosPorIds: vi.fn().mockResolvedValue(new Map([[101, { ref: 'P1', etiqueta: 'Arroz' }]])),
    } as never,
    { lotesPorIds: vi.fn().mockResolvedValue(new Map([[9, 'L-9']])) } as never,
    {
      todosConEstado: vi.fn().mockResolvedValue([{ id: 2, nombre: 'Principal', abierto: true }]),
    } as never,
    {
      nombresPorIds: vi
        .fn()
        .mockResolvedValue(new Map([[7, { id: 7, login: 'b', nombre: 'Ana', apellido: 'Ruiz' }]])),
    } as never,
    { ahora: () => new Date(2026, 11, 10, 15, 30, 0) },
  );
  return { s, repo };
}

describe('informes de la bodega', () => {
  it('existencias: exige el permiso y muestra producto, lote, almacén y posición', async () => {
    const { s } = crear();
    await expect(s.existencias(USUARIO, () => false)).rejects.toMatchObject(e('existencias'));
    const r = await s.existencias(USUARIO, con('ver_existencias'));
    expect(r.puedeExportar).toBe(false);
    expect(r.filas[0]).toMatchObject({
      ref: 'P1',
      lote: 'L-9',
      almacen: 'Principal',
      pasillo: 'A',
      nivel: 2,
      estiba: 3,
      cantidad: 12,
    });
    expect(
      (await s.existencias(USUARIO, con('ver_existencias', 'export_existencias'))).puedeExportar,
    ).toBe(true);
  });

  it('movimientos: por defecto el mes actual, y valida las fechas', async () => {
    const { s, repo } = crear();
    await expect(s.movimientos(USUARIO, () => false)).rejects.toMatchObject(e('movimientos'));
    const r = await s.movimientos(USUARIO, con('ver_movimientos'));
    expect([r.desde, r.hasta]).toEqual(['2026-12-01', '2026-12-10']);
    expect(repo.movimientos).toHaveBeenCalledWith('2026-12-01', '2026-12-10', MAX_MOVIMIENTOS);
    await expect(
      s.movimientos(USUARIO, con('ver_movimientos'), '2026-12-10', '2026-12-01'),
    ).rejects.toMatchObject(e('posterior'));
    await expect(
      s.movimientos(USUARIO, con('ver_movimientos'), '2024-01-01', '2026-12-01'),
    ).rejects.toMatchObject(e('un año'));
    await expect(
      s.movimientos(USUARIO, con('ver_movimientos'), '10/12/2026'),
    ).rejects.toMatchObject(e('AAAA-MM-DD'));
  });

  it('corrige integros: el origen de un movimiento no lleva el nivel y la estiba del destino', async () => {
    const { s } = crear([
      mov({ id: 1, tipo: 0, origen: null }),
      mov({ id: 2, tipo: 1 }),
      mov({ id: 3, tipo: 2, destino: null, origen: rackB, nivel: 1, estiba: 4 }),
    ]);
    const r = await s.movimientos(USUARIO, con('ver_movimientos'));
    expect(r.filas.map((f) => [f.tipo, f.origen, f.destino])).toEqual([
      ['Recepción', 'Proveedor', 'Principal › Pasillo B › derecho › N3 E1'],
      [
        'Movimiento',
        'Principal › Pasillo A › izquierdo',
        'Principal › Pasillo B › derecho › N3 E1',
      ],
      ['Salida', 'Principal › Pasillo B › derecho › N1 E4', 'Cliente'],
    ]);
    expect(r.filas[0]).toMatchObject({ ref: 'P1', usuario: 'Ana Ruiz' });
  });

  it('avisa si llegó al máximo de movimientos', async () => {
    const { s } = crear(Array.from({ length: MAX_MOVIMIENTOS }, (_, i) => mov({ id: i + 1 })));
    expect((await s.movimientos(USUARIO, con('ver_movimientos'))).truncado).toBe(true);
  });
});

describe('informe de movimientos: ajustes por conteo', () => {
  it('el faltante sale de la posición y el sobrante entra a ella', async () => {
    const { s } = crear([
      mov({ id: 1, tipo: 3, origen: rackA, destino: null, nivel: 1, estiba: 2 }),
      mov({ id: 2, tipo: 3, origen: null, destino: rackA, nivel: 1, estiba: 2 }),
    ]);
    const r = await s.movimientos(USUARIO, con('ver_movimientos'));
    expect(r.filas.map((f) => [f.tipo, f.origen, f.destino])).toEqual([
      ['Ajuste por conteo', 'Principal › Pasillo A › izquierdo › N1 E2', 'Conteo (faltante)'],
      ['Ajuste por conteo', 'Conteo (sobrante)', 'Principal › Pasillo A › izquierdo › N1 E2'],
    ]);
  });
});
