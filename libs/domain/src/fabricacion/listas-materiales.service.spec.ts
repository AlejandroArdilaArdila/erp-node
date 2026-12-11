import { NotFoundException } from '@nestjs/common';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { LineaLeida, ListasMaterialesRepositorio } from './listas-materiales.repositorio.js';
import { ListasMaterialesService } from './listas-materiales.service.js';

const linea = (id: number, idLista: number, extra: Partial<LineaLeida> = {}): LineaLeida => ({
  id,
  idLista,
  posicion: id,
  idProducto: 1,
  refProducto: 'P1',
  nombreProducto: 'Harina',
  tipoProducto: 0,
  precioCosto: '10.00000000',
  pmp: '0.00000000',
  duracion: '',
  cantidad: '2.00000000',
  cantidadCongelada: false,
  sinMovimientoStock: false,
  eficiencia: '1.00000000',
  idUnidad: null,
  unidad: null,
  idSublista: null,
  refSublista: null,
  idPuesto: null,
  puesto: null,
  ...extra,
});

const CABECERA = {
  id: 1,
  ref: 'BOM1',
  etiqueta: 'Pan',
  tipo: 0,
  estado: 1,
  idProducto: 9,
  refProducto: 'PAN',
  nombreProducto: 'Pan',
  cantidad: '2.00000000',
  eficiencia: '1.00000000',
  idBodega: null,
  bodega: null,
  creado: null,
  validado: null,
  creadoPor: null,
  validadoPor: null,
};

function crear(valores: Record<string, string> = {}) {
  const lineas: Record<number, LineaLeida[]> = {
    // Lista 1: harina, la sublista 2, una sublista que no existe (3) y un servicio sin unidad.
    1: [
      linea(1, 1),
      linea(2, 1, { idProducto: 8, idSublista: 2, refSublista: 'BOM2', cantidad: '3' }),
      linea(3, 1, { idProducto: 8, idSublista: 3 }),
      linea(4, 1, { idProducto: 7, tipoProducto: 1, precioCosto: null, pmp: '0', cantidad: '1' }),
    ],
    // Lista 2 usa la 4, que vuelve a la 1 (ciclo).
    2: [linea(5, 2, { idSublista: 4 }), linea(6, 2)],
    4: [linea(7, 4, { idSublista: 1 }), linea(8, 4, { cantidad: '1' })],
  };
  const repositorio = {
    cabecera: vi.fn(async (id: number) => (id === 1 ? CABECERA : null)),
    cantidades: vi.fn(
      async (ids: number[]) =>
        new Map(ids.filter((i) => i !== 3).map((i) => [i, '1.00000000'] as const)),
    ),
    lineas: vi.fn(async (ids: number[]) => ids.flatMap((i) => lineas[i] ?? [])),
    preciosProveedor: vi.fn(async () => [
      { idProducto: 7, unitario: '5000.00000000', descuento: '10.00000000' },
      { idProducto: 7, unitario: '4800.00000000', descuento: '0.00000000' },
    ]),
  };
  const constantes = { valores: vi.fn(async () => new Map(Object.entries(valores))) };
  const servicio = new ListasMaterialesService(
    repositorio as unknown as ListasMaterialesRepositorio,
    constantes as unknown as ConstantesService,
  );
  return { servicio, repositorio };
}

describe('ListasMaterialesService.ficha', () => {
  it('lee las sublistas por niveles, una vez cada una, y calcula el costo', async () => {
    const { servicio, repositorio } = crear();
    const f = await servicio.ficha(1, 1);
    expect(repositorio.lineas.mock.calls).toEqual([[[1]], [[2, 3]], [[4]]]);
    // Lista 4: ciclo (0) + 10 = 10 → lista 2: 10 × 2 + 10 × 2 = 40 → lista 1: 20 + 40 × 3 +
    // 0 (sublista 3 no existe) + 1 × 4500 (servicio sin duración, menor precio de proveedor).
    expect(f.costo).toEqual({
      total: '4640',
      unitario: '2320',
      decimalesTotal: 2,
      decimalesUnitario: 5,
      puestosActivos: false,
    });
    expect(f.productos.map((l) => [l.id, l.costoTotal, l.avisos])).toEqual([
      [1, '20', []],
      [2, '120', []],
      [3, '0', ['sublistaNoEncontrada']],
    ]);
    expect(f.servicios).toMatchObject([
      { id: 4, costoUnitario: '4500', origenCosto: 'proveedor', avisos: ['sinUnidad'] },
    ]);
    expect(f.productos[1]).toMatchObject({
      cantidad: '3',
      costoSublista: '40',
      refSublista: 'BOM2',
    });
  });

  it('decimales y módulo de puestos de la configuración', async () => {
    const { servicio } = crear({
      MAIN_MAX_DECIMALS_UNIT: '1',
      MAIN_MAX_DECIMALS_TOT: '0',
      MAIN_MODULE_WORKSTATION: '1',
    });
    const f = await servicio.ficha(1, 1);
    expect(f.costo).toMatchObject({
      decimalesTotal: 0,
      decimalesUnitario: 1,
      puestosActivos: true,
    });
  });

  it('404 si la lista no existe', async () => {
    const { servicio } = crear();
    await expect(servicio.ficha(1, 99)).rejects.toBeInstanceOf(NotFoundException);
  });
});
