import { type Decimal } from '@erp/shared';
import { validarFila } from './asiento-nomina-validacion.reglas.js';
import {
  CERO,
  COLUMNAS_DEVENGO,
  type ConceptoRol,
  type CuentasEntidad,
  D,
  type DatosAsientoNomina,
  DEVENGOS_CONCEPTO,
  type EntidadEmpleado,
  type ErrorAsiento,
  type FilaContable,
  LABEL_ARL_POR_PAGAR,
  LABEL_CAJA_POR_PAGAR,
  LABEL_PENSION_POR_PAGAR,
  max0,
  type MovimientoNomina,
  otrasDeducciones,
  positivo,
  type ResultadoAsiento,
  truncar,
  vacio,
} from './asiento-nomina.js';

/**
 * Movimientos contables de cada fila de la nómina y el asiento completo (NominaContable::procesar).
 */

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
