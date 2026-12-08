/**
 * Horas extra y recargos de nómina: vocabulario, normas por fecha, clasificación, valoración y
 * consolidación de fuentes (docs/nomina-reglas-horas-extra.md). Funciones puras, sin base de datos.
 */
export * from './tipos.js';
export * from './normas.js';
export {
  type Calendario,
  type ContextoClasificacion,
  clasificarIntervalo,
  clasificarRango,
  diaNumero,
  diaSemana,
  esDominicalOFestivo,
  fechaDeDia,
  horasDeMinutos,
  horasDeSegmentos,
  horasPorCategoria,
  type HorasSegmento,
  intervaloAbs,
  minutosDe,
  type OpcionesTramo,
  type RangoTrabajado,
  type Segmento,
} from './clasificacion.js';
export * from './valoracion.js';
export * from './consolidacion.js';
