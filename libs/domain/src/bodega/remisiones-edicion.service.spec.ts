import type { UsuarioAutenticado } from '@erp/domain/auth';
import { calcularLineaRemision, RemisionesEdicionService } from './remisiones-edicion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...claves: string[]) =>
  (p: string) =>
    claves.some((c) => p === `integrosewm.integrosewm.${c}`);
const PUEDE = con('create_remisiones_salida', 'create_remisiones_entrada');

const PRODUCTO = {
  id: 101,
  ref: 'A1',
  nombre: 'Arroz',
  descripcion: '',
  servicio: false,
  porLotes: 0,
  base: 'HT',
  iva: '19',
  precio: '1000',
  precioConIva: '1190',
  stock: '50',
};

function crear(
  o: {
    estado?: number | null;
    producto?: Partial<typeof PRODUCTO> | null;
    lotes?: Array<{ id: number; lote: string; cantidad: string }>;
    tercero?: boolean;
  } = {},
) {
  const tx = {};
  const repo = {
    opciones: vi.fn().mockResolvedValue({
      condiciones: [
        { id: 2, nombre: '30 días', tipo: 0, dias: 30, desplazamiento: 0 },
        { id: 3, nombre: '30 días fin de mes', tipo: 1, dias: 30, desplazamiento: 0 },
      ],
      modos: [{ id: 4, nombre: 'Efectivo' }],
    }),
    crear: vi.fn().mockResolvedValue(9),
    cambiarCabecera: vi.fn().mockResolvedValue(true),
    paraCambiar: vi.fn().mockResolvedValue(
      o.estado === null
        ? null
        : {
            id: 9,
            ref: '(PROV9)',
            idTercero: 2,
            fkStatut: o.estado ?? 0,
            idFactura: null,
            lineas: 1,
          },
    ),
    linea: vi.fn().mockResolvedValue({ id: 30, idProducto: 101 }),
    agregarLinea: vi.fn().mockResolvedValue(31),
    cambiarLinea: vi.fn().mockResolvedValue(undefined),
    eliminarLinea: vi.fn().mockResolvedValue(undefined),
    recalcularTotales: vi.fn().mockResolvedValue(undefined),
  };
  const terceros = {
    paraDocumento: vi.fn().mockResolvedValue(o.tercero === false ? null : { id: 2 }),
    buscarParaDocumento: vi.fn().mockResolvedValue([]),
  };
  const stock = {
    productoParaDocumento: vi
      .fn()
      .mockResolvedValue(o.producto === null ? null : { ...PRODUCTO, ...o.producto }),
    lotesDeProducto: vi.fn().mockResolvedValue(o.lotes ?? []),
    buscarParaDocumento: vi.fn().mockResolvedValue([]),
  };
  const s = new RemisionesEdicionService(
    repo as never,
    terceros as never,
    stock as never,
    { valores: vi.fn().mockResolvedValue(new Map([['MAIN_MONNAIE', 'COP']])) } as never,
    { ejecutar: (f: (t: unknown) => unknown) => f(tx) } as never,
    // 10 de diciembre a las 21:00 en Colombia (en UTC ya es 11).
    { ahora: () => new Date(2026, 11, 10, 21, 0, 0) },
  );
  return { s, repo, terceros, stock, tx };
}

const CABECERA = { idTercero: 2, fecha: '2026-12-10', idCondicion: 3, refTercero: ' OC-1 ' };
const LINEA = { idProducto: 101, cantidad: '3', precio: '1000', iva: '19' };

describe('cálculo de la línea (saveNewLine)', () => {
  it('descuento en %: por unidad redondeado a 2, IVA por unidad redondeado a 2', () => {
    expect(
      calcularLineaRemision({ cantidad: '3', precio: '1000.55', iva: '19', descuento: '10' }),
    ).toEqual({
      precio: '1000.55',
      descuento: '10',
      totalSinIva: '2701.47', // (1000.55 − 100.06) × 3
      totalIva: '513.27', // round(900.49 × 0.19, 2) = 171.09 × 3
      total: '3214.74',
    });
  });

  it('precio con IVA y descuento en pesos por unidad', () => {
    expect(
      calcularLineaRemision({
        cantidad: '2',
        precio: '1190',
        precioIncluyeIva: true,
        iva: '19',
        descuento: '100',
        descuentoEnPesos: true,
      }),
    ).toEqual({
      precio: '1000',
      descuento: '10',
      totalSinIva: '1800',
      totalIva: '342',
      total: '2142',
    });
  });
});

describe('crear y cambiar la cabecera', () => {
  it('exige «Crear remisiones» del tipo', async () => {
    const { s } = crear();
    await expect(
      s.crear(USUARIO, con('create_remisiones_entrada'), 'salida', CABECERA),
    ).rejects.toMatchObject(e('No tiene permiso'));
  });

  it('crea el borrador con el vencimiento de la condición (fin de mes) y la moneda', async () => {
    const { s, repo, terceros, tx } = crear();
    await expect(s.crear(USUARIO, PUEDE, 'salida', CABECERA)).resolves.toEqual({
      id: 9,
      ref: '(PROV9)',
    });
    expect(terceros.paraDocumento).toHaveBeenCalledWith(2, 'cliente', 1, tx);
    expect(repo.crear).toHaveBeenCalledWith(
      tx,
      'salida',
      expect.objectContaining({
        idTercero: 2,
        fecha: '2026-12-10',
        refTercero: 'OC-1',
        idCondicion: 3,
        idModo: null,
        vencimiento: '2027-01-31',
        entity: 1,
        idUsuario: 7,
        ahora: '2026-12-10 21:00:00',
        moneda: 'COP',
      }),
    );
  });

  it('salida exige condición; entrada exige modo y un proveedor', async () => {
    const { s, terceros } = crear();
    await expect(
      s.crear(USUARIO, PUEDE, 'salida', { idTercero: 2, fecha: '2026-12-10' }),
    ).rejects.toMatchObject(e('condición de pago'));
    await expect(
      s.crear(USUARIO, PUEDE, 'entrada', { idTercero: 2, fecha: '2026-12-10' }),
    ).rejects.toMatchObject(e('modo de pago'));
    await s.crear(USUARIO, PUEDE, 'entrada', { idTercero: 2, fecha: '2026-12-10', idModo: 4 });
    expect(terceros.paraDocumento).toHaveBeenCalledWith(2, 'proveedor', 1, expect.anything());
  });

  it('rechaza fecha futura (hora de Colombia), opciones inactivas y terceros que no sirven', async () => {
    const { s } = crear();
    await expect(
      s.crear(USUARIO, PUEDE, 'salida', { ...CABECERA, fecha: '2026-12-11' }),
    ).rejects.toMatchObject(e('futura'));
    await expect(
      s.crear(USUARIO, PUEDE, 'salida', { ...CABECERA, idCondicion: 99 }),
    ).rejects.toMatchObject(e('no existe o está inactiva'));
    await expect(
      crear({ tercero: false }).s.crear(USUARIO, PUEDE, 'salida', CABECERA),
    ).rejects.toMatchObject(e('no es un cliente activo'));
  });

  it('solo cambia la cabecera en borrador', async () => {
    await expect(
      crear({ estado: 1 }).s.cambiarCabecera(USUARIO, PUEDE, 'salida', 9, CABECERA),
    ).rejects.toMatchObject(e('en borrador'));
    await expect(
      crear({ estado: null }).s.cambiarCabecera(USUARIO, PUEDE, 'salida', 9, CABECERA),
    ).rejects.toMatchObject(e('no existe'));
  });
});

describe('líneas', () => {
  it('agrega la línea con su tipo y recalcula los totales', async () => {
    const { s, repo, tx } = crear({ producto: { servicio: true } });
    await expect(s.agregarLinea(USUARIO, PUEDE, 'salida', 9, LINEA)).resolves.toEqual({
      idLinea: 31,
    });
    expect(repo.agregarLinea).toHaveBeenCalledWith(
      tx,
      'salida',
      9,
      expect.objectContaining({
        idProducto: 101,
        tipoProducto: 1,
        refExterna: null,
        cantidad: '3',
        precio: '1000',
        descuento: '0',
        totalSinIva: '3000',
        totalIva: '570',
        total: '3570',
        lotes: null,
      }),
      7,
    );
    expect(repo.recalcularTotales).toHaveBeenCalledWith(tx, 'salida', 9);
  });

  it('no agrega líneas a una remisión validada', async () => {
    await expect(
      crear({ estado: 1 }).s.agregarLinea(USUARIO, PUEDE, 'salida', 9, LINEA),
    ).rejects.toMatchObject(e('en borrador'));
  });

  it('producto por lotes: exige repartir, de ese producto y sin pasar la existencia', async () => {
    const lotes = [
      { id: 40, lote: 'L1', cantidad: '2' },
      { id: 41, lote: 'L2', cantidad: '5' },
    ];
    const { s, repo } = crear({ producto: { porLotes: 1 }, lotes });
    await expect(s.agregarLinea(USUARIO, PUEDE, 'salida', 9, LINEA)).rejects.toMatchObject(
      e('Reparta'),
    );
    await expect(
      s.agregarLinea(USUARIO, PUEDE, 'salida', 9, {
        ...LINEA,
        lotes: [{ idLote: 99, cantidad: '3' }],
      }),
    ).rejects.toMatchObject(e('no es de este producto'));
    await expect(
      s.agregarLinea(USUARIO, PUEDE, 'salida', 9, {
        ...LINEA,
        lotes: [{ idLote: 40, cantidad: '3' }],
      }),
    ).rejects.toMatchObject(e('L1 solo tiene 2'));
    await expect(
      s.agregarLinea(USUARIO, PUEDE, 'salida', 9, {
        ...LINEA,
        lotes: [{ idLote: 40, cantidad: '2' }],
      }),
    ).rejects.toMatchObject(e('no coincide'));
    await s.agregarLinea(USUARIO, PUEDE, 'salida', 9, {
      ...LINEA,
      lotes: [
        { idLote: 40, cantidad: '2' },
        { idLote: 41, cantidad: '1' },
      ],
    });
    expect(repo.agregarLinea).toHaveBeenCalledWith(
      expect.anything(),
      'salida',
      9,
      expect.objectContaining({
        lotes: '[{"loteId":40,"cantidad":2},{"loteId":41,"cantidad":1}]',
      }),
      7,
    );
  });

  it('cambia y elimina solo líneas de la remisión', async () => {
    const { s, repo } = crear();
    await s.cambiarLinea(USUARIO, PUEDE, 'entrada', 9, 30, {
      cantidad: '1',
      precio: '500',
      iva: '0',
      refProveedor: 'P-77',
    });
    expect(repo.cambiarLinea).toHaveBeenCalledWith(
      expect.anything(),
      'entrada',
      30,
      expect.objectContaining({ idProducto: 101, refExterna: 'P-77', total: '500' }),
      7,
    );
    repo.linea.mockResolvedValue(null);
    await expect(s.eliminarLinea(USUARIO, PUEDE, 'salida', 9, 30)).rejects.toMatchObject(
      e('La línea no existe'),
    );
    expect(repo.eliminarLinea).not.toHaveBeenCalled();
  });
});
