import { Decimal, Reloj } from '@erp/shared';
import { BadRequestException, Injectable } from '@nestjs/common';
import { CesantiasService } from '../cesantias/cesantias.service.js';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { aniosEntre, fechaPeriodoIso, fechasEntre } from '../comun/fechas.js';
import { desglosePeriodo, type TipoDiaDesglose } from '../comun/novedades-dia.js';
import { entero, texto } from '../comun/valores.js';
import {
  type AnticipoVacacion,
  type LaborablesTurnos,
  semestreDe,
  type VacacionesEmpleado,
  vacacionesPeriodo,
} from './dias-periodo.js';
import { d, type Objeto } from './liquidacion-datos.reglas.js';
import { LiquidacionDatosRepositorio } from './liquidacion-datos.repositorio.js';
import {
  type DatosRetencion,
  datosRetencion,
  diasLicenciaPeriodo,
  esContratoServicios,
  semestralDelPeriodo,
  ventanaLicencias,
} from './retencion.js';

/**
 * Novedades del período que consulta el liquidador: desglose de días, vacaciones, primas,
 * intereses de cesantías, festivos y datos de la retención en la fuente.
 */
@Injectable()
export class LiquidacionDatosPeriodoService {
  constructor(
    private readonly repo: LiquidacionDatosRepositorio,
    private readonly base: BaseNominaRepositorio,
    private readonly reloj: Reloj,
    private readonly cesantias: CesantiasService,
  ) {}

  /** Período dd/mm/yyyy obligatorio → [inicio, fin] ISO. */
  private periodo(inicio: unknown, fin: unknown): [string, string] {
    const a = fechaPeriodoIso(inicio);
    const b = fechaPeriodoIso(fin);
    if (!a || !b || a > b) {
      throw new BadRequestException({
        error: 'Período inválido: se esperan inicioPeriodo y finPeriodo en dd/mm/yyyy',
      });
    }
    return [a, b];
  }

  // ── Novedades del período ────────────────────────────────────────────────

  private festivosDe(inicio: string, fin: string) {
    return this.base.festivos(aniosEntre(inicio, fin));
  }

  /** Turnos de los rotativos, si el módulo de Turnos está instalado. */
  private async turnosDe(ids: number[], inicio: string, fin: string): Promise<LaborablesTurnos> {
    if (ids.length === 0) return new Map();
    const t = await this.base.tablasExistentes(['nomina_turnos_asignacion', 'nomina_turnos_tipo']);
    if (t.size < 2) return new Map();
    return this.base.laborablesTurnos(ids, inicio, fin, true);
  }

  /**
   * Desglose día a día de los empleados en el período (period-breakdown): trabajado, descanso,
   * vacaciones, incapacidad, licencia, inasistencia o permiso remunerado.
   */
  async desglose(consulta: Objeto): Promise<Record<number, Record<string, TipoDiaDesglose>>> {
    const crudos = String(texto(consulta.idUsers ?? consulta.idUser) ?? '').split(',');
    const ids = [...new Set(crudos.map((v) => entero(v.trim())).filter((v) => v > 0))];
    const inicio = fechaPeriodoIso(consulta.inicioPeriodo);
    const fin = fechaPeriodoIso(consulta.finPeriodo);
    if (ids.length === 0 || !inicio || !fin) return {};
    const jornadas = await this.base.jornadas(ids);
    const rotativos = ids.filter((u) => jornadas.get(u)?.esRotativo);
    const [turnos, festivos, novedades] = await Promise.all([
      this.turnosDe(rotativos, inicio, fin),
      this.festivosDe(inicio, fin),
      this.base.novedadesPeriodo(ids, inicio, fin),
    ]);
    return desglosePeriodo({ usuarios: ids, inicio, fin, jornadas, turnos, festivos, novedades });
  }

  /** Vacaciones de los empleados en el período (checkVacations). */
  async vacaciones(consulta: Objeto): Promise<Record<number, VacacionesEmpleado>> {
    const [inicio, fin] = this.periodo(consulta.inicioPeriodo, consulta.finPeriodo);
    const filas = await this.repo.vacacionesDelPeriodo(inicio, fin);
    if (filas.length === 0) return {};
    const usuarios = [...new Set(filas.map((f) => f.idUsuario))];
    const rotativos = [...new Set(filas.filter((f) => f.esRotativo).map((f) => f.idUsuario))];
    const tablas = await this.base.tablasExistentes([
      'nomina_vacaciones_pagos',
      'integros_comprobantes_egresos',
    ]);
    const anticipos = new Map<number, AnticipoVacacion>();
    if (tablas.size === 2) {
      const conDescanso = await this.base.columnaExiste('nomina_vacaciones_pagos', 'dias_descanso');
      for (const o of await this.repo.anticiposVacaciones(
        filas.map((f) => f.id),
        conDescanso,
      )) {
        anticipos.set(entero(o.fk_vacacion), {
          idEgreso: entero(o.fk_egreso),
          pagoDescansos: d(o.dias_descanso).mayorQue(Decimal.CERO),
        });
      }
    }
    const diasLicencia = new Map<number, Set<string>>();
    for (const l of await this.repo.diasConLicencia(usuarios, inicio, fin)) {
      const ini = texto(l.ini);
      const regreso = texto(l.regreso);
      if (!ini || !regreso || regreso <= ini) continue;
      const u = entero(l.fk_user);
      let set = diasLicencia.get(u);
      if (!set) diasLicencia.set(u, (set = new Set()));
      for (const x of fechasEntre(ini, regreso)) if (x < regreso) set.add(x);
    }
    const [turnos, festivos] = await Promise.all([
      this.turnosDe(rotativos, inicio, fin),
      this.festivosDe(inicio, fin),
    ]);
    return vacacionesPeriodo({
      inicio,
      fin,
      vacaciones: filas,
      anticipos,
      diasLicencia,
      turnos,
      festivos,
    });
  }

  /**
   * Prima pendiente de pago por empleado en el semestre del período (checkPrimasPeriodo), menos lo
   * pagado por anticipado y lo que ya pagó otra nómina del semestre.
   */
  async primas(consulta: Objeto): Promise<Record<number, string>> {
    const inicio = fechaPeriodoIso(consulta.inicioPeriodo);
    if (!inicio) return {};
    const anio = Number(inicio.slice(0, 4));
    const semestre = semestreDe(inicio);
    const primas = await this.repo.primasSinPagar(anio, semestre);
    const ids = [...primas.keys()];
    const tablas = await this.base.tablasExistentes([
      'nomina_prima_anticipos',
      'integros_comprobantes_egresos',
    ]);
    if (tablas.size === 2) {
      for (const [u, v] of await this.repo.primaAnticipada(anio, semestre, ids)) {
        const p = primas.get(u);
        if (p) primas.set(u, this.noNegativo(p.restar(v)));
      }
    }
    for (const [u, v] of await this.repo.primaPagadaEnOtrasNominas(anio, semestre, inicio)) {
      const p = primas.get(u);
      if (p) primas.set(u, this.noNegativo(p.restar(v)));
    }
    return Object.fromEntries([...primas].map(([u, v]) => [u, v.toString()]));
  }

  private noNegativo(v: Decimal): Decimal {
    return Decimal.CERO.mayorQue(v) ? Decimal.CERO : v;
  }

  /**
   * Intereses de cesantías del año anterior por empleado (interesesCesantias), para pagarlos en
   * enero. Con inicioPeriodo, el año anterior al del período; sin él, el anterior a hoy.
   */
  async interesesCesantias(consulta: Objeto): Promise<Record<number, string>> {
    const inicio = fechaPeriodoIso(consulta.inicioPeriodo);
    const anio = (inicio ? Number(inicio.slice(0, 4)) : this.reloj.ahora().getFullYear()) - 1;
    // Los registra el bloque de cesantías (una sola fuente); aquí, en pesos enteros como el (int) del PHP
    const out: Record<number, string> = {};
    for (const [id, v] of Object.entries(await this.cesantias.interesesRegistrados(anio))) {
      out[Number(id)] = v.split('.')[0] ?? '0';
    }
    return out;
  }

  /** Festivos del año guardados (llx_festivos_anios): { 'YYYY-MM-DD': nombre }. */
  async festivos(anio: number): Promise<Record<string, string>> {
    if (!Number.isInteger(anio) || anio < 1900 || anio > 2200) {
      throw new BadRequestException({ error: 'Año inválido.' });
    }
    return (await this.base.festivos([anio])).delAnio(anio);
  }

  // ── Retención en la fuente ───────────────────────────────────────────────

  /**
   * Acumulados para el asistente de retención en la fuente de un empleado (payroll/{id}/month).
   * Query: withholdingmethod, health, pension, fondoSolidaridad, month, period, inicioPeriodo,
   * finPeriodo (dd/mm/yyyy), periodSalary, ispercent, tipo_contrato.
   */
  async retencion(idUsuario: number, consulta: Objeto): Promise<DatosRetencion> {
    const [inicio, fin] = this.periodo(consulta.inicioPeriodo, consulta.finPeriodo);
    const anio = Number(inicio.slice(0, 4));
    const mesQ = entero(texto(consulta.month));
    const mes = mesQ >= 1 && mesQ <= 12 ? mesQ : Number(inicio.slice(5, 7));
    const pesos = (v: unknown) =>
      Decimal.desdeTexto(String(Math.trunc(Number(String(texto(v) ?? '').replace(/,/g, '')) || 0)));
    const porcentaje = texto(consulta.ispercent) ?? '';
    const e = {
      salarioPeriodo: pesos(consulta.periodSalary),
      porcentaje: ['', '0'].includes(porcentaje)
        ? Decimal.desdeTexto('4')
        : Decimal.desdeValorPhp(porcentaje),
      tipoContrato: entero(texto(consulta.tipo_contrato)),
      metodo: texto(consulta.withholdingmethod),
      salud: pesos(consulta.health),
      pension: pesos(consulta.pension),
      fondoSolidaridad: pesos(consulta.fondoSolidaridad),
      mes,
      anio,
      inicio,
    };
    const perfil = await this.repo.perfilRetencion(idUsuario);
    if (!perfil) return { withholdingmethod: e.metodo };

    let diasLicencia = 0;
    if (perfil.metodo === 1 && !esContratoServicios(perfil.tipoContrato)) {
      const [desde, hasta] = ventanaLicencias(anio, mes, texto(consulta.period) ?? '');
      const licencias = await this.repo.licenciasRetencion(idUsuario, desde, hasta);
      diasLicencia = diasLicenciaPeriodo(licencias, inicio, fin);
    }
    const anteriores =
      perfil.metodo === 2
        ? await this.repo.sumasLiquidaciones(idUsuario, { anio, antesDe: inicio })
        : null;
    const semestral = semestralDelPeriodo(mes, anio, perfil.fechaIngreso);
    const semestrales = semestral
      ? await this.repo.sumasLiquidaciones(idUsuario, {
          desde: semestral.desde,
          hasta: `${anio}-12-31`,
        })
      : null;
    return datosRetencion({ e, perfil, anteriores, semestrales, semestral, diasLicencia });
  }
}
