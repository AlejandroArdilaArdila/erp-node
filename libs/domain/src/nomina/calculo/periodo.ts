/**
 * Período de la nómina y días a pagar (calcPeriodoDates, calcDiasTrabajados y diasComerciales de
 * custom/nomina/js/nomina2.js). Fechas AAAA-MM-DD.
 */

/** TIPO_NOMINA: 1 semanal, 2 quincenal, 3 mensual. */
export type TipoNomina = 1 | 2 | 3;

export interface PeriodoNomina {
  inicio: string;
  /** Fecha real de cierre, como máximo el día 30. */
  fin: string;
  /** Días que se pagan con el período completo (mes comercial de 30 días). */
  diasComercial: number;
}

const dd = (n: number) => String(n).padStart(2, '0');
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/** calcPeriodoDates: mes 1–12; periodo 1–2 (quincena) o 1–4 (semana). */
export function periodoNomina(
  tipo: TipoNomina,
  anio: number,
  mes: number,
  periodo: number,
): PeriodoNomina {
  const ym = `${anio}-${dd(mes)}`;
  const finMes = Math.min(ultimoDia(anio, mes), 30);
  if (tipo === 3) return { inicio: `${ym}-01`, fin: `${ym}-${dd(finMes)}`, diasComercial: 30 };
  if (tipo === 2) {
    return periodo === 1
      ? { inicio: `${ym}-01`, fin: `${ym}-15`, diasComercial: 15 }
      : { inicio: `${ym}-16`, fin: `${ym}-${dd(finMes)}`, diasComercial: 15 };
  }
  const ini = (periodo - 1) * 7 + 1;
  const fin = periodo === 4 ? finMes : ini + 6;
  return {
    inicio: `${ym}-${dd(ini)}`,
    fin: `${ym}-${dd(fin)}`,
    diasComercial: periodo === 4 ? 30 - ini + 1 : 7,
  };
}

const partes = (f: string) => [
  Number(f.slice(0, 4)),
  Number(f.slice(5, 7)),
  Number(f.slice(8, 10)),
];
const ms = (f: string) => {
  const [a, m, d] = partes(f);
  return Date.UTC(a, m - 1, d);
};

/** diasComerciales: días entre dos fechas (incluidas) en mes de 30; el 31 y el fin de febrero son 30. */
export function diasComerciales(desde: string, hasta: string): number {
  const d30 = (f: string) => {
    const [a, m, d] = partes(f);
    return d === 31 || (m === 2 && d === ultimoDia(a, 2)) ? 30 : d;
  };
  const [a1, m1] = partes(desde);
  const [a2, m2] = partes(hasta);
  return Math.max(0, (a2 - a1) * 360 + (m2 - m1) * 30 + d30(hasta) - d30(desde) + 1);
}

/**
 * calcDiasTrabajados: el período completo paga `diasComercial`; con ingreso o retiro a mitad, los días
 * comerciales trabajados (en nómina semanal, los calendario).
 */
export function diasTrabajados(
  periodo: PeriodoNomina,
  empleado: { fechaIngreso?: string | null; fechaRetiro?: string | null },
): number {
  let finEf = periodo.fin;
  let prorrateado = false;
  const retiro = empleado.fechaRetiro;
  if (retiro && /^\d{4}-\d{2}-\d{2}/.test(retiro) && retiro.slice(0, 10) < periodo.fin) {
    finEf = retiro.slice(0, 10);
    prorrateado = true;
  }
  if (finEf < periodo.inicio) return 0;
  let iniEf = periodo.inicio;
  const ingreso = empleado.fechaIngreso;
  if (ingreso && /^\d{4}-\d{2}-\d{2}/.test(ingreso)) {
    const ing = ingreso.slice(0, 10);
    if (ing > finEf) return 0;
    if (ing > periodo.inicio) {
      iniEf = ing;
      prorrateado = true;
    }
  }
  if (!prorrateado && periodo.diasComercial) return periodo.diasComercial;
  if (periodo.diasComercial && periodo.diasComercial !== 7) {
    return Math.min(periodo.diasComercial, diasComerciales(iniEf, finEf));
  }
  return Math.round((ms(finEf) - ms(iniEf)) / 86_400_000) + 1;
}
