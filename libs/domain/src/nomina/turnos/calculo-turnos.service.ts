import { BadRequestException, Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { Decimal } from '@erp/shared';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import type { Festivos } from '../comun/calendario.js';
import { aniosEntre, diasEntre, esFecha, fechasEntre, lunesDe, masDias } from '../comun/fechas.js';
import { NovedadesPorDia } from '../comun/novedades-dia.js';
import { ParametrosNominaService } from '../comun/parametros-nomina.service.js';
import {
  type ConfiguracionRecargos,
  jornadaSemanalLegal,
  type NormasDia,
  normasEn,
} from '../recargos/normas.js';
import {
  clasificarExtraAprobada,
  type DominicalJornada,
  dominicalesEnJornada,
  type HorasPorTipo,
  LIMITE_HORAS_SEMANAL,
  type NormasTurnos,
  OPCIONES_RECARGOS_LEGADO,
  type OpcionesRecargos,
  rangosTurnoTrabajado,
  recargosTurnos,
  type TipoHora,
} from './recargos.js';
import { clasificarHorasManuales, type ManualesEmpleado } from './horas-manuales.reglas.js';
import {
  excesoConfirmadoPorDia,
  excesoPorDia,
  excesoSemanal,
  type SemanaExceso,
  type TramoExcesoConfirmado,
} from './exceso-semanal.reglas.js';
import { TurnosRepositorio } from './turnos.repositorio.js';
import { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';

/** Configuración de nómina y módulos que usa Turnos. */
export interface EntornoTurnos {
  tipoNomina: number;
  /** Ventana nocturna, jornada diaria y límite semanal en cada fecha (nomina/recargos). */
  normas: NormasTurnos;
  /** integrostime activo: un día solo cuenta si fichó completo. */
  exigirFicho: boolean;
  /** NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE. */
  exigirConfirmacion: boolean;
  /** Tablas opcionales instaladas. */
  registro: boolean;
  horasExtra: boolean;
  perfilesHorario: boolean;
}

/** Lo que recargos-rotativos devuelve por empleado (horas como texto decimal). */
export interface RecargosEmpleado {
  nocturna: string;
  dominical: string;
  dominicalNocturna: string;
  diurna: string;
  extraNocturna: string;
  dominicalExtra: string;
  dominicalExtraNocturna: string;
  diasSinConfirmar: number;
  dominicalJornada: DominicalJornada | null;
  manual: Record<TipoHora, string> | null;
  manualDetalle: Array<{
    fecha: string;
    codigo: string;
    desde: string;
    hasta: string;
    horas: string;
    tipos: Partial<Record<TipoHora, string>>;
    notas: string[];
  }>;
}

const txt = (d: Decimal | undefined) => (d ?? Decimal.CERO).toString();
const tiposTexto = (m: HorasPorTipo) =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.toString()])) as Partial<
    Record<TipoHora, string>
  >;

/** Máximo de días de un rango de cálculo (un año y algo, como el tope de getDominicalesEnJornada). */
export const MAX_DIAS_RANGO = 400;

/**
 * Normas de Turnos con las opciones dadas. Por omisión (OPCIONES_RECARGOS_LEGADO) la ventana
 * nocturna y las horas del mes son las de la configuración (con 21–6 y 240 si no están) y el límite
 * semanal 42 h: lo mismo que el PHP. Las normas se calculan una vez por fecha.
 */
export function normasTurnos(
  p: { noche: { inicio: string; fin: string }; horasMes: number },
  opciones: OpcionesRecargos,
): NormasTurnos {
  const config: ConfiguracionRecargos = opciones.normasLegalesPorFecha
    ? {}
    : {
        horaNocturnaInicio: Number(p.noche.inicio.slice(0, 2)),
        horaNocturnaFin: Number(p.noche.fin.slice(0, 2)),
        horasMes: p.horasMes,
      };
  const cache = new Map<string, NormasDia>();
  const en = (f: string) => {
    let n = cache.get(f);
    if (!n) {
      n = normasEn(f, config);
      cache.set(f, n);
    }
    return n;
  };
  return {
    nocheEn: (f) => en(f).noche,
    jornadaDiariaMinEn: (f) => Math.round((en(f).horasMes / 30) * 60),
    limiteSemanalEn: (lunes) =>
      opciones.limiteSemanalPorFecha ? jornadaSemanalLegal(lunes) : LIMITE_HORAS_SEMANAL,
    cortePorDia: opciones.cortePorDia,
  };
}

/**
 * Cálculos de Turnos que alimentan la liquidación (nomina_turnos.class.php: getRecargosRotativo,
 * getExcesoSemanal, getExcesoConfirmadoPorDia, getHorasManualesClasificadas, getEsLaborableEnRango;
 * nomina_horas_extra.class.php: getExtraAprobadaClasificada; nomina_jornada.class.php:
 * getDominicalesEnJornada). Solo lee.
 */
@Injectable()
export class CalculoTurnosService {
  /**
   * Reglas que la ley cambió y el equipo aún no decidió aplicar (docs/pendientes-equipo.md). Por
   * omisión, las del PHP.
   */
  opciones: OpcionesRecargos = OPCIONES_RECARGOS_LEGADO;

  constructor(
    private readonly repo: TurnosRepositorio,
    private readonly periodos: TurnosPeriodoRepositorio,
    private readonly base: BaseNominaRepositorio,
    private readonly parametros: ParametrosNominaService,
  ) {}

  async entorno(ej: LegacyEjecutor = this.repo.ejecutorLectura()): Promise<EntornoTurnos> {
    const [p, tablas] = await Promise.all([
      this.parametros.parametros(),
      this.base.tablasExistentes(
        ['integrostime_registro', 'integrostime_horas_extra', 'iac_schedule_segment'],
        ej,
      ),
    ]);
    return {
      tipoNomina: p.tipoNomina,
      normas: normasTurnos(p, this.opciones),
      exigirFicho: p.integrostimeActivo,
      exigirConfirmacion: p.exigirConfirmacionFichaje,
      registro: tablas.has('integrostime_registro'),
      horasExtra: tablas.has('integrostime_horas_extra'),
      perfilesHorario: tablas.has('iac_schedule_segment'),
    };
  }

  async festivos(
    inicio: string,
    fin: string,
    ej: LegacyEjecutor = this.repo.ejecutorLectura(),
  ): Promise<Festivos> {
    return this.base.festivos(aniosEntre(inicio, fin), ej);
  }

  /** Novedades por día de esos empleados (getPeriodDayBreakdown, solo lo que usa Turnos). */
  async novedades(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ej: LegacyEjecutor = this.repo.ejecutorLectura(),
  ): Promise<NovedadesPorDia> {
    return new NovedadesPorDia(await this.base.novedadesPeriodo(ids, inicio, fin, ej), inicio, fin);
  }

  /**
   * Exceso semanal de cada empleado en las semanas (lunes a domingo) que tocan [inicio, fin]
   * (getExcesoSemanal).
   */
  async excesoSemanal(
    ids: readonly number[],
    inicio: string,
    fin: string,
    entorno?: EntornoTurnos,
  ): Promise<Map<number, Map<string, SemanaExceso>>> {
    const ej = this.repo.ejecutorLectura();
    const limpios = [...new Set(ids.filter((i) => i > 0))];
    if (limpios.length === 0) return new Map();
    const e = entorno ?? (await this.entorno(ej));
    const lunes = lunesDe(inicio);
    const domingo = masDias(lunesDe(fin), 6);
    const filas = await this.periodos.turnosLaborables(ej, limpios, lunes, domingo, {
      conHorario: false,
      conRegistro: e.registro,
    });
    if (filas.length === 0) return new Map();
    const [novedades, confirmaciones] = await Promise.all([
      this.novedades(limpios, lunes, domingo, ej),
      this.periodos.confirmacionesExceso(ej, limpios, lunes, domingo),
    ]);
    return excesoSemanal(filas, novedades, e.exigirFicho, confirmaciones, e.normas.limiteSemanalEn);
  }

  /** Exceso confirmado que cae en [inicio, fin], por empleado y día (getExcesoConfirmadoPorDia). */
  async excesoConfirmadoPorDia(
    ids: readonly number[],
    inicio: string,
    fin: string,
    entorno: EntornoTurnos,
    festivos: Festivos,
  ): Promise<Map<number, TramoExcesoConfirmado[]>> {
    const guardados = await this.periodos.excesosConHoras(
      this.repo.ejecutorLectura(),
      ids,
      masDias(inicio, -6),
      fin,
    );
    if (guardados.length === 0) return new Map();
    const semanas = guardados.map((g) => g.semana).sort();
    const actual = await this.excesoSemanal(
      [...new Set(guardados.map((g) => g.idUsuario))],
      semanas[0],
      masDias(semanas[semanas.length - 1], 6),
      entorno,
    );
    return excesoConfirmadoPorDia(guardados, actual, inicio, fin, festivos, entorno.normas);
  }

  /** ¿Es laborable el turno de cada rotativo y día? (getEsLaborableEnRango). */
  esLaborableEnRango(
    ids: readonly number[],
    inicio: string,
    fin: string,
    ignorarNovedades = false,
  ): Promise<Map<number, Map<string, boolean>>> {
    return this.base.laborablesTurnos(ids, inicio, fin, ignorarNovedades);
  }

  /** Domingos y festivos dentro de la jornada de cada empleado (getDominicalesEnJornada). */
  async dominicalesEnJornada(
    ids: readonly number[],
    inicio: string,
    fin: string,
    entorno: EntornoTurnos,
    festivos: Festivos,
  ): Promise<Map<number, DominicalJornada>> {
    const ej = this.repo.ejecutorLectura();
    const [empleados, horario] = await Promise.all([
      this.base.jornadas(ids, ej),
      this.repo.diasHorario(ej, ids, entorno.perfilesHorario),
    ]);
    const rotativos = ids.filter((i) => empleados.get(i)?.esRotativo);
    const [turnosDia, turnoNombre] = await Promise.all([
      this.base.laborablesTurnos(rotativos, inicio, fin, false, ej),
      this.base.nombresTurnos(rotativos, inicio, fin, ej),
    ]);
    const fechas = fechasEntre(inicio, fin).slice(0, MAX_DIAS_RANGO);
    return dominicalesEnJornada(ids, empleados, horario, turnosDia, fechas, festivos, turnoNombre);
  }

  /**
   * Recargos de los rotativos para el liquidador (recargos-rotativos): recargo nocturno/dominical
   * del turno, horas extra aprobadas, si los domingos son parte de la jornada y las horas
   * manuales con el exceso semanal confirmado. Solo de los empleados pedidos.
   */
  async recargosRotativos(cuerpo: unknown): Promise<Record<string, RecargosEmpleado>> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(c.fk_users)
      ? [
          ...new Set(
            c.fk_users.map((v) => Math.trunc(Number(v))).filter((v) => Number.isFinite(v) && v > 0),
          ),
        ]
      : [];
    if (ids.length === 0 || !c.inicio || !c.fin) {
      throw new BadRequestException({ error: 'fk_users, inicio y fin requeridos' });
    }
    const { inicio, fin } = rangoValido(c.inicio, c.fin);
    const ej = this.repo.ejecutorLectura();
    const entorno = await this.entorno(ej);
    const festivos = await this.festivos(inicio, fin, ej);

    const excesos = await this.excesoConfirmadoPorDia(ids, inicio, fin, entorno, festivos);
    const [filas, novedades, extra, dominical, manuales] = await Promise.all([
      this.periodos.turnosLaborables(ej, ids, inicio, fin, {
        conHorario: true,
        conRegistro: entorno.registro,
      }),
      this.novedades(ids, inicio, fin, ej),
      entorno.horasExtra
        ? this.periodos.extraAprobadas(ej, ids, inicio, fin, true)
        : Promise.resolve([]),
      this.dominicalesEnJornada(ids, inicio, fin, entorno, festivos),
      this.horasManuales(ids, inicio, fin, entorno, festivos, excesos),
    ]);
    const recargos = recargosTurnos(filas, {
      exigirFicho: entorno.exigirFicho,
      exigirConfirmacion: entorno.exigirConfirmacion,
      normas: entorno.normas,
      festivos,
      novedades,
      exceso: excesoPorDia(excesos),
    });
    // Lo aprobado dentro del turno trabajado ya lo paga el salario: no se paga otra vez como extra
    const extraPorUsuario = clasificarExtraAprobada(
      extra,
      festivos,
      entorno.normas,
      rangosTurnoTrabajado(filas, { exigirFicho: entorno.exigirFicho, novedades }),
    );

    const out: Record<string, RecargosEmpleado> = {};
    for (const id of ids) {
      const r = recargos.get(id);
      const e = extraPorUsuario.get(id) ?? {};
      const m = manuales.get(id);
      out[String(id)] = {
        nocturna: txt(r?.nocturna),
        dominical: txt(r?.dominical),
        dominicalNocturna: txt(r?.dominicalNocturna),
        diurna: txt(e.diurna),
        extraNocturna: txt(e.extraNocturna),
        dominicalExtra: txt(e.dominicalExtra),
        dominicalExtraNocturna: txt(e.dominicalExtraNocturna),
        diasSinConfirmar: r?.diasSinConfirmar ?? 0,
        dominicalJornada: dominical.get(id) ?? null,
        manual: m
          ? (Object.fromEntries(
              Object.entries(m.horas).map(([k, v]) => [k, v.toString()]),
            ) as Record<TipoHora, string>)
          : null,
        manualDetalle: (m?.detalle ?? []).map((d) => ({
          fecha: d.fecha,
          codigo: d.codigo,
          desde: d.desde,
          hasta: d.hasta,
          horas: d.horas.toString(),
          tipos: tiposTexto(d.tipos),
          notas: d.notas,
        })),
      };
    }
    return out;
  }

  /** Horas manuales clasificadas con el exceso semanal (getHorasManualesClasificadas). */
  private async horasManuales(
    ids: readonly number[],
    inicio: string,
    fin: string,
    entorno: EntornoTurnos,
    festivos: Festivos,
    excesos: Map<number, TramoExcesoConfirmado[]>,
  ): Promise<Map<number, ManualesEmpleado>> {
    const ej = this.repo.ejecutorLectura();
    const filas = await this.periodos.horasManuales(ej, ids, inicio, fin);
    // Hasta el día siguiente, por los rangos que cruzan la medianoche
    const aprobadas =
      filas.length > 0 && entorno.horasExtra
        ? await this.periodos.extraAprobadas(ej, ids, inicio, masDias(fin, 1), false)
        : [];
    // Las horas manuales de un festivo de otro año necesitan sus festivos
    const fest = filas.length > 0 ? await this.festivos(inicio, masDias(fin, 1), ej) : festivos;
    return clasificarHorasManuales(filas, aprobadas, excesos, {
      festivos: fest,
      normas: entorno.normas,
    });
  }
}

/** inicio y fin AAAA-MM-DD, en orden y sin pasar de MAX_DIAS_RANGO días. */
export function rangoValido(inicio: unknown, fin: unknown): { inicio: string; fin: string } {
  if (!esFecha(inicio) || !esFecha(fin)) {
    throw new BadRequestException({ error: 'inicio y fin deben ser fechas AAAA-MM-DD' });
  }
  if (fin < inicio) throw new BadRequestException({ error: 'fin no puede ser antes de inicio' });
  if (diasEntre(inicio, fin) > MAX_DIAS_RANGO) {
    throw new BadRequestException({ error: `El rango no puede pasar de ${MAX_DIAS_RANGO} días` });
  }
  return { inicio, fin };
}
