import { Decimal } from '@erp/shared';

/** doc_type del asiento de los comprobantes de egreso. */
export const DOC_TYPE_EGRESO = 'certificado_egreso';

/** integrosPagosTabsDinero: $ 1.234.567 (con dos decimales solo si los tiene). */
export function dineroEgreso(v: string): string {
  const d = Decimal.desdeTexto(v).redondear(2);
  const negativo = Decimal.CERO.mayorQue(d);
  const [ent = '0', dec = '00'] = d.absoluto().toString().split('.');
  const decimales = dec.padEnd(2, '0').slice(0, 2);
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${negativo ? '-' : ''}${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}

export interface EgresoAnulado {
  idEgreso: number;
  ref: string;
  /** Facturas que volvieron a quedar pendientes. */
  reabiertas: number[];
  mensaje: string;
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

/** $ 1.234.567,89 (number_format(abs, 2, ',', '.')). */
function pesos(v: string): string {
  const [ent = '0', dec = ''] = Decimal.desdeTexto(v).absoluto().redondear(2).toString().split('.');
  return `$ ${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0')}`;
}

/**
 * mensajeBancoConciliado de integros, en texto plano (la web no pinta HTML en los errores).
 */
export function mensajeConciliado(
  l: { id: number; monto: string; banco: string; fecha: string | null; extracto: string | null },
  ref: string,
): string {
  const mes = /^\d{4}-\d{2}$/.test(l.extracto ?? '')
    ? (l.extracto as string)
    : (l.fecha ?? '').slice(0, 7);
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const mesTxt = m ? `${MESES[Number(m[2]) - 1] ?? m[2]} de ${m[1]}` : mes;
  const mov = `${l.monto.startsWith('-') ? 'salida' : 'entrada'} de ${pesos(l.monto)}`;
  const fecha = l.fecha
    ? ` del ${l.fecha.slice(8, 10)}/${l.fecha.slice(5, 7)}/${l.fecha.slice(0, 4)}`
    : '';
  return (
    `No se puede modificar ni anular el egreso ${ref} porque su ${mov} en ${l.banco}${fecha} ya está conciliada en la conciliación de ${mesTxt} de ese banco. ` +
    'Si el documento mueve varios bancos, basta con que uno esté conciliado para que se bloquee. ' +
    `Qué hacer: abra el movimiento ${l.id} de ${l.banco}, desmarque la conciliación y vuelva a anular el egreso; después concilie otra vez el movimiento.`
  );
}
