import {
  API,
  buscarEn,
  categoriasProducto,
  centrosCosto,
  col,
  configCosto,
  fechaDesde,
  fechaHasta,
  notaCosto,
  opcion,
  soloVer,
  TIPO_TERCERO,
  total,
  usuarios,
  variasDe,
} from './comunes-informes';
import type { ExplicacionMargen } from './explicacion-margen.datos';
import { MESES } from './formato-informe';
import type { ColumnaInforme, DefInforme, RespuestaInforme, TotalInforme } from './informes-def';

const V = `${API}/ventas`;

export const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Columnas ene…dic (moneda) y sus totales. */
export const columnasMeses = (): ColumnaInforme[] =>
  MESES_CORTOS.map((m, i) => col(m, MESES[i]!.slice(0, 3), 'moneda', { ancho: 120 }));
export const totalesMeses = (): TotalInforme[] =>
  MESES_CORTOS.map((m, i) => total(m, MESES[i]!.slice(0, 3)));

const ANIOS = (): Array<{ valor: number; texto: string }> => {
  const a = new Date().getFullYear();
  return Array.from({ length: 8 }, (_, i) => ({ valor: a - i, texto: String(a - i) }));
};
const MESES_OPCIONES = MESES.map((m, i) => ({ valor: i + 1, texto: m }));

export const INFORMES_VENTAS: DefInforme[] = [
  {
    clave: 'ventas-resumen',
    titulo: 'Resumen de ventas',
    grupo: 'Ventas',
    icono: 'calendar_month',
    permiso: 'informes.informes.ver_informe_resumen_ventas',
    descripcion:
      'Facturas validadas y pagadas por mes, de todo el historial. Las notas crédito restan.',
    consulta: `${V}/resumen/consulta`,
    parametros: [],
    columnas: [
      col('anio', 'Año', 'anio', { ancho: 90 }),
      col('mes', 'Mes', 'entero', { ancho: 80 }),
      soloVer('mesNombre', 'Nombre del mes', 'texto', { ancho: 140 }),
      col('cantidadFacturas', 'Facturas', 'entero'),
      col('totalFacturado', 'Total facturado', 'moneda', { ancho: 160 }),
      col('promedioFactura', 'Promedio por factura', 'moneda', { ancho: 160 }),
    ],
    orden: { campo: 'anio', descendente: true },
  },
  {
    clave: 'ventas-productos',
    titulo: 'Ventas por producto',
    grupo: 'Ventas',
    icono: 'inventory_2',
    permiso: 'informes.informes.ver_informe_ventas_productos',
    descripcion:
      'Cantidad, venta, costo de la mercancía vendida y margen por producto en el período. Clic en una fila para ver cómo se calculó su margen.',
    consulta: `${V}/productos/consulta`,
    nota: notaCosto(`${V}/productos/costo`),
    configuracion: configCosto(`${V}/productos/costo`, 'informes.informes.ver_informe_ventas_productos'),
    parametros: [fechaDesde(), fechaHasta(), usuarios(), categoriasProducto(), centrosCosto()],
    columnas: [
      col('ref', 'Referencia', 'texto', { ancho: 140 }),
      col('nombre', 'Producto', 'texto', { ancho: 260 }),
      soloVer('servicio', 'Servicio', 'siNo', { visible: false }),
      col('cantidad', 'Cantidad', 'numero', { ancho: 110 }),
      col('precioPromedio', 'Precio promedio', 'moneda'),
      col('total', 'Venta con IVA', 'moneda'),
      col('totalSinIva', 'Venta sin IVA', 'moneda'),
      col('costoPromedio', 'Costo promedio', 'moneda'),
      col('cmv', 'Costo vendido', 'moneda'),
      soloVer('cmvSinIva', 'Costo vendido sin IVA', 'moneda', { visible: false }),
      col('margenValor', 'Margen $', 'moneda'),
      col('margenPorcentaje', 'Margen %', 'porcentaje', { ancho: 110 }),
      soloVer('descuentoMaximo', 'Descuento máx. %', 'porcentaje', { ancho: 120 }),
    ],
    totales: [
      total('total', 'Venta con IVA'),
      total('totalSinIva', 'Venta sin IVA'),
      total('cmv', 'Costo vendido'),
      total('margen', 'Margen'),
    ],
    orden: { campo: 'cantidad', descendente: true },
    explicar: {
      campo: 'margenPorcentaje',
      pedir: (api, f, parametros) =>
        api.post<ExplicacionMargen>(`${V}/productos/explicar`, { idProducto: f['id'], parametros }),
    },
    url: (f) => `/v/productos/${f['id']}`,
  },
  {
    clave: 'ventas-clientes',
    titulo: 'Ventas por cliente y producto',
    grupo: 'Ventas',
    icono: 'groups',
    permiso: 'informes.informes.ver_informe_compras_cliente',
    descripcion:
      'Lo que compró cada cliente, producto por producto. Clic en una fila para ver sus facturas.',
    consulta: `${V}/clientes/consulta`,
    parametros: [
      fechaDesde(),
      fechaHasta(),
      buscarEn('tercero', 'Cliente', `${API}/rentabilidad/utilidad/terceros`),
      categoriasProducto(),
      centrosCosto(),
      {
        clave: 'caja.usuario',
        etiqueta: 'Cajas abiertas por',
        tipo: 'opcion',
        cargar: async (api) =>
          (await api.opciones()).usuarios.map((u) => ({ valor: u.id, texto: u.texto })),
        ayuda: 'Solo las facturas de las cajas que abrió ese usuario',
      },
      {
        clave: 'caja.fechaDesde',
        etiqueta: 'Cajas desde',
        tipo: 'fecha',
        visibleSi: (p) => p['caja.usuario'] !== null && p['caja.usuario'] !== undefined,
        requerido: true,
      },
      {
        clave: 'caja.fechaHasta',
        etiqueta: 'Cajas hasta',
        tipo: 'fecha',
        visibleSi: (p) => p['caja.usuario'] !== null && p['caja.usuario'] !== undefined,
        requerido: true,
      },
    ],
    columnas: [
      col('nit', 'NIT', 'texto', { ancho: 130 }),
      col('cliente', 'Cliente', 'texto', { ancho: 220 }),
      col('referencia', 'Referencia', 'texto', { ancho: 130 }),
      col('producto', 'Producto', 'texto', { ancho: 240 }),
      col('refFactura', 'Última factura', 'texto', { ancho: 140, enlace: true }),
      col('nFacturas', 'Facturas', 'entero'),
      col('usuarioApertura', 'Caja de', 'texto', { ancho: 150 }),
      col('fechaVenta', 'Última venta', 'fecha'),
      col('cantVenta', 'Cantidad', 'numero', { ancho: 110 }),
      col('ventaBruta', 'Venta bruta', 'moneda'),
      col('descuento', 'Descuento', 'moneda'),
      col('ventaNeta', 'Venta neta', 'moneda'),
      col('iva', 'IVA', 'moneda'),
      col('total', 'Total', 'moneda'),
    ],
    totales: [
      total('ventaBruta', 'Venta bruta'),
      total('ventaNeta', 'Venta neta'),
      total('iva', 'IVA'),
      total('total', 'Total'),
    ],
    orden: { campo: 'fechaVenta', descendente: true },
    url: (f) => (f['idFactura'] ? `/v/facturas/${f['idFactura']}` : null),
    detalle: async (api, f, parametros, filtros) => {
      const filas = await api.post<Array<Record<string, unknown>>>(`${V}/clientes/facturas`, {
        idTercero: f['idTercero'],
        idProducto: f['idProducto'],
        parametros,
        filtros,
      });
      return {
        titulo: String(f['producto'] ?? f['referencia'] ?? 'Producto'),
        subtitulo: String(f['cliente'] ?? ''),
        resumen: [
          { etiqueta: 'Cliente', valor: f['cliente'], tipo: 'texto' },
          { etiqueta: 'NIT', valor: f['nit'], tipo: 'texto' },
          { etiqueta: 'Referencia', valor: f['referencia'], tipo: 'texto' },
          { etiqueta: 'Cantidad', valor: f['cantVenta'], tipo: 'numero' },
          { etiqueta: 'Total', valor: f['total'], tipo: 'moneda' },
        ],
        secciones: [
          {
            titulo: 'Facturas',
            columnas: [
              soloVer('ref', 'Factura', 'texto', { ancho: 140 }),
              soloVer('fecha', 'Fecha', 'fecha'),
              soloVer('tipo', 'Tipo', 'texto', { ancho: 110 }),
              soloVer('usuarioApertura', 'Caja de', 'texto', { ancho: 140 }),
              soloVer('cantidad', 'Cantidad', 'numero', { ancho: 100 }),
              soloVer('ventaBruta', 'Venta bruta', 'moneda'),
              soloVer('descuento', 'Descuento', 'moneda'),
              soloVer('ventaNeta', 'Venta neta', 'moneda'),
              soloVer('iva', 'IVA', 'moneda'),
              soloVer('total', 'Total', 'moneda'),
            ],
            filas: filas.map((x) => ({
              ...x,
              tipo: x['tipo'] === 'notaCredito' ? 'Nota crédito' : 'Factura',
            })),
          },
        ],
      };
    },
  },
  {
    clave: 'ventas-productos-mes',
    titulo: 'Ventas de productos por cliente',
    grupo: 'Ventas',
    icono: 'trending_up',
    permiso: 'informes.informes.ver_informe_ventas_productos',
    descripcion:
      'Venta, costo y rentabilidad de cada producto por cliente. Clic en una fila para ver los días.',
    consulta: `${V}/productos-mes/consulta`,
    nota: notaCosto(`${V}/productos-mes/costo`),
    configuracion: configCosto(
      `${V}/productos-mes/costo`,
      'informes.informes.export_informe_ventas_productos',
    ),
    parametros: [
      fechaDesde(),
      fechaHasta(),
      usuarios(),
      categoriasProducto(),
      centrosCosto(),
      buscarEn('producto', 'Producto', `${API}/rentabilidad/margen-producto/productos`),
      opcion(
        'modoRentabilidad',
        'Rentabilidad en',
        [
          { valor: 'pct', texto: 'Porcentaje' },
          { valor: 'monto', texto: 'Pesos' },
        ],
        { defecto: 'pct', requerido: true, ancho: 10 },
      ),
    ],
    // En pesos, la columna "rentabilidad" (la que filtra y ordena el servidor) muestra el margen.
    aRespuesta: (r, p) =>
      p['modoRentabilidad'] === 'monto'
        ? { ...r, filas: r.filas.map((f) => ({ ...f, porcentaje: f['rentabilidad'], rentabilidad: f['margenValor'] })) }
        : r,
    columnas: [
      col('cliente', 'Cliente', 'texto', { ancho: 220 }),
      col('nit', 'NIT', 'texto', { ancho: 130 }),
      col('refProducto', 'Referencia', 'texto', { ancho: 130 }),
      col('producto', 'Producto', 'texto', { ancho: 240 }),
      col('valorAntesImpuesto', 'Antes de impuesto', 'moneda'),
      col('impuesto', 'Impuesto', 'moneda'),
      col('valorTotal', 'Total', 'moneda'),
      col('costo', 'Costo', 'moneda'),
      soloVer('costoSinIva', 'Costo sin IVA', 'moneda', { visible: false }),
      soloVer('descuentoMaximo', 'Descuento máx. %', 'porcentaje', { ancho: 120, visible: false }),
    ],
    columnasDe: (_r, p) =>
      p['modoRentabilidad'] === 'monto'
        ? [col('rentabilidad', 'Rentabilidad $', 'moneda'), soloVer('porcentaje', 'Rentabilidad %', 'porcentaje', { ancho: 120 })]
        : [col('rentabilidad', 'Rentabilidad %', 'porcentaje', { ancho: 120 }), soloVer('margenValor', 'Margen $', 'moneda')],
    totales: [
      total('valorAntesImpuesto', 'Antes de impuesto'),
      total('impuesto', 'Impuesto'),
      total('valorTotal', 'Total'),
      total('costo', 'Costo'),
    ],
    orden: { campo: 'cliente', descendente: false },
    explicar: {
      campo: 'rentabilidad',
      pedir: (api, f, parametros) =>
        api.post<ExplicacionMargen>(`${V}/productos-mes/explicar`, {
          idProducto: f['idProducto'],
          idCliente: f['idCliente'],
          parametros,
        }),
    },
    detalle: async (api, f, parametros) => {
      const dias = await api.post<Array<Record<string, unknown>>>(`${V}/productos-mes/dias`, {
        idCliente: f['idCliente'],
        idProducto: f['idProducto'],
        parametros,
      });
      return {
        titulo: String(f['producto'] ?? f['refProducto'] ?? 'Producto'),
        subtitulo: String(f['cliente'] ?? ''),
        resumen: [
          { etiqueta: 'Cliente', valor: f['cliente'], tipo: 'texto' },
          { etiqueta: 'Referencia', valor: f['refProducto'], tipo: 'texto' },
          { etiqueta: 'Total', valor: f['valorTotal'], tipo: 'moneda' },
          { etiqueta: 'Costo', valor: f['costo'], tipo: 'moneda' },
        ],
        secciones: [
          {
            titulo: 'Ventas por día',
            columnas: [
              soloVer('fecha', 'Fecha', 'fecha'),
              soloVer('cantidad', 'Cantidad', 'numero', { ancho: 100 }),
              soloVer('valorAntesImpuesto', 'Antes de impuesto', 'moneda'),
              soloVer('impuesto', 'Impuesto', 'moneda'),
              soloVer('valorTotal', 'Total', 'moneda'),
              soloVer('costo', 'Costo', 'moneda'),
              soloVer('rentabilidad', 'Rentabilidad %', 'porcentaje', { ancho: 120 }),
              soloVer('descuentoMaximo', 'Descuento máx. %', 'porcentaje', { ancho: 120 }),
            ],
            filas: dias,
          },
        ],
      };
    },
  },
  {
    clave: 'ventas-comparativo',
    titulo: 'Comparativo de ventas año vs año',
    grupo: 'Ventas',
    icono: 'compare_arrows',
    permiso: 'informes.informes.ver_informe_comparativoVentasYvY',
    descripcion:
      'Ventas por cliente o producto en los meses elegidos de cada año, con la variación del año más reciente frente al anterior.',
    consulta: `${V}/comparativo-anual/consulta`,
    parametros: [
      opcion(
        'modo',
        'Filas por',
        [
          { valor: 'cliente', texto: 'Cliente' },
          { valor: 'producto', texto: 'Producto' },
        ],
        { defecto: 'cliente', requerido: true, ancho: 9 },
      ),
      opcion(
        'metrica',
        'Comparar',
        [
          { valor: 'monto', texto: 'Monto con IVA' },
          { valor: 'cantidad', texto: 'Cantidad' },
        ],
        { defecto: 'monto', requerido: true, ancho: 10 },
      ),
      {
        clave: 'anios',
        etiqueta: 'Años',
        tipo: 'varias',
        opciones: ANIOS(),
        defecto: () => [new Date().getFullYear(), new Date().getFullYear() - 1],
        ancho: 12,
      },
      {
        clave: 'meses',
        etiqueta: 'Meses',
        tipo: 'varias',
        opciones: MESES_OPCIONES,
        defecto: () => [new Date().getMonth() + 1],
        ancho: 14,
      },
      variasDe('categorias', 'Categorías de cliente', `${V}/comparativo-anual/categorias`),
      opcion('tipoCliente', 'Tipo de cliente', TIPO_TERCERO, { nuloExplicito: true }),
    ],
    columnas: [col('nombre', 'Nombre', 'texto', { ancho: 280 })],
    columnasDe: (r) => columnasComparativo(r, 'Mes', 'variacion', 'moneda'),
    totalesDe: (r) => totalesComparativo(r, 'variacion'),
    aRespuesta: (r) => conNuevo(r, 'variacion'),
    orden: { campo: 'nombre', descendente: false },
  },
  {
    clave: 'ventas-mensuales-cliente',
    titulo: 'Ventas mensuales por cliente',
    grupo: 'Ventas',
    icono: 'calendar_view_month',
    permiso: 'informes.informes.ver_informe_compras_cliente',
    descripcion:
      'Total con IVA de cada cliente mes a mes, su participación en el total y el valor ponderado.',
    consulta: `${V}/mensuales-cliente/consulta`,
    parametros: [
      opcion(
        'modo',
        'Período',
        [
          { valor: 'anio', texto: 'Un año' },
          { valor: 'rango', texto: 'Rango de fechas' },
        ],
        { defecto: 'anio', requerido: true, ancho: 10 },
      ),
      {
        clave: 'anio',
        etiqueta: 'Año',
        tipo: 'anio',
        defecto: () => new Date().getFullYear(),
        visibleSi: (p) => p['modo'] !== 'rango',
      },
      { ...fechaDesde(), visibleSi: (p) => p['modo'] === 'rango' },
      { ...fechaHasta(), visibleSi: (p) => p['modo'] === 'rango' },
      variasDe('categorias', 'Categorías de producto', `${V}/mensuales-cliente/categorias`),
      opcion('tipoCliente', 'Tipo de cliente', TIPO_TERCERO, { nuloExplicito: true }),
      centrosCosto(),
    ],
    columnas: [
      col('nit', 'NIT', 'texto', { ancho: 130 }),
      col('cliente', 'Cliente', 'texto', { ancho: 240 }),
      ...columnasMeses(),
      col('total', 'Total', 'moneda'),
      col('porcentajeParticipacion', 'Participación %', 'porcentaje', { ancho: 120 }),
      col('valorPonderado', 'Valor ponderado', 'moneda'),
      col('porcentajePonderado', 'Ponderado %', 'porcentaje', { ancho: 120 }),
    ],
    totales: [...totalesMeses(), total('total', 'Total'), total('valorPonderado', 'Ponderado')],
    orden: { campo: 'total', descendente: true },
    url: (f) => (f['idTercero'] ? `/v/terceros/${f['idTercero']}` : null),
  },
];

/**
 * Columnas de un comparativo año vs año: por cada año (de mayor a menor) su acumulado y sus
 * meses, y la variación si hay dos años o más. `sufijoMes` es 'Mes' en ventas y 'mes' en compras.
 */
export function columnasComparativo(
  r: Record<string, unknown>,
  sufijoMes: 'Mes' | 'mes',
  campoVariacion: string,
  tipo: 'moneda' | 'numero',
): ColumnaInforme[] {
  const anios = (r['anios'] as number[] | undefined) ?? [];
  const meses = (r['meses'] as number[] | undefined) ?? [];
  const metrica = r['metrica'] === 'cantidad' ? 'numero' : tipo;
  const cols: ColumnaInforme[] = [];
  for (const a of anios) {
    cols.push(col(`anio${a}`, String(a), metrica, { ancho: 140 }));
    if (meses.length > 1)
      for (const m of meses)
        cols.push(col(`anio${a}${sufijoMes}${m}`, `${MESES[m - 1]!.slice(0, 3)} ${a}`, metrica, { ancho: 120 }));
  }
  if (anios.length >= 2)
    cols.push(col(campoVariacion, `Variación ${anios[0]}/${anios[1]} %`, 'porcentaje', { ancho: 140 }));
  return cols;
}

export function totalesComparativo(r: Record<string, unknown>, campoVariacion: string): TotalInforme[] {
  const anios = (r['anios'] as number[] | undefined) ?? [];
  const tipo = r['metrica'] === 'cantidad' ? 'numero' : 'moneda';
  const t: TotalInforme[] = anios.map((a) => total(`anio${a}`, String(a), tipo));
  if (anios.length >= 2) t.push(total(campoVariacion, 'Variación', 'porcentaje'));
  return t;
}

/** Variación null con dos años o más = sin ventas el año anterior: se muestra "Nuevo". */
export function conNuevo(r: RespuestaInforme, campo: string): RespuestaInforme {
  if (((r['anios'] as number[] | undefined)?.length ?? 0) < 2) return r;
  const nuevo = (o: Record<string, unknown>) => (o[campo] === null ? { ...o, [campo]: 'Nuevo' } : o);
  return { ...r, filas: r.filas.map(nuevo), totales: r.totales ? nuevo(r.totales) : r.totales };
}
