import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FacturaBloqueada } from './facturas-proveedor-edicion.repositorio.js';
import type { LineaValidar } from './facturas-proveedor-validacion.repositorio.js';
import { FacturasProveedorValidacionService } from './facturas-proveedor-validacion.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });
const TODOS = () => true;
const CONSTANTES: Record<string, string> = {
  INVOICE_SUPPLIER_ADDON_NUMBER: 'mod_facture_fournisseur_cactus',
  INTEGROS_MODO_RETENCION: 'general',
  PRECIOS_TIPO_MARGEN: 'rentabilidad',
  MAIN_MODULE_AGENDA: '1',
  MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_VALIDATE: '1',
  MAIN_MODULE_INTEGROSEWM: '1',
  MAIN_MODULE_PRECIOS: '1',
};

const lineaBase: LineaValidar = {
  id: 9,
  idProducto: 40,
  tipo: 0,
  cantidad: 10,
  precio: 5256,
  precioMoneda: 5256,
  descuento: 0,
  iva: 9986.4,
  esRegalo: false,
  fleteLinea: 0,
  descuentoFijo: 0,
  rang: 1,
  refProveedor: 'R40',
  descripcion: 'Producto',
  refProducto: 'P40',
  etiquetaProducto: 'Producto 40',
  ivaTasa: '19.000',
  moneda: 'COP',
  activoFijo: 5,
  lotes: null,
  impuestos: { icui: 0, ibua: 0, icl: 0, adv: 0, impuesto_consumo: 0, otros_impuestos: 0 },
};

function crear(
  opciones: {
    factura?: Partial<FacturaBloqueada>;
    constantes?: Record<string, string>;
    flete?: number;
    iva?: { ivaCuenta: string | null };
    periodo?: string | null;
  } = {},
) {
  const factura: FacturaBloqueada = {
    id: 82,
    ref: '(PROV82)',
    refProveedor: 'FV-1',
    estado: 0,
    tipo: 0,
    idOrigen: null,
    idProveedor: 136,
    fecha: '2026-11-20',
    vencimiento: null,
    condicionPago: null,
    ...opciones.factura,
  };
  const orden: string[] = [];
  const marca =
    (nombre: string, valor?: unknown) =>
    (..._a: unknown[]) => {
      orden.push(nombre);
      return Promise.resolve(valor);
    };
  const repositorio = {
    extrasCabecera: vi
      .fn()
      .mockResolvedValue({ flete: opciones.flete ?? 0, cuentaCobro: false, multicurrencyTx: '1' }),
    lineas: vi.fn().mockResolvedValue([lineaBase]),
    tercero: vi.fn().mockResolvedValue({
      identificacion: '900',
      tipoIdentificacion: 'NIT',
      clasificacion: '2',
      pais: 70,
      ciudad: '169',
      ciudadExtranjera: null,
      ciiu: null,
      reteIva: '3',
    }),
    paisColombia: vi.fn().mockResolvedValue(70),
    activarActivosFijos: vi.fn(marca('activos')),
    siguienteRef: vi.fn().mockResolvedValue('SI2611-0041'),
    refExiste: vi.fn().mockResolvedValue(false),
    marcarValidada: vi.fn(marca('validada', true)),
    retencionPropiaSinCuenta: vi.fn().mockResolvedValue(null),
  };
  const edicion = {
    bloquear: vi.fn().mockResolvedValue(factura),
    ivaPlantilla: vi.fn().mockResolvedValue({
      ref: 'P40',
      ivaProducto: '19',
      ivaCuenta: opciones.iva ? opciones.iva.ivaCuenta : '0.19',
      ivaGravada: '0.19',
      clasificacion: 'Responsable de IVA',
    }),
    registrarEvento: vi.fn(marca('evento', 1)),
    recalcularTotales: vi.fn(marca('totales')),
    sumarImpuestosAdicionales: vi.fn(marca('impuestos')),
  };
  const efectos = { aplicar: vi.fn(marca('efectos')) };
  const asiento = { contabilizar: vi.fn(marca('asiento')) };
  const retenciones = {
    constantesEmpresa: vi.fn().mockResolvedValue(new Map()),
    recalcular: vi.fn(marca('retenciones')),
  };
  const valores = { ...CONSTANTES, ...opciones.constantes };
  const constantes = {
    valores: vi.fn(async (claves: string[]) => new Map(claves.map((k) => [k, valores[k] ?? '']))),
  };
  const transacciones = {
    ejecutarConBloqueo: vi.fn(async (_n: string, fn: (t: unknown) => unknown) => fn('TX')),
  };
  const periodos = {
    modoSinContabilizar: vi.fn().mockResolvedValue('rechazar'),
    validarFecha: vi.fn().mockResolvedValue(opciones.periodo ?? null),
  };
  const documentos = { renombrarCarpeta: vi.fn() };
  const servicio = new FacturasProveedorValidacionService(
    repositorio as never,
    edicion as never,
    { ficha: vi.fn().mockResolvedValue({ id: 82 }) } as never,
    efectos as never,
    retenciones as never,
    asiento as never,
    transacciones as never,
    constantes as never,
    { alcance: vi.fn().mockResolvedValue({ entidad: 1 }) } as never,
    periodos as never,
    documentos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30) },
  );
  return {
    servicio,
    repositorio,
    edicion,
    efectos,
    retenciones,
    asiento,
    documentos,
    orden,
    transacciones,
  };
}

describe('FacturasProveedorValidacionService', () => {
  it('con las reglas de centro de costo activas: a Dolibarr', async () => {
    const { servicio, transacciones } = crear({
      constantes: { MAIN_INFO_COSTCENTER: '1', INTEGROS_CC_REGLAS: '1' },
    });
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toBeInstanceOf(ConflictException);
    expect(transacciones.ejecutarConBloqueo).not.toHaveBeenCalled();
  });

  it('si el asiento falla, el error sale y nada se confirma (misma transacción)', async () => {
    const { servicio, asiento, documentos } = crear();
    asiento.contabilizar.mockRejectedValueOnce(
      new ConflictException({ error: 'Error. No hay partida doble en el registro del documento.' }),
    );
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
      error(/partida doble/),
    );
    expect(documentos.renombrarCarpeta).not.toHaveBeenCalled();
  });

  it('valida: numera con la fecha de la factura, evento, efectos, totales, retenciones y asiento en orden', async () => {
    const { servicio, repositorio, edicion, efectos, asiento, documentos, orden } = crear();
    const r = await servicio.validar(USUARIO, 82, TODOS);
    expect(r).toEqual({
      ok: true,
      ref: 'SI2611-0041',
      avisos: ['No tiene un código CIIU asignado en su configuración.'],
    });
    expect(repositorio.siguienteRef).toHaveBeenCalledWith('TX', 'SI', '2611', 1);
    expect(repositorio.marcarValidada).toHaveBeenCalledWith(
      'TX',
      82,
      'SI2611-0041',
      7,
      '2026-12-05',
    );
    expect(edicion.registrarEvento).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        codigo: 'AC_BILL_SUPPLIER_VALIDATE',
        etiqueta: 'Factura SI2611-0041 validada',
        idTercero: 136,
      }),
    );
    expect(efectos.aplicar).toHaveBeenCalledWith(
      'TX',
      { id: 82, idProveedor: 136, tipo: 0, tasaMoneda: '1' },
      expect.any(Array),
      expect.objectContaining({ tipoMargen: 'rentabilidad', ewm: true, precios: true }),
    );
    expect(orden).toEqual([
      'activos',
      'validada',
      'evento',
      'efectos',
      'totales',
      'impuestos',
      'retenciones',
      'asiento',
    ]);
    expect(asiento.contabilizar).toHaveBeenCalledWith('TX', 82, {
      entidad: 1,
      idUsuario: 7,
      clasificacion: 2,
      tipoDoc: 1,
      hoy: '2026-12-05',
      plantillasDescuento: { exento: 0, cinco: 0, diecinueve: 0 },
      sinDecimales: false,
    });
    expect(documentos.renombrarCarpeta).toHaveBeenCalledWith(
      expect.objectContaining({ subcarpeta: '(PROV82)', modulo: 'fournisseur/facture/2/8' }),
      'SI2611-0041',
      1,
    );
  });

  it('ya validada', async () => {
    const { servicio } = crear({ factura: { estado: 1 } });
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
      error(/ya se encuentra validada/),
    );
  });

  it('IVA de la línea distinto al de la plantilla: no toca nada', async () => {
    const { servicio, repositorio } = crear({ iva: { ivaCuenta: '0.05' } });
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
      error(/^No se puede validar la factura porque el IVA.*Línea P40 - Producto 40: /),
    );
    expect(repositorio.activarActivosFijos).not.toHaveBeenCalled();
  });

  it('flete sin repartir', async () => {
    const { servicio, repositorio } = crear({ flete: 5000 });
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
      error(/^Distribución de flete incompleta/),
    );
    expect(repositorio.marcarValidada).not.toHaveBeenCalled();
  });

  it('periodo cerrado: se rechaza antes de numerar (corrige integros)', async () => {
    const { servicio, repositorio } = crear({ periodo: 'El periodo está cerrado' });
    await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(error(/cerrado/));
    expect(repositorio.siguienteRef).not.toHaveBeenCalled();
    expect(repositorio.activarActivosFijos).not.toHaveBeenCalled();
  });

  it('nota crédito, numeración distinta o config no soportada: a Dolibarr', async () => {
    const casos: Array<Parameters<typeof crear>[0]> = [
      { factura: { tipo: 2 } },
      { constantes: { INVOICE_SUPPLIER_ADDON_NUMBER: 'mod_facture_fournisseur_tulip' } },
      { constantes: { PRECIOS_MASCARA_COMPRA_POR_ALMACEN: '1' } },
      { constantes: { MAIN_MODULE_INTEGROSPRESTA: '1' } },
    ];
    for (const o of casos) {
      const { servicio } = crear(o);
      await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it('con permisos avanzados exige el de validar', async () => {
    const { servicio } = crear({ constantes: { MAIN_USE_ADVANCED_PERMS: '1' } });
    await expect(
      servicio.validar(USUARIO, 82, (p) => p === 'fournisseur.facture.creer'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
