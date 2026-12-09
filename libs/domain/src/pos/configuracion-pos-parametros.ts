/**
 * Parámetros de Configuración del POS (custom/integrospos/admin/pos.php, `$arrayofparameters`), en
 * el mismo orden: es el orden de la configuración que se envía a las cajas.
 */

/** Tipo de control (en pos.php: yesno, integer, textarea, string, mask, select, password…). */
export type TipoParametroPos =
  | 'sino'
  | 'entero'
  | 'texto'
  | 'textoLargo'
  | 'clave'
  | 'opciones'
  | 'cliente'
  | 'condicionPago'
  | 'categoria'
  | 'tipoFactura'
  | 'nivelPrecio';

export interface DefinicionParametroPos {
  clave: string;
  tipo: TipoParametroPos;
  grupo: string;
  /** Nombre en pantalla. */
  etiqueta: string;
  /** Etiqueta de la auditoría global de integros (integrosConfigTabsEtiqueta + las del POS). */
  auditoria: string;
  ayuda?: string;
  /** Valor que pos.php asume si la constante no existe. */
  porDefecto?: string;
  /** Opciones fijas (tipo 'opciones'). */
  opciones?: Record<string, string>;
  /** Solo con FIDELIZACION = 1 (pos.php no los muestra ni guarda sin ella). */
  conFidelizacion?: boolean;
  /** Solo con PRODUIT_MULTIPRICES = 1. */
  conMultiprecios?: boolean;
  /** No se muestra ni se guarda aquí, pero va en la configuración que se envía a las cajas. */
  soloAviso?: boolean;
}

const p = (
  clave: string,
  tipo: TipoParametroPos,
  grupo: string,
  etiqueta: string,
  extra: Partial<DefinicionParametroPos> & { auditoria?: string } = {},
): DefinicionParametroPos => ({
  clave,
  tipo,
  grupo,
  etiqueta,
  auditoria: extra.auditoria ?? `${etiqueta} (${clave})`,
  ...extra,
});

const VENTA = 'Venta';
const FACTURACION = 'Facturación';
const IMPRESION = 'Tirilla e impresión';
const FIDELIZACION = 'Fidelización';
const PANTALLA = 'Pantalla y búsqueda';
const CIERRE = 'Cierre de caja';
const NUMERACION = 'Numeración';
const TIEMPO_REAL = 'Tiempo real';

/** En el orden de pos.php. Las etiquetas de auditoría salen del PHP real (sql/diagnostico). */
export const PARAMETROS_POS: readonly DefinicionParametroPos[] = [
  p('SELECCIONAR_CAJA', 'sino', VENTA, 'Seleccionar caja', {
    auditoria: 'Seleccionar Caja (SELECCIONAR_CAJA)',
    ayuda:
      'Si está activa, aparece la pestaña "Cajas" donde se administra un catálogo de cajas independientes (no ligadas a un usuario, a diferencia de Terminal Pos): código, nombre, estado, almacén único o sucursales (según SUCURSALES) y datáfono TEF opcional por caja.',
  }),
  p('VENTAS_SIN_STOCK', 'sino', VENTA, 'Ventas sin stock'),
  p('FOOTERLEGAL', 'textoLargo', IMPRESION, 'Pie legal del ticket'),
  p('FOOTERGRATITUD', 'textoLargo', IMPRESION, 'Mensaje de agradecimiento del ticket'),
  p('FIDELIZACION', 'sino', FIDELIZACION, 'Fidelización'),
  p(
    'IMPRIMIR_RESUMEN_VENTA_EN_PEDIDO',
    'sino',
    IMPRESION,
    'Imprimir resumen de venta en el pedido',
  ),
  p('NOTAS_DE_CREDITOS_TIPO_BORRADOR', 'sino', FACTURACION, 'Notas crédito tipo borrador'),
  p('PARIEDAD', 'entero', FIDELIZACION, 'Paridad de puntos (pesos por punto)', {
    auditoria: 'Fidelización: paridad de puntos (PARIEDAD)',
    conFidelizacion: true,
  }),
  p('MINIMO_COMPRA', 'entero', FIDELIZACION, 'Compra mínima', {
    auditoria: 'Fidelización: compra mínima (MINIMO_COMPRA)',
    conFidelizacion: true,
  }),
  p('VIGENCIA_DIAS', 'entero', FIDELIZACION, 'Vigencia de los puntos (días)', {
    auditoria: 'Fidelización: vigencia (días) (VIGENCIA_DIAS)',
    conFidelizacion: true,
  }),
  p('TIEMPO_SEGUNDOS_ALERTAS', 'entero', PANTALLA, 'Tiempo de las alertas (segundos)'),
  p('DOMICILIOS', 'sino', VENTA, 'Domicilios'),
  p('SUCURSALES', 'sino', VENTA, 'Sucursales', {
    ayuda:
      'Si está activa, la Terminal POS de cada cajero maneja una o varias sucursales (almacenes padre), cada una con sus almacenes, resolución de facturación y datáfono. Se recomienda tener activos los centros de costo y los almacenes hijos creados antes de activarla.',
  }),
  p('CREAR_PRODUCTOS', 'sino', VENTA, 'Crear productos desde el POS'),
  p('EDITAR_PRECIOS', 'sino', VENTA, 'Editar precios en el POS'),
  p('CORREGIR_PRECIO_POS', 'sino', VENTA, 'Corregir precio en el POS', {
    auditoria:
      'Corregir precio en POS (usa el permiso "Corregir Precio" de cada usuario) (CORREGIR_PRECIO_POS)',
    ayuda:
      'Con Sí, el POS respeta el permiso "Corregir Precio" de cada usuario; con No, nadie puede.',
  }),
  p('CLIENTE_PREDETERMINADO', 'cliente', VENTA, 'Cliente predeterminado'),
  p('SEPARADOR_BUSQUEDA', 'texto', PANTALLA, 'Separador de búsqueda "Y" (afinar)', {
    auditoria: 'Separador de búsqueda "Y" (afinar) (SEPARADOR_BUSQUEDA)',
    soloAviso: true,
  }),
  p(
    'BUSQUEDA_CODIGO_CLIENTE_defecto_documento',
    'sino',
    PANTALLA,
    'Buscar cliente por documento por defecto',
  ),
  p('MOSTRAR_IMAGENES', 'sino', PANTALLA, 'Mostrar imágenes de productos'),
  p('LEER_CODIGO_BARRA_COMPLETO', 'sino', PANTALLA, 'Leer código de barras completo', {
    auditoria: 'Leer Código de Barra Completo (LEER_CODIGO_BARRA_COMPLETO)',
  }),
  p('MASK_CODIGO', 'texto', NUMERACION, 'Máscara del código de caja / terminal', {
    porDefecto: 'T{00}',
  }),
  p('MASK_ENTRADA_SALIDAS', 'texto', NUMERACION, 'Máscara de entradas y salidas', {
    porDefecto: 'ES{mm}{yy}-{0000000}',
    ayuda: 'Ej: ES{mm}{yy}-{0000000}',
  }),
  p('ALTO_FILAS', 'entero', PANTALLA, 'Alto de las filas', { porDefecto: '40' }),
  p('CIERRE_CAJA_POS', 'sino', CIERRE, 'Cierre de caja en el POS'),
  p('CIERRE_CAJA_ERP', 'sino', CIERRE, 'Cierre de caja en el ERP'),
  p('CIERRE_CAJA_DETALLADO', 'sino', CIERRE, 'Cierre de caja detallado'),
  p('CAJA_CIERRE_EFECTIVO', 'sino', CIERRE, 'Cierre de caja: solo efectivo'),
  p('NOTIFICACIONES_WSS', 'sino', TIEMPO_REAL, 'Notificaciones en tiempo real (WSS)'),
  p(
    'INTENTOS_SINCRONIZACION_SOCKET',
    'entero',
    TIEMPO_REAL,
    'Intentos de sincronización del socket',
    { porDefecto: '3' },
  ),
  p('INTEGROSPOS_WSS_API_KEY', 'clave', TIEMPO_REAL, 'API key del usuario que recibe los eventos', {
    auditoria: 'API key del receptor WSS (INTEGROSPOS_WSS_API_KEY)',
    ayuda:
      'Los eventos en tiempo real (y la cola de pendientes) se envían al usuario dueño de esta API key.',
  }),
  p('POS_PEDIDOS_ESPERA', 'opciones', VENTA, 'Pedidos en espera', {
    porDefecto: '3',
    opciones: { '1': '1', '2': '2', '3': '3', '4': '4', '5': '5' },
  }),
  p('PDF_COMPARAR_POS_ERP', 'sino', CIERRE, 'PDF de cierre: comparar POS y ERP'),
  p('CATEGORIA_INFORME_CIERRE', 'categoria', CIERRE, 'Categoría del informe de cierre', {
    ayuda:
      'Categoría padre para la sección "Resumen por categoría" del PDF de cierre de caja: las ventas se agrupan por sus subcategorías directas. Vacía: la sección no se muestra.',
  }),
  p(
    'DETALLAR_PRODUCTOS_IMPRESION_FACTURA',
    'sino',
    IMPRESION,
    'Detallar productos en la impresión de la factura',
    {
      auditoria:
        'Detallar productos para impresión de facturación (DETALLAR_PRODUCTOS_IMPRESION_FACTURA)',
      porDefecto: '0',
    },
  ),
  p('MOSTRAR_DESCUENTO_CONFIRMACION', 'sino', VENTA, 'Mostrar descuento en la confirmación', {
    auditoria: 'Mostrar descuento en confirmación (MOSTRAR_DESCUENTO_CONFIRMACION)',
    porDefecto: '0',
  }),
  p('IMPRIMIR_TIRILLA_PACK_SEPARADO', 'sino', IMPRESION, 'Imprimir en tirilla pack separado', {
    porDefecto: '0',
    ayuda: 'El POS imprime los productos de cada pack en una tirilla separada.',
  }),
  p('IMPRIMIR_DESCUENTO_SEPARADO', 'sino', IMPRESION, 'Imprimir en tirilla descuento separado', {
    porDefecto: '0',
    ayuda: 'El POS imprime el descuento por separado en la tirilla.',
  }),
  p('REGISTROS_VENTAS', 'entero', PANTALLA, 'Ventas que muestra el historial del POS', {
    auditoria: 'REGISTROS_VENTAS',
  }),
  p('REGISTROS_VENTAS_CLIENTE', 'entero', PANTALLA, 'Ventas por cliente que muestra el POS', {
    auditoria: 'REGISTROS_VENTAS_CLIENTE',
    ayuda: '0 = 100.',
  }),
  p('CREAR_CLIENTES', 'sino', VENTA, 'Crear clientes desde el POS'),
  p('PRINT_LABELS', 'sino', IMPRESION, 'Imprimir etiquetas'),
  p('ELECTRONICA_POS', 'sino', FACTURACION, 'Facturación electrónica en el POS'),
  p('POS_TERMINOS_PAGO_DEFAULT', 'condicionPago', FACTURACION, 'Condición de pago predeterminada', {
    auditoria: 'POS_TERMINOS_PAGO_DEFAULT',
  }),
  p('FACTURA_ELECTRONICA', 'sino', FACTURACION, 'Facturación electrónica habilitada en el POS'),
  p('FACTURA_POS', 'sino', FACTURACION, 'Documento equivalente POS habilitado'),
  // Precuenta es el nombre de la factura borrador en la web; la auditoría conserva el de integrospos
  p('FACTURA_BORRADOR', 'sino', FACTURACION, 'Precuenta habilitada en el POS', {
    auditoria: 'Borrador habilitado en el POS (FACTURA_BORRADOR)',
  }),
  p('CONTABILIZAR_FACTURAS_BORRADOR', 'sino', FACTURACION, 'Contabilizar precuentas', {
    auditoria: 'Contabilizar facturas borrador (CONTABILIZAR_FACTURAS_BORRADOR)',
  }),
  p('APLICAR_RETENCIONES', 'sino', FACTURACION, 'Aplicar retenciones', {
    auditoria: 'Aplicar Retenciones (APLICAR_RETENCIONES)',
    ayuda:
      'Con No (por defecto), el POS recibe los clientes sin retenciones y no las calcula. Con Sí, cada cliente trae las retenciones configuradas en su ficha.',
  }),
  p('POS_FACTURA_PREDETERMINADA', 'tipoFactura', FACTURACION, 'Tipo de factura predeterminado', {
    auditoria: 'POS_FACTURA_PREDETERMINADA',
  }),
  p('NIVEL_PRECIO_PIN', 'nivelPrecio', VENTA, 'Nivel de precio con PIN', {
    auditoria: 'NIVEL_PRECIO_PIN',
    conMultiprecios: true,
  }),
  p('TIPO_APLICACION_PROMOCIONES', 'opciones', VENTA, 'Cómo se aplican las promociones', {
    auditoria: 'TIPO_APLICACION_PROMOCIONES',
    opciones: {
      '1': 'Todos los descuentos',
      '2': 'Solo descuento relativo',
      '3': 'Solo aplicar promoción',
    },
  }),
];

/** Grupos de la pantalla, en orden. */
export const GRUPOS_POS = [
  VENTA,
  FACTURACION,
  IMPRESION,
  FIDELIZACION,
  PANTALLA,
  CIERRE,
  NUMERACION,
  TIEMPO_REAL,
] as const;

/** Niveles de precio que ofrece pos.php para NIVEL_PRECIO_PIN. */
export const NIVELES_PRECIO: Record<string, string> = {
  '1': 'Nivel 1',
  '2': 'Nivel 2',
  '3': 'Nivel 3',
};

/** Tipos de factura de POS_FACTURA_PREDETERMINADA, cada uno si su FACTURA_* está en 1. */
export const TIPOS_FACTURA_POS: ReadonlyArray<{ valor: string; texto: string; constante: string }> =
  [
    { valor: 'borrador', texto: 'Precuenta', constante: 'FACTURA_BORRADOR' },
    { valor: 'electronica', texto: 'Electrónica', constante: 'FACTURA_ELECTRONICA' },
    { valor: 'pos', texto: 'POS', constante: 'FACTURA_POS' },
  ];
