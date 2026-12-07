import { describe, expect, it, vi } from 'vitest';
import {
  ciiusEmpresa,
  condicionExtra,
  constantesDe,
  FacturaDesdePresupuestoService,
  textoEventoFactura,
} from './factura-desde-presupuesto.service.js';

describe('condicionExtra (dol_eval de enabled)', () => {
  const cfg = new Map([
    ['MAIN_MODULE_PRECIOS', '1'],
    ['PRECIOS_VENTA_POR_ALMACEN', '0'],
    ['FLETES', '1'],
  ]);
  const nadie = () => false;
  it.each([
    ['', true],
    ['1', true],
    ['0', false],
    ['isModEnabled("precios")', true],
    ['isModEnabled("stock")', false],
    ['getDolGlobalInt("FLETES") == 1', true],
    ['getDolGlobalInt("FLETES") != 1', false],
    [
      'isModEnabled("precios") && getDolGlobalInt("PRECIOS_VENTA_POR_ALMACEN") && $user->hasRight("integros", "almacenes", "cualquiera")',
      false,
    ],
    ['!isModEnabled("stock") || 0', true],
    ['($conf->global->X)', false],
    ['system("x")', false],
  ])('%s → %s', (expr, esperado) => expect(condicionExtra(expr, cfg, nadie)).toBe(esperado));

  it('$user->hasRight pregunta el permiso con puntos', () => {
    const tiene = vi.fn((p: string) => p === 'integros.almacenes.cualquiera');
    expect(
      condicionExtra('$user->hasRight("integros", "almacenes", "cualquiera")', cfg, tiene),
    ).toBe(true);
  });

  it('las constantes que nombra', () => {
    expect(
      constantesDe([
        'isModEnabled("precios") && getDolGlobalInt("PRECIOS_VENTA_POR_ALMACEN")',
        '1',
      ]),
    ).toEqual(['PRECIOS_VENTA_POR_ALMACEN', 'MAIN_MODULE_PRECIOS']);
  });
});

describe('ciiusEmpresa (getCiiuOpcionesEmpresa)', () => {
  it('el principal primero, sin repetir ni -1', () => {
    expect(
      ciiusEmpresa(
        new Map([
          ['MAIN_INFO_APE', '1011'],
          ['INTEGROS_CIIU_EMPRESA', '1011, 47111,-1,'],
        ]),
      ).map((c) => c.codigo),
    ).toEqual(['1011', '47111']);
  });
  it('sin ninguno, vacío', () => expect(ciiusEmpresa(new Map())).toEqual([]));
});

describe('textoEventoFactura', () => {
  it('factura nueva: «creada (Factura)» y el detalle con la ref. del cliente', () => {
    const r = textoEventoFactura({ ref: '(PROV9)', refCliente: 'OC-1' }, [
      { campo: 'ref', etiqueta: 'Referencia', antes: '', despues: '(PROV9)' },
    ]);
    expect(r.etiqueta).toBe('Factura (PROV9) creada (Factura)');
    expect(r.nota).toBe('Factura (PROV9) - OC-1\nPestaña: Factura\nReferencia: (vacío) -> (PROV9)');
  });
});

// ── Servicio con dobles ──────────────────────────────────────────────────────────────────────
const linea = (id: number, precio = '1000') => ({
  id,
  idProducto: 5,
  etiqueta: null,
  descripcion: 'Uno',
  codigoIva: '',
  iva: '19',
  localtax1: '0',
  localtax2: '0',
  cantidad: '2',
  descuento: '0',
  idDescuentoCliente: null,
  precio,
  tipo: 0,
  inicio: null,
  fin: null,
  infoBits: 0,
  precioCompra: '0',
  idPrecioProveedor: null,
  codigoEspecial: 0,
  rang: id,
  unidad: null,
});

function armar(o: { estado?: number; cfg?: Record<string, string>; lineas?: unknown[] } = {}) {
  const repo = {
    opciones: vi.fn(() =>
      Promise.resolve({
        condiciones: [{ id: 2, etiqueta: '30 días' }],
        cuentas: [{ id: 3, etiqueta: 'Efectivo' }],
        contactos: [{ id: 7, etiqueta: 'Ana' }],
        cuentaCliente: null,
        condicionCliente: null,
      }),
    ),
    definicionesExtras: vi.fn(() =>
      Promise.resolve({ cabecera: [], linea: [], listas: new Map<string, string>() }),
    ),
    plazo: vi.fn(() => Promise.resolve({ tipo: 0, dias: 30, desplazamiento: 0 })),
    crearCabecera: vi.fn(() => Promise.resolve(40)),
    vincular: vi.fn(() => Promise.resolve()),
    crearExtras: vi.fn(() => Promise.resolve()),
    crearLinea: vi.fn(() => Promise.resolve(1)),
    cerrarCabecera: vi.fn(() => Promise.resolve('(PROV40)')),
    datosFoto: vi.fn(() => Promise.resolve(null)),
    registrarEvento: vi.fn(() => Promise.resolve(0)),
    registrarAuditoria: vi.fn(() => Promise.resolve()),
  };
  const edicion = {
    bloquear: () => Promise.resolve({ id: 9, ref: 'PR1', estado: o.estado ?? 2, idTercero: 4 }),
    origenPedido: () =>
      Promise.resolve({
        id: 9,
        ref: 'PR1',
        idTercero: 4,
        idProyecto: null,
        refCliente: null,
        cuenta: null,
        condicionPago: 2,
        extras: {},
        lineas: o.lineas ?? [linea(11), linea(12)],
      }),
  };
  const cfg = new Map(Object.entries({ MAIN_MONNAIE: 'COP', ...o.cfg }));
  const servicio = new FacturaDesdePresupuestoService(
    repo as never,
    edicion as never,
    { ficha: () => Promise.resolve({}) } as never,
    { ejecutar: (f: (tx: unknown) => unknown) => f({}) } as never,
    { valores: () => Promise.resolve(cfg) } as never,
    { ahora: () => new Date(2026, 11, 7, 10, 0, 0) },
  );
  return { servicio, repo };
}
const actor = { id: 1, login: 'a', nombre: 'A', admin: false, entity: 1 } as never;
const todo = () => true;
const base = { fecha: '2026-12-07', condicionPago: 2 };

describe('FacturaDesdePresupuestoService.crear', () => {
  it('crea la factura con las líneas elegidas y la ref provisional', async () => {
    const { servicio, repo } = armar();
    const r = await servicio.crear(actor, 9, { ...base, lineas: [12], cuenta: 3 }, todo);
    expect(r).toEqual({ id: 40, ref: '(PROV40)' });
    expect(repo.crearLinea).toHaveBeenCalledTimes(1);
    expect(repo.crearCabecera).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ vencimiento: '2027-01-06', cuenta: 3, condicionPago: 2 }),
    );
    expect(repo.crearExtras).toHaveBeenCalledWith(
      expect.anything(),
      40,
      expect.objectContaining({ metodoPago: '[{"idMetodo":3,"valor":0}]' }),
    );
  });

  it('Corrige integros: sin líneas elegidas no crea una factura vacía', async () => {
    const { servicio, repo } = armar();
    await expect(servicio.crear(actor, 9, { ...base, lineas: [] }, todo)).rejects.toMatchObject({
      status: 400,
    });
    expect(repo.crearCabecera).not.toHaveBeenCalled();
  });

  it('Corrige integros: el contacto tiene que ser del cliente', async () => {
    const { servicio, repo } = armar();
    await expect(servicio.crear(actor, 9, { ...base, contacto: 99 }, todo)).rejects.toMatchObject({
      status: 400,
    });
    expect(repo.crearCabecera).not.toHaveBeenCalled();
  });

  it('solo firmado', async () => {
    const { servicio } = armar({ estado: 1 });
    await expect(servicio.crear(actor, 9, base, todo)).rejects.toMatchObject({ status: 409 });
  });

  it('fecha futura: el mismo error que la ficha', async () => {
    const { servicio } = armar();
    await expect(
      servicio.crear(actor, 9, { ...base, fecha: '2026-12-08' }, todo),
    ).rejects.toMatchObject({ response: { error: 'Error, la fecha no puede ser futura' } });
  });

  it('con precio de venta por almacén, a Dolibarr', async () => {
    const { servicio } = armar({
      cfg: { MAIN_MODULE_PRECIOS: '1', PRECIOS_VENTA_POR_ALMACEN: '1' },
    });
    await expect(servicio.crear(actor, 9, base, todo)).rejects.toMatchObject({ status: 409 });
  });

  it('sin «Crear facturas», prohibido', async () => {
    const { servicio } = armar();
    await expect(servicio.crear(actor, 9, base, () => false)).rejects.toMatchObject({
      status: 403,
    });
  });
});
