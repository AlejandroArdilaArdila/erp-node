import { type Decimal } from '@erp/shared';
import { tasaFondoSolidaridad, TASAS_LEGALES } from '../prestaciones/aportes.js';
import { provisionFila } from '../prestaciones/provisiones.js';
import { aPesos, CERO, dec, maximo, proporcion } from '../prestaciones/redondeo.js';
import { fmtPesos } from '../provisiones/provisiones.js';
import {
  type LineaPila,
  nitSinDv,
  nombreArchivo,
  partirNombre,
  registroDetalle,
  registroEncabezado,
  sinTildes,
  TIPO_DOC,
} from './pila-formato.js';

/**
 * Planilla PILA del mes (PilaArchivo::generar de custom/nomina/services/PilaArchivo.service.php),
 * armado puro: recibe las nóminas, liquidaciones de contrato, empleados y novedades del mes y
 * devuelve el archivo plano, los avisos y el resumen.
 *
 * Cada cotizante sale en una línea por segmento del mes, como lo pide la PILA:
 *   - días normales (IBC = base de aportes menos lo pagado por novedades),
 *   - incapacidad común (IGE) o laboral (IRL), licencia de maternidad/paternidad (LMA),
 *   - vacaciones o licencia remunerada (VAC-LR), suspensión o licencia no remunerada (SLN).
 * Días en base 30. IBC redondeado al peso superior; aportes a la centena superior. La base de
 * aportes de cada nómina es la de Provisiones y asientos (`provisionFila`).
 *
 * Corrige Dolibarr:
 * - El salario mínimo era la constante SALARIO_MINIMO (la de hoy) aun para meses de otros años:
 *   ahora es el del año de la planilla ("Nomina Año Fiscal", o la constante si el año no está).
 * - El salario del cotizante era el de la ficha HOY (llx_user.salary): una planilla de un mes
 *   anterior a un aumento salía con el salario nuevo (y el piso de IBC, el salario variable y el
 *   IBC de las novedades con él). Ahora es el básico de la última nómina del mes.
 * - La tarifa de la caja (CAJA) se usaba tal cual: una absurda (p. ej. 0.4 por 4 %) cobraba diez
 *   veces el aporte. Ahora se normaliza como SENA e ICBF (más de 5 veces la legal → la legal).
 */

/** Fila de llx_nomina_liquidador del mes con lo que pide la planilla. */
export interface FilaNominaPila {
  idUsuario: number;
  totalDevengado: Decimal;
  auxilioTransporte: Decimal;
  primaPagada: Decimal;
  vacacionesPagadas: Decimal;
  /** Parte compensada en dinero de `vacacionesPagadas` (vacacionesCompensadasFila). */
  vacacionesCompensadas: Decimal;
  interesesPagados: Decimal;
  /** sueldo_incapacidad_eps + _empresa + _arl + _100. */
  incapacidades: Decimal;
  /** valor_licencia_periodo. */
  licencias: Decimal;
  bonoOcasional: Decimal;
  /** auxilios_ns del último devengo de la nómina (auxilios no salariales). */
  auxiliosNs: Decimal;
  diasDescansoVacaciones: number;
  /** Salario básico mensual con el que se liquidó la nómina (basico). */
  basico: Decimal;
}

/** Liquidación de contrato pagada (no anulada) con retiro en el mes. */
export interface LiquidacionContratoPila {
  idUsuario: number;
  fechaRetiro: string;
  ibc: Decimal;
  vacaciones: Decimal;
  licencias: Decimal;
  incapacidades: Decimal;
  pensionEmpleador: Decimal;
  caja: Decimal;
  arl: Decimal;
  salud: Decimal;
  pension: Decimal;
}

/** Empleado con sus entidades y códigos PILA. */
export interface EmpleadoPila {
  id: number;
  nombres: string;
  apellidos: string;
  /** Salario de la ficha (llx_user.salary): solo si no tiene nómina en el mes. */
  salarioFicha: Decimal;
  cedula: string;
  tipoDocumento: number;
  tipoContrato: number;
  departamento: string;
  ciudad: string;
  pensionado: boolean;
  /** fechaingreso o, si no está, dateemployment (AAAA-MM-DD o ''). */
  fechaIngreso: string;
  /** dateemploymentend (AAAA-MM-DD o ''). */
  fechaRetiro: string;
  idAfp: number;
  idEps: number;
  idCaja: number;
  idArl: number;
  codigoAfp: string;
  codigoEps: string;
  codigoCaja: string;
  codigoArl: string;
  /** Tarifa ARL en % (valor del riesgo, p. ej. 0.522). */
  tarifaArlPct: Decimal;
}

export type TipoNovedadPila = 'IGE' | 'IRL' | 'LMA' | 'LR' | 'VAC' | 'SLN';

/** Novedad del mes, con el último día inclusive y ya recortada al mes. */
export interface NovedadPila {
  idUsuario: number;
  tipo: TipoNovedadPila;
  desde: string;
  hasta: string;
}

/** Entidad de seguridad social (para el aviso de código PILA faltante). */
export interface EntidadPila {
  id: number;
  tipo: string;
  descripcion: string;
}

/** Configuración de la empresa para la planilla (constantes NOMINA_PILA_*). */
export interface ConfigPila {
  actividadArl: string;
  horasDia: number;
  tipoAportante: string;
  centroTrabajo: number;
}

export interface EntradaPila {
  anio: number;
  mes: number;
  /** 2 validada, 1 borrador (ya con la regla de las liquidaciones de contrato). */
  status: number;
  config: ConfigPila;
  smmlv: Decimal;
  empresaExonerada: boolean;
  tasas: { caja: Decimal; sena: Decimal; icbf: Decimal };
  razonSocial: string;
  /** MAIN_INFO_SIREN tal como está. */
  siren: string;
  filas: readonly FilaNominaPila[];
  liquidaciones: readonly LiquidacionContratoPila[];
  /** Empleados del mes, ya en el orden de la consulta. */
  empleados: readonly EmpleadoPila[];
  novedades: readonly NovedadPila[];
  /** Entidades de los empleados, ordenadas por tipo y descripción. */
  entidades: readonly EntidadPila[];
}

export interface AportesEmpleadoPila {
  nombre: string;
  pension: number;
  caja: number;
  arl: number;
  lineas: number;
  /** Días por novedad; no está si el empleado no tuvo novedades. */
  novedades?: Partial<Record<TipoNovedadPila, number>>;
}

export interface ResumenPila {
  cotizantes: number;
  lineas: number;
  total_ibc: number;
  periodo_pension: string;
  periodo_salud: string;
}

export interface ResultadoPila {
  ok: boolean;
  txt?: string;
  nombre_archivo?: string;
  avisos: string[];
  faltan_codigos?: number[];
  borrador?: boolean;
  aportes_empleador?: { pension: number; caja: number; arl: number };
  aportes_por_empleado?: Record<number, AportesEmpleadoPila>;
  /**
   * Valor de la planilla por entidad (rowid del diccionario), ya redondeado como en el archivo:
   * AFP = pensión + fondo de solidaridad; EPS, ARL y caja su aporte. Lo usa "Pagar según PILA"
   * (las 'lineas' de PilaArchivo::generar agrupadas por afp/eps/arl/caja). No va en la respuesta.
   */
  por_entidad?: AportesPorEntidadPila;
  resumen: ResumenPila | null;
}

export interface AportesPorEntidadPila {
  entidades: Array<{ id: number; code: string; nombre: string; valor: Decimal }>;
  /** Aportes de empleados sin entidad asignada, por tipo. */
  sinEntidad: Array<{ code: string; valor: Decimal }>;
  /** SENA + ICBF de la planilla (la nómina no los causa). */
  parafiscales: Decimal;
}

const DOCE = dec('0.12');
const CIEN = dec(100);
const CIEN_MIL_CENTAVOS = 10000n;

/** Primer y último día del mes. */
export function limitesMes(anio: number, mes: number): { ini: string; fin: string } {
  const m = String(mes).padStart(2, '0');
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return { ini: `${anio}-${m}-01`, fin: `${anio}-${m}-${String(ultimo).padStart(2, '0')}` };
}

/** Días de un rango dentro del mes en base 30 (el 31 no cuenta; el último día de febrero completa a 30). */
export function dias30(desde: string, hasta: string, finMes: string): number {
  const d1 = Math.min(30, Number(desde.slice(8, 10)));
  const d2 = hasta === finMes ? 30 : Math.min(30, Number(hasta.slice(8, 10)));
  return Math.max(0, d2 - d1 + 1);
}

/** Centavos enteros de un valor redondeado a 2 decimales. */
const centavos = (v: Decimal): bigint =>
  BigInt(v.redondear(2).multiplicar(CIEN).redondear(0).toString());

/** `ceil(round(v, 2))`: IBC al peso superior. */
export function pesoSuperior(v: Decimal): Decimal {
  const c = centavos(v);
  const q = c / 100n;
  const r = c % 100n;
  return dec(String(r > 0n ? q + 1n : q));
}

/** Aporte a la centena superior; 0 si no es positivo. */
export function redondeoAporte(v: Decimal): Decimal {
  if (!v.mayorQue(CERO)) return CERO;
  const c = centavos(v);
  const q = c / CIEN_MIL_CENTAVOS;
  const r = c % CIEN_MIL_CENTAVOS;
  return dec(String((r > 0n ? q + 1n : q) * 100n));
}

/** Fondo de solidaridad pensional por IBC: [solidaridad, subsistencia]. */
export function tasasFsp(ibc: Decimal, smmlv: Decimal): [Decimal, Decimal] {
  const total = tasaFondoSolidaridad(ibc, smmlv);
  if (!total.mayorQue(CERO)) return [CERO, CERO];
  const sol = dec('0.005');
  return [sol, total.restar(sol)];
}

/** Clase de riesgo ARL (1 a 5) a partir de la tarifa en %. */
export function claseRiesgo(tarifaPct: Decimal): number {
  if (!tarifaPct.mayorQue(CERO)) return 1;
  const topes: Array<[number, string]> = [
    [1, '0.6'],
    [2, '1.2'],
    [3, '2.6'],
    [4, '4.5'],
  ];
  for (const [clase, tope] of topes) if (!tarifaPct.mayorQue(dec(tope))) return clase;
  return 5;
}

/**
 * Número de documento como `(string)(int)` del PHP: la columna cedula es numérica (double), así
 * que llega como "1010203041" o "1010203041.0"; '' si no hay (o es 0).
 */
export function numeroDocumento(cedula: string): string {
  const entero = cedula.trim().split('.')[0].replace(/^0+/, '');
  return /^\d+$/.test(entero) ? entero : '';
}

/** Tipo de novedad por el nombre de la licencia: no remunerada → SLN; maternidad/paternidad → LMA. */
export function tipoLicencia(nombre: string): TipoNovedadPila {
  const l = sinTildes(nombre).toLowerCase();
  if (l.includes('no remunerada')) return 'SLN';
  if (l.includes('maternidad') || l.includes('paternidad')) return 'LMA';
  return 'LR';
}

interface Segmento {
  tipo: TipoNovedadPila | '';
  dias: number;
  desde?: string;
  hasta?: string;
  ibc: Decimal;
  ibcCcf: Decimal;
}

const suma = (xs: readonly Decimal[]): Decimal => xs.reduce((a, b) => a.sumar(b), CERO);

/** Genera la planilla del mes. */
export function generarPila(e: EntradaPila): ResultadoPila {
  if (e.status === 0) return { ok: false, avisos: ['No hay nómina en ese mes.'], resumen: null };
  const cfg = e.config;
  const { ini, fin: finMes } = limitesMes(e.anio, e.mes);
  const smmlv = e.smmlv;
  const minDiario = (dias: number) => proporcion(smmlv, dias, 30);
  const tasasCero = { cesantias: CERO, intereses: CERO, prima: CERO, vacaciones: CERO };
  const aportesCero = {
    tasas: { salud: CERO, sena: CERO, icbf: CERO },
    empresaExonerada: false,
    smmlv,
  };

  const filasPorUsuario = new Map<number, FilaNominaPila[]>();
  for (const f of e.filas) {
    const l = filasPorUsuario.get(f.idUsuario) ?? [];
    l.push(f);
    filasPorUsuario.set(f.idUsuario, l);
  }
  const liqs = new Map<number, LiquidacionContratoPila>();
  for (const l of e.liquidaciones) liqs.set(l.idUsuario, l); // la última del mes
  const novs = new Map<number, NovedadPila[]>();
  for (const n of e.novedades) {
    const l = novs.get(n.idUsuario) ?? [];
    l.push(n);
    novs.set(n.idUsuario, l);
  }
  for (const l of novs.values())
    l.sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : 0));

  const avisos: string[] = [];
  const faltaCodigo = new Set<number>();
  const usoArl = new Map<string, number>();
  const lineas: LineaPila[] = [];
  const aportes = { pension: CERO, caja: CERO, arl: CERO };
  const nombresEntidad = new Map(e.entidades.map((x) => [x.id, x.descripcion.trim()]));
  const porEntidad = new Map<
    number,
    { id: number; code: string; nombre: string; valor: Decimal }
  >();
  const sinEntidad = new Map<string, Decimal>();
  let parafiscales = CERO;
  const porEmpleado = new Map<
    number,
    {
      nombre: string;
      pension: Decimal;
      caja: Decimal;
      arl: Decimal;
      lineas: number;
      novedades: Partial<Record<TipoNovedadPila, number>>;
    }
  >();

  // Orden por número de documento, como el archivo del operador
  const pad = (c: string) => numeroDocumento(c).padStart(16, '0');
  const empleados = [...e.empleados].sort((a, b) =>
    pad(a.cedula) < pad(b.cedula) ? -1 : pad(a.cedula) > pad(b.cedula) ? 1 : 0,
  );

  for (const emp of empleados) {
    const uid = emp.id;
    const nombre = `${emp.nombres} ${emp.apellidos}`.trim();
    const cedula = numeroDocumento(emp.cedula);
    if (cedula === '') {
      avisos.push(`${nombre} no tiene número de documento.`);
      continue;
    }

    // Totales del mes desde las nóminas
    let base = CERO;
    let vacValor = CERO;
    let licValor = CERO;
    let incValor = CERO;
    let vacComp = CERO;
    let bonoNs = CERO;
    let auxNs = CERO;
    let diasDescansoVac = 0;
    const filas = filasPorUsuario.get(uid) ?? [];
    for (const f of filas) {
      const c = provisionFila(
        { ...f, arl: CERO, pensionado: emp.pensionado, salarioMensual: f.basico },
        tasasCero,
        aportesCero,
      );
      base = base.sumar(c.baseAportes);
      vacValor = vacValor.sumar(c.vacacionesDisfrutadas);
      vacComp = vacComp.sumar(c.vacacionesCompensadas);
      bonoNs = bonoNs.sumar(f.bonoOcasional);
      auxNs = auxNs.sumar(f.auxiliosNs);
      diasDescansoVac += f.diasDescansoVacaciones;
      licValor = licValor.sumar(f.licencias);
      incValor = incValor.sumar(f.incapacidades);
    }
    // Ley 1393 de 2010 art. 30: lo no salarial que pase del 40 % del total de la remuneración es
    // IBC de salud, pensión y ARL. La nómina no lo suma: se avisa.
    const noSal = bonoNs.sumar(auxNs);
    if (bonoNs.mayorQue(CERO)) {
      const totalRem = base.restar(auxNs).sumar(noSal);
      const exceso = noSal.restar(dec('0.4').multiplicar(totalRem)).restar(auxNs);
      if (exceso.mayorQue(dec(1))) {
        avisos.push(
          `${nombre}: los pagos no salariales del mes (${fmtPesos(noSal)}) superan el 40 % de su remuneración (` +
            `${fmtPesos(totalRem)}); ${fmtPesos(exceso)} deberían sumar al IBC de salud, pensión y ARL ` +
            '(Ley 1393 de 2010, art. 30). La planilla no lo incluye: revísalo antes de pagarla.',
        );
      }
    }

    // Liquidación de contrato del mes: su IBC se suma a lo de las nóminas y el retiro se toma de
    // su fecha. Sus vacaciones compensadas solo suman al IBC CCF (caja, SENA, ICBF).
    const lc = liqs.get(uid) ?? null;
    let fRet = emp.fechaRetiro;
    if (lc) {
      base = base.sumar(lc.ibc);
      vacComp = vacComp.sumar(lc.vacaciones);
      licValor = licValor.sumar(lc.licencias);
      incValor = incValor.sumar(lc.incapacidades);
      if (fRet !== lc.fechaRetiro) {
        if (fRet !== '') {
          avisos.push(
            `${nombre}: la fecha de retiro de su ficha (${fRet}) no coincide con la de su liquidación de contrato (${lc.fechaRetiro}); se usa la de la liquidación.`,
          );
        }
        fRet = lc.fechaRetiro;
      }
    }

    // Días del contrato dentro del mes
    const fIng = emp.fechaIngreso;
    const desde = fIng && fIng > ini ? fIng : ini;
    const hasta = fRet && fRet < finMes ? fRet : finMes;
    const diasContrato = dias30(desde, hasta, finMes);
    const ing = !!fIng && fIng >= ini && fIng <= finMes;
    const ret = !!fRet && fRet >= ini && fRet <= finMes;

    // Salario del mes: el de la última nómina; sin nómina (solo liquidación), el de la ficha
    const salario = filas.length > 0 ? filas[filas.length - 1].basico : emp.salarioFicha;
    const proporcional = (dias: number) => proporcion(maximo(salario, smmlv), dias, 30);
    const pensionado = emp.pensionado;
    const exonerado = e.empresaExonerada && dec(10).multiplicar(smmlv).mayorQue(salario);
    const tarifaArlPct = emp.tarifaArlPct;

    // Segmentos: novedades del mes y el resto como días normales
    const segmentos: Segmento[] = [];
    let diasNov = 0;
    for (const n of novs.get(uid) ?? []) {
      const d1 = n.desde > desde ? n.desde : desde;
      const d2 = n.hasta < hasta ? n.hasta : hasta;
      if (d1 > d2) continue;
      const dias = dias30(d1, d2, finMes);
      if (dias <= 0) continue;
      diasNov += dias;
      segmentos.push({ tipo: n.tipo, dias, desde: d1, hasta: d2, ibc: CERO, ibcCcf: CERO });
    }
    const diasNormal = Math.max(0, diasContrato - diasNov);
    if (diasNov > diasContrato) {
      avisos.push(
        `${nombre} tiene más días de novedades (${diasNov}) que días en el mes (${diasContrato}).`,
      );
    }

    // IBC de las novedades: vacaciones y licencias remuneradas con lo pagado, con piso de salario
    // mínimo proporcional; el resto con el salario
    const esVacLr = (t: string) => t === 'VAC' || t === 'LR';
    const diasVacLr = segmentos.reduce((a, s) => a + (esVacLr(s.tipo) ? s.dias : 0), 0);
    const pagadoVacLr = vacValor.sumar(licValor);
    for (const s of segmentos) {
      if (esVacLr(s.tipo)) {
        s.ibc =
          pagadoVacLr.mayorQue(CERO) && diasVacLr > 0
            ? maximo(minDiario(s.dias), proporcion(pagadoVacLr, s.dias, diasVacLr))
            : proporcional(s.dias);
        s.ibcCcf = s.ibc;
      } else {
        s.ibc = proporcional(s.dias);
        s.ibcCcf = CERO;
      }
    }
    const pagadoNormal = base.restar(vacValor).restar(licValor).restar(incValor);
    let ibcNormal = maximo(pagadoNormal, minDiario(diasNormal));
    // El IBC total (sin las SLN, que no tienen pago) no puede superar la base de aportes del mes:
    // el exceso (redondeos del salario proporcional en incapacidades) sale de los días normales
    const ibcNovPagadas = suma(segmentos.map((s) => (s.tipo === 'SLN' ? CERO : s.ibc)));
    if (diasNormal > 0 && ibcNormal.sumar(ibcNovPagadas).mayorQue(base)) {
      ibcNormal = maximo(minDiario(diasNormal), base.restar(ibcNovPagadas));
    }
    if (diasNormal > 0) {
      // Las vacaciones compensadas no son IBC de salud/pensión/ARL pero sí de CCF y parafiscales
      segmentos.unshift({
        tipo: '',
        dias: diasNormal,
        ibc: ibcNormal,
        ibcCcf: ibcNormal.sumar(vacComp),
      });
    } else if (pagadoNormal.mayorQue(dec(1))) {
      avisos.push(
        `${nombre} tiene pagos de nómina sin días normales en el mes: revisa sus novedades.`,
      );
    }
    // Sin días normales (p. ej. retirado estando en incapacidad o licencia): las compensadas van
    // igual al IBC CCF, en la primera línea (la del retiro)
    if (diasNormal <= 0 && vacComp.mayorQue(CERO)) {
      if (segmentos.length > 0) segmentos[0].ibcCcf = segmentos[0].ibcCcf.sumar(vacComp);
      else {
        avisos.push(
          `${nombre} tiene vacaciones compensadas (${fmtPesos(vacComp)}) sin días en el mes: no hay línea donde reportarlas a la caja.`,
        );
      }
    }
    if (segmentos.length === 0) continue;

    // Datos fijos del cotizante
    const cod = {
      afp: emp.codigoAfp.trim(),
      eps: emp.codigoEps.trim(),
      caja: emp.codigoCaja.trim(),
      arl: emp.codigoArl.trim(),
    };
    const requeridas: Array<[string, number, string, boolean]> = [
      ['AFP', emp.idAfp, cod.afp, !pensionado],
      ['EPS', emp.idEps, cod.eps, true],
      ['CAJA DE COMPENSACIÓN', emp.idCaja, cod.caja, true],
      ['ARL', emp.idArl, cod.arl, true],
    ];
    for (const [nombreEntidad, id, codigo, requerido] of requeridas) {
      if (!requerido) continue;
      if (!id) avisos.push(`${nombre} no tiene ${nombreEntidad} asignada.`);
      else if (codigo === '') faltaCodigo.add(id);
    }
    if (cod.arl !== '') usoArl.set(cod.arl, (usoArl.get(cod.arl) ?? 0) + 1);
    if (!tarifaArlPct.mayorQue(CERO)) avisos.push(`${nombre} no tiene riesgo ARL asignado.`);
    const depto = String(Math.trunc(Number(emp.departamento) || 0)).padStart(2, '0');
    const mpio = String(Math.trunc(Number(emp.ciudad) || 0))
      .padStart(5, '0')
      .slice(-3);
    if (vacio(emp.departamento) || vacio(emp.ciudad)) {
      avisos.push(`${nombre} no tiene departamento o municipio.`);
    }
    const [ap1, ap2] = partirNombre(emp.apellidos);
    const [no1, no2] = partirNombre(emp.nombres);
    if (emp.tipoContrato === 107) {
      avisos.push(
        `${nombre} tiene contrato de aprendizaje: revisa en el operador el tipo de cotizante (12 o 19).`,
      );
    }
    // Salario variable: lo devengado en días normales supera el salario proporcional (horas extra,
    // recargos, comisiones). Esa línea lleva VST y todas las del empleado, tipo V. Los domingos y
    // festivos dentro de unas vacaciones disfrutadas se pagan con el salario: no son variable.
    const hayVariable =
      diasNormal > 0 &&
      ibcNormal.mayorQue(proporcion(salario, diasNormal + diasDescansoVac, 30).sumar(dec(1)));
    const tipoSalario = hayVariable ? 'V' : 'F';

    // Los aportes de la liquidación deben ser los que causó su nota contable
    if (lc && (lc.ibc.mayorQue(CERO) || lc.vacaciones.mayorQue(CERO))) {
      const ibcLc = lc.ibc;
      const sln = suma(segmentos.map((x) => (x.tipo === 'SLN' ? x.ibc : CERO)));
      const noNeg = (v: Decimal) => maximo(CERO, v);
      const esperados: Array<[string, Decimal, Decimal]> = [
        // + días SLN del mes (la liquidación también los causa)
        [
          'pensión del empleador',
          pensionado ? CERO : ibcLc.sumar(sln).multiplicar(DOCE),
          lc.pensionEmpleador,
        ],
        [
          'caja de compensación',
          noNeg(ibcLc.restar(lc.incapacidades).sumar(lc.vacaciones)).multiplicar(e.tasas.caja),
          lc.caja,
        ],
        [
          'ARL',
          noNeg(ibcLc.restar(lc.incapacidades).restar(lc.licencias))
            .multiplicar(tarifaArlPct)
            .dividir(CIEN),
          lc.arl,
        ],
        ['salud del empleado', ibcLc.multiplicar(TASAS_LEGALES.SALUD_EMPLEADO), lc.salud],
        [
          'pensión del empleado',
          pensionado ? CERO : ibcLc.multiplicar(TASAS_LEGALES.PENSION_EMPLEADO),
          lc.pension,
        ],
      ];
      for (const [concepto, planilla, nota] of esperados) {
        if (aPesos(planilla).restar(aPesos(nota)).absoluto().mayorQue(CIEN)) {
          avisos.push(
            `${nombre}: la ${concepto} de la liquidación de contrato en la planilla (${fmtPesos(planilla)}) no coincide con la que causó la nota contable (${fmtPesos(nota)}).`,
          );
        }
      }
    }

    let primera = true;
    for (const s of segmentos) {
      const t = s.tipo;
      const ibc = pesoSuperior(s.ibc);
      const ibcCcf = pesoSuperior(s.ibcCcf);
      const esIncLic = t === 'IGE' || t === 'IRL' || t === 'LMA';
      // Pensión: 16 % (en suspensión, solo la parte del empleador); pensionados no cotizan
      const tarPen = pensionado ? CERO : dec(t === 'SLN' ? '0.12' : '0.16');
      // Salud: 4 % si el empleado está exonerado (Art. 114-1 E.T.), 12,5 % si no; en suspensión, solo la del empleador
      const tarSal =
        t === 'SLN' ? (exonerado ? CERO : dec('0.085')) : dec(exonerado ? '0.04' : '0.125');
      // ARL solo sobre días trabajados; en incapacidades y licencias de maternidad no hay IBC de ARL
      const tarArl = t === '' ? tarifaArlPct.dividir(CIEN) : CERO;
      const ibcArl = esIncLic || t === 'SLN' ? CERO : ibc;
      // CCF y parafiscales: días trabajados y vacaciones/licencias remuneradas
      const conCcf = ibcCcf.mayorQue(CERO);
      const tarCcf = conCcf ? e.tasas.caja : CERO;
      const tarSena = !exonerado && conCcf ? e.tasas.sena : CERO;
      const tarIcbf = !exonerado && conCcf ? e.tasas.icbf : CERO;
      const [fspSol, fspSub] = t === '' && !pensionado ? tasasFsp(ibc, smmlv) : [CERO, CERO];
      const rango = (tipos: string[]) =>
        tipos.includes(t) ? ([s.desde ?? '', s.hasta ?? ''] as const) : null;

      lineas.push({
        tipoDoc: TIPO_DOC[emp.tipoDocumento] ?? 'CC',
        numDoc: cedula,
        tipoCotizante: emp.tipoContrato === 107 ? '12' : '01',
        subtipo: pensionado ? '01' : '00',
        pensionado,
        depto,
        mpio,
        apellido1: ap1,
        apellido2: ap2,
        nombre1: no1,
        nombre2: no2,
        ING: primera && ing,
        RET: primera && ret,
        VST: t === '' && hayVariable,
        SLN: t === 'SLN',
        IGE: t === 'IGE',
        LMA: t === 'LMA',
        VAC: t === 'VAC' ? 'X' : t === 'LR' ? 'L' : '',
        IRL: t === 'IRL' ? s.dias : 0,
        afp: pensionado ? '' : cod.afp,
        eps: cod.eps,
        ccf: cod.caja,
        dias: s.dias,
        salario: aPesos(salario),
        tipoSalario,
        ibcPension: pensionado ? CERO : ibc,
        ibcSalud: ibc,
        ibcArl,
        ibcCcf,
        tarifaPension: tarPen,
        cotizacionPension: redondeoAporte(ibc.multiplicar(tarPen)),
        fspSolidaridad: redondeoAporte(ibc.multiplicar(fspSol)),
        fspSubsistencia: redondeoAporte(ibc.multiplicar(fspSub)),
        tarifaSalud: tarSal,
        cotizacionSalud: redondeoAporte(ibc.multiplicar(tarSal)),
        tarifaArl: tarArl,
        centroTrabajo: cfg.centroTrabajo,
        cotizacionArl: redondeoAporte(ibcArl.multiplicar(tarArl)),
        tarifaCcf: tarCcf,
        valorCcf: redondeoAporte(ibcCcf.multiplicar(tarCcf)),
        tarifaSena: tarSena,
        valorSena: redondeoAporte(ibcCcf.multiplicar(tarSena)),
        tarifaIcbf: tarIcbf,
        valorIcbf: redondeoAporte(ibcCcf.multiplicar(tarIcbf)),
        ibcOtros: tarSena.sumar(tarIcbf).mayorQue(CERO) ? ibcCcf : CERO,
        exonerado,
        codigoArl: cod.arl,
        claseRiesgo: claseRiesgo(tarifaArlPct),
        fechaIngreso: primera && ing ? fIng : '',
        fechaRetiro: primera && ret ? fRet : '',
        fechasSln: rango(['SLN']),
        fechasIge: rango(['IGE']),
        fechasLma: rango(['LMA']),
        fechasVac: rango(['VAC', 'LR']),
        fechasIrl: rango(['IRL']),
        horas: t === '' ? Math.round(s.dias * cfg.horasDia) : 0,
        actividad: cfg.actividadArl,
      });
      // Valor de la planilla por entidad (Pagar según PILA)
      const ultima = lineas[lineas.length - 1];
      const porTipo: Array<[string, number, Decimal]> = [
        [
          'AFP',
          pensionado ? 0 : emp.idAfp,
          ultima.cotizacionPension.sumar(ultima.fspSolidaridad).sumar(ultima.fspSubsistencia),
        ],
        ['EPS', emp.idEps, ultima.cotizacionSalud],
        ['ARL', emp.idArl, ultima.cotizacionArl],
        ['CAJA', emp.idCaja, ultima.valorCcf],
      ];
      for (const [code, id, v] of porTipo) {
        if (!v.mayorQue(CERO)) continue;
        if (!(id > 0)) {
          sinEntidad.set(code, (sinEntidad.get(code) ?? CERO).sumar(v));
          continue;
        }
        const pe = porEntidad.get(id) ?? {
          id,
          code,
          nombre: nombresEntidad.get(id) ?? '',
          valor: CERO,
        };
        pe.code = code;
        pe.valor = pe.valor.sumar(v);
        porEntidad.set(id, pe);
      }
      parafiscales = parafiscales.sumar(ultima.valorSena).sumar(ultima.valorIcbf);
      // Parte del empleador (sin redondear), para cuadrar contra Provisiones
      const pen = tarPen.mayorQue(CERO) ? ibc.multiplicar(DOCE) : CERO;
      const caja = ibcCcf.multiplicar(tarCcf);
      const arl = ibcArl.multiplicar(tarArl);
      aportes.pension = aportes.pension.sumar(pen);
      aportes.caja = aportes.caja.sumar(caja);
      aportes.arl = aportes.arl.sumar(arl);
      const pe = porEmpleado.get(uid) ?? {
        nombre,
        pension: CERO,
        caja: CERO,
        arl: CERO,
        lineas: 0,
        novedades: {},
      };
      pe.pension = pe.pension.sumar(pen);
      pe.caja = pe.caja.sumar(caja);
      pe.arl = pe.arl.sumar(arl);
      pe.lineas += 1;
      if (t !== '') pe.novedades[t] = (pe.novedades[t] ?? 0) + s.dias;
      porEmpleado.set(uid, pe);
      primera = false;
    }
  }

  // Entidades sin código PILA
  for (const ent of e.entidades) {
    if (faltaCodigo.has(ent.id))
      avisos.push(`Falta el código PILA de ${ent.descripcion} (${ent.tipo}).`);
  }
  if (cfg.actividadArl === '')
    avisos.push('Falta el código de actividad económica para la ARL (7 dígitos).');

  // Encabezado (registro tipo 1)
  const nit = nitSinDv(e.siren);
  if (nit === '') avisos.push('La empresa no tiene NIT configurado.');
  let arlEmpresa = '';
  let maxUso = 0;
  for (const [codigo, n] of usoArl) {
    if (n > maxUso) {
      maxUso = n;
      arlEmpresa = codigo;
    }
  }
  const sig = e.mes === 12 ? [e.anio + 1, 1] : [e.anio, e.mes + 1];
  const periodoSalud = `${sig[0]}-${String(sig[1]).padStart(2, '0')}`;
  const totalIbcCcf = suma(lineas.map((l) => l.ibcCcf));
  const cotizantes = new Set(lineas.map((l) => l.numDoc)).size;
  const encabezado = registroEncabezado({
    razonSocial: e.razonSocial,
    nit,
    codigoArl: arlEmpresa,
    anio: e.anio,
    mes: e.mes,
    periodoSalud,
    cotizantes,
    totalIbcCcf,
    tipoAportante: cfg.tipoAportante,
  });
  const texto = [encabezado, ...lineas.map((l, i) => registroDetalle(l, i + 1))].join('\n');
  const n2 = (v: Decimal) => Number(v.redondear(2).toString());
  const n0 = (v: Decimal) => Number(aPesos(v).toString());
  return {
    ok: true,
    txt: texto,
    nombre_archivo: nombreArchivo(e.anio, e.mes, e.razonSocial),
    avisos: [...new Set(avisos)],
    faltan_codigos: [...faltaCodigo],
    borrador: e.status === 1,
    aportes_empleador: {
      pension: n0(aportes.pension),
      caja: n0(aportes.caja),
      arl: n0(aportes.arl),
    },
    aportes_por_empleado: Object.fromEntries(
      [...porEmpleado].map(([uid, p]) => [
        uid,
        {
          nombre: p.nombre,
          pension: n2(p.pension),
          caja: n2(p.caja),
          arl: n2(p.arl),
          lineas: p.lineas,
          ...(Object.keys(p.novedades).length > 0 ? { novedades: p.novedades } : {}),
        },
      ]),
    ),
    por_entidad: {
      entidades: [...porEntidad.values()],
      sinEntidad: [...sinEntidad].map(([code, valor]) => ({ code, valor })),
      parafiscales,
    },
    resumen: {
      cotizantes,
      lineas: lineas.length,
      total_ibc: n0(totalIbcCcf),
      periodo_pension: `${e.anio}-${String(e.mes).padStart(2, '0')}`,
      periodo_salud: periodoSalud,
    },
  };
}

/** `empty()` de PHP para un texto de la base. */
function vacio(v: string): boolean {
  return v === '' || v === '0';
}
