import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { OrdenBloqueada } from './ordenes-compra-edicion.repositorio.js';
import { OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
/** La excepción de Nest con { error } que cumple el patrón. */
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const OTRO: UsuarioAutenticado = { ...USUARIO, id: 8 };
const ALCANCE = { entidad: 1, comercial: null, almacenes: null };
const TODOS = (p: string) => p !== 'fournisseur.commande.approve2';
const CONSTANTES: Record<string, string> = {
  MAIN_MONNAIE: 'COP',
  COMMANDE_SUPPLIER_ADDON_NUMBER: 'mod_commande_fournisseur_muguet',
  COMMANDE_SUPPLIER_ADDON_PDF: 'cornas',
  MAIN_VERSION_LAST_INSTALL: '24.0.3',
  MAIN_MODULE_AGENDA: '1',
  MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_VALIDATE: '1',
  MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_APPROVE: '1',
};

function crear(
  orden: Partial<OrdenBloqueada> | null = {},
  opciones: { constantes?: Record<string, string>; movimientos?: boolean } = {},
) {
  const bloqueada: OrdenBloqueada | null = orden && {
    id: 1,
    ref: '(PROV1)',
    estado: 0,
    idTercero: 136,
    totalSinIva: '1000',
    idAprobo: null,
    idAprobo2: null,
    ...orden,
  };
  const repositorio = {
    bloquear: vi.fn().mockResolvedValue(bloqueada),
    proveedor: vi
      .fn()
      .mockResolvedValue({ id: 136, nombre: 'Prov', condicionPago: null, modoPago: null }),
    condicionPagoExiste: vi.fn().mockResolvedValue(true),
    modoPagoExiste: vi.fn().mockResolvedValue(true),
    productoParaLinea: vi.fn().mockResolvedValue({
      id: 40,
      ref: 'P40',
      nombre: 'Producto',
      tipo: 0,
      seCompra: true,
      unidad: null,
      ivaProducto: '19',
      tarifa: { precio: '5256', descuento: '0', iva: '19', refProveedor: 'R40' },
    }),
    crear: vi.fn().mockResolvedValue({ id: 1, ref: '(PROV1)' }),
    guardarAlmacen: vi.fn(),
    almacenDe: vi.fn().mockResolvedValue(null),
    cabecera: vi.fn().mockResolvedValue({}),
    actualizarCabecera: vi.fn(),
    lineas: vi.fn().mockResolvedValue([
      {
        id: 9,
        idProducto: 40,
        ref: 'P40',
        cantidad: '1',
        totalSinIva: '100',
        totalIva: '19',
        totalConIva: '119',
        seCompra: true,
      },
    ]),
    insertarLinea: vi.fn().mockResolvedValue(9),
    actualizarLinea: vi.fn().mockResolvedValue(true),
    linea: vi.fn(),
    borrarLinea: vi.fn().mockResolvedValue(true),
    recibidoDeLinea: vi.fn().mockResolvedValue(false),
    renumerarLineas: vi.fn(),
    guardarTotales: vi.fn(),
    siguienteRef: vi.fn().mockResolvedValue('PO2612-0003'),
    refExiste: vi.fn().mockResolvedValue(false),
    validar: vi.fn().mockResolvedValue(true),
    aprobar: vi.fn().mockResolvedValue(true),
    rechazar: vi.fn().mockResolvedValue(true),
    aBorrador: vi.fn().mockResolvedValue(true),
    documentosPosteriores: vi.fn().mockResolvedValue({ recepciones: 0, facturas: 0 }),
    borrar: vi.fn().mockResolvedValue(true),
    registrarEvento: vi.fn(),
    datosErp: vi.fn().mockResolvedValue({ idLinea: null, descuentoGlobal: null }),
    guardarDatosErp: vi.fn(),
    proveedorEnLinea: vi
      .fn()
      .mockResolvedValue({ existe: true, contiene: true, nombre: 'Licores' }),
  };
  const consulta = { ficha: vi.fn().mockResolvedValue(bloqueada ? { id: 1 } : null) };
  const valores = { ...CONSTANTES, ...opciones.constantes };
  const constantes = {
    valores: vi.fn(async (claves: string[]) => new Map(claves.map((k) => [k, valores[k] ?? '']))),
  };
  const transacciones = {
    ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
    ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
  };
  const alcances = {
    alcance: vi.fn().mockResolvedValue(ALCANCE),
    comprasPorAlmacen: vi.fn().mockResolvedValue(false),
  };
  const almacenes = {
    jerarquia: vi.fn().mockResolvedValue([{ id: 2, nombre: 'Principal', hijos: [] }]),
    permitidosDeUsuario: vi.fn().mockResolvedValue([]),
    refsPorIds: vi.fn().mockResolvedValue(new Map()),
  };
  const movimientos = {
    tieneMovimientos: vi.fn().mockResolvedValue(opciones.movimientos ?? false),
  };
  const documentos = { renombrarCarpeta: vi.fn(), eliminarCarpeta: vi.fn() };
  const servicio = new OrdenesCompraEdicionService(
    repositorio,
    consulta as never,
    transacciones as never,
    constantes as never,
    alcances as never,
    almacenes as never,
    movimientos as never,
    documentos as never,
    { ahora: () => new Date(2026, 11, 4, 10, 30) },
  );
  return { servicio, repositorio, documentos, alcances, almacenes };
}

describe('OrdenesCompraEdicionService: crear y líneas', () => {
  it('crea en borrador con la línea al precio de la tarifa del proveedor (calcul_price_total)', async () => {
    const { servicio, repositorio } = crear();
    const r = await servicio.crear(
      USUARIO,
      { idProveedor: 136, lineas: [{ idProducto: 40, cantidad: '100' }] },
      TODOS,
    );
    expect(r).toEqual({ id: 1, ref: '(PROV1)', estado: 'borrador' });
    expect(repositorio.insertarLinea).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({
        cantidad: '100',
        precioSinIva: '5256',
        precioConIva: '6254.64',
        totalSinIva: '525600',
        totalIva: '99864',
        totalConIva: '625464',
        refProveedor: 'R40',
      }),
    );
    expect(repositorio.guardarTotales).toHaveBeenCalledWith('TX', 1, {
      sinIva: '100',
      iva: '19',
      conIva: '119',
    });
  });

  it('sin fournisseur.commande.creer: 403', async () => {
    const { servicio } = crear();
    await expect(servicio.crear(USUARIO, { idProveedor: 136 }, () => false)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('un tercero que no es proveedor activo (o no es del comercial): 400', async () => {
    const { servicio, repositorio } = crear();
    repositorio.proveedor.mockResolvedValue(null);
    await expect(servicio.crear(USUARIO, { idProveedor: 5 }, TODOS)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repositorio.crear).not.toHaveBeenCalled();
  });

  it('regresión: cantidad 0 se rechaza (integros la aceptaba al agregar y la volvía 1 al editar)', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.agregarLinea(USUARIO, 1, { idProducto: 40, cantidad: '0' }, TODOS),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repositorio.insertarLinea).not.toHaveBeenCalled();
  });

  it('sin precio y sin tarifa del proveedor para esa cantidad: 400 pidiendo el precio', async () => {
    const { servicio, repositorio } = crear();
    repositorio.productoParaLinea.mockResolvedValue({
      ...(await repositorio.productoParaLinea()),
      tarifa: null,
    });
    await expect(
      servicio.agregarLinea(USUARIO, 1, { idProducto: 40, cantidad: '2' }, TODOS),
    ).rejects.toMatchObject(error(/escriba el precio/));
  });

  it('precio con IVA (base TTC) y descuento', async () => {
    const { servicio, repositorio } = crear();
    await servicio.agregarLinea(
      USUARIO,
      1,
      { idProducto: 40, cantidad: '3', precio: '11900', precioIncluyeIva: true, iva: '19' },
      TODOS,
    );
    expect(repositorio.insertarLinea).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({
        precioSinIva: '10000',
        totalSinIva: '30000',
        totalConIva: '35700',
      }),
    );
  });

  it('las líneas solo se cambian en borrador', async () => {
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO2612-0001' });
    await expect(
      servicio.agregarLinea(USUARIO, 1, { idProducto: 40, cantidad: '1' }, TODOS),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(servicio.borrarLinea(USUARIO, 1, 9, TODOS)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repositorio.borrarLinea).not.toHaveBeenCalled();
  });

  it('no se quita una línea ya recibida', async () => {
    const { servicio, repositorio } = crear();
    repositorio.recibidoDeLinea.mockResolvedValue(true);
    await expect(servicio.borrarLinea(USUARIO, 1, 9, TODOS)).rejects.toMatchObject(
      error(/recibidas/),
    );
  });

  it('regresión: la condición de pago y el almacén solo cambian en borrador (integros, siempre)', async () => {
    const { servicio, repositorio } = crear({ estado: 2, ref: 'PO2612-0001' });
    await expect(
      servicio.editarCabecera(USUARIO, 1, { condicionPago: 3 }, TODOS),
    ).rejects.toBeInstanceOf(ConflictException);
    await servicio.editarCabecera(USUARIO, 1, { refProveedor: 'F-1' }, TODOS);
    expect(repositorio.actualizarCabecera).toHaveBeenCalledWith(
      'TX',
      1,
      { refProveedor: 'F-1' },
      7,
    );
  });

  it('orden que el usuario no ve: 404 sin tocar nada', async () => {
    const { servicio, repositorio } = crear(null);
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(NotFoundException);
    expect(repositorio.bloquear).not.toHaveBeenCalled();
  });
});

describe('OrdenesCompraEdicionService: orden por línea', () => {
  it('crear con línea: el proveedor debe estar en ella; se guardan línea y descuento informativo', async () => {
    const { servicio, repositorio } = crear();
    repositorio.proveedorEnLinea.mockResolvedValueOnce({
      existe: true,
      contiene: false,
      nombre: 'Licores',
    });
    await expect(
      servicio.crear(USUARIO, { idProveedor: 136, idLinea: 234 }, TODOS),
    ).rejects.toMatchObject({
      response: { error: expect.stringContaining('no está en la línea Licores') },
    });
    expect(repositorio.crear).not.toHaveBeenCalled();
    await servicio.crear(
      USUARIO,
      { idProveedor: 136, idLinea: 234, descuentoGlobal: '5', notaPublica: 'Pronto pago' },
      TODOS,
    );
    expect(repositorio.guardarDatosErp).toHaveBeenCalledWith('TX', 1, {
      idLinea: 234,
      descuentoGlobal: '5',
    });
    // El descuento es informativo: la línea y los totales no cambian.
    expect(repositorio.guardarTotales).toHaveBeenCalledWith('TX', 1, expect.anything());
  });

  it('descuento global sin observaciones: 400 al crear y al editar', async () => {
    const { servicio, repositorio } = crear();
    await expect(
      servicio.crear(USUARIO, { idProveedor: 136, descuentoGlobal: '3' }, TODOS),
    ).rejects.toBeInstanceOf(BadRequestException);
    repositorio.cabecera.mockResolvedValue({ notaPublica: null });
    await expect(
      servicio.editarCabecera(USUARIO, 1, { descuentoGlobal: '3' }, TODOS),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Quitar las observaciones con el descuento puesto tampoco.
    repositorio.datosErp.mockResolvedValue({ idLinea: null, descuentoGlobal: '3.0000' });
    repositorio.cabecera.mockResolvedValue({ notaPublica: 'Pronto pago' });
    await expect(
      servicio.editarCabecera(USUARIO, 1, { notaPublica: '' }, TODOS),
    ).rejects.toBeInstanceOf(BadRequestException);
    await servicio.editarCabecera(USUARIO, 1, { descuentoGlobal: '0', notaPublica: '' }, TODOS);
    expect(repositorio.guardarDatosErp).toHaveBeenCalledWith('TX', 1, { descuentoGlobal: null });
  });

  it('aplicar pedido: agrega, cambia y quita (cantidad 0) en una transacción', async () => {
    const { servicio, repositorio } = crear();
    repositorio.linea.mockResolvedValue({
      id: 9,
      idProducto: 40,
      refProveedor: 'R40',
      descripcion: '',
      cantidad: '1',
      precioSinIva: '100',
      descuento: '0',
      iva: '19',
    });
    const antes = vi.fn();
    const r = await servicio.aplicarPedido(
      USUARIO,
      1,
      [
        { idProducto: 40, cantidad: '12', precio: '95.5' },
        { idProducto: 41, cantidad: '6', precio: '1000' },
        { idProducto: 42, cantidad: '0', precio: '1' },
      ],
      TODOS,
      antes,
    );
    expect(r).toEqual({ agregadas: 1, cambiadas: 1, quitadas: 0 });
    expect(antes).toHaveBeenCalledOnce();
    expect(repositorio.actualizarLinea).toHaveBeenCalledWith(
      'TX',
      1,
      9,
      expect.objectContaining({ cantidad: '12', descuento: '0', precioSinIva: '95.5' }),
    );
    expect(repositorio.insertarLinea).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({ cantidad: '6', precioSinIva: '1000', descuento: '0' }),
    );
    const quitar = await servicio.aplicarPedido(
      USUARIO,
      1,
      [{ idProducto: 40, cantidad: '0', precio: '95.5' }],
      TODOS,
    );
    expect(quitar.quitadas).toBe(1);
    expect(repositorio.borrarLinea).toHaveBeenCalledWith('TX', 1, 9);
    expect(repositorio.renumerarLineas).toHaveBeenCalled();
  });
});

describe('OrdenesCompraEdicionService: almacén', () => {
  it('compras por almacén sin "cualquiera": el almacén asignado por defecto; sin asignado, 409', async () => {
    const { servicio, repositorio, alcances, almacenes } = crear();
    const SIN_CUALQUIERA = (p: string) => TODOS(p) && p !== 'integros.almacenes.cualquiera';
    alcances.comprasPorAlmacen.mockResolvedValue(true);
    almacenes.permitidosDeUsuario.mockResolvedValue([2, 3]);
    await servicio.crear(USUARIO, { idProveedor: 136 }, SIN_CUALQUIERA);
    expect(repositorio.guardarAlmacen).toHaveBeenCalledWith('TX', 1, 2);
    await expect(
      servicio.crear(USUARIO, { idProveedor: 136, idAlmacen: 9 }, SIN_CUALQUIERA),
    ).rejects.toBeInstanceOf(BadRequestException);
    almacenes.permitidosDeUsuario.mockResolvedValue([]);
    await expect(
      servicio.crear(USUARIO, { idProveedor: 136 }, SIN_CUALQUIERA),
    ).rejects.toMatchObject(error(/Configura un almacén/));
  });
});

describe('OrdenesCompraEdicionService: validar', () => {
  it('numera con muguet (PO + aamm), registra el evento y renombra la carpeta después', async () => {
    const { servicio, repositorio, documentos } = crear();
    const r = await servicio.validar(USUARIO, 1, {}, TODOS);
    expect(r).toEqual({ id: 1, ref: 'PO2612-0003', estado: 'validada' });
    expect(repositorio.siguienteRef).toHaveBeenCalledWith('TX', 'PO', '2612', 1);
    expect(repositorio.validar).toHaveBeenCalledWith(
      'TX',
      1,
      'PO2612-0003',
      7,
      '2026-12-04 10:30:00',
    );
    expect(repositorio.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        codigo: 'AC_ORDER_SUPPLIER_VALIDATE',
        etiqueta: 'Pedido PO2612-0003 validado',
      }),
    );
    expect(documentos.renombrarCarpeta).toHaveBeenCalledWith(
      expect.objectContaining({ subcarpeta: '(PROV1)' }),
      'PO2612-0003',
      1,
    );
  });

  it('regresión: una ref que ya existe no se guarda (integros no revisaba lo que daba la numeración)', async () => {
    const { servicio, repositorio } = crear();
    repositorio.refExiste.mockResolvedValue(true);
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(ConflictException);
    expect(repositorio.validar).not.toHaveBeenCalled();
  });

  it('otra numeración configurada: 409 (se valida en Dolibarr)', async () => {
    const { servicio } = crear(
      {},
      { constantes: { COMMANDE_SUPPLIER_ADDON_NUMBER: 'mod_commande_fournisseur_orchidee' } },
    );
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toMatchObject(
      error(/ERP clásico/),
    );
  });

  it('sin líneas o con un producto que ya no se compra: 409', async () => {
    const { servicio, repositorio } = crear();
    repositorio.lineas.mockResolvedValueOnce([]);
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toMatchObject(
      error(/no tiene líneas/),
    );
    repositorio.lineas.mockResolvedValueOnce([
      { id: 9, idProducto: 40, ref: 'P40', seCompra: false },
    ]);
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toMatchObject(error(/P40/));
  });

  it('regresión: validar y aprobar en un paso aprueba (el botón de integros solo validaba)', async () => {
    const { servicio, repositorio } = crear();
    const r = await servicio.validar(USUARIO, 1, { aprobar: true }, TODOS);
    expect(r.estado).toBe('aprobada');
    expect(repositorio.aprobar).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({ nivel: 1, idUsuario: 7, queda: 2 }),
    );
  });

  it('una orden que ya no está en borrador: 409 sin numerar', async () => {
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO2612-0001' });
    await expect(servicio.validar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(ConflictException);
    expect(repositorio.siguienteRef).not.toHaveBeenCalled();
  });
});

describe('OrdenesCompraEdicionService: aprobar, rechazar, borrador y borrar', () => {
  it('regresión: aprobar una orden que no está validada es 409 (integros repetía la aprobación)', async () => {
    const { servicio, repositorio } = crear({ estado: 2, ref: 'PO2612-0001' });
    await expect(servicio.aprobar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(ConflictException);
    expect(repositorio.aprobar).not.toHaveBeenCalled();
    expect(repositorio.registrarEvento).not.toHaveBeenCalled();
  });

  it('si otro la cambió entre la lectura y la escritura: 409', async () => {
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO2612-0001' });
    repositorio.aprobar.mockResolvedValue(false);
    await expect(servicio.aprobar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(ConflictException);
  });

  it('regresión: segundo nivel exige approve2 y otro usuario (integros: approuver y el mismo)', async () => {
    const opciones = { constantes: { SUPPLIER_ORDER_3_STEPS_TO_BE_APPROVED: '500' } };
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO1', idAprobo: 7 }, opciones);
    await expect(servicio.aprobar(USUARIO, 1, { nivel: 2 }, TODOS)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(servicio.aprobar(USUARIO, 1, { nivel: 2 }, () => true)).rejects.toMatchObject(
      error(/usuarios distintos/),
    );
    const r = await servicio.aprobar(OTRO, 1, { nivel: 2 }, () => true);
    expect(r.estado).toBe('aprobada');
    expect(repositorio.aprobar).toHaveBeenCalledWith(
      'TX',
      1,
      expect.objectContaining({ nivel: 2, queda: 2 }),
    );
  });

  it('doble aprobación: el primer nivel deja la orden validada', async () => {
    const opciones = { constantes: { SUPPLIER_ORDER_3_STEPS_TO_BE_APPROVED: '500' } };
    const { servicio } = crear({ estado: 1, ref: 'PO1' }, opciones);
    expect((await servicio.aprobar(USUARIO, 1, {}, TODOS)).estado).toBe('validada');
  });

  it('con stock al aprobar (INTEGROS_STOCK_INCREASE_ON_ORDER) se aprueba en Dolibarr: 409', async () => {
    const opciones = { constantes: { INTEGROS_STOCK_INCREASE_ON_ORDER: '1' } };
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO1' }, opciones);
    await expect(servicio.aprobar(USUARIO, 1, {}, TODOS)).rejects.toMatchObject(
      error(/ERP clásico/),
    );
    expect(repositorio.aprobar).not.toHaveBeenCalled();
  });

  it('regresión: solo se rechaza una validada (integros rechazaba cualquier estado)', async () => {
    const { servicio, repositorio } = crear({ estado: 5, ref: 'PO1' });
    await expect(servicio.rechazar(USUARIO, 1, {}, TODOS)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repositorio.rechazar).not.toHaveBeenCalled();
  });

  it('el motivo del rechazo queda en la nota del evento', async () => {
    const opciones = { constantes: { MAIN_AGENDA_ACTIONAUTO_ORDER_SUPPLIER_REFUSE: '1' } };
    const { servicio, repositorio } = crear({ estado: 1, ref: 'PO1' }, opciones);
    await servicio.rechazar(USUARIO, 1, { motivo: 'Precio alto' }, TODOS);
    expect(repositorio.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ nota: 'Pedido PO1 rechazado\nMotivo: Precio alto' }),
    );
  });

  it('regresión: volver a borrador exige permiso y no se hace si la orden movió stock', async () => {
    const { servicio } = crear({ estado: 2, ref: 'PO1' });
    await expect(
      servicio.aBorrador(USUARIO, 1, (p) => p === 'fournisseur.commande.creer'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const conStock = crear({ estado: 2, ref: 'PO1' }, { movimientos: true });
    await expect(conStock.servicio.aBorrador(USUARIO, 1, TODOS)).rejects.toMatchObject(
      error(/inventario/),
    );
    expect(conStock.repositorio.aBorrador).not.toHaveBeenCalled();
  });

  it('regresión: no se borra una orden aprobada (integros borraba en cualquier estado)', async () => {
    const { servicio, repositorio } = crear({ estado: 2, ref: 'PO1' });
    await expect(servicio.borrar(USUARIO, 1, TODOS)).rejects.toBeInstanceOf(ConflictException);
    expect(repositorio.borrar).not.toHaveBeenCalled();
  });

  it('una rechazada solo la borra quien tiene supprimer; luego se borra su carpeta', async () => {
    const { servicio, repositorio, documentos } = crear({ estado: 9, ref: 'PO1' });
    await expect(
      servicio.borrar(USUARIO, 1, (p) => p === 'fournisseur.commande.creer'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await servicio.borrar(USUARIO, 1, TODOS);
    expect(repositorio.borrar).toHaveBeenCalledWith('TX', 1);
    expect(documentos.eliminarCarpeta).toHaveBeenCalledWith(
      expect.objectContaining({ subcarpeta: 'PO1' }),
      1,
    );
  });

  it('acciones de la ficha según estado y permisos', async () => {
    const { servicio } = crear();
    const borrador = await servicio.acciones(
      USUARIO,
      { estadoDolibarr: 0, aprobadaPor: null, aprobada2Por: null, subtotal: '100' },
      TODOS,
    );
    expect(borrador).toMatchObject({
      editar: true,
      validar: true,
      validarYAprobar: true,
      aprobar: false,
      borrar: true,
    });
    const validada = await servicio.acciones(
      USUARIO,
      { estadoDolibarr: 1, aprobadaPor: null, aprobada2Por: null, subtotal: '100' },
      (p) => p === 'fournisseur.commande.lire',
    );
    expect(validada).toMatchObject({
      editar: false,
      aprobar: false,
      rechazar: false,
      aBorrador: false,
    });
  });
});
