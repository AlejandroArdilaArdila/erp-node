import { Decimal } from '@erp/shared';

/**
 * Asiento contable de una liquidación de nómina (NominaContable::procesar de
 * custom/nomina/services/NominaContable.service.php): primero valida la configuración contable de
 * cada empleado (rol, conceptos, entidades de seguridad social y sus terceros, cuentas de
 * incapacidad, deducciones y bonos con cuenta propia, vacaciones pagadas por anticipado) y, si todo
 * está bien, arma los débitos y créditos de cada empleado. Función pura: los datos y los saldos de
 * provisión los trae el servicio.
 */

/**
 * Devengos de llx_devengos_nomina que suman al total devengado (calcTotalEarned de nomina2.js).
 * Cada uno va al gasto con la cuenta débito de su concepto por rol; sin ella el asiento quedaría
 * descuadrado por ese valor. columna → [código del concepto, etiqueta] (DEVENGOS_CONCEPTO).
 */
export const DEVENGOS_CONCEPTO = {
  auxilios_s: ['auxilios_salariales', 'Auxilios salariales'],
  auxilios_ns: ['auxilios_no_salariales', 'Auxilios no salariales'],
  dotacion: ['dotacion', 'Dotación'],
  apoyo_sostenimiento: ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  teletrabajo: ['teletrabajo', 'Auxilio de teletrabajo'],
  bonificacion: ['bonificaciones', 'Bonificaciones'],
  indemnizacion: ['indemnizaciones', 'Indemnizaciones'],
  reintegro: ['reintegros', 'Reintegros'],
  viaticos: ['viaticos_salariales', 'Viáticos salariales'],
  viaticos_ns: ['viaticos_no_salariales', 'Viáticos no salariales'],
  anticipos: ['anticipos_nomina', 'Anticipos de nómina'],
} as const satisfies Record<string, readonly [string, string]>;
export type ColumnaDevengo = keyof typeof DEVENGOS_CONCEPTO;
export const COLUMNAS_DEVENGO = Object.keys(DEVENGOS_CONCEPTO) as ColumnaDevengo[];

/** Cuentas de un concepto de nómina para un rol (c_nomina_config_contable). */
export interface ConceptoRol {
  debito: string | null;
  credito: string | null;
  debito100: string | null;
  credito100: string | null;
  label: string;
  /** D, C o DC. */
  tipo: string;
}

/** Cuentas de una entidad de seguridad social para un rol (c_nomina_config_contable_ss). */
export interface CuentasEntidad {
  debito: string | null;
  credito: string | null;
}

export interface EntidadEmpleado {
  /** Id de la entidad en c_nomina_configuracion_seguridad_social (lo que tiene el empleado). */
  idConfig: number | null;
  /** Tercero relacionado a la entidad (llx_societe). */
  idTercero: number | null;
  nombre: string | null;
  code: string | null;
}

export interface LineaConCuenta {
  label: string;
  cuenta: string;
  valor: Decimal;
}

export interface LibranzaPagada {
  label: string;
  idTercero: number | null;
  valor: Decimal;
}

/** Provisiones de la fila (provisionFila). */
export interface ProvisionesFila {
  cesantias: Decimal;
  intereses: Decimal;
  prima: Decimal;
  vacaciones: Decimal;
  pensionPatronal: Decimal;
  caja: Decimal;
}

export interface FilaContable {
  idUsuario: number;
  nombre: string;
  /** ref de la fila del empleado (LIQ…): es el doc_ref de sus movimientos. */
  ref: string;
  idRol: number | null;
  idCentroCosto: number | null;
  pensionado: boolean;
  eps: EntidadEmpleado;
  arl: EntidadEmpleado;
  afp: EntidadEmpleado;
  caja: EntidadEmpleado;
  cesantias: EntidadEmpleado;
  /** Columnas de llx_nomina_liquidador (y deducciones_nomina) como Decimal. */
  salarioDevengado: Decimal;
  horasExtras: Decimal;
  auxilioTransporte: Decimal;
  bono: Decimal;
  bonoOcasional: Decimal;
  incapacidadEps: Decimal;
  incapacidadArl: Decimal;
  incapacidad100: Decimal;
  /** Días 1-2 de la incapacidad común a cargo de la empresa (sueldo_incapacidad_empresa). */
  incapacidadEmpresa: Decimal;
  /** Devengos de llx_devengos_nomina (la última fila de la liquidación), por columna. */
  devengos: Partial<Record<ColumnaDevengo, Decimal>>;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  retencionIca: Decimal;
  totalDeducido: Decimal;
  totalNeto: Decimal;
  aporteArl: Decimal;
  anticipos: Decimal;
  sancionPublica: Decimal;
  sancionPrivada: Decimal;
  valorVacacionesPeriodo: Decimal;
  valorLicenciaPeriodo: Decimal;
  valorPrimaPeriodo: Decimal;
  interesesCesantias: Decimal;
  provisiones: ProvisionesFila;
  deduccionesConCuenta: LineaConCuenta[];
  libranzas: LibranzaPagada[];
  bonosConCuenta: LineaConCuenta[];
  /** Vacaciones de esta fila ya pagadas por anticipado (cruceConAnticipo). */
  vacacionesDobles: string[];
  /** Saldos de provisión del empleado (créditos − débitos, al peso), si aplican. */
  saldoPrima: number;
  saldoVacaciones: number;
  saldoIntereses: number;
}

export interface DatosAsientoNomina {
  roles: Map<number, string>;
  conceptos: Map<number, Map<string, ConceptoRol>>;
  entidades: Map<number, Map<number, CuentasEntidad>>;
  /** Plan de cuentas: código → nombre. */
  cuentas: Map<string, string>;
  filas: FilaContable[];
}

export interface ErrorAsiento {
  id_empleado: number;
  empleado: string;
  tipo: string;
  entidad: string;
  detalle: string;
  solucion: string;
  tab_config?: number;
}

export interface MovimientoNomina {
  idUsuario: number;
  ref: string;
  idCentroCosto: number | null;
  cuenta: string;
  nombreCuenta: string;
  valor: Decimal;
  naturaleza: 'D' | 'C';
  label: string;
  /** Tercero del movimiento (entidad); null = el empleado. */
  idTercero: number | null;
}

export type ResultadoAsiento =
  { ok: false; errores: ErrorAsiento[] } | { ok: true; movimientos: MovimientoNomina[] };

const CERO = Decimal.CERO;
const UNO = Decimal.desdeTexto('1');
const D = (t: string) => Decimal.desdeTexto(t);
const max0 = (d: Decimal) => (CERO.mayorQue(d) ? CERO : d);
const positivo = (d: Decimal) => d.mayorQue(CERO);
/** `(int)` de PHP sobre un decimal: trunca hacia cero. */
const truncar = (d: Decimal) => D(d.toString().split('.')[0] || '0');
/** number_format($v, 0, ',', '.') */
const pesos = (d: Decimal) => {
  const n = d.redondear(0).toString().replace('-', '');
  return (CERO.mayorQue(d) ? '-' : '') + n.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};
const vacio = (c: string | null | undefined) => c === null || c === undefined || c === '';

export const LABEL_ARL_POR_PAGAR = 'ARL por pagar: ';
export const LABEL_PENSION_POR_PAGAR = 'Pensión Pat. por pagar: ';
export const LABEL_CAJA_POR_PAGAR = 'Caja por pagar: ';

const CONCEPTOS_A_VALIDAR: Array<[string, string]> = [
  ['sueldo', 'Sueldos'],
  ['horas_extras', 'Horas Extras'],
  ['auxilio_transporte', 'Auxilio de Transporte'],
  ['bonificaciones', 'Bonificaciones'],
  ['cesantias', 'Cesantías'],
  ['intereses_cesantias', 'Intereses sobre Cesantías'],
  ['prima', 'Prima de Servicios'],
  ['vacaciones', 'Vacaciones'],
  ['retencion', 'Retención en la Fuente'],
  ['otras_deducciones', 'Otras Deducciones'],
  ['salarios_por_pagar', 'Salarios por Pagar'],
  ['libranzas', 'Libranzas'],
  ['vacaciones_consolidadas', 'Vacaciones Consolidadas'],
  ['licencias_remuneradas', 'Licencias Remuneradas'],
];
const ETIQUETA_CONCEPTO = new Map(CONCEPTOS_A_VALIDAR);

/** calcOtrasDed: lo deducido que no es salud, pensión, fondo, retención ni ICA, más anticipos y sanciones. */
export function otrasDeducciones(f: FilaContable): Decimal {
  return max0(
    truncar(f.totalDeducido)
      .restar(truncar(f.salud))
      .restar(truncar(f.pension))
      .restar(truncar(f.fondoSolidaridad))
      .restar(truncar(f.retencion))
      .restar(truncar(f.retencionIca)),
  )
    .sumar(f.anticipos)
    .sumar(f.sancionPublica)
    .sumar(f.sancionPrivada);
}

/** Validación de la configuración de un empleado (primer recorrido de procesar). */
function validarFila(f: FilaContable, d: DatosAsientoNomina, errores: ErrorAsiento[]): boolean {
  const base = { id_empleado: f.idUsuario, empleado: f.nombre };
  if (f.idRol === null || f.idRol === 0) {
    errores.push({
      ...base,
      tipo: 'Rol',
      entidad: 'Sin rol asignado',
      detalle:
        'Este empleado no tiene un rol de nómina asignado. Por favor asígnele un rol en su perfil.',
      solucion: 'asignar_rol',
    });
    return false;
  }
  const nombreRol = d.roles.get(f.idRol) ?? 'Desconocido';
  const mapeoRol = d.conceptos.get(f.idRol);
  if (!mapeoRol) {
    errores.push({
      ...base,
      tipo: 'Configuración Conceptos',
      entidad: nombreRol,
      detalle: `El rol '${nombreRol}' no tiene ningún concepto de nómina configurado.`,
      solucion: 'configurar_conceptos_rol',
      tab_config: 4,
    });
    return false;
  }
  const ssRol = d.entidades.get(f.idRol);
  if (!ssRol) {
    errores.push({
      ...base,
      tipo: 'Configuración Seg. Social',
      entidad: nombreRol,
      detalle: `El rol '${nombreRol}' no tiene configuradas las cuentas para entidades de seguridad social.`,
      solucion: 'configurar_ss_rol',
      tab_config: 3,
    });
    return false;
  }
  const entidades: Array<[string, EntidadEmpleado, string]> = [
    ['EPS', f.eps, 'EPS (Salud)'],
    ['ARL', f.arl, 'ARL (Riesgos Laborales)'],
    ['AFP', f.afp, 'AFP (Pensión)'],
    ['CAJA', f.caja, 'Caja de Compensación'],
  ];
  for (const [tipo, ent, label] of entidades) {
    if (tipo === 'AFP' && f.pensionado) continue;
    if (!ent.idConfig) {
      errores.push({
        ...base,
        tipo,
        entidad: 'Sin asignar',
        detalle: `Este empleado no tiene asignada una entidad de ${label}.`,
        solucion: 'asignar_entidad_empleado',
      });
      continue;
    }
    if (!ent.idTercero) {
      errores.push({
        ...base,
        tipo,
        entidad: ent.nombre ?? 'Desconocida',
        detalle: `La entidad de ${label} '${ent.nombre ?? ''}' no tiene un tercero relacionado.`,
        solucion: 'relacionar_tercero_entidad',
        tab_config: 2,
      });
    }
    if (!vacio(ent.code) && ent.code !== tipo) {
      errores.push({
        ...base,
        tipo,
        entidad: ent.nombre ?? '',
        detalle: `La entidad '${ent.nombre ?? ''}' está configurada como tipo '${ent.code ?? ''}' pero se esperaba '${tipo}'.`,
        solucion: 'corregir_tipo_entidad',
        tab_config: 2,
      });
    }
  }
  for (const [tipo, ent] of entidades) {
    if (tipo === 'AFP' && f.pensionado) continue;
    if (!ent.idConfig || !ent.idTercero) continue;
    const cfg = ssRol.get(ent.idConfig);
    const nom = ent.nombre ?? '';
    const err = (detalle: string) =>
      errores.push({
        ...base,
        tipo,
        entidad: nom,
        detalle,
        solucion: 'configurar_cuentas_ss_rol',
        tab_config: 3,
      });
    if (!cfg) {
      err(
        `La entidad '${nom}' no tiene cuentas contables configuradas para el rol '${nombreRol}'.`,
      );
    } else if (tipo === 'EPS' && vacio(cfg.credito)) {
      err(`Falta la cuenta CRÉDITO para ${tipo} '${nom}' en el rol '${nombreRol}'.`);
    } else if (tipo !== 'EPS') {
      if (vacio(cfg.debito) && vacio(cfg.credito)) {
        err(`No hay ninguna cuenta configurada para ${tipo} '${nom}' en el rol '${nombreRol}'.`);
      } else if (vacio(cfg.debito)) {
        err(`Falta la cuenta DÉBITO para ${tipo} '${nom}' en el rol '${nombreRol}'.`);
      } else if (vacio(cfg.credito)) {
        err(`Falta la cuenta CRÉDITO para ${tipo} '${nom}' en el rol '${nombreRol}'.`);
      }
    }
  }
  if (!f.cesantias.idConfig) {
    errores.push({
      ...base,
      tipo: 'CESANTIAS',
      entidad: 'Sin asignar',
      detalle: 'Este empleado no tiene asignado un fondo de cesantías.',
      solucion: 'asignar_entidad_empleado',
    });
  } else if (!f.cesantias.idTercero) {
    errores.push({
      ...base,
      tipo: 'CESANTIAS',
      entidad: f.cesantias.nombre ?? 'Desconocida',
      detalle: `El fondo de cesantías '${f.cesantias.nombre ?? ''}' no tiene un tercero relacionado.`,
      solucion: 'relacionar_tercero_entidad',
      tab_config: 2,
    });
  }

  const concepto = (entidad: string, detalle: string) =>
    errores.push({
      ...base,
      tipo: 'Concepto',
      entidad,
      detalle,
      solucion: 'configurar_concepto_rol',
      tab_config: 4,
    });
  const soloDebito: Array<[string, Decimal]> = [
    ['sueldo', f.salarioDevengado],
    ['horas_extras', f.horasExtras],
    ['auxilio_transporte', f.auxilioTransporte],
    ['bonificaciones', f.bonoOcasional.sumar(f.bono)],
  ];
  for (const [c, valor] of soloDebito) {
    const m = mapeoRol.get(c);
    if (positivo(valor) && m && (!['D', 'DC'].includes(m.tipo) || vacio(m.debito))) {
      const e = ETIQUETA_CONCEPTO.get(c) ?? c;
      concepto(
        e,
        `El concepto '${e}' tiene valor pero su tipo no es Débito o no tiene cuenta de Débito.`,
      );
    }
  }
  // Devengos (auxilios, dotación, viáticos...): suman al devengado y al neto, así que sin cuenta de
  // gasto el asiento no cuadra. Solo se exige si el empleado tiene valor.
  for (const col of COLUMNAS_DEVENGO) {
    const valor = f.devengos[col] ?? CERO;
    if (!positivo(valor)) continue;
    const [cod, etiqueta] = DEVENGOS_CONCEPTO[col];
    const m = mapeoRol.get(cod);
    if (!m || !['D', 'DC'].includes(m.tipo) || vacio(m.debito)) {
      const e = m?.label ?? etiqueta;
      concepto(
        e,
        `La liquidación tiene ${e} por $${pesos(valor)} pero el concepto no tiene cuenta de Débito para el rol '${nombreRol}'.`,
      );
    }
  }
  for (const [c, e] of CONCEPTOS_A_VALIDAR) {
    const m = mapeoRol.get(c);
    if (!m) {
      concepto(e, `El concepto '${e}' no está configurado para el rol '${nombreRol}'.`);
      continue;
    }
    if (m.tipo === 'DC' && (vacio(m.debito) || vacio(m.credito))) {
      concepto(e, `El concepto '${e}' (DC) requiere AMBAS cuentas para el rol '${nombreRol}'.`);
    } else if (m.tipo === 'D' && vacio(m.debito)) {
      concepto(e, `El concepto '${e}' (D) requiere cuenta de Débito para el rol '${nombreRol}'.`);
    } else if (m.tipo === 'C' && vacio(m.credito)) {
      concepto(e, `El concepto '${e}' (C) requiere cuenta de Crédito para el rol '${nombreRol}'.`);
    }
  }

  // Incapacidades: débito a la cuenta por cobrar a la entidad (1); crédito al ingreso por
  // recuperación (4) o al gasto de incapacidades (5); al 100 % gasto (5) y por pagar al empleado (2).
  const reglas: Array<
    [string, string, string, keyof ConceptoRol, keyof ConceptoRol, string, string]
  > = [];
  if (positivo(f.incapacidadEps))
    reglas.push(['incapacidad_eps', 'Incapacidad EPS', 'EPS', 'debito', 'credito', '1', '4']);
  if (positivo(f.incapacidadArl))
    reglas.push(['incapacidad_arl', 'Incapacidad ARL', 'ARL', 'debito', 'credito', '1', '4']);
  if (positivo(f.incapacidad100))
    reglas.push([
      'incapacidad_eps',
      'Incapacidad EPS (pagada al 100 % por la empresa)',
      '',
      'debito100',
      'credito100',
      '5',
      '2',
    ]);
  for (const [cod, label, entidad, colD, colC, claseD] of reglas) {
    const m = mapeoRol.get(cod);
    const cd = String(m?.[colD] ?? '').trim();
    const cc = String(m?.[colC] ?? '').trim();
    if (cd === '' || cc === '') {
      concepto(
        label,
        `El concepto '${label}' requiere AMBAS cuentas (débito y crédito) para el rol '${nombreRol}'.`,
      );
      continue;
    }
    if (claseD === '1') {
      // Configuración al revés (débito gasto, crédito cuenta por cobrar): se rechaza y explica.
      if (cd[0] === '5' && cc[0] === '1') {
        concepto(
          label,
          `Las cuentas de '${label}' están al revés: débito ${cd} (gasto) y crédito ${cc} (cuenta por cobrar). En DÉBITO va la cuenta por cobrar a la ${entidad} (clase 1) y en CRÉDITO el gasto de incapacidades (clase 5) o el ingreso por recuperación (clase 4). Rol '${nombreRol}'.`,
        );
        continue;
      }
      if (cd[0] !== '1')
        concepto(
          label,
          `La cuenta de débito de '${label}' (${cd}) debe ser una cuenta por cobrar (clase 1) para que la ${entidad} quede como tercero y el recobro cruce bien. Rol '${nombreRol}'.`,
        );
      if (cc[0] !== '4' && cc[0] !== '5')
        concepto(
          label,
          `La cuenta de crédito de '${label}' (${cc}) debe ser de ingreso por recuperación (clase 4) o de gasto de incapacidades (clase 5). Rol '${nombreRol}'.`,
        );
    } else {
      if (cd[0] !== '5')
        concepto(
          label,
          `La cuenta de débito al 100 % de 'Incapacidad EPS' (${cd}) debe ser una cuenta de gasto (clase 5): esa parte no se cobra a la EPS. Rol '${nombreRol}'.`,
        );
      if (cc[0] !== '2')
        concepto(
          label,
          `La cuenta de crédito al 100 % de 'Incapacidad EPS' (${cc}) debe ser una cuenta por pagar (clase 2) al empleado. Rol '${nombreRol}'.`,
        );
    }
  }

  let sumaDed = CERO;
  for (const dc of f.deduccionesConCuenta) {
    sumaDed = sumaDed.sumar(dc.valor);
    if (!d.cuentas.has(dc.cuenta)) {
      errores.push({
        ...base,
        tipo: 'Deducción',
        entidad: dc.label,
        detalle: `La cuenta contable '${dc.cuenta}' de '${dc.label}' no existe en el plan de cuentas.`,
        solucion: 'configurar_cuenta_deduccion',
      });
    }
  }
  const sumaLib = f.libranzas.reduce((a, l) => a.sumar(l.valor), CERO);
  if (positivo(sumaLib)) {
    const cfg = mapeoRol.get('libranzas');
    if (!cfg || !['C', 'DC'].includes(cfg.tipo) || vacio(cfg.credito)) {
      concepto(
        'Libranzas',
        `El empleado tiene libranzas descontadas ($${pesos(sumaLib)}) pero el concepto 'Libranzas' no tiene cuenta de Crédito para el rol '${nombreRol}'.`,
      );
    }
  }
  if (sumaDed.sumar(sumaLib).mayorQue(otrasDeducciones(f).sumar(UNO))) {
    errores.push({
      ...base,
      tipo: 'Deducción',
      entidad: 'Otras Deducciones',
      detalle: `Las deducciones con cuenta propia y libranzas ($${pesos(sumaDed.sumar(sumaLib))}) superan el total de otras deducciones de la liquidación ($${pesos(otrasDeducciones(f))}). Vuelva a guardar la liquidación.`,
      solucion: 'revisar_liquidacion',
    });
  }
  let sumaBono = CERO;
  for (const bc of f.bonosConCuenta) {
    sumaBono = sumaBono.sumar(bc.valor);
    if (!d.cuentas.has(bc.cuenta)) {
      errores.push({
        ...base,
        tipo: 'Bonificación',
        entidad: bc.label,
        detalle: `La cuenta contable '${bc.cuenta}' de '${bc.label}' no existe en el plan de cuentas.`,
        solucion: 'configurar_cuenta_bono',
      });
    }
  }
  const bonos = f.bonoOcasional.sumar(f.bono);
  if (sumaBono.mayorQue(bonos.sumar(UNO))) {
    errores.push({
      ...base,
      tipo: 'Bonificación',
      entidad: 'Bonificaciones',
      detalle: `Los bonos con cuenta propia ($${pesos(sumaBono)}) superan el total de bonificaciones de la liquidación ($${pesos(bonos)}). Vuelva a guardar la liquidación.`,
      solucion: 'revisar_liquidacion',
    });
  }
  if (f.vacacionesDobles.length) {
    errores.push({
      ...base,
      tipo: 'Vacaciones',
      entidad: f.vacacionesDobles.join(', '),
      detalle: `La liquidación paga vacaciones que ya se pagaron por anticipado (${f.vacacionesDobles.join(', ')}). Vuelva a guardar la liquidación para que no se paguen dos veces.`,
      solucion: 'revisar_liquidacion',
    });
  }
  return true;
}

/** Los movimientos de un empleado (segundo recorrido de procesar): débitos y después créditos. */
function movimientosFila(f: FilaContable, d: DatosAsientoNomina): MovimientoNomina[] {
  const rol = f.idRol as number;
  const mapeo = d.conceptos.get(rol) as Map<string, ConceptoRol>;
  const ss = d.entidades.get(rol) as Map<number, CuentasEntidad>;
  const out: MovimientoNomina[] = [];
  const mov = (
    cuenta: string,
    valor: Decimal,
    naturaleza: 'D' | 'C',
    label: string,
    idTercero: number | null = null,
  ) =>
    out.push({
      idUsuario: f.idUsuario,
      ref: f.ref,
      idCentroCosto: f.idCentroCosto,
      cuenta,
      nombreCuenta: d.cuentas.get(cuenta) ?? 'Sin nombre',
      valor,
      naturaleza,
      label,
      idTercero,
    });
  /** La entidad como tercero solo en cuentas por cobrar (1) o de ingreso (4). */
  const terceroIncapacidad = (cuenta: string, idEntidad: number | null) =>
    ['1', '4'].includes(cuenta.charAt(0)) ? idEntidad : null;
  const ent = (e: EntidadEmpleado) => (e.idConfig ? ss.get(e.idConfig) : undefined);
  const p = f.provisiones;
  const pagoIntereses = truncar(f.interesesCesantias);
  const sumaBono = f.bonosConCuenta.reduce((a, b) => a.sumar(b.valor), CERO);
  const sumaDed = f.deduccionesConCuenta.reduce((a, b) => a.sumar(b.valor), CERO);
  const sumaLib = f.libranzas.reduce((a, b) => a.sumar(b.valor), CERO);

  // Esquema de incapacidades según la cuenta crédito del concepto:
  //  - clase 4 (ingreso por recuperación): el sueldo completo en Sueldos, CxC (entidad) contra el
  //    ingreso (entidad). Igual que siempre.
  //  - clase 5 (gasto de incapacidades): Sueldos sin los días de incapacidad; débito al gasto de
  //    incapacidades por toda la incapacidad (empleado), débito a la CxC por lo que reconoce la
  //    entidad (entidad) y crédito al mismo gasto por ese valor como menor valor (empleado).
  const incEps = mapeo.get('incapacidad_eps');
  const incArl = mapeo.get('incapacidad_arl');
  const esGasto = (c: ConceptoRol | undefined) => (c?.credito ?? '').trim().startsWith('5');
  const epsComoGasto = esGasto(incEps);
  const arlComoGasto = esGasto(incArl);
  let sueldoGasto = f.salarioDevengado;
  if (epsComoGasto) sueldoGasto = sueldoGasto.restar(f.incapacidadEps.sumar(f.incapacidadEmpresa));
  if (arlComoGasto) sueldoGasto = sueldoGasto.restar(f.incapacidadArl);
  sueldoGasto = max0(sueldoGasto);

  // ── Débitos ──
  const debito: Array<[string, Decimal]> = [
    ['sueldo', sueldoGasto],
    ['horas_extras', f.horasExtras],
    ['auxilio_transporte', f.auxilioTransporte],
    ['bonificaciones', max0(f.bonoOcasional.sumar(f.bono).restar(sumaBono))],
    ['cesantias', p.cesantias],
    ['intereses_cesantias', p.intereses],
    ['prima', p.prima],
    ['vacaciones', p.vacaciones],
    ['vacaciones_consolidadas', f.valorVacacionesPeriodo],
    ['licencias_remuneradas', f.valorLicenciaPeriodo],
  ];
  let provAcumPrima = 0;
  let cuentaGastoPrima: string | null = null;
  const prima = mapeo.get('prima');
  if (positivo(f.valorPrimaPeriodo) && prima) {
    const pasivo = prima.credito;
    cuentaGastoPrima = prima.debito;
    if (!vacio(pasivo)) provAcumPrima = f.saldoPrima;
    if (provAcumPrima > 0 && !vacio(pasivo)) {
      mov(
        pasivo,
        D(String(provAcumPrima)),
        'D',
        'Prima de Servicios - cancela provisión acumulada',
      );
    }
    const diferencia = Number(f.valorPrimaPeriodo.redondear(0).toString()) - provAcumPrima;
    if (diferencia > 0 && !vacio(cuentaGastoPrima)) {
      mov(
        cuentaGastoPrima,
        D(String(diferencia)),
        'D',
        'Prima de Servicios - gasto adicional no provisionado',
      );
    }
  }
  const vac = mapeo.get('vacaciones');
  if (positivo(f.valorVacacionesPeriodo) && !vacio(vac?.credito) && !vacio(vac?.debito)) {
    const aPagar = Number(f.valorVacacionesPeriodo.redondear(0).toString());
    const usar = Math.min(aPagar, Math.max(0, f.saldoVacaciones));
    if (usar > 0)
      mov(vac?.credito as string, D(String(usar)), 'D', 'Vacaciones - consume provisión');
    if (aPagar - usar > 0) {
      mov(
        vac?.debito as string,
        D(String(aPagar - usar)),
        'D',
        'Vacaciones - gasto no provisionado',
      );
    }
    debito[8] = ['vacaciones_consolidadas', CERO];
  }
  if (positivo(f.incapacidadEps) && incEps && !vacio(incEps.debito)) {
    mov(
      incEps.debito,
      f.incapacidadEps,
      'D',
      `Anticipo incapacidad EPS: ${f.eps.nombre ?? ''}`,
      terceroIncapacidad(incEps.debito, f.eps.idTercero),
    );
  }
  if (positivo(f.incapacidadArl) && incArl && !vacio(incArl.debito)) {
    mov(
      incArl.debito,
      f.incapacidadArl,
      'D',
      `Anticipo incapacidad ARL: ${f.arl.nombre ?? ''}`,
      terceroIncapacidad(incArl.debito, f.arl.idTercero),
    );
  }
  // Esquema de gasto (clase 5): toda la incapacidad al gasto de incapacidades, a nombre del
  // empleado (EPS: días 1-2 de la empresa + lo de la EPS; ARL: todo desde el día 1).
  const totalEps = f.incapacidadEmpresa.sumar(f.incapacidadEps);
  if (epsComoGasto && incEps && positivo(totalEps)) {
    mov(incEps.credito ?? '', totalEps, 'D', `Incapacidad EPS: ${f.eps.nombre ?? ''}`);
  }
  if (arlComoGasto && incArl && positivo(f.incapacidadArl)) {
    mov(incArl.credito ?? '', f.incapacidadArl, 'D', `Incapacidad ARL: ${f.arl.nombre ?? ''}`);
  }
  if (positivo(f.incapacidad100) && !vacio(incEps?.debito100)) {
    mov(
      incEps?.debito100 as string,
      f.incapacidad100,
      'D',
      'Incapacidad pagada al 100 % por la empresa',
      terceroIncapacidad(incEps?.debito100 as string, f.eps.idTercero),
    );
  }
  for (const [codigo, valor] of debito) {
    const c = mapeo.get(codigo);
    if (positivo(valor) && c && ['D', 'DC'].includes(c.tipo) && !vacio(c.debito)) {
      mov(c.debito, valor, 'D', c.label);
    }
  }
  for (const b of f.bonosConCuenta) mov(b.cuenta, b.valor, 'D', b.label);
  // Devengos de la liquidación, cada uno al gasto de su concepto (validado arriba).
  for (const col of COLUMNAS_DEVENGO) {
    const valor = f.devengos[col] ?? CERO;
    const [cod, etiqueta] = DEVENGOS_CONCEPTO[col];
    const m = mapeo.get(cod);
    if (positivo(valor) && m && !vacio(m.debito)) {
      mov(m.debito, valor, 'D', m.label || etiqueta);
    }
  }
  const cArl = ent(f.arl);
  const cAfp = ent(f.afp);
  const cCaja = ent(f.caja);
  const cEps = ent(f.eps);
  if (positivo(f.aporteArl) && !vacio(cArl?.debito)) {
    mov(
      cArl?.debito as string,
      f.aporteArl,
      'D',
      `Gasto ARL: ${f.arl.nombre ?? ''}`,
      f.arl.idTercero,
    );
  }
  if (positivo(p.pensionPatronal) && !vacio(cAfp?.debito)) {
    mov(
      cAfp?.debito as string,
      p.pensionPatronal,
      'D',
      `Gasto Pensión Pat.: ${f.afp.nombre ?? ''}`,
      f.afp.idTercero,
    );
  }
  if (positivo(p.caja) && !vacio(cCaja?.debito)) {
    mov(
      cCaja?.debito as string,
      p.caja,
      'D',
      `Gasto Caja Comp.: ${f.caja.nombre ?? ''}`,
      f.caja.idTercero,
    );
  }
  let provAcumInt = 0;
  const int = mapeo.get('intereses_cesantias');
  if (positivo(pagoIntereses) && int) {
    if (!vacio(int.credito)) provAcumInt = Math.max(0, f.saldoIntereses);
    if (provAcumInt > 0 && !vacio(int.credito)) {
      mov(int.credito, D(String(provAcumInt)), 'D', 'Reversa provisión intereses cesantías');
    }
    const dif = pagoIntereses.restar(D(String(provAcumInt)));
    if (positivo(dif) && !vacio(int.debito)) {
      mov(int.debito, dif, 'D', 'Gasto intereses cesantías (ajuste)');
    }
  }

  // ── Créditos ──
  // Esquema de gasto (clase 5): lo que reconoce la entidad disminuye el gasto de incapacidades (a
  // nombre del empleado); la CxC a la entidad ya va en los débitos.
  if (positivo(f.incapacidadEps) && epsComoGasto && incEps) {
    mov(
      incEps.credito ?? '',
      f.incapacidadEps,
      'C',
      'Incapacidad EPS - menor valor del gasto por reconocimiento de la EPS',
    );
  }
  if (positivo(f.incapacidadArl) && arlComoGasto && incArl) {
    mov(
      incArl.credito ?? '',
      f.incapacidadArl,
      'C',
      'Incapacidad ARL - menor valor del gasto por reconocimiento de la ARL',
    );
  }
  // Esquema de ingreso (clase 4): CxC contra el ingreso por recuperación, a nombre de la entidad.
  if (positivo(f.incapacidadEps) && !epsComoGasto && incEps && !vacio(incEps.credito)) {
    mov(
      incEps.credito,
      f.incapacidadEps,
      'C',
      `Anticipo incapacidad EPS: ${f.eps.nombre ?? ''}`,
      terceroIncapacidad(incEps.credito, f.eps.idTercero),
    );
  }
  if (positivo(f.incapacidadArl) && !arlComoGasto && incArl && !vacio(incArl.credito)) {
    mov(
      incArl.credito,
      f.incapacidadArl,
      'C',
      `Anticipo incapacidad ARL: ${f.arl.nombre ?? ''}`,
      terceroIncapacidad(incArl.credito, f.arl.idTercero),
    );
  }
  if (positivo(f.incapacidad100) && !vacio(incEps?.credito100)) {
    mov(
      incEps?.credito100 as string,
      f.incapacidad100,
      'C',
      'Incapacidad pagada al 100 % por la empresa',
      terceroIncapacidad(incEps?.credito100 as string, f.eps.idTercero),
    );
  }
  if (positivo(f.salud) && !vacio(cEps?.credito)) {
    mov(
      cEps?.credito as string,
      f.salud,
      'C',
      `Aportes EPS: ${f.eps.nombre ?? ''}`,
      f.eps.idTercero,
    );
  }
  if (positivo(f.pension) && !vacio(cAfp?.credito)) {
    mov(
      cAfp?.credito as string,
      f.pension,
      'C',
      `Aportes Pensión: ${f.afp.nombre ?? ''}`,
      f.afp.idTercero,
    );
  }
  if (positivo(f.fondoSolidaridad) && !vacio(cAfp?.credito)) {
    mov(
      cAfp?.credito as string,
      f.fondoSolidaridad,
      'C',
      `Fondo Solidaridad: ${f.afp.nombre ?? ''}`,
      f.afp.idTercero,
    );
  }
  if (positivo(f.aporteArl) && !vacio(cArl?.credito)) {
    mov(
      cArl?.credito as string,
      f.aporteArl,
      'C',
      LABEL_ARL_POR_PAGAR + (f.arl.nombre ?? ''),
      f.arl.idTercero,
    );
  }
  if (positivo(p.pensionPatronal) && !vacio(cAfp?.credito)) {
    mov(
      cAfp?.credito as string,
      p.pensionPatronal,
      'C',
      LABEL_PENSION_POR_PAGAR + (f.afp.nombre ?? ''),
      f.afp.idTercero,
    );
  }
  if (positivo(p.caja) && !vacio(cCaja?.credito)) {
    mov(
      cCaja?.credito as string,
      p.caja,
      'C',
      LABEL_CAJA_POR_PAGAR + (f.caja.nombre ?? ''),
      f.caja.idTercero,
    );
  }
  const credito: Array<[string, Decimal]> = [
    ['retencion', f.retencion],
    ['otras_deducciones', max0(otrasDeducciones(f).restar(sumaDed).restar(sumaLib))],
    ['cesantias', p.cesantias],
    ['intereses_cesantias', p.intereses],
    ['prima', p.prima],
    ['vacaciones', p.vacaciones],
    ['salarios_por_pagar', f.totalNeto],
  ];
  for (const [codigo, valor] of credito) {
    const c = mapeo.get(codigo);
    if (positivo(valor) && c && ['C', 'DC'].includes(c.tipo) && !vacio(c.credito)) {
      mov(c.credito, valor, 'C', c.label);
    }
  }
  for (const dc of f.deduccionesConCuenta) mov(dc.cuenta, dc.valor, 'C', dc.label);
  const lib = mapeo.get('libranzas');
  if (f.libranzas.length && !vacio(lib?.credito)) {
    for (const l of f.libranzas) mov(lib?.credito as string, l.valor, 'C', l.label, l.idTercero);
  }
  if (positivo(pagoIntereses) && int) {
    const exceso = D(String(provAcumInt)).restar(pagoIntereses);
    if (positivo(exceso) && !vacio(int.debito)) {
      mov(int.debito, exceso, 'C', 'Reversa exceso provisión intereses cesantías');
    }
  }
  if (positivo(f.valorPrimaPeriodo) && !vacio(cuentaGastoPrima)) {
    const exceso = provAcumPrima - Number(f.valorPrimaPeriodo.redondear(0).toString());
    if (exceso > 0) {
      mov(
        cuentaGastoPrima,
        D(String(exceso)),
        'C',
        'Prima de Servicios - reversión exceso de provisión',
      );
    }
  }
  return out;
}

/** NominaContable::procesar: los errores de configuración o los movimientos de la liquidación. */
export function asientoNomina(d: DatosAsientoNomina): ResultadoAsiento {
  const errores: ErrorAsiento[] = [];
  const validas = d.filas.filter((f) => validarFila(f, d, errores));
  if (errores.length) return { ok: false, errores };
  return { ok: true, movimientos: validas.flatMap((f) => movimientosFila(f, d)) };
}

/** Débitos y créditos del asiento (para la partida doble y el resumen de la simulación). */
export function totalesAsiento(m: readonly MovimientoNomina[]): {
  debito: Decimal;
  credito: Decimal;
  lineas: number;
} {
  let debito = CERO;
  let credito = CERO;
  let lineas = 0;
  for (const x of m) {
    if (!positivo(x.valor)) continue;
    lineas++;
    if (x.naturaleza === 'D') debito = debito.sumar(x.valor);
    else credito = credito.sumar(x.valor);
  }
  return { debito, credito, lineas };
}

/**
 * Orden en que setAsientosContables inserta las filas: integros guarda los movimientos en
 * `movimientos[grupo][cuenta][centroCosto][]`, así que salen agrupados por cuenta (en el orden en
 * que apareció cada una) y, dentro de la cuenta, por centro de costo. No se suman: cada movimiento
 * es una fila.
 */
export function ordenLibro(m: readonly MovimientoNomina[]): MovimientoNomina[] {
  const cuentas = new Map<string, Map<number, MovimientoNomina[]>>();
  for (const x of m) {
    let porCentro = cuentas.get(x.cuenta);
    if (!porCentro) cuentas.set(x.cuenta, (porCentro = new Map<number, MovimientoNomina[]>()));
    const cc = x.idCentroCosto ?? -1;
    const lista = porCentro.get(cc);
    if (lista) lista.push(x);
    else porCentro.set(cc, [x]);
  }
  return [...cuentas.values()].flatMap((porCentro) => [...porCentro.values()].flat());
}

/** validarContrapartida (tolerancia 0,01) con el mensaje de integros. */
export function errorPartidaDobleNomina(m: readonly MovimientoNomina[]): string | null {
  const { debito, credito } = totalesAsiento(m);
  const d = debito.redondear(2);
  const c = credito.redondear(2);
  const fijo = (x: Decimal) => {
    const [e, f = ''] = x.toString().split('.');
    return `${e}.${(f + '00').slice(0, 2)}`;
  };
  const valores = `[Debito: ${fijo(d)}][Credito: ${fijo(c)}]`;
  if (positivo(d) && positivo(c)) {
    if (!d.restar(c).absoluto().mayorQue(D('0.01'))) return null;
    return `Error. No hay partida doble en el registro del documento. ${valores}`;
  }
  return `Error. No hay partida doble en el registro del documento ${valores}`;
}

/**
 * Empleados cuyo asiento no cuadra (débitos ≠ créditos). Corrige Dolibarr: solo decía "No hay
 * partida doble" sin decir de quién; el caso típico es una deducción mayor que lo devengado (el
 * neto negativo se guarda en 0 y el asiento queda corto por esa diferencia).
 */
export function descuadresPorEmpleado(
  m: readonly MovimientoNomina[],
  filas: readonly Pick<FilaContable, 'idUsuario' | 'nombre' | 'ref'>[],
): ErrorAsiento[] {
  const saldo = new Map<string, { debito: Decimal; credito: Decimal }>();
  for (const x of m) {
    const s = saldo.get(x.ref) ?? { debito: CERO, credito: CERO };
    if (x.naturaleza === 'D') s.debito = s.debito.sumar(x.valor);
    else s.credito = s.credito.sumar(x.valor);
    saldo.set(x.ref, s);
  }
  const out: ErrorAsiento[] = [];
  for (const f of filas) {
    const s = saldo.get(f.ref);
    if (!s || !s.debito.restar(s.credito).absoluto().mayorQue(D('0.01'))) continue;
    out.push({
      id_empleado: f.idUsuario,
      empleado: f.nombre,
      tipo: 'Descuadre',
      entidad: f.ref,
      detalle:
        `El asiento de este empleado no cuadra: débitos $${pesos(s.debito)}, créditos $${pesos(s.credito)}.` +
        (s.credito.mayorQue(s.debito)
          ? ' Las deducciones superan lo devengado (el neto quedó en 0): revise las deducciones y libranzas de su liquidación.'
          : ''),
      solucion: 'revisar_liquidacion',
    });
  }
  return out;
}

/**
 * _primaSinLiquidarAlValidar: año y semestre de la prima si la liquidación es la que la paga (la que
 * cierra el último día de junio, o cualquiera de diciembre); null si no aplica.
 */
export function semestrePrimaAlValidar(fin: string): { anio: number; semestre: 1 | 2 } | null {
  const f = fin.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
  const anio = Number(f.slice(0, 4));
  const mes = Number(f.slice(5, 7));
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  if (mes === 6 && Number(f.slice(8, 10)) === ultimoDia) return { anio, semestre: 1 };
  if (mes === 12) return { anio, semestre: 2 };
  return null;
}

export function mensajePrimaSinLiquidar(anio: number, semestre: 1 | 2): string {
  const periodo = semestre === 1 ? 'enero a junio' : 'julio a diciembre';
  const plazo = semestre === 1 ? '30 de junio' : '20 de diciembre';
  return (
    `La prima de servicios (${periodo} de ${anio}) no está liquidada para ningún empleado y vence el ${plazo}. ` +
    'Antes de validar esta nómina, liquida la prima en Liquidar Prima → Crear Primas y vuelve a guardar la nómina para que la incluya ' +
    '(o págala con egreso en la pestaña Pago anticipado).'
  );
}

export const ETIQUETAS_PASIVO: Record<string, string> = {
  cesantias: 'Cesantías',
  intereses_cesantias: 'Intereses de cesantías',
  prima: 'Prima',
  vacaciones: 'Vacaciones',
  salarios_por_pagar: 'Salarios por pagar',
};

/** Texto de advertencia: saldo de pasivo laboral a nombre del empleado registrado como tercero. */
export function advertenciaTerceroEmpleado(
  empleado: string,
  cuenta: string,
  conceptos: readonly string[],
  saldo: Decimal,
  tercero: string,
  cedula: string,
): string {
  const etiqueta = conceptos.map((c) => ETIQUETAS_PASIVO[c] ?? c).join(' / ');
  return `${empleado.trim()}: la cuenta ${cuenta} (${etiqueta}) tiene un saldo de $${pesos(saldo)} a nombre del tercero "${tercero}" (NIT ${cedula}) y no del empleado. Los pagos y la liquidación del contrato no lo tienen en cuenta: trasládalo al empleado con una nota contable.`;
}

/** Texto de advertencia: cesantías o intereses provisionados a nombre del fondo. */
export function advertenciaFondo(
  fondo: string,
  cuenta: string,
  conceptos: readonly string[],
  saldo: Decimal,
): string {
  const etiqueta = conceptos.map((c) => ETIQUETAS_PASIVO[c] ?? c).join(' / ');
  return `El fondo "${fondo}" tiene un saldo de $${pesos(saldo)} en la cuenta ${cuenta} (${etiqueta}). Es lo provisionado a sus afiliados a nombre del fondo; los pagos de cesantías e intereses y la liquidación del contrato solo ven lo que está a nombre de cada empleado. Trasládalo a cada empleado con una nota contable.`;
}
