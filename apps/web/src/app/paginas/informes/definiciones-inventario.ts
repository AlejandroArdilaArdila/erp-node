import {
  API,
  categoriasProducto,
  col,
  configCosto,
  fechaDesde,
  fechaHasta,
  lista,
  notaCosto,
  siNoTexto,
  total,
  usuarios,
} from './comunes-informes';
import type { DefInforme } from './informes-def';

const I = `${API}/inventario`;

export const INFORMES_INVENTARIO: DefInforme[] = [
  {
    clave: 'inventario-existencias',
    titulo: 'Existencias valorizadas',
    grupo: 'Inventario',
    icono: 'warehouse',
    permiso: 'informes.informes.ver_informe_inventario',
    descripcion:
      'Existencias actuales por producto, almacén y lote, con su costo, precio de venta y margen.',
    consulta: `${I}/existencias/consulta`,
    nota: notaCosto(`${I}/existencias/costo`),
    configuracion: configCosto(
      `${I}/existencias/costo`,
      'informes.informes.export_informe_inventario',
      true,
    ),
    parametros: [
      categoriasProducto(),
      {
        clave: 'productos',
        etiqueta: 'Productos',
        tipo: 'busqueda',
        varios: true,
        ancho: 24,
        buscar: async (api, q) =>
          (
            await api.get<Array<{ id: number; texto: string | null }>>(
              `${I}/existencias/productos`,
              { q },
            )
          ).map((o) => ({ valor: o.id, texto: o.texto ?? String(o.id) })),
      },
    ],
    aRespuesta: (r) => ({
      ...r,
      filas: r.filas.map((f) => ({
        ...f,
        codigosBarras: Array.isArray(f['codigosBarras'])
          ? (f['codigosBarras'] as string[]).join(', ')
          : f['codigosBarras'],
      })),
    }),
    columnas: [
      col('ref', 'Referencia', 'texto', { ancho: 140 }),
      col('codigosBarras', 'Códigos de barras', 'texto', { ancho: 160 }),
      col('nombre', 'Producto', 'texto', { ancho: 260 }),
      col('categoriaProveedor', 'Proveedor (categoría)', 'texto', { ancho: 180 }),
      col('almacen', 'Almacén', 'texto', { ancho: 160 }),
      col('lote', 'Lote', 'texto', { ancho: 120 }),
      col('entradas', 'Entradas', 'numero', { ancho: 110, visible: false }),
      col('salidas', 'Salidas', 'numero', { ancho: 110, visible: false }),
      col('stock', 'Existencia', 'numero', { ancho: 110 }),
      col('costoUnitario', 'Costo unitario', 'moneda'),
      col('costoTotal', 'Costo total', 'moneda'),
      col('precioVentaIva', 'Precio de venta', 'moneda'),
      col('margen', 'Margen %', 'porcentaje', { ancho: 110 }),
      siNoTexto('enVenta', 'En venta'),
      siNoTexto('enCompra', 'En compra'),
    ],
    totales: [
      total('costoUnitario', 'Costo unitario'),
      total('costoTotal', 'Costo total'),
      total('precioVentaIva', 'Precio de venta'),
    ],
    orden: { campo: 'ref', descendente: false },
    url: (f) => `/v/productos/${f['idProducto']}`,
  },
  {
    clave: 'inventario-agotados',
    titulo: 'Mercancía agotada',
    grupo: 'Inventario',
    icono: 'remove_shopping_cart',
    permiso: 'informes.informes.ver_informe_mercancia_agotada',
    descripcion:
      'Productos sin existencias, con su proveedor y su última compra (filtre "Existencia" para afinar).',
    consulta: `${I}/mercancia-agotada/consulta`,
    parametros: [],
    columnas: [
      col('ref', 'Referencia', 'texto', { ancho: 140 }),
      col('nombre', 'Producto', 'texto', { ancho: 260 }),
      col('stock', 'Existencia', 'numero', { ancho: 110 }),
      col('almacen', 'Almacén', 'texto', { ancho: 160 }),
      col('proveedor', 'Proveedor', 'texto', { ancho: 200 }),
      col('refProveedor', 'Ref. proveedor', 'texto', { ancho: 140 }),
      col('ultimaCompra', 'Última compra', 'fecha'),
      col('ultimaFactura', 'Última factura', 'texto', { ancho: 140 }),
      siNoTexto('enVenta', 'En venta'),
      siNoTexto('enCompra', 'En compra'),
    ],
    orden: { campo: 'nombre', descendente: false },
    url: (f) => `/v/productos/${f['idProducto']}`,
  },
  {
    clave: 'inventario-reabastecimiento',
    titulo: 'Reabastecimiento',
    grupo: 'Inventario',
    icono: 'autorenew',
    permiso: 'informes.informes.ver_informe_reabastecimiento',
    descripcion:
      'Cantidad promedio por compra y días promedio entre compras de cada producto, con su existencia.',
    consulta: `${I}/reabastecimiento/consulta`,
    parametros: [],
    columnas: [
      col('ref', 'Referencia', 'texto', { ancho: 140 }),
      col('nombre', 'Producto', 'texto', { ancho: 280 }),
      col('promedioCantidad', 'Cantidad promedio', 'numero', { ancho: 140 }),
      col('promedioDias', 'Días entre compras', 'numero', { ancho: 140 }),
      col('ultimaCompra', 'Última compra', 'fecha'),
      col('stock', 'Existencia', 'numero', { ancho: 110 }),
      siNoTexto('enVenta', 'En venta'),
      siNoTexto('enCompra', 'En compra'),
    ],
    orden: { campo: 'ref', descendente: false },
    url: (f) => `/v/productos/${f['idProducto']}`,
  },
  {
    clave: 'inventario-ajustes-salida',
    titulo: 'Ajustes de inventario',
    grupo: 'Inventario',
    icono: 'tune',
    permiso: 'informes.informes.ver_informe_ajustes_de_salida',
    descripcion:
      'Movimientos manuales de inventario (sin documento de origen), valorizados al costo de la fecha.',
    consulta: `${I}/ajustes-salida/consulta`,
    parametros: [fechaDesde(), fechaHasta(), usuarios('Usuarios')],
    columnas: [
      col('fecha', 'Fecha', 'fecha'),
      col('refProducto', 'Referencia', 'texto', { ancho: 140 }),
      col('producto', 'Producto', 'texto', { ancho: 240 }),
      // E/S: el filtro de lista envía la letra y la celda la muestra.
      lista('tipo', 'Tipo', ['E', 'S'], {
        ancho: 100,
        opciones: [
          { valor: 'E', texto: 'Entrada' },
          { valor: 'S', texto: 'Salida' },
        ],
      }),
      col('cantidadOriginal', 'Cantidad registrada', 'numero', { ancho: 140, visible: false }),
      col('cantidad', 'Cantidad', 'numero', { ancho: 110 }),
      col('costoUnitario', 'Costo unitario', 'moneda'),
      col('costoTotal', 'Costo total', 'moneda'),
      col('valorConIva', 'Valor con IVA', 'moneda'),
      col('tasaIva', 'IVA %', 'porcentaje', { ancho: 90 }),
      col('fechaPrecio', 'Fecha del precio', 'fecha', { visible: false }),
      col('costoFicha', 'Costo de la ficha', 'moneda', { visible: false }),
      col('etiqueta', 'Etiqueta', 'texto', { ancho: 220 }),
      col('codigoInventario', 'Código de inventario', 'texto', { ancho: 150, visible: false }),
      col('lote', 'Lote', 'texto', { ancho: 110 }),
      col('idUsuario', 'Usuario (id)', 'entero', { visible: false }),
      col('unidadMedida', 'Unidad', 'texto', { ancho: 100, visible: false }),
      col('unidadEmbalaje', 'Embalaje', 'texto', { ancho: 100, visible: false }),
      col('idMovimiento', 'Movimiento', 'entero', { visible: false }),
      siNoTexto('enVenta', 'En venta'),
      siNoTexto('enCompra', 'En compra'),
    ],
    totales: [
      total('cantidad', 'Cantidad', 'numero'),
      total('costo', 'Costo'),
      total('valorConIva', 'Valor con IVA'),
    ],
    orden: { campo: 'fecha', descendente: true },
    url: (f) => `/v/productos/${f['idProducto']}`,
  },
];
