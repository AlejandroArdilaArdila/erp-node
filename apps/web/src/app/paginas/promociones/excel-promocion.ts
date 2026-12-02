import { Workbook } from '@syncfusion/ej2-excel-export';
import {
  type AuditoriaPromocion,
  CLIENTES_PROMOCION,
  type CompraPromocion,
  ESTADOS_PROMOCION,
  type FichaPromocion,
  type PromocionesApi,
  PROVEEDORES_PROMOCION,
  TIPOS_DESCUENTO,
  TIPOS_PROMOCION,
} from './promociones-api';

type Valor = string | number | null | undefined;

interface Hoja {
  nombre: string;
  titulo: string;
  /** Una tabla: encabezados y filas. */
  encabezados: string[];
  filas: Valor[][];
  anchos?: number[];
  nota?: string;
}

const ENCABEZADO = {
  bold: true,
  backColor: '#E8E8E8',
  borders: { color: '#BDBDBD', lineStyle: 'thin' },
};
const TITULO = { bold: true, fontSize: 13 };
const numero = (t: string | null | undefined): number | null =>
  t === null || t === undefined || t === '' || !Number.isFinite(Number(t)) ? null : Number(t);
const siNo = (b: boolean) => (b ? 'Sí' : 'No');

/** Arma el JSON de una hoja de Syncfusion: título, nota opcional, encabezados y filas. */
function hojaJson(h: Hoja) {
  const filas: Array<{
    index: number;
    cells: Array<{ index: number; value?: Valor; style?: object }>;
  }> = [{ index: 1, cells: [{ index: 1, value: h.titulo, style: TITULO }] }];
  let i = 2;
  if (h.nota) filas.push({ index: i++, cells: [{ index: 1, value: h.nota }] });
  i++;
  filas.push({
    index: i++,
    cells: h.encabezados.map((e, c) => ({ index: c + 1, value: e, style: ENCABEZADO })),
  });
  for (const f of h.filas) {
    filas.push({
      index: i++,
      cells: f.map((v, c) => ({ index: c + 1, value: v ?? '' })).filter((c) => c.value !== ''),
    });
  }
  return {
    name: h.nombre,
    columns: h.encabezados.map((_, c) => ({ index: c + 1, width: h.anchos?.[c] ?? 120 })),
    rows: filas,
  };
}

function descuentoTexto(p: FichaPromocion): string {
  if (!p.descuento || Number(p.descuento) === 0) return '';
  if (p.tipoDescuento === 2) return `${p.descuento} unidades de regalo`;
  if (p.tipoDescuento === 3) return `$ ${p.descuento} ${p.descuentoConIva ? 'con IVA' : 'sin IVA'}`;
  return `${p.descuento} % ${p.descuentoConIva ? 'sobre el precio con IVA' : 'sobre el precio sin IVA'}`;
}

const VENTAS = [
  'Unidades vendidas',
  'Vendido sin impuestos',
  'Facturas',
  'Precio promedio',
  'Utilidad',
];

/**
 * Libro de Excel de UNA promoción con todo lo que tiene, cada parte en su pestaña: Promoción
 * (parámetros), A quién aplica, Productos y Productos con descuento (con sus ventas en la vigencia),
 * Ventas (cada línea vendida), Historial y auditorías de terceros y de productos.
 */
export function libroPromocion(
  p: FichaPromocion,
  compras: { compras: CompraPromocion[]; completo: boolean },
  a: AuditoriaPromocion,
  ahora = new Date(),
): Workbook {
  const hojas: Hoja[] = [];
  const nombre = `${p.codigo ?? ''} · ${p.descripcion ?? ''}`;
  const exportado = ahora.toLocaleString('es-CO');

  hojas.push({
    nombre: 'Promoción',
    titulo: nombre,
    nota: `Exportado el ${exportado}`,
    encabezados: ['Dato', 'Valor'],
    anchos: [230, 420],
    filas: [
      ['Código', p.codigo],
      ['Descripción', p.descripcion],
      ['Estado', ESTADOS_PROMOCION[p.estado]],
      ['Tipo', TIPOS_PROMOCION[p.tipo] ?? p.tipo],
      ['Prioridad', p.prioridad],
      ['Inicio', p.inicio],
      ['Fin', p.fin],
      ['Tipo de descuento', p.tipoDescuento ? TIPOS_DESCUENTO[p.tipoDescuento] : ''],
      ['Descuento', descuentoTexto(p)],
      ['Cantidad a comprar', p.cantidadCompra],
      ['Valor mínimo de compra', numero(p.valorMinimoCompra)],
      ['Cantidad mínima de productos', p.cantidadMinimaProductos],
      ['Cantidad máxima de productos', p.cantidadMaximaProductos],
      [
        'Precios',
        p.todosLosPrecios || p.nivelesPrecio.length === 0
          ? 'Todos los niveles'
          : p.nivelesPrecio.map((x) => `Precio ${x}`).join(', '),
      ],
      ['Solo promoción', siNo(p.soloPromocion)],
      ['Validar costo', siNo(p.validarCosto)],
      ['Productos con descuento no suman al mínimo', siNo(p.descuentoNoSumaMinimo)],
      ['Mensaje en la tirilla', p.mensajeTirilla],
      ['Clientes', CLIENTES_PROMOCION[p.clientes] ?? p.clientes],
      ['Proveedores', PROVEEDORES_PROMOCION[p.proveedores] ?? p.proveedores],
      [
        'Almacenes',
        p.almacenes === 2 ? p.almacenesElegidos.map((x) => x.nombre).join(', ') : 'Todos',
      ],
      ['Productos', p.productos],
      ['Productos con descuento', p.productosDescuento],
      ['Clientes que compraron', p.compradores],
    ],
  });

  hojas.push({
    nombre: 'A quién aplica',
    titulo: `A quién aplica · ${nombre}`,
    encabezados: ['Tipo', 'Nombre', 'Documento'],
    anchos: [180, 320, 140],
    filas: [
      ...p.clientesElegidos.map((x) => ['Cliente', x.nombre, x.documento]),
      ...p.categoriasClientes.map((x) => ['Categoría de clientes', x.nombre, '']),
      ...p.proveedoresElegidos.map((x) => ['Proveedor', x.nombre, x.documento]),
      ...p.categoriasProveedores.map((x) => ['Categoría de proveedores', x.nombre, '']),
      ...p.almacenesElegidos.map((x) => ['Almacén', x.nombre, '']),
    ],
    nota: `Clientes: ${CLIENTES_PROMOCION[p.clientes] ?? p.clientes} · Proveedores: ${PROVEEDORES_PROMOCION[p.proveedores] ?? p.proveedores}`,
  });

  hojas.push({
    nombre: p.tipo === 4 ? 'Productos que se compran' : 'Productos',
    titulo: `Productos · ${nombre}`,
    nota: 'Ventas en la vigencia: facturas validadas o pagadas creadas entre el inicio y el fin; las notas crédito restan. Utilidad con el último costo de compra.',
    encabezados: [
      'Referencia',
      'Producto',
      'Precio sin IVA',
      'IVA %',
      'Costo',
      'Cantidad a comprar',
      'Cantidad de regalo',
      'Tope de regalo',
      'Descuento propio',
      'Regalos',
      ...VENTAS,
    ],
    anchos: [110, 260, 100, 60, 100, 90, 90, 90, 100, 260, 100, 120, 70, 100, 110],
    filas: p.lineas.map((l) => [
      l.ref,
      l.nombre,
      numero(l.precio),
      numero(l.iva),
      numero(l.costo),
      l.cantidadCompra,
      l.cantidadRegalo,
      l.cantidadMaximaRegalo,
      numero(l.descuento),
      l.regalos
        .map((r) => `${r.cantidad} × ${r.ref ?? ''} ${r.nombre ?? ''} (${r.regaladas} regaladas)`)
        .join('; '),
      numero(l.ventas.unidades),
      numero(l.ventas.totalSinImpuestos),
      l.ventas.facturas,
      numero(l.ventas.precioPromedio),
      numero(l.ventas.utilidad),
    ]),
  });

  if (p.tipo === 4 || p.lineasDescuento.length > 0) {
    hojas.push({
      nombre: 'Productos con descuento',
      titulo: `Productos con descuento · ${nombre}`,
      encabezados: [
        'Referencia',
        'Producto',
        'Precio sin IVA',
        'Costo',
        'Tipo de descuento',
        'Descuento',
        'Cantidad mínima',
        'Cantidad máxima',
        'Pack',
        ...VENTAS,
      ],
      anchos: [110, 260, 100, 100, 110, 90, 90, 90, 60, 100, 120, 70, 100, 110],
      filas: p.lineasDescuento.map((l) => [
        l.ref,
        l.nombre,
        numero(l.precio),
        numero(l.costo),
        l.tipoDescuento === 2 ? 'Valor' : l.tipoDescuento ? 'Porcentaje' : 'Sin descuento',
        numero(l.descuento),
        numero(l.cantidadMinima),
        numero(l.cantidadMaxima),
        siNo(l.aplicaPack),
        numero(l.ventas.unidades),
        numero(l.ventas.totalSinImpuestos),
        l.ventas.facturas,
        numero(l.ventas.precioPromedio),
        numero(l.ventas.utilidad),
      ]),
    });
  }

  hojas.push({
    nombre: 'Ventas',
    titulo: `Ventas en la vigencia · ${nombre}`,
    nota: compras.completo
      ? `${compras.compras.length} líneas vendidas (sin notas crédito ni regalos).`
      : `Se exportan las ${compras.compras.length} líneas más recientes.`,
    encabezados: [
      'Fecha',
      'Factura',
      'Cliente',
      'Documento',
      'Referencia',
      'Producto',
      'Cantidad',
      'Sin impuestos',
      'Total',
    ],
    anchos: [130, 120, 240, 110, 110, 240, 80, 110, 110],
    filas: compras.compras.map((c) => [
      c.fecha,
      c.factura,
      c.tercero,
      c.documento,
      c.ref,
      c.producto,
      numero(c.cantidad),
      numero(c.totalSinImpuestos),
      numero(c.total),
    ]),
  });

  hojas.push({
    nombre: 'Historial',
    titulo: `Historial de la promoción · ${nombre}`,
    encabezados: ['Cambio', 'Fecha', 'Usuario', 'Acción', 'Campo', 'Antes', 'Después'],
    anchos: [60, 130, 180, 200, 180, 160, 160],
    filas: a.promocion.map((x) => [
      x.grupo,
      x.fecha,
      x.usuario,
      x.accion,
      x.campo,
      x.antes,
      x.despues,
    ]),
  });
  hojas.push({
    nombre: 'Auditoría de terceros',
    titulo: `Clientes, proveedores, categorías y almacenes · ${nombre}`,
    encabezados: ['Fecha', 'Usuario', 'Tipo', 'Nombre', 'Documento', 'Acción', 'Detalle'],
    anchos: [130, 180, 150, 240, 110, 90, 200],
    filas: a.terceros.map((x) => [
      x.fecha,
      x.usuario,
      x.tipo,
      x.nombre,
      x.documento,
      x.accion,
      x.detalle,
    ]),
  });
  hojas.push({
    nombre: 'Auditoría de productos',
    titulo: `Cambios de productos · ${nombre}`,
    encabezados: [
      'Fecha',
      'Usuario',
      'Referencia',
      'Producto',
      'Acción',
      'Campo',
      'Antes',
      'Después',
    ],
    anchos: [130, 180, 110, 240, 90, 160, 120, 120],
    filas: a.productos.map((x) => [
      x.fecha,
      x.usuario,
      x.ref,
      x.producto,
      x.accion,
      x.campo,
      x.antes,
      x.despues,
    ]),
  });

  return new Workbook({ worksheets: hojas.map(hojaJson) }, 'xlsx');
}

/** Nombre del archivo: promocion-<código>-<aaaammdd>.xlsx */
export function archivoPromocion(p: FichaPromocion, ahora = new Date()): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  const codigo = (p.codigo ?? String(p.id)).replace(/[^\w-]+/g, '_');
  return `promocion-${codigo}-${ahora.getFullYear()}${dos(ahora.getMonth() + 1)}${dos(ahora.getDate())}.xlsx`;
}

/** Pide todo lo de la promoción y descarga su libro de Excel. */
export async function descargarExcelPromocion(api: PromocionesApi, id: number): Promise<void> {
  const [p, compras, auditoria] = await Promise.all([
    api.ficha(id),
    api.compras(id),
    api.auditoria(id),
  ]);
  const ahora = new Date();
  libroPromocion(p, compras, auditoria, ahora).save(archivoPromocion(p, ahora));
}
