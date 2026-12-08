import { BadRequestException, ConflictException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ComprasSugeridasOrdenesService } from './compras-sugeridas-ordenes.service.js';
import type { ComprasSugeridasRepositorio } from './compras-sugeridas.repositorio.js';
import type { ComprasSugeridasService } from './compras-sugeridas.service.js';
import type { OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const todo = () => true;

function armar(
  opciones: {
    deProveedor?: boolean;
    negociadoConIva?: boolean;
    tarifas?: Map<number, { precio: string; iva: string }>;
    almacen?: (id: number | null) => Promise<{ idAlmacen: number | null; etiqueta: string | null }>;
  } = {},
) {
  const precios = new Map([
    [101, { precio: '1000.50', iva: '19' }],
    [102, { precio: '0', iva: '5.5' }],
  ]);
  const sugeridas = {
    preciosParaOrden: vi.fn().mockResolvedValue({
      precios,
      deProveedor: opciones.deProveedor ?? false,
      negociadoConIva: opciones.negociadoConIva ?? false,
    }),
    almacenDeOrden: vi.fn(
      async (_a: unknown, _t: unknown, id: number | null) =>
        (await opciones.almacen?.(id)) ?? { idAlmacen: id, etiqueta: id ? `Sede ${id}` : null },
    ),
  };
  const repositorio = {
    tarifasProveedor: vi.fn().mockResolvedValue(opciones.tarifas ?? new Map()),
    nombreProveedor: vi.fn().mockResolvedValue('Proveedor SA'),
    registrarHistorial: vi.fn().mockResolvedValue(undefined),
  };
  let n = 0;
  const edicion = {
    crear: vi.fn(
      async (
        _a: unknown,
        _e: unknown,
        _t: unknown,
        despues?: (tx: unknown, o: { id: number; ref: string }) => Promise<void>,
      ) => {
        n++;
        const orden = { id: 500 + n, ref: `(PROV50${n})` };
        await despues?.('tx', orden);
        return { ...orden, estado: 'borrador' };
      },
    ),
  };
  const servicio = new ComprasSugeridasOrdenesService(
    sugeridas as unknown as ComprasSugeridasService,
    repositorio as unknown as ComprasSugeridasRepositorio,
    edicion as unknown as OrdenesCompraEdicionService,
    { ahora: () => new Date(2026, 11, 8, 13, 24, 8) } as never,
  );
  return { servicio, sugeridas, repositorio, edicion };
}

const entrada = (ordenes: unknown[]) => ({ idProveedor: 12, periodo: '15d', ordenes });

describe('ComprasSugeridasOrdenesService', () => {
  it('exige permiso de crear órdenes (integros no lo verificaba)', async () => {
    const { servicio, edicion } = armar();
    const sinPermiso = (p: string) => p !== 'fournisseur.commande.creer';
    await expect(
      servicio.crearOrdenes(
        USUARIO,
        entrada([{ idAlmacen: 3, lineas: [{ idProducto: 101, cantidad: '2' }] }]),
        sinPermiso,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(edicion.crear).not.toHaveBeenCalled();
  });

  it('valida la entrada: cantidades decimales exactas y mayores que cero', async () => {
    const { servicio } = armar();
    await expect(
      servicio.crearOrdenes(
        USUARIO,
        entrada([{ idAlmacen: 3, lineas: [{ idProducto: 101, cantidad: '0' }] }]),
        todo,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      servicio.crearOrdenes(
        USUARIO,
        entrada([{ idAlmacen: 3, lineas: [{ idProducto: 101, cantidad: 2 }] }]),
        todo,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(servicio.crearOrdenes(USUARIO, entrada([]), todo)).rejects.toMatchObject({
      response: { error: 'No hay productos para pedir' },
    });
  });

  it('rechaza productos que no salen en compras sugeridas', async () => {
    const { servicio, edicion } = armar();
    await expect(
      servicio.crearOrdenes(
        USUARIO,
        entrada([{ idAlmacen: 3, lineas: [{ idProducto: 999, cantidad: '1' }] }]),
        todo,
      ),
    ).rejects.toMatchObject({
      response: { error: 'Productos que no están en compras sugeridas: 999.' },
    });
    expect(edicion.crear).not.toHaveBeenCalled();
  });

  it('una orden por almacén, con precio de la fuente, IVA sin truncar y cantidades decimales', async () => {
    const { servicio, edicion, repositorio } = armar();
    const r = await servicio.crearOrdenes(
      USUARIO,
      entrada([
        { idAlmacen: 3, lineas: [{ idProducto: 101, cantidad: '2.5' }] },
        { idAlmacen: 4, lineas: [{ idProducto: 102, cantidad: '1' }] },
      ]),
      todo,
    );
    expect(edicion.crear).toHaveBeenCalledTimes(2);
    expect(edicion.crear.mock.calls[0][1]).toEqual({
      idProveedor: 12,
      idAlmacen: 3,
      lineas: [{ idProducto: 101, cantidad: '2.5', precio: '1000.5', descuento: '0', iva: '19' }],
    });
    // Corrige integros: (int) dejaba el 5,5 % en 5 %.
    expect(edicion.crear.mock.calls[1][1]).toMatchObject({
      lineas: [{ idProducto: 102, precio: '0', iva: '5.5' }],
    });
    expect(r.ordenes).toEqual([
      {
        idAlmacen: 3,
        almacen: 'Sede 3',
        productos: 1,
        sinPrecio: 0,
        id: 501,
        ref: '(PROV501)',
        error: null,
      },
      {
        idAlmacen: 4,
        almacen: 'Sede 4',
        productos: 1,
        sinPrecio: 1,
        id: 502,
        ref: '(PROV502)',
        error: null,
      },
    ]);
    // El historial queda en la transacción de la orden (integros lo insertaba después del commit).
    expect(repositorio.registrarHistorial).toHaveBeenCalledWith('tx', {
      idUsuario: 7,
      idProveedor: 12,
      proveedor: 'Proveedor SA',
      idOrden: 501,
      ref: '(PROV501)',
      idAlmacen: 3,
      almacen: 'Sede 3',
      periodo: '15d',
      productos: 1,
      entidad: 1,
      ahora: '2026-12-08 13:24:08',
    });
  });

  it('precio negociado (con o sin IVA según la constante) y tarifa del proveedor elegido', async () => {
    const { servicio, edicion } = armar({
      deProveedor: true,
      negociadoConIva: true,
      tarifas: new Map([[102, { precio: '850', iva: '19' }]]),
    });
    await servicio.crearOrdenes(
      USUARIO,
      entrada([
        {
          idAlmacen: null,
          lineas: [
            { idProducto: 101, cantidad: '3', precioNegociado: '1190' },
            { idProducto: 102, cantidad: '1', precioNegociado: null },
          ],
        },
      ]),
      todo,
    );
    expect(edicion.crear.mock.calls[0][1]).toEqual({
      idProveedor: 12,
      idAlmacen: null,
      lineas: [
        {
          idProducto: 101,
          cantidad: '3',
          precio: '1190',
          precioIncluyeIva: true,
          descuento: '0',
          iva: '19',
        },
        { idProducto: 102, cantidad: '1', precio: '850', descuento: '0', iva: '19' },
      ],
    });
  });

  it('una orden que falla no detiene las demás; un error interno no se muestra', async () => {
    const { servicio, edicion } = armar({
      almacen: async (id) => {
        if (id === 3)
          throw new BadRequestException({ error: 'Elige el almacén de cada orden de compra.' });
        return { idAlmacen: id, etiqueta: 'Otra' };
      },
    });
    edicion.crear.mockImplementationOnce(() => {
      throw new Error('falló la base');
    });
    const r = await servicio.crearOrdenes(
      USUARIO,
      entrada([
        { idAlmacen: 3, lineas: [{ idProducto: 101, cantidad: '1' }] },
        { idAlmacen: 4, lineas: [{ idProducto: 101, cantidad: '1' }] },
        { idAlmacen: 5, lineas: [{ idProducto: 101, cantidad: '1' }] },
      ]),
      todo,
    );
    expect(r.ordenes.map((o) => [o.idAlmacen, o.id, o.error])).toEqual([
      [3, null, 'Elige el almacén de cada orden de compra.'],
      [4, null, 'No se pudo crear por un error interno.'],
      [5, 501, null],
    ]);
  });

  it('un 409 del almacén (sin sede) se informa en la orden', async () => {
    const { servicio } = armar({
      almacen: () => Promise.reject(new ConflictException({ error: 'Sin sede.' })),
    });
    const r = await servicio.crearOrdenes(
      USUARIO,
      entrada([{ idAlmacen: null, lineas: [{ idProducto: 101, cantidad: '1' }] }]),
      todo,
    );
    expect(r.ordenes[0].error).toBe('Sin sede.');
  });
});
