/** API pública del dominio POS. */
export {
  AperturasCajaService,
  type CajaHoyLegado,
  type DispositivosDeUsuario,
  type EtiquetasDeProductos,
  type MovimientosLegado,
} from './aperturas-caja.service.js';
export { CajaService, type EstadoCaja } from './caja.service.js';
export { PosDominioModule } from './pos.module.js';
export { RegistrosPosService } from './registros-pos.service.js';
export type { TerminalPos } from './terminales.repositorio.js';
