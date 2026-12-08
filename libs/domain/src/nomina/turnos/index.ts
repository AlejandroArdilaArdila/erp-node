/** Turnos rotativos de nómina (api_turnos.class.php y nomina_turnos.class.php). */
export {
  CalculoTurnosService,
  type EntornoTurnos,
  type RecargosEmpleado,
} from './calculo-turnos.service.js';
export { TurnosService } from './turnos.service.js';
export type { ColumnaNovedad } from './turnos.repositorio.js';
export {
  LIMITE_HORAS_SEMANAL,
  type DominicalJornada,
  type HorasPorTipo,
  type TipoHora,
} from './recargos.js';
