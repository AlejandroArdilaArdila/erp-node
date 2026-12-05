/**
 * CommonInvoice::calculate_date_lim_reglement: vencimiento de una factura según su condición de pago
 * (llx_c_payment_term: type_cdr, nbjour, decalage) y su fecha. Fechas AAAA-MM-DD, en días de
 * calendario (como Dolibarr con tzserver).
 *  - 0: la fecha + nbjour + decalage días.
 *  - 1: fin del mes de (fecha + nbjour), + decalage días.
 *  - 2: (fecha + nbjour) y luego el día "decalage" de ese mes o, si ya pasó, del siguiente.
 * Sin condición de pago: la misma fecha. null si la condición tiene un tipo que Dolibarr no conoce.
 */
export interface CondicionPagoPlazo {
  tipo: number;
  dias: number;
  desplazamiento: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const sumarDias = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export function vencimientoPago(fecha: string, c: CondicionPagoPlazo | null): string | null {
  if (!c) return fecha;
  const base = new Date(`${fecha}T00:00:00Z`);
  const conDias = sumarDias(base, c.dias);
  if (c.tipo === 0) return iso(sumarDias(conDias, c.desplazamiento));
  if (c.tipo === 1) {
    const finDeMes = new Date(Date.UTC(conDias.getUTCFullYear(), conDias.getUTCMonth() + 1, 0));
    return iso(sumarDias(finDeMes, c.desplazamiento));
  }
  if (c.tipo === 2 && c.desplazamiento) {
    const actual = new Date(
      Date.UTC(conDias.getUTCFullYear(), conDias.getUTCMonth(), c.desplazamiento),
    );
    if (conDias.getTime() <= actual.getTime()) return iso(actual);
    // dol_time_plus_duree(+1 mes): mktime con el mes siguiente (el día se desborda igual que PHP).
    return iso(
      new Date(Date.UTC(actual.getUTCFullYear(), actual.getUTCMonth() + 1, actual.getUTCDate())),
    );
  }
  return null;
}
