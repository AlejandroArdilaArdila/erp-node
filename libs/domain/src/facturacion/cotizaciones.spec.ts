import type { AppConfig } from '@erp/shared';
import type { LegacyTx, TransaccionesLegado } from '@erp/database';
import { candadoDeVenta } from './venta-pos.repositorio.js';
import type {
  CotizacionesRepositorio,
  CotizacionListado,
  LineaCotizacion,
} from './cotizaciones.repositorio.js';
import { CotizacionesService, type FuentesCotizacion } from './cotizaciones.service.js';

const CAJERO = { id: 5, admin: false };
const ADMIN = { id: 1, admin: true };

const COTIZACION: CotizacionListado = {
  id: 3644,
  ref: '(PROV3644)',
  fecha: '2026-11-28 09:00:00',
  total: 66700.9,
  notaPrivada: null,
  ultimaModificacion: '2026-11-28 10:00:00',
  idCliente: 2,
  idUsuarioModifico: null,
  idUsuarioAutor: 7,
  refLocal: '7-COT-1',
  enPedido: null,
  bloqueoUsuario: 5,
};

function fuentes(): FuentesCotizacion {
  return {
    usuarios: vi.fn(
      async () =>
        new Map([
          [5, { login: 'cajero', nombre: 'Julián', apellido: 'Ruiz' }],
          [7, { login: 'autor', nombre: null, apellido: null }],
        ]),
    ),
    clientes: vi.fn(
      async (ids: number[]) =>
        new Map(
          ids
            .filter((i) => i === 2 || i === 3)
            .map((i) => [i, { nombre: 'CONSUMIDOR FINAL', documento: '2222' }]),
        ),
    ),
    productos: vi.fn(async () => new Map([[15, { ref: 'R-15', etiqueta: 'Gomas' }]])),
    preciosVigentes: vi.fn(
      async () =>
        new Map([
          [
            15,
            {
              fecha: '2026-11-01 08:05:00',
              precio: 1000.1,
              precioConIva: 1190.2,
              porIva: 19,
              idAutor: 5,
            },
          ],
        ]),
    ),
  };
}

interface Opciones {
  filas?: CotizacionListado[];
  ref?: string | null;
  extras?: Partial<{ bloqueoUsuario: number; enPedido: number | null; refLocal: string }> | null;
  sp?: Record<string, unknown>;
}

function crear({
  filas = [COTIZACION],
  ref = '(PROV3644)',
  extras = { bloqueoUsuario: 0, enPedido: null, refLocal: '7-COT-1' },
  sp = { status: 1, message: 'ok' },
}: Opciones = {}) {
  const repo = {
    provisionales: vi.fn().mockResolvedValue(filas),
    encabezado: vi.fn().mockResolvedValue({ ...COTIZACION, idCliente: 2, notaPrivada: null }),
    lineas: vi.fn().mockResolvedValue([]),
    ref: vi.fn().mockResolvedValue(ref),
    extras: vi.fn().mockResolvedValue(extras),
    idPorRefLocal: vi.fn().mockResolvedValue(3644),
    guardarBloqueo: vi.fn(),
    encabezadoParaActualizar: vi
      .fn()
      .mockResolvedValue({ id: 3644, ref, idCliente: 2, notaPrivada: '' }),
    actualizarEncabezado: vi.fn(),
    llamarConCandadoDeVenta: vi.fn().mockResolvedValue(sp),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: LegacyTx) => unknown) => fn('TX' as unknown as LegacyTx)),
  };
  const servicio = new CotizacionesService(
    repo as unknown as CotizacionesRepositorio,
    transacciones as unknown as TransaccionesLegado,
    { ventaPosNativa: false } as AppConfig,
  );
  return { servicio, repo };
}

describe('CotizacionesService.listar', () => {
  it('formato de apipos: total (int), bloqueo con login, usuarioModifico cae al autor', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.listar({ fk_soc: '2', limit: 3 }, fuentes())).resolves.toEqual({
      rows: 1,
      cotizaciones: [
        {
          rowid: 3644,
          ref: '(PROV3644)',
          refLocal: '7-COT-1',
          enPedido: null,
          bloqueoUsuario: 5,
          bloqueoUsuarioLogin: 'cajero',
          nombreCliente: 'CONSUMIDOR FINAL',
          documentoCliente: '2222',
          notaPrivada: '',
          fecha: '2026-11-28 09:00:00',
          total: 66700,
          ultimaModificacion: '2026-11-28 10:00:00',
          usuarioModifico: 'autor',
        },
      ],
    });
    expect(repo.provisionales).toHaveBeenCalledWith({ idCliente: 2, limite: 3 });
  });

  it('facid que ya no está → formato "eliminada"', async () => {
    const { servicio } = crear({ filas: [] });
    await expect(servicio.listar({ facid: 9 }, fuentes())).resolves.toEqual({
      factures: [
        { id: 9, estado: 'eliminada', eliminado_por: null, fecha_eliminacion: null, items: [] },
      ],
    });
  });

  it('sin tercero (INNER JOIN de apipos) no aparece', async () => {
    const { servicio } = crear({ filas: [{ ...COTIZACION, idCliente: 99 }] });
    await expect(servicio.listar({}, fuentes())).resolves.toEqual({ rows: 0, cotizaciones: [] });
  });
});

describe('CotizacionesService.detalle', () => {
  const LINEA: LineaCotizacion = {
    id: 1,
    idProducto: 15,
    cantidad: 2,
    precio: 1000.1,
    totalIva: 380.04,
    total: 2380.24,
    descuento: 0,
    porIva: 19,
    fechaCreacion: '2026-11-28 09:01:00',
  };

  it('items con precio vigente; ivaActual exacto (corrige el float de apipos)', async () => {
    const { servicio, repo } = crear();
    repo.lineas.mockResolvedValue([LINEA]);
    const res = await servicio.detalle({ idFacture: 3644 }, fuentes());
    expect(res.items[0]).toEqual({
      idLinea: 1,
      fk_product: 15,
      referencia: 'R-15',
      articulo: 'Gomas',
      cantidad: 2,
      precio: 1000.1,
      iva: 190.02,
      porIva: 19,
      total: 2380.24,
      descuento: 0,
      fechaCreacion: '2026-11-28 09:01:00',
      precioActual: 1000.1,
      ivaActual: 190.1, // 1190.2 − 1000.1 en float: 190.10000000000002
      porIvaActual: 19,
      precioActualConIva: 1190.2,
      fechaPrecioActual: '01/11/2026 08:05',
      usuarioPrecioActual: 'Julián Ruiz',
    });
    expect(res).toMatchObject({
      rowid: 3644,
      total: 66700,
      totalProductos: 1,
      nombreCliente: 'CONSUMIDOR FINAL',
    });
  });

  it('sin id o inexistente → 401 (como apipos)', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.detalle({}, fuentes())).rejects.toMatchObject({ status: 401 });
    repo.encabezado.mockResolvedValue(null);
    await expect(servicio.detalle({ idFacture: 1 }, fuentes())).rejects.toMatchObject({
      status: 401,
      response: { message: 'No existe una cotización con ese ID.' },
    });
  });
});

describe('CotizacionesService.bloquear (corrige la carrera de apipos)', () => {
  it('bloquea dentro de una transacción con la factura bloqueada', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.bloquear({ idFactura: 3644, idUsuario: 5 }, CAJERO, fuentes()),
    ).resolves.toEqual({
      ok: true,
    });
    expect(repo.ref).toHaveBeenCalledWith(3644, 'TX');
    expect(repo.guardarBloqueo).toHaveBeenCalledWith('TX', 3644, 5);
  });

  it('la tiene otro → 400 { error } con su nombre', async () => {
    const { servicio, repo } = crear({ extras: { bloqueoUsuario: 7 } });
    await expect(
      servicio.bloquear({ idFactura: 3644, idUsuario: 5 }, CAJERO, fuentes()),
    ).rejects.toMatchObject({
      status: 400,
      response: { error: 'La cotización ya está siendo editada. Bloqueada por: autor.' },
    });
    expect(repo.guardarBloqueo).not.toHaveBeenCalled();
  });

  it('liberar: solo quien la bloqueó o con administrador: true', async () => {
    const { servicio } = crear({ extras: { bloqueoUsuario: 7 } });
    await expect(
      servicio.bloquear({ idFactura: 3644, idUsuario: 0 }, CAJERO, fuentes()),
    ).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      servicio.bloquear({ idFactura: 3644, idUsuario: 0, administrador: true }, CAJERO, fuentes()),
    ).resolves.toEqual({ ok: true });
  });

  it.each([
    [{ idFactura: 0, idUsuario: 5 }, "El campo 'idFactura' es obligatorio."],
    [{ idFactura: 3644 }, "El campo 'idUsuario' es obligatorio."],
  ])('%j → 401', async (entrada, mensaje) => {
    const { servicio } = crear();
    await expect(servicio.bloquear(entrada, CAJERO, fuentes())).rejects.toMatchObject({
      status: 401,
      response: { message: mensaje },
    });
  });

  it('no es cotización (sin PROV) → 401; bloquear a nombre de otro → 403 (S7)', async () => {
    await expect(
      crear({ ref: 'MBOY1' }).servicio.bloquear({ idFactura: 1, idUsuario: 5 }, CAJERO, fuentes()),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      crear().servicio.bloquear({ idFactura: 3644, idUsuario: 6 }, CAJERO, fuentes()),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('CotizacionesService.actualizarEncabezado', () => {
  it('cambia cliente y nota (emojis como entidad HTML) con fk_user_modif', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.actualizarEncabezado(
        { idFactura: 3644, idUsuario: 1, customerId: 3, notaPrivada: ' Llevar 🚚 ' },
        ADMIN,
        fuentes(),
      ),
    ).resolves.toEqual({
      ok: true,
      cambiado: true,
      idFactura: 3644,
      ref: '(PROV3644)',
      refLocal: '7-COT-1',
      customerId: 3,
      notaPrivada: 'Llevar &#x1F69A;',
    });
    expect(repo.actualizarEncabezado).toHaveBeenCalledWith('TX', 3644, {
      fkSoc: 3,
      notePrivate: 'Llevar &#x1F69A;',
      fkUserModif: 1,
    });
  });

  it.each([
    [{ idUsuario: 1, notaPrivada: 'x' }, 422],
    [{ idFactura: 1, notaPrivada: 'x' }, 422],
    [{ idFactura: 1, idUsuario: 1 }, 422],
    [{ idFactura: 1, idUsuario: 1, customerId: 'x' }, 422],
    [{ idFactura: 1, idUsuario: 1, customerId: 99 }, 422],
    [{ idFactura: 1, idUsuario: 1, notaPrivada: 'x', refLocal: 'otro' }, 404],
  ])('%j → %i', async (entrada, status) => {
    const { servicio } = crear();
    await expect(servicio.actualizarEncabezado(entrada, ADMIN, fuentes())).rejects.toMatchObject({
      status,
    });
  });

  it('ya no provisional o en pedido → 409; idUsuario de otro → 403', async () => {
    await expect(
      crear({ ref: 'MBOY1' }).servicio.actualizarEncabezado(
        { idFactura: 1, idUsuario: 1, notaPrivada: 'x' },
        ADMIN,
        fuentes(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      crear({ extras: { enPedido: 1, refLocal: '' } }).servicio.actualizarEncabezado(
        { idFactura: 1, idUsuario: 1, notaPrivada: 'x' },
        ADMIN,
        fuentes(),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { message: 'La cotización está en pedido.' },
    });
    await expect(
      crear().servicio.actualizarEncabezado(
        { idFactura: 1, idUsuario: 6, notaPrivada: 'x' },
        CAJERO,
        fuentes(),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('CotizacionesService: eliminar', () => {
  it('eliminarItem: 4 parámetros (corrige B15) y candado de la venta', async () => {
    const { servicio, repo } = crear({
      sp: { fk_facture: 3644, status: 1, message: 'Línea eliminada correctamente' },
    });
    await expect(
      servicio.eliminarItem({ fk_facture: 3644, fk_product: 15 }, CAJERO),
    ).resolves.toMatchObject({
      status: 1,
    });
    expect(repo.llamarConCandadoDeVenta).toHaveBeenCalledWith(
      'sp_pos_cotizacion_eliminar_item',
      [3644, null, 15, 5],
      '7-COT-1',
      false,
    );
  });

  it('eliminarItem: usa factura e ítem de la URL si no vienen en el cuerpo; sin datos → 401', async () => {
    const { servicio, repo } = crear();
    await servicio.eliminarItem({}, CAJERO, { factura: '3644', item: '15' });
    expect(repo.llamarConCandadoDeVenta.mock.calls[0][1]).toEqual([3644, null, 15, 5]);
    await expect(servicio.eliminarItem({}, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: "Debe indicar 'fk_facture' o 'ref_local'." },
    });
    await expect(servicio.eliminarItem({ fk_facture: 1 }, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: "El campo 'fk_product' es obligatorio." },
    });
  });

  it('eliminarFactura: status distinto de 1 → 400; error de MySQL → 500 sin detalle', async () => {
    const rechazada = crear({
      sp: { status: 0, message: 'Solo se pueden eliminar facturas en borrador' },
    });
    await expect(
      rechazada.servicio.eliminarFactura({ fk_facture: 1 }, CAJERO),
    ).rejects.toMatchObject({
      status: 400,
    });
    const falla = crear();
    falla.repo.llamarConCandadoDeVenta.mockRejectedValue(new Error('Lock wait timeout'));
    await expect(falla.servicio.eliminarFactura({ fk_facture: 1 }, CAJERO)).rejects.toMatchObject({
      status: 500,
      response: { status: 0, message: 'No se pudo completar la operación.' },
    });
  });

  it('B16: bloqueada por otro → 409 sin llamar al procedimiento; propia o admin → se borra', async () => {
    const ajena = crear({ extras: { bloqueoUsuario: 9, enPedido: null, refLocal: '7-COT-1' } });
    const error409 = {
      status: 409,
      response: {
        error:
          'La cotización está siendo editada por otro usuario; solo quien la bloqueó o un administrador puede eliminarla.',
      },
    };
    await expect(
      ajena.servicio.eliminarItem({ fk_facture: 3644, fk_product: 15 }, CAJERO),
    ).rejects.toMatchObject(error409);
    await expect(
      ajena.servicio.eliminarFactura({ fk_facture: 3644 }, CAJERO),
    ).rejects.toMatchObject(error409);
    expect(ajena.repo.llamarConCandadoDeVenta).not.toHaveBeenCalled();

    const deAdmin = crear({
      extras: { bloqueoUsuario: 9, enPedido: null, refLocal: '7-COT-1' },
      sp: { status: 1 },
    });
    await deAdmin.servicio.eliminarFactura({ fk_facture: 3644 }, ADMIN);
    const propia = crear({
      extras: { bloqueoUsuario: 5, enPedido: null, refLocal: '7-COT-1' },
      sp: { status: 1 },
    });
    await propia.servicio.eliminarItem({ fk_facture: 3644, fk_product: 15 }, CAJERO);
    expect(deAdmin.repo.llamarConCandadoDeVenta).toHaveBeenCalledTimes(1);
    expect(propia.repo.llamarConCandadoDeVenta).toHaveBeenCalledTimes(1);
  });

  it('el candado de borrado es el mismo de la venta de esa cotización', () => {
    expect(candadoDeVenta('7-COT-1')).toMatch(/^venta-pos:[0-9a-f]{24}$/);
  });
});
