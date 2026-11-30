/**
 * Menú de la aplicación: un grupo por área y una entrada por módulo, con el permiso de Dolibarr
 * que lo habilita (`modulo.permiso[.subpermiso]`, o solo `modulo` = cualquiera de sus permisos).
 * Los módulos sin pantalla propia todavía abren "En migración" con lo que reemplazarán
 * (`dolibarr`, ver docs/inventario-pantallas.md). Al migrar uno, se cambia su `ruta` aquí.
 */
export interface ModuloMenu {
  /** Segmento de la URL: /m/<clave>. */
  clave: string;
  titulo: string;
  icono: string;
  permiso: string;
  /** Módulo de Dolibarr que reemplaza (clave del inventario). */
  dolibarr: string;
}

export interface GrupoMenu {
  titulo: string;
  icono: string;
  modulos: ModuloMenu[];
}

export const MENU: GrupoMenu[] = [
  {
    titulo: 'Ventas',
    icono: 'pi pi-shopping-cart',
    modulos: [
      {
        clave: 'facturas',
        titulo: 'Facturas de venta',
        icono: 'pi pi-file',
        permiso: 'facture.lire',
        dolibarr: 'FACTURE',
      },
      {
        clave: 'presupuestos',
        titulo: 'Presupuestos',
        icono: 'pi pi-file-edit',
        permiso: 'propale.lire',
        dolibarr: 'PROPALE',
      },
      {
        clave: 'pedidos',
        titulo: 'Pedidos',
        icono: 'pi pi-inbox',
        permiso: 'commande.lire',
        dolibarr: 'COMMANDE',
      },
      {
        clave: 'pos',
        titulo: 'Punto de venta',
        icono: 'pi pi-desktop',
        permiso: 'integrospos',
        dolibarr: 'INTEGROSPOS',
      },
    ],
  },
  {
    titulo: 'Terceros',
    icono: 'pi pi-users',
    modulos: [
      {
        clave: 'terceros',
        titulo: 'Clientes y proveedores',
        icono: 'pi pi-id-card',
        permiso: 'societe.lire',
        dolibarr: 'SOCIETE',
      },
    ],
  },
  {
    titulo: 'Productos e inventario',
    icono: 'pi pi-box',
    modulos: [
      {
        clave: 'productos',
        titulo: 'Productos y servicios',
        icono: 'pi pi-tag',
        permiso: 'produit.lire',
        dolibarr: 'PRODUCT',
      },
      {
        clave: 'precios',
        titulo: 'Precios',
        icono: 'pi pi-dollar',
        permiso: 'precios',
        dolibarr: 'PRECIOS',
      },
      {
        clave: 'stock',
        titulo: 'Stock y almacenes',
        icono: 'pi pi-warehouse',
        permiso: 'stock.lire',
        dolibarr: 'STOCK',
      },
      {
        clave: 'bodega',
        titulo: 'Bodega (EWM)',
        icono: 'pi pi-truck',
        permiso: 'integrosewm',
        dolibarr: 'INTEGROSEWM',
      },
      {
        clave: 'categorias',
        titulo: 'Categorías',
        icono: 'pi pi-sitemap',
        permiso: 'categorie.lire',
        dolibarr: 'CATEGORIE',
      },
    ],
  },
  {
    titulo: 'Compras',
    icono: 'pi pi-briefcase',
    modulos: [
      {
        clave: 'compras',
        titulo: 'Pedidos y facturas de proveedor',
        icono: 'pi pi-file-import',
        permiso: 'fournisseur.lire',
        dolibarr: 'FOURNISSEUR',
      },
    ],
  },
  {
    titulo: 'Finanzas',
    icono: 'pi pi-wallet',
    modulos: [
      {
        clave: 'bancos',
        titulo: 'Bancos y cajas',
        icono: 'pi pi-building-columns',
        permiso: 'banque.lire',
        dolibarr: 'BANQUE',
      },
      {
        clave: 'contabilidad',
        titulo: 'Contabilidad',
        icono: 'pi pi-calculator',
        permiso: 'integros.contabilidad.read',
        dolibarr: 'INTEGROS',
      },
      {
        clave: 'gastos',
        titulo: 'Gastos y viáticos',
        icono: 'pi pi-receipt',
        permiso: 'gastosviaticos',
        dolibarr: 'GASTOSVIATICOS',
      },
    ],
  },
  {
    titulo: 'Personas',
    icono: 'pi pi-user',
    modulos: [
      {
        clave: 'nomina',
        titulo: 'Nómina',
        icono: 'pi pi-money-bill',
        permiso: 'nomina',
        dolibarr: 'NOMINA',
      },
      {
        clave: 'tiempo',
        titulo: 'Control de tiempo',
        icono: 'pi pi-clock',
        permiso: 'integrostime',
        dolibarr: 'INTEGROSTIME',
      },
      {
        clave: 'agenda',
        titulo: 'Agenda',
        icono: 'pi pi-calendar',
        permiso: 'agenda',
        dolibarr: 'AGENDA',
      },
    ],
  },
  {
    titulo: 'Informes',
    icono: 'pi pi-chart-bar',
    modulos: [
      {
        clave: 'informes',
        titulo: 'Informes',
        icono: 'pi pi-chart-line',
        permiso: 'informes',
        dolibarr: 'INFORMES',
      },
    ],
  },
  {
    titulo: 'Administración',
    icono: 'pi pi-cog',
    modulos: [
      {
        clave: 'usuarios',
        titulo: 'Usuarios y grupos',
        icono: 'pi pi-user-edit',
        permiso: 'user.user.lire',
        dolibarr: 'USER',
      },
      {
        clave: 'configuracion',
        titulo: 'Configuración',
        icono: 'pi pi-sliders-h',
        permiso: 'admin',
        dolibarr: 'GENERAL',
      },
    ],
  },
];

export const MODULOS: ModuloMenu[] = MENU.flatMap((g) => g.modulos);
