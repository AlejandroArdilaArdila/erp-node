import { createHash } from 'node:crypto';
import { Decimal } from '@erp/shared';
import { dias360 } from '../prestaciones/dias.js';
import { CERO } from '../prestaciones/redondeo.js';

/**
 * Documento soporte de pago de nómina electrónica (NominaIndividual de la DIAN), sin firmar.
 * Reemplaza Liquidador::getPreXml de custom/nomina. La firma, la numeración definitiva y el
 * envío dependen de cómo transmita la empresa y no están aquí.
 *
 * Corrige Dolibarr:
 * - Arma cada concepto con lo que se pagó en las nóminas validadas (las columnas guardadas), para
 *   que la suma de los conceptos dé el total, como exige la DIAN. El PHP ponía en <Basico> el
 *   devengado total (con el auxilio, que volvía a salir en <Transporte>), recalculaba
 *   incapacidades y licencias con salario/30 y dejaba por fuera del total el bono ocasional y los
 *   intereses de cesantías que sí listaba.
 * - Las horas extras y recargos salen de los valores pagados de cada tipo; el PHP repetía cada
 *   fila de llx_horas_extras en los cuatro tipos (diurna, nocturna, festiva y festiva nocturna).
 * - El período va de la primera a la última nómina del mes y lleva todas las fechas de pago; el
 *   PHP agrupaba por empleado y tomaba las fechas de una sola quincena.
 * - Una nómina cuenta en el mes en que termina su período; el PHP la contaba también en el mes en
 *   que empezaba (una semanal del 28 al 3 salía en los dos meses).
 * - Deducciones: suma también la deducción ocasional, la retención de ICA, las sanciones y los
 *   anticipos descontados, que el PHP listaba sin sumarlos al total.
 * - Los contratos de prestación de servicios (106) y por honorarios (109) no llevan documento de
 *   nómina; el de aprendizaje (107) es el tipo 4 de la DIAN (el PHP lo enviaba como 5, prácticas)
 *   y el de tiempo parcial (110) quedaba sin tipo.
 * - El CUNE usa el PIN del software y el ambiente; el PHP los dejaba vacíos en la vista previa y
 *   ponía un SoftwareID fijo que no era el de la empresa.
 * - Escapa los textos del XML (una dirección con & o ' lo rompía).
 */

export type ClaveHora = 'HED' | 'HEN' | 'HRN' | 'HEDDF' | 'HRDDF' | 'HENDF' | 'HRNDF';

/** Tipos de hora en el orden del esquema, con su porcentaje legal. */
export const HORAS_NE: ReadonlyArray<{ clave: ClaveHora; porcentaje: string; nombre: string }> = [
  { clave: 'HED', porcentaje: '25.00', nombre: 'Hora extra diurna' },
  { clave: 'HEN', porcentaje: '75.00', nombre: 'Hora extra nocturna' },
  { clave: 'HRN', porcentaje: '35.00', nombre: 'Recargo nocturno' },
  { clave: 'HEDDF', porcentaje: '100.00', nombre: 'Hora extra diurna dominical o festiva' },
  { clave: 'HRDDF', porcentaje: '75.00', nombre: 'Recargo diurno dominical o festivo' },
  { clave: 'HENDF', porcentaje: '150.00', nombre: 'Hora extra nocturna dominical o festiva' },
  { clave: 'HRNDF', porcentaje: '110.00', nombre: 'Recargo nocturno dominical o festivo' },
];

/** Una nómina validada del empleado en el mes, con sus columnas guardadas. */
export interface NominaNe {
  id: number;
  periodoInicio: string;
  periodoFin: string;
  fechaLiquidacion: string;
  diasTrabajados: number;
  diasDescansoVacaciones: number;
  /** Salario básico con el que se liquidó. */
  basico: Decimal;
  totalDevengado: Decimal;
  totalDeducido: Decimal;
  totalNeto: Decimal;
  /** Salario del período: incluye las incapacidades. */
  salarioDevengado: Decimal;
  auxilioTransporte: Decimal;
  bono: Decimal;
  bonoOcasional: Decimal;
  comision: Decimal;
  horas: Record<ClaveHora, { cantidad: Decimal; pago: Decimal }>;
  incapacidadComun: Decimal;
  incapacidadLaboral: Decimal;
  vacaciones: Decimal;
  /** Parte de las vacaciones que se compensó en dinero. */
  vacacionesCompensadas: Decimal;
  diasVacaciones: number;
  licencias: Decimal;
  prima: Decimal;
  diasPrima: number;
  interesesCesantias: Decimal;
  anticipos: Decimal;
  auxiliosS: Decimal;
  auxiliosNs: Decimal;
  dotacion: Decimal;
  apoyoSostenimiento: Decimal;
  teletrabajo: Decimal;
  bonifRetiro: Decimal;
  indemnizacion: Decimal;
  reintegro: Decimal;
  viaticos: Decimal;
  viaticosNs: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  retencionIca: Decimal;
  otrasDeducciones: Decimal;
  deduccionOcasional: Decimal;
  sancionPublica: Decimal;
  sancionPrivada: Decimal;
  anticiposDescontados: Decimal;
  libranzas: ReadonlyArray<{ descripcion: string; valor: Decimal }>;
}

export interface EmpleadoNe {
  id: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  tipoDocumento: string;
  idContrato: number;
  fechaIngreso: string;
  fechaRetiro: string;
  departamento: string;
  ciudad: string;
  pais: string;
}

/** Incapacidad o licencia del empleado, con el último día incluido. */
export interface NovedadNe {
  idUsuario: number;
  clase: 'incapacidad' | 'licencia';
  desde: string;
  hasta: string;
  /** Incapacidad: 1 común, 2 profesional, 3 laboral. Licencia: id de c_licencias. */
  tipo: number;
}

export interface EmisorNe {
  razonSocial: string;
  nit: string;
  dv: string;
  departamento: string;
  municipio: string;
  direccion: string;
  softwareId: string;
  pin: string;
  ambiente: 1 | 2;
  /** 4 mensual, 5 quincenal, 1 semanal (tabla de la DIAN). */
  periodoNomina: string;
  metodoPago: string;
  tasaSalud: Decimal;
  tasaPension: Decimal;
  smmlv: Decimal | null;
}

export interface Concepto {
  grupo: 'devengado' | 'deduccion';
  /** Elemento del XML. */
  elemento: string;
  nombre: string;
  cantidad: string;
  valor: Decimal;
  atributos: ReadonlyArray<readonly [string, string]>;
  /** Grupo contenedor del XML (HEDs, Vacaciones, Libranzas...), si lo tiene. */
  contenedor?: string;
  /** Valor que va como texto del elemento (Dotacion, RetencionFuente...). */
  comoTexto?: boolean;
}

export interface DocumentoNe {
  idUsuario: number;
  nombre: string;
  cedula: string;
  consecutivo: number;
  periodoInicio: string;
  periodoFin: string;
  fechaIngreso: string;
  fechaRetiro: string;
  tiempoLaborado: number;
  fechasPago: string[];
  diasTrabajados: number;
  sueldo: Decimal;
  conceptos: Concepto[];
  devengados: Decimal;
  deducciones: Decimal;
  comprobante: Decimal;
  avisos: string[];
  /** Sin avisos que impidan enviarlo. */
  listo: boolean;
  empleado: EmpleadoNe;
}

/** Contrato del ERP → tipo de contrato de la DIAN; null si no lleva nómina electrónica. */
export const TIPO_CONTRATO_DIAN: Readonly<Record<number, string>> = {
  103: '1',
  104: '2',
  105: '3',
  107: '4',
  108: '3',
};
/** Prestación de servicios y honorarios: no son relaciones laborales. */
export const CONTRATOS_SIN_NOMINA = [106, 109] as const;

const UNO = Decimal.desdeTexto('1');
const CIEN = Decimal.desdeTexto('100');
const positivo = (d: Decimal) => d.mayorQue(CERO);
const suma = (v: Iterable<Decimal>) => [...v].reduce((a, b) => a.sumar(b), CERO);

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

const cantidadTexto = (d: Decimal) => {
  const s = d.redondear(2).toString();
  return s.includes('.') ? dosDecimales(d) : s;
};

/** Incapacidades del mes: el valor pagado repartido entre los registros por sus días. */
function incapacidades(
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
function licencias(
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

function concepto(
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
const comoTexto = (
  elemento: string,
  nombre: string,
  valor: Decimal,
  grupo: Concepto['grupo'] = 'devengado',
): Concepto => ({ ...concepto(elemento, nombre, '', valor, [], grupo), comoTexto: true });

/** Anticipo de vacaciones pagado con egreso en el mes (llx_nomina_vacaciones_pagos). */
export interface VacacionesEgresoNe {
  fecha: string;
  desde: string;
  hasta: string;
  dias: number;
  valor: Decimal;
  /** Vacaciones trabajadas (compensadas en dinero). */
  compensada: boolean;
  /** Domingos y festivos de la vacación pagados en el anticipo: son salario. */
  descanso: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  neto: Decimal;
}

/** Liquidación de contrato pagada en el mes, con los valores guardados al pagarla. */
export interface LiquidacionNe {
  id: number;
  fecha: string;
  fechaRetiro: string;
  diasSueldo: number;
  sueldo: Decimal;
  auxilio: Decimal;
  horasExtras: Decimal;
  incapacidades: Decimal;
  licencias: Decimal;
  prima: Decimal;
  diasPrima: number;
  cesantias: Decimal;
  intereses: Decimal;
  vacaciones: Decimal;
  diasVacaciones: number;
  indemnizacion: Decimal;
  bono: Decimal;
  salud: Decimal;
  pension: Decimal;
  prestamos: Decimal;
}

/** Lo pagado al empleado por egreso en el mes, fuera de la nómina. */
export interface PagosEgresoNe {
  vacaciones: readonly VacacionesEgresoNe[];
  primaAnticipos: ReadonlyArray<{
    fecha: string;
    dias: number;
    valor: Decimal;
    retencion: Decimal;
    neto: Decimal;
  }>;
  /** Prima del semestre pagada con egreso: lo que pagó (sin lo ya anticipado). */
  primas: ReadonlyArray<{ fecha: string; dias: number; valor: Decimal }>;
  cesantias: ReadonlyArray<{ fecha: string; valor: Decimal; intereses: Decimal }>;
  liquidacion: LiquidacionNe | null;
}

export const SIN_PAGOS: PagosEgresoNe = {
  vacaciones: [],
  primaAnticipos: [],
  primas: [],
  cesantias: [],
  liquidacion: null,
};

/** Número provisional del documento de quien no tuvo nómina en el mes (como el PHP). */
export const CONSECUTIVO_SIN_NOMINA = 900000000;

export interface EntradaDocumento {
  anio: number;
  mes: number;
  empleado: EmpleadoNe;
  /** Salario de la ficha: el sueldo de quien no tuvo nómina en el mes. */
  salario?: Decimal;
  nominas: readonly NominaNe[];
  pagos?: PagosEgresoNe;
  novedades: readonly NovedadNe[];
  emisor: EmisorNe;
}

/**
 * Documento del empleado en el mes con sus conceptos, totales y avisos: las nóminas validadas que
 * terminan en el mes y lo pagado por egreso en el mes (anticipos de vacaciones y de prima, prima y
 * cesantías del período y la liquidación de contrato).
 *
 * Corrige Dolibarr: la prima y las cesantías pagadas con egreso salían en el XML (si se marcaban a
 * mano) pero no sumaban al total devengado ni al neto; ahora entran solas, en el mes del egreso. Los
 * anticipos de quien no tuvo nómina en el mes se dejaban por fuera con un aviso; ahora llevan su
 * documento.
 */
export function armarDocumento(e: EntradaDocumento): DocumentoNe {
  const { empleado: emp, emisor } = e;
  const p = e.pagos ?? SIN_PAGOS;
  const liq = p.liquidacion;
  const nominas = [...e.nominas].sort(
    (a, b) => a.periodoInicio.localeCompare(b.periodoInicio) || a.id - b.id,
  );
  const avisos: string[] = [];
  const s = (f: (n: NominaNe) => Decimal) => suma(nominas.map(f));
  const mm = String(e.mes).padStart(2, '0');
  const inicioMes = `${e.anio}-${mm}-01`;
  const finMes = `${e.anio}-${mm}-${String(new Date(Date.UTC(e.anio, e.mes, 0)).getUTCDate()).padStart(2, '0')}`;
  const ultima = nominas.at(-1);
  let desde: string;
  let hasta: string;
  if (ultima) {
    desde = nominas[0].periodoInicio;
    hasta = nominas.reduce((m, n) => (n.periodoFin > m ? n.periodoFin : m), '');
  } else {
    desde = emp.fechaIngreso && emp.fechaIngreso > inicioMes ? emp.fechaIngreso : inicioMes;
    hasta = liq?.fechaRetiro || finMes;
  }
  if (liq?.fechaRetiro && liq.fechaRetiro > hasta) hasta = liq.fechaRetiro;
  const sueldo = ultima?.basico ?? e.salario ?? CERO;
  const salarioDia = sueldo.dividir(Decimal.desdeTexto('30'));
  const conceptos: Concepto[] = [];
  const dev = (c: Concepto) => conceptos.push(c);
  const sv = (f: (v: VacacionesEgresoNe) => Decimal) => suma(p.vacaciones.map(f));
  const liqV = (f: (l: LiquidacionNe) => Decimal) => (liq ? f(liq) : CERO);

  // Básico: el salario del período sin las incapacidades (que van en su grupo), el sueldo
  // pendiente de la liquidación y los domingos y festivos de los anticipos de vacaciones
  const incComun = s((n) => n.incapacidadComun);
  const incLaboral = s((n) => n.incapacidadLaboral);
  const basico = s((n) => n.salarioDevengado)
    .restar(incComun)
    .restar(incLaboral)
    .sumar(liqV((l) => l.sueldo))
    .sumar(sv((v) => v.descanso));
  const dias =
    nominas.reduce((a, n) => a + n.diasTrabajados + n.diasDescansoVacaciones, 0) +
    (liq?.diasSueldo ?? 0);
  dev(
    concepto('Basico', 'Salario', String(dias), basico, [
      ['DiasTrabajados', String(dias)],
      ['SueldoTrabajado', dosDecimales(basico)],
    ]),
  );

  const aux = s((n) => n.auxilioTransporte).sumar(liqV((l) => l.auxilio));
  const viat = s((n) => n.viaticos);
  const viatNs = s((n) => n.viaticosNs);
  if (positivo(aux) || positivo(viat) || positivo(viatNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(aux)) atributos.push(['AuxilioTransporte', dosDecimales(aux)]);
    if (positivo(viat)) atributos.push(['ViaticoManuAlojS', dosDecimales(viat)]);
    if (positivo(viatNs)) atributos.push(['ViaticoManuAlojNS', dosDecimales(viatNs)]);
    const nombre = positivo(aux) ? 'Auxilio de transporte' : 'Viáticos';
    dev(concepto('Transporte', nombre, '', aux.sumar(viat).sumar(viatNs), atributos));
  }

  for (const h of HORAS_NE) {
    const pago = s((n) => n.horas[h.clave].pago);
    if (!positivo(pago)) continue;
    const cant = s((n) => n.horas[h.clave].cantidad);
    dev({
      ...concepto(h.clave, h.nombre, cantidadTexto(cant), pago, [
        ['Cantidad', cantidadTexto(cant)],
        ['Porcentaje', h.porcentaje],
        ['Pago', dosDecimales(pago)],
      ]),
      contenedor: `${h.clave}s`,
    });
  }

  // Vacaciones: las de la nómina, los anticipos (con sus fechas) y las de la liquidación
  const vacacion = (
    comun: boolean,
    cantidad: string,
    valor: Decimal,
    fechas?: [string, string],
  ) => {
    const atributos: Array<[string, string]> = fechas
      ? [
          ['FechaInicio', fechas[0]],
          ['FechaFin', fechas[1]],
        ]
      : [];
    atributos.push(['Cantidad', cantidad], ['Pago', dosDecimales(valor)]);
    return {
      ...concepto(
        comun ? 'VacacionesComunes' : 'VacacionesCompensadas',
        comun ? 'Vacaciones disfrutadas' : 'Vacaciones compensadas',
        cantidad,
        valor,
        atributos,
      ),
      contenedor: 'Vacaciones',
    };
  };
  const diasPorValor = (v: Decimal) =>
    positivo(salarioDia) ? v.dividir(salarioDia).redondear(0).toString() : '1';
  const vacaciones = s((n) => n.vacaciones);
  const vacComp = s((n) => n.vacacionesCompensadas);
  const vacComunes = vacaciones.restar(vacComp);
  const comunes: Concepto[] = [];
  const compensadas: Concepto[] = [];
  if (positivo(vacComunes)) {
    const diasVac = nominas.reduce((a, n) => a + n.diasVacaciones, 0);
    comunes.push(vacacion(true, String(diasVac), vacComunes));
  }
  if (positivo(vacComp)) compensadas.push(vacacion(false, diasPorValor(vacComp), vacComp));
  for (const v of p.vacaciones) {
    if (!positivo(v.valor)) continue;
    const cantidad = String(Math.round(v.dias));
    if (v.compensada) compensadas.push(vacacion(false, cantidad, v.valor));
    else comunes.push(vacacion(true, cantidad, v.valor, [v.desde, v.hasta]));
  }
  if (liq && positivo(liq.vacaciones)) {
    const cantidad =
      liq.diasVacaciones > 0 ? String(liq.diasVacaciones) : diasPorValor(liq.vacaciones);
    compensadas.push(vacacion(false, cantidad, liq.vacaciones));
  }
  conceptos.push(...comunes, ...compensadas);

  // Prima: la de la nómina, los anticipos, la del semestre pagada con egreso y la de la liquidación
  const prima = s((n) => n.prima)
    .sumar(suma(p.primaAnticipos.map((a) => a.valor)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(liqV((l) => l.prima));
  if (positivo(prima)) {
    const diasPrima = Math.max(
      0,
      ...nominas.filter((n) => positivo(n.prima)).map((n) => n.diasPrima),
      ...p.primaAnticipos.map((a) => a.dias),
      ...p.primas.map((a) => a.dias),
      liq && positivo(liq.prima) ? liq.diasPrima : 0,
    );
    dev(
      concepto('Primas', 'Prima de servicios', String(diasPrima), prima, [
        ['Cantidad', String(diasPrima)],
        ['Pago', dosDecimales(prima)],
      ]),
    );
  }
  const cesantias = suma(p.cesantias.map((c) => c.valor)).sumar(liqV((l) => l.cesantias));
  const intereses = s((n) => n.interesesCesantias)
    .sumar(suma(p.cesantias.map((c) => c.intereses)))
    .sumar(liqV((l) => l.intereses));
  if (positivo(cesantias) || positivo(intereses)) {
    dev(
      concepto(
        'Cesantias',
        positivo(cesantias) ? 'Cesantías e intereses' : 'Intereses de cesantías',
        '',
        cesantias.sumar(intereses),
        [
          ['Pago', dosDecimales(cesantias)],
          ['Porcentaje', '12.00'],
          ['PagoIntereses', dosDecimales(intereses)],
        ],
      ),
    );
  }

  conceptos.push(
    ...incapacidades(
      incComun.sumar(liqV((l) => l.incapacidades)),
      incLaboral,
      e.novedades,
      desde,
      hasta,
      salarioDia,
      avisos,
    ),
  );
  conceptos.push(
    ...licencias(
      s((n) => n.licencias).sumar(liqV((l) => l.licencias)),
      e.novedades,
      desde,
      hasta,
      salarioDia,
      avisos,
    ),
  );

  const bono = s((n) => n.bono);
  // El bono de la liquidación no es base de seguridad social: no salarial
  const bonoNs = s((n) => n.bonoOcasional).sumar(liqV((l) => l.bono));
  if (positivo(bono) || positivo(bonoNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(bono)) atributos.push(['BonificacionS', dosDecimales(bono)]);
    if (positivo(bonoNs)) atributos.push(['BonificacionNS', dosDecimales(bonoNs)]);
    dev({
      ...concepto('Bonificacion', 'Bonificaciones', '', bono.sumar(bonoNs), atributos),
      contenedor: 'Bonificaciones',
    });
  }
  const auxS = s((n) => n.auxiliosS);
  const auxNs = s((n) => n.auxiliosNs);
  if (positivo(auxS) || positivo(auxNs)) {
    const atributos: Array<[string, string]> = [];
    if (positivo(auxS)) atributos.push(['AuxilioS', dosDecimales(auxS)]);
    if (positivo(auxNs)) atributos.push(['AuxilioNS', dosDecimales(auxNs)]);
    dev({
      ...concepto('Auxilio', 'Auxilios', '', auxS.sumar(auxNs), atributos),
      contenedor: 'Auxilios',
    });
  }
  // La liquidación no guarda el detalle por tipo de hora: sus horas extras van como otro concepto
  const heLiq = liqV((l) => l.horasExtras);
  if (positivo(heLiq)) {
    dev({
      ...concepto('OtroConcepto', 'Horas extras de la liquidación de contrato', '', heLiq, [
        ['DescripcionConcepto', 'Horas extras liquidación de contrato'],
        ['ConceptoS', dosDecimales(heLiq)],
      ]),
      contenedor: 'OtrosConceptos',
    });
  }
  const comision = s((n) => n.comision);
  if (positivo(comision)) {
    dev({ ...comoTexto('Comision', 'Comisiones', comision), contenedor: 'Comisiones' });
  }
  const anticipos = s((n) => n.anticipos);
  if (positivo(anticipos)) {
    dev({ ...comoTexto('Anticipo', 'Anticipos', anticipos), contenedor: 'Anticipos' });
  }
  for (const [el, nombre, valor] of [
    ['Dotacion', 'Dotación', s((n) => n.dotacion)],
    ['ApoyoSost', 'Apoyo de sostenimiento', s((n) => n.apoyoSostenimiento)],
    ['Teletrabajo', 'Auxilio de teletrabajo', s((n) => n.teletrabajo)],
    ['BonifRetiro', 'Bonificación por retiro', s((n) => n.bonifRetiro)],
    [
      'Indemnizacion',
      'Indemnización',
      s((n) => n.indemnizacion).sumar(liqV((l) => l.indemnizacion)),
    ],
    ['Reintegro', 'Reintegro', s((n) => n.reintegro)],
  ] as const) {
    if (positivo(valor)) dev(comoTexto(el, nombre, valor));
  }

  // Deducciones
  const ded = (c: Concepto) => conceptos.push(c);
  const salud = s((n) => n.salud)
    .sumar(sv((v) => v.salud))
    .sumar(liqV((l) => l.salud));
  const pension = s((n) => n.pension)
    .sumar(sv((v) => v.pension))
    .sumar(liqV((l) => l.pension));
  ded(
    concepto(
      'Salud',
      'Salud',
      '',
      salud,
      [
        ['Porcentaje', positivo(salud) ? dosDecimales(emisor.tasaSalud.multiplicar(CIEN)) : '0.00'],
        ['Deduccion', dosDecimales(salud)],
      ],
      'deduccion',
    ),
  );
  ded(
    concepto(
      'FondoPension',
      'Pensión',
      '',
      pension,
      [
        [
          'Porcentaje',
          positivo(pension) ? dosDecimales(emisor.tasaPension.multiplicar(CIEN)) : '0.00',
        ],
        ['Deduccion', dosDecimales(pension)],
      ],
      'deduccion',
    ),
  );
  const fsp = s((n) => n.fondoSolidaridad).sumar(sv((v) => v.fondoSolidaridad));
  if (positivo(fsp)) {
    ded(
      concepto(
        'FondoSP',
        'Fondo de solidaridad pensional',
        '',
        fsp,
        [
          ['Porcentaje', porcentajeFsp(sueldo, emisor.smmlv)],
          ['DeduccionSP', dosDecimales(fsp)],
        ],
        'deduccion',
      ),
    );
  }
  const sPub = s((n) => n.sancionPublica);
  const sPriv = s((n) => n.sancionPrivada);
  if (positivo(sPub) || positivo(sPriv)) {
    ded({
      ...concepto(
        'Sancion',
        'Sanciones',
        '',
        sPub.sumar(sPriv),
        [
          ['SancionPublic', dosDecimales(sPub)],
          ['SancionPriv', dosDecimales(sPriv)],
        ],
        'deduccion',
      ),
      contenedor: 'Sanciones',
    });
  }
  const porLibranza = new Map<string, Decimal>();
  for (const n of nominas) {
    for (const l of n.libranzas) {
      porLibranza.set(l.descripcion, (porLibranza.get(l.descripcion) ?? CERO).sumar(l.valor));
    }
  }
  for (const [descripcion, valor] of porLibranza) {
    if (!positivo(valor)) continue;
    ded({
      ...concepto(
        'Libranza',
        `Libranza ${descripcion}`.trim(),
        '',
        valor,
        [
          ['Descripcion', descripcion || 'Libranza'],
          ['Deduccion', dosDecimales(valor)],
        ],
        'deduccion',
      ),
      contenedor: 'Libranzas',
    });
  }
  const antDesc = s((n) => n.anticiposDescontados);
  if (positivo(antDesc)) {
    ded({
      ...comoTexto('Anticipo', 'Anticipos descontados', antDesc, 'deduccion'),
      contenedor: 'Anticipos',
    });
  }
  for (const [nombre, valor] of [
    ['Deducciones recurrentes', s((n) => n.otrasDeducciones)],
    ['Deducción ocasional', s((n) => n.deduccionOcasional)],
    ['Retención de ICA', s((n) => n.retencionIca)],
    ['Préstamos descontados en la liquidación de contrato', liqV((l) => l.prestamos)],
  ] as const) {
    if (positivo(valor)) {
      ded({
        ...comoTexto('OtraDeduccion', nombre, valor, 'deduccion'),
        contenedor: 'OtrasDeducciones',
      });
    }
  }
  const retencion = s((n) => n.retencion)
    .sumar(sv((v) => v.retencion))
    .sumar(suma(p.primaAnticipos.map((a) => a.retencion)));
  if (positivo(retencion)) {
    ded(comoTexto('RetencionFuente', 'Retención en la fuente', retencion, 'deduccion'));
  }

  const devengados = suma(conceptos.filter((c) => c.grupo === 'devengado').map((c) => c.valor));
  const deducciones = suma(conceptos.filter((c) => c.grupo === 'deduccion').map((c) => c.valor));
  const comprobante = devengados.restar(deducciones);

  // Lo que se pagó: las nóminas (su neto suma el bono ocasional y los intereses), los anticipos
  // con su neto guardado, la prima y las cesantías del egreso completas y la liquidación
  const liqDev = liq
    ? suma([
        liq.sueldo,
        liq.auxilio,
        liq.horasExtras,
        liq.incapacidades,
        liq.licencias,
        liq.prima,
        liq.cesantias,
        liq.intereses,
        liq.vacaciones,
        liq.indemnizacion,
        liq.bono,
      ])
    : CERO;
  const liqDed = liq ? liq.salud.sumar(liq.pension).sumar(liq.prestamos) : CERO;
  const egresoDev = sv((v) => v.valor.sumar(v.descanso))
    .sumar(suma(p.primaAnticipos.map((a) => a.valor)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(suma(p.cesantias.map((c) => c.valor.sumar(c.intereses))));
  const egresoDed = sv((v) =>
    v.salud.sumar(v.pension).sumar(v.fondoSolidaridad).sumar(v.retencion),
  ).sumar(suma(p.primaAnticipos.map((a) => a.retencion)));
  const egresoNeto = sv((v) => v.neto)
    .sumar(suma(p.primaAnticipos.map((a) => a.neto)))
    .sumar(suma(p.primas.map((a) => a.valor)))
    .sumar(suma(p.cesantias.map((c) => c.valor.sumar(c.intereses))));
  const esperadoDev = s((n) => n.totalDevengado)
    .sumar(s((n) => n.bonoOcasional))
    .sumar(s((n) => n.interesesCesantias))
    .sumar(egresoDev)
    .sumar(liqDev);
  const esperadoDed = s((n) => n.totalDeducido)
    .sumar(egresoDed)
    .sumar(liqDed);
  const esperadoNeto = s((n) => n.totalNeto)
    .sumar(egresoNeto)
    .sumar(liqDev.restar(liqDed));
  const difiere = (a: Decimal, b: Decimal) =>
    a.restar(b).absoluto().mayorQue(Decimal.desdeTexto('0.005'));
  const bloqueantes: string[] = [];
  if (difiere(devengados, esperadoDev)) {
    bloqueantes.push(
      `Los devengados suman ${dosDecimales(devengados)} y se pagaron ${dosDecimales(esperadoDev)}.`,
    );
  }
  if (difiere(deducciones, esperadoDed)) {
    bloqueantes.push(
      `Las deducciones suman ${dosDecimales(deducciones)} y se descontaron ${dosDecimales(esperadoDed)}.`,
    );
  }
  if (!difiere(devengados, esperadoDev) && !difiere(deducciones, esperadoDed)) {
    if (difiere(comprobante, esperadoNeto)) {
      bloqueantes.push(
        `El neto da ${dosDecimales(comprobante)} y se pagaron ${dosDecimales(esperadoNeto)}.`,
      );
    }
  }
  if (!emp.fechaIngreso) bloqueantes.push('Falta la fecha de ingreso del empleado.');
  else if (emp.fechaIngreso > hasta) {
    bloqueantes.push('La fecha de ingreso del empleado es posterior al período liquidado.');
  }
  if (!emp.cedula) bloqueantes.push('Falta el número de documento del empleado.');
  if (!emp.tipoDocumento) bloqueantes.push('Falta el tipo de documento del empleado.');
  if (!TIPO_CONTRATO_DIAN[emp.idContrato]) {
    bloqueantes.push('El tipo de contrato del empleado no tiene equivalente en la DIAN.');
  }
  if (!emp.departamento || !emp.ciudad) {
    bloqueantes.push('Falta el departamento o la ciudad donde trabaja el empleado.');
  }
  if (emp.idContrato === 107) {
    avisos.push('Aprendiz: revisa que el tipo de trabajador (12 etapa lectiva) sea el correcto.');
  }
  if (!ultima) avisos.push('Sin nómina en el mes: el documento lleva solo lo pagado por egreso.');

  const fechas = [
    ...nominas.map((n) => n.fechaLiquidacion),
    ...p.vacaciones.map((v) => v.fecha),
    ...p.primaAnticipos.map((a) => a.fecha),
    ...p.primas.map((a) => a.fecha),
    ...p.cesantias.map((c) => c.fecha),
    liq?.fecha ?? '',
  ];
  const fechasPago = [...new Set(fechas.filter(Boolean))].sort();
  return {
    idUsuario: emp.id,
    nombre: `${emp.nombres} ${emp.apellidos}`.trim(),
    cedula: emp.cedula,
    consecutivo: ultima ? ultima.id : CONSECUTIVO_SIN_NOMINA + (liq?.id ?? emp.id),
    periodoInicio: desde,
    periodoFin: hasta,
    fechaIngreso: emp.fechaIngreso,
    fechaRetiro:
      liq?.fechaRetiro || (emp.fechaRetiro && emp.fechaRetiro <= hasta ? emp.fechaRetiro : ''),
    tiempoLaborado: emp.fechaIngreso ? dias360(emp.fechaIngreso, hasta) : 0,
    fechasPago,
    diasTrabajados: dias,
    sueldo,
    conceptos,
    devengados,
    deducciones,
    comprobante,
    avisos: [...bloqueantes, ...avisos],
    listo: bloqueantes.length === 0,
    empleado: emp,
  };
}

// ─── XML ─────────────────────────────────────────────────────────────────────

/** Escapa un texto para un atributo o un elemento del XML. */
export function escaparXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const sha384 = (s: string) => createHash('sha384').update(s, 'utf8').digest('hex');

export interface Generacion {
  /** AAAA-MM-DD */
  fecha: string;
  /** HH:MM:SS-05:00 */
  hora: string;
}

/**
 * CUNE del documento (anexo técnico de nómina electrónica): SHA-384 de número, fecha y hora de
 * generación, devengados, deducciones, total, NIT del empleador, documento del trabajador, tipo
 * de XML (102), PIN del software y ambiente.
 */
export function cune(d: DocumentoNe, emisor: EmisorNe, g: Generacion): string {
  return sha384(
    `${d.consecutivo}${g.fecha}${g.hora}${dosDecimales(d.devengados)}${dosDecimales(d.deducciones)}` +
      `${dosDecimales(d.comprobante)}${emisor.nit}${d.cedula}102${emisor.pin}${emisor.ambiente}`,
  );
}

const atr = (pares: ReadonlyArray<readonly [string, string]>) =>
  pares.map(([k, v]) => ` ${k}="${escaparXml(v)}"`).join('');

/** Partes del nombre: [primero, resto]. */
function partir(s: string): [string, string] {
  const t = s.trim().split(/\s+/).filter(Boolean);
  return [t[0] ?? '', t.slice(1).join(' ')];
}

/** XML NominaIndividual sin firmar (la firma va en ext:ExtensionContent). */
export function xmlNominaIndividual(d: DocumentoNe, emisor: EmisorNe, g: Generacion): string {
  const codigo = cune(d, emisor, g);
  const e = d.empleado;
  const [ap1, ap2] = partir(e.apellidos);
  const [no1, no2] = partir(e.nombres);
  const qr =
    emisor.ambiente === 1
      ? 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey='
      : 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=';
  const l: string[] = [];
  l.push('<?xml version="1.0" encoding="UTF-8"?>');
  l.push(
    '<NominaIndividual xmlns="dian:gov:co:facturaelectronica:NominaIndividual"' +
      ' xmlns:ds="http://www.w3.org/2000/09/xmldsig#"' +
      ' xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"' +
      ' xmlns:xades="http://uri.etsi.org/01903/v1.3.2#"' +
      ' xmlns:xades141="http://uri.etsi.org/01903/v1.4.1#"' +
      ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
      ' SchemaLocation=""' +
      ' xsi:schemaLocation="dian:gov:co:facturaelectronica:NominaIndividual NominaIndividualElectronicaXSD.xsd">',
  );
  l.push(
    '<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions>',
  );
  const periodo: Array<[string, string]> = [['FechaIngreso', d.fechaIngreso]];
  if (d.fechaRetiro) periodo.push(['FechaRetiro', d.fechaRetiro]);
  periodo.push(
    ['FechaLiquidacionInicio', d.periodoInicio],
    ['FechaLiquidacionFin', d.periodoFin],
    ['TiempoLaborado', String(d.tiempoLaborado)],
    ['FechaGen', g.fecha],
  );
  l.push(`<Periodo${atr(periodo)}/>`);
  l.push(
    `<NumeroSecuenciaXML${atr([
      ['CodigoTrabajador', `E${e.id}`],
      ['Consecutivo', String(d.consecutivo)],
      ['Numero', String(d.consecutivo)],
    ])}/>`,
  );
  l.push(
    `<LugarGeneracionXML${atr([
      ['Pais', 'CO'],
      ['DepartamentoEstado', emisor.departamento],
      ['MunicipioCiudad', emisor.municipio],
      ['Idioma', 'es'],
    ])}/>`,
  );
  l.push(
    `<ProveedorXML${atr([
      ['RazonSocial', emisor.razonSocial],
      ['NIT', emisor.nit],
      ['DV', emisor.dv],
      ['SoftwareID', emisor.softwareId],
      ['SoftwareSC', sha384(`${emisor.softwareId}${emisor.pin}${d.consecutivo}`)],
    ])}/>`,
  );
  l.push(`<CodigoQR>${escaparXml(qr + codigo)}</CodigoQR>`);
  l.push(
    `<InformacionGeneral${atr([
      ['Version', 'V1.0: Documento Soporte de Pago de Nómina Electrónica'],
      ['Ambiente', String(emisor.ambiente)],
      ['TipoXML', '102'],
      ['CUNE', codigo],
      ['EncripCUNE', 'CUNE-SHA384'],
      ['FechaGen', g.fecha],
      ['HoraGen', g.hora],
      ['PeriodoNomina', emisor.periodoNomina],
      ['TipoMoneda', 'COP'],
    ])}/>`,
  );
  l.push(
    `<Empleador${atr([
      ['RazonSocial', emisor.razonSocial],
      ['NIT', emisor.nit],
      ['DV', emisor.dv],
      ['Pais', 'CO'],
      ['DepartamentoEstado', emisor.departamento],
      ['MunicipioCiudad', emisor.municipio],
      ['Direccion', emisor.direccion],
    ])}/>`,
  );
  const trabajador: Array<[string, string]> = [
    ['TipoTrabajador', e.idContrato === 107 ? '12' : '01'],
    ['SubTipoTrabajador', '00'],
    ['AltoRiesgoPension', 'false'],
    ['TipoDocumento', e.tipoDocumento],
    ['NumeroDocumento', e.cedula],
    ['PrimerApellido', ap1],
    ['SegundoApellido', ap2],
    ['PrimerNombre', no1],
  ];
  if (no2) trabajador.push(['OtrosNombres', no2]);
  trabajador.push(
    ['LugarTrabajoPais', e.pais || 'CO'],
    ['LugarTrabajoDepartamentoEstado', e.departamento],
    ['LugarTrabajoMunicipioCiudad', e.ciudad],
    ['LugarTrabajoDireccion', emisor.direccion],
    ['SalarioIntegral', 'false'],
    ['TipoContrato', TIPO_CONTRATO_DIAN[e.idContrato] ?? ''],
    ['Sueldo', dosDecimales(d.sueldo)],
    ['CodigoTrabajador', `E${e.id}`],
  );
  l.push(`<Trabajador${atr(trabajador)}/>`);
  l.push(
    `<Pago${atr([
      ['Forma', '1'],
      ['Metodo', emisor.metodoPago],
    ])}/>`,
  );
  l.push(
    `<FechasPagos>${d.fechasPago.map((f) => `<FechaPago>${f}</FechaPago>`).join('')}</FechasPagos>`,
  );
  l.push(
    `<Devengados>${grupoXml(d.conceptos.filter((c) => c.grupo === 'devengado'))}</Devengados>`,
  );
  l.push(
    `<Deducciones>${grupoXml(d.conceptos.filter((c) => c.grupo === 'deduccion'))}</Deducciones>`,
  );
  l.push(`<DevengadosTotal>${dosDecimales(d.devengados)}</DevengadosTotal>`);
  l.push(`<DeduccionesTotal>${dosDecimales(d.deducciones)}</DeduccionesTotal>`);
  l.push(`<ComprobanteTotal>${dosDecimales(d.comprobante)}</ComprobanteTotal>`);
  l.push('</NominaIndividual>');
  return l.join('\n');
}

/** Elementos de un grupo, juntando en su contenedor los que comparten uno y en orden. */
function grupoXml(conceptos: readonly Concepto[]): string {
  let xml = '';
  let i = 0;
  while (i < conceptos.length) {
    const c = conceptos[i];
    if (!c.contenedor) {
      xml += elementoXml(c);
      i++;
      continue;
    }
    let dentro = '';
    while (i < conceptos.length && conceptos[i].contenedor === c.contenedor) {
      dentro += elementoXml(conceptos[i]);
      i++;
    }
    xml += `<${c.contenedor}>${dentro}</${c.contenedor}>`;
  }
  return xml;
}

const elementoXml = (c: Concepto) =>
  c.comoTexto
    ? `<${c.elemento}>${dosDecimales(c.valor)}</${c.elemento}>`
    : `<${c.elemento}${atr(c.atributos)}/>`;

// ─── Resumen ────────────────────────────────────────────────────────────────

/** Nómina electrónica como la muestra la pantalla (montos en texto). */
export function filaDocumento(d: DocumentoNe) {
  return {
    fk_user: d.idUsuario,
    nombre: d.nombre,
    cedula: d.cedula,
    consecutivo: d.consecutivo,
    periodo_inicio: d.periodoInicio,
    periodo_fin: d.periodoFin,
    fecha_ingreso: d.fechaIngreso,
    dias: d.diasTrabajados,
    devengados: dosDecimales(d.devengados),
    deducciones: dosDecimales(d.deducciones),
    neto: dosDecimales(d.comprobante),
    listo: d.listo,
    avisos: d.avisos,
    conceptos: d.conceptos.map((c) => ({
      grupo: c.grupo,
      concepto: c.nombre,
      cantidad: c.cantidad,
      valor: dosDecimales(c.valor),
    })),
  };
}
export type FilaDocumentoNe = ReturnType<typeof filaDocumento>;
