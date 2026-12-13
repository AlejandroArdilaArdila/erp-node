import type { Type } from '@angular/core';
import type { Routes } from '@angular/router';
import { MODULOS } from './nucleo/menu';
import { permisoGuard, sesionGuard, sinSesionGuard } from './nucleo/sesion.guard';

/** Pantalla de cada módulo ya migrado (clave del menú → componente). Los demás: "En migración". */
const PANTALLAS: Record<string, () => Promise<Type<unknown>>> = {
  terceros: () => import('./paginas/terceros/listado-terceros').then((m) => m.ListadoTerceros),
  informes: () => import('./paginas/informes/informes').then((m) => m.InformesPagina),
  'generador-informes': () =>
    import('./paginas/informes/generador/generador-informes/generador-informes').then(
      (m) => m.GeneradorInformes,
    ),
  productos: () => import('./paginas/productos/listado-productos').then((m) => m.ListadoProductos),
  facturas: () => import('./paginas/facturas/listado-facturas').then((m) => m.ListadoFacturas),
  'facturas-proveedor': () =>
    import('./paginas/compras/listado-facturas-proveedor').then((m) => m.ListadoFacturasProveedor),
  'ordenes-compra': () =>
    import('./paginas/compras/listado-ordenes-compra').then((m) => m.ListadoOrdenesCompra),
  'compras-sugeridas': () =>
    import('./paginas/compras/compras-sugeridas').then((m) => m.ComprasSugeridas),
  bancos: () => import('./paginas/bancos/listado-bancos').then((m) => m.ListadoBancos),
  egresos: () => import('./paginas/egresos/egresos').then((m) => m.EgresosPagina),
  recibos: () => import('./paginas/recibos/recibos').then((m) => m.RecibosPagina),
  presupuestos: () =>
    import('./paginas/presupuestos/presupuestos').then((m) => m.PresupuestosPagina),
  pedidos: () => import('./paginas/pedidos/pedidos').then((m) => m.PedidosPagina),
  gastos: () => import('./paginas/viaticos/viaticos').then((m) => m.ViaticosPagina),
  'gastos-configuracion': () =>
    import('./paginas/viaticos/config-viaticos').then((m) => m.ConfigViaticos),
  precios: () => import('./paginas/precios/cambios-precio').then((m) => m.CambiosPrecio),
  contabilidad: () =>
    import('./paginas/contabilidad/contabilidad').then((m) => m.ContabilidadPagina),
  'bodega-diseno': () => import('./paginas/bodega/diseno-bodega').then((m) => m.DisenoBodega),
  'bodega-recepciones': () =>
    import('./paginas/bodega/recepciones-bodega').then((m) => m.RecepcionesBodega),
  'bodega-almacenados': () =>
    import('./paginas/bodega/almacenados-bodega').then((m) => m.AlmacenadosBodega),
  'bodega-salidas': () => import('./paginas/bodega/salidas-bodega').then((m) => m.SalidasBodega),
  'bodega-existencias': () =>
    import('./paginas/bodega/existencias-bodega').then((m) => m.ExistenciasBodega),
  'bodega-movimientos': () =>
    import('./paginas/bodega/movimientos-bodega').then((m) => m.MovimientosBodega),
  'bodega-inventario': () =>
    import('./paginas/bodega/inventario-bodega').then((m) => m.InventarioBodega),
  'bodega-remisiones-salida': () =>
    import('./paginas/bodega/remisiones-bodega').then((m) => m.RemisionesSalidaBodega),
  'bodega-remisiones-entrada': () =>
    import('./paginas/bodega/remisiones-bodega').then((m) => m.RemisionesEntradaBodega),
  agenda: () => import('./paginas/agenda/agenda').then((m) => m.Agenda),
  'control-acceso': () =>
    import('./paginas/control-acceso/control-acceso').then((m) => m.ControlAcceso),
  'control-acceso-horarios': () =>
    import('./paginas/control-acceso/perfiles-horario').then((m) => m.PerfilesHorario),
  'control-acceso-usuarios': () =>
    import('./paginas/control-acceso/horarios-usuarios').then((m) => m.HorariosUsuarios),
  'mi-horario': () => import('./paginas/control-acceso/mi-horario').then((m) => m.MiHorario),
  'mis-vacaciones': () =>
    import('./paginas/nomina/libro-vacaciones/mis-vacaciones').then((m) => m.MisVacaciones),
  correo: () => import('./paginas/correo/cuentas-correo').then((m) => m.CuentasCorreo),
  'correo-plantillas': () =>
    import('./paginas/correo/plantillas-correo').then((m) => m.PlantillasCorreo),
  'correo-envios': () =>
    import('./paginas/correo/envios-correo').then((m) => m.EnviosCorreo),
  'control-acceso-registro': () =>
    import('./paginas/control-acceso/registro-accesos').then((m) => m.RegistroAccesos),
  'bodega-cargar-remisiones': () =>
    import('./paginas/bodega/cargue-remisiones').then((m) => m.CargueRemisiones),
  'tiempo-mi-jornada': () => import('./paginas/control-tiempo/mi-jornada').then((m) => m.MiJornada),
  'tiempo-horarios': () =>
    import('./paginas/control-tiempo/horarios-tiempo').then((m) => m.HorariosTiempo),
  'tiempo-alertas': () =>
    import('./paginas/control-tiempo/alertas-tiempo').then((m) => m.AlertasTiempo),
  'tiempo-lector': () =>
    import('./paginas/control-tiempo/lector-tiempo').then((m) => m.LectorTiempo),
  'tiempo-lector-config': () =>
    import('./paginas/control-tiempo/config-lector-tiempo').then((m) => m.ConfigLectorTiempo),
  'tiempo-registros': () =>
    import('./paginas/control-tiempo/registros-tiempo').then((m) => m.RegistrosTiempo),
  'tienda-clientes': () =>
    import('./paginas/tienda-en-linea/clientes-tienda').then((m) => m.ClientesTienda),
  'tienda-promociones': () =>
    import('./paginas/tienda-en-linea/promociones-tienda').then((m) => m.PromocionesTienda),
  'tienda-productos': () =>
    import('./paginas/tienda-en-linea/productos-tienda').then((m) => m.ProductosTienda),
  'tienda-categorias': () =>
    import('./paginas/tienda-en-linea/categorias-tienda').then((m) => m.CategoriasTienda),
  'tienda-configuracion': () =>
    import('./paginas/tienda-en-linea/config-tienda').then((m) => m.ConfigTienda),
  promociones: () =>
    import('./paginas/promociones/listado-promociones').then((m) => m.ListadoPromociones),
  stock: () => import('./paginas/stock/stock').then((m) => m.StockPagina),
  'listas-materiales': () =>
    import('./paginas/fabricacion/listado-listas-materiales').then(
      (m) => m.ListadoListasMateriales,
    ),
  'puestos-trabajo': () =>
    import('./paginas/fabricacion/listado-puestos-trabajo').then((m) => m.ListadoPuestosTrabajo),
  'ordenes-fabricacion': () =>
    import('./paginas/fabricacion/listado-ordenes-fabricacion').then(
      (m) => m.ListadoOrdenesFabricacion,
    ),
  categorias: () => import('./paginas/categorias/categorias').then((m) => m.CategoriasPagina),
  usuarios: () => import('./paginas/usuarios/listado-usuarios').then((m) => m.ListadoUsuarios),
  grupos: () => import('./paginas/usuarios/listado-grupos').then((m) => m.ListadoGrupos),
  apariencia: () => import('./paginas/apariencia/apariencia').then((m) => m.AparienciaPagina),
  resoluciones: () =>
    import('./paginas/resoluciones/resoluciones').then((m) => m.ResolucionesPagina),
  configuracion: () =>
    import('./paginas/configuracion/configuracion').then((m) => m.ConfiguracionPagina),
  pos: () => import('./paginas/pos/punto-venta').then((m) => m.PuntoVentaPagina),
  nomina: () => import('./paginas/nomina/nomina').then((m) => m.NominaPagina),
  'configuracion-pos': () =>
    import('./paginas/configuracion-pos/configuracion-pos').then((m) => m.ConfiguracionPosPagina),
};
const enMigracion = () => import('./paginas/en-migracion/en-migracion').then((c) => c.EnMigracion);

export const routes: Routes = [
  {
    path: 'login',
    title: 'Ingresar · Integros ERP',
    canActivate: [sinSesionGuard],
    loadComponent: () => import('./paginas/login/login').then((m) => m.Login),
  },
  // Fichas solas, sin menú: "Abrir en una ventana nueva" del panel lateral.
  // La sesión se carga en el padre antes de que los hijos revisen el permiso.
  {
    path: 'v',
    canActivate: [sesionGuard],
    children: [
      {
        path: 'usuarios/:id',
        title: 'Usuario · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'user.user.lire' },
        loadComponent: () =>
          import('./paginas/usuarios/ventana-usuario').then((m) => m.VentanaUsuario),
      },
      {
        path: 'terceros/:id',
        title: 'Tercero · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'societe.lire' },
        loadComponent: () =>
          import('./paginas/terceros/ventana-tercero').then((m) => m.VentanaTercero),
      },
      {
        path: 'productos/:id',
        title: 'Producto · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'produit.lire' },
        loadComponent: () =>
          import('./paginas/productos/ventana-producto').then((m) => m.VentanaProducto),
      },
      {
        path: 'facturas/:id',
        title: 'Factura · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'facture.lire' },
        loadComponent: () =>
          import('./paginas/facturas/ventana-factura').then((m) => m.VentanaFactura),
      },
      {
        path: 'presupuestos/:id',
        title: 'Presupuesto · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'propale.lire' },
        loadComponent: () =>
          import('./paginas/presupuestos/ventana-presupuesto').then((m) => m.VentanaPresupuesto),
      },
      {
        path: 'pedidos/:id',
        title: 'Pedido · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'commande.lire' },
        loadComponent: () =>
          import('./paginas/pedidos/ventana-pedido').then((m) => m.VentanaPedido),
      },
      {
        path: 'viaticos/:id',
        title: 'Viático · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'gastosviaticos.solicitudes.view_viatico' },
        loadComponent: () =>
          import('./paginas/viaticos/ventana-viatico').then((m) => m.VentanaViatico),
      },
      {
        path: 'recibos/:id',
        title: 'Recibo de caja · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'integros.recibos.write' },
        loadComponent: () =>
          import('./paginas/recibos/ventana-recibo').then((m) => m.VentanaRecibo),
      },
      {
        path: 'facturas-proveedor/:id',
        title: 'Factura de proveedor · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'fournisseur.facture.lire' },
        loadComponent: () =>
          import('./paginas/compras/ventana-factura-proveedor').then(
            (m) => m.VentanaFacturaProveedor,
          ),
      },
      {
        path: 'ordenes-compra/:id',
        title: 'Orden de compra · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'fournisseur.commande.lire' },
        loadComponent: () =>
          import('./paginas/compras/ventana-orden-compra').then((m) => m.VentanaOrdenCompra),
      },
      {
        path: 'bancos/:id',
        title: 'Banco o caja · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'banque.lire' },
        loadComponent: () => import('./paginas/bancos/ventana-cuenta').then((m) => m.VentanaCuenta),
      },
      {
        path: 'promociones/:id',
        title: 'Promoción · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'integros.promociones.read' },
        loadComponent: () =>
          import('./paginas/promociones/ventana-promocion').then((m) => m.VentanaPromocion),
      },
      {
        path: 'bodegas/:id',
        title: 'Bodega · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'stock.lire', tipo: 'bodega' },
        loadComponent: () => import('./paginas/stock/ventana-stock').then((m) => m.VentanaStock),
      },
      {
        path: 'tomas/:id',
        title: 'Toma física · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'stock.lire', tipo: 'toma' },
        loadComponent: () => import('./paginas/stock/ventana-stock').then((m) => m.VentanaStock),
      },
      {
        path: 'traslados/:id',
        title: 'Traslado · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'stock.lire', tipo: 'traslado' },
        loadComponent: () => import('./paginas/stock/ventana-stock').then((m) => m.VentanaStock),
      },
      {
        path: 'listas-materiales/:id',
        title: 'Lista de materiales · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'bom.read' },
        loadComponent: () =>
          import('./paginas/fabricacion/ventana-lista-materiales').then(
            (m) => m.VentanaListaMateriales,
          ),
      },
      {
        path: 'puestos-trabajo/:id',
        title: 'Puesto de trabajo · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'workstation.workstation.read' },
        loadComponent: () =>
          import('./paginas/fabricacion/ventana-puesto-trabajo').then(
            (m) => m.VentanaPuestoTrabajo,
          ),
      },
      {
        path: 'ordenes-fabricacion/:id',
        title: 'Orden de fabricación · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'mrp.read' },
        loadComponent: () =>
          import('./paginas/fabricacion/ventana-orden-fabricacion').then(
            (m) => m.VentanaOrdenFabricacion,
          ),
      },
      {
        path: 'categorias/:id',
        title: 'Categoría · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'categorie.lire' },
        loadComponent: () =>
          import('./paginas/categorias/ventana-categoria').then((m) => m.VentanaCategoria),
      },
      {
        path: 'grupos/:id',
        title: 'Grupo · Integros ERP',
        canActivate: [permisoGuard],
        data: { permiso: 'user.user.lire' },
        loadComponent: () => import('./paginas/usuarios/ventana-grupo').then((m) => m.VentanaGrupo),
      },
    ],
  },
  {
    path: '',
    canActivate: [sesionGuard],
    loadComponent: () => import('./estructura/estructura').then((m) => m.Estructura),
    children: [
      {
        path: '',
        title: 'Inicio · Integros ERP',
        loadComponent: () => import('./paginas/inicio/inicio').then((m) => m.Inicio),
      },
      // Un módulo por entrada del menú; al migrarlo, su ruta apunta a sus pantallas.
      ...MODULOS.map((m) => ({
        path: `m/${m.clave}`,
        title: `${m.titulo} · Integros ERP`,
        canActivate: [permisoGuard],
        data: { permiso: m.permiso, clave: m.clave },
        loadComponent: PANTALLAS[m.clave] ?? enMigracion,
      })),
    ],
  },
  { path: '**', redirectTo: '' },
];
