import { Decimal } from '@erp/shared';
import { CERO } from '../prestaciones/redondeo.js';
import { type Concepto, type NovedadNe } from './nomina-electronica.tipos.js';

/**
 * Conceptos del documento de nómina electrónica: incapacidades, licencias, fondo de solidaridad
 * pensional y textos de cantidades y valores. Funciones puras.
 */

const UNO = Decimal.desdeTexto('1');

export const CIEN = Decimal.desdeTexto('100');

export const positivo = (d: Decimal) => d.mayorQue(CERO);

export const suma = (v: Iterable<Decimal>) => [...v].reduce((a, b) => a.sumar(b), CERO);

/** Valor con dos decimales, como lo pide la DIAN ("1234.50"). */
export function dosDecimales(d: Decimal): string {
  const [ent, frac = ''] = d.redondear(2).toString().split('.');
  return `${ent}.${frac.padEnd(2, '0')}`;
}

/** Tramos del fondo de solidaridad (salarios mínimos → porcentaje). */
const TRAMOS_FSP: ReadonlyArray<[number, string]> = [
  [20, '2.00'],
  [19, '1.80'],
  [18, '1.60'],
  [17, '1.40'],
  [16, '1.20'],
  [4, '1.00'],
];

/** Porcentaje del fondo de solidaridad según el salario; 1 % si no hay salario mínimo. */
export function porcentajeFsp(salario: Decimal, smmlv: Decimal | null): string {
  if (!smmlv || !positivo(smmlv)) return '1.00';
  for (const [n, p] of TRAMOS_FSP) {
    if (!smmlv.multiplicar(Decimal.desdeTexto(String(n))).mayorQue(salario)) return p;
  }
  return '1.00';
}

/** Días de una novedad dentro del rango, ambos días incluidos. */
function diasDentro(n: NovedadNe, desde: string, hasta: string): [string, string, number] | null {
  const d = n.desde > desde ? n.desde : desde;
  const h = n.hasta < hasta ? n.hasta : hasta;
  if (h < d) return null;
  const dias =
    Math.round((Date.parse(`${h}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 864e5) + 1;
  return [d, h, dias];
}

/** Reparte un valor por días; el último se lleva lo que sobra del redondeo. */
function repartir(total: Decimal, dias: readonly number[]): Decimal[] {
  const todos = dias.reduce((a, b) => a + b, 0);
  if (todos <= 0) return dias.map(() => CERO);
  let resto = total;
  return dias.map((d, i) => {
    if (i === dias.length - 1) return resto;
    const v = total
      .multiplicar(Decimal.desdeTexto(String(d)))
      .dividir(Decimal.desdeTexto(String(todos)))
      .redondear(2);
    resto = resto.restar(v);
    return v;
  });
}

export const cantidadTexto = (d: Decimal) => {
  const s = d.redondear(2).toString();
  return s.includes('.') ? dosDecimales(d) : s;
};

/** Incapacidades del mes: el valor pagado repartido entre los registros por sus días. */
export function incapacidades(
  pagoComun: Decimal,
  pagoLaboral: Decimal,
  novedades: readonly NovedadNe[],
  desde: string,
  hasta: string,
  salarioDia: Decimal,
  avisos: string[],
): Concepto[] {
  const out: Concepto[] = [];
  const grupo = (pago: Decimal, esComun: boolean, tipoSinRegistro: number) => {
    if (!positivo(pago)) return;
    const regs = novedades
      .filter((n) => n.clase === 'incapacidad' && (n.tipo === 1) === esComun)
      .map((n) => ({ n, r: diasDentro(n, desde, hasta) }))
      .filter((x): x is { n: NovedadNe; r: [string, string, number] } => x.r !== null);
    if (regs.length === 0) {
      const dias = positivo(salarioDia) ? pago.dividir(salarioDia).redondear(0) : UNO;
      avisos.push(
        'Hay incapacidad pagada en la nómina sin un registro de incapacidad en el mes; los días se estimaron con el salario.',
      );
      out.push(
        concepto('Incapacidad', 'Incapacidad', dias.toString(), pago, [
          ['Cantidad', dias.toString()],
          ['Tipo', String(tipoSinRegistro)],
          ['Pago', dosDecimales(pago)],
        ]),
      );
      return;
    }
    const pagos = repartir(
      pago,
      regs.map((x) => x.r[2]),
    );
    regs.forEach(({ n, r }, i) => {
      out.push(
        concepto('Incapacidad', 'Incapacidad', String(r[2]), pagos[i], [
          ['FechaInicio', r[0]],
          ['FechaFin', r[1]],
          ['Cantidad', String(r[2])],
          ['Tipo', String(esComun ? 1 : n.tipo === 2 ? 2 : 3)],
          ['Pago', dosDecimales(pagos[i])],
        ]),
      );
    });
  };
  grupo(pagoComun, true, 1);
  grupo(pagoLaboral, false, 3);
  return out.map((c) => ({ ...c, contenedor: 'Incapacidades' }));
}

/** Licencias del mes: maternidad o paternidad, remuneradas y no remuneradas (en ese orden). */
export function licencias(
  pago: Decimal,
  novedades: readonly NovedadNe[],
  desde: string,
  hasta: string,
  salarioDia: Decimal,
  avisos: string[],
): Concepto[] {
  const regs = novedades
    .filter((n) => n.clase === 'licencia')
    .map((n) => ({ n, r: diasDentro(n, desde, hasta) }))
    .filter((x): x is { n: NovedadNe; r: [string, string, number] } => x.r !== null);
  const clase = (tipo: number) => (tipo === 101 || tipo === 102 ? 'MP' : tipo === 100 ? 'NR' : 'R');
  const pagadas = regs.filter((x) => clase(x.n.tipo) !== 'NR');
  const out: Concepto[] = [];
  let pagos: Decimal[] = [];
  if (positivo(pago) && pagadas.length === 0) {
    const dias = positivo(salarioDia) ? pago.dividir(salarioDia).redondear(0) : UNO;
    avisos.push(
      'Hay licencia pagada en la nómina sin un registro de licencia remunerada en el mes; los días se estimaron con el salario.',
    );
    out.push(
      concepto('LicenciaR', 'Licencia remunerada', dias.toString(), pago, [
        ['Cantidad', dias.toString()],
        ['Pago', dosDecimales(pago)],
      ]),
    );
  } else {
    pagos = repartir(
      pago,
      pagadas.map((x) => x.r[2]),
    );
  }
  for (const orden of ['MP', 'R', 'NR'] as const) {
    for (const x of regs.filter((y) => clase(y.n.tipo) === orden)) {
      const i = pagadas.indexOf(x);
      const valor = i >= 0 && pagos.length > 0 ? pagos[i] : CERO;
      const nombre =
        orden === 'MP'
          ? 'Licencia de maternidad o paternidad'
          : orden === 'R'
            ? 'Licencia remunerada'
            : 'Licencia no remunerada';
      const atributos: Array<[string, string]> = [
        ['FechaInicio', x.r[0]],
        ['FechaFin', x.r[1]],
        ['Cantidad', String(x.r[2])],
      ];
      if (orden !== 'NR') atributos.push(['Pago', dosDecimales(valor)]);
      out.push(concepto(`Licencia${orden}`, nombre, String(x.r[2]), valor, atributos));
    }
  }
  return out.map((c) => ({ ...c, contenedor: 'Licencias' }));
}

export function concepto(
  elemento: string,
  nombre: string,
  cantidad: string,
  valor: Decimal,
  atributos: ReadonlyArray<readonly [string, string]>,
  grupo: Concepto['grupo'] = 'devengado',
): Concepto {
  return { grupo, elemento, nombre, cantidad, valor, atributos };
}

/** Concepto que va como texto del elemento (<Dotacion>valor</Dotacion>). */
export const comoTexto = (
  elemento: string,
  nombre: string,
  valor: Decimal,
  grupo: Concepto['grupo'] = 'devengado',
): Concepto => ({ ...concepto(elemento, nombre, '', valor, [], grupo), comoTexto: true });
