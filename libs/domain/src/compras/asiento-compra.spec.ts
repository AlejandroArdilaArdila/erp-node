import { ConflictException } from '@nestjs/common';
import {
  type CuentaPlantilla,
  errorPartidaDoble,
  type LineaAsiento,
  type MovimientoAsiento,
  movimientosCompra,
  type OpcionesAsiento,
  plantillaDescuento,
  reconciliarResiduo,
} from './asiento-compra.js';
import { AsientoCompraService } from './asiento-compra.service.js';

const cuenta = (
  cuentaContable: string,
  grupo: string,
  naturaleza: 'D' | 'C',
  tipoCuenta = 0,
): CuentaPlantilla => ({
  cuenta: cuentaContable,
  grupo,
  naturaleza,
  tipoCuenta,
  nombre: `C${cuentaContable}`,
});

/** Plantilla 10 (mercancía con IVA): inventario, proveedores, IVA, retefuente y reteICA. */
const PLANTILLA_10 = [
  cuenta('14350101', '5', 'D', 22),
  cuenta('22050101', '12', 'C'),
  cuenta('24080201', '4', 'D'),
  cuenta('23654001', '11', 'C'),
  cuenta('23680101', '9', 'C'),
  cuenta('14350106', '16', 'D'),
];
/** Plantilla 167 (descuento): descuentos concedidos al crédito. */
const PLANTILLA_167 = [cuenta('42503001', '5', 'C')];

const linea = (p: Partial<LineaAsiento> = {}): LineaAsiento => ({
  idFactura: 82,
  refFactura: 'SI2611-0041',
  idTercero: 136,
  codigoProveedor: 'SU2612-00004',
  fecha: '2026-11-20',
  etiqueta: 'Producto',
  refDetalle: 'R40',
  idDescuento: 0,
  plantilla: 10,
  totalSinIva: 52560,
  totalConIva: 62546.4,
  totalIva: 9986.4,
  totalFactura: 60000,
  precio: 5256,
  cantidad: 10,
  descuento: 0,
  ivaTasa: 19,
  esRegalo: false,
  retefuente: 0,
  retefuenteCabecera: 1314,
  reteiva: 0,
  reteica: 1232.4,
  icui: 0,
  ibua: 0,
  icl: 0,
  adv: 0,
  otrosImpuestos: 0,
  impuestoConsumo: 0,
  activoFijo: 0,
  cuentaActivoFijo: null,
  grupoActivoFijo: null,
  centroCostos: null,
  centroCostosStock: null,
  ...p,
});

const opciones = (p: Partial<OpcionesAsiento> = {}): OpcionesAsiento => ({
  plantillaDescuento: () => 167,
  cuentas: (pl) => (pl === 10 ? PLANTILLA_10 : pl === 167 ? PLANTILLA_167 : []),
  cuentaReteicaCiudad: null,
  retefuentePorLinea: false,
  sinDecimales: false,
  ...p,
});

const resumen = (m: MovimientoAsiento[]) =>
  m.filter((f) => f.valor > 0).map((f) => [f.cuenta, f.naturaleza, f.valor, f.base]);

const ok = (r: ReturnType<typeof movimientosCompra>) => {
  if (!r.ok) throw new Error(r.error);
  return r.movimientos;
};

describe('movimientosCompra (getMovimientos de supplier_invoice)', () => {
  it('una línea: inventario e IVA al débito; proveedores, retefuente y reteICA al crédito', () => {
    const m = ok(movimientosCompra(82, [linea()], opciones()));
    expect(resumen(m)).toEqual([
      ['14350101', 'D', 52560, 0],
      ['22050101', 'C', 60000, 0],
      ['24080201', 'D', 9986.4, 52560],
      ['23654001', 'C', 1314, 52560],
      ['23680101', 'C', 1232.4, 52560],
    ]);
    expect(m.every((f) => f.centroCostos === -1)).toBe(true);
    expect(errorPartidaDoble(m)).toBeNull();
  });

  it('dos líneas: suma inventario e IVA; retefuente de la cabecera una sola vez por cuenta', () => {
    const m = ok(
      movimientosCompra(82, [linea(), linea({ totalSinIva: 10000, totalIva: 1900 })], opciones()),
    );
    const de = (c: string) => m.find((f) => f.cuenta === c)!;
    expect(de('14350101').valor).toBe(62560);
    expect(de('24080201').base).toBe(62560);
    expect(de('23654001').valor).toBe(1314);
    expect(de('23654001').base).toBe(62560);
    // ReteICA: el de la cabecera (se asigna, no se suma).
    expect(de('23680101').valor).toBe(1232.4);
  });

  it('retefuente por línea cuando cuadra con la cabecera', () => {
    const m = ok(
      movimientosCompra(
        82,
        [linea({ retefuente: 1000 }), linea({ retefuente: 314 })],
        opciones({ retefuentePorLinea: true }),
      ),
    );
    expect(m.find((f) => f.cuenta === '23654001')!.valor).toBe(1314);
  });

  it('cuenta de reteICA de la ciudad en lugar de la de la plantilla', () => {
    const m = ok(
      movimientosCompra(
        82,
        [linea()],
        opciones({ cuentaReteicaCiudad: { cuenta: '23680199', nombre: 'ICA Tunja' } }),
      ),
    );
    expect(m.find((f) => f.grupo === '9')).toMatchObject({
      cuenta: '23680199',
      etiquetaCuenta: 'ICA Tunja',
    });
  });

  it('centro de costos solo en cuentas de inventario (tipo 22), del stock si lo hay', () => {
    const m = ok(
      movimientosCompra(82, [linea({ centroCostos: 3, centroCostosStock: 5 })], opciones()),
    );
    expect(m.find((f) => f.cuenta === '14350101')!.centroCostos).toBe(5);
    expect(m.find((f) => f.cuenta === '24080201')!.centroCostos).toBe(-1);
  });

  it('obsequio con IVA cobrado: inventario por su valor comercial contra descuentos', () => {
    const m = ok(
      movimientosCompra(
        82,
        [
          linea({
            esRegalo: true,
            descuento: 100,
            totalSinIva: 0,
            totalIva: 2995.92,
            totalConIva: 2995.92,
            totalFactura: 2995.92,
            cantidad: 3,
            retefuenteCabecera: 0,
            reteica: 0,
          }),
        ],
        opciones(),
      ),
    );
    expect(resumen(m)).toEqual([
      ['14350101', 'D', 15768, 0],
      ['42503001', 'C', 15768, 0],
      ['22050101', 'C', 2995.92, 0],
      ['24080201', 'D', 2995.92, 15768],
    ]);
  });

  it('activo fijo: el total con IVA va a la cuenta del activo y no hay IVA descontable', () => {
    const m = ok(
      movimientosCompra(
        82,
        [linea({ activoFijo: 5, cuentaActivoFijo: '15240501', grupoActivoFijo: '5' })],
        opciones(),
      ),
    );
    expect(m.find((f) => f.cuenta === '15240501')!.valor).toBe(62546.4);
    expect(m.find((f) => f.cuenta === '24080201')!.valor).toBe(0);
    expect(m.find((f) => f.cuenta === '14350101')).toBeUndefined();
  });

  it('errores: sin líneas, sin plantilla y plantilla sin cuentas', () => {
    expect(movimientosCompra(82, [], opciones())).toEqual({
      ok: false,
      error: 'La factura [82], no cuenta con productos a contabilizar.',
    });
    expect(movimientosCompra(82, [linea({ plantilla: null, etiqueta: null })], opciones())).toEqual(
      {
        ok: false,
        error: 'El producto [], no cuenta con plantilla contable asociada.',
      },
    );
    expect(movimientosCompra(82, [linea({ plantilla: 99 })], opciones())).toEqual({
      ok: false,
      error: 'No se encontro plantilla contable para los parametros dados',
    });
  });

  it('línea de descuento (Remisse): con la plantilla de descuento de su IVA', () => {
    const vista: number[] = [];
    ok(
      movimientosCompra(82, [linea(), linea({ refDetalle: 'Remisse', ivaTasa: 5 })], {
        ...opciones(),
        plantillaDescuento: (iva) => {
          vista.push(iva);
          return 167;
        },
      }),
    );
    expect(vista).toEqual([5]);
  });
});

describe('reconciliarResiduo y partida doble', () => {
  const fila = (cuentaContable: string, grupo: string, naturaleza: 'D' | 'C', valor: number) =>
    ({
      ...linea(),
      grupo,
      cuenta: cuentaContable,
      centroCostos: -1,
      naturaleza,
      valor,
      base: 0,
      etiquetaCuenta: null,
      codigoProveedor: 'X',
    }) as unknown as MovimientoAsiento;

  it('el residuo de centavos lo absorbe la fila mayor que no es cartera', () => {
    const filas = [
      fila('1435', '5', 'D', 100.004),
      fila('2408', '4', 'D', 19.004),
      fila('2205', '12', 'C', 119.02),
    ];
    reconciliarResiduo(filas, false);
    expect(filas.map((f) => f.valor)).toEqual([100.02, 19, 119.02]);
    expect(errorPartidaDoble(filas)).toBeNull();
  });

  it('un descuadre mayor a 2 pesos no se corrige y la partida doble lo rechaza', () => {
    const filas = [fila('1435', '5', 'D', 100), fila('2205', '12', 'C', 105)];
    reconciliarResiduo(filas, false);
    expect(errorPartidaDoble(filas)).toBe(
      'Error. No hay partida doble en el registro del documento. [Debito: 100.00][Credito: 105.00]',
    );
  });

  it('sin crédito: el mensaje sin punto, como integros', () => {
    expect(errorPartidaDoble([fila('1435', '5', 'D', 100)])).toBe(
      'Error. No hay partida doble en el registro del documento [Debito: 100.00][Credito: 0.00]',
    );
  });

  it('sin decimales: a pesos, con cada lado igual a su suma redondeada', () => {
    const filas = [
      fila('1435', '5', 'D', 10.4),
      fila('1436', '5', 'D', 10.4),
      fila('1437', '5', 'D', 10.4),
      fila('2205', '12', 'C', 31.2),
    ];
    reconciliarResiduo(filas, true);
    expect(filas.map((f) => f.valor)).toEqual([11, 10, 10, 31]);
  });

  it('plantilla de descuento por IVA, o 167', () => {
    const c = { exento: 0, cinco: 170, diecinueve: 0 };
    expect(plantillaDescuento(5, c)).toBe(170);
    expect(plantillaDescuento(0, c)).toBe(167);
    expect(plantillaDescuento(19, { ...c, diecinueve: 168 })).toBe(168);
  });
});

describe('AsientoCompraService', () => {
  const CONTEXTO = {
    entidad: 1,
    idUsuario: 7,
    clasificacion: 2,
    tipoDoc: 1,
    hoy: '2026-12-05',
    plantillasDescuento: { exento: 0, cinco: 0, diecinueve: 0 },
    sinDecimales: false,
  };
  function crear(
    o: { fechas?: Array<{ fecha: string; ref: string }>; cerrado?: string | null } = {},
  ) {
    const repositorio = {
      fechasAsiento: vi.fn().mockResolvedValue(o.fechas ?? []),
      borrarAsiento: vi.fn(),
      lineas: vi.fn().mockResolvedValue([linea()]),
      cuentasPlantilla: vi.fn(async (_tx: unknown, p: number, _tipo = 0) =>
        p === 10 ? PLANTILLA_10 : p === 167 ? PLANTILLA_167 : [],
      ),
      cuentaReteicaCiudad: vi.fn().mockResolvedValue(null),
      retefuentePorLinea: vi.fn().mockResolvedValue(false),
      insertarAsiento: vi.fn(),
    };
    const periodos = {
      validarFecha: vi.fn().mockResolvedValue(o.cerrado ?? null),
      fechaParaContabilizar: vi
        .fn()
        .mockResolvedValue({ fecha: '2026-12-01', original: '2026-11-20' }),
      mensajeDesdeError: vi.fn().mockResolvedValue(null),
    };
    const servicio = new AsientoCompraService(repositorio, periodos as never);
    return { servicio, repositorio, periodos };
  }

  it('tipo de respaldo: las plantillas sin cuentas del tipo principal usan las del respaldo', async () => {
    const { servicio, repositorio } = crear();
    // Plantilla 10 sin cuentas tipo 12: toma las de nota crédito (5); la 167 tampoco tiene.
    repositorio.cuentasPlantilla.mockImplementation(
      async (_tx: unknown, p: number, tipo: number) =>
        tipo === 12 ? [] : p === 10 ? PLANTILLA_10 : p === 167 ? PLANTILLA_167 : [],
    );
    const r = await servicio.contabilizar('TX' as never, 82, {
      ...CONTEXTO,
      tipoDoc: 12,
      tipoDocRespaldo: 5,
    });
    expect(r.plantillasRespaldo).toContain(10);
    expect(repositorio.cuentasPlantilla).toHaveBeenCalledWith('TX', 10, 5, 2);
    expect(repositorio.insertarAsiento).toHaveBeenCalled();
    // Sin respaldo no se busca otro tipo.
    const sin = crear();
    await expect(sin.servicio.contabilizar('TX' as never, 82, CONTEXTO)).resolves.toEqual({
      plantillasRespaldo: [],
    });
  });

  it('borra el anterior e inserta con la fecha contable y la del documento', async () => {
    const { servicio, repositorio } = crear();
    await servicio.contabilizar('TX' as never, 82, CONTEXTO);
    expect(repositorio.borrarAsiento).toHaveBeenCalledWith('TX', 82, 'supplier_invoice');
    expect(repositorio.cuentasPlantilla).toHaveBeenCalledWith('TX', 10, 1, 2);
    expect(repositorio.insertarAsiento).toHaveBeenCalledWith('TX', expect.any(Array), {
      fecha: '2026-12-01',
      fechaDocumento: '2026-11-20',
      idUsuario: 7,
      descripcion: 'Validación de factura de proveedor',
      docType: 'supplier_invoice',
    });
  });

  it('nota crédito: doc_type credit_note_supplier y la plantilla del tipo de documento 5', async () => {
    const { servicio, repositorio } = crear();
    await servicio.contabilizar('TX' as never, 82, {
      ...CONTEXTO,
      tipoDoc: 5,
      docType: 'credit_note_supplier',
    });
    expect(repositorio.fechasAsiento).toHaveBeenCalledWith('TX', 82, 'credit_note_supplier');
    expect(repositorio.borrarAsiento).toHaveBeenCalledWith('TX', 82, 'credit_note_supplier');
    expect(repositorio.cuentasPlantilla).toHaveBeenCalledWith('TX', 10, 5, 2);
    expect(repositorio.insertarAsiento).toHaveBeenCalledWith(
      'TX',
      expect.any(Array),
      expect.objectContaining({ docType: 'credit_note_supplier' }),
    );
  });

  it('asiento anterior en un periodo cerrado: no se recontabiliza', async () => {
    const { servicio, repositorio } = crear({
      fechas: [{ fecha: '2026-10-31', ref: 'SI2610-0033' }],
      cerrado: 'octubre está cerrado',
    });
    await expect(servicio.contabilizar('TX' as never, 82, CONTEXTO)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repositorio.borrarAsiento).not.toHaveBeenCalled();
  });

  it('el rechazo del trigger del libro se traduce al mensaje del periodo', async () => {
    const { servicio, repositorio, periodos } = crear();
    repositorio.insertarAsiento.mockRejectedValueOnce(new Error('INTEGROS_PERIODO_CERRADO|…'));
    periodos.mensajeDesdeError.mockResolvedValueOnce('No se puede contabilizar este documento…');
    await expect(servicio.contabilizar('TX' as never, 82, CONTEXTO)).rejects.toMatchObject({
      response: { error: 'No se puede contabilizar este documento…' },
    });
  });
});
