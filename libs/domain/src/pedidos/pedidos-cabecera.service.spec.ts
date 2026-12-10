import { describe, expect, it, vi } from 'vitest';
import { PedidosCabeceraService } from './pedidos-cabecera.service.js';

/** Texto `{ error }` de la excepción HTTP. */
const errorDe = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { getResponse: () => { error: string } }) => e.getResponse().error,
  );

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const vendedor = { ...admin, id: 7, admin: false };

function servicio(o: { constantes?: Record<string, string>; estado?: number } = {}) {
  const repositorio = {
    extrasDeCreacion: vi.fn().mockResolvedValue([
      {
        nombre: 'tipo',
        etiqueta: 'Tipo de orden',
        porDefecto: '1',
        opciones: [
          { valor: '1', nombre: 'Productos basicos' },
          { valor: '2', nombre: 'Eventos especiales' },
        ],
      },
    ]),
    cliente: vi.fn().mockResolvedValue({ id: 2, nombre: 'Cliente', condicionPago: 1, modoPago: 4 }),
    contactoDelCliente: vi.fn().mockResolvedValue(true),
    opcionActiva: vi.fn().mockResolvedValue(true),
    agregarContactoCliente: vi.fn(),
    cambiarCampo: vi.fn().mockResolvedValue(true),
    cambiarNota: vi.fn(),
  };
  const creacion = {
    crearCabecera: vi.fn().mockResolvedValue(9),
    cerrarCabecera: vi.fn().mockResolvedValue('(PROV9)'),
    crearExtras: vi.fn(),
  };
  const edicion = {
    exigirVisible: vi.fn(),
    bloquearEnTx: vi.fn().mockResolvedValue({
      id: 5,
      ref: 'SO2612-0001',
      refCliente: null,
      estado: o.estado ?? 0,
      facturado: false,
      idTercero: 2,
      totalConIva: '100',
    }),
    fotoEnTx: vi.fn().mockResolvedValue(new Map()),
    auditarEnTx: vi.fn(),
    eventoAgendaEnTx: vi.fn().mockResolvedValue(0),
  };
  const constantes = o.constantes ?? { COMMANDE_ADDON_PDF: 'eratosthene', MAIN_MONNAIE: 'COP' };
  const s = new PedidosCabeceraService(
    repositorio as never,
    creacion as never,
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
  return { s, repositorio, creacion, edicion };
}

describe('crear el pedido', () => {
  it('borrador con la fecha elegida, el modelo de la empresa, el tipo por defecto y el contacto', async () => {
    const { s, creacion, repositorio, edicion } = servicio();
    const r = await s.crear(
      admin,
      { idCliente: 2, fecha: '2026-12-09', idContacto: 3, entrega: '2026-12-15 10:30' },
      () => true,
    );
    expect(r).toEqual({ id: 9, ref: '(PROV9)', estado: 'borrador', facturado: false });
    expect(creacion.crearCabecera).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        fecha: '2026-12-09',
        modeloPdf: 'eratosthene',
        entrega: '2026-12-15 10:30:00',
        ahora: '2026-12-10 10:00:00',
      }),
    );
    expect(creacion.crearExtras).toHaveBeenCalledWith({}, 9, { tipo: '1' });
    expect(repositorio.agregarContactoCliente).toHaveBeenCalledWith(
      {},
      9,
      3,
      '2026-12-10 10:00:00',
    );
    expect(edicion.auditarEnTx).toHaveBeenCalledWith(
      {},
      admin,
      expect.objectContaining({ id: 9, ref: '(PROV9)' }),
      new Map(),
      '2026-12-10 10:00:00',
      { nuevo: true, idEvento: 0 },
    );
  });

  it('entrega sin hora: medianoche (dol_mktime de la ficha)', async () => {
    const { s, creacion } = servicio();
    await s.crear(admin, { idCliente: 2, fecha: '2026-12-09', entrega: '2026-12-15' }, () => true);
    expect(creacion.crearCabecera).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ entrega: '2026-12-15 00:00:00' }),
    );
  });

  it('corrige integros: contacto de otro tercero, opción inexistente y extra inválido', async () => {
    const a = servicio();
    a.repositorio.contactoDelCliente.mockResolvedValue(false);
    expect(
      await errorDe(
        a.s.crear(admin, { idCliente: 2, fecha: '2026-12-09', idContacto: 8 }, () => true),
      ),
    ).toBe('El contacto no es del cliente.');
    const b = servicio();
    b.repositorio.opcionActiva.mockResolvedValue(false);
    expect(
      await errorDe(
        b.s.crear(admin, { idCliente: 2, fecha: '2026-12-09', disponibilidad: 99 }, () => true),
      ),
    ).toBe('El tiempo de entrega no existe o no está activo.');
    expect(
      await errorDe(
        servicio().s.crear(
          admin,
          { idCliente: 2, fecha: '2026-12-09', extras: { tipo: '7' } },
          () => true,
        ),
      ),
    ).toBe('Tipo de orden: opción inválida.');
  });

  it('sin permiso de crear o con precios por almacén no crea', async () => {
    expect(
      await errorDe(
        servicio().s.crear(vendedor, { idCliente: 2, fecha: '2026-12-09' }, () => false),
      ),
    ).toBe('No tiene permiso para crear pedidos.');
    const { s } = servicio({
      constantes: { MAIN_MODULE_PRECIOS: '1', PRECIOS_VENTA_POR_ALMACEN: '1' },
    });
    expect(await errorDe(s.crear(admin, { idCliente: 2, fecha: '2026-12-09' }, () => true))).toBe(
      'La empresa vende con precios por almacén: cree el pedido en el ERP actual.',
    );
  });
});

describe('cambiar la cabecera', () => {
  it('fuera de borrador la fecha no se cambia (Dolibarr respondía éxito sin cambiar)', async () => {
    const { s, repositorio } = servicio({ estado: 1 });
    expect(await errorDe(s.editarCabecera(admin, 5, { fecha: '2026-12-01' }, () => true))).toBe(
      'La fecha solo se cambia en borrador; SO2612-0001 ya no lo está.',
    );
    expect(repositorio.cambiarCampo).not.toHaveBeenCalled();
  });

  it('anulado: solo entrega, ref. del cliente y notas', async () => {
    const { s } = servicio({ estado: -1 });
    expect(await errorDe(s.editarCabecera(admin, 5, { condicionPago: 2 }, () => true))).toMatch(
      /anulado/,
    );
    expect(await errorDe(s.editarCabecera(admin, 5, { refCliente: 'X' }, () => true))).toBe('');
  });

  it('vaciar tiempo de entrega o modo guarda 0; la ref. vacía, NULL', async () => {
    const { s, repositorio } = servicio();
    await s.editarCabecera(
      admin,
      5,
      { disponibilidad: null, modoPago: null, refCliente: '' },
      () => true,
    );
    expect((repositorio.cambiarCampo.mock.calls as unknown[][]).map((c) => [c[2], c[3]])).toEqual([
      ['fk_availability', 0],
      ['fk_mode_reglement', 0],
      ['ref_client', null],
    ]);
  });

  it('validado: evento genérico de la agenda salvo si solo cambia la condición', async () => {
    const { s, edicion } = servicio({ estado: 1 });
    await s.editarCabecera(admin, 5, { condicionPago: 2 }, () => true);
    expect(edicion.auditarEnTx.mock.calls[0]?.[5]).toEqual({ generico: undefined });
    await s.editarCabecera(admin, 5, { modoPago: 4 }, () => true);
    expect(edicion.auditarEnTx.mock.calls[1]?.[5]).toEqual({ generico: { idTercero: 2 } });
  });
});
