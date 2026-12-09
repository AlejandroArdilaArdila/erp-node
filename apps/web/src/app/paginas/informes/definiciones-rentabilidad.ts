import {
  API,
  buscarEn,
  col,
  configMargen,
  fechaDesde,
  fechaHasta,
  lista,
  margenSegunForma,
  notaCosto,
  opcion,
  total,
} from './comunes-informes';
import type { ColumnaInforme, DefInforme } from './informes-def';

const R = `${API}/rentabilidad`;

const AGRUPACION_UTILIDAD = [
  { valor: 'factura', texto: 'Factura' },
  { valor: 'cliente', texto: 'Cliente' },
  { valor: 'producto', texto: 'Producto' },
  { valor: 'categoria', texto: 'Categoría' },
  { valor: 'mes', texto: 'Mes' },
];
const TITULO_CLAVE: Record<string, string> = {
  factura: 'Factura',
  cliente: 'Cliente',
  producto: 'Referencia',
  categoria: 'Categoría',
  mes: 'Mes',
};

export const INFORMES_RENTABILIDAD: DefInforme[] = [
  {
    clave: 'rentabilidad-utilidad',
    titulo: 'Utilidad real',
    grupo: 'Rentabilidad',
    icono: 'savings',
    permiso: 'informes.informes.ver_informe_utilidad_factura',
    descripcion:
      'Venta sin IVA menos el costo de los productos y los costos vinculados a las facturas, agrupado como elija.',
    consulta: `${R}/utilidad/consulta`,
    nota: notaCosto(`${R}/utilidad/margen`),
    configuracion: configMargen(`${R}/utilidad/margen`, 'informes.informes.ver_informe_utilidad_factura'),
    parametros: [
      fechaDesde(),
      fechaHasta(),
      buscarEn('tercero', 'Cliente', `${R}/utilidad/terceros`),
      opcion('agrupacion', 'Agrupar por', AGRUPACION_UTILIDAD, {
        defecto: 'factura',
        requerido: true,
        ancho: 10,
      }),
      { clave: 'soloConCostos', etiqueta: 'Solo facturas con costos vinculados', tipo: 'siNo' },
    ],
    columnas: [],
    columnasDe: (r, p) => {
      const a = String(p['agrupacion'] ?? 'factura');
      const cols: ColumnaInforme[] = [col('clave', TITULO_CLAVE[a] ?? 'Clave', 'texto', { ancho: 180 })];
      if (a === 'factura' || a === 'producto')
        cols.push(col('descripcion', a === 'factura' ? 'Cliente' : 'Producto', 'texto', { ancho: 240 }));
      if (a === 'factura') cols.push(col('fecha', 'Fecha', 'fecha'));
      cols.push(
        col('facturas', 'Facturas', 'entero'),
        col('venta', 'Venta sin IVA', 'moneda'),
        col('costoProductos', 'Costo de productos', 'moneda'),
        col('costosVinculados', 'Costos vinculados', 'moneda'),
        col('utilidad', 'Utilidad', 'moneda'),
        ...margenSegunForma()!(r, p),
      );
      return cols;
    },
    totalesDe: (r) => [
      total('venta', 'Venta'),
      total('costoProductos', 'Costo de productos'),
      total('costosVinculados', 'Costos vinculados'),
      total('utilidad', 'Utilidad'),
      total('margen', 'Margen', r['forma'] === 'valor' ? 'moneda' : 'porcentaje'),
    ],
    orden: { campo: 'utilidad', descendente: true },
    url: (f) => (f['id'] && typeof f['fecha'] === 'string' ? `/v/facturas/${f['id']}` : null),
  },
  {
    clave: 'rentabilidad-margen-producto',
    titulo: 'Margen por producto',
    grupo: 'Rentabilidad',
    icono: 'percent',
    permiso: 'informes.informes.ver_informe_margen_producto',
    descripcion:
      'Cada línea de factura con su precio de venta, su costo y el margen. Filtrar u ordenar por costo o margen es más lento.',
    consulta: `${R}/margen-producto/consulta`,
    nota: notaCosto(`${R}/margen-producto/margen`),
    configuracion: configMargen(
      `${R}/margen-producto/margen`,
      'informes.informes.ver_informe_margen_producto',
    ),
    parametros: [
      fechaDesde(),
      fechaHasta(),
      buscarEn('tercero', 'Cliente', `${R}/margen-producto/terceros`),
      buscarEn('producto', 'Producto', `${R}/margen-producto/productos`),
      {
        clave: 'categorias',
        etiqueta: 'Categorías de producto',
        tipo: 'varias',
        cargar: async (api) =>
          (await api.get<Array<{ id: number; texto: string }>>(`${R}/margen-producto/categorias`)).map(
            (o) => ({ valor: o.id, texto: o.texto }),
          ),
      },
      {
        clave: 'tipos',
        etiqueta: 'Tipo',
        tipo: 'varias',
        opciones: [
          { valor: 0, texto: 'Productos' },
          { valor: 1, texto: 'Servicios' },
        ],
        ancho: 10,
      },
    ],
    columnas: [
      col('fecha', 'Fecha', 'fecha'),
      col('factura', 'Factura', 'texto', { ancho: 140 }),
      col('cliente', 'Cliente', 'texto', { ancho: 220 }),
      col('ref', 'Referencia', 'texto', { ancho: 130 }),
      col('producto', 'Producto', 'texto', { ancho: 240 }),
      lista('tipo', 'Tipo', ['Producto', 'Servicio', 'N/A'], { ancho: 100 }),
      col('cantidad', 'Cantidad', 'numero', { ancho: 100 }),
      col('tasaIva', 'IVA %', 'porcentaje', { ancho: 90 }),
      col('precioVenta', 'Venta sin IVA', 'moneda'),
      col('valorIva', 'IVA', 'moneda'),
      col('precioVentaIva', 'Venta con IVA', 'moneda'),
      col('precioCompra', 'Costo sin IVA', 'moneda'),
      col('precioCompraIva', 'Costo con IVA', 'moneda', { visible: false }),
    ],
    columnasDe: margenSegunForma(),
    orden: { campo: 'fecha', descendente: true },
    url: (f) => (f['idFactura'] ? `/v/facturas/${f['idFactura']}` : null),
  },
  {
    clave: 'rentabilidad-ingresos-cliente',
    titulo: 'Ingresos por cliente y comercial',
    grupo: 'Rentabilidad',
    icono: 'person_pin',
    permiso: 'informes.informes.ver_informe_ingresos_cliente',
    descripcion:
      'Ingresos facturados por cliente y su comercial asignado. Sin fechas, toda la historia.',
    consulta: `${R}/ingresos-cliente/consulta`,
    parametros: [
      fechaDesde(false),
      fechaHasta(false),
      opcion(
        'agrupacion',
        'Agrupar por',
        [
          { valor: 'clienteComercial', texto: 'Cliente y comercial' },
          { valor: 'cliente', texto: 'Cliente' },
          { valor: 'comercial', texto: 'Comercial' },
        ],
        { defecto: 'clienteComercial', requerido: true, ancho: 13 },
      ),
    ],
    columnas: [],
    columnasDe: (_r, p) => {
      const a = String(p['agrupacion'] ?? 'clienteComercial');
      const cols: ColumnaInforme[] = [];
      if (a !== 'comercial') cols.push(col('cliente', 'Cliente', 'texto', { ancho: 260 }));
      if (a !== 'cliente') cols.push(col('comercial', 'Comercial', 'texto', { ancho: 220 }));
      cols.push(
        col('facturas', 'Facturas', 'entero'),
        col('ingresoSinIva', 'Ingreso sin IVA', 'moneda'),
        col('ingreso', 'Ingreso con IVA', 'moneda'),
      );
      return cols;
    },
    totales: [
      total('facturas', 'Facturas', 'entero'),
      total('ingresoSinIva', 'Ingreso sin IVA'),
      total('ingreso', 'Ingreso con IVA'),
    ],
    orden: { campo: 'cliente', descendente: false },
    url: (f) => (f['idCliente'] ? `/v/terceros/${f['idCliente']}` : null),
  },
];
