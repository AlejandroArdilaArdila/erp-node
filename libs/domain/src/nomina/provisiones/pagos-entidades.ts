import { Decimal } from '@erp/shared';

/**
 * Pago a las entidades (EPS, AFP, ARL, caja) y terceros de libranzas de lo que les debe la nómina
 * de un mes: armado puro de lo causado, pagado y pendiente (ProvisionesPagosEntidades de
 * custom/nomina/services/ProvisionesPagosEntidades.service.php). Generar o anular el
 * egreso del pago está en PagosEntidadesService; aquí, el reparto de un abono (repartir).
 */

export const TIPOS_ENTIDAD: Record<string, string> = {
  EPS: 'Salud (EPS)',
  AFP: 'Pensión (AFP)',
  ARL: 'Riesgos laborales (ARL)',
  CAJA: 'Caja de compensación',
  LIBRANZA: 'Libranza',
  OTRO: 'Seguridad social',
};
const ORDEN_TIPOS = Object.keys(TIPOS_ENTIDAD);

const MESES = [
  '',
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** Nombre del mes en minúscula ('diciembre'); fuera de rango, el número. */
export const nombreMes = (m: number): string => MESES[m] ?? String(m);

/** "Diciembre 2026". */
export const etiquetaMes = (anio: number, mes: number): string => {
  const n = nombreMes(mes);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${anio}`;
};

const CENTAVOS = (d: Decimal) => d.redondear(2);
const UMBRAL = Decimal.desdeTexto('0.005');
const CERO = Decimal.CERO;

/** Línea causada (créditos − débitos) por tercero, cuenta y centro de costo. */
export interface LineaCausada {
  fkSoc: number;
  cuenta: string;
  centroCostos: number | null;
  valor: Decimal;
}

/** Línea pagada (egresos no anulados). */
export interface LineaPagada {
  fkSoc: number;
  cuenta: string;
  centroCostos: number | null;
  valor: Decimal;
}

export interface LineaEntidad {
  fk_soc: number;
  cuenta: string;
  fk_centro_costos: number | null;
  valor: Decimal;
  pagado: Decimal;
  pendiente: Decimal;
}

export interface EntidadMes {
  fk_soc: number;
  nombre: string;
  nit: string;
  tipo: string;
  tipo_label: string;
  causado: Decimal;
  pagado: Decimal;
  pendiente: Decimal;
  lineas: LineaEntidad[];
}

const clave = (soc: number, cuenta: string, cc: number | null) =>
  `${soc}|${cuenta}|${cc !== null && cc > 0 ? cc : 0}`;

/**
 * Cuentas por pagar de las entidades y su tipo (cuentasEntidades): si una cuenta la usan entidades
 * de varios tipos queda null y el tipo sale del tercero. Las de cesantías se quitan.
 */
export function cuentasEntidades(
  ss: ReadonlyArray<{ code: string; cuenta: string }>,
  libranzas: readonly string[],
  cesantias: readonly string[],
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const poner = (c: string, tipo: string) =>
    out.set(c, !out.has(c) || out.get(c) === tipo ? tipo : null);
  for (const f of ss) poner(f.cuenta, f.code);
  for (const c of libranzas) poner(c, 'LIBRANZA');
  for (const c of cesantias) out.delete(c);
  return out;
}

/** Entidades del mes con lo causado, pagado y pendiente, y sus líneas (entidadesMes). */
export function entidadesMes(entrada: {
  cuentas: ReadonlyMap<string, string | null>;
  tiposPorTercero: ReadonlyMap<number, string>;
  causado: readonly LineaCausada[];
  pagado: readonly LineaPagada[];
  terceros: ReadonlyMap<number, { nombre: string; nit: string }>;
}): EntidadMes[] {
  const pagado = new Map<string, Decimal>();
  for (const p of entrada.pagado) {
    const k = clave(p.fkSoc, p.cuenta, p.centroCostos);
    pagado.set(k, CENTAVOS((pagado.get(k) ?? CERO).sumar(p.valor)));
  }
  const porSoc = new Map<number, LineaEntidad[]>();
  const agregar = (soc: number, l: LineaEntidad) =>
    porSoc.set(soc, [...(porSoc.get(soc) ?? []), l]);
  const usadas = new Set<string>();
  for (const l of entrada.causado) {
    const valor = CENTAVOS(l.valor);
    // round($valor, 2) y |valor| < 0.005: la línea quedó en cero
    if (UMBRAL.mayorQue(valor.absoluto())) continue;
    const k = clave(l.fkSoc, l.cuenta, l.centroCostos);
    usadas.add(k);
    const pag = pagado.get(k) ?? CERO;
    agregar(l.fkSoc, {
      fk_soc: l.fkSoc,
      cuenta: l.cuenta,
      fk_centro_costos: l.centroCostos !== null && l.centroCostos > 0 ? l.centroCostos : null,
      valor,
      pagado: pag,
      pendiente: CENTAVOS(valor.restar(pag)),
    });
  }
  // Pagos de líneas que ya no están causadas (p. ej. se revirtió la nómina): se muestran para que
  // se vea el saldo a favor y se pueda anular el egreso
  for (const [k, pag] of pagado) {
    if (usadas.has(k)) continue;
    const [soc, cuenta, cc] = k.split('|');
    const s = Number(soc);
    agregar(s, {
      fk_soc: s,
      cuenta: cuenta ?? '',
      fk_centro_costos: Number(cc) || null,
      valor: CERO,
      pagado: pag,
      pendiente: CERO.restar(pag),
    });
  }
  const out: EntidadMes[] = [];
  for (const [soc, lineas] of porSoc) {
    let tipo: string | null = null;
    for (const l of lineas) {
      const t = entrada.cuentas.get(l.cuenta);
      if (t) {
        tipo = t;
        break;
      }
    }
    tipo = tipo ?? entrada.tiposPorTercero.get(soc) ?? 'OTRO';
    const causado = CENTAVOS(lineas.reduce((a, l) => a.sumar(l.valor), CERO));
    const pag = CENTAVOS(lineas.reduce((a, l) => a.sumar(l.pagado), CERO));
    const t = entrada.terceros.get(soc);
    out.push({
      fk_soc: soc,
      nombre: t?.nombre ?? `Tercero ${soc}`,
      nit: t?.nit ?? '',
      tipo,
      tipo_label: TIPOS_ENTIDAD[tipo] ?? tipo,
      causado,
      pagado: pag,
      pendiente: CENTAVOS(causado.restar(pag)),
      lineas,
    });
  }
  const orden = (t: string) => {
    const i = ORDEN_TIPOS.indexOf(t);
    return i < 0 ? 99 : i;
  };
  return out.sort((a, b) => orden(a.tipo) - orden(b.tipo) || compararTexto(a.nombre, b.nombre));
}

/** `<=>` de PHP 8 entre textos (byte a byte). */
const compararTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const pendientePositivo = (e: EntidadMes) => (e.pendiente.mayorQue(UMBRAL) ? 1 : 0);

/** Resumen del mes para el ícono del listado (resumenMes). */
export function resumenMes(ents: readonly EntidadMes[]): {
  causado: Decimal;
  pagado: Decimal;
  pendiente: Decimal;
  entidades: number;
  pendientes: number;
} {
  const suma = (f: (e: EntidadMes) => Decimal) =>
    CENTAVOS(ents.reduce((a, e) => a.sumar(f(e)), CERO));
  return {
    causado: suma((e) => e.causado),
    pagado: suma((e) => e.pagado),
    pendiente: suma((e) => (e.pendiente.mayorQue(CERO) ? e.pendiente : CERO)),
    entidades: ents.length,
    pendientes: ents.filter((e) => pendientePositivo(e) === 1).length,
  };
}

export interface EntidadPorPagar {
  fk_soc: number;
  nombre: string;
  nit: string;
  tipo: string;
  tipo_label: string;
  causado: Decimal;
  pagado: Decimal;
  pendiente: Decimal;
  meses_pendientes: number;
  meses: Array<{
    anio: number;
    mes: number;
    mes_label: string;
    causado: Decimal;
    pagado: Decimal;
    pendiente: Decimal;
  }>;
}

/** Consolidado por entidad de todos los meses (porPagar): primero las que deben. */
export function porPagar(
  meses: ReadonlyArray<{ anio: number; mes: number; entidades: readonly EntidadMes[] }>,
): EntidadPorPagar[] {
  const porSoc = new Map<number, EntidadPorPagar>();
  for (const { anio, mes, entidades } of meses) {
    for (const e of entidades) {
      let acc = porSoc.get(e.fk_soc);
      if (!acc) {
        acc = {
          fk_soc: e.fk_soc,
          nombre: e.nombre,
          nit: e.nit,
          tipo: e.tipo,
          tipo_label: e.tipo_label,
          causado: CERO,
          pagado: CERO,
          pendiente: CERO,
          meses_pendientes: 0,
          meses: [],
        };
        porSoc.set(e.fk_soc, acc);
      }
      acc.causado = acc.causado.sumar(e.causado);
      acc.pagado = acc.pagado.sumar(e.pagado);
      acc.pendiente = acc.pendiente.sumar(e.pendiente);
      if (e.pendiente.absoluto().mayorQue(UMBRAL)) acc.meses_pendientes++;
      acc.meses.push({
        anio,
        mes,
        mes_label: etiquetaMes(anio, mes),
        causado: e.causado,
        pagado: e.pagado,
        pendiente: e.pendiente,
      });
    }
  }
  const out = [...porSoc.values()].map((e) => ({
    ...e,
    causado: CENTAVOS(e.causado),
    pagado: CENTAVOS(e.pagado),
    pendiente: CENTAVOS(e.pendiente),
  }));
  const orden = (t: string) => {
    const i = ORDEN_TIPOS.indexOf(t);
    return i < 0 ? 99 : i;
  };
  const debe = (e: EntidadPorPagar) => (e.pendiente.mayorQue(UMBRAL) ? 1 : 0);
  return out.sort(
    (a, b) =>
      debe(b) - debe(a) || orden(a.tipo) - orden(b.tipo) || compararTexto(a.nombre, b.nombre),
  );
}

/** Entidad a texto para la respuesta (dinero como texto decimal). */
export function entidadTexto(e: EntidadMes): Record<string, unknown> {
  return {
    fk_soc: e.fk_soc,
    nombre: e.nombre,
    nit: e.nit,
    tipo: e.tipo,
    tipo_label: e.tipo_label,
    causado: e.causado.toString(),
    pagado: e.pagado.toString(),
    pendiente: e.pendiente.toString(),
    lineas: e.lineas.map((l) => ({
      fk_soc: l.fk_soc,
      cuenta: l.cuenta,
      fk_centro_costos: l.fk_centro_costos,
      valor: l.valor.toString(),
      pagado: l.pagado.toString(),
      pendiente: l.pendiente.toString(),
    })),
  };
}

/** Línea con lo que le toca pagar del abono. */
export interface LineaAPagar extends LineaEntidad {
  pagar: Decimal;
}

/**
 * repartir: reparte un valor entre las líneas pendientes en proporción a lo pendiente de cada una
 * (redondeado al peso; la última se lleva la diferencia del redondeo). Con el valor completo, cada
 * línea paga su pendiente exacto. Quita las líneas que quedan en cero.
 */
export function repartir(lineas: readonly LineaEntidad[], valor: Decimal): LineaAPagar[] {
  const conSaldo = lineas.filter((l) => l.pendiente.mayorQue(UMBRAL));
  const total = CENTAVOS(conSaldo.reduce((s, l) => s.sumar(l.pendiente), CERO));
  if (conSaldo.length === 0 || !total.mayorQue(CERO)) return [];
  // abs(valor - total) < 0.005: el valor completo.
  if (UMBRAL.mayorQue(valor.restar(total).absoluto())) {
    return conSaldo.map((l) => ({ ...l, pagar: l.pendiente }));
  }
  let acum = CERO;
  const out = conSaldo.map((l, i) => {
    const pagar =
      i === conSaldo.length - 1
        ? CENTAVOS(valor.restar(acum))
        : valor.multiplicar(l.pendiente).dividir(total).redondear(0);
    acum = acum.sumar(pagar);
    return { ...l, pagar };
  });
  return out.filter((l) => l.pagar.mayorQue(UMBRAL));
}

/**
 * price() de Dolibarr en es_CO con la configuración de mercaboy (MAIN_MAX_DECIMALS_UNIT y _TOT en 2):
 * miles con punto y siempre dos decimales con coma.
 */
export function precioDolibarr(v: Decimal): string {
  const d = v.redondear(2);
  const negativo = CERO.mayorQue(d);
  const [ent = '0', dec = ''] = d.absoluto().toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${miles},${dec.padEnd(2, '0')}`;
}

// ─── Ajuste al peso, mayor valor pagado y cierre de diferencias (Dolibarr e8e951d) ─────────────

/** Qué es cada fila de llx_nomina_provisiones_pagos (columna concepto; NULL = PAGO). */
export const CONCEPTOS_PAGO: Record<string, string> = {
  PAGO: 'Pago',
  CORRECCION: 'Corrección de un mes anterior',
  AJUSTE_PESO: 'Ajuste al peso',
  MORA: 'Intereses de mora',
  MAYOR_VALOR: 'Mayor valor de aportes',
  CIERRE: 'Cierre de diferencia',
};

/** Conceptos que se imputan a la cuenta por pagar: cuentan como pagado del mes. */
export const CONCEPTOS_PAGADO = ['PAGO', 'CORRECCION', 'CIERRE'] as const;

/** Constante con la cuenta contable (la última usada) de cada concepto de ajuste. */
export const CONSTANTES_CUENTA: Record<string, string> = {
  AJUSTE_PESO: 'NOMINA_PAGO_ENT_CTA_AJUSTE_PESO',
  MORA: 'NOMINA_PAGO_ENT_CTA_MORA',
  MAYOR_VALOR: 'NOMINA_PAGO_ENT_CTA_MAYOR_VALOR',
  CIERRE: 'NOMINA_PAGO_ENT_CTA_RECUPERACION',
};

export const CONSTANTE_MARGEN = 'NOMINA_PAGO_ENT_MARGEN_AJUSTE';

const MARGEN_DEFECTO = Decimal.desdeTexto('1000');

/**
 * margenAjuste: margen del ajuste al peso por entidad. Vacío = $1.000; si no, `(float)` del texto
 * (coma decimal aceptada) y nunca negativo.
 */
export function margenAjuste(v: string | undefined): Decimal {
  const t = (v ?? '').trim();
  if (t === '') return MARGEN_DEFECTO;
  const m = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)/.exec(t.replace(',', '.'));
  const d = m ? Decimal.desdeTexto(m[0].trim().replace(/^\+/, '').replace(/\.$/, '')) : CERO;
  return d.mayorQue(CERO) ? d : CERO;
}

/** pesos: "$ 1.234" (con dos decimales solo si los tiene). */
export function pesos(v: Decimal): string {
  const conDecimales = v.restar(v.redondear(0)).absoluto().mayorQue(UMBRAL);
  const d = v.redondear(conDecimales ? 2 : 0);
  const negativo = CERO.mayorQue(d);
  const [ent = '0', dec = ''] = d.absoluto().toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${negativo ? '-' : ''}${miles}${conDecimales ? `,${dec.padEnd(2, '0')}` : ''}`;
}

/** Lo pendiente positivo de la entidad (suma de max(0, pendiente) de sus líneas). */
export function saldoPendiente(e: { lineas: readonly LineaEntidad[] }): Decimal {
  return CENTAVOS(
    e.lineas.reduce((s, l) => s.sumar(l.pendiente.mayorQue(CERO) ? l.pendiente : CERO), CERO),
  );
}

/** Centro de costo de la línea con más valor (las líneas de ajuste no tienen uno propio). */
export function ccPrincipal(
  lineas: ReadonlyArray<{ fk_centro_costos: number | null; pagar?: Decimal; pendiente: Decimal }>,
): number | null {
  let cc: number | null = null;
  let max: Decimal | null = null;
  for (const l of lineas) {
    const v = l.pagar ?? l.pendiente;
    if (max === null || v.mayorQue(max)) {
      max = v;
      cc = l.fk_centro_costos ?? null;
    }
  }
  return cc;
}

/** Fila a registrar en llx_nomina_provisiones_pagos (y línea del egreso). */
export interface FilaPagoEntidad {
  anio: number;
  mes: number;
  cuenta: string;
  fk_centro_costos: number | null;
  valor: Decimal;
  concepto: string;
}

export interface DesglosePago {
  concepto: string;
  concepto_label: string;
  cuenta: string;
  mes_label: string;
  valor: Decimal;
}

/** Cuenta resuelta de un concepto de ajuste: la válida ('' si falta) y el mensaje si falta. */
export interface CuentaConcepto {
  cuenta: string;
  msgFalta: string;
}

export type ArmadoPago =
  | { status: 0; msg: string; falta_cuenta?: string }
  | {
      status: 2;
      msg: string;
      requiere_concepto: 1;
      valor: Decimal;
      pendiente: Decimal;
      excedente: Decimal;
      margen: Decimal;
    }
  | {
      status: 1;
      valor: Decimal;
      pendiente: Decimal;
      excedente: Decimal;
      queda_pendiente: Decimal;
      filas: FilaPagoEntidad[];
      lineasEgreso: Array<{
        cuenta: string;
        detalle: string;
        descripcion: string;
        debito: Decimal;
        fk_centro_costos: number | null;
      }>;
      desglose: DesglosePago[];
      /** Cuentas de ajuste usadas: quedan sugeridas (su constante) para el próximo pago. */
      cuentas_usadas: Record<string, string>;
    };

const ucfirst = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/**
 * armarPago (ProvisionesPagosEntidades::armarPago): arma el pago a una entidad sin guardar nada:
 * qué se imputa a cada mes y cuenta, y las líneas del egreso. Con un valor mayor que lo pendiente
 * aplica el ajuste al peso (hasta el margen) o el concepto elegido para el excedente: intereses de
 * mora o mayor valor de aportes (a su cuenta de gasto) o corrección de otro mes con saldo pendiente
 * (a su cuenta por pagar; lo que sobre, hasta el margen, al ajuste al peso).
 *
 * `cuentas` trae la cuenta ya resuelta de cada concepto de ajuste (la elegida o la última usada,
 * '' si no existe en el plan de cuentas); `correccion`, la entidad en el mes de la corrección
 * pedida (null si no tiene nada en ese mes).
 */
export function armarPago(e: {
  ent: EntidadMes | null;
  anio: number;
  mes: number;
  /** null = todo lo pendiente. */
  valor: Decimal | null;
  concepto: string;
  mesCorreccion: string;
  margen: Decimal;
  /** La tabla tiene las columnas de ajustes (concepto, fk_nota). */
  conAjustes: boolean;
  cuentas: Readonly<Record<string, CuentaConcepto>>;
  correccion: EntidadMes | null;
}): ArmadoPago {
  const ent = e.ent;
  if (!ent) return { status: 0, msg: 'Esta entidad no tiene valores causados en el mes.' };
  const pendiente = saldoPendiente(ent);
  if (!pendiente.mayorQue(UMBRAL)) {
    return { status: 0, msg: 'Esta entidad no tiene saldo pendiente en el mes.' };
  }
  const valor = e.valor === null ? pendiente : CENTAVOS(e.valor);
  if (!valor.mayorQue(CERO)) return { status: 0, msg: 'El valor a pagar debe ser mayor que cero.' };

  const nombreMesPago = `${nombreMes(e.mes)} ${e.anio}`;
  const filas: FilaPagoEntidad[] = [];
  const agregar = (
    anio: number,
    mes: number,
    cuenta: string,
    cc: number | null,
    v: Decimal,
    concepto: string,
  ) => {
    if (v.mayorQue(UMBRAL)) {
      filas.push({ anio, mes, cuenta, fk_centro_costos: cc || null, valor: CENTAVOS(v), concepto });
    }
  };
  const excedente = CENTAVOS(valor.restar(pendiente));
  const base = repartir(ent.lineas, pendiente.mayorQue(valor) ? valor : pendiente);
  for (const l of base) agregar(e.anio, e.mes, l.cuenta, l.fk_centro_costos, l.pagar, 'PAGO');
  const ccAjuste = ccPrincipal(base);
  const usadas: Record<string, string> = {};
  const cuenta = (c: string) => {
    const cta = e.cuentas[c]?.cuenta ?? '';
    if (cta !== '') usadas[c] = cta;
    return cta;
  };
  const falta = (c: string) => e.cuentas[c]?.msgFalta ?? '';
  const margenMas = e.margen.sumar(UMBRAL);

  if (excedente.mayorQue(UMBRAL)) {
    if (!e.conAjustes) {
      return {
        status: 0,
        msg: `El valor a pagar (${pesos(valor)}) supera lo pendiente con ${ent.nombre} (${pesos(pendiente)}). Para registrar pagos por encima de lo pendiente falta reinicializar el módulo de Nómina.`,
      };
    }
    let concepto = e.concepto.toUpperCase();
    if (concepto === '' && !excedente.mayorQue(margenMas)) concepto = 'AJUSTE_PESO';
    if (concepto === '') {
      return {
        status: 2,
        requiere_concepto: 1,
        valor,
        pendiente,
        excedente,
        margen: e.margen,
        msg: `El valor a pagar a ${ent.nombre} supera lo pendiente en ${pesos(excedente)}, más que el margen de ajuste al peso (${pesos(e.margen)}). Indica a qué corresponde ese excedente.`,
      };
    }
    if (concepto === 'AJUSTE_PESO') {
      if (excedente.mayorQue(margenMas)) {
        return {
          status: 0,
          msg: `El excedente (${pesos(excedente)}) supera el margen de ajuste al peso (${pesos(e.margen)}). Elige otro concepto.`,
        };
      }
      const cta = cuenta('AJUSTE_PESO');
      if (cta === '') {
        return {
          status: 0,
          falta_cuenta: 'AJUSTE_PESO',
          msg: `El valor supera lo pendiente en ${pesos(excedente)} (ajuste al peso). ${falta('AJUSTE_PESO')}`,
        };
      }
      agregar(e.anio, e.mes, cta, ccAjuste, excedente, 'AJUSTE_PESO');
    } else if (concepto === 'MORA' || concepto === 'MAYOR_VALOR') {
      const cta = cuenta(concepto);
      if (cta === '') return { status: 0, falta_cuenta: concepto, msg: falta(concepto) };
      agregar(e.anio, e.mes, cta, ccAjuste, excedente, concepto);
    } else if (concepto === 'CORRECCION') {
      const mm = /^(\d{4})-(\d{2})$/.exec(e.mesCorreccion);
      if (!mm) return { status: 0, msg: 'Elige el mes al que corresponde la corrección.' };
      const y2 = Number(mm[1]);
      const m2 = Number(mm[2]);
      if (y2 === e.anio && m2 === e.mes) {
        return {
          status: 0,
          msg: 'La corrección debe ser de un mes distinto al que se está pagando.',
        };
      }
      const ent2 = e.correccion;
      const pend2 = ent2 ? saldoPendiente(ent2) : CERO;
      const mes2 = `${nombreMes(m2)} ${y2}`;
      if (!ent2 || !pend2.mayorQue(UMBRAL)) {
        return { status: 0, msg: `${ent.nombre} no tiene saldo pendiente en ${mes2}.` };
      }
      const imputar = excedente.mayorQue(pend2) ? pend2 : excedente;
      for (const l of repartir(ent2.lineas, imputar)) {
        agregar(y2, m2, l.cuenta, l.fk_centro_costos, l.pagar, 'CORRECCION');
      }
      const resto = CENTAVOS(excedente.restar(imputar));
      if (resto.mayorQue(UMBRAL)) {
        const enMargen = !resto.mayorQue(margenMas);
        const cta = enMargen ? cuenta('AJUSTE_PESO') : '';
        if (!enMargen || cta === '') {
          return {
            status: 0,
            msg: `El excedente (${pesos(excedente)}) supera lo pendiente de ${mes2} (${pesos(pend2)}) en ${pesos(resto)}. Ajusta el valor o elige otro concepto.${enMargen ? ` ${falta('AJUSTE_PESO')}` : ''}`,
          };
        }
        agregar(e.anio, e.mes, cta, ccAjuste, resto, 'AJUSTE_PESO');
      }
    } else {
      return { status: 0, msg: 'Concepto del excedente no válido.' };
    }
  }

  // Líneas del egreso y desglose para la pantalla
  const lineasEgreso: Array<{
    cuenta: string;
    detalle: string;
    descripcion: string;
    debito: Decimal;
    fk_centro_costos: number | null;
  }> = [];
  const desglose = new Map<string, DesglosePago>();
  for (const f of filas) {
    const mesF = `${nombreMes(f.mes)} ${f.anio}`;
    const detalle =
      f.concepto === 'PAGO'
        ? `${ent.tipo_label} por pagar - ${mesF}`
        : f.concepto === 'CORRECCION'
          ? `${ent.tipo_label} por pagar - ${mesF} (corrección pagada en ${nombreMesPago})`
          : `${CONCEPTOS_PAGO[f.concepto] ?? f.concepto} - pago ${ent.tipo_label} ${nombreMesPago}`;
    lineasEgreso.push({
      cuenta: f.cuenta,
      detalle,
      descripcion: `Pago ${ent.tipo_label} - ${nombreMesPago}`,
      debito: f.valor,
      fk_centro_costos: f.fk_centro_costos,
    });
    const k = `${f.concepto}|${f.cuenta}|${f.anio}-${f.mes}`;
    const d = desglose.get(k) ?? {
      concepto: f.concepto,
      concepto_label: CONCEPTOS_PAGO[f.concepto] ?? f.concepto,
      cuenta: f.cuenta,
      mes_label: ucfirst(mesF),
      valor: CERO,
    };
    d.valor = CENTAVOS(d.valor.sumar(f.valor));
    desglose.set(k, d);
  }
  const queda = CENTAVOS(pendiente.restar(valor));
  return {
    status: 1,
    valor,
    pendiente,
    excedente: excedente.mayorQue(CERO) ? excedente : CERO,
    queda_pendiente: queda.mayorQue(CERO) ? queda : CERO,
    filas,
    lineasEgreso,
    desglose: [...desglose.values()],
    cuentas_usadas: usadas,
  };
}

/** Desglose a texto para la respuesta. */
export const desgloseTexto = (d: readonly DesglosePago[]) =>
  d.map((x) => ({ ...x, valor: x.valor.toString() }));

/**
 * Detalle de un documento del mes en la grilla de pagos (pagosMes): los ajustes (lo que no es pago
 * normal) "Ajuste al peso $ 300 · …" y la observación del cierre.
 */
export function detalleDocumento(conceptos: string, observacion: string | null): string {
  const porConcepto = new Map<string, Decimal>();
  for (const par of conceptos.split('|').filter((p) => p !== '')) {
    const [c = '', v = '0'] = par.split(':');
    porConcepto.set(c, (porConcepto.get(c) ?? CERO).sumar(Decimal.desdeValorPhp(v)));
  }
  const detalle: string[] = [];
  for (const [c, v] of porConcepto) {
    if (c !== 'PAGO') detalle.push(`${CONCEPTOS_PAGO[c] ?? c} ${pesos(v)}`);
  }
  if (observacion) detalle.push(observacion);
  return detalle.join(' · ');
}

export type TratamientoPila =
  'exacto' | 'ajuste' | 'concepto' | 'menor' | 'sin_pendiente' | 'sin_pila';

/**
 * Cómo se registra el pago "según PILA" de una entidad (propuestaPila): a pagar = planilla − lo
 * ya pagado del mes; la diferencia contra lo causado es el ajuste (hasta el margen) o pide concepto.
 */
export function tratamientoPila(e: {
  pila: Decimal;
  causado: Decimal;
  pagado: Decimal;
  pendiente: Decimal;
  margen: Decimal;
}): { tratamiento: TratamientoPila; a_pagar: Decimal; diferencia: Decimal } {
  const pila = CENTAVOS(e.pila);
  const aPagarBruto = CENTAVOS(pila.restar(e.pagado));
  const aPagar = aPagarBruto.mayorQue(CERO) ? aPagarBruto : CERO;
  const dif = CENTAVOS(pila.restar(e.causado));
  let t: TratamientoPila;
  if (!e.pendiente.mayorQue(UMBRAL)) t = 'sin_pendiente';
  else if (!pila.mayorQue(UMBRAL)) t = 'sin_pila';
  else if (UMBRAL.mayorQue(dif.absoluto())) t = 'exacto';
  else if (CERO.mayorQue(dif)) t = 'menor';
  else if (!dif.mayorQue(e.margen.sumar(UMBRAL))) t = 'ajuste';
  else t = 'concepto';
  return {
    tratamiento: t,
    a_pagar: t === 'sin_pendiente' || t === 'sin_pila' ? CERO : aPagar,
    diferencia: dif,
  };
}
