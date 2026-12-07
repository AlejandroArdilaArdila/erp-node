import { Decimal } from '@erp/shared';
import { dosDecimales, type LineaNota } from './notas-contables.reglas.js';
import { NOMBRE_IMPUESTO, rangoPeriodo } from './retenciones-consolidacion.reglas.js';
import {
  type Periodicidad,
  textoPeriodo,
  type TipoRetencion,
} from './retenciones-recibidas.reglas.js';

/** tipo_nota de las notas de ajuste de retenciones (sí cuentan como retención registrada). */
export const TIPO_NOTA_AJUSTE = 'ajuste_retenciones';

/**
 * Fechas de una fila de la conciliación: su año (vista por año, renta, ICA anual) o su periodo según
 * la periodicidad. null para el saldo inicial o una clave que no corresponde al tipo (integros
 * aceptaba cualquier bimestre o cuatrimestre sin mirar la periodicidad).
 */
export function rangoFila(
  tipo: TipoRetencion,
  clave: string,
  p: Periodicidad,
): { desde: string; hasta: string } | null {
  if (/^\d{4}$/.test(clave)) return { desde: `${clave}-01-01`, hasta: `${clave}-12-31` };
  return rangoPeriodo(tipo, clave, p);
}

/**
 * Municipio en que cae una ReteICA de nota contable: el de la cuenta (la nota no trae municipio de
 * documento). El ajuste debe caer en la misma fila que ajusta. Corrige integros: con una cuenta sin
 * municipio el ajuste de una fila con municipio iba a parar a la fila «sin municipio».
 */
export function cuentaDeOtraFila(
  tipo: TipoRetencion,
  idCiudadFila: number,
  cuenta: string,
  municipiosPorCuenta: ReadonlyMap<string, number>,
): boolean {
  if (tipo !== 'ica') return false;
  return (municipiosPorCuenta.get(cuenta) ?? 0) !== idCiudadFila;
}

/**
 * Las dos líneas del ajuste (postAjustar): la cuenta de retención con el agente como tercero contra
 * la contrapartida. Valor positivo sube lo registrado (débito a la retención); negativo lo baja.
 */
export function lineasAjuste(e: {
  tipo: TipoRetencion;
  periodo: string;
  idTercero: number;
  cuenta: string;
  nombreCuenta: string;
  contrapartida: string;
  nombreContrapartida: string;
  terceroContrapartida: number;
  /** Banco de la contrapartida (cuenta de un banco conciliable). */
  bancoContrapartida?: number | null;
  valor: Decimal;
}): LineaNota[] {
  const sube = e.valor.mayorQue(Decimal.CERO);
  const abs = dosDecimales(e.valor.absoluto());
  const descripcion = `Retención ${NOMBRE_IMPUESTO[e.tipo]} ${textoPeriodo(e.periodo)}`.slice(
    0,
    128,
  );
  const linea = (o: Partial<LineaNota>): LineaNota => ({
    cuenta: '',
    nombreCuenta: '',
    tipoTercero: 2,
    idTercero: 0,
    tercero: null,
    idCentroCostos: null,
    centroCostos: null,
    base: '0.00',
    detalle: 'Ajuste contra certificado',
    descripcion,
    debito: '0.00',
    credito: '0.00',
    ...o,
  });
  return [
    linea({
      cuenta: e.cuenta,
      nombreCuenta: e.nombreCuenta,
      idTercero: e.idTercero,
      ...(sube ? { debito: abs } : { credito: abs }),
    }),
    linea({
      cuenta: e.contrapartida,
      nombreCuenta: e.nombreContrapartida,
      idTercero: e.terceroContrapartida,
      idBanco: e.bancoContrapartida ?? null,
      ...(sube ? { credito: abs } : { debito: abs }),
    }),
  ];
}
