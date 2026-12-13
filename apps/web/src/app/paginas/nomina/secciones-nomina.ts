/**
 * Secciones de Nómina: cada una es una entrada del grupo Nómina del menú lateral
 * (/m/nomina?vista=<clave>), agrupadas por área. `permiso` es el que muestra la entrada; Retiro
 * además exige nomina.empleados.read (lo revisa la página).
 */
export interface SeccionNomina {
  clave: string;
  titulo: string;
  icono: string;
  permiso: string;
  area: 'Liquidación' | 'Prestaciones y novedades' | 'Tiempo' | 'Configuración';
}

const LIQUIDADOR = 'nomina.liquidador.read';
const EMPLEADOS = 'nomina.empleados.read';

export const SECCIONES_NOMINA: SeccionNomina[] = [
  { clave: 'liquidaciones', titulo: 'Liquidaciones', icono: 'receipt_long', permiso: LIQUIDADOR, area: 'Liquidación' },
  { clave: 'historial', titulo: 'Historial', icono: 'history', permiso: LIQUIDADOR, area: 'Liquidación' },
  { clave: 'provisiones', titulo: 'Provisiones', icono: 'savings', permiso: LIQUIDADOR, area: 'Liquidación' },
  { clave: 'electronica', titulo: 'Nómina electrónica', icono: 'description', permiso: LIQUIDADOR, area: 'Liquidación' },
  { clave: 'novedades', titulo: 'Novedades', icono: 'event_busy', permiso: EMPLEADOS, area: 'Prestaciones y novedades' },
  { clave: 'vacaciones', titulo: 'Vacaciones', icono: 'beach_access', permiso: EMPLEADOS, area: 'Prestaciones y novedades' },
  { clave: 'libro-vacaciones', titulo: 'Libro de vacaciones', icono: 'menu_book', permiso: 'nomina.vacaciones.aprobar', area: 'Prestaciones y novedades' },
  { clave: 'primas', titulo: 'Primas', icono: 'redeem', permiso: LIQUIDADOR, area: 'Prestaciones y novedades' },
  { clave: 'cesantias', titulo: 'Cesantías', icono: 'account_balance', permiso: EMPLEADOS, area: 'Prestaciones y novedades' },
  { clave: 'dotacion', titulo: 'Entregas de dotación', icono: 'checkroom', permiso: 'nomina.dotacion.read', area: 'Prestaciones y novedades' },
  { clave: 'retiro', titulo: 'Retiro', icono: 'person_remove', permiso: LIQUIDADOR, area: 'Prestaciones y novedades' },
  { clave: 'turnos', titulo: 'Turnos', icono: 'calendar_view_week', permiso: 'nomina.turnos.read', area: 'Tiempo' },
  { clave: 'horas-extra', titulo: 'Horas extra', icono: 'more_time', permiso: 'nomina.horas_extra.read', area: 'Tiempo' },
  { clave: 'contactos', titulo: 'Contactos y familia', icono: 'contacts', permiso: 'nomina.liquidador.write', area: 'Configuración' },
  { clave: 'empleados', titulo: 'Empleados', icono: 'badge', permiso: 'nomina.empleados.write', area: 'Configuración' },
  { clave: 'seguridad-social', titulo: 'Seguridad social', icono: 'health_and_safety', permiso: 'nomina.empleados.write', area: 'Configuración' },
  { clave: 'conceptos', titulo: 'Conceptos', icono: 'category', permiso: 'nomina.empleados.write', area: 'Configuración' },
  { clave: 'valores-anuales', titulo: 'Valores del año', icono: 'event_note', permiso: 'admin', area: 'Configuración' },
  { clave: 'dotacion-config', titulo: 'Configuración de dotación', icono: 'inventory_2', permiso: 'admin', area: 'Configuración' },
  { clave: 'ajustes', titulo: 'Ajustes', icono: 'tune', permiso: 'admin', area: 'Configuración' },
];
