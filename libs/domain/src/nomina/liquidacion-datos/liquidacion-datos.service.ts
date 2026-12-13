import { Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFecha, Reloj } from '@erp/shared';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { periodoDeNomina, rangoVigencia } from '../comun/fechas.js';
import { type TipoDiaDesglose } from '../comun/novedades-dia.js';
import { entero, texto } from '../comun/valores.js';
import { normasEn } from '../recargos/normas.js';
import { DEFINICIONES } from '../recargos/tipos.js';
import { type VacacionesEmpleado } from './dias-periodo.js';
import { LiquidacionDatosRepositorio } from './liquidacion-datos.repositorio.js';
import { type DatosRetencion } from './retencion.js';
import { LiquidacionDatosBorradorService } from './liquidacion-datos-borrador.service.js';
import { LiquidacionDatosPeriodoService } from './liquidacion-datos-periodo.service.js';
import { LiquidacionDatosRecurrentesService } from './liquidacion-datos-recurrentes.service.js';
import {
  Objeto,
  CONSTANTES,
  s,
  d,
  SALUD_EMPRESA_LEGAL,
  Fila,
  ENTEROS_GRILLA,
} from './liquidacion-datos.reglas.js';

/** Fila de la grilla del liquidador (misma forma que cada elemento de aData). */
export type FilaGrilla = Objeto & { rowid: number };

/** Todo lo que el liquidador recibe al abrir (liquidador_list.php). */
export interface PantallaLiquidador {
  currentYear: number;
  liqInicialId: number;
  liqInicialRef: string;
  mesInicial: number;
  periodoInicial: number;
  fechaPagoInicial: string;
  yearInicial: number;
  liqInicialCentroCosto: number;
  liqInicialReadonly: boolean;
  semanaHabil: 1 | 2;
  payTerm: number;
  horasMensuales: number;
  configuracion: Record<string, string | number>;
  configPorAnio: Record<string, Record<string, string>>;
  aData: FilaGrilla[];
  integrosac_activo: boolean;
  usaCentroCosto: boolean;
  centrosCostos: Array<{ rowid: number; fk_padre: number; titulo: string }>;
  /** Avisos de la configuración de horas extra que no coincide con la ley de hoy (nomina/recargos). */
  advertenciasHorasExtra: string[];
}

/**
 * Lecturas del liquidador de nómina (liquidador_list.php + nomina2.js): los datos de la pantalla,
 * las filas de empleados, lo guardado en una liquidación, las novedades del período (desglose día a
 * día y vacaciones), primas, intereses de cesantías, bonos y deducciones recurrentes vigentes y los
 * acumulados para la retención en la fuente. El cálculo de la nómina lo sigue haciendo el
 * liquidador (nomina2.js) con estos datos.
 *
 * Corrige Dolibarr (ver docs/pendientes-equipo.md):
 *  - checkVacations: en febrero buscaba vacaciones solo hasta el 28 (las del 29 en año bisiesto no
 *    salían); aquí hasta el fin real del período.
 *  - Las novedades con hora (DATETIME) que empezaban el mismo día del fin no se pintaban en el
 *    desglose día a día; aquí se toma el día.
 *  - Los empleados forzados (inactivos con fila en la liquidación) no traían es_rotativo.
 *  - Retención: los días de licencia (procedimiento 1) se buscaban con el mes sin cero ('2026-6-15',
 *    no encontraba nada de enero a septiembre) y con el año de hoy; los acumulados de junio y
 *    diciembre también usaban el año de hoy (reliquidar diciembre en enero tomaba el año nuevo):
 *    aquí el año y mes del período.
 *  - Retención de contratos de servicios: (int) truncaba la tarifa del concepto (3.5 % → 3 %).
 *  - Intereses de cesantías: tomaban el año anterior a hoy; con el período, el anterior al período.
 *
 * Fachada que usan el controlador y el liquidador: la pantalla y las filas de la grilla viven acá;
 * los recurrentes, la liquidación guardada y las novedades del período en sus servicios.
 */
@Injectable()
export class LiquidacionDatosService {
  constructor(
    private readonly repo: LiquidacionDatosRepositorio,
    private readonly base: BaseNominaRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
    private readonly recurrentes: LiquidacionDatosRecurrentesService,
    private readonly borradores: LiquidacionDatosBorradorService,
    private readonly periodos: LiquidacionDatosPeriodoService,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  /** Vigencia de recurrentes: período opcional dd/mm/yyyy (sin él, hoy). */
  private vigencia(inicio: unknown, fin: unknown): [string, string] {
    return rangoVigencia(periodoDeNomina({ inicioPeriodo: inicio, finPeriodo: fin }), this.hoy());
  }

  // ── Datos de la pantalla y filas de empleados ────────────────────────────

  /** Datos con los que abre el liquidador (liquidador_list.php), opcionalmente una liquidación. */
  async pantalla(
    actor: UsuarioAutenticado,
    idLiquidacion: number,
    inicio?: unknown,
    fin?: unknown,
  ): Promise<PantallaLiquidador> {
    const c = await this.constantes.valores(CONSTANTES);
    const g = (k: string) => c.get(k) ?? '';
    const ahora = this.reloj.ahora();
    const anio = ahora.getFullYear();

    const anios = await this.repo.valoresAnios();
    const configPorAnio: Record<string, Record<string, string>> = {};
    const delAnio = anios.find((o) => entero(o.anio_fiscal) === anio);
    for (const o of anios) {
      configPorAnio[String(entero(o.anio_fiscal))] ??= {
        salarioMinimo: s(o.salario_minimo),
        auxilioTransporte: s(o.auxilio_transporte),
        uvt: s(o.uvt),
        uvtRetencion: s(o.uvt_retencion),
      };
    }
    const delAnioO = (col: string, constante: string) =>
      delAnio && delAnio[col] !== null && delAnio[col] !== undefined
        ? s(delAnio[col])
        : s(g(constante));
    const salarioMinimo = delAnioO('salario_minimo', 'SALARIO_MINIMO');
    const auxtrans = delAnioO('auxilio_transporte', 'AUXILIO_TRANSPORTE');
    const uvtRetencion = delAnioO('uvt_retencion', 'UVT_RETENCION');
    const uvt = delAnioO('uvt', 'UVT');
    configPorAnio[String(anio)] ??= {
      salarioMinimo,
      auxilioTransporte: auxtrans,
      uvt,
      uvtRetencion,
    };

    const aData = await this.filasGrilla(actor, { inicio, fin });
    const usaCentroCosto = g('MAIN_INFO_COSTCENTER') === '1';
    const tablas = await this.base.tablasExistentes(['integros_centros_costos']);
    const centrosCostos =
      usaCentroCosto && tablas.has('integros_centros_costos')
        ? await this.repo.centrosCostos()
        : [];

    const tipoNomina = entero(g('TIPO_NOMINA'));
    const inicial = {
      liqInicialId: 0,
      liqInicialRef: '',
      mesInicial: 0,
      periodoInicial: 1,
      fechaPagoInicial: '',
      yearInicial: anio,
      liqInicialCentroCosto: 0,
      liqInicialReadonly: false,
    };
    const liq = idLiquidacion > 0 ? await this.repo.liquidacion(idLiquidacion) : null;
    if (liq) {
      const fi = texto(liq.inicio) ?? '';
      const diaInicio = Number(fi.slice(8, 10)) || 1;
      inicial.liqInicialId = entero(liq.rowid);
      inicial.liqInicialRef = texto(liq.ref) ?? '';
      inicial.liqInicialCentroCosto = entero(liq.fk_centro_costo);
      inicial.liqInicialReadonly = entero(liq.status) === 2;
      inicial.yearInicial = Number(fi.slice(0, 4)) || anio;
      inicial.mesInicial = Number(fi.slice(5, 7)) || 0;
      if (tipoNomina === 2) inicial.periodoInicial = diaInicio <= 15 ? 1 : 2;
      else if (tipoNomina === 1) {
        inicial.periodoInicial = diaInicio <= 7 ? 1 : diaInicio <= 14 ? 2 : diaInicio <= 21 ? 3 : 4;
      }
      inicial.fechaPagoInicial = texto(liq.pago) ?? '';
    }

    const num = (k: string, defecto?: string) => {
      const v = g(k);
      return s(defecto !== undefined && d(v).toString() === '0' ? defecto : v);
    };
    // NominaContable::tasaAporteEmpresa: porcentaje a fracción; 0 o absurda → la legal
    let saludEmpresa = Decimal.desdeValorPhp(g('SALUD_EMPRESA').replace(',', '.'));
    if (saludEmpresa.mayorQue(Decimal.desdeTexto('1'))) {
      saludEmpresa = saludEmpresa.dividir(Decimal.desdeTexto('100'));
    }
    if (
      !saludEmpresa.mayorQue(Decimal.CERO) ||
      saludEmpresa.mayorQue(SALUD_EMPRESA_LEGAL.multiplicar(Decimal.desdeTexto('5')))
    ) {
      saludEmpresa = SALUD_EMPRESA_LEGAL;
    }
    const modoQuincenal = g('RETENCION_MODO_QUINCENAL');
    // Dónde la configuración de horas extra se aparta de la ley de hoy (Ley 2466 de 2025, Ley 2101
    // de 2021): solo aviso, el liquidador sigue usando la configuración. Los porcentajes no se
    // comparan: en algunas instalaciones se guardan como factor (1.25) y en otras como % (25).
    const advertenciasHorasExtra = normasEn(formatearFecha(ahora), {
      horaNocturnaInicio: entero(g('HORA_NOCTURNA_INICIO')) || null,
      horaNocturnaFin: entero(g('HORA_NOCTURNA_FIN')) || null,
      horasMes: entero(g('HORAS_MES')) || null,
      jornadaMaximaSemanal: entero(g('JORNADA_MAXIMA_SEMANAL')) || null,
    }).advertencias;
    return {
      currentYear: anio,
      ...inicial,
      // 2 = lunes a viernes, 1 = lunes a sábado (CalendarHolidays)
      semanaHabil: g('SEMANA_HABIL') === 'L-V' ? 2 : 1,
      payTerm: tipoNomina,
      horasMensuales: entero(g('HORAS_MES')),
      configuracion: {
        uvt,
        uvtRetencion,
        salarioMinimo,
        auxtrans,
        smTransporte: num('SM_TRANSPORTE'),
        heRegular: num(DEFINICIONES.diurna.constante),
        heNocturna: num(DEFINICIONES.nocturna.constante),
        heNexocturna: num(DEFINICIONES.extraNocturna.constante),
        hedfRegular: num(DEFINICIONES.dominical.constante),
        hedfNocturna: num(DEFINICIONES.dominicalNocturna.constante),
        hedfExregular: num(DEFINICIONES.dominicalExtra.constante),
        hedfExnocturna: num(DEFINICIONES.dominicalExtraNocturna.constante),
        salud: num('SALUD'),
        saludEmpresa: saludEmpresa.toString(),
        pension: num('PENSION'),
        pensionEmpresa: num('PENSION_EMPRESA'),
        porcArl: num('PORC_ARL'),
        smFs: num('SM_FS'),
        porcFs: num('PORC_FS'),
        horaNocturnaInicio: entero(g('HORA_NOCTURNA_INICIO')) || 21,
        horaNocturnaFin: entero(g('HORA_NOCTURNA_FIN')) || 6,
        jornadaMaximaDiaria: num('JORNADA_MAXIMA_DIARIA', '8'),
        jornadaMaximaSemanal: num('JORNADA_MAXIMA_SEMANAL', '46'),
        horasExtraMaxDiaria: num('HORAS_EXTRA_MAX_DIARIA', '2'),
        horasExtraMaxSemanal: num('HORAS_EXTRA_MAX_SEMANAL', '12'),
        retencionModoQuincenal:
          modoQuincenal !== '' && modoQuincenal !== '0' ? modoQuincenal : 'dividida',
        retencionQuincenaCompleta: entero(g('RETENCION_QUINCENA_COMPLETA')) || 2,
      },
      configPorAnio,
      aData,
      integrosac_activo: !['', '0'].includes(g('MAIN_MODULE_INTEGROSAC')),
      usaCentroCosto,
      centrosCostos,
      advertenciasHorasExtra,
    };
  }

  /** Una fila de la grilla (empleado-grid): el empleado aunque esté inactivo o fuera del grupo. */
  async empleado(
    actor: UsuarioAutenticado,
    idUsuario: number,
    inicio?: unknown,
    fin?: unknown,
  ): Promise<FilaGrilla> {
    const [fila] = await this.filasGrilla(actor, { inicio, fin, soloUsuario: idUsuario });
    if (!fila) throw new NotFoundException({ error: 'No se encontraron los datos del empleado.' });
    return fila;
  }

  /**
   * Empleados con fila en la liquidación (empleados-liquidacion), con la misma forma de la grilla,
   * aunque hoy estén inactivos, retirados o fuera del grupo de nómina.
   */
  async empleadosLiquidacion(
    idLiquidacion: number,
    inicio?: unknown,
    fin?: unknown,
  ): Promise<FilaGrilla[]> {
    if (idLiquidacion <= 0) return [];
    const ids = await this.repo.empleadosDeLiquidacion(idLiquidacion);
    if (ids.length === 0) return [];
    const [a, b] = this.vigencia(inicio, fin);
    return this.armarFilas(await this.repo.empleadosPorId(ids), a, b, false);
  }

  /**
   * Filas de la grilla (empleados::getGridData + la jornada horaria de liquidador_list.php): los
   * empleados del grupo de nómina y, con soloUsuario, ese empleado aunque ya no esté.
   */
  private async filasGrilla(
    actor: UsuarioAutenticado,
    o: { inicio?: unknown; fin?: unknown; soloUsuario?: number },
  ): Promise<FilaGrilla[]> {
    const [inicio, fin] = this.vigencia(o.inicio, o.fin);
    const c = await this.constantes.valores(['NOMINA_GROUP_ID']);
    const idGrupo = await this.base.grupoNomina(entero(c.get('NOMINA_GROUP_ID')), actor.entity);
    let filas = idGrupo ? await this.repo.empleadosGrupo(idGrupo, o.soloUsuario) : [];
    if (o.soloUsuario && !filas.some((f) => entero(f.rowid) === o.soloUsuario)) {
      filas = filas.concat(await this.repo.empleadosPorId([o.soloUsuario]));
    }
    return this.armarFilas(filas, inicio, fin, true);
  }

  private async armarFilas(
    filas: Fila[],
    inicio: string,
    fin: string,
    conJornada: boolean,
  ): Promise<FilaGrilla[]> {
    const ids = filas.map((f) => entero(f.rowid));
    if (ids.length === 0) return [];
    const recurrentes = await this.recurrentes.recurrentesDe(ids, inicio, fin);
    const conLibranza = ids.filter((_, i) => this.verdadPhp(filas[i]?.libranza));
    const libranzas = await this.libranzasDe(conLibranza);
    let jornadas = new Map<number, { activa: number; perfil: string }>();
    if (conJornada) {
      const tablas = await this.base.tablasExistentes(['nomina_jornada', 'iac_schedule_profile']);
      if (tablas.has('nomina_jornada')) {
        jornadas = await this.repo.jornadasHorario(ids, tablas.has('iac_schedule_profile'));
      }
    }
    return filas.map((f) => {
      const id = entero(f.rowid);
      const fila: FilaGrilla = { rowid: id };
      for (const [k, v] of Object.entries(f)) if (k !== 'rowid') fila[k] = texto(v);
      for (const k of ENTEROS_GRILLA) fila[k] = entero(f[k]);
      if (this.verdadPhp(f.libranza)) fila.libranza = libranzas.get(id) ?? { suma: '0' };
      fila.statut = f.statut === null || f.statut === undefined ? 1 : entero(f.statut);
      const r = recurrentes[id];
      Object.assign(fila, {
        bonosRecurrentes: r?.bonosRecurrentes ?? '0',
        bonosRecurrentesJson: r?.bonosRecurrentesJson ?? {},
        deduccionesRecurrentes: r?.deduccionesRecurrentes ?? '0',
        deduccionesRecurrentesJson: r?.deduccionesRecurrentesJson ?? {},
        comisiones: 0,
        pagoNeto: 0,
        retencion: 0,
        viaticos: 0,
        viaticosNs: 0,
        helpPay: 0,
        helpPayNs: 0,
        retencionIca: 0,
        primaNs: 0,
        sancion: 0,
        anticipos: 0,
        horasExtras: {
          festiva: [],
          'festiva-nocturna': [],
          nocturna: [],
          diurna: [],
          extraNocturna: [],
          dominical: [],
          dominicalNocturna: [],
          dominicalExtra: [],
          dominicalExtraNocturna: [],
        },
        mostrarRetencion: false,
        fechaIngreso: fila.fechaingreso ?? null,
      });
      const j = jornadas.get(id);
      if (j) {
        fila.iac_sched_active = j.activa;
        fila.iac_sched_label = j.perfil;
      }
      return fila;
    });
  }

  /** Verdad de PHP para un valor de columna (if ($obj->libranza)). */
  private verdadPhp(v: unknown): boolean {
    const t = texto(v);
    return t !== null && t !== '' && t !== '0';
  }

  /** Libranzas con cuotas pendientes, como empleados::getLibranzas: filas + 'suma'. */
  private async libranzasDe(ids: number[]): Promise<Map<number, Objeto>> {
    const out = new Map<number, Objeto>();
    for (const f of await this.repo.libranzas(ids)) {
      const u = entero(f.fk_user);
      let l = out.get(u);
      if (!l) out.set(u, (l = { suma: Decimal.CERO }));
      const fila: Objeto = {};
      for (const [k, v] of Object.entries(f)) if (k !== 'pagadas_real') fila[k] = texto(v);
      fila.cuotas_pagadas = texto(f.pagadas_real);
      const n = Object.keys(l).length - 1;
      l[String(n)] = fila;
      l.suma = (l.suma as Decimal).sumar(d(f.valor));
    }
    for (const l of out.values()) l.suma = (l.suma as Decimal).toString();
    return out;
  }

  recurrentesPeriodo(cuerpo: unknown) {
    return this.recurrentes.recurrentesPeriodo(cuerpo);
  }

  borrador(idLiquidacion: number, idUsuario: number | null) {
    return this.borradores.borrador(idLiquidacion, idUsuario);
  }

  desglose(consulta: Objeto): Promise<Record<number, Record<string, TipoDiaDesglose>>> {
    return this.periodos.desglose(consulta);
  }

  vacaciones(consulta: Objeto): Promise<Record<number, VacacionesEmpleado>> {
    return this.periodos.vacaciones(consulta);
  }

  primas(consulta: Objeto): Promise<Record<number, string>> {
    return this.periodos.primas(consulta);
  }

  interesesCesantias(consulta: Objeto): Promise<Record<number, string>> {
    return this.periodos.interesesCesantias(consulta);
  }

  festivos(anio: number): Promise<Record<string, string>> {
    return this.periodos.festivos(anio);
  }

  retencion(idUsuario: number, consulta: Objeto): Promise<DatosRetencion> {
    return this.periodos.retencion(idUsuario, consulta);
  }
}
