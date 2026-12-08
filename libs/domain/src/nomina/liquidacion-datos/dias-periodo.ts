import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { fechasEntre } from '../comun/fechas.js';
import { type JornadaEmpleado, reglaDiaLaborable } from '../comun/jornada-laboral.js';

/**
 * Vacaciones del período de nómina (getVacations de empleados.class.php). Las fechas, festivos,
 * la regla de días de descanso y el desglose día a día están en la base común (../comun).
 */

/**
 * Días laborables según Turnos de los rotativos (getEsLaborableEnRango sin novedades):
 * usuario → día → es_laborable. Un día sin asignación no está y se decide por la jornada.
 */
export type LaborablesTurnos = Map<number, Map<string, boolean>>;

/** Una vacación que toca el período (llx_vacaciones + la jornada del empleado). */
export interface VacacionPeriodo extends JornadaEmpleado {
  id: number;
  idUsuario: number;
  inicio: string;
  /** vuelve_vacaciones: último día de vacaciones (inclusive). */
  fin: string;
  trabajadas: boolean;
  /** valor_vacaciones y dias_vacaciones tal como están en la tabla. */
  valor: string | null;
  dias: string | null;
}

/** Anticipo de vacaciones con egreso validado (NominaVacacionesPagos::anticiposVigentes). */
export interface AnticipoVacacion {
  idEgreso: number;
  /** El anticipo pagó también los domingos / festivos de la vacación. */
  pagoDescansos: boolean;
}

export interface DetalleVacacion {
  fk_vacacion: number;
  ref: string;
  trabajadas: 0 | 1;
  anticipada: 0 | 1;
  fk_egreso: number | null;
  desde: string;
  hasta: string;
  dias_habiles_periodo: number;
  dias_vacacion: number;
  valor_trabajadas: string;
}

export interface VacacionesEmpleado {
  dias: number;
  dias_habiles: number;
  valor_vacaciones_trabajadas: string;
  dias_vacaciones_trabajadas: number;
  dias_habiles_anticipados: number;
  dias_descanso_anticipados: number;
  detalle: DetalleVacacion[];
  /** La vacación disfrutada del período (o la trabajada si no hay disfrutada). */
  fechas?: {
    fecha_inicio: string;
    fecha_fin: string;
    vacaciones_trabajadas: 0 | 1;
    valor_vacaciones: string | null;
  };
}

/** Referencia legible de una vacación (NominaVacacionesPagos::ref). */
export const refVacacion = (id: number) => `VAC-${String(id).padStart(5, '0')}`;

/** (int) de PHP sobre un DECIMAL en texto: trunca hacia cero. */
const enteroPhp = (v: string | null) => Math.trunc(Number(v ?? 0)) || 0;
const dinero = (v: string | null) => Decimal.desdeValorPhp(v ?? 0);

/**
 * Vacaciones de cada empleado en el período (getVacations, checkVacations del liquidador):
 *  - Disfrutadas: días calendario y hábiles (según la jornada o el turno del rotativo) dentro del
 *    período, sin los días con licencia (la licencia suspende las vacaciones). Un día no se cuenta
 *    dos veces si dos vacaciones se solapan.
 *  - Trabajadas (compensadas en dinero): no restan días; su valor se paga una sola vez, en el
 *    período donde inicia, salvo que ya se haya pagado por anticipado.
 *  - Anticipadas: los días se descuentan pero no se vuelven a pagar.
 */
export function vacacionesPeriodo(entrada: {
  inicio: string;
  fin: string;
  vacaciones: VacacionPeriodo[];
  anticipos: Map<number, AnticipoVacacion>;
  diasLicencia: Map<number, Set<string>>;
  turnos: LaborablesTurnos;
  festivos: Festivos;
}): Record<number, VacacionesEmpleado> {
  interface Acumulado {
    r: VacacionesEmpleado;
    valor: Decimal;
    calendario: Set<string>;
    habiles: Set<string>;
    habilesAnticipados: Set<string>;
    descansoAnticipados: Set<string>;
  }
  const acc = new Map<number, Acumulado>();
  for (const v of entrada.vacaciones) {
    let a = acc.get(v.idUsuario);
    if (!a) {
      a = {
        r: {
          dias: 0,
          dias_habiles: 0,
          valor_vacaciones_trabajadas: '0',
          dias_vacaciones_trabajadas: 0,
          dias_habiles_anticipados: 0,
          dias_descanso_anticipados: 0,
          detalle: [],
        },
        valor: Decimal.CERO,
        calendario: new Set(),
        habiles: new Set(),
        habilesAnticipados: new Set(),
        descansoAnticipados: new Set(),
      };
      acc.set(v.idUsuario, a);
    }
    const anticipo = entrada.anticipos.get(v.id);
    const desde = v.inicio > entrada.inicio ? v.inicio : entrada.inicio;
    const hasta = v.fin < entrada.fin ? v.fin : entrada.fin;
    const base = {
      fk_vacacion: v.id,
      ref: refVacacion(v.id),
      anticipada: anticipo ? 1 : 0,
      fk_egreso: anticipo ? anticipo.idEgreso : null,
      desde,
      hasta,
    } as const;
    const fechas = {
      fecha_inicio: desde,
      fecha_fin: hasta,
      vacaciones_trabajadas: v.trabajadas ? 1 : 0,
      valor_vacaciones: v.valor,
    } as const;

    if (v.trabajadas) {
      const pagaAqui = v.inicio >= entrada.inicio;
      if (pagaAqui && !anticipo) {
        a.valor = a.valor.sumar(dinero(v.valor));
        a.r.dias_vacaciones_trabajadas += enteroPhp(v.dias);
      }
      a.r.detalle.push({
        ...base,
        trabajadas: 1,
        dias_habiles_periodo: 0,
        dias_vacacion: pagaAqui ? enteroPhp(v.dias) : 0,
        valor_trabajadas: pagaAqui ? dinero(v.valor).toString() : '0',
      });
      a.r.fechas ??= fechas;
      continue;
    }

    const licencia = entrada.diasLicencia.get(v.idUsuario);
    const laborable = reglaDiaLaborable(
      v,
      entrada.festivos,
      v.esRotativo ? entrada.turnos.get(v.idUsuario) : undefined,
    );
    let habilesEsta = 0;
    for (const d of fechasEntre(desde, hasta)) {
      if (licencia?.has(d)) continue;
      const descanso = !laborable(d);
      a.calendario.add(d);
      if (descanso && anticipo?.pagoDescansos) a.descansoAnticipados.add(d);
      if (!descanso) {
        a.habiles.add(d);
        if (anticipo) a.habilesAnticipados.add(d);
        habilesEsta++;
      }
    }
    a.r.detalle.push({
      ...base,
      trabajadas: 0,
      dias_habiles_periodo: habilesEsta,
      dias_vacacion: enteroPhp(v.dias),
      valor_trabajadas: '0',
    });
    a.r.fechas = fechas;
  }
  const out: Record<number, VacacionesEmpleado> = {};
  for (const [u, a] of acc) {
    out[u] = {
      ...a.r,
      dias: a.calendario.size,
      dias_habiles: a.habiles.size,
      valor_vacaciones_trabajadas: a.valor.toString(),
      dias_habiles_anticipados: a.habilesAnticipados.size,
      dias_descanso_anticipados: a.descansoAnticipados.size,
    };
  }
  return out;
}

/** Semestre de una fecha 'YYYY-MM-DD' (1 = enero a junio). */
export const semestreDe = (dia: string): 1 | 2 => (Number(dia.slice(5, 7)) <= 6 ? 1 : 2);
