import { describe, expect, it, vi } from 'vitest';
import { agrupar, FacturaDesdePedidoService } from './factura-desde-pedido.service.js';

const linea = (id: number, o: Record<string, unknown> = {}) => ({
  id,
  idProducto: 5,
  refProducto: 'P5',
  etiqueta: null,
  descripcion: 'Producto',
  codigoIva: '',
  iva: '19',
  localtax1: '0',
  localtax2: '0',
  cantidad: '2',
  descuento: '0',
  precio: '1000.00000000',
  tipo: 0,
  inicio: null,
  fin: null,
  infoBits: 0,
  precioCompra: '0',
  idPrecioProveedor: null,
  codigoEspecial: 0,
  unidad: null,
  facturada: false,
  tipoDescuento: '0',
  montoDescuento: '0',
  ...o,
});

describe('agrupar (confirmProducts.php)', () => {
  it('suma las del mismo producto y precio', () => {
    const r = agrupar([linea(1), linea(2, { cantidad: '1.5' }), linea(3, { idProducto: 6 })]);
    expect(r.map((g) => [g.linea.id, g.cantidad.toString()])).toEqual([
      [1, '3.5'],
      [3, '2'],
    ]);
  });

  it('Corrige integros: no junta las de distinto descuento ni las líneas libres', () => {
    const r = agrupar([
      linea(1),
      linea(2, { descuento: '5' }),
      linea(3, { idProducto: null }),
      linea(4, { idProducto: null }),
    ]);
    expect(r.map((g) => g.linea.id)).toEqual([1, 2, 3, 4]);
  });
});

function armar(o: { lineas?: ReturnType<typeof linea>[]; contacto?: number | null } = {}) {
  const repo = {
    opciones: vi.fn(() =>
      Promise.resolve({
        condiciones: [{ id: 2, etiqueta: '30 días' }],
        cuentas: [],
        contactos: [{ id: 7, etiqueta: 'Ana' }],
        cuentaCliente: null,
        condicionCliente: null,
      }),
    ),
    modoPago: vi.fn(() => Promise.resolve('Transferencia')),
    definicionesExtras: vi.fn(() =>
      Promise.resolve({ cabecera: [], linea: [], listas: new Map<string, string>() }),
    ),
    plazo: vi.fn(() => Promise.resolve({ tipo: 0, dias: 30, desplazamiento: 0 })),
    crearCabecera: vi.fn(() => Promise.resolve(40)),
    crearExtras: vi.fn(() => Promise.resolve()),
    crearLinea: vi.fn(() => Promise.resolve(1)),
    crearExtrasLinea: vi.fn(() => Promise.resolve()),
    cerrarCabecera: vi.fn(() => Promise.resolve('(PROV40)')),
    agregarContactoFacturacion: vi.fn(() => Promise.resolve()),
    datosFoto: vi.fn(() => Promise.resolve(null)),
    registrarEvento: vi.fn(() => Promise.resolve(0)),
    registrarAuditoria: vi.fn(() => Promise.resolve()),
  };
  const pedidos = {
    exigirVisible: vi.fn(() => Promise.resolve()),
    paraFacturar: vi.fn(() =>
      Promise.resolve({
        id: 9,
        ref: 'SO1',
        refCliente: null,
        idTercero: 4,
        cliente: 'Cliente',
        condicionPago: 2,
        modoPago: 3,
        moneda: null,
        contacto: o.contacto === undefined ? 7 : o.contacto,
        lineas: o.lineas ?? [
          linea(11),
          linea(12, { facturada: true }),
          linea(13, { idProducto: 6 }),
        ],
        antes: new Map(),
      }),
    ),
    registrarFactura: vi.fn(() => Promise.resolve()),
  };
  const servicio = new FacturaDesdePedidoService(
    repo as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
    { valores: () => Promise.resolve(new Map([['MAIN_MONNAIE', 'COP']])) } as never,
    { ahora: () => new Date(2026, 11, 10, 10, 0, 0) },
  );
  return { servicio, repo, pedidos };
}
const actor = { id: 1, login: 'a', nombre: 'A', admin: false, entity: 1 } as never;
const todo = () => true;

describe('FacturaDesdePedidoService.crear', () => {
  it('sin líneas elegidas factura todas las pendientes y marca el pedido', async () => {
    const { servicio, repo, pedidos } = armar();
    const r = await servicio.crear(actor, 9, { fecha: '2026-12-10' }, todo, pedidos);
    expect(r).toEqual({ id: 40, ref: '(PROV40)' });
    expect(repo.crearLinea).toHaveBeenCalledTimes(2);
    expect(repo.crearCabecera).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ condicionPago: 2, modoPago: 3, modeloPdf: null, subtipo: null }),
    );
    expect(repo.crearExtras).toHaveBeenCalledWith(expect.anything(), 40, {
      tipo_fac: '1',
      contacto: '7',
    });
    expect(repo.agregarContactoFacturacion).toHaveBeenCalledWith(
      expect.anything(),
      40,
      7,
      expect.any(String),
    );
    expect(pedidos.registrarFactura).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      expect.objectContaining({ id: 9 }),
      40,
      [11, 13],
      expect.any(String),
    );
  });

  it('Corrige integros: no vuelve a facturar una línea ya facturada', async () => {
    const { servicio, repo, pedidos } = armar();
    await expect(
      servicio.crear(actor, 9, { fecha: '2026-12-10', lineas: [12] }, todo, pedidos as never),
    ).rejects.toMatchObject({ status: 409 });
    expect(repo.crearCabecera).not.toHaveBeenCalled();
  });

  it('una línea que no es del pedido', async () => {
    const { servicio, pedidos } = armar();
    await expect(
      servicio.crear(actor, 9, { fecha: '2026-12-10', lineas: [99] }, todo, pedidos as never),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('sin líneas pendientes no crea una factura vacía', async () => {
    const { servicio, repo, pedidos } = armar({ lineas: [linea(11, { facturada: true })] });
    await expect(
      servicio.crear(actor, 9, { fecha: '2026-12-10' }, todo, pedidos as never),
    ).rejects.toMatchObject({ status: 400 });
    expect(repo.crearCabecera).not.toHaveBeenCalled();
  });

  it('fecha futura: el mismo error que la ficha', async () => {
    const { servicio, pedidos } = armar();
    await expect(
      servicio.crear(actor, 9, { fecha: '2026-12-11' }, todo, pedidos as never),
    ).rejects.toMatchObject({ response: { error: 'Error, la fecha no puede ser futura' } });
  });

  it('sin «Crear facturas», prohibido', async () => {
    const { servicio, pedidos } = armar();
    await expect(
      servicio.crear(actor, 9, { fecha: '2026-12-10' }, () => false, pedidos as never),
    ).rejects.toMatchObject({ status: 403 });
  });
});
