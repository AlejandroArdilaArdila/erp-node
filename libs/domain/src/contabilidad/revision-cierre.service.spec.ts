import { RevisionCierreService } from './revision-cierre.service.js';

const VACIO = { cantidad: 0, filas: [] };

function crear(
  opciones: {
    constantes?: Record<string, string>;
    radian?: Array<Record<string, unknown>>;
    compras?: Array<Record<string, unknown>>;
    rangos?: Array<{ desde: string; hasta: string; docType: string | null }>;
    nota?: { ref: string; filas: number } | null;
  } = {},
) {
  const repo = {
    borradores: vi.fn().mockResolvedValue({ cantidad: 1, filas: [{ origen: 'Venta' }] }),
    ventasSinComprobante: vi.fn().mockResolvedValue(VACIO),
    comprasSinComprobante: vi.fn().mockResolvedValue(VACIO),
    descuadres: vi.fn().mockResolvedValue({
      cantidad: 1,
      filas: [{ doc_type: 'credit_note_customer', id: '4' }],
    }),
    saldosPorCuenta: vi.fn().mockResolvedValue([
      { cuenta: '110505', nombre: 'Caja', saldo: '-5.00' },
      { cuenta: '159205', nombre: 'Depreciación', saldo: '-900.00' },
    ]),
    saldosPorTercero: vi.fn().mockResolvedValue([
      { cuenta: '130505', nombreCuenta: 'Clientes', tipoTercero: 2, idTercero: 3, saldo: '-10' },
      { cuenta: '233595', nombreCuenta: 'CxP', tipoTercero: 1, idTercero: 9, saldo: '50' },
      { cuenta: '130505', nombreCuenta: 'Clientes', tipoTercero: 2, idTercero: 4, saldo: '-70' },
    ]),
    nombresTerceros: vi.fn().mockResolvedValue({
      terceros: new Map([[3, 'Ana (900)']]),
      usuarios: new Map([[9, 'Luis']]),
    }),
    inventarioNegativo: vi.fn().mockResolvedValue(VACIO),
    existeRadian: vi.fn().mockResolvedValue(true),
    documentosRadian: vi.fn().mockResolvedValue(opciones.radian ?? []),
    comprasCandidatas: vi.fn().mockResolvedValue(opciones.compras ?? []),
    notaCierre: vi.fn().mockResolvedValue(opciones.nota ?? null),
    resultadoSinCerrar: vi.fn().mockResolvedValue({ cantidad: 1, filas: [{ cuenta: '4135' }] }),
  };
  const bloqueos = {
    excepciones: vi.fn().mockResolvedValue([{ prefijo: '1592', naturaleza: 'credito' }]),
    rangos: vi.fn().mockResolvedValue(opciones.rangos ?? []),
  };
  const constantes = {
    valores: vi.fn(async () => new Map(Object.entries(opciones.constantes ?? {}))),
  };
  return {
    servicio: new RevisionCierreService(repo as never, bloqueos as never, constantes as never),
    repo,
  };
}

const documento = (o: Record<string, unknown>) => ({
  id: 1,
  cufe: '',
  tipo: 'Factura',
  prefijo: 'FE',
  folio: '10',
  numero: 'FE10',
  fecha: '2026-10-05',
  nitEmisor: '900123',
  emisor: 'Proveedor',
  iva: '0',
  total: '100',
  estadoDian: 'Aprobado',
  revisado: 0,
  motivoRevision: '',
  ...o,
});

describe('RevisionCierreService', () => {
  it('libro completo: bloqueantes, saldos contrarios con excepciones y terceros ordenados', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.revisarCierre('2026-10-01', '2026-10-31', null);
    expect(r.puede_cerrar).toBe(false);
    expect(r.bloqueantes.map((h) => h.codigo)).toEqual(['borradores', 'descuadres']);
    expect(r.bloqueantes[1]?.filas[0]?.tipo).toBe('Nota crédito de cliente');
    expect(repo.inventarioNegativo).toHaveBeenCalledWith('2026-11-01');
    // 159205 tiene excepción crédito: su saldo débito negativo no es contrario
    const cuenta = r.alertas.find((h) => h.codigo === 'volteadas_cuenta');
    expect(cuenta?.filas).toEqual([
      { cuenta: '110505', nombre: 'Caja', saldo: '-5.00', naturaleza: 'Débito' },
    ]);
    const terceros = r.alertas.find((h) => h.codigo === 'volteadas_tercero');
    expect(terceros?.filas.map((f) => [f.tercero, f.saldo])).toEqual([
      ['Tercero #4', '-70'],
      ['Luis', '50'],
      ['Ana (900)', '-10'],
    ]);
  });

  it('saldo contrario por cuenta impide el cierre con INTEGROS_BLOQUEO_VOLTEADAS = bloquear', async () => {
    const { servicio } = crear({ constantes: { INTEGROS_BLOQUEO_VOLTEADAS: 'bloquear' } });
    const r = await servicio.revisarCierre('2026-10-01', '2026-10-31', null);
    expect(r.bloqueantes.map((h) => h.codigo)).toContain('volteadas_cuenta');
  });

  it('por grupos: sin saldos ni inventario; sin cuentas por tercero ("-") no se revisan', async () => {
    const { servicio, repo } = crear({ constantes: { INTEGROS_BLOQUEO_CUENTAS_TERCERO: '-' } });
    await servicio.revisarCierre('2026-10-01', '2026-10-31', ['nomina']);
    expect(repo.borradores).not.toHaveBeenCalled();
    expect(repo.saldosPorCuenta).not.toHaveBeenCalled();
    expect(repo.descuadres).toHaveBeenCalledWith(1, '2026-10-01', '2026-10-31', ['nomina']);
    await servicio.revisarCierre('2026-10-01', '2026-10-31', null);
    expect(repo.saldosPorTercero).not.toHaveBeenCalled();
  });

  it('documentos de la DIAN: casa por CUFE (sin importar mayúsculas) o por NIT y número', async () => {
    const { servicio } = crear({
      radian: [
        documento({ id: 1, cufe: 'ABC' }),
        documento({ id: 2, numero: 'FE-11', folio: '11' }),
        documento({ id: 3, numero: 'FE12', folio: '12' }),
        documento({ id: 4, numero: 'FE13', folio: '13', revisado: 1 }),
        documento({ id: 5, numero: 'FE14', folio: '14', estadoDian: 'Rechazado' }),
        documento({ id: 6, numero: 'FE15', folio: '15' }),
      ],
      compras: [
        { id: 70, ref: 'C70', refProveedor: 'x', estado: 2, nit: '1-1', cufe: 'abc' },
        { id: 71, ref: 'C71', refProveedor: 'FE11', estado: 0, nit: '900123-4', cufe: '' },
        { id: 72, ref: 'C72', refProveedor: 'FE 12', estado: 3, nit: '900123', cufe: '' },
        { id: 73, ref: 'C73', refProveedor: 'FE-12', estado: 1, nit: '900123', cufe: '' },
        { id: 74, ref: 'C74', refProveedor: 'FE15', estado: 3, nit: '900123', cufe: '' },
      ],
    });
    const r = await servicio.revisarCierre('2026-10-01', '2026-10-31', ['compras']);
    const dian = r.alertas.find((h) => h.codigo === 'documentos_dian');
    expect(dian?.filas.map((f) => [f.id, f.estado, f.factura_ref, f.situacion])).toEqual([
      [2, 'borrador', 'C71', 'En borrador'],
      [6, 'anulada', 'C74', 'Anulada en el sistema'],
    ]);
  });

  it('periodo 13: meses abiertos, falta la nota, nota sin asiento, resultado sin cerrar', async () => {
    const sinNota = await crear({
      rangos: [{ desde: '1900-01-01', hasta: '2026-11-30', docType: null }],
    }).servicio.revisarPeriodo13(2026);
    expect(sinNota.bloqueantes.map((h) => [h.codigo, h.filas])).toEqual([
      ['meses_abiertos', [{ mes: 'diciembre de 2026' }]],
      ['sin_nota_cierre', [{ detalle: 'No hay una nota de cierre fiscal validada para 2026.' }]],
    ]);
    const sinAsiento = await crear({
      rangos: [{ desde: '2026-01-01', hasta: '2026-12-31', docType: null }],
      nota: { ref: 'NC-9', filas: 0 },
    }).servicio.revisarPeriodo13(2026);
    expect(sinAsiento.bloqueantes.map((h) => h.codigo)).toEqual(['nota_sin_asiento']);
    const conSaldo = await crear({
      rangos: [{ desde: '2026-01-01', hasta: '2026-12-31', docType: null }],
      nota: { ref: 'NC-9', filas: 30 },
    }).servicio.revisarPeriodo13(2026);
    expect(conSaldo.bloqueantes[0]?.descripcion).toContain('(NC-9)');
  });
});
