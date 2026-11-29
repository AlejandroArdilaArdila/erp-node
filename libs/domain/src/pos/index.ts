/** API pública del dominio POS. */
export {
  AperturasCajaService,
  type CajaHoyLegado,
  type EtiquetasDeProductos,
  type MovimientosLegado,
} from './aperturas-caja.service.js';
export { CajaService, type EstadoCaja } from './caja.service.js';
export { EntradasSalidasService } from './entradas-salidas.service.js';
export { type CierreCajaLegado, CierreCajaService } from './cierre-caja.service.js';
export { PosDominioModule } from './pos.module.js';
export { type InformeCierreLegado, type NombreDeUsuario } from './informe-cierre.service.js';
export {
  type AperturaLegado,
  type CierreLegado,
  type ObservacionLegado,
  RegistroCajaService,
} from './registro-caja.service.js';
export { RegistrosPosService } from './registros-pos.service.js';
export type { TerminalPos } from './terminales.repositorio.js';
export { RespaldosPosService } from './respaldos-pos.service.js';
