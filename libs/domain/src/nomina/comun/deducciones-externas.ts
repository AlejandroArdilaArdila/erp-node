/**
 * Deducciones que maneja otro módulo y no se tocan desde nómina (el hook
 * comprobarEditabilidadDeduccion; hoy solo lo implementa Gastos y viáticos).
 */

/** Motivo por el que una deducción de un viático no se edita desde nómina. */
export const motivoViatico = (ref: string): string =>
  `Cobro del saldo del viático ${ref}: se gestiona desde Gastos y viáticos.`;
