import { Decimal } from '@erp/shared';
import type { CalculoAnticipoVacaciones } from '../vacaciones/vacaciones.service.js';
import type { LineaPago, TerceroLinea } from './pagos-nomina.js';

const CERO = Decimal.CERO;

/**
 * Líneas del anticipo de vacaciones (NominaVacacionesPagos::liquidarAnticipo, l.282-313): la nota de
 * causación (provisión hasta su saldo y el faltante al gasto, domingos y festivos al sueldo,
 * descuentos del empleado, aportes del empleador y el neto a salarios por pagar) y el egreso, que
 * solo paga el neto (débito a salarios por pagar; el banco lo acredita el egreso). Cada línea lleva
 * su tercero: el empleado (3) o la entidad EPS/AFP/caja (2) si tiene tercero.
 */
export function lineasAnticipoVacaciones(
  c: CalculoAnticipoVacaciones,
  ref: string,
): { nota: LineaPago[]; egreso: LineaPago[] } {
  const l = c.liquidacion;
  const e = c.empleado;
  const cc = e.centroCostos ?? null;
  const idUsuario = c.vacacion.idUsuario;
  const nota: LineaPago[] = [];
  const tercero = (soc?: number | null): TerceroLinea =>
    soc ? { tipo: 2, id: soc } : { tipo: 3, id: idUsuario };
  const linea = (
    cuenta: string | null | undefined,
    debito: Decimal,
    credito: Decimal,
    detalle: string,
    soc?: number | null,
  ) => {
    if (!debito.mayorQue(CERO) && !credito.mayorQue(CERO)) return;
    nota.push({
      cuenta: cuenta ?? '',
      detalle,
      descripcion: `${detalle} - ${ref}`,
      debito,
      credito,
      tercero: tercero(soc),
      centroCostos: cc,
    });
  };
  const k = c.cuentas;
  linea(k.provision, c.provisionUsada, CERO, 'Vacaciones anticipadas - consume provisión');
  if (k.gasto) linea(k.gasto, c.gasto, CERO, 'Vacaciones anticipadas - gasto no provisionado');
  if (l.valorDescanso.mayorQue(CERO)) {
    linea(
      k.sueldo,
      l.valorDescanso,
      CERO,
      `Domingos y festivos en vacaciones (${l.diasDescanso} días)`,
    );
  }
  const eps = e.eps.nombre ?? '';
  const afp = e.afp.nombre ?? '';
  const caja = e.caja.nombre ?? '';
  linea(k.eps?.credito, CERO, l.salud, `Aportes EPS empleado: ${eps}`, e.eps.soc);
  linea(k.afp?.credito, CERO, l.pension, `Aportes pensión empleado: ${afp}`, e.afp.soc);
  linea(k.afp?.credito, CERO, l.fondoSolidaridad, `Fondo de solidaridad: ${afp}`, e.afp.soc);
  linea(k.retencion, CERO, l.retencion, 'Retención en la fuente vacaciones anticipadas');
  if (l.aportePensionEmpresa.mayorQue(CERO)) {
    linea(k.afp?.debito, l.aportePensionEmpresa, CERO, `Gasto pensión empresa: ${afp}`, e.afp.soc);
    linea(
      k.afp?.credito,
      CERO,
      l.aportePensionEmpresa,
      `Pensión empresa por pagar: ${afp}`,
      e.afp.soc,
    );
  }
  if (l.aporteCaja.mayorQue(CERO)) {
    linea(k.caja?.debito, l.aporteCaja, CERO, `Gasto caja de compensación: ${caja}`, e.caja.soc);
    linea(
      k.caja?.credito,
      CERO,
      l.aporteCaja,
      `Caja de compensación por pagar: ${caja}`,
      e.caja.soc,
    );
  }
  linea(k.porPagar, CERO, l.neto, 'Vacaciones anticipadas - neto por pagar');

  const egreso: LineaPago[] = [
    {
      cuenta: k.porPagar,
      detalle: 'Pago vacaciones anticipadas',
      descripcion: `Pago vacaciones anticipadas - ${ref}`,
      debito: l.neto,
      credito: CERO,
      tercero: { tipo: 3, id: idUsuario },
      centroCostos: cc,
    },
  ];
  return { nota, egreso };
}

/**
 * Cuenta de pasivo y de ajuste de las cesantías (registrarEgresoCesantias l.528-549): el pasivo es
 * la cuenta débito de "Cesantías consolidadas" si es de clase 2; si no, la crédito de "Cesantías" si
 * es de clase 2. El ajuste: la crédito de "Cesantías consolidadas" o, vacía, la débito de
 * "Cesantías". Cadenas vacías si no hay.
 */
export function cuentasCesantias(c: {
  consolidadasDebito: string;
  consolidadasCredito: string;
  cesantiasCredito: string;
  cesantiasDebito: string;
}): { pasivo: string; ajuste: string } {
  const pasivo = c.consolidadasDebito.startsWith('2')
    ? c.consolidadasDebito
    : c.cesantiasCredito.startsWith('2')
      ? c.cesantiasCredito
      : '';
  return {
    pasivo,
    ajuste: c.consolidadasCredito !== '' ? c.consolidadasCredito : c.cesantiasDebito,
  };
}

/**
 * Líneas del pago de cesantías al fondo (l.603-650): débito al pasivo por lo provisionado a la
 * fecha de corte y la diferencia con lo que se consigna contra el gasto (débito si falta, crédito
 * si sobra). Todas a nombre del empleado (tipo 3): la deuda era con él hasta que se consigna.
 */
export function lineasCesantiasFondo(e: {
  provision: Decimal;
  neto: Decimal;
  cuentaPasivo: string;
  cuentaAjuste: string;
  idUsuario: number;
  centroCostos: number | null;
  observacion: string;
}): LineaPago[] {
  const base = {
    descripcion: e.observacion,
    tercero: { tipo: 3 as const, id: e.idUsuario },
    centroCostos: e.centroCostos,
  };
  const lineas: LineaPago[] = [];
  if (e.provision.mayorQue(CERO)) {
    lineas.push({
      ...base,
      cuenta: e.cuentaPasivo,
      detalle: 'Cesantías - provisión acumulada',
      debito: e.provision,
      credito: CERO,
    });
  }
  const diferencia = e.provision.restar(e.neto);
  if (CERO.mayorQue(diferencia)) {
    lineas.push({
      ...base,
      cuenta: e.cuentaAjuste,
      detalle: 'Cesantías - gasto adicional no provisionado',
      debito: diferencia.absoluto(),
      credito: CERO,
    });
  } else if (diferencia.mayorQue(CERO)) {
    lineas.push({
      ...base,
      cuenta: e.cuentaAjuste,
      detalle: 'Cesantías - ajuste exceso de provisión',
      debito: CERO,
      credito: diferencia,
    });
  }
  return lineas;
}
