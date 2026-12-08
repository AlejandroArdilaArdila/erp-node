/** API pública del dominio POS. */
export {
  AperturasCajaService,
  type CajaHoyLegado,
  type MovimientosLegado,
} from './aperturas-caja.service.js';
export { CajaService, type EstadoCaja } from './caja.service.js';
export { EntradasSalidasService } from './entradas-salidas.service.js';
export { type CierreCajaLegado, CierreCajaService } from './cierre-caja.service.js';
export { PosDominioModule } from './pos.module.js';
export { type InformeCierreLegado } from './informe-cierre.service.js';
export {
  type AperturaLegado,
  type CierreLegado,
  type ObservacionLegado,
  RegistroCajaService,
} from './registro-caja.service.js';
export { RegistrosPosService } from './registros-pos.service.js';
export type { TerminalPos } from './terminales.repositorio.js';
export { RespaldosPosService } from './respaldos-pos.service.js';
export {
  type ModoTerminal,
  TerminalUsuarioService,
  type VistaTerminal,
} from './terminal-usuario.service.js';
export type { TerminalUsuario } from './terminal-usuario.repositorio.js';
// Configuración del POS de la aplicación web (custom/integrospos/admin/pos.php).
export type { TipoParametroPos } from './configuracion-pos-parametros.js';
export {
  ConfiguracionPosWebService,
  type FormularioConfiguracionPos,
  type ParametroPosWeb,
  type ResultadoConfiguracionPos,
} from './configuracion-pos-web.service.js';
export {
  IMAGENES_POS,
  type ImagenPosWeb,
  ImagenesPosWebService,
  MAX_BYTES_IMAGEN_POS,
} from './imagenes-pos-web.service.js';
export {
  type ComisionMetodoWeb,
  ComisionesMetodoWebService,
  type PantallaComisionesMetodo,
} from './comisiones-metodo-web.service.js';
export {
  type CajaWeb,
  CajasWebService,
  mascaraCodigo,
  type PantallaCajas,
} from './cajas-web.service.js';
export {
  DomiciliosPosWebService,
  type PantallaDomicilios,
  type TipoDomicilioWeb,
} from './domicilios-pos-web.service.js';
export { type TurnoWeb, TurnosPosWebService } from './turnos-pos-web.service.js';
export {
  type MedioPasarela,
  tarifasDeReferencia,
  type TarifasPasarelas,
  TarifasPasarelasWebService,
} from './tarifas-pasarelas-web.service.js';
export {
  type ConfiguracionWompiWeb,
  type PantallaWompi,
  WompiWebService,
} from './wompi-web.service.js';
export {
  BoldWebService,
  type ConfiguracionBoldWeb,
  type PantallaBold,
} from './bold-web.service.js';
export {
  ActualizacionPosWebService,
  type PantallaActualizacionPos,
} from './actualizacion-pos-web.service.js';
export {
  InstaladoresPosWebService,
  TAMANO_PARTE_INSTALADOR,
} from './instaladores-pos-web.service.js';
export {
  CarruselPosWebService,
  type ImagenCarruselWeb,
  MAX_BYTES_IMAGEN_CARRUSEL,
  MAX_IMAGENES_CARRUSEL,
} from './carrusel-pos-web.service.js';
export {
  AperturasWebService,
  type InformeCajaWeb,
  type ListaAperturas,
} from './aperturas-web.service.js';
export type { DiaCaja, SesionCaja } from './aperturas-web.reglas.js';
export {
  type CambioHistorial,
  type CuadreSesion,
  CuadreCajaService,
  type FacturasPosteriores,
} from './cuadre-caja.service.js';
export type { ItemCuadre, MedioCuadre } from './cuadre-caja.reglas.js';
export {
  CierreCajaPdfService,
  type FiltrosInformeCierres,
  type PdfCierre,
} from './cierre-caja-pdf.service.js';
