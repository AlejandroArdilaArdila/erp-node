import type { UsuarioAutenticado } from '@erp/domain/auth';
import { FacturasProveedorLineaService } from './facturas-proveedor-linea.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const CREAR = (p: string) => p === 'fournisseur.facture.creer';
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const producto = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  ref: `P${id}`,
  nombre: `Producto ${id}`,
  codigosBarras: [],
  enLinea: true,
  seCompra: true,
  servicio: false,
  ventaSinIva: '10000.00',
  ventaConIva: '11900.00',
  iva: '19.00',
  ...extra,
});

function crear(opciones: { ficha?: Record<string, unknown> | null; linea?: unknown } = {}) {
  const ficha =
    opciones.ficha === null
      ? null
      : {
          id: 82,
          idTercero: 136,
          idAlmacen: 9,
          estado: 'borrador',
          tipo: 'factura',
          ref: '(PROV82)',
          ...opciones.ficha,
        };
  const lineas = {
    buscarLineas: vi.fn().mockResolvedValue([]),
    linea: vi.fn().mockResolvedValue({ id: 234 }),
    proveedoresDeLinea: vi.fn().mockResolvedValue([{ id: 136 }]),
    productos: vi.fn().mockResolvedValue([producto(15), producto(16)]),
    producto: vi.fn(async (id: number) => (id === 404 ? null : producto(id))),
    // 15: tarifa propia 5000; 16: solo la de otro proveedor (8000).
    tarifas: vi.fn().mockResolvedValue([
      {
        idProducto: 15,
        idProveedor: 136,
        proveedor: 'Prov',
        precio: '5000',
        descuento: '0',
        cantidadMinima: '1',
      },
      {
        idProducto: 16,
        idProveedor: 140,
        proveedor: 'Otro',
        precio: '8000',
        descuento: '0',
        cantidadMinima: '1',
      },
    ]),
    facturados: vi.fn().mockResolvedValue([]),
  };
  const repositorio = {
    lineaDeFactura: vi
      .fn()
      .mockResolvedValue(
        opciones.linea === undefined
          ? { id: 234, nombre: 'Lácteos', codigo: 'LAC' }
          : opciones.linea,
      ),
    lineasDeProductos: vi.fn().mockResolvedValue([
      {
        id: 301,
        idProducto: 15,
        cantidad: '40',
        precio: '5000',
        descuento: '0',
        iva: '19',
        descripcion: 'P15',
        precioNeto: '5000.00',
      },
    ]),
  };
  const edicion = {
    acciones: vi.fn((_a: unknown, f: { estado: string }) => ({
      editar: true,
      eliminar: true,
      lineas: f.estado === 'borrador',
    })),
    aplicarPedido: vi.fn().mockResolvedValue({ agregadas: 1, cambiadas: 1, quitadas: 0 }),
  };
  const sugeridas = {
    paraProductos: vi.fn().mockResolvedValue(new Map()),
    tipoMargen: vi.fn().mockResolvedValue('rentabilidad'),
  };
  const alcances = {
    alcance: vi.fn().mockResolvedValue({ entidad: 1, comercial: null, almacenes: null }),
  };
  const servicio = new FacturasProveedorLineaService(
    lineas as never,
    repositorio as never,
    { ficha: vi.fn().mockResolvedValue(ficha) } as never,
    edicion as never,
    sugeridas as never,
    alcances as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
  );
  return { servicio, lineas, repositorio, edicion, sugeridas };
}

describe('FacturasProveedorLineaService', () => {
  it('la grilla lista los productos de la línea, del proveedor y los ya facturados', async () => {
    const { servicio, lineas, sugeridas } = crear();
    const r = await servicio.productos(USUARIO, 82, CREAR);
    expect(lineas.productos).toHaveBeenCalledWith(
      { idProveedor: 136, idLinea: 234, idFactura: 82, entidad: 1 },
      501,
    );
    // El consumo con el almacén de compra de la factura.
    expect(sugeridas.paraProductos).toHaveBeenCalledWith(USUARIO, [15, 16], 9);
    expect(r).toMatchObject({
      idProveedor: 136,
      linea: { id: 234, nombre: 'Lácteos' },
      editable: true,
      truncado: false,
    });
    // Lo que ya está en la factura, precargado (como enOrden en la orden).
    expect(r.filas[0]).toMatchObject({
      id: 15,
      precioCompra: '5000',
      enOrden: { idLinea: 301, cantidad: '40', precio: '5000.00' },
    });
    expect(r.filas[1]).toMatchObject({ id: 16, delProveedor: false, enOrden: null });
  });

  it('sin línea lista los del proveedor; validada no es editable', async () => {
    const { servicio, lineas } = crear({ linea: null, ficha: { estado: 'pendiente' } });
    const r = await servicio.productos(USUARIO, 82, CREAR);
    expect(lineas.productos).toHaveBeenCalledWith(expect.objectContaining({ idLinea: null }), 501);
    expect(r.linea).toBeNull();
    expect(r.editable).toBe(false);
  });

  it('la factura que no existe o no es visible: 404', async () => {
    await expect(
      crear({ ficha: null }).servicio.productos(USUARIO, 82, CREAR),
    ).rejects.toMatchObject(error(/no existe/));
  });

  it('guardar: sin precio escrito va el de compra; el escrito es el de la factura', async () => {
    const { servicio, edicion } = crear();
    await expect(
      servicio.guardar(
        USUARIO,
        82,
        {
          lineas: [
            { idProducto: 15, cantidad: '48' },
            { idProducto: 16, cantidad: '3,5', precioNegociado: '7900' },
          ],
        },
        CREAR,
      ),
    ).resolves.toEqual({ agregadas: 1, cambiadas: 1, quitadas: 0, tarifasNuevas: 0 });
    expect(edicion.aplicarPedido).toHaveBeenCalledWith(
      USUARIO,
      82,
      [
        { idProducto: 15, cantidad: '48', precio: '5000', iva: '19.00' },
        { idProducto: 16, cantidad: '3.5', precio: '7900', iva: '19.00' },
      ],
      CREAR,
    );
  });

  it('guardar: el producto nuevo para el proveedor toma el más alto de los otros', async () => {
    const { servicio, edicion } = crear();
    await servicio.guardar(USUARIO, 82, { lineas: [{ idProducto: 16, cantidad: '1' }] }, CREAR);
    expect(edicion.aplicarPedido).toHaveBeenCalledWith(
      USUARIO,
      82,
      [expect.objectContaining({ idProducto: 16, precio: '8000' })],
      CREAR,
    );
  });

  it('guardar valida el cuerpo, el permiso y que los productos existan', async () => {
    const { servicio, edicion } = crear();
    await expect(servicio.guardar(USUARIO, 82, { lineas: [] }, CREAR)).rejects.toMatchObject(
      error(/No hay cambios/),
    );
    await expect(
      servicio.guardar(USUARIO, 82, { lineas: [{ idProducto: 15, cantidad: 'x' }] }, CREAR),
    ).rejects.toMatchObject(error(/Cantidad/));
    await expect(
      servicio.guardar(
        USUARIO,
        82,
        { lineas: [{ idProducto: 15, cantidad: '1', precioNegociado: '0' }] },
        CREAR,
      ),
    ).rejects.toMatchObject(error(/mayor que cero/));
    await expect(
      servicio.guardar(USUARIO, 82, { lineas: [{ idProducto: 404, cantidad: '1' }] }, CREAR),
    ).rejects.toMatchObject(error(/No existen los productos 404/));
    await expect(
      servicio.guardar(USUARIO, 82, { lineas: [{ idProducto: 15, cantidad: '1' }] }, () => false),
    ).rejects.toMatchObject(error(/No tiene permiso/));
    expect(edicion.aplicarPedido).not.toHaveBeenCalled();
  });

  it('líneas y sus proveedores con el permiso de facturas (no el de órdenes)', async () => {
    const { servicio, lineas } = crear();
    await servicio.buscarLineas(USUARIO, ' lac ', CREAR);
    expect(lineas.buscarLineas).toHaveBeenCalledWith('lac', 1);
    await servicio.proveedores(USUARIO, 234, CREAR);
    expect(lineas.proveedoresDeLinea).toHaveBeenCalledWith(234, expect.anything());
    lineas.linea.mockResolvedValue(null);
    await expect(servicio.proveedores(USUARIO, 999, CREAR)).rejects.toMatchObject(
      error(/La línea no existe/),
    );
    await expect(servicio.buscarLineas(USUARIO, 'x', () => false)).rejects.toMatchObject(
      error(/No tiene permiso/),
    );
  });
});
