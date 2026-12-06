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
  tipo: 0,
  idOrigen: null,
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
    clasificacion?: number;
    origen?: Record<string, unknown> | null;
    otrasNotas?: Array<Record<string, unknown>>;
    lineasNota?: Array<Record<string, unknown>>;
    anulaciones?: Array<{ id: number; ref: string; estado: number }>;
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
      cuenta: null,
    }),
    proveedorElegible: vi.fn().mockResolvedValue(true),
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
    cambiarCiiu: vi.fn(),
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
    contarLineas: vi.fn().mockResolvedValue({ cantidad: 2, rangMax: 2 }),
    productoFactura: vi.fn().mockResolvedValue({
      id: 15,
      ref: 'P15',
      nombre: 'Gelatina',
      descripcion: 'Gelatina',
      tipo: 0,
      unidad: null,
      refProveedor: 'GEL-1',
      precioAnterior: { precio: '5000', iva: '19' },
    }),
    ivaPlantilla: vi.fn().mockResolvedValue({
      ref: 'P15',
      ivaProducto: '19',
      ivaCuenta: '0.19',
      ivaGravada: '0.19',
      clasificacion: 'Responsable de IVA',
    }),
    insertarExtrasLinea: vi.fn(),
    precioAnterior: vi.fn(),
    ajustarPrecioLinea: vi.fn(),
    lineaFactura: vi.fn().mockResolvedValue({
      id: 301,
      idProducto: 15,
      descripcion: 'Gelatina',
      refProveedor: 'GEL-1',
      cantidad: '40',
      precio: '5256',
      descuento: '0',
      iva: '19',
      tipo: 0,
      unidad: null,
      infoBits: 0,
      rang: 1,
    }),
    actualizarLinea: vi.fn(),
    borrarLinea: vi.fn().mockResolvedValue(true),
    sumarImpuestosAdicionales: vi.fn().mockResolvedValue(undefined),
    proveedorEnLinea: vi
      .fn()
      .mockResolvedValue({ existe: true, contiene: true, nombre: 'Lácteos' }),
    guardarLineaFactura: vi.fn(),
    facturaOrigenNota: vi.fn().mockResolvedValue(
      opciones.origen === null
        ? null
        : {
            id: 50,
            ref: 'SI2612-0007',
            refProveedor: 'FV-50',
            tipo: 0,
            estado: 1,
            idProveedor: 136,
            condicionPago: 3,
            modoPago: 2,
            cuenta: 1,
            proyecto: null,
            totalSinIva: '210000',
            cuentaCobro: false,
            ciiu: '8430',
            almacen: null,
            centroCostos: null,
            ...opciones.origen,
          },
    ),
    lineasOrigenNota: vi.fn().mockResolvedValue([
      {
        id: 501,
        idProducto: 15,
        etiqueta: 'Gelatina',
        descripcion: 'Gelatina',
        refProveedor: 'GEL-1',
        cantidad: '10',
        iva: '19',
        tipo: 0,
        descuento: '0',
        precio: '20000',
        fechaInicio: null,
        fechaFin: null,
        codigoEspecial: 0,
        infoBits: 0,
        totalSinIva: '200000',
        totalIva: '38000',
        totalConIva: '238000',
        unidad: null,
      },
      {
        id: 502,
        idProducto: null,
        etiqueta: null,
        descripcion: 'Flete',
        refProveedor: null,
        cantidad: '1',
        iva: '0',
        tipo: 1,
        descuento: '0',
        precio: '10000',
        fechaInicio: null,
        fechaFin: null,
        codigoEspecial: 0,
        infoBits: 0,
        totalSinIva: '10000',
        totalIva: '0',
        totalConIva: '10000',
        unidad: null,
      },
    ]),
    lineasDeNotas: vi.fn().mockResolvedValue(opciones.otrasNotas ?? []),
    lineasDeNota: vi.fn().mockResolvedValue(opciones.lineasNota ?? []),
    copiarExtrasLineaNota: vi.fn(),
    notasDeAnulacion: vi.fn().mockResolvedValue(opciones.anulaciones ?? []),
    vincularAnulacion: vi.fn(),
    anteponerNotaPrivada: vi.fn(),
    lineasDeProductos: vi.fn().mockResolvedValue([
      {
        id: 301,
        idProducto: 15,
        cantidad: '40',
        precio: '5840',
        descuento: '10',
        iva: '19',
        descripcion: 'Gelatina',
        precioNeto: '5256.00',
      },
      {
        id: 302,
        idProducto: 17,
        cantidad: '5',
        precio: '1000',
        descuento: '0',
        iva: '5',
        descripcion: 'Avena',
        precioNeto: '1000.00',
      },
    ]),
  };
  const retenciones = {
    constantesEmpresa: vi.fn().mockResolvedValue(new Map()),
    recalcular: vi.fn(),
  };
  const datosRetenciones = {
    factura: vi
      .fn()
      .mockResolvedValue({ idProveedor: 136, cuentaCobro: false, tipo: factura?.tipo ?? 0 }),
    proveedor: vi.fn().mockResolvedValue({ clasificacion: opciones.clasificacion ?? 2 }),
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
  const ordenes = {
    ficha: vi.fn().mockResolvedValue(orden ? { id: 7 } : null),
    buscarProveedores: vi.fn().mockResolvedValue([{ id: 136, nombre: 'Prov' }]),
  };
  const servicio = new FacturasProveedorEdicionService(
    repositorio as never,
    {
      ficha: vi.fn().mockResolvedValue(factura ? { id: 82 } : null),
      origenesNota: vi.fn(async (idProveedor: number) => [
        {
          id: 50,
          ref: 'SI50',
          refProveedor: 'FV-9',
          fecha: '2026-12-01',
          total: '100.00',
          soporte: false,
          idProveedor,
        },
      ]),
    } as never,
    ordenes as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    constantes as never,
    alcances as never,
    almacenes as never,
    documentos as never,
    { ahora: () => HOY },
    retenciones as never,
    datosRetenciones as never,
  );
  return { servicio, repositorio, documentos, retenciones, ordenes, alcances };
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
        lineas: true,
        notaCredito: false,
        anularConNota: false,
      });
      expect(servicio.acciones(USUARIO, { estado: 'borrador', ref: 'FP-1' }, CREAR)).toEqual({
        editar: true,
        eliminar: false,
        lineas: true,
        notaCredito: false,
        anularConNota: false,
      });
      expect(servicio.acciones(USUARIO, { estado: 'validada', ref: '(PROV1)' }, CREAR)).toEqual({
        editar: false,
        eliminar: false,
        lineas: false,
        notaCredito: false,
        anularConNota: false,
      });
      expect(
        servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)' }, () => false),
      ).toEqual({
        editar: false,
        eliminar: false,
        lineas: false,
        notaCredito: false,
        anularConNota: false,
      });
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

  describe('crear sin orden', () => {
    const SIN_ORDEN = {
      idProveedor: 136,
      refProveedor: 'FV-400',
      fecha: '2026-12-01',
      condicionPago: 2,
      modoPago: 7,
      cuenta: null,
    };

    it('crea solo la cabecera: sin proyecto, sin vínculo y sin líneas', async () => {
      const { servicio, repositorio } = crear();
      await expect(servicio.crear(USUARIO, SIN_ORDEN, CREAR)).resolves.toEqual({
        id: 82,
        ref: '(PROV82)',
      });
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          idProveedor: 136,
          refProveedor: 'FV-400',
          // 30 días desde el 1 de diciembre.
          vencimiento: '2026-12-31',
          proyecto: null,
          moneda: 'COP',
          tasaMoneda: '1',
        }),
      );
      expect(repositorio.vincularOrden).not.toHaveBeenCalled();
      expect(repositorio.insertarLinea).not.toHaveBeenCalled();
      expect(repositorio.recalcularTotales).toHaveBeenCalledWith('TX', 82, 7);
      expect(repositorio.insertarExtras).toHaveBeenCalledWith('TX', 82, {
        almacen: null,
        centroCostos: null,
        ciiu: '8430',
        enFormulario: ['ibua'],
      });
      expect(repositorio.registrarAuditoria).toHaveBeenCalled();
    });

    it('con línea: el proveedor debe estar en ella y la línea queda en la factura', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crear(USUARIO, { ...SIN_ORDEN, idLinea: 234 }, CREAR);
      expect(repositorio.proveedorEnLinea).toHaveBeenCalledWith('TX', 234, 136, 1);
      expect(repositorio.guardarLineaFactura).toHaveBeenCalledWith('TX', 82, 234);

      repositorio.guardarLineaFactura.mockClear();
      repositorio.proveedorEnLinea.mockResolvedValue({
        existe: true,
        contiene: false,
        nombre: 'Lácteos',
      });
      await expect(
        servicio.crear(USUARIO, { ...SIN_ORDEN, idLinea: 234 }, CREAR),
      ).rejects.toMatchObject(error(/Prov no está en la línea Lácteos/));
      repositorio.proveedorEnLinea.mockResolvedValue({
        existe: false,
        contiene: false,
        nombre: null,
      });
      await expect(
        servicio.crear(USUARIO, { ...SIN_ORDEN, idLinea: 999 }, CREAR),
      ).rejects.toMatchObject(error(/La línea no existe/));
      expect(repositorio.guardarLineaFactura).not.toHaveBeenCalled();
    });

    it('sin línea no la guarda', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crear(USUARIO, SIN_ORDEN, CREAR);
      expect(repositorio.proveedorEnLinea).not.toHaveBeenCalled();
      expect(repositorio.guardarLineaFactura).not.toHaveBeenCalled();
    });

    it('el proveedor debe ser un proveedor activo que el usuario pueda ver', async () => {
      const { servicio, repositorio } = crear();
      repositorio.proveedorElegible.mockResolvedValue(false);
      await expect(servicio.crear(USUARIO, SIN_ORDEN, CREAR)).rejects.toMatchObject(
        error(/El proveedor no existe o no está activo/),
      );
      expect(repositorio.crear).not.toHaveBeenCalled();
    });

    it('exige el proveedor y la ref.; la fecha no puede ser futura', async () => {
      const { servicio } = crear();
      await expect(
        servicio.crear(USUARIO, { ...SIN_ORDEN, idProveedor: undefined }, CREAR),
      ).rejects.toMatchObject(error(/Elija el proveedor/));
      await expect(
        servicio.crear(USUARIO, { ...SIN_ORDEN, refProveedor: ' ' }, CREAR),
      ).rejects.toMatchObject(error(/obligatoria/));
      await expect(
        servicio.crear(USUARIO, { ...SIN_ORDEN, fecha: '2027-01-01' }, CREAR),
      ).rejects.toMatchObject(error(/no puede ser futura/));
    });

    it('con compras por almacén responde 409 (sigue en Dolibarr)', async () => {
      const { servicio } = crear({ porAlmacen: true });
      await expect(servicio.crear(USUARIO, SIN_ORDEN, CREAR)).rejects.toMatchObject(
        error(/compras por almacén/),
      );
    });

    it('el formulario propone la condición, el modo y la cuenta del proveedor', async () => {
      const { servicio, repositorio } = crear();
      repositorio.proveedor.mockResolvedValue({
        id: 136,
        nombre: 'Prov',
        condicionPago: 2,
        modoPago: 7,
        ciiuPrincipal: null,
        cuenta: 3,
      });
      await expect(servicio.nueva(USUARIO, 136, CREAR)).resolves.toMatchObject({
        idProveedor: 136,
        cabecera: { refProveedor: '', condicionPago: 2, modoPago: 7, cuenta: 3 },
        ciius: ['8430'],
      });
    });

    it('buscar proveedores exige crear facturas y dos letras', async () => {
      const { servicio, ordenes } = crear();
      await expect(servicio.buscarProveedores(USUARIO, 'a', CREAR)).resolves.toEqual([]);
      await expect(servicio.buscarProveedores(USUARIO, 'pro', CREAR)).resolves.toHaveLength(1);
      expect(ordenes.buscarProveedores).toHaveBeenCalledWith('pro', expect.anything());
      await expect(servicio.buscarProveedores(USUARIO, 'pro', () => false)).rejects.toThrow();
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

    it('el CIIU aplicado se guarda y recalcula las retenciones (update_extras)', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await servicio.editarCabecera(USUARIO, 82, { ciiu: '8430' }, CREAR);
      expect(repositorio.cambiarCiiu).toHaveBeenCalledWith('TX', 82, '8430');
      expect(retenciones.recalcular).toHaveBeenCalledWith('TX', 82, 1, expect.any(Map));
      expect(retenciones.constantesEmpresa).toHaveBeenCalled();
    });

    it('el CIIU vacío o -1 queda sin elegir', async () => {
      const { servicio, repositorio } = crear();
      await servicio.editarCabecera(USUARIO, 82, { ciiu: '-1' }, CREAR);
      await servicio.editarCabecera(USUARIO, 82, { ciiu: null }, CREAR);
      expect(repositorio.cambiarCiiu).toHaveBeenNthCalledWith(1, 'TX', 82, '');
      expect(repositorio.cambiarCiiu).toHaveBeenNthCalledWith(2, 'TX', 82, '');
    });

    it('rechaza un CIIU que el proveedor no tiene', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await expect(
        servicio.editarCabecera(USUARIO, 82, { ciiu: '1011' }, CREAR),
      ).rejects.toMatchObject(error(/no está asignado a este proveedor/));
      expect(repositorio.cambiarCiiu).not.toHaveBeenCalled();
      expect(retenciones.recalcular).not.toHaveBeenCalled();
    });

    it('sin cambiar el CIIU no recalcula retenciones', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await servicio.editarCabecera(USUARIO, 82, { etiqueta: 'x' }, CREAR);
      expect(repositorio.cambiarCiiu).not.toHaveBeenCalled();
      expect(retenciones.recalcular).not.toHaveBeenCalled();
    });

    it('si las retenciones fallan no audita nada (corrige integros: se deshace todo)', async () => {
      const { servicio, repositorio, retenciones } = crear();
      retenciones.recalcular.mockRejectedValue(
        new ConflictException({
          error: 'El tercero no cuenta con una clasificación tributaria asignada.',
        }),
      );
      await expect(
        servicio.editarCabecera(USUARIO, 82, { ciiu: '8430' }, CREAR),
      ).rejects.toMatchObject(error(/clasificación tributaria/));
      expect(repositorio.registrarAuditoria).not.toHaveBeenCalled();
    });

    it('datosEdicion trae los CIIU del proveedor', async () => {
      const { servicio, repositorio } = crear();
      repositorio.cabeceraEditable.mockResolvedValue({ idProveedor: 136, ciiu: '' });
      const r = await servicio.datosEdicion(USUARIO, 82, CREAR);
      expect(r.ciius).toEqual(['8430']);
      expect(r.valores).toEqual({ ciiu: '' });
      expect(repositorio.proveedor).toHaveBeenCalledWith('TX', 136);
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

  describe('líneas', () => {
    it('agrega un producto con la ref. y descripción del catálogo, recalcula y audita', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await expect(
        servicio.agregarLinea(
          USUARIO,
          82,
          { idProducto: 15, cantidad: '40', precio: '5256', iva: '19' },
          CREAR,
        ),
      ).resolves.toEqual({ idLinea: 1 });
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          descripcion: 'Gelatina',
          refProveedor: 'GEL-1',
          rang: 3,
          totalSinIva: '210240',
          totalIva: '39945.6',
          totalConIva: '250185.6',
        }),
      );
      expect(repositorio.insertarExtrasLinea).toHaveBeenCalledWith('TX', 1);
      expect(repositorio.recalcularTotales).toHaveBeenCalledWith('TX', 82, null);
      expect(retenciones.recalcular).toHaveBeenCalledWith('TX', 82, 1, expect.any(Map));
      // 5000 × 1,19 como float de PHP.
      expect(repositorio.precioAnterior).toHaveBeenCalledWith('TX', 1, '5950');
      // Foto de antes y de después (la auditoría solo se escribe si cambió algo).
      expect(repositorio.datosFoto).toHaveBeenCalledTimes(2);
    });

    it('el texto adicional va debajo de la descripción HTML con <br> (dol_concatdesc)', async () => {
      const { servicio, repositorio } = crear();
      repositorio.productoFactura.mockResolvedValue({
        ...(await repositorio.productoFactura()),
        descripcion: '<p>Gelatina</p>',
      });
      await servicio.agregarLinea(
        USUARIO,
        82,
        { idProducto: 15, cantidad: '1', precio: '100', iva: '19', descripcion: 'Lote 1' },
        CREAR,
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ descripcion: '<p>Gelatina</p><br>\nLote 1' }),
      );
    });

    it('al cambiar una línea la cabecera suma los impuestos adicionales', async () => {
      const { servicio, repositorio } = crear();
      await servicio.editarLinea(USUARIO, 82, 7, { cantidad: '2' }, CREAR);
      expect(repositorio.sumarImpuestosAdicionales).toHaveBeenCalledWith('TX', 82);
    });

    it('con TTC casi entero ajusta el precio sin IVA y los totales (addline de integros)', async () => {
      const { servicio, repositorio } = crear();
      await servicio.agregarLinea(
        USUARIO,
        82,
        { idProducto: 15, cantidad: '3', precio: '8403.36', iva: '19' },
        CREAR,
      );
      expect(repositorio.ajustarPrecioLinea).toHaveBeenCalledWith('TX', 1, '8403.3613445378', {
        totalSinIva: '25210.08',
        totalIva: '4789.92',
        totalConIva: '30000',
      });
    });

    it('rechaza el IVA que no es el de la plantilla contable', async () => {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.agregarLinea(
          USUARIO,
          82,
          { idProducto: 15, cantidad: '1', precio: '100', iva: '5' },
          CREAR,
        ),
      ).rejects.toMatchObject(error(/no coincide con el IVA de la cuenta contable/));
      expect(repositorio.insertarLinea).not.toHaveBeenCalled();
    });

    it('sin clasificación tributaria del proveedor no agrega productos', async () => {
      await expect(
        crear({ clasificacion: 0 }).servicio.agregarLinea(
          USUARIO,
          82,
          { idProducto: 15, cantidad: '1', precio: '100', iva: '19' },
          CREAR,
        ),
      ).rejects.toMatchObject(error(/no cuenta con una clasificación tributaria/));
    });

    it('la línea libre exige descripción', async () => {
      await expect(
        crear().servicio.agregarLinea(
          USUARIO,
          82,
          { cantidad: '1', precio: '100', iva: '0' },
          CREAR,
        ),
      ).rejects.toMatchObject(error(/descripción/));
    });

    it('solo en borrador y en facturas estándar o notas crédito', async () => {
      const l = { cantidad: '1', precio: '1', iva: '0', descripcion: 'x' };
      await expect(
        crear({ factura: { estado: 1 } }).servicio.agregarLinea(USUARIO, 82, l, CREAR),
      ).rejects.toMatchObject(error(/no está en borrador/));
      await expect(
        crear({ factura: { tipo: 3 } }).servicio.agregarLinea(USUARIO, 82, l, CREAR),
      ).rejects.toMatchObject(error(/anticipos/));
    });

    it('al editar conserva lo que no llega y recalcula pu_ttc (corrige integros)', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await servicio.editarLinea(USUARIO, 82, 301, { cantidad: '20' }, CREAR);
      expect(repositorio.actualizarLinea).toHaveBeenCalledWith(
        'TX',
        301,
        expect.objectContaining({
          descripcion: 'Gelatina',
          cantidad: '20',
          precio: '5256',
          precioConIva: '6254.64',
          totalSinIva: '105120',
          totalConIva: '125092.8',
        }),
      );
      expect(retenciones.recalcular).toHaveBeenCalled();
      expect(repositorio.ivaPlantilla).not.toHaveBeenCalled();
    });

    it('al editar valida el IVA nuevo (corrige integros)', async () => {
      await expect(
        crear().servicio.editarLinea(USUARIO, 82, 301, { iva: '5' }, CREAR),
      ).rejects.toMatchObject(error(/no coincide/));
    });

    it('quita la línea y recalcula; la que no existe es 404', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await expect(servicio.quitarLinea(USUARIO, 82, 301, CREAR)).resolves.toEqual({ ok: true });
      expect(repositorio.borrarLinea).toHaveBeenCalledWith('TX', 82, 301);
      expect(retenciones.recalcular).toHaveBeenCalled();
      repositorio.borrarLinea.mockResolvedValue(false);
      await expect(servicio.quitarLinea(USUARIO, 82, 9, CREAR)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('acciones: líneas en borradores estándar y notas crédito, no anticipos', () => {
      const { servicio } = crear();
      expect(
        servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)', tipo: 'factura' }, CREAR)
          .lineas,
      ).toBe(true);
      expect(
        servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)', tipo: 'anticipo' }, CREAR)
          .lineas,
      ).toBe(false);
    });
  });

  describe('grilla por línea (aplicarPedido)', () => {
    it('agrega, cambia y quita en una transacción con un solo recálculo y auditoría', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await expect(
        servicio.aplicarPedido(
          USUARIO,
          82,
          [
            // Misma cantidad neta de precio: conserva precio y descuento de la línea.
            { idProducto: 15, cantidad: '48', precio: '5256', iva: '19' },
            { idProducto: 16, cantidad: '3', precio: '8000', iva: '19' },
            { idProducto: 17, cantidad: '0', precio: '1000', iva: '5' },
          ],
          CREAR,
        ),
      ).resolves.toEqual({ agregadas: 1, cambiadas: 1, quitadas: 1 });
      expect(repositorio.actualizarLinea).toHaveBeenCalledWith(
        'TX',
        301,
        expect.objectContaining({ cantidad: '48', precio: '5840', descuento: '10', iva: '19' }),
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledTimes(1);
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          idProducto: 16,
          cantidad: '3',
          precio: '8000',
          descuento: '0',
          iva: '19',
          descripcion: 'Gelatina',
          rang: 3,
        }),
      );
      expect(repositorio.borrarLinea).toHaveBeenCalledWith('TX', 82, 302);
      expect(repositorio.recalcularTotales).toHaveBeenCalledTimes(1);
      expect(repositorio.sumarImpuestosAdicionales).toHaveBeenCalledTimes(1);
      expect(retenciones.recalcular).toHaveBeenCalledTimes(1);
      expect(repositorio.datosFoto).toHaveBeenCalledTimes(2);
    });

    it('con otro precio la línea queda con el precio nuevo y sin descuento', async () => {
      const { servicio, repositorio } = crear();
      await servicio.aplicarPedido(
        USUARIO,
        82,
        [{ idProducto: 15, cantidad: '40', precio: '5100', iva: '19' }],
        CREAR,
      );
      expect(repositorio.actualizarLinea).toHaveBeenCalledWith(
        'TX',
        301,
        expect.objectContaining({ precio: '5100', descuento: '0' }),
      );
    });

    it('un producto nuevo sin precio de ningún proveedor: 400 y no escribe nada', async () => {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.aplicarPedido(
          USUARIO,
          82,
          [{ idProducto: 16, cantidad: '2', precio: null, iva: '19' }],
          CREAR,
        ),
      ).rejects.toMatchObject(error(/ningún proveedor tiene precio/));
      expect(repositorio.insertarLinea).not.toHaveBeenCalled();
      expect(repositorio.recalcularTotales).not.toHaveBeenCalled();
    });

    it('quitar un producto que no está en la factura no hace nada', async () => {
      const { servicio, repositorio } = crear();
      await expect(
        servicio.aplicarPedido(
          USUARIO,
          82,
          [{ idProducto: 99, cantidad: '0', precio: null, iva: '19' }],
          CREAR,
        ),
      ).resolves.toEqual({ agregadas: 0, cambiadas: 0, quitadas: 0 });
      expect(repositorio.borrarLinea).not.toHaveBeenCalled();
    });

    it('solo en borrador, sin compras por almacén y con permiso de crear', async () => {
      const linea = [{ idProducto: 15, cantidad: '1', precio: '5256', iva: '19' }];
      await expect(
        crear({ factura: { estado: 1 } }).servicio.aplicarPedido(USUARIO, 82, linea, CREAR),
      ).rejects.toMatchObject(error(/no está en borrador/));
      await expect(
        crear({ porAlmacen: true }).servicio.aplicarPedido(USUARIO, 82, linea, CREAR),
      ).rejects.toMatchObject(error(/por almacén/));
      await expect(
        crear().servicio.aplicarPedido(USUARIO, 82, linea, () => false),
      ).rejects.toMatchObject(error(/No tiene permiso/));
    });
  });

  describe('notas crédito', () => {
    const NOTA = {
      idOrigen: 50,
      refProveedor: 'NC-50',
      fecha: '2026-12-05',
      lineas: [{ idLinea: 501, cantidad: '4' }],
    };

    it('acciones: nota crédito de una factura validada o pagada, no de la abandonada', () => {
      const { servicio } = crear();
      const a = (estado: string, tipo = 'factura') =>
        servicio.acciones(USUARIO, { estado, ref: 'SI1', tipo }, CREAR).notaCredito;
      expect(a('pendiente')).toBe(true);
      expect(a('pagada')).toBe(true);
      expect(a('borrador')).toBe(false);
      expect(a('abandonada')).toBe(false);
      // En el documento soporte, su nota de ajuste.
      expect(a('pendiente', 'soporte')).toBe(true);
      expect(a('pendiente', 'nota_credito')).toBe(false);
      for (const tipo of ['nota_credito', 'nota_ajuste']) {
        expect(
          servicio.acciones(USUARIO, { estado: 'borrador', ref: '(PROV1)', tipo }, CREAR).lineas,
        ).toBe(true);
      }
    });

    it('orígenes: las facturas del proveedor, solo con permiso de crear', async () => {
      const { servicio } = crear();
      await expect(servicio.origenesNota(USUARIO, 136, CREAR)).resolves.toEqual([
        expect.objectContaining({ id: 50, ref: 'SI50', idProveedor: 136 }),
      ]);
      await expect(servicio.origenesNota(USUARIO, 136, () => false)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('propuesta: lo que queda por acreditar de cada línea, con las otras notas', async () => {
      const { servicio } = crear({
        otrasNotas: [
          {
            idProducto: 15,
            descripcion: 'Gelatina',
            precio: '-20000',
            cantidad: '3',
            totalSinIva: '-60000',
          },
        ],
      });
      const p = await servicio.propuestaNotaCredito(USUARIO, 50, CREAR);
      expect(p.lineas.map((l) => [l.idLinea, l.cantidad, l.restante, l.precio])).toEqual([
        [501, '10', '7', '20000'],
        [502, '1', '1', '10000'],
      ]);
      expect(p.cabecera).toMatchObject({ refProveedor: '', fecha: '2026-12-05', condicionPago: 3 });
    });

    it('copia la línea con precio y totales negados, tipo 2, origen y CIIU de la factura', async () => {
      const { servicio, repositorio, retenciones } = crear();
      await servicio.crearNotaCredito(USUARIO, NOTA, CREAR);
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ tipo: 2, idOrigen: 50, refProveedor: 'NC-50' }),
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          idProducto: 15,
          cantidad: '4',
          precio: '-20000',
          totalSinIva: '-80000',
          totalIva: '-15200',
          totalConIva: '-95200',
          precioConIva: '-23800',
          etiqueta: 'Gelatina',
          rang: 1,
        }),
      );
      expect(repositorio.copiarExtrasLineaNota).toHaveBeenCalledWith('TX', 501, 1, '0.4');
      expect(repositorio.insertarExtras).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ ciiu: '8430' }),
      );
      expect(repositorio.sumarImpuestosAdicionales).toHaveBeenCalledWith('TX', 82);
      expect(retenciones.recalcular).toHaveBeenCalledWith('TX', 82, 1, expect.any(Map));
    });

    it('la línea completa copia los totales de la factura tal cual (negados)', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crearNotaCredito(
        USUARIO,
        { ...NOTA, lineas: [{ idLinea: 502, cantidad: '1' }] },
        CREAR,
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          precio: '-10000',
          totalSinIva: '-10000',
          totalConIva: '-10000',
          tipo: 1,
        }),
      );
    });

    it('corrige integros: no acredita más de lo que queda de la línea', async () => {
      const { servicio, repositorio } = crear({
        otrasNotas: [
          {
            idProducto: 15,
            descripcion: 'Gelatina',
            precio: '-20000',
            cantidad: '8',
            totalSinIva: '-160000',
          },
        ],
      });
      await expect(servicio.crearNotaCredito(USUARIO, NOTA, CREAR)).rejects.toMatchObject(
        error(/Gelatina: quedan 2 por acreditar y pidió 4/),
      );
      expect(repositorio.insertarLinea).not.toHaveBeenCalled();
    });

    it('corrige integros: el total de las notas no pasa el total sin IVA de la factura', async () => {
      const { servicio } = crear({
        otrasNotas: [
          {
            idProducto: null,
            descripcion: 'Ajuste',
            precio: '-150000',
            cantidad: '1',
            totalSinIva: '-150000',
          },
        ],
        lineasNota: [
          {
            idProducto: 15,
            descripcion: 'Gelatina',
            precio: '-20000',
            cantidad: '4',
            totalSinIva: '-80000',
          },
        ],
      });
      await expect(servicio.crearNotaCredito(USUARIO, NOTA, CREAR)).rejects.toMatchObject(
        error(/pasa lo que queda por acreditar de la factura \(\$ 60000/),
      );
    });

    it('nota de un documento soporte: es su nota de ajuste (hereda la marca cuenta_cobro)', async () => {
      const { servicio, repositorio } = crear({ origen: { cuentaCobro: true } });
      await servicio.crearNotaCredito(USUARIO, NOTA, CREAR);
      expect(repositorio.insertarExtras).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ cuentaCobro: true }),
      );
      await expect(
        crear({ origen: { cuentaCobro: true } }).servicio.anularConNotaCredito(USUARIO, 50, CREAR),
      ).rejects.toMatchObject(error(/nota de ajuste ante la DIAN/));
    });

    it('la factura de origen: validada, de compra, del mismo proveedor', async () => {
      await expect(
        crear({ origen: { estado: 0 } }).servicio.crearNotaCredito(USUARIO, NOTA, CREAR),
      ).rejects.toMatchObject(error(/no está validada/));
      await expect(
        crear({ origen: { tipo: 2 } }).servicio.crearNotaCredito(USUARIO, NOTA, CREAR),
      ).rejects.toMatchObject(error(/no es una factura de compra/));
      await expect(
        crear().servicio.crearNotaCredito(USUARIO, { ...NOTA, idProveedor: 99 }, CREAR),
      ).rejects.toMatchObject(error(/otro proveedor/));
    });

    it('sin factura de origen: con el proveedor y vacía', async () => {
      const { servicio, repositorio } = crear();
      await servicio.crearNotaCredito(
        USUARIO,
        { idProveedor: 136, refProveedor: 'NC-9', fecha: '2026-12-05' },
        CREAR,
      );
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ tipo: 2, idOrigen: null }),
      );
      expect(repositorio.insertarLinea).not.toHaveBeenCalled();
      await expect(
        servicio.crearNotaCredito(
          USUARIO,
          { idProveedor: 136, refProveedor: 'NC-9', fecha: '2026-12-05', lineas: NOTA.lineas },
          CREAR,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        servicio.crearNotaCredito(USUARIO, { refProveedor: 'NC-9', fecha: '2026-12-05' }, CREAR),
      ).rejects.toMatchObject(error(/factura que corrige o el proveedor/));
    });

    it('agregar una línea a la nota: precio y totales negativos, IVA con la plantilla de nota (5)', async () => {
      const { servicio, repositorio } = crear({ factura: { tipo: 2, idOrigen: null } });
      await servicio.agregarLinea(
        USUARIO,
        82,
        { idProducto: 15, cantidad: '2', precio: '1000', iva: '19' },
        CREAR,
      );
      expect(repositorio.ivaPlantilla).toHaveBeenCalledWith('TX', 15, 5, 2);
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          precio: '-1000',
          totalSinIva: '-2000',
          totalIva: '-380',
          totalConIva: '-2380',
        }),
      );
    });

    it('editar una línea de la nota: el precio guardado (negativo) se edita en positivo', async () => {
      const { servicio, repositorio } = crear({ factura: { tipo: 2, idOrigen: null } });
      repositorio.lineaFactura.mockResolvedValue({
        id: 301,
        idProducto: 15,
        descripcion: 'Gelatina',
        refProveedor: null,
        cantidad: '2',
        precio: '-1000',
        descuento: '0',
        iva: '19',
        tipo: 0,
        unidad: null,
        infoBits: 0,
        rang: 1,
      });
      await servicio.editarLinea(USUARIO, 82, 301, { cantidad: '3' }, CREAR);
      expect(repositorio.actualizarLinea).toHaveBeenCalledWith(
        'TX',
        301,
        expect.objectContaining({
          cantidad: '3',
          precio: '-1000',
          totalSinIva: '-3000',
          totalConIva: '-3570',
        }),
      );
    });

    it('cambiar la nota con origen revisa el tope', async () => {
      const { servicio } = crear({
        factura: { tipo: 2, idOrigen: 50 },
        lineasNota: [
          {
            idProducto: 15,
            descripcion: 'Gelatina',
            precio: '-20000',
            cantidad: '11',
            totalSinIva: '-220000',
          },
        ],
      });
      await expect(
        servicio.editarLinea(USUARIO, 82, 301, { cantidad: '11' }, CREAR),
      ).rejects.toMatchObject(error(/la factura solo tiene 10 por acreditar y la nota lleva 11/));
    });

    it('anular con nota crédito: lo que falta de cada línea, ref. NC-, vínculo y nota privada', async () => {
      const { servicio, repositorio } = crear({
        otrasNotas: [
          {
            idProducto: 15,
            descripcion: 'Gelatina',
            precio: '-20000',
            cantidad: '4',
            totalSinIva: '-80000',
          },
        ],
      });
      const r = await servicio.anularConNotaCredito(USUARIO, 50, CREAR);
      expect(r).toEqual({ id: 82, ref: '(PROV82)', parcial: true });
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({
          tipo: 2,
          idOrigen: 50,
          refProveedor: 'NC-FV-50-50',
          fecha: '2026-12-05',
          condicionPago: 3,
          notaPrivada: 'Nota crédito de anulación de SI2612-0007.',
        }),
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ idProducto: 15, cantidad: '6' }),
      );
      expect(repositorio.insertarLinea).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ descripcion: 'Flete', cantidad: '1' }),
      );
      expect(repositorio.vincularAnulacion).toHaveBeenCalledWith('TX', 50, 82);
      expect(repositorio.anteponerNotaPrivada).toHaveBeenCalledWith(
        'TX',
        50,
        expect.stringMatching(
          /^=== ANULACIÓN CON NOTA CRÉDITO 05\/12\/2026 10:00 AM por c \(ID:7\) ===\nSe creó la nota crédito \(PROV82\) en borrador por lo que faltaba devolver\./,
        ),
      );
    });

    it('anular: con otra de anulación en borrador o ya anulada del todo, 409; con previas, ref. con sello', async () => {
      await expect(
        crear({
          anulaciones: [{ id: 70, ref: '(PROV70)', estado: 0 }],
        }).servicio.anularConNotaCredito(USUARIO, 50, CREAR),
      ).rejects.toMatchObject(
        error(/Ya tiene la nota crédito de anulación \(PROV70\) en borrador/),
      );
      await expect(
        crear({
          otrasNotas: [
            {
              idProducto: 15,
              descripcion: 'Gelatina',
              precio: '-20000',
              cantidad: '10',
              totalSinIva: '-200000',
            },
            {
              idProducto: null,
              descripcion: 'Flete',
              precio: '-10000',
              cantidad: '1',
              totalSinIva: '-10000',
            },
          ],
        }).servicio.anularConNotaCredito(USUARIO, 50, CREAR),
      ).rejects.toMatchObject(error(/ya está anulada por completo/));
      const { servicio, repositorio } = crear({
        anulaciones: [{ id: 70, ref: 'SA2612-0001', estado: 1 }],
      });
      await servicio.anularConNotaCredito(USUARIO, 50, CREAR);
      expect(repositorio.crear).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ refProveedor: 'NC-FV-50-50-261205100000' }),
      );
    });

    it('la grilla por línea no es para notas crédito', async () => {
      const { servicio } = crear({ factura: { tipo: 2 } });
      await expect(servicio.aplicarPedido(USUARIO, 82, [], CREAR)).rejects.toMatchObject(
        error(/grilla por línea/),
      );
    });
  });
});
