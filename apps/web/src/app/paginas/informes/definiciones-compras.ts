import {
  API,
  buscarEn,
  categoriasProducto,
  categoriasProveedor,
  centrosCosto,
  col,
  configMargenCompras,
  fechaDesde,
  fechaHasta,
  opcion,
  soloVer,
  TIPO_TERCERO,
  total,
} from './comunes-informes';
import {
  columnasComparativo,
  columnasMeses,
  conNuevo,
  totalesComparativo,
  totalesMeses,
} from './definiciones-ventas';
import { inicioAnio, MESES } from './formato-informe';
import type { DefInforme, RespuestaInforme } from './informes-def';
import type { InformesApi } from './informes-api';

const C = `${API}/compras`;

type Fila = Record<string, unknown>;
const objeto = (v: unknown): Fila => (v && typeof v === 'object' ? (v as Fila) : {});

/** Compras mensuales: `meses: { ene… }` de filas y totales → claves planas (las de filtro). */
export function aplanarMeses(r: RespuestaInforme): RespuestaInforme {
  const plano = (f: Fila): Fila => {
    const { meses, ...resto } = f;
    return { ...resto, ...objeto(meses) };
  };
  return { ...r, filas: r.filas.map(plano), totales: r.totales ? plano(r.totales) : r.totales };
}

/**
 * Comparativo de compras: `anios['2026']`, `meses['2026-11']` y `variacionPorcentual` → las
 * claves planas de filtro y orden (`anio2026`, `anio2026mes11`, `variacion`).
 */
export function aplanarComparativo(r: RespuestaInforme): RespuestaInforme {
  const plano = (f: Fila): Fila => {
    const { anios, meses, variacionPorcentual, ...resto } = f;
    const salida: Fila = { ...resto };
    for (const [a, v] of Object.entries(objeto(anios))) salida[`anio${a}`] = v;
    for (const [am, v] of Object.entries(objeto(meses))) {
      const [a, m] = am.split('-');
      salida[`anio${a}mes${Number(m)}`] = v;
    }
    if (variacionPorcentual !== undefined) salida['variacion'] = variacionPorcentual;
    return salida;
  };
  return conNuevo(
    { ...r, filas: r.filas.map(plano), totales: r.totales ? plano(r.totales) : r.totales },
    'variacion',
  );
}

/** Proveedores con facturas de compra (`[{ id, nombre }]`). */
const proveedor = (ruta: string) => buscarEn('tercero', 'Proveedor', ruta);

const ANIOS = (): Array<{ valor: number; texto: string }> => {
  const a = new Date().getFullYear();
  return Array.from({ length: 8 }, (_, i) => ({ valor: a - i, texto: String(a - i) }));
};

/** "Margen: precio de la ficha, en porcentaje (rentabilidad)". */
async function notaMargenCompras(api: InformesApi): Promise<string | null> {
  const c = await api.get<{
    precio: string;
    tipo: string;
    opcionesPrecio: Array<{ clave: string; etiqueta: string }>;
    opcionesTipo: Array<{ clave: string; etiqueta: string }>;
  }>(`${C}/proveedor/margen`);
  const precio = c.opcionesPrecio.find((o) => o.clave === c.precio)?.etiqueta ?? c.precio;
  const tipo = c.opcionesTipo.find((o) => o.clave === c.tipo)?.etiqueta ?? c.tipo;
  return `Margen frente a: ${precio}; ${tipo}.`;
}

export const INFORMES_COMPRAS: DefInforme[] = [
  {
    clave: 'compras-resumen',
    titulo: 'Resumen de compras',
    grupo: 'Compras',
    icono: 'calendar_month',
    permiso: 'informes.informes.ver_informe_resumen_compras',
    descripcion: 'Facturas de proveedor por mes en el período. Las notas crédito restan.',
    consulta: `${C}/resumen/consulta`,
    parametros: [
      fechaDesde(true, inicioAnio),
      fechaHasta(),
      proveedor(`${C}/resumen/proveedores`),
    ],
    columnas: [
      col('anio', 'Año', 'anio', { ancho: 90 }),
      col('mes', 'Mes', 'entero', { ancho: 80 }),
      soloVer('mesNombre', 'Nombre del mes', 'texto', { ancho: 140 }),
      col('cantidadFacturas', 'Facturas', 'entero'),
      col('total', 'Total', 'moneda', { ancho: 160 }),
      col('promedio', 'Promedio por factura', 'moneda', { ancho: 160 }),
    ],
    totales: [total('cantidadFacturas', 'Facturas', 'entero'), total('total', 'Total')],
    orden: { campo: 'anio', descendente: false },
  },
  {
    clave: 'compras-proveedor',
    titulo: 'Compras por proveedor',
    grupo: 'Compras',
    icono: 'local_shipping',
    permiso: 'informes.informes.ver_informe_compras_proveedor',
    descripcion:
      'Cada producto comprado por factura de proveedor, con el precio de venta y el margen.',
    consulta: `${C}/proveedor/consulta`,
    nota: notaMargenCompras,
    configuracion: configMargenCompras(
      `${C}/proveedor/margen`,
      'informes.informes.ver_informe_compras_proveedor',
    ),
    parametros: [
      fechaDesde(),
      fechaHasta(),
      proveedor(`${C}/proveedor/proveedores`),
      categoriasProducto(),
      categoriasProveedor(),
    ],
    columnas: [
      col('proveedor', 'Proveedor', 'texto', { ancho: 220 }),
      col('nit', 'NIT', 'texto', { ancho: 130 }),
      col('referencia', 'Referencia', 'texto', { ancho: 130 }),
      col('producto', 'Producto', 'texto', { ancho: 240 }),
      col('refFactura', 'Factura', 'texto', { ancho: 140 }),
      col('refProveedor', 'Factura del proveedor', 'texto', { ancho: 150 }),
      col('fechaCompra', 'Fecha', 'fecha'),
      col('cantCompra', 'Cantidad', 'numero', { ancho: 110 }),
      col('compraBruta', 'Compra bruta', 'moneda'),
      col('descuento', 'Descuento %', 'porcentaje', { ancho: 110 }),
      col('compraNeta', 'Compra neta', 'moneda'),
      col('iva', 'IVA', 'moneda'),
      col('total', 'Total', 'moneda'),
      col('almacen', 'Almacén', 'texto', { ancho: 150 }),
      col('centroCosto', 'Centro de costo', 'texto', { ancho: 150, visible: false }),
      col('precioVenta', 'Precio de venta', 'moneda'),
      col('margen', 'Margen', 'numero', { ancho: 120 }),
    ],
    totales: [
      total('compraBruta', 'Compra bruta'),
      total('compraNeta', 'Compra neta'),
      total('iva', 'IVA'),
      total('total', 'Total'),
    ],
    orden: { campo: 'fechaCompra', descendente: true },
    url: (f) => (f['idFactura'] ? `/v/facturas-proveedor/${f['idFactura']}` : null),
  },
  {
    clave: 'compras-mensuales',
    titulo: 'Compras mensuales por proveedor',
    grupo: 'Compras',
    icono: 'calendar_view_month',
    permiso: 'informes.informes.ver_informe_compras_proveedor',
    descripcion:
      'Total con IVA comprado a cada proveedor mes a mes en el año, con su participación y ponderado.',
    consulta: `${C}/mensuales/consulta`,
    parametros: [
      {
        clave: 'anio',
        etiqueta: 'Año',
        tipo: 'anio',
        requerido: true,
        defecto: () => new Date().getFullYear(),
      },
      categoriasProducto(),
      opcion('tipoProveedor', 'Tipo de proveedor', TIPO_TERCERO),
      centrosCosto(),
    ],
    aRespuesta: aplanarMeses,
    columnas: [
      col('nit', 'NIT', 'texto', { ancho: 130 }),
      col('proveedor', 'Proveedor', 'texto', { ancho: 240 }),
      ...columnasMeses(),
      col('totalAnual', 'Total del año', 'moneda'),
      col('porcentajeParticipacion', 'Participación %', 'porcentaje', { ancho: 120 }),
      col('valorPonderado', 'Valor ponderado', 'moneda'),
      col('porcentajePonderado', 'Ponderado %', 'porcentaje', { ancho: 120 }),
    ],
    totales: [
      ...totalesMeses(),
      total('totalAnual', 'Total'),
      total('valorPonderado', 'Ponderado'),
    ],
    orden: { campo: 'totalAnual', descendente: true },
    url: (f) => (f['idProveedor'] ? `/v/terceros/${f['idProveedor']}` : null),
  },
  {
    clave: 'compras-comparativo',
    titulo: 'Comparativo de compras año vs año',
    grupo: 'Compras',
    icono: 'compare_arrows',
    permiso: 'informes.informes.ver_informe_comparativoComprasYvY',
    descripcion:
      'Compras por producto o proveedor en los meses elegidos de cada año, con la variación del año más reciente frente al anterior.',
    consulta: `${C}/comparativo/consulta`,
    parametros: [
      opcion(
        'modo',
        'Filas por',
        [
          { valor: 'producto', texto: 'Producto' },
          { valor: 'proveedor', texto: 'Proveedor' },
        ],
        { defecto: 'producto', requerido: true, ancho: 9 },
      ),
      opcion(
        'metrica',
        'Comparar',
        [
          { valor: 'cantidad', texto: 'Cantidad' },
          { valor: 'monto', texto: 'Monto con IVA' },
        ],
        { defecto: 'cantidad', requerido: true, ancho: 10 },
      ),
      {
        clave: 'anios',
        etiqueta: 'Años',
        tipo: 'varias',
        opciones: ANIOS(),
        requerido: true,
        defecto: () => [new Date().getFullYear(), new Date().getFullYear() - 1],
        ancho: 12,
      },
      {
        clave: 'meses',
        etiqueta: 'Meses',
        tipo: 'varias',
        opciones: MESES.map((m, i) => ({ valor: i + 1, texto: m })),
        requerido: true,
        defecto: () => [new Date().getMonth() + 1],
        ancho: 14,
      },
      categoriasProducto(),
      opcion('tipoProveedor', 'Tipo de proveedor', TIPO_TERCERO),
    ],
    aRespuesta: (r, p) => ({ ...aplanarComparativo(r), metrica: p['metrica'] }),
    columnas: [col('nombre', 'Nombre', 'texto', { ancho: 280 })],
    columnasDe: (r) => columnasComparativo(r, 'mes', 'variacion', 'moneda'),
    totalesDe: (r) => totalesComparativo(r, 'variacion'),
    orden: { campo: 'nombre', descendente: false },
  },
];
