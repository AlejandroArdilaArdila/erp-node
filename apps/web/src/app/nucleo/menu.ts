import { TODOS_INFORMES } from '../paginas/informes/todos-informes';
import { SECCIONES_NOMINA } from '../paginas/nomina/secciones-nomina';

/**
 * Menú de la aplicación: un grupo por área y una entrada por módulo, con el permiso de Dolibarr
 * que lo habilita (`modulo.permiso[.subpermiso]`, o solo `modulo` = cualquiera de sus permisos;
 * varios separados por `|` = basta uno).
 * Los módulos sin pantalla propia todavía abren "En migración" con lo que reemplazarán
 * (`dolibarr`, ver docs/inventario-pantallas.md). Al migrar uno, su pantalla se registra en
 * `PANTALLAS` de app.routes.ts.
 */
export interface ModuloMenu {
  /** Segmento de la URL: /m/<clave>. */
  clave: string;
  titulo: string;
  /** Nombre del ícono de Material Symbols. */
  icono: string;
  permiso: string;
  /** Módulo de Dolibarr que reemplaza (clave del inventario). */
  dolibarr: string;
  /** Parámetros de la URL (/m/informes?informe=ventas-resumen): una entrada por pantalla de un módulo. */
  consulta?: Record<string, string>;
  /** Subtítulo bajo el que va la entrada dentro del grupo (las áreas de los informes). */
  seccion?: string;
}

export interface GrupoMenu {
  titulo: string;
  /** Nombre del ícono de Material Symbols. */
  icono: string;
  modulos: ModuloMenu[];
}

export const MENU: GrupoMenu[] = [
  {
    titulo: 'Ventas',
    icono: 'shopping_cart',
    modulos: [
      {
        clave: 'facturas',
        titulo: 'Facturas de venta',
        icono: 'receipt',
        permiso: 'facture.lire',
        dolibarr: 'FACTURE',
      },
      {
        clave: 'presupuestos',
        titulo: 'Presupuestos',
        icono: 'request_quote',
        permiso: 'propale.lire',
        dolibarr: 'PROPALE',
      },
      {
        clave: 'pedidos',
        titulo: 'Pedidos',
        icono: 'inbox',
        permiso: 'commande.lire',
        dolibarr: 'COMMANDE',
      },
      {
        clave: 'pos',
        titulo: 'Punto de venta',
        icono: 'point_of_sale',
        permiso: 'integrospos',
        dolibarr: 'INTEGROSPOS',
      },
      {
        clave: 'promociones',
        titulo: 'Promociones',
        icono: 'local_offer',
        permiso: 'integros.promociones.read',
        dolibarr: 'INTEGROS',
      },
    ],
  },
  {
    titulo: 'Terceros',
    icono: 'groups',
    modulos: [
      {
        clave: 'terceros',
        titulo: 'Clientes y proveedores',
        icono: 'badge',
        permiso: 'societe.lire',
        dolibarr: 'SOCIETE',
      },
    ],
  },
  {
    titulo: 'Productos e inventario',
    icono: 'inventory_2',
    modulos: [
      {
        clave: 'productos',
        titulo: 'Productos y servicios',
        icono: 'sell',
        permiso: 'produit.lire',
        dolibarr: 'PRODUCT',
      },
      {
        clave: 'precios',
        titulo: 'Precios',
        icono: 'attach_money',
        permiso: 'precios',
        dolibarr: 'PRECIOS',
      },
      {
        clave: 'stock',
        titulo: 'Stock y almacenes',
        icono: 'warehouse',
        permiso: 'stock.lire',
        dolibarr: 'STOCK',
      },
      {
        clave: 'listas-materiales',
        titulo: 'Listas de materiales',
        icono: 'account_tree',
        permiso: 'bom.read',
        dolibarr: 'BOM',
      },
      {
        clave: 'puestos-trabajo',
        titulo: 'Puestos de trabajo',
        icono: 'precision_manufacturing',
        permiso: 'workstation.workstation.read',
        dolibarr: 'WORKSTATION',
      },
      {
        clave: 'ordenes-fabricacion',
        titulo: 'Órdenes de fabricación',
        icono: 'factory',
        permiso: 'mrp.read',
        dolibarr: 'MRP',
      },
      {
        clave: 'categorias',
        titulo: 'Categorías',
        icono: 'category',
        permiso: 'categorie.lire',
        dolibarr: 'CATEGORIE',
      },
    ],
  },
  {
    titulo: 'Bodega (EWM)',
    icono: 'shelves',
    modulos: [
      {
        clave: 'bodega-diseno',
        titulo: 'Diseño de la bodega',
        icono: 'shelves',
        permiso: 'integrosewm.integrosewm.ver_bodegas',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-recepciones',
        titulo: 'Recepciones',
        icono: 'move_to_inbox',
        permiso: 'integrosewm.integrosewm.recepciones',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-almacenados',
        titulo: 'Almacenados',
        icono: 'inventory_2',
        permiso: 'integrosewm.integrosewm.almacenados',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-salidas',
        titulo: 'Salidas',
        icono: 'outbox',
        permiso: 'integrosewm.integrosewm.salidas',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-existencias',
        titulo: 'Informe de existencias',
        icono: 'fact_check',
        permiso: 'integrosewm.integrosewm.ver_existencias',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-movimientos',
        titulo: 'Movimientos de bodega',
        icono: 'swap_horiz',
        permiso: 'integrosewm.integrosewm.ver_movimientos',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-inventario',
        titulo: 'Inventario de bodega',
        icono: 'checklist',
        permiso: 'integrosewm.integrosewm.inventario',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-remisiones-entrada',
        titulo: 'Remisiones de entrada',
        icono: 'input',
        permiso: 'integrosewm.integrosewm.ver_remisiones_entrada',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-remisiones-salida',
        titulo: 'Remisiones de salida',
        icono: 'output',
        permiso: 'integrosewm.integrosewm.ver_remisiones_salida',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'bodega-cargar-remisiones',
        titulo: 'Cargar remisiones',
        icono: 'upload_file',
        permiso: 'integrosewm.integrosewm.cargue_remisiones',
        dolibarr: 'INTEGROSEWM',
      },
    ],
  },
  {
    titulo: 'Tienda en línea',
    icono: 'storefront',
    modulos: [
      {
        clave: 'tienda-productos',
        titulo: 'Productos a sincronizar',
        icono: 'inventory_2',
        permiso: 'integrosecommerce.read',
        dolibarr: 'INTEGROSECOMMERCE',
      },
      {
        clave: 'tienda-clientes',
        titulo: 'Clientes',
        icono: 'group',
        permiso: 'integrosecommerce.read',
        dolibarr: 'INTEGROSECOMMERCE',
      },
      {
        clave: 'tienda-promociones',
        titulo: 'Promociones',
        icono: 'local_offer',
        permiso: 'integrosecommerce.read',
        dolibarr: 'INTEGROSECOMMERCE',
      },
      {
        clave: 'tienda-categorias',
        titulo: 'Categorías de la tienda',
        icono: 'category',
        permiso: 'admin',
        dolibarr: 'INTEGROSECOMMERCE',
      },
      {
        clave: 'tienda-configuracion',
        titulo: 'Configuración',
        icono: 'tune',
        permiso: 'admin',
        dolibarr: 'INTEGROSECOMMERCE',
      },
    ],
  },
  {
    titulo: 'Compras',
    icono: 'work',
    modulos: [
      {
        clave: 'facturas-proveedor',
        titulo: 'Facturas de proveedor',
        icono: 'request_page',
        permiso: 'fournisseur.facture.lire',
        dolibarr: 'FOURNISSEUR',
      },
      {
        clave: 'ordenes-compra',
        titulo: 'Órdenes de compra',
        icono: 'shopping_bag',
        permiso: 'fournisseur.commande.lire',
        dolibarr: 'FOURNISSEUR',
      },
      {
        clave: 'compras-sugeridas',
        titulo: 'Compras sugeridas',
        icono: 'tips_and_updates',
        permiso: 'fournisseur.commande.lire',
        dolibarr: 'FOURNISSEUR',
      },
    ],
  },
  {
    titulo: 'Finanzas',
    icono: 'account_balance_wallet',
    modulos: [
      {
        clave: 'bancos',
        titulo: 'Bancos y cajas',
        icono: 'account_balance',
        permiso: 'banque.lire',
        dolibarr: 'BANQUE',
      },
      {
        clave: 'egresos',
        titulo: 'Comprobantes de egreso',
        icono: 'outbox',
        permiso: 'integros.egresos.write',
        dolibarr: 'INTEGROS',
      },
      {
        clave: 'recibos',
        titulo: 'Recibos de caja',
        icono: 'move_to_inbox',
        permiso: 'integros.recibos.write',
        dolibarr: 'INTEGROS',
      },
      {
        clave: 'contabilidad',
        titulo: 'Contabilidad',
        icono: 'calculate',
        permiso: 'integros.contabilidad.read',
        dolibarr: 'INTEGROS',
      },
      {
        clave: 'gastos',
        titulo: 'Gastos y viáticos',
        icono: 'receipt_long',
        permiso: 'gastosviaticos.solicitudes.show_list_viaticos',
        dolibarr: 'GASTOSVIATICOS',
      },
      {
        clave: 'gastos-configuracion',
        titulo: 'Configuración de viáticos',
        icono: 'tune',
        permiso: 'admin',
        dolibarr: 'GASTOSVIATICOS',
      },
    ],
  },
  {
    titulo: 'Nómina',
    icono: 'payments',
    // Cada sección de nómina es una entrada, por área (/m/nomina?vista=…, con su permiso).
    modulos: SECCIONES_NOMINA.map((s) => ({
      clave: 'nomina',
      titulo: s.titulo,
      icono: s.icono,
      permiso: s.permiso,
      dolibarr: 'NOMINA',
      consulta: { vista: s.clave },
      seccion: s.area,
    })),
  },
  {
    titulo: 'Control de tiempo',
    icono: 'schedule',
    modulos: [
      {
        clave: 'tiempo-mi-jornada',
        titulo: 'Mi jornada',
        icono: 'fingerprint',
        permiso: 'integrostime.registro.read',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'tiempo-registros',
        titulo: 'Registros',
        icono: 'schedule',
        permiso: 'integrostime.admin.read',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'tiempo-horarios',
        titulo: 'Estado de horarios',
        icono: 'event_available',
        permiso: 'integrostime.admin.read',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'tiempo-alertas',
        titulo: 'Alertas de incumplimiento',
        icono: 'warning',
        permiso: 'integrostime.admin.read',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'tiempo-lector',
        titulo: 'Lector biométrico',
        icono: 'sensor_door',
        permiso: 'integrostime.dispositivo.read',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'tiempo-lector-config',
        titulo: 'Configuración del lector',
        icono: 'settings_remote',
        permiso: 'admin',
        dolibarr: 'INTEGROSTIME',
      },
    ],
  },
  {
    titulo: 'Personas',
    icono: 'person',
    modulos: [
      {
        clave: 'mi-horario',
        titulo: 'Mi horario',
        icono: 'event_available',
        // Cada usuario ve el suyo.
        permiso: '',
        dolibarr: 'INTEGROSAC',
      },
      {
        clave: 'mis-vacaciones',
        titulo: 'Mis vacaciones',
        icono: 'beach_access',
        // Cada empleado pide las suyas (Libro de vacaciones; aprobar está en Nómina).
        permiso: '',
        dolibarr: 'NOMINA',
      },
      {
        clave: 'agenda',
        titulo: 'Agenda',
        icono: 'calendar_month',
        permiso: 'agenda',
        dolibarr: 'AGENDA',
      },
    ],
  },
  {
    titulo: 'Informes',
    icono: 'bar_chart',
    // Cada informe es una entrada, por área (los informes de /m/informes, con su permiso).
    modulos: [
      ...TODOS_INFORMES.map((d) => ({
        clave: 'informes',
        titulo: d.titulo,
        icono: d.icono,
        permiso: d.permiso,
        dolibarr: 'INFORMES',
        consulta: { informe: d.clave },
        seccion: d.grupo,
      })),
      {
        clave: 'generador-informes',
        titulo: 'Generador de informes',
        icono: 'construction',
        permiso: 'informes.informes.ver_consulta_dinamica',
        dolibarr: 'INFORMES',
        seccion: 'Informes personalizados',
      },
    ],
  },
  {
    titulo: 'Administración',
    icono: 'settings',
    modulos: [
      {
        clave: 'usuarios',
        titulo: 'Usuarios',
        icono: 'manage_accounts',
        permiso: 'user.user.lire',
        dolibarr: 'USER',
      },
      {
        clave: 'grupos',
        titulo: 'Grupos de usuarios',
        icono: 'groups',
        permiso: 'user.user.lire',
        dolibarr: 'USER',
      },
      {
        clave: 'control-acceso',
        titulo: 'Control de acceso',
        icono: 'admin_panel_settings',
        permiso: 'admin',
        dolibarr: 'INTEGROSAC',
      },
      {
        clave: 'control-acceso-horarios',
        titulo: 'Perfiles de horario',
        icono: 'event_available',
        permiso: 'admin',
        dolibarr: 'INTEGROSAC',
      },
      {
        clave: 'control-acceso-usuarios',
        titulo: 'Horarios de usuarios',
        icono: 'manage_accounts',
        permiso: 'admin',
        dolibarr: 'INTEGROSAC',
      },
      {
        clave: 'control-acceso-registro',
        titulo: 'Registro de accesos',
        icono: 'manage_search',
        permiso: 'admin',
        dolibarr: 'INTEGROSAC',
      },
      {
        clave: 'correo',
        titulo: 'Correo',
        icono: 'forward_to_inbox',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
      {
        clave: 'correo-plantillas',
        titulo: 'Plantillas de correo',
        icono: 'auto_awesome_mosaic',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
      {
        clave: 'correo-envios',
        titulo: 'Envíos de correo',
        icono: 'outgoing_mail',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
      {
        clave: 'apariencia',
        titulo: 'Apariencia',
        icono: 'palette',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
      {
        clave: 'resoluciones',
        titulo: 'Resoluciones de facturación',
        icono: 'verified',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
      {
        clave: 'configuracion-pos',
        titulo: 'Configuración del POS',
        icono: 'point_of_sale',
        permiso: 'admin',
        dolibarr: 'INTEGROSPOS',
      },
      {
        clave: 'configuracion',
        titulo: 'Configuración',
        icono: 'tune',
        permiso: 'admin|integros.bloqueoperiodos.leer',
        dolibarr: 'GENERAL',
      },
    ],
  },
];

/**
 * Un módulo por ruta (/m/<clave>). Las entradas que comparten módulo (cada informe es
 * /m/informes?informe=…) dan una sola ruta, con el título del grupo y cualquiera de sus permisos.
 */
export const MODULOS: ModuloMenu[] = MENU.flatMap((g) => {
  const vistos = new Map<string, ModuloMenu[]>();
  for (const m of g.modulos) vistos.set(m.clave, [...(vistos.get(m.clave) ?? []), m]);
  return [...vistos.values()].map((ms) => {
    const [m] = ms as [ModuloMenu, ...ModuloMenu[]];
    if (ms.length === 1) return m;
    const permisos = [...new Set(ms.map((x) => x.permiso))];
    return {
      clave: m.clave,
      titulo: g.titulo,
      icono: g.icono,
      permiso: permisos.join('|'),
      dolibarr: m.dolibarr,
    };
  });
});
