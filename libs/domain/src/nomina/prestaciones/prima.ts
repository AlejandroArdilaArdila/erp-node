import { type Decimal } from '@erp/shared';
import {
  diasComputables,
  type DiasNoComputables,
  type NovedadNoComputable,
  rangoSemestre,
  type Semestre,
} from './dias.js';
import { aPesos, CERO, noNegativo, proporcion, TRESCIENTOS_SESENTA } from './redondeo.js';

/**
 * Prima de servicios (CST art. 306, modificado por la Ley 1788 de 2016): 30 días de salario por
 * año, pagaderos por semestres (a más tardar el 30 de junio y el 20 de diciembre), proporcional
 * al tiempo trabajado. docs/nomina-reglas-prestaciones.md §4.
 *
 *   prima = base × días / 360
 *
 * Copias en Dolibarr (todas `base × días / 360`): api_primas listPrimasUsuarios,
 * nomina_prima_anticipos::causado, api_nomina liquidation (contrato), liquidador.class.php
 * (getUserBonusAvailable, 3 variantes), js/FuncPrima.js (4 sitios, redondeo a 2 decimales).
 */

/** Resultado del cálculo de la prima de un semestre. */
export interface Prima {
  semestre: Semestre;
  /** Fecha desde la que se cuenta (el mayor entre el ingreso y el inicio del semestre). */
  inicio: string;
  /** Fecha hasta la que se cuenta (fin del semestre, o el retiro / el corte si es antes). */
  corte: string;
  /** Días 360 del tramo antes de descontar novedades. */
  dias360: number;
  noComputables: DiasNoComputables;
  /** Días que se pagan. */
  dias: number;
  base: Decimal;
  /** Prima causada en el tramo, al peso. */
  valor: Decimal;
  /** Pagado por anticipado en el semestre. */
  anticipado: Decimal;
  /** Lo que falta por pagar: valor − anticipado, sin bajar de 0. */
  saldo: Decimal;
}

/** Prima de un número de días: `round(base × días / 360)`. */
export function valorPrima(base: Decimal, dias: number): Decimal {
  if (dias <= 0) return CERO;
  return aPesos(proporcion(base, dias, TRESCIENTOS_SESENTA));
}

/**
 * Prima del semestre de un empleado: días 360 desde el mayor entre el ingreso y el inicio del
 * semestre hasta el corte (fin del semestre o fecha de retiro), menos inasistencias no
 * remuneradas, suspensiones y licencias no remuneradas (CST art. 51/53); menos lo anticipado.
 */
export function primaSemestre(entrada: {
  anio: number;
  semestre: Semestre;
  ingreso: string;
  base: Decimal;
  /** Fecha de retiro o corte anticipado; si es posterior al fin del semestre se usa el fin. */
  corte?: string;
  novedades?: readonly NovedadNoComputable[];
  anticipado?: Decimal;
}): Prima {
  const rango = rangoSemestre(entrada.anio, entrada.semestre);
  const corte = entrada.corte && entrada.corte < rango.hasta ? entrada.corte : rango.hasta;
  const d = diasComputables({
    ingreso: entrada.ingreso,
    desde: rango.desde,
    corte,
    novedades: entrada.novedades,
  });
  const valor = valorPrima(entrada.base, d.dias);
  const anticipado = entrada.anticipado ?? CERO;
  return {
    semestre: entrada.semestre,
    inicio: d.inicio,
    corte,
    dias360: d.dias360,
    noComputables: d.noComputables,
    dias: d.dias,
    base: entrada.base,
    valor,
    anticipado,
    saldo: noNegativo(valor.restar(anticipado)),
  };
}
