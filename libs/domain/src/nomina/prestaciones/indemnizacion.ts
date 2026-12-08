import { type Decimal } from '@erp/shared';
import { CONTRATO } from './base-salarial.js';
import { dias360 } from './dias.js';
import {
  aPesos,
  CERO,
  dec,
  mayorOIgual,
  proporcion,
  TREINTA,
  TRESCIENTOS_SESENTA,
} from './redondeo.js';

/**
 * Indemnización por despido SIN justa causa (CST art. 64, modificado por la Ley 789 de 2002
 * art. 28). docs/nomina-reglas-prestaciones.md §10.
 *
 * - Término indefinido, salario < 10 SMMLV: 30 días por el primer año y 20 por cada año
 *   adicional, proporcional por fracción.
 * - Término indefinido, salario ≥ 10 SMMLV: 20 días por el primer año y 15 por cada adicional.
 * - Término fijo: los salarios del tiempo que falte para terminar el contrato.
 * - Obra o labor: el tiempo que falte para terminar la obra, mínimo 15 días.
 * - Prestación de servicios, honorarios y aprendizaje: no aplica (no son contrato de trabajo, o
 *   el aprendizaje tiene su propio régimen). Ocasional (108): no aplica aquí (decisión del equipo).
 *
 * Corrige Dolibarr: la liquidación del contrato SOLO indemnizaba el tipo 106 (prestación de
 * servicios, que no es laboral) y nunca el indefinido (104), el fijo ni el de obra; tampoco
 * preguntaba si el despido fue sin justa causa. La tabla de días sí era la del art. 64.
 */

export interface Indemnizacion {
  aplica: boolean;
  motivo: string;
  /** Días de salario que se pagan (con decimales). */
  dias: Decimal;
  valor: Decimal;
}

const NO_APLICA = (motivo: string): Indemnizacion => ({
  aplica: false,
  motivo,
  dias: CERO,
  valor: CERO,
});

export function indemnizacionDespido(entrada: {
  tipoContrato: number | null | undefined;
  sinJustaCausa: boolean;
  salarioMensual: Decimal;
  smmlv: Decimal;
  ingreso: string;
  retiro: string;
  /** Fin pactado del contrato a término fijo, o fin estimado de la obra. */
  finPactado?: string;
}): Indemnizacion {
  if (!entrada.sinJustaCausa)
    return NO_APLICA('Terminación con justa causa o por otra causa legal');
  const diario = (dias: Decimal) => aPesos(proporcion(entrada.salarioMensual, dias, TREINTA));
  switch (entrada.tipoContrato) {
    case CONTRATO.INDEFINIDO: {
      const alto = mayorOIgual(entrada.salarioMensual, entrada.smmlv.multiplicar(dec(10)));
      const primer = alto ? 20 : 30;
      const adicional = alto ? 15 : 20;
      const servicio = dias360(entrada.ingreso, entrada.retiro);
      const adicionales = Math.max(0, servicio - 360);
      // Primer año completo aunque haya trabajado menos (art. 64: "si el trabajador tuviere un
      // tiempo de servicio no mayor de un año"), y los años adicionales proporcionales.
      const dias = dec(primer).sumar(proporcion(dec(adicionales), adicional, TRESCIENTOS_SESENTA));
      return {
        aplica: true,
        motivo: 'Término indefinido (CST art. 64)',
        dias,
        valor: diario(dias),
      };
    }
    case CONTRATO.TERMINO_FIJO: {
      if (!entrada.finPactado) return NO_APLICA('Falta la fecha de terminación pactada');
      const faltan = dias360(entrada.retiro, entrada.finPactado) - 1;
      const dias = dec(Math.max(0, faltan));
      return {
        aplica: true,
        motivo: 'Término fijo: tiempo que falta del contrato',
        dias,
        valor: diario(dias),
      };
    }
    case CONTRATO.OBRA_LABOR: {
      const faltan = entrada.finPactado
        ? Math.max(0, dias360(entrada.retiro, entrada.finPactado) - 1)
        : 0;
      const dias = dec(Math.max(15, faltan));
      return {
        aplica: true,
        motivo: 'Obra o labor: tiempo que falta, mínimo 15 días',
        dias,
        valor: diario(dias),
      };
    }
    default:
      return NO_APLICA('El tipo de contrato no genera indemnización del art. 64');
  }
}
