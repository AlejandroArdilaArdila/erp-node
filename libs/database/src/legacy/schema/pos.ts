import {
  bigint,
  datetime,
  decimal,
  int,
  json,
  longtext,
  smallint,
  text,
  timestamp,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_pos_cash: terminales (cajas) del POS. `fk_soc` guarda el id del USUARIO asignado. */
export const terminalesPos = tablaLegado('pos_cash', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity').notNull(),
  name: varchar('name', { length: 30 }),
  fkSoc: int('fk_soc'),
  isUsed: tinyint('is_used'),
});

/** llx_integrospos_terminal_aperturacierre: aperturas y cierres de caja. estado 1=abierta, 2=cerrada, 3=conciliada. */
export const aperturasCaja = tablaLegado('integrospos_terminal_aperturacierre', {
  rowid: bigint('rowid', { mode: 'number', unsigned: true }).primaryKey().autoincrement(),
  fkUser: int('fk_user').notNull(),
  fechaApertura: datetime('fecha_apertura', { mode: 'string' }).notNull(),
  fechaCierre: datetime('fecha_cierre', { mode: 'string' }),
  estado: tinyint('estado').notNull(),
  /** Id de la apertura en la base local (SQLite) del POS. */
  refLocal: varchar('ref_local', { length: 255 }),
  fkWarehouse: int('fk_warehouse'),
  fkTurno: int('fk_turno'),
  /** Equipo (device id) que abrió la caja. */
  deviceApe: varchar('device_ape', { length: 255 }),
  /** Efectivo base con el que se abrió la caja (pesos). */
  base: int('base').notNull(),
  /** JSON con el historial de observaciones de la caja. */
  observacion: json('observacion'),
  cierreEfectivoCaja: int('cierre_efectivo_caja'),
  totalVentas: bigint('total_ventas', { mode: 'number' }),
  /** JSON de medios de pago con lo recibido en cada uno (NOT NULL; '[]' al abrir). */
  ventasMedios: json('ventas_medios').notNull(),
  fkUserRecibe: int('fk_user_recibe'),
  /** JSON que manda el POS al cerrar (detalle del cuadre). */
  datos: json('datos'),
  /** Equipo (device id) que cerró la caja. */
  deviceCierre: varchar('device_cierre', { length: 255 }),
  montoContadoCajero: decimal('monto_contado_cajero', { precision: 15, scale: 2 }),
  efectivoEntregado: decimal('efectivo_entregado', { precision: 15, scale: 2 }),
});

/** llx_integrospos_turnos: turnos de trabajo de las cajas. */
export const turnosPos = tablaLegado('integrospos_turnos', {
  rowid: int('rowid').primaryKey().autoincrement(),
  nombre: varchar('nombre', { length: 60 }).notNull(),
});

/** llx_pos_cash_sucursal: sucursales (almacén padre en llx_entrepot) de cada terminal. */
export const sucursalesTerminal = tablaLegado('pos_cash_sucursal', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkWarehouseSucursal: int('fk_warehouse_sucursal').notNull(),
});

/** llx_pos_cash_sucursal_almacen: almacenes (hijos) de cada sucursal de una terminal. */
export const almacenesSucursalTerminal = tablaLegado('pos_cash_sucursal_almacen', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkCashSucursal: int('fk_cash_sucursal').notNull(),
  fkWarehouse: int('fk_warehouse').notNull(),
});

/**
 * llx_pos_logs_errores: errores de API (status >= 400) que reporta el POS.
 * created_at/updated_at los llenaba Eloquent con la hora de PHP (UTC en apipos).
 */
export const logsErroresPos = tablaLegado('pos_logs_errores', {
  id: bigint('id', { mode: 'number', unsigned: true }).primaryKey().autoincrement(),
  deviceid: varchar('deviceid', { length: 150 }),
  fkUser: int('fk_user'),
  metodo: varchar('metodo', { length: 10 }).notNull(),
  url: text('url').notNull(),
  statusCode: smallint('status_code', { unsigned: true }).notNull(),
  tiempoMs: int('tiempo_ms', { unsigned: true }),
  requestBody: longtext('request_body'),
  responseBody: longtext('response_body'),
  fechaCliente: datetime('fecha_cliente', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }),
  updatedAt: timestamp('updated_at', { mode: 'string' }),
});

/** llx_pos_auditoria: eventos de auditoría que sube la cola de sincronización del POS. */
export const auditoriaPos = tablaLegado('pos_auditoria', {
  rowid: int('rowid').primaryKey().autoincrement(),
  /** id LOCAL (SQLite) del evento en la terminal; se repite entre terminales. */
  idLocal: int('id_local'),
  fechaEvento: datetime('fecha_evento', { mode: 'string', fsp: 6 }).notNull(),
  modulo: varchar('modulo', { length: 100 }).notNull(),
  accion: varchar('accion', { length: 100 }).notNull(),
  usuarioId: int('usuario_id'),
  usuarioNombre: varchar('usuario_nombre', { length: 255 }),
  entidadTipo: varchar('entidad_tipo', { length: 100 }).notNull(),
  entidadId: varchar('entidad_id', { length: 255 }),
  tipoDocumento: varchar('tipo_documento', { length: 20 }),
  datosAntesJson: longtext('datos_antes_json'),
  datosDespuesJson: longtext('datos_despues_json'),
  descripcion: text('descripcion'),
  fkCajaLocal: varchar('fk_caja_local', { length: 255 }),
  total: decimal('total', { precision: 24, scale: 8 }),
  subtotal: decimal('subtotal', { precision: 24, scale: 8 }),
  iva: decimal('iva', { precision: 24, scale: 8 }),
  items: int('items'),
});

/**
 * llx_pos_entrada_salidas: entradas y salidas de efectivo de la caja del POS.
 * tipo 1 = entrada, 2 = salida. `monto` es INT (pesos enteros).
 */
export const entradasSalidasPos = tablaLegado('pos_entrada_salidas', {
  id: int('id').primaryKey().autoincrement(),
  ref: varchar('ref', { length: 64 }),
  monto: int('monto').notNull(),
  tipo: int('tipo').notNull(),
  fecha: datetime('fecha', { mode: 'string' }).notNull(),
  fkUsuario: int('fk_usuario').notNull(),
  descripcion: varchar('descripcion', { length: 255 }).notNull(),
  fkClient: int('fk_client'),
  fkProduct: int('fk_product'),
  fkApertura: int('fk_apertura'),
  metodosPago: json('metodos_pago'),
  refLocal: varchar('ref_local', { length: 255 }),
});

/**
 * llx_pos_backup_entradas_salidas: copia de cada entrada/salida tal como la
 * mandó el POS (respaldo paralelo a entradasalidas/create). PK = ref_local.
 */
export const respaldoEntradasSalidas = tablaLegado('pos_backup_entradas_salidas', {
  refLocal: varchar('ref_local', { length: 100 }).primaryKey(),
  monto: decimal('monto', { precision: 18, scale: 2 }),
  tipo: tinyint('tipo'),
  fkUsuario: int('fk_usuario'),
  fkClient: int('fk_client'),
  nombreCliente: varchar('nombre_cliente', { length: 255 }),
  descripcion: varchar('descripcion', { length: 255 }),
  facturasAfectadasJson: longtext('facturas_afectadas_json'),
  fecha: datetime('fecha', { mode: 'string' }),
  idServicio: int('id_servicio'),
  metodoPagoJson: longtext('metodo_pago_json'),
  datosServerJson: longtext('datos_server_json'),
  fechaRecibido: datetime('fecha_recibido', { mode: 'string' }).notNull(),
});

/** llx_pos_backup_pedidos: copia de cada pedido tal como lo mandó el POS. PK = ref_local. */
export const respaldoPedidos = tablaLegado('pos_backup_pedidos', {
  refLocal: varchar('ref_local', { length: 100 }).primaryKey(),
  numeroServidor: varchar('numero_servidor', { length: 50 }),
  fechaConfirmacion: datetime('fecha_confirmacion', { mode: 'string' }),
  tipoFactura: tinyint('tipo_factura'),
  cotizacion: tinyint('cotizacion'),
  sincronizadoErp: tinyint('sincronizado_erp'),
  datosPedidoJson: longtext('datos_pedido_json'),
  pedidoRequestJson: longtext('pedido_request_json'),
  datosServerJson: longtext('datos_server_json'),
  fechaRecibido: datetime('fecha_recibido', { mode: 'string' }).notNull(),
});

/** llx_pos_backup_notas_credito: copia de cada nota crédito del POS. PK = ref_local. */
export const respaldoNotasCredito = tablaLegado('pos_backup_notas_credito', {
  refLocal: varchar('ref_local', { length: 100 }).primaryKey(),
  numeroServidor: varchar('numero_servidor', { length: 50 }),
  fecha: datetime('fecha', { mode: 'string' }),
  clienteNombre: varchar('cliente_nombre', { length: 255 }),
  totalConIva: decimal('total_con_iva', { precision: 18, scale: 2 }),
  payloadJson: longtext('payload_json'),
  datosServerJson: longtext('datos_server_json'),
  fechaRecibido: datetime('fecha_recibido', { mode: 'string' }).notNull(),
});

/** llx_integrospos_wss_events: eventos pendientes del servidor de tiempo real (wss). */
export const eventosWss = tablaLegado('integrospos_wss_events', {
  rowid: int('rowid').primaryKey().autoincrement(),
  evento: varchar('evento', { length: 100 }).notNull(),
  type: varchar('type', { length: 20 }).notNull(),
  payload: longtext('payload').notNull(),
  idusuario: int('idusuario').notNull(),
});

/** llx_integrospos_terminal_error: errores de sincronización que reporta el servidor local del POS. */
export const erroresTerminal = tablaLegado('integrospos_terminal_error', {
  rowid: bigint('rowid', { mode: 'number', unsigned: true }).primaryKey().autoincrement(),
  deviceid: varchar('deviceid', { length: 128 }).notNull(),
  userId: int('user_id').notNull(),
  idLocal: varchar('id_local', { length: 30 }).notNull(),
  tipo: varchar('tipo', { length: 20 }).notNull(),
  data: json('data').notNull(),
  dataHistorial: json('data_historial'),
  errorErp: varchar('error_erp', { length: 200 }).notNull(),
  fecha: datetime('fecha', { mode: 'string' }).notNull(),
  estado: tinyint('estado', { unsigned: true }).notNull(),
  fkCajaLocal: varchar('fk_caja_local', { length: 30 }).notNull(),
  tirillaData: longtext('tirilla_data'),
});
