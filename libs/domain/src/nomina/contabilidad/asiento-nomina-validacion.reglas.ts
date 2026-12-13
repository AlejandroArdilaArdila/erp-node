import { type Decimal } from '@erp/shared';
import {
  CERO,
  COLUMNAS_DEVENGO,
  type ConceptoRol,
  type DatosAsientoNomina,
  DEVENGOS_CONCEPTO,
  type EntidadEmpleado,
  type ErrorAsiento,
  type FilaContable,
  otrasDeducciones,
  pesos,
  positivo,
  UNO,
  vacio,
} from './asiento-nomina.js';

/**
 * Validación de la configuración contable de cada empleado antes de armar el asiento (primer
 * recorrido de NominaContable::procesar).
 */

export const CONCEPTOS_A_VALIDAR: Array<[string, string]> = [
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

export const ETIQUETA_CONCEPTO = new Map(CONCEPTOS_A_VALIDAR);

/** Validación de la configuración de un empleado (primer recorrido de procesar). */
export function validarFila(
  f: FilaContable,
  d: DatosAsientoNomina,
  errores: ErrorAsiento[],
): boolean {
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
