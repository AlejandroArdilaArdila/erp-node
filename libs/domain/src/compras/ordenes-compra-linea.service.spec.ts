import { BadRequestException, ConflictException } from '@nestjs/common';
import { OrdenesCompraLineaService } from './ordenes-compra-linea.service.js';

const USUARIO = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const TODOS = () => true;
const PRODUCTO = {
  id: 5,
  ref: '3034',
  nombre: 'Leche en polvo',
  codigosBarras: ['770', '771'],
  enLinea: true,
  seCompra: true,
  servicio: false,
  ventaSinIva: '40000',
  ventaConIva: '47600',
  iva: '19',
};

function crear(o: { estado?: number } = {}) {
  const repositorio = {
    productos: vi.fn().mockResolvedValue([PRODUCTO, { ...PRODUCTO, id: 6, enLinea: false }]),
    producto: vi.fn(),
    tarifas: vi.fn().mockResolvedValue([
      {
        idProducto: 5,
        idProveedor: 137,
        proveedor: 'Nueva',
        precio: '30555',
        descuento: '0',
        cantidadMinima: '1',
      },
      {
        idProducto: 5,
        idProveedor: 140,
        proveedor: 'Protección',
        precio: '31200',
        descuento: '0',
        cantidadMinima: '1',
      },
      {
        idProducto: 6,
        idProveedor: 141,
        proveedor: 'Compensar',
        precio: '1000',
        descuento: '0',
        cantidadMinima: '1',
      },
    ]),
    facturados: vi.fn().mockResolvedValue([]),
    lineasGuardadas: vi
      .fn()
      .mockResolvedValue([{ id: 9, idProducto: 6, cantidad: '3', precioNeto: '1000' }]),
    crearTarifa: vi.fn(),
  };
  const ficha = {
    id: 1,
    ref: '(PROV1)',
    idTercero: 141,
    idAlmacen: 2,
    idLinea: 234,
    linea: 'Prueba compras',
    codigoLinea: 'PRUEBA',
    estadoDolibarr: o.estado ?? 0,
  };
  const ordenes = { ficha: vi.fn().mockResolvedValue(ficha) };
  const edicion = {
    aplicarPedido: vi.fn(
      async (_a, _id, _p, _t, antes?: (tx: unknown, o: unknown) => Promise<void>) => {
        if (antes) await antes('TX', { idTercero: 141 });
        return { agregadas: 1, cambiadas: 0, quitadas: 0 };
      },
    ),
  };
  const sugeridas = {
    paraProductos: vi.fn().mockResolvedValue(
      new Map([
        [
          5,
          {
            promedioMensual: '42.5',
            tendencia: 'alza',
            urgencia: 'critico',
            diasStock: 4,
            stock: '6',
            enCamino: '0',
            sugerencia: '48',
            especiales: '0',
          },
        ],
      ]),
    ),
    tipoMargen: vi.fn().mockResolvedValue('rentabilidad'),
  };
  const servicio = new OrdenesCompraLineaService(
    repositorio as never,
    ordenes as never,
    edicion as never,
    sugeridas as never,
    { alcance: vi.fn() } as never,
    { ahora: () => new Date(2026, 11, 4, 12, 0) },
  );
  return { servicio, repositorio, edicion, sugeridas };
}

describe('OrdenesCompraLineaService', () => {
  it('grilla: rotación, stock y sugerida de compras sugeridas; precio de otros si el proveedor no lo tiene', async () => {
    const { servicio, sugeridas } = crear();
    const r = await servicio.productos(USUARIO, 1, TODOS);
    expect(sugeridas.paraProductos).toHaveBeenCalledWith(USUARIO, [5, 6], 2);
    expect(r.linea).toEqual({ id: 234, nombre: 'Prueba compras', codigo: 'PRUEBA' });
    const [leche, otro] = r.filas;
    expect(leche).toMatchObject({
      rotacion: '42.5',
      stock: '6',
      sugerida: '48',
      delProveedor: false,
      precioCompra: '31200',
      fuentePrecio: 'otros',
      margen: '22',
      enOrden: null,
    });
    expect(leche.otrosProveedores.map((p) => p.precio)).toEqual(['30555', '31200']);
    expect(otro).toMatchObject({
      delProveedor: true,
      precioCompra: '1000',
      enOrden: { cantidad: '3' },
    });
  });

  it('guardar: negociado solo en la orden; producto nuevo del proveedor crea su tarifa con el más alto', async () => {
    const { servicio, repositorio, edicion } = crear();
    repositorio.tarifas.mockImplementation(async (ids: number[]) =>
      [
        {
          idProducto: 5,
          idProveedor: 137,
          proveedor: 'N',
          precio: '30555',
          descuento: '0',
          cantidadMinima: '1',
        },
        {
          idProducto: 5,
          idProveedor: 140,
          proveedor: 'P',
          precio: '31200',
          descuento: '0',
          cantidadMinima: '1',
        },
        {
          idProducto: 6,
          idProveedor: 141,
          proveedor: 'C',
          precio: '1000',
          descuento: '0',
          cantidadMinima: '1',
        },
      ].filter((t) => ids.includes(t.idProducto)),
    );
    const r = await servicio.guardar(
      USUARIO,
      1,
      {
        lineas: [
          { idProducto: 5, cantidad: '48', precioNegociado: '30000' },
          { idProducto: 6, cantidad: '0' },
        ],
      },
      TODOS,
    );
    expect(edicion.aplicarPedido).toHaveBeenCalledWith(
      USUARIO,
      1,
      [
        { idProducto: 5, cantidad: '48', precio: '30000' },
        { idProducto: 6, cantidad: '0', precio: '1000' },
      ],
      TODOS,
      expect.any(Function),
    );
    expect(repositorio.crearTarifa).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ idProducto: 5, idProveedor: 141, precio: '31200' }),
    );
    expect(r.tarifasNuevas).toBe(1);
  });

  it('sin precio de ningún proveedor hay que negociarlo; fuera de borrador: 409', async () => {
    const { servicio, repositorio } = crear();
    repositorio.tarifas.mockResolvedValue([]);
    await expect(
      servicio.guardar(USUARIO, 1, { lineas: [{ idProducto: 5, cantidad: '2' }] }, TODOS),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      crear({ estado: 1 }).servicio.guardar(
        USUARIO,
        1,
        { lineas: [{ idProducto: 5, cantidad: '2', precioNegociado: '10' }] },
        TODOS,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
