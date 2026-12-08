/**
 * Reglas de las prestaciones sociales y provisiones de nómina en un solo sitio (prima, cesantías,
 * intereses, vacaciones, provisiones, aportes, indemnización). Funciones puras con `Decimal`:
 * sin base de datos ni Nest. docs/nomina-reglas-prestaciones.md.
 */
export * from './redondeo.js';
export * from './dias.js';
export * from './base-salarial.js';
export * from './prima.js';
export * from './cesantias.js';
export * from './vacaciones.js';
export * from './aportes.js';
export * from './provisiones.js';
export * from './indemnizacion.js';
