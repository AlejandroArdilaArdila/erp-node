/**
 * Las fechas de las colas de la tienda se guardan en UTC (UTC_TIMESTAMP() del módulo
 * integrosecommerce): se muestran y filtran en la hora local del servidor (TZ; Colombia no tiene
 * horario de verano).
 */
const DESFASE_MIN = -new Date().getTimezoneOffset();

/** Expresión SQL de la columna en hora local. */
export const local = (col: string) => `DATE_ADD(${col}, INTERVAL ${DESFASE_MIN} MINUTE)`;

/** Expresión SQL de la columna en hora local, como texto 'Y-m-d H:i:s'. */
export const localTexto = (col: string) => `DATE_FORMAT(${local(col)}, '%Y-%m-%d %H:%i:%s')`;
