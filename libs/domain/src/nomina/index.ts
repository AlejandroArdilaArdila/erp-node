/** API pública del dominio nómina. */
export { NominaModule } from './nomina.module.js';
// Perfil de nómina y cuentas bancarias del usuario (perfil_nomina.php, user_bank.php).
export {
  type CiudadIca,
  type PerfilNomina,
  PerfilNominaService,
} from './perfil/perfil-nomina.service.js';
export {
  CuentasUsuarioService,
  type TienePermisoNomina,
} from './perfil/cuentas-usuario.service.js';
export type {
  LibranzaPerfil,
  LiquidacionPerfil,
  OpcionLista,
} from './perfil/perfil-nomina.repositorio.js';
export type { BancoAch, CuentaUsuario } from './perfil/cuentas-usuario.repositorio.js';
// Configuración de nómina, ajustes del módulo y valores anuales (configuracion.php, admin/setup.php,
// diccionario Nomina Año Fiscal).
export {
  type BonoAsignado,
  type ConceptoNomina,
  type CuentasRol,
  type DeduccionAsignada,
  type EmpleadoNomina,
  type EntidadSeguridadSocial,
  NominaAjustesService,
  NominaConfiguracionService,
  NominaValoresAnualesService,
  type PantallaAjustes,
  type PantallaEmpleados,
  type RolNomina,
  SECCIONES_AJUSTES,
  TIPOS_CUENTA,
  type ValoresAnio,
} from './configuracion/index.js';
