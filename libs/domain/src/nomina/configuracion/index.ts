/** Configuración de nómina, ajustes del módulo y valores anuales (parte de la API pública de nómina). */
import { NominaAjustesRepositorio } from './nomina-ajustes.repositorio.js';
import { NominaAjustesService } from './nomina-ajustes.service.js';
import { NominaConfiguracionAuditoriaRepositorio } from './nomina-configuracion-auditoria.repositorio.js';
import { NominaConfiguracionRecurrentesRepositorio } from './nomina-configuracion-recurrentes.repositorio.js';
import { NominaConfiguracionRepositorio } from './nomina-configuracion.repositorio.js';
import { NominaConfiguracionService } from './nomina-configuracion.service.js';
import { NominaValoresAnualesRepositorio } from './nomina-valores-anuales.repositorio.js';
import { NominaValoresAnualesService } from './nomina-valores-anuales.service.js';

export {
  NominaAjustesService,
  type PantallaAjustes,
  SECCIONES_AJUSTES,
} from './nomina-ajustes.service.js';
export {
  type CuentasEmpleadoNomina,
  type EmpleadoConCuenta,
  NominaConfiguracionService,
  type PantallaEmpleados,
} from './nomina-configuracion.service.js';
export { NominaValoresAnualesService } from './nomina-valores-anuales.service.js';
export type { ValoresAnio } from './nomina-valores-anuales.repositorio.js';
export type {
  BonoAsignado,
  ConceptoNomina,
  CuentasRol,
  DeduccionAsignada,
  EmpleadoNomina,
  EntidadSeguridadSocial,
  RolNomina,
} from './nomina-configuracion.tipos.js';

/** Proveedores de esta parte (los registra NominaModule). */
export const PROVEEDORES_CONFIGURACION_NOMINA = [
  NominaConfiguracionRepositorio,
  NominaConfiguracionRecurrentesRepositorio,
  NominaConfiguracionAuditoriaRepositorio,
  NominaConfiguracionService,
  NominaAjustesRepositorio,
  NominaAjustesService,
  NominaValoresAnualesRepositorio,
  NominaValoresAnualesService,
];
/** Servicios que exporta NominaModule. */
export const SERVICIOS_CONFIGURACION_NOMINA = [
  NominaConfiguracionService,
  NominaAjustesService,
  NominaValoresAnualesService,
];
