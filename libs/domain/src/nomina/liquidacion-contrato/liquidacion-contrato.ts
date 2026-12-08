import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@erp/shared';
import { diasEntre, esFecha, fechaMayor } from '../comun/fechas.js';
import {
  aplicaAuxilioTransporte,
  baseVacaciones,
  basePrimaCesantias,
  esContratoCivil,
} from '../prestaciones/base-salarial.js';
import { cesantiasPeriodo } from '../prestaciones/cesantias.js';
import { descuentosEmpleado } from '../prestaciones/aportes.js';
import {
  dias360,
  diasComputables,
  type NovedadNoComputable,
  rangoSemestre,
  semestreDe,
} from '../prestaciones/dias.js';
import { indemnizacionDespido } from '../prestaciones/indemnizacion.js';
import { primaSemestre, valorPrima } from '../prestaciones/prima.js';
import {
  aPesos,
  CERO,
  dec,
  mayorOIgual,
  noNegativo,
  proporcion,
  TREINTA,
} from '../prestaciones/redondeo.js';
import { compensacionVacacionesRetiro, saldoVacaciones } from '../prestaciones/vacaciones.js';
import { normasEn } from '../recargos/normas.js';
import { CATEGORIAS, type Categoria, DEFINICIONES } from '../recargos/tipos.js';
import {
  factor,
  incluyeHora,
  type PartidaValorable,
  valorarPartidas,
} from '../recargos/valoracion.js';
import type {
  EmpleadoRetiro,
  NominaPagadaPeriodo,
  PrimaRegistrada,
  VariableNominas,
} from './liquidacion-contrato.repositorio.js';
import type { DetalleNovedad, NovedadesRetiro } from './novedades-retiro.js';

/**
 * Liquidación del contrato de trabajo al retiro (api_nomina `getLiquidation`): sueldo, auxilio,
 * horas extra y novedades del período sin pagar, más cesantías, intereses, prima, vacaciones
 * compensadas e indemnización, con sus descuentos. Funciones puras: las fórmulas vienen de
 * `prestaciones/` y la valoración de horas de `recargos/`; aquí solo se arma el caso del retiro.
 */

/** Ajustes guardados con el PDF (user_extrafields.liquidation_ajustes, JSON). */
export interface AjustesLiquidacion {
  /** Horas digitadas del último período; null = tomar las de Turnos y horas extra aprobadas. */
  horas_extras: Partial<Record<Categoria, number>> | null;
  /** Fechas "desde" elegidas a mano por concepto (Cuadrar valores). */
  fechas: Partial<Record<'cesantias' | 'prima' | 'vacaciones', string>>;
  /**
   * Datos del retiro que el PHP no guardaba (nuevo): si fue despido sin justa causa y la fecha de
   * terminación pactada (término fijo / obra). Van en el mismo JSON para no alterar la base.
   */
  retiro: { sin_justa_causa: boolean; fin_pactado: string | null };
}

const CONCEPTOS_FECHA = {
  cesantias: 'desdeCesantias',
  prima: 'desdePrima',
  vacaciones: 'desdeVacaciones',
} as const;
type ConceptoFecha = keyof typeof CONCEPTOS_FECHA;

/** Horas por categoría: solo los 7 tipos, como número ≥ 0; null si no es un objeto. */
export function horasDigitadas(v: unknown): Partial<Record<Categoria, number>> | null {
  let o: unknown = v;
  if (typeof v === 'string') {
    try {
      o = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out: Partial<Record<Categoria, number>> = {};
  for (const c of CATEGORIAS) {
    const x = (o as Record<string, unknown>)[c];
    if (x === undefined || x === null || x === '') continue;
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0 || n > 10_000) {
      throw new BadRequestException({ error: `Horas de "${c}" inválidas.` });
    }
    out[c] = n;
  }
  return out;
}

/** Ajustes guardados; tolera JSON viejo o dañado (como `_leerAjustesLiquidacion`). */
export function leerAjustes(json: string | null): AjustesLiquidacion {
  const vacio: AjustesLiquidacion = {
    horas_extras: null,
    fechas: {},
    retiro: { sin_justa_causa: false, fin_pactado: null },
  };
  if (!json) return vacio;
  let g: Record<string, unknown>;
  try {
    const p: unknown = JSON.parse(json);
    if (!p || typeof p !== 'object') return vacio;
    g = p as Record<string, unknown>;
  } catch {
    return vacio;
  }
  let horas: AjustesLiquidacion['horas_extras'];
  try {
    horas = horasDigitadas(g.horas_extras);
  } catch {
    horas = null;
  }
  const fechas: AjustesLiquidacion['fechas'] = {};
  const f = (g.fechas ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(CONCEPTOS_FECHA) as ConceptoFecha[]) {
    if (esFecha(f[k])) fechas[k] = f[k];
  }
  const r = (g.retiro ?? {}) as Record<string, unknown>;
  return {
    horas_extras: horas,
    fechas,
    retiro: {
      sin_justa_causa: r.sin_justa_causa === true,
      fin_pactado: esFecha(r.fin_pactado) ? r.fin_pactado : null,
    },
  };
}

/** Parámetros de la consulta o del formulario de aprobación (todos opcionales). */
export interface EntradaLiquidacion {
  /** Texto crudo: AAAA-MM-DD, con hora, o timestamp en segundos. */
  finContrato: string | null;
  inicioSociales: string | null;
  promedioVariable: Decimal | null;
  /** undefined = no vino (se usa lo guardado); null = volver a Turnos; objeto = digitadas. */
  horasExtras: Partial<Record<Categoria, number>> | null | undefined;
  fechas: Partial<Record<ConceptoFecha, string>>;
  pendientes: Decimal | null;
  bono: Decimal | null;
  sinJustaCausa: boolean | null;
  finPactado: string | null | undefined;
}

const vacio = (v: unknown) => v === undefined || v === null || v === '';

/** Monto ≥ 0 de la pantalla (número o texto con punto decimal). */
function monto(v: unknown, nombre: string): Decimal | null {
  if (vacio(v)) return null;
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d{1,15}(\.\d{1,8})?$/.test(s)) {
    throw new BadRequestException({ error: `El valor de "${nombre}" no es válido.` });
  }
  return Decimal.desdeTexto(s);
}

/** Lee los parámetros (query de GET o cuerpo del POST). Fechas imposibles se ignoran, como el PHP. */
export function leerEntrada(q: Record<string, unknown>): EntradaLiquidacion {
  const fechas: EntradaLiquidacion['fechas'] = {};
  for (const [k, p] of Object.entries(CONCEPTOS_FECHA) as [ConceptoFecha, string][]) {
    if (esFecha(q[p])) fechas[k] = q[p];
  }
  const textoFecha = (v: unknown): string | null => {
    if (vacio(v)) return null;
    const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (/^\d{9,11}$/.test(s)) return s;
    return esFecha(s.slice(0, 10)) ? s : null;
  };
  const booleano = (v: unknown): boolean | null => {
    if (vacio(v)) return null;
    if (v === true || v === 'true' || v === '1' || v === 1) return true;
    if (v === false || v === 'false' || v === '0' || v === 0) return false;
    throw new BadRequestException({ error: 'sinJustaCausa debe ser true o false.' });
  };
  return {
    finContrato: textoFecha(q.finContrato),
    inicioSociales: (() => {
      const s = textoFecha(q.inicioSociales);
      return s && !/^\d+$/.test(s) ? s.slice(0, 10) : s;
    })(),
    promedioVariable: monto(q.promedioVariable, 'promedioVariable'),
    horasExtras:
      q.horasExtras === undefined || q.horasExtras === ''
        ? undefined
        : horasDigitadas(q.horasExtras),
    fechas,
    pendientes: monto(q.pendientes, 'pendientes'),
    bono: monto(q.bono, 'bono'),
    sinJustaCausa: booleano(q.sinJustaCausa),
    finPactado:
      q.finPactado === undefined ? undefined : esFecha(q.finPactado) ? q.finPactado : null,
  };
}

/**
 * Ajustes efectivos: los de la consulta reemplazan a los guardados (horas y cada fecha "desde"),
 * como `getLiquidation`.
 */
export function ajustesEfectivos(
  guardados: AjustesLiquidacion,
  e: EntradaLiquidacion,
): AjustesLiquidacion {
  return {
    horas_extras: e.horasExtras === undefined ? guardados.horas_extras : e.horasExtras,
    fechas: { ...guardados.fechas, ...e.fechas },
    retiro: {
      sin_justa_causa: e.sinJustaCausa ?? guardados.retiro.sin_justa_causa,
      fin_pactado: e.finPactado === undefined ? guardados.retiro.fin_pactado : e.finPactado,
    },
  };
}

/** Período sin pagar al retiro según TIPO_NOMINA (mes comercial: el último día del mes es el 30). */
export interface PeriodoSinPagar {
  inicio: string;
  fin: string;
  dias: number;
}

export function periodoSinPagar(fin: string, tipoNomina: number): PeriodoSinPagar {
  const [a, m, d] = [Number(fin.slice(0, 4)), Number(fin.slice(5, 7)), Number(fin.slice(8, 10))];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const dia = d === ultimo ? 30 : Math.min(30, d);
  const mes = fin.slice(0, 8);
  if (tipoNomina === 2) {
    return dia > 15
      ? { inicio: `${mes}16`, fin, dias: dia - 15 }
      : { inicio: `${mes}01`, fin, dias: dia };
  }
  if (tipoNomina === 1) {
    // Semanal "por determinar" en el PHP: desde el 1 del mes, y pasado el 15 solo lo que sobra.
    return { inicio: `${mes}01`, fin, dias: dia > 15 ? dia - 15 : dia };
  }
  return { inicio: `${mes}01`, fin, dias: dia };
}

/**
 * Desde cuándo se deben las cesantías al retiro: el 1 de enero del año siguiente a las últimas
 * liquidadas (llx_cesantias), sin ir más atrás del 1 de enero del año anterior al retiro ni antes
 * del inicio de prestaciones. Con fecha elegida a mano, esa.
 *
 * Corrige Dolibarr: `getActualYearWorkDaysForLayoff` decidía el año con la fecha de HOY, así que
 * una liquidación con retiro en diciembre hecha en enero contaba el año equivocado.
 */
export function inicioCesantias(entrada: {
  inicioCalculo: string;
  retiro: string;
  ultimoAnioLiquidado: number | null;
  manual?: string;
}): string {
  if (entrada.manual) return entrada.manual;
  const anioRetiro = Number(entrada.retiro.slice(0, 4));
  let desde = fechaMayor(entrada.inicioCalculo, `${anioRetiro - 1}-01-01`);
  if (entrada.ultimoAnioLiquidado) {
    desde = fechaMayor(desde, `${entrada.ultimoAnioLiquidado + 1}-01-01`);
  }
  return desde;
}

/** Años, meses y días calendario entre dos fechas (el `diff` de PHP). */
export function diferenciaCalendario(
  desde: string,
  hasta: string,
): { y: number; m: number; d: number } {
  if (hasta < desde) return { y: 0, m: 0, d: 0 };
  const a = Number(desde.slice(0, 4));
  const mes = Number(desde.slice(5, 7)) - 1;
  const dia = Number(desde.slice(8, 10));
  // Meses completos: desde + n meses (el día 31 baja al último del mes) sin pasar de `hasta`
  const masMeses = (n: number) => {
    const ultimo = new Date(Date.UTC(a, mes + n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(a, mes + n, Math.min(dia, ultimo))).toISOString().slice(0, 10);
  };
  let n = (Number(hasta.slice(0, 4)) - a) * 12 + (Number(hasta.slice(5, 7)) - 1 - mes);
  while (n > 0 && masMeses(n) > hasta) n -= 1;
  return { y: Math.floor(n / 12), m: n % 12, d: diasEntre(masMeses(n), hasta) };
}

/** Horas del período que vienen de Turnos y horas extra aprobadas (recargos-rotativos). */
export interface HorasTurnos {
  horas: Record<Categoria, Decimal>;
  /** Horas manuales de la matriz (días de descanso: hora + recargo). */
  manual: Partial<Record<Categoria, Decimal>> | null;
  manualDetalle: unknown[];
  diasSinConfirmar: number;
  dominicalDefecto: boolean;
  dominicalFuente: string;
  esRotativo: boolean;
}

/** Todo lo leído de la base y la configuración para liquidar. */
export interface DatosLiquidacion {
  hoy: string;
  empleado: EmpleadoRetiro;
  tipoNomina: number;
  horasMes: number;
  smmlv: Decimal;
  auxilioTransporte: Decimal;
  /** Porcentajes de horas extra configurados (HEREGULAR…); los que falten, los de la ley. */
  porcentajes: Partial<Record<Categoria, Decimal>>;
  fin: string;
  inicioSocialesExplicito: boolean;
  inicioCalculo: string;
  primeraFechaPago: string | null;
  ultimaFechaPago: string | null;
  ajustes: AjustesLiquidacion;
  /** Promedio variable digitado o el aprobado con el PDF; null = el sugerido. */
  promedioVariable: Decimal | null;
  variable: VariableNominas;
  promedioSeisMeses: Decimal | null;
  periodo: PeriodoSinPagar;
  novedades: NovedadesRetiro;
  turnos: HorasTurnos;
  nominaPagada: NominaPagadaPeriodo;
  ultimoAnioCesantias: number | null;
  noComputables: NovedadNoComputable[];
  vacacionesTomadas: Decimal;
  vacacionesPagadasNomina: Decimal;
  prima: { registrada: PrimaRegistrada | null; pagadaNomina: Decimal; anticipada: Decimal };
  fechaUltimaPrima: string | null;
  pendientes: Decimal;
  bono: Decimal;
}

const s = (d: Decimal) => d.toString();
const r = (d: Decimal) => aPesos(d).toString();

export interface TipoHoraLiquidada {
  label: string;
  codigo: string;
  recargo: boolean;
  pct: string;
  factor: string;
  horas: string;
  turnos: string;
  valor: string;
}

/** Respuesta de la liquidación: los campos del PHP (dinero como texto decimal) y los nuevos. */
export type ResultadoLiquidacion = Record<string, unknown> & {
  resumen_liquidacion: {
    devengos: Record<string, string>;
    deducciones: Record<string, string>;
    total_devengos: string;
    total_deducciones: string;
    neto: string;
  };
};

/** Horas extra del período sin pagar valoradas con `recargos/` (antes `_valorHorasExtrasLiquidacion`). */
function horasExtras(d: DatosLiquidacion) {
  const manual = d.ajustes.horas_extras !== null;
  const horas: Record<Categoria, Decimal> = manual
    ? (Object.fromEntries(
        CATEGORIAS.map((c) => [c, dec(d.ajustes.horas_extras?.[c] ?? 0)]),
      ) as Record<Categoria, Decimal>)
    : d.turnos.horas;
  const descanso = manual ? {} : (d.turnos.manual ?? {});
  // Dominicales: solo recargo si el domingo es parte de su jornada habitual; las que vienen del
  // turno asignado son siempre de su jornada.
  const dentroDeJornada = manual ? d.turnos.dominicalDefecto : true;
  const normas = normasEn(d.periodo.fin, { porcentajes: d.porcentajes, horasMes: d.horasMes });
  const partidas: PartidaValorable[] = [];
  for (const c of CATEGORIAS) {
    const h = noNegativo(horas[c]);
    const hd = noNegativo(descanso[c] ?? CERO);
    const enDescanso = hd.mayorQue(h) ? h : hd;
    const pct = normas.porcentajes[c];
    partidas.push({ categoria: c, horas: h.restar(enDescanso), porcentaje: pct, dentroDeJornada });
    if (enDescanso.mayorQue(CERO)) {
      partidas.push({ categoria: c, horas: enDescanso, porcentaje: pct, dentroDeJornada: false });
    }
  }
  const v = valorarPartidas(partidas, d.empleado.salario, normas.horasMes);
  const tipos = Object.fromEntries(
    CATEGORIAS.map((c) => {
      const def = DEFINICIONES[c];
      const pct = normas.porcentajes[c];
      const tipo: TipoHoraLiquidada = {
        label: def.etiqueta,
        codigo: def.codigoLegado,
        recargo: !incluyeHora(c, dentroDeJornada),
        pct: s(pct),
        factor: s(factor(c, pct, dentroDeJornada).redondear(4)),
        horas: s(v.categorias[c].horas),
        turnos: s(d.turnos.horas[c]),
        valor: s(v.categorias[c].valor),
      };
      return [c, tipo];
    }),
  ) as Record<Categoria, TipoHoraLiquidada>;
  return {
    valor_hora: s(v.valorHora.redondear(2)),
    horas_mes: normas.horasMes,
    tipos,
    total: v.total,
    manual_turnos: d.turnos.manualDetalle,
    dominical_solo_recargo: dentroDeJornada,
    dominical_fuente: d.turnos.dominicalFuente,
    origen: manual ? 'manual' : 'turnos',
    es_rotativo: d.turnos.esRotativo,
    dias_sin_confirmar: d.turnos.diasSinConfirmar,
    advertencias: normas.advertencias,
  };
}

/** Liquida el contrato. */
export function liquidar(d: DatosLiquidacion): ResultadoLiquidacion {
  const e = d.empleado;
  const civil = esContratoCivil(e.tipoContrato);
  const aplicaAuxilio = aplicaAuxilioTransporte({
    salario: e.salario,
    smmlv: d.smmlv,
    tipoContrato: e.tipoContrato,
    viveCerca: e.viveCerca,
  });
  const auxtrans = aplicaAuxilio ? d.auxilioTransporte : CERO;

  // Promedio variable sugerido: horas extra, recargos y comisiones del último año llevados a 30 días.
  const totalVariable = d.variable.totalHoras.sumar(d.variable.totalComision);
  const sugerido = d.variable.totalDias.mayorQue(CERO)
    ? proporcion(totalVariable, TREINTA, d.variable.totalDias).redondear(2)
    : CERO;
  const promedioVariable = d.promedioVariable ?? sugerido;

  // Novedades y turnos del período sin pagar
  const detalle: DetalleNovedad[] = [...d.novedades.detalle];
  let diasDescuento = d.novedades.diasDescuento;
  if (d.turnos.diasSinConfirmar > 0) {
    diasDescuento = diasDescuento.sumar(dec(d.turnos.diasSinConfirmar));
    detalle.push({
      tipo: 'Turno sin fichaje confirmado',
      desde: d.periodo.inicio,
      hasta: d.periodo.fin,
      dias: String(d.turnos.diasSinConfirmar),
      efecto: 'descuenta',
      valor: '0',
      nota: 'Días programados en Turnos sin marcación ni confirmación. Confírmalos en Turnos si sí se trabajaron.',
    });
  }
  const he = horasExtras(d);
  const diasSueldo = noNegativo(dec(d.periodo.dias).restar(diasDescuento));

  // Sueldo pendiente menos lo ya pagado en nóminas validadas del período; lo pagado de más se
  // descuenta de las incapacidades (salario_devengado de la nómina ya las incluye).
  const bruto = proporcion(e.salario, diasSueldo, TREINTA);
  const liquidacionBase = noNegativo(bruto.restar(d.nominaPagada.salario));
  const sobrante = noNegativo(d.nominaPagada.salario.restar(bruto));
  const valorIncapacidades = aPesos(noNegativo(d.novedades.valorIncapacidades.restar(sobrante)));
  const valorLicencias = aPesos(
    noNegativo(d.novedades.valorLicencias.restar(d.nominaPagada.licencia)),
  );
  const auxTransBase = aplicaAuxilio
    ? noNegativo(
        proporcion(d.auxilioTransporte, diasSueldo, TREINTA).restar(d.nominaPagada.auxilio),
      )
    : CERO;
  const diasSln = d.novedades.diasSln;
  const ibcSln = aPesos(
    proporcion(e.salario.mayorQue(d.smmlv) ? e.salario : d.smmlv, diasSln, TREINTA),
  );

  // Bases (prestaciones/base-salarial): sueldo + variable (+ auxilio para prima y cesantías)
  const basePC = basePrimaCesantias({
    salarioActual: e.salario,
    promedioDevengado: null,
    salarioVariable: false,
    variablePromedio: promedioVariable,
    auxilioMensual: auxtrans,
  });
  const baseVac = baseVacaciones({
    salarioActual: e.salario.sumar(promedioVariable),
    promedioDevengado: null,
    salarioVariable: false,
  });

  // Cesantías e intereses
  const desdeCes = inicioCesantias({
    inicioCalculo: d.inicioCalculo,
    retiro: d.fin,
    ultimoAnioLiquidado: d.ultimoAnioCesantias,
    manual: d.ajustes.fechas.cesantias,
  });
  const ces = cesantiasPeriodo({
    ingreso: desdeCes,
    desde: desdeCes,
    corte: d.fin,
    base: civil ? CERO : basePC.base,
    novedades: d.noComputables,
  });

  // Prima del semestre del retiro
  const anioPrima = Number(d.fin.slice(0, 4));
  const semestre = semestreDe(d.fin);
  const inicioSemestre = rangoSemestre(anioPrima, semestre).desde;
  const reg = d.prima.registrada;
  const primaYaPagada =
    d.prima.pagadaNomina.mayorQue(CERO) || (!!reg?.idEgreso && reg.estadoEgreso === 10);
  let valorPrimaBruta: Decimal;
  let fechaPrima = inicioSemestre;
  let diasPrima: number | null = null;
  const manualPrima = d.ajustes.fechas.prima;
  if (primaYaPagada || civil) {
    valorPrimaBruta = CERO;
  } else if (reg && !manualPrima) {
    valorPrimaBruta = reg.valor;
  } else if (manualPrima) {
    const dc = diasComputables({
      ingreso: manualPrima,
      desde: manualPrima,
      corte: d.fin,
      novedades: d.noComputables,
    });
    diasPrima = dc.dias;
    fechaPrima = manualPrima;
    valorPrimaBruta = valorPrima(basePC.base, dc.dias);
  } else {
    const p = primaSemestre({
      anio: anioPrima,
      semestre,
      ingreso: d.inicioCalculo,
      base: basePC.base,
      corte: d.fin,
      novedades: d.noComputables,
    });
    diasPrima = p.dias;
    fechaPrima = p.inicio;
    valorPrimaBruta = p.valor;
  }
  const anticipada = primaYaPagada || civil ? CERO : d.prima.anticipada;
  const valorPrimaNeta = noNegativo(valorPrimaBruta.restar(anticipada));

  // Vacaciones compensadas
  const fechaBaseVac = d.ajustes.fechas.vacaciones ?? d.inicioCalculo;
  const saldo = saldoVacaciones({
    fechaBase: fechaBaseVac,
    corte: d.fin,
    tomados: d.vacacionesTomadas,
    novedades: d.noComputables,
  });
  const vacacionesValor = civil
    ? CERO
    : compensacionVacacionesRetiro({
        base: baseVac.base,
        pendientes: saldo.pendientes,
        pagadasEnNomina: d.vacacionesPagadasNomina,
      });

  // Indemnización (CST art. 64)
  const ingreso = e.fechaIngreso ?? d.inicioCalculo;
  const totalDias = e.fechaIngreso ? dias360(e.fechaIngreso, d.fin) : 0;
  const indem = indemnizacionDespido({
    tipoContrato: e.tipoContrato,
    sinJustaCausa: d.ajustes.retiro.sin_justa_causa,
    salarioMensual: e.salario,
    smmlv: d.smmlv,
    ingreso,
    retiro: d.fin,
    finPactado: d.ajustes.retiro.fin_pactado ?? undefined,
  });
  const rango = mayorOIgual(e.salario, d.smmlv.multiplicar(dec(10))) ? 2 : 1;
  const diasPrimerAnio = rango === 1 ? 30 : 20;
  const primerAnio =
    indem.aplica && e.tipoContrato === 104
      ? aPesos(proporcion(e.salario, diasPrimerAnio, TREINTA))
      : indem.valor;
  const indemAdicional = indem.aplica ? noNegativo(indem.valor.restar(primerAnio)) : CERO;

  // Salud, pensión y fondo de solidaridad sobre lo que es salario del período sin pagar
  const baseSS = aPesos(
    liquidacionBase.sumar(he.total).sumar(valorIncapacidades).sumar(valorLicencias),
  );
  const desc = descuentosEmpleado({
    base: baseSS,
    salarioMensual: e.salario,
    smmlv: d.smmlv,
    tipoContrato: e.tipoContrato,
    pensionado: e.pensionado,
  });

  const devengos = {
    sueldo: aPesos(liquidacionBase),
    auxilio_transporte: aPesos(auxTransBase),
    horas_extras: aPesos(he.total),
    incapacidades: valorIncapacidades,
    licencias: valorLicencias,
    vacaciones: vacacionesValor,
    prima: valorPrimaNeta,
    cesantias: ces.cesantias,
    intereses_cesantias: ces.intereses,
    indemnizacion: indem.valor,
    bono: aPesos(d.bono),
  };
  const deducciones = {
    salud: desc.salud,
    pension: desc.pension,
    fondo_solidaridad: desc.fondoSolidaridad,
    pendientes: aPesos(d.pendientes),
  };
  const suma = (o: Record<string, Decimal>) => Object.values(o).reduce((a, b) => a.sumar(b), CERO);
  const totalDevengos = suma(devengos);
  const totalDeducciones = suma(deducciones);
  // Totales "viejos" (solo prestaciones), que la pantalla aún muestra
  const devengosPrestaciones = vacacionesValor
    .sumar(ces.cesantias)
    .sumar(ces.intereses)
    .sumar(valorPrimaNeta);
  const deduccionesViejas = desc.salud
    .sumar(desc.pension)
    .sumar(desc.fondoSolidaridad)
    .sumar(d.pendientes);
  const cal = e.fechaIngreso ? diferenciaCalendario(e.fechaIngreso, d.fin) : { y: 0, m: 0, d: 0 };
  const texto = (o: Record<string, Decimal>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, s(v)]));

  return {
    user: {
      name: e.nombre,
      salary: s(e.salario),
      BaseSalary: s(e.salario),
      notlivefar: e.viveCerca ? 1 : 0,
      auxtrans: s(auxtrans),
      job: e.cargo,
      cedula: e.cedula,
      fechaingreso: e.fechaIngreso,
      tipo_contrato: e.tipoContrato,
    },
    ultima_fecha_pago: d.ultimaFechaPago,
    total_dias_trabajados: { ...cal, totaldays: totalDias },
    primera_fecha_pago: d.primeraFechaPago,
    inicio_sociales_calculo: d.inicioCalculo,
    promedio_variable_sugerido: s(sugerido),
    promedio_variable_detalle: {
      desde: d.variable.desde,
      hasta: d.variable.hasta,
      nominas: d.variable.nominas,
      total_horas: s(d.variable.totalHoras),
      total_comision: s(d.variable.totalComision),
      total_variable: s(totalVariable),
      total_dias: s(d.variable.totalDias),
    },
    promedio_variable_manual: s(promedioVariable),
    promedio_seis_meses: d.promedioSeisMeses ? s(d.promedioSeisMeses) : 'No existe el registro',
    periodo_sin_pagar: d.periodo,
    horas_extras: { ...he, total: s(he.total) },
    valor_horas_extras: s(he.total),
    dias_sueldo_pendiente: s(diasSueldo),
    liquidacion_base: s(liquidacionBase.redondear(2)),
    valor_incapacidades: s(valorIncapacidades),
    valor_licencias: s(valorLicencias),
    aux_trans_base: s(auxTransBase.redondear(2)),
    novedades: detalle,
    dias_novedades: s(diasDescuento),
    dias_sln: s(diasSln),
    ibc_sln: s(ibcSln),
    nomina_pagada_periodo: {
      salario: s(d.nominaPagada.salario),
      auxilio: s(d.nominaPagada.auxilio),
      licencia: s(d.nominaPagada.licencia),
    },
    inicio_cesantia: ces.inicio,
    dias_trabajados_cesantias: ces.dias,
    dias_no_computables: ces.noComputables,
    valor_cesantias: s(ces.cesantias),
    interes_cesantias: s(ces.intereses),
    fecha_ultima_prima: d.fechaUltimaPrima ?? 'No aplicó',
    fecha_termina_contrato: d.fin,
    rango_salario: rango,
    dias_primer_year: diasPrimerAnio,
    dias_year_adicionales: rango === 1 ? 20 : 15,
    indemnizacion: {
      aplica: indem.aplica,
      motivo: indem.motivo,
      dias: s(indem.dias),
      valor: s(indem.valor),
      sin_justa_causa: d.ajustes.retiro.sin_justa_causa,
      fin_pactado: d.ajustes.retiro.fin_pactado,
    },
    indemnizacion_primer_year: s(indem.aplica ? primerAnio : CERO),
    adicionales_primer_year: Math.max(0, totalDias - 360),
    indemnizacion_adicional: s(indemAdicional),
    indemnizacion_total: s(indem.valor),
    // Corrige Dolibarr: el PHP daba solo el componente de días del intervalo ('%d'), no el total.
    dias_desde_ultima_liq: d.ultimaFechaPago
      ? Math.max(0, diasEntre(d.ultimaFechaPago, d.hoy))
      : 'No existe el registro',
    fecha_ultima_vacaciones: fechaBaseVac,
    dias_trabajados_vacaciones: s(saldo.causados.redondear(4)),
    dias_vacaciones: s(saldo.tomados),
    fecha_corte_vacaciones: d.fin,
    total_dias_restantes_vacaciones: s(saldo.pendientes.redondear(4)),
    vacaciones_pagadas_nomina: s(d.vacacionesPagadasNomina),
    vacaciones_valor: s(vacacionesValor),
    base_seguridad_social: s(baseSS),
    salud_resumen: s(desc.salud),
    pension_resumen: s(desc.pension),
    fondo_solidaridad_resumen: s(desc.fondoSolidaridad),
    pendientes: s(d.pendientes),
    bono: s(d.bono),
    prima_ya_pagada: primaYaPagada,
    valor_prima: s(valorPrimaNeta),
    fecha_prima: fechaPrima,
    total_dias_restantes_prima: diasPrima,
    prima_anticipada: s(anticipada),
    devengado_acumulado_prima: s(valorPrimaNeta),
    // Corrige Dolibarr: era días ÷ pesos × 30 y se sumaba al total; ahora son los días pendientes.
    vacaciones_faltantes: s(saldo.pendientes.redondear(4)),
    cesantias_resumen: s(ces.cesantias),
    cesantias_resumen_interes: s(ces.intereses),
    prima_resumen: s(valorPrimaNeta),
    total_devengos: s(devengosPrestaciones),
    terminoDePago: d.tipoNomina,
    total_deducciones: s(deduccionesViejas),
    valor_liquidacion: s(devengosPrestaciones.restar(deduccionesViejas)),
    resumen_liquidacion: {
      devengos: texto(devengos),
      deducciones: texto(deducciones),
      total_devengos: s(totalDevengos),
      total_deducciones: s(totalDeducciones),
      neto: s(totalDevengos.restar(totalDeducciones)),
    },
    ajustes: d.ajustes,
    base_prestaciones: r(basePC.base),
    base_vacaciones: r(baseVac.base),
    contrato_civil: civil,
  };
}
