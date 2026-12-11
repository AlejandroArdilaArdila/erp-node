import { Decimal } from '@erp/shared';
import { BadRequestException } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import { CONCEPTOS_PROVISION_MES, cajaLiquidacionContrato } from '../prestaciones/provisiones.js';
import type { Guardado } from './provisiones-auditoria.reglas.js';
import { crucesLiquidacionContrato } from './provisiones-esperado.reglas.js';
import type { Fila } from './provisiones.sql.js';
import type { LiquidacionContratoFila } from './provisiones.tipos.js';

/** Lectura de la petición (año y mes) y conversión de filas que usan los servicios de provisiones. */

export type Obj = Record<string, unknown>;

export const obj = (v: unknown): Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};

export const flotante = (v: unknown): Decimal => Decimal.desdeValorPhp(v);

/** `(int)` de PHP para los parámetros (año, mes, id). */
export const enteroPhp = (v: unknown): number => {
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(Decimal.desdeValorPhp(v).toString().split('.')[0]);
  return Object.is(n, -0) ? 0 : n;
};

/** Mes pedido; 400 si falta o no es válido. */
export function mesPedido(anio: unknown, mes: unknown): { anio: number; mes: number } {
  const a = enteroPhp(anio);
  const m = enteroPhp(mes);
  if (a <= 0 || a > 9999 || m < 1 || m > 12) {
    throw new BadRequestException({ error: 'Indica el año y el mes.' });
  }
  return { anio: a, mes: m };
}

/** Fila guardada como decimales por concepto. */
export function guardadoDe(f: Fila | null): Guardado | null {
  if (!f) return null;
  const g: Guardado = { id: entero(f.rowid) };
  for (const k of CONCEPTOS_PROVISION_MES) g[k] = flotante(f[k]);
  return g;
}

export function filaContrato(o: Fila): LiquidacionContratoFila {
  const d = (k: string) => flotante(o[k]);
  return {
    idUsuario: entero(o.fk_user),
    nombre: texto(o.nombre) ?? '',
    fechaRetiro: (texto(o.fecha_retiro) ?? '').slice(0, 10),
    idNotaContable: entero(o.fk_nota_contable) || null,
    ibc: d('ibc'),
    incapacidades: d('incapacidades'),
    vacaciones: d('vacaciones'),
    pensionEmpleador: d('pension_empleador'),
    arl: d('arl'),
    cajaNota: d('caja'),
    pagado: {
      prima: d('prima'),
      cesantias: d('cesantias'),
      intereses: d('intereses'),
      vacaciones: d('vacaciones'),
    },
    provisionado: {
      prima: d('prov_prima'),
      cesantias: d('prov_cesantias'),
      intereses: d('prov_intereses'),
      vacaciones: d('prov_vacaciones'),
    },
  };
}

/** Liquidación de contrato del mes como la devolvía liquidacionesContratoMes. */
export function contratoTexto(lc: LiquidacionContratoFila): Record<string, unknown> {
  const cruces = crucesLiquidacionContrato(lc);
  const cruce = (k: keyof typeof cruces) => ({
    pagado: cruces[k].pagado.toString(),
    provision_cancelada: cruces[k].provisionCancelada.toString(),
    gasto_no_provisionado: cruces[k].gastoNoProvisionado.toString(),
    exceso_provision: cruces[k].excesoProvision.toString(),
  });
  return {
    fk_user: lc.idUsuario,
    nombre: lc.nombre,
    fecha_retiro: lc.fechaRetiro,
    fk_nota_contable: lc.idNotaContable,
    ibc: lc.ibc.toString(),
    pension_empleador: lc.pensionEmpleador.toString(),
    arl: lc.arl.toString(),
    // Caja = (IBC sin incapacidades + vacaciones compensadas al retiro) × tarifa, igual que la nota
    caja: cajaLiquidacionContrato(lc).toString(),
    caja_nota: lc.cajaNota.toString(),
    prima: cruce('prima'),
    cesantias: cruce('cesantias'),
    intereses: cruce('intereses'),
    vacaciones: cruce('vacaciones'),
  };
}
