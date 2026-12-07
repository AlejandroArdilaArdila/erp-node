import { Decimal } from '@erp/shared';
import { dosDecimales, type LineaNota } from './notas-contables.reglas.js';

/** Cuentas bancarias conciliables y abiertas, por su cuenta contable (account_number). */
export type CuentasConciliables = Map<string, Array<{ id: number; label: string }>>;

/** Movimiento de banco que deja una línea de la nota al validarse. */
export interface MovimientoBancoNota {
  /** Posición de la línea en la nota (desde 0). */
  indice: number;
  idBanco: number;
  cuenta: string;
  /** Débito − crédito, con dos decimales (entrada positiva). */
  monto: string;
  etiqueta: string;
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
}

/**
 * Banco de una línea (integrosNotaBancoMovimientos): si la cuenta contable es de una cuenta
 * bancaria conciliable, el banco elegido debe ser uno de los que la tienen; con uno solo se toma
 * ese. Una cuenta que no es de un banco conciliable no lleva banco (null).
 */
export function bancoDeLinea(
  cuenta: string,
  idBanco: number | null | undefined,
  mapa: CuentasConciliables,
): { idBanco: number | null } | { error: string } {
  const opciones = mapa.get(cuenta);
  if (!opciones?.length) return { idBanco: null };
  if (idBanco && opciones.some((o) => o.id === idBanco)) return { idBanco };
  if (opciones.length === 1) return { idBanco: opciones[0].id };
  return {
    error: `la cuenta ${cuenta} la tienen varios bancos: elija a cuál corresponde (${opciones
      .map((o) => o.label)
      .join(', ')}).`,
  };
}

/**
 * Movimientos de banco de la nota: uno por línea en la cuenta de un banco conciliable, por
 * débito − crédito; las líneas en cero no dejan movimiento. Las líneas ya traen el banco resuelto
 * (`bancoDeLinea`); si alguna no lo trae, la nota no se valida.
 */
export function movimientosBancoNota(
  lineas: LineaNota[],
  mapa: CuentasConciliables,
  observacion: string,
  ref: string,
): { movimientos: MovimientoBancoNota[]; errores: string[] } {
  const movimientos: MovimientoBancoNota[] = [];
  const errores: string[] = [];
  for (const [i, l] of lineas.entries()) {
    const b = bancoDeLinea(l.cuenta, l.idBanco, mapa);
    if ('error' in b) {
      errores.push(`Movimiento ${i + 1}: ${b.error}`);
      continue;
    }
    if (b.idBanco === null) continue;
    const monto = Decimal.desdeTexto(l.debito || '0')
      .restar(Decimal.desdeTexto(l.credito || '0'))
      .redondear(2);
    if (!monto.mayorQue(Decimal.CERO) && !Decimal.CERO.mayorQue(monto)) continue;
    const etiqueta =
      l.detalle.trim() || l.descripcion.trim() || observacion.trim() || `Nota contable ${ref}`;
    movimientos.push({
      indice: i,
      idBanco: b.idBanco,
      cuenta: l.cuenta,
      monto: dosDecimales(monto),
      etiqueta: etiqueta.slice(0, 250),
      tipoTercero: l.tipoTercero,
      idTercero: l.idTercero,
    });
  }
  return { movimientos, errores };
}

const MESES = [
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

/** $ 1.234.567,89 del valor absoluto. */
function pesos(v: string): string {
  const [ent = '0', dec = ''] = Decimal.desdeTexto(v).absoluto().redondear(2).toString().split('.');
  return `$ ${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0')}`;
}

/** mensajeBancoConciliado de integros para una nota, en texto plano. */
export function mensajeBancoConciliadoNota(
  l: { id: number; monto: string; banco: string; fecha: string | null; extracto: string | null },
  ref: string,
): string {
  const mes = /^\d{4}-\d{2}$/.test(l.extracto ?? '')
    ? (l.extracto as string)
    : (l.fecha ?? '').slice(0, 7);
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const mesTxt = m ? `${MESES[Number(m[2]) - 1] ?? m[2]} de ${m[1]}` : mes;
  const mov = `${l.monto.trim().startsWith('-') ? 'salida' : 'entrada'} de ${pesos(l.monto)}`;
  const fecha = l.fecha
    ? ` del ${l.fecha.slice(8, 10)}/${l.fecha.slice(5, 7)}/${l.fecha.slice(0, 4)}`
    : '';
  return (
    `No se puede modificar ni anular la nota contable ${ref} porque su ${mov} en ${l.banco}${fecha} ya está conciliada en la conciliación de ${mesTxt} de ese banco. ` +
    `Qué hacer: abra el movimiento ${l.id} de ${l.banco}, desmarque la conciliación y vuelva a intentarlo; después concilie otra vez el movimiento.`
  );
}
