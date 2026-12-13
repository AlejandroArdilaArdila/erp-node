import { type Decimal } from '@erp/shared';
import { TASAS_LEGALES } from '../prestaciones/aportes.js';
import type { ProvisionFila } from '../prestaciones/provisiones.js';
import { CERO, aPesos, dec, proporcion } from '../prestaciones/redondeo.js';
import { type ConfigProvisiones, fmtPct, fmtPesos, interesesPagados, txt } from './provisiones.js';
import { type Explicacion, type FilaNominaMes } from './provisiones.tipos.js';

/** Explicación de cada fila de provisiones (de dónde sale cada valor), para el detalle del mes. */

const ex = (
  valor: Decimal,
  base: Decimal | null,
  baseLabel: string | null,
  tasa: Decimal | null,
  formula: string,
  codigo: string | null = null,
  textoMotivo: string | null = null,
): Explicacion => ({
  valor,
  base,
  base_label: baseLabel,
  tasa,
  formula,
  motivo_codigo: codigo,
  motivo_texto: textoMotivo,
});

/**
 * Explicación de cada valor de una fila con LOS MISMOS números del cálculo
 * (explicarProvisionesEmpleado): el texto lo arma el servidor para que nunca se separe de la
 * fórmula. Toda fórmula termina en "= $valor".
 */
export function explicarFila(
  f: FilaNominaMes,
  c: ProvisionFila,
  cfg: ConfigProvisiones,
): Record<string, Explicacion> {
  const P = fmtPesos;
  const t = cfg.tasas;
  const vacPagadas = c.vacacionesDisfrutadas;
  const vacCompensadas = c.vacacionesCompensadas;
  const baseVac = c.baseAportes.restar(vacPagadas);
  const out: Record<string, Explicacion> = {};

  out.cesantias = ex(
    c.cesantias,
    c.basePrestaciones,
    'Base prestaciones',
    t.cesantias,
    `Cesantías = Base prestaciones ${P(c.basePrestaciones)} × ${fmtPct(t.cesantias)} = ${P(c.cesantias)}`,
  );

  out.interes_cesantias = c.intereses.mayorQue(CERO)
    ? ex(
        c.intereses,
        c.cesantias,
        'Cesantías',
        t.intereses,
        `Intereses cesantías = Cesantías ${P(c.cesantias)} × ${fmtPct(t.intereses)} = ${P(c.intereses)}`,
      )
    : interesesPagados(f)
      ? ex(
          CERO,
          c.cesantias,
          'Cesantías',
          t.intereses,
          'Intereses cesantías = $0',
          'INTERESES_PAGADOS',
          `Se pagaron intereses de cesantías en esta liquidación (${P(f.interesesPagados)}): no se provisiona.`,
        )
      : ex(
          c.intereses,
          c.cesantias,
          'Cesantías',
          t.intereses,
          `Intereses cesantías = Cesantías ${P(c.cesantias)} × ${fmtPct(t.intereses)} = ${P(c.intereses)}`,
        );

  out.prima_servicios = f.primaPagada.mayorQue(CERO)
    ? ex(
        CERO,
        c.basePrestaciones,
        'Base prestaciones',
        t.prima,
        'Prima = $0',
        'PRIMA_PAGADA',
        `La prima se pagó en esta liquidación (${P(f.primaPagada)}): no se provisiona y se cancela la provisión acumulada.`,
      )
    : f.primaPagadaConEgreso === true
      ? ex(
          CERO,
          c.basePrestaciones,
          'Base prestaciones',
          t.prima,
          'Prima = $0',
          'PRIMA_PAGADA',
          'La prima del semestre ya se pagó completa con egreso: no se provisiona.',
        )
      : ex(
          c.prima,
          c.basePrestaciones,
          'Base prestaciones',
          t.prima,
          `Prima = Base prestaciones ${P(c.basePrestaciones)} × ${fmtPct(t.prima)} = ${P(c.prima)}`,
        );

  const tomo = vacPagadas.mayorQue(CERO);
  out.provision_vacaciones = ex(
    c.vacaciones,
    baseVac,
    'Base vacaciones',
    t.vacaciones,
    `Vacaciones = Base vacaciones ${P(baseVac)} × ${fmtPct(t.vacaciones)} = ${P(c.vacaciones)}`,
    tomo ? 'VACACIONES_DISFRUTADAS' : null,
    tomo
      ? `Tomó vacaciones (${P(vacPagadas)}): la provisión se calcula solo sobre lo trabajado (IBC ${P(c.baseAportes)} − vacaciones ${P(vacPagadas)}).`
      : null,
  );

  const tPension = TASAS_LEGALES.PENSION_EMPRESA;
  const compensadas = vacCompensadas.mayorQue(CERO);
  out.pension = f.pensionado
    ? ex(
        CERO,
        c.baseAportes,
        'Base aportes (IBC)',
        tPension,
        'Pensión patronal = $0',
        'PENSIONADO',
        'El empleado es pensionado: no se hace aporte patronal.',
      )
    : ex(
        c.pensionPatronal,
        c.baseAportes,
        'Base aportes (IBC)',
        tPension,
        `Pensión patronal = IBC ${P(c.baseAportes)} × ${fmtPct(tPension)} = ${P(c.pensionPatronal)}`,
        compensadas ? 'VACACIONES_COMPENSADAS' : null,
        compensadas
          ? `Las vacaciones compensadas en dinero (${P(vacCompensadas)}) no son base de aportes: no están en el IBC.`
          : null,
      );

  out.caja_compensacion = ex(
    c.caja,
    c.baseCaja,
    'Base caja (IBC sin incapacidades, con vacaciones compensadas)',
    TASAS_LEGALES.CAJA,
    `Caja = IBC sin incapacidades + vacaciones compensadas ${P(c.baseCaja)} × ${fmtPct(TASAS_LEGALES.CAJA)} (no tiene exoneración) = ${P(c.caja)}`,
  );

  // ARL: la clase y la tarifa salen del riesgo del empleado; la base es lo cotizado
  const tarifa = f.riesgoValor; // en porcentaje (0.522 = 0,522 %)
  const clase = (f.riesgoDescripcion ?? '').trim() || 'Riesgo sin configurar';
  const conTarifa = tarifa.mayorQue(CERO);
  const baseArl = conTarifa ? aPesos(proporcion(c.arl, 100, tarifa)) : CERO;
  const arlCompleta = conTarifa ? aPesos(proporcion(c.baseAportes, tarifa, 100)) : CERO;
  const menos = conTarifa && arlCompleta.restar(c.arl).mayorQue(dec(1));
  out.riesgos_laborales = ex(
    c.arl,
    baseArl,
    'Base ARL',
    tarifa.dividir(dec(100)),
    `ARL = ${clase} ${fmtPct(tarifa, true)} × ${P(baseArl)} = ${P(c.arl)}`,
    menos ? 'ARL_DIAS_NO_LABORADOS' : null,
    menos
      ? `No se cotiza ARL sobre días de vacaciones, licencia o incapacidad (sobre todo el IBC ${P(c.baseAportes)} sería ${P(arlCompleta)}).`
      : null,
  );
  out.riesgos_laborales.clase = `${clase} ${fmtPct(tarifa, true)}`;

  // Salud empresa, SENA, ICBF (exoneración por empleado)
  const tope = cfg.aportes.smmlv.multiplicar(dec(10));
  for (const [k, label] of [
    ['salud', 'Salud empresa'],
    ['sena', 'SENA'],
    ['icbf', 'ICBF'],
  ] as const) {
    const tasa = cfg.aportes.tasas[k];
    const sin = c.sinExoneracion[k];
    out[k] = c.exonerado
      ? ex(
          CERO,
          c.baseAportes,
          'Base aportes (IBC)',
          tasa,
          `${label} = $0`,
          'EXONERADO_114_1',
          `Exonerada (Art. 114-1 E.T.): el empleado gana menos de 10 SMMLV (${P(tope)}). Sin exoneración sería ${P(sin)} (${fmtPct(tasa)} de ${P(c.baseAportes)}).`,
        )
      : ex(
          c[k],
          c.baseAportes,
          'Base aportes (IBC)',
          tasa,
          `${label} = IBC ${P(c.baseAportes)} × ${fmtPct(tasa)} = ${P(c[k])}`,
        );
    out[k].sin_exoneracion = sin;
  }

  // A cargo del empleado (descontado de su salario; no es costo de la empresa)
  out.salud_empleado = ex(
    f.saludEmpleado,
    null,
    null,
    null,
    `Salud a cargo del empleado (descontada en la nómina) = ${P(f.saludEmpleado)}`,
  );
  out.pension_empleado = ex(
    f.pensionEmpleado,
    null,
    null,
    null,
    `Pensión a cargo del empleado (descontada en la nómina) = ${P(f.pensionEmpleado)}`,
  );
  out.fsp_empleado = ex(
    f.fondoSolidaridad,
    null,
    null,
    null,
    `Fondo de solidaridad pensional a cargo del empleado = ${P(f.fondoSolidaridad)}`,
  );

  out.total = ex(
    c.totalPrestaciones,
    null,
    null,
    null,
    `Total prestaciones = Cesantías ${P(c.cesantias)} + Intereses ${P(c.intereses)} + Prima ${P(c.prima)} + Vacaciones ${P(c.vacaciones)} = ${P(c.totalPrestaciones)}`,
  );
  return out;
}

/** Explicación a texto para la respuesta. */
export function explicacionTexto(e: Record<string, Explicacion>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(e).map(([k, x]) => [
      k,
      {
        valor: x.valor.toString(),
        base: txt(x.base),
        base_label: x.base_label,
        tasa: txt(x.tasa),
        formula: x.formula,
        motivo_codigo: x.motivo_codigo,
        motivo_texto: x.motivo_texto,
        ...(x.clase !== undefined ? { clase: x.clase } : {}),
        ...(x.sin_exoneracion !== undefined
          ? { sin_exoneracion: x.sin_exoneracion.toString() }
          : {}),
      },
    ]),
  );
}
