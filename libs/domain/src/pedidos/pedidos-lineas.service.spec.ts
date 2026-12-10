import { describe, expect, it, vi } from 'vitest';
import { Decimal } from '@erp/shared';
import { descuentoDeMontoPedido, PedidosLineasService } from './pedidos-lineas.service.js';

/** Texto `{ error }` de la excepción HTTP. */
const errorDe = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { getResponse: () => { error: string } }) => e.getResponse().error,
  );

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const vendedor = { ...admin, id: 7, admin: false };

const producto = {
  id: 33,
  ref: 'P33',
  tipo: 0,
  seVende: true,
  descripcion: 'Producto',
  precio: '10000',
  precioConIva: '11900',
  base: 'HT' as const,
  precioMinimo: '9000',
  precioMinimoConIva: '10710',
  iva: '19',
  unidad: null,
  codigoAduanero: null,
  pais: null,
  stock: '20',
};

const lineaDescuentoPesos = {
  id: 50,
  idProducto: 33,
  tipo: 0,
  descripcion: 'Producto',
  cantidad: '2',
  iva: '19',
  descuento: '5',
  precioSinIva: '10000',
  unidad: null,
  tipoDescuento: 1,
  montoDescuento: '1000',
};

function servicio(
  o: {
    estado?: number;
    facturas?: number;
    prod?: Partial<typeof producto> | null;
    constantes?: Record<string, string>;
    preorden?: string | null;
  } = {},
) {
  const repositorio = {
    extrasDeLinea: vi.fn().mockResolvedValue(new Set(['tipo_descuento', 'monto_descuento'])),
    lineas: vi.fn().mockResolvedValue([lineaDescuentoPesos]),
    producto: vi.fn().mockResolvedValue(o.prod === null ? null : { ...producto, ...o.prod }),
    insertarLinea: vi.fn().mockResolvedValue(77),
    actualizarLinea: vi.fn(),
    guardarDescuento: vi.fn(),
    guardarTotales: vi.fn(),
    cantidadPreorden: vi.fn().mockResolvedValue(o.preorden ?? null),
    borrarLinea: vi.fn().mockResolvedValue(true),
    renumerarLineas: vi.fn(),
    moneda: vi.fn().mockResolvedValue('COP'),
    buscarProductos: vi.fn().mockResolvedValue([]),
  };
  const edicion = {
    exigirVisible: vi.fn(),
    bloquearEnTx: vi.fn().mockResolvedValue({
      id: 5,
      ref: '(PROV5)',
      refCliente: null,
      estado: o.estado ?? 0,
      facturado: false,
      idTercero: 2,
      totalConIva: '0',
    }),
    facturasVinculadasEnTx: vi.fn().mockResolvedValue(o.facturas ?? 0),
    fotoEnTx: vi.fn().mockResolvedValue(new Map()),
    auditarEnTx: vi.fn(),
  };
  const constantes = o.constantes ?? { MAIN_MONNAIE: 'COP', MAIN_MODULE_STOCK: '1' };
  const s = new PedidosLineasService(
    repositorio as never,
    edicion as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
    {
      valores: (nombres: string[]) =>
        Promise.resolve(
          new Map(nombres.filter((n) => n in constantes).map((n) => [n, constantes[n]])),
        ),
    } as never,
    { ahora: () => new Date('2026-12-10T10:00:00') },
  );
  return { s, repositorio, edicion };
}

const puede = () => true;

describe('descuento en pesos', () => {
  it('lo convierte a % con 10 decimales, como price2num', () => {
    expect(descuentoDeMontoPedido('1000', Decimal.desdeTexto('8571.42857143'), '2')).toBe(
      '5.8333333333',
    );
    expect(descuentoDeMontoPedido('500', Decimal.desdeTexto('10000'), '5')).toBe('1');
    expect(descuentoDeMontoPedido('500', Decimal.CERO, '5')).toBe('0');
  });
});

describe('agregar una línea', () => {
  it('guarda el % del descuento en pesos y su tipo, y actualiza totales y auditoría', async () => {
    const { s, repositorio, edicion } = servicio();
    const r = await s.agregarLinea(
      admin,
      5,
      { idProducto: 33, cantidad: '2', descuentoMonto: '1000' },
      puede,
    );
    expect(r).toEqual({ idLinea: 77 });
    expect(repositorio.insertarLinea.mock.calls[0][2]).toMatchObject({
      descuento: '5',
      precioSinIva: '10000',
      totalSinIva: '19000',
      codigoEspecial: 0,
    });
    expect(repositorio.guardarDescuento).toHaveBeenCalledWith({}, 77, expect.any(Set), {
      porcentaje: '5',
      tipo: 1,
      monto: '1000',
    });
    expect(repositorio.guardarTotales).toHaveBeenCalled();
    expect(edicion.auditarEnTx).toHaveBeenCalled();
  });

  it('rechaza más cantidad que el stock, con el texto de integros', async () => {
    const { s } = servicio();
    expect(await errorDe(s.agregarLinea(admin, 5, { idProducto: 33, cantidad: '25' }, puede))).toBe(
      'El stock no es suficiente para el producto P33. (Disponible: 20, Cantidad pedida: 25)',
    );
  });

  it('Corrige integros: el precio mínimo tiene en cuenta el descuento', async () => {
    const { s, repositorio } = servicio();
    const error = await errorDe(
      s.agregarLinea(admin, 5, { idProducto: 33, cantidad: '1', descuento: '20' }, puede),
    );
    expect(error).toContain('no puede ser inferior al mínimo');
    expect(repositorio.insertarLinea).not.toHaveBeenCalled();
  });

  it('solo productos en venta', async () => {
    const { s } = servicio({ prod: { seVende: false } });
    expect(await errorDe(s.agregarLinea(admin, 5, { idProducto: 33, cantidad: '1' }, puede))).toBe(
      'P33 no está en venta.',
    );
  });

  it('solo en borrador y sin facturas', async () => {
    expect(
      await errorDe(
        servicio({ estado: 1 }).s.agregarLinea(admin, 5, { idProducto: 33, cantidad: '1' }, puede),
      ),
    ).toContain('no está en borrador');
    expect(
      await errorDe(
        servicio({ facturas: 1 }).s.agregarLinea(
          admin,
          5,
          { idProducto: 33, cantidad: '1' },
          puede,
        ),
      ),
    ).toContain('tiene facturas vinculadas');
  });

  it('pide el permiso de crear pedidos', async () => {
    const { s } = servicio();
    expect(
      await errorDe(s.agregarLinea(vendedor, 5, { idProducto: 33, cantidad: '1' }, () => false)),
    ).toBe('No tiene permiso para modificar pedidos.');
  });
});

describe('cambiar una línea', () => {
  it('conserva el descuento en pesos y lo vuelve a convertir con la cantidad nueva', async () => {
    const { s, repositorio } = servicio();
    await s.editarLinea(admin, 5, 50, { cantidad: '4' }, puede);
    expect(repositorio.guardarDescuento.mock.calls[0][3]).toEqual({
      porcentaje: '2.5',
      tipo: 1,
      monto: '1000',
    });
    expect(repositorio.actualizarLinea.mock.calls[0][3]).toMatchObject({
      cantidad: '4',
      descuento: '2.5',
      codigoEspecial: 0,
    });
  });

  it('Corrige integros: con precio con IVA no pierde el descuento en pesos', async () => {
    const { s, repositorio } = servicio();
    await s.editarLinea(admin, 5, 50, { precio: '11900', precioIncluyeIva: true }, puede);
    expect(repositorio.guardarDescuento.mock.calls[0][3].porcentaje).toBe('5');
  });

  it('no deja pasar la cantidad de la preorden', async () => {
    const { s } = servicio({ preorden: '3' });
    expect(await errorDe(s.editarLinea(admin, 5, 50, { cantidad: '4' }, puede))).toBe(
      'No se puede modificar la cantidad porque esta línea proviene de pre-orden(es): la cantidad máxima permitida es 3.',
    );
  });

  it('cantidad 0 deja la línea como opción', async () => {
    const { s, repositorio } = servicio();
    await s.editarLinea(admin, 5, 50, { cantidad: '0' }, puede);
    expect(repositorio.actualizarLinea.mock.calls[0][3].codigoEspecial).toBe(3);
  });

  it('línea que no existe', async () => {
    const { s } = servicio();
    expect(await errorDe(s.editarLinea(admin, 5, 99, { cantidad: '1' }, puede))).toBe(
      'La línea no existe.',
    );
  });
});

describe('quitar una línea', () => {
  it('borra, renumera y recalcula', async () => {
    const { s, repositorio } = servicio();
    await s.borrarLinea(admin, 5, 50, puede);
    expect(repositorio.borrarLinea).toHaveBeenCalledWith({}, 5, 50);
    expect(repositorio.renumerarLineas).toHaveBeenCalled();
    expect(repositorio.guardarTotales).toHaveBeenCalled();
  });
});
