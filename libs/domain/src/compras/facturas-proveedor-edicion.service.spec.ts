import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { DatosFotoFactura } from './factura-proveedor-auditoria.js';
import type {
  FacturaBloqueada,
  LineaOrdenFacturar,
  OrdenParaFacturar,
} from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const CREAR = (p: string) => p === 'fournisseur.facture.creer';
const CONSTANTES: Record<string, string> = {
  MAIN_MONNAIE: 'COP',
  MAIN_MODULE_AGENDA: '1',
  MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY: '1',
  MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_DELETE: '1',
};
// 2026-12-05 10:00 hora local.
const HOY = new Date(2026, 11, 5, 10, 0, 0);

const ORDEN: OrdenParaFacturar = {
  id: 7,
  ref: 'PO2612-0001',
  estado: 3,
  facturada: false,
  idProveedor: 136,
  refProveedor: 'COT-1',
  condicionPago: 3,
  modoPago: 2,
  cuenta: 1,
  proyecto: null,
  moneda: 'COP',
  tasaMoneda: '1',
  almacen: '2',
  centroCostos: null,
};
const linea = (id: number, l: Partial<LineaOrdenFacturar> = {}): LineaOrdenFacturar => ({
  id,
  rang: id,
  idProducto: 40 + id,
  refProducto: `P${id}`,
  nombreProducto: `Producto ${id}`,
  descripcion: null,
  refProveedor: `R${id}`,
  cantidad: '100',
  precio: '1000',
  descuento: '0',
  iva: '19',
  tipo: 0,
  infoBits: 0,
  codigoEspecial: 0,
  unidad: null,
  fechaInicio: null,
  fechaFin: null,
  ...l,
});
const FACTURA: FacturaBloqueada = {
  id: 82,
  ref: '(PROV82)',
  refProveedor: 'FV-100',
  estado: 0,
  idProveedor: 136,
  fecha: '2026-12-01',
  vencimiento: '2026-12-31',
  condicionPago: 3,
};
const foto = (d: Partial<DatosFotoFactura> = {}): DatosFotoFactura => ({
  ref: '(PROV82)',
  refProveedor: 'FV-100',
  etiqueta: null,
  proveedor: 'Prov',
  tipo: 0,
  estado: 0,
  pagada: false,
  codigoCierre: null,
  notaCierre: null,
  fecha: '2026-12-01',
  vencimiento: '2026-12-31',
  condicionPago: '',
  modoPago: '',
  cuenta: '',
  proyecto: '',
  facturaOrigen: '',
  autoliquidacionIva: false,
  incoterms: '',
  modoTransporte: '',
  moneda: 'COP',
  tasaMoneda: '1',
  modeloPdf: null,
  notaPublica: null,
  notaPrivada: null,
  totalSinIva: '0',
  totalIva: '0',
  totalConIva: '0',
  extras: null,
  lineas: [],
  pagos: [],
  descuentos: [],
  movimientosStock: [],
  notasCredito: [],
  vinculos: [],
  correos: [],
  enlaces: [],
  ...d,
});

function crear(
  opciones: {
    orden?: Partial<OrdenParaFacturar> | null;
    lineas?: LineaOrdenFacturar[];
    recibido?: Array<[number, string]>;
    facturado?: Array<[string, string]>;
    factura?: Partial<FacturaBloqueada> | null;
    constantes?: Record<string, string>;
    porAlmacen?: boolean;
  } = {},
) {
  const orden = opciones.orden === null ? null : { ...ORDEN, ...opciones.orden };
  const factura = opciones.factura === null ? null : { ...FACTURA, ...opciones.factura };
  const repositorio = {
    bloquearOrden: vi.fn().mockResolvedValue(orden),
    lineasOrden: vi.fn().mockResolvedValue(opciones.lineas ?? [linea(4), linea(5)]),
    recibidoPorLinea: vi.fn().mockResolvedValue(new Map(opciones.recibido ?? [])),
    facturadoDeOrden: vi.fn().mockResolvedValue(new Map(opciones.facturado ?? [])),
    proveedor: vi.fn().mockResolvedValue({
      id: 136,
      nombre: 'Prov',
      condicionPago: null,
      modoPago: null,
      ciiuPrincipal: null,
    }),
    ciiuProveedor: vi.fn().mockResolvedValue(['8430']),
    // 3: fin de mes a 30 días; 2: 30 días.
    condicionPago: vi.fn(async (_tx: unknown, id: number) =>
      id === 3
        ? { tipo: 1, dias: 30, desplazamiento: 0 }
        : id === 2
          ? { tipo: 0, dias: 30, desplazamiento: 0 }
          : null,
    ),
    modoPagoExiste: vi.fn().mockResolvedValue(true),
    cuentaExiste: vi.fn().mockResolvedValue(true),
    refProveedorUsada: vi.fn().mockResolvedValue(null),
    opcionesPago: vi.fn().mockResolvedValue({ condiciones: [], modos: [], cuentas: [] }),
    cabeceraEditable: vi.fn().mockResolvedValue({}),
    crear: vi.fn().mockResolvedValue({ id: 82, ref: '(PROV82)' }),
    vincularOrden: vi.fn(),
    insertarLinea: vi.fn().mockResolvedValue(1),
    recalcularTotales: vi.fn(),
    insertarExtras: vi.fn(),
    bloquear: vi.fn().mockResolvedValue(factura),
    actualizarCabecera: vi.fn(),
    borrar: vi.fn().mockResolvedValue(true),
    registrarEvento: vi.fn().mockResolvedValue(900),
    registrarAuditoria: vi.fn(),
    definicionesExtras: vi.fn().mockResolvedValue({
      cabecera: [
        { nombre: 'retefuente', etiqueta: 'Retefuente', tipo: 'double', visible: false },
        { nombre: 'ibua', etiqueta: 'IBUA', tipo: 'double', visible: true },
        { nombre: 'fk_almacen_compra', etiqueta: 'Almacén', tipo: 'sellist', visible: true },
        { nombre: 'total', etiqueta: 'Total', tipo: 'double', visible: true, calculado: true },
      ].map((d) => ({ calculado: false, ...d })),
      linea: [],
      listas: new Map(),
    }),
    datosFoto: vi.fn().mockResolvedValue(foto()),
  };
  const valores = { ...CONSTANTES, ...opciones.constantes };
  const constantes = {
    valores: vi.fn(async (claves: string[]) => new Map(claves.map((k) => [k, valores[k] ?? '']))),
  };
  const alcances = {
    alcance: vi.fn().mockResolvedValue({ entidad: 1, comercial: null, almacenes: null }),
    comprasPorAlmacen: vi.fn().mockResolvedValue(opciones.porAlmacen ?? false),
  };
  const almacenes = { permitidosDeUsuario: vi.fn().mockResolvedValue([9]) };
  const documentos = { eliminarCarpeta: vi.fn() };
  const servicio = new FacturasProveedorEdicionService(
    repositorio as never,
    { ficha: vi.fn().mockResolvedValue(factura ? { id: 82 } : null) } as never,
    { ficha: vi.fn().mockResolvedValue(orden ? { id: 7 } : null) } as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    constantes as never,
    alcances as never,
    almacenes as never,
    documentos as never,
    { ahora: () => HOY },
  );
  return { servicio, repositorio, documentos };
}

const ENTRADA = {
  refProveedor: 'FV-100',
  fecha: '2026-12-01',
  condicionPago: 3,
  modoPago: 2,
  cuenta: 1,
  lineas: [
    { idLinea: 4, cantidad: '40' },
    { idLinea: 5, cantidad: '2,5' },
  ],
};

describe('FacturasProveedorEdicionService', () => {
  describe('acciones', () => {
    it('editar y eliminar solo en borrador; eliminar con creer solo si la ref. es provisional', () => {
      const { servicio } = crear();
      expect(servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)' }, CREAR)).toEqual({
        editar: true,
        eliminar: true,
      });
      expect(servicio.acciones(USUARIO, { estado: 'borrador', ref: 'FP-1' }, CREAR)).toEqual({
        editar: true,
        eliminar: false,
      });
      expect(servicio.acciones(USUARIO, { estado: 'validada', ref: '(PROV1)' }, CREAR)).toEqual({
        editar: false,
        eliminar: false,
      });
      expect(
        servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)' }, () => false),
      ).toEqual({ editar: false, eliminar: false });
    });
  });

  it('accionesOrden: crear la factura con la orden aprobada o más, no facturada', () => {
    const { servicio } = crear();
    const o = (estadoDolibarr: number, facturada = false) => ({ estadoDolibarr, facturada });
    expect(servicio.accionesOrden(USUARIO, o(3), CREAR)).toEqual({ crearFactura: true });
    expect(servicio.accionesOrden(USUARIO, o(1), CREAR).crearFactura).toBe(false);
    expect(servicio.accionesOrden(USUARIO, o(6), CREAR).crearFactura).toBe(false);
    expect(servicio.accionesOrden(USUARIO, o(5, true), CREAR).crearFactura).toBe(false);
    expect(servicio.accionesOrden(USUARIO, o(5), () => false).crearFactura).toBe(false);
  });

  describe('propuesta', () => {
    it('propone lo recibido aún sin facturar (corrige integros, que copia lo pedido)', async () => {
      const { servicio } = crear({ recibido: [[4, '40']] });
      const p = await servicio.propuesta(USUARIO, 7, CREAR);
      expect(p.sinRecepciones).toBe(false);
      expect(p.lineas.map((l) => [l.idLinea, l.propuesta])).toEqual([
        [4, '40'],
        [5, '0'],
      ]);
      expect(p.cabecera).toMatchObject({ fecha: '2026-12-05', condicionPago: 3, modoPago: 2 });
      expect(p.ciius).toEqual(['8430']);
    });

    it('descuenta lo ya facturado, repartido entre las líneas del mismo producto', async () => {
      const { servicio } = crear({
        lineas: [linea(4, { idProducto: 40 }), linea(5, { idProducto: 40 })],
        recibido: [
          [4, '100'],
          [5, '30'],
        ],
        facturado: [['p:40', '110']],
      });
      const p = await servicio.propuesta(USUARIO, 7, CREAR);
      expect(p.lineas.map((l) => [l.facturado, l.propuesta])).toEqual([
        ['100', '0'],
        ['10', '20'],
      ]);
    });

    it('sin recepciones propone lo pedido y no facturado', async () => {
      const { servicio } = crear({ facturado: [['p:44', '30']] });
      const p = await servicio.propuesta(USUARIO, 7, CREAR);
      expect(p.sinRecepciones).toBe(true);
      expect(p.lineas.map((l) => l.propuesta)).toEqual(['70', '100']);
    });

    it('rechaza la orden que no está aprobada o ya está facturada', async () => {
      await expect(
        crear({ orden: { estado: 1 } }).servicio.propuesta(USUARIO, 7, CREAR),
      ).rejects.toMatchObject(error(/aprobada, pedida o recibida/));
      await expect(
        crear({ orden: { facturada: true } }).servicio.propuesta(USUARIO, 7, CREAR),
      ).rejects.toMatchObject(error(/ya está marcada como facturada/));
    });

    it('sin permiso de crear: 403', async () => {
      await expect(crear().servicio.propuesta(USUARIO, 7, () => false)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('crearDesdeOrden', () => {
    it('crea el borrador con las líneas en el orden de la orden y la cantidad elegida', async () => {
      const { servicio, repositorio } = crear({
        lineas: [linea(4), linea(5, { precio: '12345.67', descuento: '10' })],
      });
      const r = await servicio.crearDesdeOrden(
        USUARIO,
        7,
        { ...ENTRADA, lineas: [...ENTRADA.lineas].reverse() },
        CREAR,
      );
      expect(r).toEqual({ id: 82, ref: '(PROV82)' });
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          idProveedor: 136,
          refProveedor: 'FV-100',
          fecha: '2026-12-01',
          // Fin de mes a 30 días desde el 1 de diciembre.
          vencimiento: '2026-12-31',
          condicionPago: 3,
          moneda: 'COP',
        }),
      );
      expect(repositorio.vincularOrden).toHaveBeenCalledWith('TX', 7, 82);
      const lineas = repositorio.insertarLinea.mock.calls.map(
        (c) => c[2] as Record<string, string>,
      );
      expect(lineas.map((l) => [l.cantidad, l.totalSinIva, l.totalIva, l.totalConIva])).toEqual([
        ['40', '40000', '7600', '47600'],
        ['2.5', '27777.76', '5277.77', '33055.53'],
      ]);
      expect(lineas[0]).toMatchObject({ refProveedor: 'R4', precioConIva: '1190' });
      expect(repositorio.recalcularTotales).toHaveBeenCalledWith('TX', 82, 7);
    });

    it('extrafields: sin compras por almacén no hereda la bodega; NULL en los del formulario', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR);
      expect(repositorio.insertarExtras).toHaveBeenCalledWith('TX', 82, {
        almacen: null,
        centroCostos: null,
        ciiu: '8430',
        enFormulario: ['ibua'],
      });
    });

    it('con compras por almacén usa el del usuario', async () => {
      const { servicio, repositorio } = crear({ porAlmacen: true });
      await servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR);
      expect(repositorio.insertarExtras).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ almacen: '9', enFormulario: ['ibua', 'fk_almacen_compra'] }),
      );
    });

    it('audita la creación: evento "creada (Factura)" y fila de auditoría', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR);
      expect(repositorio.registrarEvento).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          codigo: 'AC_BILL_SUPPLIER_MODIFY',
          etiqueta: 'Factura de proveedor (PROV82) creada (Factura)',
          nota: expect.stringMatching(
            /^Factura de proveedor \(PROV82\) - FV-100\nPestaña: Factura\nReferencia: \(vacío\) -> \(PROV82\)/,
          ),
          idTercero: null,
        }),
      );
      expect(repositorio.registrarAuditoria).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ idFactura: 82, idEvento: 900 }),
      );
    });

    it('sin la constante de la agenda no deja evento, pero sí la auditoría', async () => {
      const { servicio, repositorio } = crear({
        constantes: { MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY: '' },
      });
      await servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR);
      expect(repositorio.registrarEvento).not.toHaveBeenCalled();
      expect(repositorio.registrarAuditoria).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ idEvento: 0 }),
      );
    });

    it('rechaza la ref. del proveedor repetida con la factura que la usa', async () => {
      const { servicio, repositorio } = crear();
      repositorio.refProveedorUsada.mockResolvedValue('(PROV81)');
      await expect(servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR)).rejects.toMatchObject(
        error(/FV-100 ya está en la factura \(PROV81\) de Prov/),
      );
      expect(repositorio.crear).not.toHaveBeenCalled();
    });

    it.each([
      [{ refProveedor: '  ' }, /ref\. de la factura del proveedor es obligatoria/],
      [{ fecha: '2026-12-06' }, /no puede ser futura/],
      [{ lineas: [] }, /al menos una línea/],
      [{ lineas: [{ idLinea: 4, cantidad: '0' }] }, /mayor que cero/],
    ])('valida la entrada %#', async (cambio, patron) => {
      await expect(
        crear().servicio.crearDesdeOrden(USUARIO, 7, { ...ENTRADA, ...cambio }, CREAR),
      ).rejects.toMatchObject(error(patron));
    });

    it('rechaza líneas de otra orden o repetidas', async () => {
      const { servicio } = crear();
      await expect(
        servicio.crearDesdeOrden(
          USUARIO,
          7,
          { ...ENTRADA, lineas: [{ idLinea: 99, cantidad: '1' }] },
          CREAR,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        servicio.crearDesdeOrden(
          USUARIO,
          7,
          {
            ...ENTRADA,
            lineas: [
              { idLinea: 4, cantidad: '1' },
              { idLinea: 4, cantidad: '2' },
            ],
          },
          CREAR,
        ),
      ).rejects.toMatchObject(error(/repetida/));
    });

    it('pendientes en erp-node: otra moneda y centros de costos por bodega (409)', async () => {
      await expect(
        crear({ orden: { moneda: 'USD', tasaMoneda: '4000' } }).servicio.crearDesdeOrden(
          USUARIO,
          7,
          ENTRADA,
          CREAR,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        crear({
          constantes: { MAIN_INFO_COSTCENTER: '1', INTEGROS_CC_REGLAS: '1' },
        }).servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('la orden que no existe o no es visible: 404', async () => {
      await expect(
        crear({ orden: null }).servicio.crearDesdeOrden(USUARIO, 7, ENTRADA, CREAR),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('editarCabecera', () => {
    it('solo en borrador (corrige integros)', async () => {
      await expect(
        crear({ factura: { estado: 1 } }).servicio.editarCabecera(
          USUARIO,
          82,
          { etiqueta: 'x' },
          CREAR,
        ),
      ).rejects.toMatchObject(error(/no está en borrador/));
    });

    it('la ref. del proveedor no puede quedar vacía ni repetida', async () => {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.editarCabecera(USUARIO, 82, { refProveedor: '' }, CREAR),
      ).rejects.toBeInstanceOf(BadRequestException);
      repositorio.refProveedorUsada.mockResolvedValue('(PROV83)');
      await expect(
        servicio.editarCabecera(USUARIO, 82, { refProveedor: 'FV-200' }, CREAR),
      ).rejects.toMatchObject(error(/ya está en la factura \(PROV83\)/));
    });

    it('la fecha recalcula el vencimiento con la condición (setdatef)', async () => {
      const { servicio, repositorio } = crear();
      await servicio.editarCabecera(USUARIO, 82, { fecha: '2026-10-20' }, CREAR);
      // Fin de mes de (20/10 + 30 días = 19/11).
      expect(repositorio.actualizarCabecera).toHaveBeenCalledWith(
        'TX',
        82,
        { fecha: '2026-10-20', vencimiento: '2026-11-30' },
        7,
      );
    });

    it('sin vencimiento, la fecha no lo calcula', async () => {
      const { servicio, repositorio } = crear({ factura: { vencimiento: null } });
      await servicio.editarCabecera(USUARIO, 82, { fecha: '2026-11-15' }, CREAR);
      expect(repositorio.actualizarCabecera).toHaveBeenCalledWith(
        'TX',
        82,
        { fecha: '2026-11-15' },
        7,
      );
    });

    it('la condición recalcula el vencimiento (setconditions)', async () => {
      const { servicio, repositorio } = crear({ factura: { fecha: '2026-11-20' } });
      await servicio.editarCabecera(USUARIO, 82, { condicionPago: 2 }, CREAR);
      expect(repositorio.actualizarCabecera).toHaveBeenCalledWith(
        'TX',
        82,
        { condicionPago: 2, vencimiento: '2026-12-20' },
        7,
      );
    });

    it('el vencimiento anterior a la fecha queda en la fecha', async () => {
      const { servicio, repositorio } = crear();
      await servicio.editarCabecera(USUARIO, 82, { vencimiento: '2026-11-01' }, CREAR);
      expect(repositorio.actualizarCabecera).toHaveBeenCalledWith(
        'TX',
        82,
        { vencimiento: '2026-12-01' },
        7,
      );
    });

    it('audita "modificada (Factura)" solo si la foto cambió', async () => {
      const { servicio, repositorio } = crear();
      repositorio.datosFoto
        .mockResolvedValueOnce(foto())
        .mockResolvedValueOnce(foto({ etiqueta: 'Compra' }));
      await servicio.editarCabecera(USUARIO, 82, { etiqueta: 'Compra' }, CREAR);
      expect(repositorio.registrarEvento).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          etiqueta: 'Factura de proveedor (PROV82) modificada (Factura)',
          nota: 'Factura de proveedor (PROV82) - FV-100\nPestaña: Factura\nEtiqueta: (vacío) -> Compra',
        }),
      );

      const otro = crear();
      await otro.servicio.editarCabecera(USUARIO, 82, { etiqueta: '' }, CREAR);
      expect(otro.repositorio.registrarEvento).not.toHaveBeenCalled();
      expect(otro.repositorio.registrarAuditoria).not.toHaveBeenCalled();
    });

    it('rechaza la condición de pago que no existe', async () => {
      await expect(
        crear().servicio.editarCabecera(USUARIO, 82, { condicionPago: 99 }, CREAR),
      ).rejects.toMatchObject(error(/condición de pago no existe/));
    });
  });

  describe('borrar', () => {
    it('borra el borrador, deja el evento de Dolibarr y la auditoría, y quita la carpeta', async () => {
      const { servicio, repositorio, documentos } = crear();
      await expect(servicio.borrar(USUARIO, 82, CREAR)).resolves.toEqual({
        ok: true,
        ref: '(PROV82)',
      });
      expect(repositorio.registrarEvento).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          codigo: 'AC_BILL_SUPPLIER_DELETE',
          etiqueta: 'Factura de proveedor eliminada',
          idTercero: 136,
        }),
      );
      const fila = repositorio.registrarAuditoria.mock.calls[0][1] as { cambios: string };
      expect(JSON.parse(fila.cambios)).toContainEqual({
        campo: 'ref',
        etiqueta: 'Referencia',
        antes: '(PROV82)',
        despues: '',
      });
      expect(documentos.eliminarCarpeta).toHaveBeenCalledWith(
        expect.objectContaining({ modulo: 'fournisseur/facture/2/8', subcarpeta: '(PROV82)' }),
        1,
      );
    });

    it('con la ref. definitiva exige el permiso de eliminar', async () => {
      const { servicio, repositorio } = crear({ factura: { ref: 'FP2612-0001' } });
      await expect(servicio.borrar(USUARIO, 82, CREAR)).rejects.toBeInstanceOf(ForbiddenException);
      expect(repositorio.borrar).not.toHaveBeenCalled();
      await expect(
        servicio.borrar(USUARIO, 82, (p) => p === 'fournisseur.facture.supprimer'),
      ).resolves.toMatchObject({ ok: true });
    });

    it('no borra la factura validada', async () => {
      await expect(
        crear({ factura: { estado: 1 } }).servicio.borrar(USUARIO, 82, CREAR),
      ).rejects.toMatchObject(error(/Solo se puede eliminar una factura en borrador/));
    });

    it('si falla la carpeta de documentos, la factura igual queda borrada', async () => {
      const { servicio, documentos } = crear();
      documentos.eliminarCarpeta.mockRejectedValue(new Error('EACCES'));
      await expect(servicio.borrar(USUARIO, 82, CREAR)).resolves.toMatchObject({ ok: true });
    });
  });
});
