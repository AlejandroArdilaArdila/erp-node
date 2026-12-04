import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { OrdenBloqueada } from './ordenes-compra-edicion.repositorio.js';
import type { LineaPorRecibir } from './ordenes-compra-recepcion.repositorio.js';
import { OrdenesCompraRecepcionService } from './ordenes-compra-recepcion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const TODOS = () => true;
const BASE: Record<string, string> = {
  MAIN_MODULE_AGENDA: '1',
  MAIN_MODULE_STOCK: '1',
  MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_SUBMIT: '1',
  MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_RECEIVE: '1',
  MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_MODIFY: '1',
  STOCK_DISALLOW_NEGATIVE_TRANSFER: '1',
};
const linea = (l: Partial<LineaPorRecibir> = {}): LineaPorRecibir => ({
  id: 10,
  idProducto: 40,
  ref: 'P40',
  tipo: 0,
  cantidad: '10',
  recibido: '0',
  precio: '1000',
  descuento: '10',
  porLotes: false,
  idAlmacenProducto: null,
  ...l,
});

function crear(
  orden: Partial<OrdenBloqueada> = {},
  o: {
    constantes?: Record<string, string>;
    lineas?: LineaPorRecibir[];
    recibido?: Map<number, string>;
    existencia?: number;
  } = {},
) {
  const bloqueada: OrdenBloqueada = {
    id: 1,
    ref: 'PO1',
    estado: 3,
    idTercero: 136,
    totalSinIva: '1000',
    idAprobo: 7,
    idAprobo2: null,
    ...orden,
  };
  const constantes = { ...BASE, ...o.constantes };
  const repositorio = {
    metodosPedido: vi.fn().mockResolvedValue([{ id: 4, codigo: 'OrderByPhone', nombre: 'Tél' }]),
    metodoPedido: vi.fn().mockResolvedValue('OrderByPhone'),
    notaPrivada: vi.fn().mockResolvedValue('Nota'),
    pedir: vi.fn().mockResolvedValue(true),
    cambiarEstado: vi.fn().mockResolvedValue(true),
    reabrir: vi.fn().mockResolvedValue(true),
    fechaRecepcion: vi.fn(),
    clasificarFacturada: vi.fn().mockResolvedValue(true),
    facturada: vi.fn().mockResolvedValue(false),
    facturasVinculadas: vi.fn().mockResolvedValue(0),
    lineasPorRecibir: vi.fn().mockResolvedValue(o.lineas ?? [linea()]),
    recibidoPorProducto: vi.fn().mockResolvedValue(o.recibido ?? new Map()),
    insertarDespacho: vi.fn().mockResolvedValue(99),
    despacho: vi.fn().mockResolvedValue({
      id: 99,
      idLinea: 10,
      idProducto: 40,
      cantidad: '4',
      idAlmacen: 3,
      idRecepcion: null,
      comentario: null,
    }),
    borrarDespacho: vi.fn().mockResolvedValue(true),
  };
  const edicion = {
    bloquear: vi.fn().mockResolvedValue(bloqueada),
    almacenDe: vi.fn().mockResolvedValue(3),
    registrarEvento: vi.fn(),
  };
  const consulta = { ficha: vi.fn().mockResolvedValue({ id: 1 }) };
  const transacciones = { ejecutar: (f: (tx: unknown) => unknown) => f({}) };
  const config = {
    valores: vi.fn(
      async (claves: string[]) =>
        new Map(claves.filter((k) => k in constantes).map((k) => [k, constantes[k]])),
    ),
  };
  const alcances = {
    alcance: vi.fn().mockResolvedValue({ entidad: 1, comercial: null, almacenes: null }),
  };
  const almacenes = {
    jerarquia: vi.fn().mockResolvedValue([
      { id: 2, nombre: 'Principal', hijos: [{ id: 3, nombre: 'Bodega' }] },
      { id: 5, nombre: 'Otra', hijos: [] },
    ]),
  };
  const movimientos = {
    bloquearProducto: vi.fn(),
    existencia: vi.fn().mockResolvedValue(o.existencia ?? 100),
    registrar: vi.fn(),
    tieneMovimientos: vi.fn().mockResolvedValue(true),
  };
  const reloj = { ahora: () => new Date(2026, 11, 4, 10, 30, 0) };
  const servicio = new OrdenesCompraRecepcionService(
    repositorio,
    edicion as never,
    consulta as never,
    transacciones as never,
    config as never,
    alcances as never,
    almacenes as never,
    movimientos as never,
    reloj,
  );
  return { servicio, repositorio, edicion, movimientos };
}

describe('OrdenesCompraRecepcionService', () => {
  describe('pedir', () => {
    it('pasa la aprobada a pedida y guarda el comentario (integros lo perdía con GETPOSTINT)', async () => {
      const { servicio, repositorio, edicion } = crear({ estado: 2 });
      const r = await servicio.pedir(
        USUARIO,
        1,
        { fecha: '2026-12-03', idMetodo: 4, comentario: 'Con Juan' },
        TODOS,
      );
      expect(r.estado).toBe('pedida');
      expect(repositorio.pedir).toHaveBeenCalledWith(expect.anything(), 1, {
        fecha: '2026-12-03 00:00:00',
        metodo: 4,
        notaPrivada: 'Nota\nComentario: Con Juan',
      });
      expect(edicion.registrarEvento).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          codigo: 'AC_ORDER_SUPPLIER_SUBMIT',
          etiqueta: 'Orden de compra PO1 enviada (Teléfono)',
        }),
      );
    });

    it('exige el método salvo SUPPLIER_ORDER_MODE_OPTIONAL', async () => {
      await expect(
        crear({ estado: 2 }).servicio.pedir(USUARIO, 1, {}, TODOS),
      ).rejects.toMatchObject(error(/método/));
      const { servicio } = crear(
        { estado: 2 },
        { constantes: { SUPPLIER_ORDER_MODE_OPTIONAL: '1' } },
      );
      await expect(servicio.pedir(USUARIO, 1, {}, TODOS)).resolves.toMatchObject({
        estado: 'pedida',
      });
    });

    it('solo una aprobada, con el permiso commander', async () => {
      await expect(
        crear({ estado: 1 }).servicio.pedir(USUARIO, 1, { idMetodo: 4 }, TODOS),
      ).rejects.toMatchObject(error(/Solo se pide una orden aprobada/));
      await expect(
        crear({ estado: 2 }).servicio.pedir(USUARIO, 1, { idMetodo: 4 }, () => false),
      ).rejects.toMatchObject(error(/permiso/));
    });
  });

  it('reabrir exige commander (integros no revisaba permisos)', async () => {
    await expect(
      crear({ estado: 5 }).servicio.reabrir(USUARIO, 1, () => false),
    ).rejects.toMatchObject(error(/permiso/));
    const { servicio, repositorio } = crear({ estado: 5 });
    await expect(servicio.reabrir(USUARIO, 1, TODOS)).resolves.toMatchObject({
      estado: 'recibida_parcial',
    });
    expect(repositorio.reabrir).toHaveBeenCalledWith(expect.anything(), 1, 5, 4);
    expect(repositorio.fechaRecepcion).toHaveBeenCalledWith(expect.anything(), 1, null);
  });

  describe('recibir', () => {
    const recibir = (s: OrdenesCompraRecepcionService, cantidad: string, extra = {}) =>
      s.recibir(USUARIO, 1, { lineas: [{ idLinea: 10, cantidad, idAlmacen: 3 }], ...extra }, TODOS);

    it('todo lo pedido y cerrar: recibida, con la fecha de recepción', async () => {
      const { servicio, repositorio, movimientos } = crear({}, { recibido: new Map([[40, '10']]) });
      await expect(recibir(servicio, '10')).resolves.toMatchObject({ estado: 'recibida' });
      expect(repositorio.insertarDespacho).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ idLinea: 10, idProducto: 40, cantidad: '10', estado: 1 }),
      );
      expect(repositorio.cambiarEstado).toHaveBeenCalledWith(expect.anything(), 1, 3, 5);
      expect(repositorio.fechaRecepcion).toHaveBeenCalledWith(
        expect.anything(),
        1,
        '2026-12-04 10:30:00',
      );
      // Sin STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER solo registra lo recibido.
      expect(movimientos.registrar).not.toHaveBeenCalled();
    });

    it('todo lo pedido sin cerrar: parcial', async () => {
      const { servicio } = crear({}, { recibido: new Map([[40, '10']]) });
      await expect(recibir(servicio, '10', { cerrar: false })).resolves.toMatchObject({
        estado: 'recibida_parcial',
      });
    });

    it('rechaza más de lo pendiente sin SUPPLIER_ORDER_MORE_THAN_WISHED', async () => {
      const { servicio } = crear({}, { lineas: [linea({ recibido: '8' })] });
      await expect(recibir(servicio, '3')).rejects.toMatchObject(error(/solo faltan 2/));
    });

    it('con SUPPLIER_ORDER_MORE_THAN_WISHED no cierra si un producto no llegó (Dolibarr sí)', async () => {
      const { servicio } = crear(
        {},
        {
          constantes: { SUPPLIER_ORDER_MORE_THAN_WISHED: '1' },
          lineas: [linea(), linea({ id: 11, idProducto: 41, ref: 'P41' })],
          recibido: new Map([[40, '12']]),
        },
      );
      await expect(recibir(servicio, '12')).resolves.toMatchObject({
        estado: 'recibida_parcial',
      });
    });

    it('solo en bodegas abiertas que no sean sucursal con hijos', async () => {
      const { servicio } = crear();
      await expect(
        servicio.recibir(
          USUARIO,
          1,
          { lineas: [{ idLinea: 10, cantidad: '1', idAlmacen: 2 }] },
          TODOS,
        ),
      ).rejects.toMatchObject(error(/bodega/));
    });

    it('mueve stock con STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER, al costo con descuento', async () => {
      const { servicio, movimientos } = crear(
        {},
        { constantes: { STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER: '1' } },
      );
      await recibir(servicio, '4');
      expect(movimientos.registrar).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          idProducto: 40,
          idAlmacen: 3,
          cantidad: 4,
          precio: 900,
          tipo: 3,
          origen: { tipo: 'order_supplier', id: 1 },
        }),
      );
    });

    it.each([
      'INTEGROS_STOCK_INCREASE_ON_ORDER',
      'INTEGROS_STOCK_INCREASE_ON_INVOICE',
      'STOCK_CALCULATE_ON_SUPPLIER_BILL',
    ])('no mueve stock si ya entra en otro paso (%s): no se cuenta dos veces', async (c) => {
      const { servicio, movimientos } = crear(
        {},
        { constantes: { STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER: '1', [c]: '1' } },
      );
      await recibir(servicio, '4');
      expect(movimientos.registrar).not.toHaveBeenCalled();
    });

    it('con el módulo Recepciones se recibe en Dolibarr', async () => {
      const { servicio } = crear({}, { constantes: { MAIN_MODULE_RECEPTION: '1' } });
      await expect(recibir(servicio, '1')).rejects.toMatchObject(error(/módulo Recepciones/));
    });
  });

  describe('deshacer una recepción', () => {
    it('recalcula el estado: sin nada recibido vuelve a pedida (Dolibarr la dejaba recibida)', async () => {
      const { servicio, repositorio } = crear({ estado: 5 }, { recibido: new Map() });
      await expect(servicio.deshacerRecepcion(USUARIO, 1, 99, TODOS)).resolves.toMatchObject({
        estado: 'pedida',
      });
      expect(repositorio.borrarDespacho).toHaveBeenCalledWith(expect.anything(), 99);
      expect(repositorio.cambiarEstado).toHaveBeenCalledWith(expect.anything(), 1, 5, 3);
    });

    it('con algo recibido, de recibida pasa a parcial', async () => {
      const { servicio } = crear({ estado: 5 }, { recibido: new Map([[40, '6']]) });
      await expect(servicio.deshacerRecepcion(USUARIO, 1, 99, TODOS)).resolves.toMatchObject({
        estado: 'recibida_parcial',
      });
    });

    it('devuelve el stock, salvo que ya no esté en la bodega (STOCK_DISALLOW_NEGATIVE_TRANSFER)', async () => {
      const stock = { STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER: '1' };
      const a = crear({ estado: 4 }, { constantes: stock, recibido: new Map([[40, '1']]) });
      await a.servicio.deshacerRecepcion(USUARIO, 1, 99, TODOS);
      expect(a.movimientos.registrar).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cantidad: -4, tipo: 2, codigo: null }),
      );
      const b = crear({ estado: 4 }, { constantes: stock, existencia: 3 });
      await expect(b.servicio.deshacerRecepcion(USUARIO, 1, 99, TODOS)).rejects.toMatchObject(
        error(/solo quedan 3/),
      );
      expect(b.repositorio.borrarDespacho).not.toHaveBeenCalled();
    });
  });

  it('clasificar recibido en otro estado falla sin dejar evento (Dolibarr lo registraba)', async () => {
    const { servicio, edicion } = crear({ estado: 5 });
    await expect(
      servicio.clasificarRecibido(USUARIO, 1, { tipo: 'total' }, TODOS),
    ).rejects.toMatchObject(error(/pedida/));
    expect(edicion.registrarEvento).not.toHaveBeenCalled();
  });

  it('clasificar "nunca llegó" la cierra como cancelada sin fecha de recepción', async () => {
    const { servicio, repositorio } = crear({ estado: 4 });
    await expect(
      servicio.clasificarRecibido(USUARIO, 1, { tipo: 'nunca' }, TODOS),
    ).resolves.toMatchObject({ estado: 'cancelada' });
    expect(repositorio.cambiarEstado).toHaveBeenCalledWith(expect.anything(), 1, 4, 7);
    expect(repositorio.fechaRecepcion).not.toHaveBeenCalled();
  });

  it('clasificar facturada una sola vez', async () => {
    const { servicio, repositorio } = crear({ estado: 5 });
    repositorio.facturada.mockResolvedValue(true);
    await expect(servicio.clasificarFacturada(USUARIO, 1, TODOS)).rejects.toMatchObject(
      error(/ya está facturada/),
    );
  });

  it('acciones según estado y permisos', async () => {
    const { servicio } = crear();
    const ficha = {
      estadoDolibarr: 3,
      facturada: false,
      facturas: [],
      lineas: [{ cantidad: '10', recibido: '4', servicio: false, idProducto: 40 }],
    };
    await expect(servicio.acciones(USUARIO, ficha, TODOS)).resolves.toMatchObject({
      pedir: false,
      reabrir: true,
      recibir: true,
      clasificarRecibido: true,
      clasificarFacturada: true,
    });
    const soloLectura = await servicio.acciones(USUARIO, ficha, () => false);
    expect(Object.values(soloLectura).some(Boolean)).toBe(false);
  });
});
