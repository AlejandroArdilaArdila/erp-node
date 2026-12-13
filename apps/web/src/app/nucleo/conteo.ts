import { Pipe, type PipeTransform } from '@angular/core';

const miles = new Intl.NumberFormat('es-CO');

/** Número entero con separador de miles: "1.250". */
export const formatoMiles = (n: number | null | undefined): string => miles.format(Number(n ?? 0));

/** "1 factura", "339 facturas", "1.250 terceros": cantidad con separador de miles y singular o plural. */
export function conteo(n: number | null | undefined, uno: string, varios: string): string {
  const v = Number(n ?? 0);
  return `${miles.format(v)} ${v === 1 ? uno : varios}`;
}

/** Conteo de un listado en plantilla: `{{ total | conteo: 'factura' : 'facturas' }}`. */
@Pipe({ name: 'conteo' })
export class Conteo implements PipeTransform {
  transform(n: number | null | undefined, uno: string, varios: string): string {
    return conteo(n, uno, varios);
  }
}
