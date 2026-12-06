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
    anulacion?: boolean;
    origen?: Record<string, unknown> | null;
    otras?: Array<Record<string, unknown>>;
    lineasNota?: Array<Record<string, unknown>>;
    cruce?: unknown;
    notasFactura?: Array<{ id: number; ref: string; estado: number; idProveedor: number }>;
    /** Documento soporte (cuenta_cobro = 1) y la clasificación tributaria del proveedor. */
    soporte?: boolean;
    clasificacion?: string;
    json?: { status: number; message: string } | Error;
    /** Plantillas que el asiento contabilizó con el tipo de respaldo. */
    respaldo?: number[];
    /** Estado DIAN del documento soporte de origen (nota de ajuste). */
    dianOrigen?: 'aceptado' | 'pendiente' | null;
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
    extrasCabecera: vi.fn().mockResolvedValue({
      flete: opciones.flete ?? 0,
      cuentaCobro: opciones.soporte ?? false,
      multicurrencyTx: '1',
    }),
    lineas: vi.fn().mockResolvedValue([lineaBase]),
    tercero: vi.fn().mockResolvedValue({
      identificacion: '900',
      tipoIdentificacion: 'NIT',
      clasificacion: opciones.clasificacion ?? '2',
      pais: 70,
      ciudad: '169',
      ciudadExtranjera: null,
      ciiu: null,
      reteIva: '3',
    }),
    paisColombia: vi.fn().mockResolvedValue(70),
    nombreClasificacion: vi.fn().mockResolvedValue('Responsable IVA'),
    activarActivosFijos: vi.fn(marca('activos')),
    siguienteRef: vi.fn().mockResolvedValue('SI2611-0041'),
    refExiste: vi.fn().mockResolvedValue(false),
    marcarValidada: vi.fn(marca('validada', true)),
    retencionPropiaSinCuenta: vi.fn().mockResolvedValue(null),
    esNotaDeAnulacion: vi.fn().mockResolvedValue(opciones.anulacion ?? false),
  };
  const edicionServicio = {
    fotoAuditoria: vi.fn().mockResolvedValue({}),
    borrarEnTx: vi.fn(marca('borrar-nota')),
    eventoABorrador: vi.fn(marca('evento-borrador')),
    auditarConEvento: vi.fn(marca('auditoria')),
  };
  const edicion = {
    cierreFactura: vi
      .fn()
      .mockResolvedValue({ codigoCierre: 'abandon', pagada: false, cuentaCobro: false }),
    notasDeFactura: vi.fn().mockResolvedValue(opciones.notasFactura ?? []),
    reemplazoDe: vi.fn().mockResolvedValue(null),
    fechasAsientoDocumento: vi.fn().mockResolvedValue([]),
    pasarABorrador: vi.fn(marca('borrador')),
    borrarAsientoFactura: vi.fn(marca('borrar-asiento')),
    limpiarCierre: vi.fn(marca('limpiar')),
    anteponerNotaPrivada: vi.fn(marca('nota')),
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
    facturaOrigenNota: vi
      .fn()
      .mockResolvedValue(
        opciones.origen === null
          ? null
          : { id: 50, ref: 'SI2611-0007', estado: 1, totalSinIva: '100000', ...opciones.origen },
      ),
    lineasOrigenNota: vi
      .fn()
      .mockResolvedValue([
        { id: 501, idProducto: 40, descripcion: 'P40', precio: '10000', cantidad: '10', tipo: 0 },
      ]),
    lineasDeNotas: vi.fn().mockResolvedValue(opciones.otras ?? []),
    lineasDeNota: vi.fn().mockResolvedValue(
      opciones.lineasNota ?? [
        {
          idProducto: 40,
          descripcion: 'P40',
          precio: '-10000',
          cantidad: '2',
          totalSinIva: '-20000',
        },
      ],
    ),
  };
  const efectos = { aplicar: vi.fn(marca('efectos')) };
  const asiento = {
    contabilizar: vi.fn(marca('asiento', { plantillasRespaldo: opciones.respaldo ?? [] })),
  };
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
  const egresos = {
    cruzarNotaConFactura: vi.fn(async () =>
      opciones.cruce === undefined
        ? { idEgreso: 300, ref: 'CE1226-0000101', pagadas: [50, 82] }
        : opciones.cruce,
    ),
  };
  const soporte = {
    siguiente: vi.fn(async (_tx: unknown, _n: boolean, _e: number, id: number | null) => ({
      ref: 'DS12',
      resolucion: { id: id ?? 4, prefijo: 'DS' },
    })),
  };
  const dian = {
    armarJsonDocumentoSoporte: vi.fn(async () => {
      if (opciones.json instanceof Error) throw opciones.json;
      return { cude: 'c', qr: 'q', ...(opciones.json ?? { status: 1, message: 'armado' }) };
    }),
  };
  const servicio = new FacturasProveedorValidacionService(
    repositorio as never,
    edicion as never,
    {
      ficha: vi.fn().mockResolvedValue({ id: 82 }),
      documentoSoporte: vi
        .fn()
        .mockResolvedValue(
          opciones.dianOrigen === null ? null : { estado: opciones.dianOrigen ?? 'aceptado' },
        ),
    } as never,
    efectos as never,
    retenciones as never,
    asiento as never,
    transacciones as never,
    constantes as never,
    { alcance: vi.fn().mockResolvedValue({ entidad: 1 }) } as never,
    periodos as never,
    documentos as never,
    { ahora: () => new Date(2026, 11, 5, 10, 30) },
    egresos as never,
    edicionServicio as never,
    soporte as never,
    dian as never,
  );
  return {
    soporte,
    dian,
    servicio,
    repositorio,
    edicion,
    efectos,
    retenciones,
    asiento,
    documentos,
    orden,
    transacciones,
    periodos,
    egresos,
    edicionServicio,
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
    expect(asiento.contabilizar).toHaveBeenCalledWith(
      'TX',
      82,
      {
        entidad: 1,
        idUsuario: 7,
        clasificacion: 2,
        tipoDoc: 1,
        docType: 'supplier_invoice',
        hoy: '2026-12-05',
        plantillasDescuento: { exento: 0, cinco: 0, diecinueve: 0 },
        sinDecimales: false,
      },
      'Validación de factura de proveedor',
    );
    expect(documentos.renombrarCarpeta).toHaveBeenCalledWith(
      expect.objectContaining({ subcarpeta: '(PROV82)', modulo: 'fournisseur/facture/2/8' }),
      'SI2611-0041',
      1,
    );
  });

  describe('documento soporte', () => {
    const ADMIN = { ...USUARIO, admin: true };

    it('numera con la resolución elegida, asiento tipo 3 y deja el JSON para la DIAN después de confirmar', async () => {
      const { servicio, soporte, dian, asiento, repositorio, transacciones } = crear({
        soporte: true,
        clasificacion: '3',
      });
      const r = await servicio.validar(USUARIO, 82, TODOS, { resolucion: 5 });
      expect(r).toMatchObject({ ok: true, ref: 'DS12', dian: { listo: true } });
      expect(soporte.siguiente).toHaveBeenCalledWith('TX', false, 1, 5);
      expect(repositorio.siguienteRef).not.toHaveBeenCalled();
      expect(repositorio.marcarValidada).toHaveBeenCalledWith('TX', 82, 'DS12', 7, '2026-12-05');
      expect(asiento.contabilizar).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ tipoDoc: 3, docType: 'supplier_invoice' }),
        'Validación de factura de proveedor',
      );
      // Hora de Bogotá, resolución por id y el usuario que valida (correcciones).
      expect(dian.armarJsonDocumentoSoporte).toHaveBeenCalledWith(82, false, {
        idResolucion: 5,
        idUsuario: 7,
        ahora: '2026-12-05 10:30:00',
      });
      expect(dian.armarJsonDocumentoSoporte.mock.invocationCallOrder[0]).toBeGreaterThan(
        transacciones.ejecutarConBloqueo.mock.invocationCallOrder[0],
      );
    });

    it('proveedor obligado a facturar (responsable de IVA): rechazado, salvo administrador con aviso', async () => {
      const { servicio, repositorio } = crear({ soporte: true, clasificacion: '2' });
      await expect(servicio.validar(USUARIO, 82, TODOS, {})).rejects.toMatchObject(
        error(/solo para proveedores no obligados.*"Responsable IVA"/),
      );
      expect(repositorio.marcarValidada).not.toHaveBeenCalled();
      const admin = crear({ soporte: true, clasificacion: '2' });
      const r = await admin.servicio.validar(ADMIN, 82, TODOS, {});
      expect(r.avisos.join(' ')).toMatch(/usted es administrador/);
    });

    it('del exterior sí puede, aunque su clasificación diga otra cosa', async () => {
      const { servicio, repositorio } = crear({ soporte: true, clasificacion: '2' });
      repositorio.tercero.mockResolvedValueOnce({
        identificacion: '900',
        tipoIdentificacion: 'NIT',
        clasificacion: '2',
        pais: 11,
        ciudad: null,
        ciudadExtranjera: 'Miami',
        ciiu: '1011',
        reteIva: '3',
      });
      await expect(servicio.validar(USUARIO, 82, TODOS, {})).resolves.toMatchObject({ ok: true });
    });

    it('si el JSON no se arma, queda validado y avisa', async () => {
      const { servicio } = crear({
        soporte: true,
        clasificacion: '9',
        json: { status: 2, message: 'Error SQL [42000]: x' },
      });
      const r = await servicio.validar(USUARIO, 82, TODOS, {});
      expect(r.dian).toEqual({ listo: false, mensaje: 'Error SQL [42000]: x' });
      expect(r.avisos.join(' ')).toMatch(/no quedó listo para la DIAN/);
      const caida = crear({ soporte: true, clasificacion: '9', json: new Error('sin conexión') });
      await expect(caida.servicio.validar(USUARIO, 82, TODOS, {})).resolves.toMatchObject({
        dian: { listo: false },
      });
    });

    it('una entrada inválida se rechaza', async () => {
      const { servicio } = crear({ soporte: true, clasificacion: '3' });
      await expect(servicio.validar(USUARIO, 82, TODOS, { resolucion: 'x' })).rejects.toBeDefined();
    });

    it('nota de ajuste: resolución de nota, retenciones tipo 5, asiento tipo 12 con respaldo 5 y JSON de nota', async () => {
      const { servicio, soporte, dian, asiento } = crear({
        soporte: true,
        // Proveedor responsable de IVA: la nota no repite la revisión del documento soporte.
        clasificacion: '2',
        factura: { tipo: 2, idOrigen: 50 },
        origen: { cuentaCobro: true },
      });
      const r = await servicio.validar(USUARIO, 82, TODOS, { resolucion: 9 });
      expect(r).toMatchObject({ ok: true, ref: 'DS12' });
      expect(r.avisos.join(' ')).not.toMatch(/DIAN|plantilla/);
      expect(soporte.siguiente).toHaveBeenCalledWith('TX', true, 1, 9);
      expect(asiento.contabilizar).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({
          tipoDoc: 12,
          tipoDocRespaldo: 5,
          docType: 'credit_note_supplier',
        }),
        'Validación de factura de proveedor',
      );
      expect(dian.armarJsonDocumentoSoporte).toHaveBeenCalledWith(82, true, expect.anything());
    });

    it('nota de ajuste: avisos de plantilla de respaldo y de documento soporte no aceptado', async () => {
      const { servicio } = crear({
        soporte: true,
        clasificacion: '3',
        factura: { tipo: 2, idOrigen: 50 },
        origen: { cuentaCobro: true },
        respaldo: [7, 8],
        dianOrigen: 'pendiente',
      });
      const r = await servicio.validar(USUARIO, 82, TODOS, { resolucion: 9 });
      expect(r.avisos.join(' ')).toMatch(/todavía no ha sido aceptado por la DIAN/);
      expect(r.avisos.join(' ')).toMatch(
        /Las plantillas contables #7, #8 no tienen cuentas para la nota de ajuste/,
      );
    });

    it('nota de ajuste sin documento soporte de origen, o nota crédito de un documento soporte: 409', async () => {
      const sinOrigen = crear({ soporte: true, factura: { tipo: 2, idOrigen: null } });
      await expect(sinOrigen.servicio.validar(USUARIO, 82, TODOS, {})).rejects.toMatchObject(
        error(/necesita el documento soporte/),
      );
      const origenComun = crear({
        soporte: true,
        factura: { tipo: 2, idOrigen: 50 },
        origen: { cuentaCobro: false },
      });
      await expect(origenComun.servicio.validar(USUARIO, 82, TODOS, {})).rejects.toMatchObject(
        error(/no es un documento soporte/),
      );
      const notaComun = crear({
        factura: { tipo: 2, idOrigen: 50 },
        origen: { cuentaCobro: true },
      });
      await expect(notaComun.servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
        error(/se corrige con su nota de ajuste/),
      );
      expect(notaComun.repositorio.marcarValidada).not.toHaveBeenCalled();
    });

    it('una factura normal no toca la DIAN', async () => {
      const { servicio, dian } = crear();
      await servicio.validar(USUARIO, 82, TODOS);
      expect(dian.armarJsonDocumentoSoporte).not.toHaveBeenCalled();
    });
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

  describe('nota crédito', () => {
    const NOTA = { tipo: 2, idOrigen: 50, ref: '(PROV90)' };

    it('valida con SA, la plantilla 5, el asiento credit_note_supplier y sin efectos de compra', async () => {
      const { servicio, repositorio, edicion, efectos, asiento, periodos } = crear({
        factura: NOTA,
      });
      await servicio.validar(USUARIO, 82, TODOS);
      expect(repositorio.siguienteRef).toHaveBeenCalledWith('TX', 'SA', '2611', 1);
      expect(edicion.ivaPlantilla).toHaveBeenCalledWith('TX', 40, 5, 2);
      expect(periodos.validarFecha).toHaveBeenCalledWith(
        1,
        '2026-11-20',
        'credit_note_supplier',
        expect.stringContaining('nota crédito'),
        expect.anything(),
      );
      // Los efectos los decide el servicio de efectos (que no hace nada con tipo 2).
      expect(efectos.aplicar).toHaveBeenCalledWith(
        'TX',
        expect.objectContaining({ tipo: 2 }),
        expect.anything(),
        expect.anything(),
      );
      expect(asiento.contabilizar).toHaveBeenCalledWith(
        'TX',
        82,
        expect.objectContaining({ tipoDoc: 5, docType: 'credit_note_supplier' }),
        'Validación de factura de proveedor',
      );
      // El tope cuenta solo las otras notas ya validadas.
      expect(edicion.lineasDeNotas).toHaveBeenCalledWith('TX', 50, 82, true);
    });

    it('no pasa lo que queda por acreditar de la factura', async () => {
      const { servicio, asiento } = crear({
        factura: NOTA,
        otras: [
          {
            idProducto: 40,
            descripcion: 'P40',
            precio: '-10000',
            cantidad: '9',
            totalSinIva: '-90000',
          },
        ],
      });
      await expect(servicio.validar(USUARIO, 82, TODOS)).rejects.toMatchObject(
        error(/solo tiene 1 por acreditar y la nota lleva 2/),
      );
      expect(asiento.contabilizar).not.toHaveBeenCalled();
    });

    it('la de anulación se cruza con su factura después de validar (egreso de cruce)', async () => {
      const { servicio, egresos } = crear({ factura: NOTA, anulacion: true });
      const r = await servicio.validar(USUARIO, 82, TODOS);
      expect(egresos.cruzarNotaConFactura).toHaveBeenCalledWith(
        expect.objectContaining({ id: 7 }),
        expect.objectContaining({
          idFactura: 50,
          idNota: 82,
          idProveedor: 136,
          fecha: '2026-12-05',
        }),
      );
      expect(r.cruce).toEqual({ idEgreso: 300, ref: 'CE1226-0000101' });
      expect(r.avisos.join(' ')).toMatch(
        /cruzada con la factura SI2611-0007 en el egreso CE1226-0000101/,
      );
    });

    it('sin saldo en la factura o si el cruce falla: la nota queda validada y se avisa', async () => {
      let c = crear({ factura: NOTA, anulacion: true, cruce: null });
      let r = await c.servicio.validar(USUARIO, 82, TODOS);
      expect(r.avisos.join(' ')).toMatch(/saldo a favor/);
      c = crear({ factura: NOTA, anulacion: true });
      c.egresos.cruzarNotaConFactura.mockRejectedValueOnce({
        response: { error: 'periodo cerrado' },
      });
      r = await c.servicio.validar(USUARIO, 82, TODOS);
      expect(r.ok).toBe(true);
      expect(r.avisos.join(' ')).toMatch(
        /no se pudo cruzar con la factura SI2611-0007: periodo cerrado/,
      );
    });

    it('una nota que no es de anulación no se cruza', async () => {
      const { servicio, egresos } = crear({ factura: NOTA });
      await servicio.validar(USUARIO, 82, TODOS);
      expect(egresos.cruzarNotaConFactura).not.toHaveBeenCalled();
    });

    it('la de una factura abandonada se cruza con ella: a Dolibarr', async () => {
      await expect(
        crear({ factura: NOTA, origen: { estado: 3 } }).servicio.validar(USUARIO, 82, TODOS),
      ).rejects.toMatchObject(error(/está abandonada/));
    });

    it('sin factura de origen no revisa tope', async () => {
      const { servicio, edicion } = crear({ factura: { ...NOTA, idOrigen: null } });
      await servicio.validar(USUARIO, 82, TODOS);
      expect(edicion.facturaOrigenNota).not.toHaveBeenCalled();
    });
  });

  it('anticipo, numeración distinta o config no soportada: a Dolibarr', async () => {
    const casos: Array<Parameters<typeof crear>[0]> = [
      { factura: { tipo: 3 } },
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

  describe('reabrir (integrosReabrirFacturaFourn)', () => {
    it('borra la nota de anulación en borrador, borrador sin asiento y se valida de nuevo', async () => {
      const abandonada = { estado: 3, ref: 'SI2611-0041' };
      const c = crear({
        factura: abandonada,
        notasFactura: [{ id: 90, ref: '(PROV90)', estado: 0, idProveedor: 136 }],
      });
      // Después de pasar a borrador, la factura bloqueada está en borrador.
      c.edicion.bloquear.mockResolvedValueOnce({
        id: 82,
        ref: 'SI2611-0041',
        estado: 3,
        tipo: 0,
        idOrigen: null,
        idProveedor: 136,
        fecha: '2026-11-20',
        vencimiento: null,
        condicionPago: null,
        refProveedor: 'FV-1',
      });
      c.edicion.bloquear.mockResolvedValueOnce({
        id: 82,
        ref: 'SI2611-0041',
        estado: 0,
        tipo: 0,
        idOrigen: null,
        idProveedor: 136,
        fecha: '2026-11-20',
        vencimiento: null,
        condicionPago: null,
        refProveedor: 'FV-1',
      });
      const r = await c.servicio.reabrir(USUARIO, 82, TODOS);
      expect(r.ref).toBe('SI2611-0041');
      expect(c.orden.slice(0, 4)).toEqual([
        'borrar-nota',
        'borrador',
        'evento-borrador',
        'borrar-asiento',
      ]);
      expect(c.orden).toContain('limpiar');
      expect(c.orden.slice(-2)).toEqual(['nota', 'auditoria']);
      // Mismo consecutivo (no es provisional) y asiento de reapertura.
      expect(c.repositorio.siguienteRef).not.toHaveBeenCalled();
      expect(c.asiento.contabilizar).toHaveBeenCalledWith(
        'TX',
        82,
        expect.anything(),
        'Reapertura de factura de proveedor',
      );
    });

    it('solo la factura de compra abandonada, sin notas que ya la reversan', async () => {
      await expect(crear().servicio.reabrir(USUARIO, 82, TODOS)).rejects.toMatchObject(
        error(/Solo se puede reabrir una factura anulada/),
      );
      await expect(
        crear({
          factura: { estado: 3 },
          notasFactura: [{ id: 90, ref: 'SA2612-0001', estado: 1, idProveedor: 136 }],
        }).servicio.reabrir(USUARIO, 82, TODOS),
      ).rejects.toMatchObject(
        error(/La nota crédito SA2612-0001 \(validada\) ya reversa esta factura/),
      );
    });
  });
});
