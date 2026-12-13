import type { PayloadConsulta } from '../generador-modelo';

/** Una consulta predeterminada: la estructura que se carga en el constructor. */
export interface PlantillaFija {
  clave: string;
  nombre: string;
  descripcion: string;
  icono: string;
  /** Tabla principal: la plantilla solo se ofrece si existe en la base. */
  tabla: string;
  tablasVisibles: string[];
  campos: Array<[tabla: string, campo: string, alias: string]>;
  joins: Array<[tablaA: string, campoA: string, tablaB: string, campoB: string]>;
}

/**
 * Consultas predeterminadas (PLANTILLAS_COMERCIALES de custom/informes/js/consulta_dinamica.js),
 * mapeadas a tablas reales de los módulos de Integros.
 */
export const PLANTILLAS_FIJAS: PlantillaFija[] = [
  {
    clave: 'solicitudes',
    nombre: 'Solicitudes',
    descripcion: 'Solicitudes con datos del cliente',
    icono: 'assignment',
    tabla: 'llx_solicitudes_solicitud',
    tablasVisibles: ['llx_solicitudes_solicitud', 'llx_societe'],
    campos: [
      ['llx_solicitudes_solicitud', 'ref', 'Referencia'],
      ['llx_solicitudes_solicitud', 'date_creation', 'Fecha creación'],
      ['llx_solicitudes_solicitud', 'fecha_solicitud', 'Fecha solicitud'],
      ['llx_societe', 'nom', 'Cliente'],
      ['llx_solicitudes_solicitud', 'status', 'Estado'],
      ['llx_solicitudes_solicitud', 'fk_user_creat', 'Usuario ID'],
    ],
    joins: [['llx_solicitudes_solicitud', 'fk_soc', 'llx_societe', 'rowid']],
  },
  {
    clave: 'cotiz_prov',
    nombre: 'Solicitud de Cotización al Proveedor',
    descripcion: 'Cotización con cliente y solicitud de origen',
    icono: 'request_quote',
    tabla: 'llx_cotizaciones_clientecotizacion',
    tablasVisibles: [
      'llx_cotizaciones_clientecotizacion',
      'llx_societe',
      'llx_solicitudes_solicitud',
    ],
    campos: [
      ['llx_cotizaciones_clientecotizacion', 'ref', 'Ref cotización'],
      ['llx_cotizaciones_clientecotizacion', 'date_creation', 'Fecha'],
      ['llx_societe', 'nom', 'Cliente'],
      ['llx_solicitudes_solicitud', 'ref', 'Solicitud'],
      ['llx_cotizaciones_clientecotizacion', 'total_neto', 'Total neto'],
      ['llx_cotizaciones_clientecotizacion', 'status', 'Estado'],
    ],
    joins: [
      ['llx_cotizaciones_clientecotizacion', 'fk_soc', 'llx_societe', 'rowid'],
      ['llx_cotizaciones_clientecotizacion', 'fk_solicitud', 'llx_solicitudes_solicitud', 'rowid'],
    ],
  },
  {
    clave: 'soluciones',
    nombre: 'Soluciones Cotizadas',
    descripcion: 'Cotizaciones armadas al cliente con totales',
    icono: 'calculate',
    tabla: 'llx_cotizaciones_clientecotizacion',
    tablasVisibles: ['llx_cotizaciones_clientecotizacion', 'llx_societe'],
    campos: [
      ['llx_cotizaciones_clientecotizacion', 'ref', 'Ref'],
      ['llx_cotizaciones_clientecotizacion', 'label', 'Nombre'],
      ['llx_societe', 'nom', 'Cliente'],
      ['llx_cotizaciones_clientecotizacion', 'fecha', 'Fecha'],
      ['llx_cotizaciones_clientecotizacion', 'total_bruto', 'Total bruto'],
      ['llx_cotizaciones_clientecotizacion', 'total_neto', 'Total neto'],
      ['llx_cotizaciones_clientecotizacion', 'tipo_cotizacion', 'Tipo'],
      ['llx_cotizaciones_clientecotizacion', 'status', 'Estado'],
    ],
    joins: [['llx_cotizaciones_clientecotizacion', 'fk_soc', 'llx_societe', 'rowid']],
  },
  {
    clave: 'importaciones',
    nombre: 'Importaciones',
    descripcion: 'Importaciones con cliente y cotización de origen',
    icono: 'directions_boat',
    tabla: 'llx_importacion_importaciones',
    tablasVisibles: [
      'llx_importacion_importaciones',
      'llx_societe',
      'llx_cotizaciones_clientecotizacion',
    ],
    campos: [
      ['llx_importacion_importaciones', 'ref', 'Ref importación'],
      ['llx_importacion_importaciones', 'date_creation', 'Fecha'],
      ['llx_societe', 'nom', 'Cliente'],
      ['llx_cotizaciones_clientecotizacion', 'ref', 'Cotización'],
      ['llx_importacion_importaciones', 'status', 'Estado'],
      ['llx_importacion_importaciones', 'fk_user_creat', 'Usuario ID'],
    ],
    joins: [
      ['llx_importacion_importaciones', 'fk_soc', 'llx_societe', 'rowid'],
      [
        'llx_importacion_importaciones',
        'fk_cliente_cotizacion',
        'llx_cotizaciones_clientecotizacion',
        'rowid',
      ],
    ],
  },
  {
    clave: 'oc',
    nombre: 'Orden de Compra',
    descripcion: 'OC con proveedor, cotización e importación relacionadas',
    icono: 'shopping_cart',
    tabla: 'llx_ordencompra_orden',
    tablasVisibles: [
      'llx_ordencompra_orden',
      'llx_societe',
      'llx_cotizaciones_clientecotizacion',
      'llx_importacion_importaciones',
    ],
    campos: [
      ['llx_ordencompra_orden', 'ref', 'Ref OC'],
      ['llx_ordencompra_orden', 'date_creation', 'Fecha'],
      ['llx_societe', 'nom', 'Proveedor'],
      ['llx_cotizaciones_clientecotizacion', 'ref', 'Cotización'],
      ['llx_importacion_importaciones', 'ref', 'Importación'],
      ['llx_ordencompra_orden', 'tiempo_entrega', 'Tiempo entrega'],
      ['llx_ordencompra_orden', 'status', 'Estado'],
    ],
    joins: [
      ['llx_ordencompra_orden', 'fk_soc', 'llx_societe', 'rowid'],
      [
        'llx_ordencompra_orden',
        'fk_cliente_cotizacion',
        'llx_cotizaciones_clientecotizacion',
        'rowid',
      ],
      ['llx_ordencompra_orden', 'fk_importacion', 'llx_importacion_importaciones', 'rowid'],
    ],
  },
  {
    clave: 'log_recep',
    nombre: 'Logística Recepciones',
    descripcion: 'Guías de recepción con su Orden de Compra',
    icono: 'inventory_2',
    tabla: 'llx_ordencompra_guias_entregas',
    tablasVisibles: ['llx_ordencompra_guias_entregas', 'llx_ordencompra_orden'],
    campos: [
      ['llx_ordencompra_guias_entregas', 'guia', 'Guía'],
      ['llx_ordencompra_guias_entregas', 'transporte', 'Transporte'],
      ['llx_ordencompra_orden', 'ref', 'OC'],
      ['llx_ordencompra_guias_entregas', 'nombre_empresa', 'Empresa'],
      ['llx_ordencompra_guias_entregas', 'fecha_recibido_logistica', 'Recibido'],
      ['llx_ordencompra_guias_entregas', 'fecha_entregado', 'Entregado'],
      ['llx_ordencompra_guias_entregas', 'estado', 'Estado'],
    ],
    joins: [['llx_ordencompra_guias_entregas', 'fk_orden', 'llx_ordencompra_orden', 'rowid']],
  },
  {
    clave: 'log_env',
    nombre: 'Logística Envíos',
    descripcion: 'Envíos logísticos con su OC',
    icono: 'local_shipping',
    tabla: 'llx_ordencompra_logistica_solicitud_envio',
    tablasVisibles: ['llx_ordencompra_logistica_solicitud_envio', 'llx_ordencompra_orden'],
    campos: [
      ['llx_ordencompra_logistica_solicitud_envio', 'tipoEnvio', 'Tipo envío'],
      ['llx_ordencompra_orden', 'ref', 'OC'],
      ['llx_ordencompra_logistica_solicitud_envio', 'empresa', 'Empresa'],
      ['llx_ordencompra_logistica_solicitud_envio', 'direccionCompleta', 'Dirección'],
      ['llx_ordencompra_logistica_solicitud_envio', 'horarioEntrega', 'Horario'],
      ['llx_ordencompra_logistica_solicitud_envio', 'vehiculo', 'Vehículo'],
      ['llx_ordencompra_logistica_solicitud_envio', 'guiaTcc', 'Guía TCC'],
    ],
    joins: [
      ['llx_ordencompra_logistica_solicitud_envio', 'fk_orden', 'llx_ordencompra_orden', 'rowid'],
    ],
  },
  {
    clave: 'remisiones',
    nombre: 'Remisiones',
    descripcion: 'Remisiones con cliente y OC asociada',
    icono: 'description',
    tabla: 'llx_remisiones',
    tablasVisibles: ['llx_remisiones', 'llx_societe', 'llx_ordencompra_orden'],
    campos: [
      ['llx_remisiones', 'rowid', 'ID remisión'],
      ['llx_remisiones', 'date_creation', 'Fecha'],
      ['llx_societe', 'nom', 'Cliente'],
      ['llx_ordencompra_orden', 'ref', 'OC'],
      ['llx_remisiones', 'valor', 'Valor'],
      ['llx_remisiones', 'tipo_moneda', 'Moneda'],
      ['llx_remisiones', 'status', 'Estado'],
      ['llx_remisiones', 'observaciones', 'Observaciones'],
    ],
    joins: [
      ['llx_remisiones', 'fk_client', 'llx_societe', 'rowid'],
      ['llx_remisiones', 'fk_orden', 'llx_ordencompra_orden', 'rowid'],
    ],
  },
];

/** La estructura de la plantilla, lista para el constructor (límite 100, como Dolibarr). */
export function payloadDePlantilla(p: PlantillaFija): Partial<PayloadConsulta> {
  return {
    tablasVisibles: [...p.tablasVisibles],
    campos: p.campos.map(([tabla, campo, alias]) => ({ tabla, campo, alias, funcion: '' })),
    joins: p.joins.map(([tabla_a, campo_a, tabla_b, campo_b]) => ({
      tabla_a,
      campo_a,
      tabla_b,
      campo_b,
    })),
    where: [],
    groupBy: [],
    orderBy: [],
    limit: 100,
  };
}
