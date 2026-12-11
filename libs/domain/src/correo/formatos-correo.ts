import { Decimal } from '@erp/shared';

/** «$ 1.250.000» o «$ 1.250.000,50»: como se escribe un valor en un correo al cliente. */
export function pesosCorreo(valor: string): string {
  const v = Decimal.desdeTexto(valor || '0').redondear(2);
  const negativo = v.absoluto().mayorQue(v);
  const [entero = '0', d = ''] = v.absoluto().toString().split('.');
  const dec = d.padEnd(2, '0');
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}$ ${miles}${dec === '00' ? '' : `,${dec}`}`;
}

/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
export const fechaCorreo = (f: string | null): string =>
  f ? f.slice(0, 10).split('-').reverse().join('/') : '';
