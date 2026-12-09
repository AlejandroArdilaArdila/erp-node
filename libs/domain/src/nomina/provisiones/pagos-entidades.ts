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
