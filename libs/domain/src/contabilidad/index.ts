/** API pública del dominio contabilidad. */
export { ContabilidadModule } from './contabilidad.module.js';
export {
  BloqueosPeriodosService,
  type CierreAutomatico,
  type EntradaHistorial,
  NATURALEZAS,
  type PantallaBloqueos,
  type PeriodoBloqueado,
  type ReglasCierre,
} from './bloqueos-periodos.service.js';
export type { ExcepcionNaturaleza } from './bloqueos-periodos.repositorio.js';
export { GRUPOS_BLOQUEO } from './bloqueos-periodos.reglas.js';
export {
  type DiferenciaDocumento,
  OperacionBloqueosService,
  type SaldoFotoVsActual,
  type VistaPrevia,
} from './operacion-bloqueos.service.js';
export type { Diferencias, Hallazgo, Revision } from './bloqueos-periodos.reglas.js';
