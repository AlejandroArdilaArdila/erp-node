import {
  type DatosFotoFactura,
  type DefinicionExtra,
  dineroAuditoria,
  diferencias,
  fechaAuditoria,
  fotoFactura,
  numeroAuditoria,
  textoEventoAuditoria,
  tituloEvento,
} from './factura-proveedor-auditoria.js';

const vacia = (): DatosFotoFactura => ({
  ref: '',
  refProveedor: null,
  etiqueta: null,
  proveedor: '',
  tipo: 0,
  estado: 0,
  pagada: false,
  codigoCierre: null,
  notaCierre: null,
  fecha: null,
  vencimiento: null,
  condicionPago: '',
  modoPago: '',
  cuenta: '',
  proyecto: '',
  facturaOrigen: '',
  autoliquidacionIva: false,
  incoterms: '',
  modoTransporte: '',
  moneda: null,
  tasaMoneda: null,
  modeloPdf: null,
  notaPublica: null,
  notaPrivada: null,
  totalSinIva: null,
  totalIva: null,
  totalConIva: null,
  extras: null,
  lineas: [],
  pagos: [],
  descuentos: [],
  movimientosStock: [],
  notasCredito: [],
  vinculos: [],
  correos: [],
  enlaces: [],
});

const def = (d: Partial<DefinicionExtra> & { nombre: string }): DefinicionExtra => ({
  etiqueta: d.nombre,
  tipo: 'double',
  visible: true,
  calculado: false,
  ...d,
});
// Como en mercaboy: retefuente y CIIU ocultos (list = 0), almacén e IBUA visibles.
const EXTRAS = {
  cabecera: [
    def({ nombre: 'retefuente', etiqueta: 'Retefuente', visible: false }),
    def({ nombre: 'fk_almacen_compra', etiqueta: 'Almacén', tipo: 'sellist' }),
    def({ nombre: 'ibua', etiqueta: 'IBUA' }),
    def({ nombre: 'ciiu_aplicado', etiqueta: 'CIIU aplicado', tipo: 'varchar', visible: false }),
  ],
  linea: [],
};
const linea = (id: number, rang: number, l: Partial<DatosFotoFactura['lineas'][number]>) => ({
  id,
  rang,
  refProducto: null,
  nombreProducto: null,
  descripcion: null,
  cantidad: null,
  precio: null,
  descuento: null,
  iva: null,
  totalSinIva: null,
  totalConIva: null,
  extras: null,
  ...l,
});

describe('auditoría de la factura de proveedor (integros auditoria_tabs)', () => {
  it('numeroAuditoria = (string) (float) de PHP (vectores de php83)', () => {
    const vectores: Array<[string, string]> = [
      ['1.00000000', '1'],
      ['40', '40'],
      ['2.5', '2.5'],
      ['12345.67000000', '12345.67'],
      ['0.1', '0.1'],
      ['1234567890123456', '1.2345678901235E+15'],
      ['0.00001234', '1.234E-5'],
      ['1e20', '1.0E+20'],
      ['-3.50', '-3.5'],
      ['19.000', '19'],
      ['0.0001', '0.0001'],
      ['0.00012345678901234', '0.00012345678901234'],
      ['99999999999999.5', '1.0E+14'],
      ['12345678901234', '12345678901234'],
      ['0.5', '0.5'],
    ];
    for (const [v, php] of vectores) expect(numeroAuditoria(v)).toBe(php);
    expect(numeroAuditoria(null)).toBe('');
  });

  it('dinero y fechas como la ficha (es_CO)', () => {
    expect(dineroAuditoria('238017.76000000')).toBe('238.017,76');
    expect(dineroAuditoria('5256')).toBe('5.256,00');
    expect(dineroAuditoria('0')).toBe('0,00');
    expect(dineroAuditoria(null)).toBe('');
    expect(fechaAuditoria('2026-12-31')).toBe('31/12/2026');
    expect(fechaAuditoria(null)).toBe('');
  });

  it('la creación desde una orden da la misma nota que integros (copia de mercaboy)', () => {
    const despues = fotoFactura(
      {
        ...vacia(),
        ref: '(PROV82)',
        refProveedor: 'FV-100',
        etiqueta: 'Compra de diciembre',
        proveedor: 'EPS Sanitas',
        fecha: '2026-12-01',
        vencimiento: '2026-12-31',
        condicionPago: '30 days end of month',
        modoPago: 'Credit Transfer',
        cuenta: 'Nequi',
        moneda: 'COP',
        tasaMoneda: '1.00000000',
        notaPublica: 'Entregar en bodega',
        notaPrivada: 'Revisar precios',
        totalSinIva: '238017.76000000',
        totalIva: '45223.37000000',
        totalConIva: '283241.13000000',
        extras: {
          valores: { retefuente: '0', fk_almacen_compra: '0', ibua: null, ciiu_aplicado: '8430' },
          etiquetas: {},
        },
        lineas: [
          linea(301, 1, {
            refProducto: '15266',
            nombreProducto: 'Gelatina Alquería',
            descripcion: 'Gelatina Alquería',
            cantidad: '40',
            precio: '5256',
            descuento: '0',
            iva: '19.000',
            totalSinIva: '210240',
            totalConIva: '250185.6',
          }),
          linea(302, 2, {
            refProducto: '11468',
            nombreProducto: 'Papas',
            descripcion: 'Papas',
            cantidad: '2.5',
            precio: '12345.67',
            descuento: '10',
            iva: '19',
            totalSinIva: '27777.76',
            totalConIva: '33055.53',
          }),
        ],
        vinculos: [{ id: 7, texto: 'order_supplier #7' }],
      },
      EXTRAS,
    );
    const cambios = diferencias(new Map(), despues);
    const { etiqueta, nota } = textoEventoAuditoria(
      { ref: '(PROV82)', refProveedor: 'FV-100' },
      cambios,
      true,
    );
    expect(etiqueta).toBe('Factura de proveedor (PROV82) creada (Factura)');
    expect(nota.split('\n')).toEqual([
      'Factura de proveedor (PROV82) - FV-100',
      'Pestaña: Factura',
      'Referencia: (vacío) -> (PROV82)',
      'Ref. proveedor: (vacío) -> FV-100',
      'Etiqueta: (vacío) -> Compra de diciembre',
      'Proveedor: (vacío) -> EPS Sanitas',
      'Tipo: (vacío) -> Estándar',
      'Estado: (vacío) -> Borrador',
      'Pagada: (vacío) -> No',
      'Fecha de facturación: (vacío) -> 01/12/2026',
      'Fecha límite de pago: (vacío) -> 31/12/2026',
      'Condiciones de pago: (vacío) -> 30 days end of month',
      'Forma de pago: (vacío) -> Credit Transfer',
      'Cuenta bancaria: (vacío) -> Nequi',
      'Autoliquidación de IVA: (vacío) -> No',
      'Moneda: (vacío) -> COP',
      'Tasa de cambio: (vacío) -> 1',
      'Nota pública: (vacío) -> Entregar en bodega',
      'Nota privada: (vacío) -> Revisar precios',
      'Total sin IVA: (vacío) -> 238.017,76',
      'Total IVA: (vacío) -> 45.223,37',
      'Total con IVA: (vacío) -> 283.241,13',
      'CIIU aplicado: (vacío) -> 8430',
      'Línea 1 (15266) - Producto: (vacío) -> 15266 - Gelatina Alquería',
      'Línea 1 (15266) - Descripción: (vacío) -> Gelatina Alquería',
      'Línea 1 (15266) - Cantidad: (vacío) -> 40',
      'Línea 1 (15266) - Precio unitario: (vacío) -> 5.256,00',
      'Línea 1 (15266) - Descuento %: (vacío) -> 0',
      'Línea 1 (15266) - IVA %: (vacío) -> 19',
      'Línea 1 (15266) - Total sin IVA: (vacío) -> 210.240,00',
      'Línea 1 (15266) - Total con IVA: (vacío) -> 250.185,60',
      'Línea 1 (15266) - Posición: (vacío) -> 1',
      'Línea 2 (11468) - Producto: (vacío) -> 11468 - Papas',
      'Línea 2 (11468) - Descripción: (vacío) -> Papas',
      'Línea 2 (11468) - Cantidad: (vacío) -> 2.5',
      'Línea 2 (11468) - Precio unitario: (vacío) -> 12.345,67',
      'Línea 2 (11468) - Descuento %: (vacío) -> 10',
      'Línea 2 (11468) - IVA %: (vacío) -> 19',
      'Línea 2 (11468) - Total sin IVA: (vacío) -> 27.777,76',
      'Línea 2 (11468) - Total con IVA: (vacío) -> 33.055,53',
      'Línea 2 (11468) - Posición: (vacío) -> 2',
      'Documento vinculado: (vacío) -> order_supplier #7',
    ]);
  });

  it('los valores largos se recortan a 80 caracteres (dol_trunc: solo si sobran 2 o más)', () => {
    const largo = 'x'.repeat(90);
    const { nota } = textoEventoAuditoria(
      { ref: 'FP-1', refProveedor: null },
      [
        { campo: 'libelle', etiqueta: 'Etiqueta', antes: '', despues: largo },
        { campo: 'note_public', etiqueta: 'Nota', antes: 'y'.repeat(81), despues: '' },
      ],
      false,
    );
    expect(nota.split('\n')).toEqual([
      'Factura de proveedor FP-1',
      'Pestaña: Factura',
      `Etiqueta: (vacío) -> ${'x'.repeat(80)}…`,
      `Nota: ${'y'.repeat(81)} -> (vacío)`,
    ]);
  });

  it('título del evento según lo que cambió', () => {
    const c = (campo: string, antes: string, despues: string) => ({
      campo,
      etiqueta: campo,
      antes,
      despues,
    });
    expect(tituloEvento([c('libelle', '', 'x')])).toBe('');
    expect(tituloEvento([c('fk_statut', 'Borrador', 'Validada')])).toBe('validada');
    expect(tituloEvento([c('linea_5_producto', '', 'P1 - Uno')])).toBe('línea agregada');
    expect(tituloEvento([c('pago_3', '', '1.000,00 - 01/12/2026')])).toBe(
      'pago registrado (1.000,00)',
    );
  });
});
