import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFecha, Reloj } from '@erp/shared';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { CesantiasService } from '../cesantias/cesantias.service.js';
import { motivoViatico } from '../comun/deducciones-externas.js';
import {
  aniosEntre,
  fechaPeriodoIso,
  fechasEntre,
  periodoDeNomina,
  rangoVigencia,
} from '../comun/fechas.js';
import { desglosePeriodo, type TipoDiaDesglose } from '../comun/novedades-dia.js';
import { entero, texto } from '../comun/valores.js';
import { normasEn } from '../recargos/normas.js';
import { CATEGORIAS, DEFINICIONES } from '../recargos/tipos.js';
import {
  type AnticipoVacacion,
  type LaborablesTurnos,
  semestreDe,
  type VacacionesEmpleado,
  vacacionesPeriodo,
} from './dias-periodo.js';
import {
  type DeduccionCatalogo,
  type FilaBorrador,
  LiquidacionDatosRepositorio,
} from './liquidacion-datos.repositorio.js';
import {
  type DatosRetencion,
  datosRetencion,
  diasLicenciaPeriodo,
  esContratoServicios,
  semestralDelPeriodo,
  ventanaLicencias,
} from './retencion.js';

type Fila = Record<string, unknown>;
type Objeto = Record<string, unknown>;

/** Constantes de nómina que el liquidador recibe al abrir (liquidador_list.php → Twig). */
const CONSTANTES = [
  'SEMANA_HABIL',
  'TIPO_NOMINA',
  'HORAS_MES',
  'SALARIO_MINIMO',
  'AUXILIO_TRANSPORTE',
  'UVT',
  'UVT_RETENCION',
  'SM_TRANSPORTE',
  // Porcentajes de horas extra y recargos: las constantes del vocabulario de nomina/recargos
  ...CATEGORIAS.map((c) => DEFINICIONES[c].constante),
  'SALUD',
  'SALUD_EMPRESA',
  'PENSION',
  'PENSION_EMPRESA',
  'PORC_ARL',
  'SM_FS',
  'PORC_FS',
  'HORA_NOCTURNA_INICIO',
  'HORA_NOCTURNA_FIN',
  'JORNADA_MAXIMA_DIARIA',
  'JORNADA_MAXIMA_SEMANAL',
  'HORAS_EXTRA_MAX_DIARIA',
  'HORAS_EXTRA_MAX_SEMANAL',
  'RETENCION_MODO_QUINCENAL',
  'RETENCION_QUINCENA_COMPLETA',
  'MAIN_INFO_COSTCENTER',
  'MAIN_MODULE_INTEGROSAC',
  'NOMINA_GROUP_ID',
];

/** Tasa legal de salud del empleador (NominaContable::TASAS_LEGALES_EMPRESA). */
const SALUD_EMPRESA_LEGAL = Decimal.desdeTexto('0.085');

/** Columnas de la grilla que el PHP convierte a entero (buildEmployeeGridRow). */
const ENTEROS_GRILLA = ['id_contrato', 'pensionado', 'pensionado_descuenta_salud'];

const d = (v: unknown) => Decimal.desdeValorPhp(texto(v) ?? 0);
const s = (v: unknown) => d(v).toString();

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
 */
@Injectable()
export class LiquidacionDatosService {
  constructor(
    private readonly repo: LiquidacionDatosRepositorio,
    private readonly base: BaseNominaRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
    private readonly cesantias: CesantiasService,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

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
    const recurrentes = await this.recurrentesDe(ids, inicio, fin);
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

  // ── Bonos y deducciones recurrentes ──────────────────────────────────────

  /**
   * Bonos y deducciones recurrentes vigentes en el período (recurrentes-periodo). Body:
   * { fk_users: number[], inicioPeriodo, finPeriodo } en dd/mm/yyyy.
   */
  async recurrentesPeriodo(cuerpo: unknown) {
    const b = (cuerpo ?? {}) as Objeto;
    const inicio = fechaPeriodoIso(b.inicioPeriodo);
    const fin = fechaPeriodoIso(b.finPeriodo);
    if (!inicio && !fin) {
      throw new BadRequestException({
        error: 'Período inválido: se esperan inicioPeriodo y finPeriodo en dd/mm/yyyy',
      });
    }
    const crudos = Array.isArray(b.fk_users) ? (b.fk_users as unknown[]) : [];
    const ids = [...new Set(crudos.map((v) => entero(v)).filter((v) => v > 0))];
    return this.recurrentesDe(ids, inicio ?? fin ?? '', fin ?? inicio ?? '');
  }

  private async recurrentesDe(ids: number[], inicio: string, fin: string) {
    if (ids.length === 0) return {};
    const [a, b] = inicio <= fin ? [inicio, fin] : [fin, inicio];
    const [bonos, asignadas, catalogo, conAsignacion] = await Promise.all([
      this.repo.bonosVigentes(ids, a, b),
      this.repo.deduccionesAsignadas(ids, a, b),
      this.repo.deduccionesCatalogo(ids),
      this.repo.conceptosConAsignacion(ids),
    ]);
    const viaticos = await this.base.deduccionesDeViaticos(asignadas.map((x) => x.id));

    interface Ded extends Objeto {
      valueSet: Decimal;
    }
    const porUsuario = new Map<number, { deds: Map<number, Ded>; suma: Decimal }>();
    const de = (u: number) => {
      let r = porUsuario.get(u);
      if (!r) porUsuario.set(u, (r = { deds: new Map(), suma: Decimal.CERO }));
      return r;
    };
    const entrada = (c: DeduccionCatalogo, valor: string | null): Ded => ({
      rowid: c.id,
      global: c.global,
      fk_user: c.idUsuarioCatalogo,
      label: c.etiqueta,
      cuenta_contable: c.cuenta ?? '',
      value: c.valor,
      valueSet: d(valor),
      fecha_inicio: null,
      fecha_fin: null,
    });
    // 1. Asignadas al empleado con vigencia en el período (dos vigencias se suman)
    for (const x of asignadas) {
      const r = de(x.idUsuario);
      const valor = x.valorAsignado ?? x.valor;
      r.suma = r.suma.sumar(d(valor));
      const ya = r.deds.get(x.id);
      if (ya) {
        ya.valueSet = ya.valueSet.sumar(d(valor));
        continue;
      }
      const ref = viaticos.get(x.id);
      r.deds.set(x.id, {
        ...entrada(x, valor),
        fecha_inicio: x.desde,
        fecha_fin: x.hasta,
        bloqueo: ref ? motivoViatico(ref) : '',
      });
    }
    for (const u of ids) {
      const r = de(u);
      // 2. Globales del catálogo, si el empleado no tiene una asignación propia
      for (const c of catalogo.globales) {
        if (conAsignacion.has(`${u}|${c.id}`)) continue;
        r.deds.set(c.id, entrada(c, c.valor));
        r.suma = r.suma.sumar(d(c.valor));
      }
      // 3. Antiguas con fk_user en el catálogo
      for (const c of catalogo.antiguas) {
        if (c.idUsuario !== u || conAsignacion.has(`${u}|${c.id}`) || r.deds.has(c.id)) continue;
        r.deds.set(c.id, entrada(c, c.valor));
        r.suma = r.suma.sumar(d(c.valor));
      }
    }
    const cuentas = await this.repo.nombresCuentas(
      [...porUsuario.values()].flatMap((r) =>
        [...r.deds.values()].map((x) => String(x.cuenta_contable)),
      ),
    );

    const out: Record<
      number,
      {
        bonosRecurrentes: string;
        bonosRecurrentesJson: Record<number, Objeto>;
        deduccionesRecurrentes: string;
        deduccionesRecurrentesJson: Record<number, Objeto>;
      }
    > = {};
    for (const u of ids) {
      const lista: Record<number, Objeto & { valor: Decimal }> = {};
      let sumaBonos = Decimal.CERO;
      for (const x of bonos.filter((y) => y.idUsuario === u)) {
        sumaBonos = sumaBonos.sumar(x.valor);
        const ya = lista[x.id];
        if (ya) ya.valor = ya.valor.sumar(x.valor);
        else
          lista[x.id] = {
            rowid: x.id,
            label: x.etiqueta,
            valor: x.valor,
            cuenta_contable: x.cuenta ?? '',
          };
      }
      const bonosJson: Record<number, Objeto> = {};
      for (const [k, v] of Object.entries(lista)) {
        const { valor, ...resto } = v;
        bonosJson[Number(k)] = {
          rowid: resto.rowid,
          label: resto.label,
          value: valor.toString(),
          valueSet: valor.toString(),
          cuenta_contable: resto.cuenta_contable,
        };
      }
      const r = porUsuario.get(u);
      const dedsJson: Record<number, Objeto> = {};
      for (const [id, x] of r?.deds ?? []) {
        dedsJson[id] = {
          ...x,
          valueSet: x.valueSet.toString(),
          cuenta_nombre: cuentas.get(String(x.cuenta_contable)) ?? '',
        };
      }
      out[u] = {
        bonosRecurrentes: sumaBonos.toString(),
        bonosRecurrentesJson: bonosJson,
        deduccionesRecurrentes: (r?.suma ?? Decimal.CERO).toString(),
        deduccionesRecurrentesJson: dedsJson,
      };
    }
    return out;
  }

  // ── Liquidación guardada ─────────────────────────────────────────────────

  /**
   * Valores guardados por empleado en una liquidación (liquidacion-borrador): horas extra, bono y
   * deducción ocasional con su detalle, devengos, sanciones y anticipos, horas por día, días
   * quitados a mano y, si está validada, la libranza que se descontó. Con idUsuario, solo ese.
   */
  async borrador(idLiquidacion: number, idUsuario: number | null) {
    const out: Record<number, Objeto> = {};
    if (idLiquidacion <= 0) return out;
    const filas = await this.repo.borrador(
      idLiquidacion,
      idUsuario && idUsuario > 0 ? idUsuario : null,
    );
    const idsNomina = filas.map((f) => entero(f.fk_nomina));
    const validadas = filas
      .filter((f) => entero(f.status_liquidacion) === 2)
      .map((f) => entero(f.fk_nomina));
    const [conceptos, horas, libranzas] = await Promise.all([
      this.repo.conceptosLiquidacion(idsNomina),
      this.repo.horasDia(idsNomina),
      this.repo.libranzasDescontadas(validadas),
    ]);
    const ocasionales = conceptos.filter(
      (c) => ['deduccion', 'bono'].includes(texto(c.tipo) ?? '') && c.fk_concepto === null,
    );
    const nombres = await this.repo.nombresCuentas(
      ocasionales.map((c) => texto(c.cuenta_contable) ?? ''),
    );
    for (const f of filas) {
      const id = entero(f.fk_nomina);
      out[entero(f.fk_user)] = this.valoresBorrador(f, {
        ocasionales: ocasionales.filter((c) => entero(c.fk_nomina) === id),
        nombres,
        ajuste:
          conceptos
            .filter(
              (c) =>
                entero(c.fk_nomina) === id &&
                texto(c.tipo) === 'ajuste_dia' &&
                d(c.valor).mayorQue(Decimal.CERO),
            )
            .pop() ?? null,
        horas: horas.filter((h) => entero(h.fk_nomina) === id),
        libranzas: validadas.includes(id)
          ? libranzas.filter((l) => entero(l.fk_nomina) === id)
          : null,
      });
    }
    return out;
  }

  private valoresBorrador(
    f: FilaBorrador,
    x: {
      ocasionales: Fila[];
      nombres: Map<string, string>;
      ajuste: Fila | null;
      horas: Fila[];
      libranzas: Fila[] | null;
    },
  ): Objeto {
    const detalle = (tipo: string) =>
      x.ocasionales
        .filter((c) => texto(c.tipo) === tipo)
        .map((c) => {
          const cuenta = texto(c.cuenta_contable) ?? '';
          return {
            concepto: texto(c.concepto),
            valor: s(c.valor),
            cuenta,
            cuentaNombre: cuenta === '' ? '' : (x.nombres.get(cuenta) ?? ''),
          };
        });
    // j/n/Y del período, para aplicar el ajuste solo en ese período
    const jnY = (v: unknown) => {
      const t = texto(v);
      if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
      return `${Number(t.slice(8, 10))}/${Number(t.slice(5, 7))}/${t.slice(0, 4)}`;
    };
    const r: Objeto = {
      salary: s(f.basico),
      diurna: s(f.no_horas_extras_diurnas),
      diurnaTotal: s(f.horas_extras_diurnas),
      nocturna: s(f.no_horas_nocturnas),
      nocturnaTotal: s(f.horas_nocturnas),
      dominical: s(f.no_horas_festivas),
      dominicalTotal: s(f.horas_festivas),
      dominicalNocturna: s(f.no_horas_festivas_nocturnas),
      dominicalNocturnaTotal: s(f.horas_festivas_nocturnas),
      extraNocturna: s(f.no_horas_extras_nocturnas),
      extraNocturnaTotal: s(f.horas_extras_nocturnas),
      dominicalExtra: s(f.no_horas_extras_festivas),
      dominicalExtraTotal: s(f.horas_extras_festivas),
      dominicalExtraNocturna: s(f.no_horas_extras_festivas_nocturnas),
      dominicalExtraNocturnaTotal: s(f.horas_extras_festivas_nocturnas),
      deduccionOcasional: s(f.deduccion_ocasional),
      bonoOcasional: s(f.bono_ocasional),
      anticipos: s(f.anticipos),
      helpPay: s(f.auxilios_s),
      helpPayNs: s(f.auxilios_ns),
      dotacion: s(f.dotacion),
      apoyo_sostenimiento: s(f.apoyo_sostenimiento),
      teletrabajo: s(f.teletrabajo),
      bonificacion: s(f.bonificacion),
      indemnizacion: s(f.indemnizacion),
      reintegro: s(f.reintegro),
      viaticos: s(f.viaticos),
      viaticosNs: s(f.viaticos_ns),
      sancionPublica: s(f.sancion_publica),
      sancionPrivada: s(f.sancion_privada),
      anticiposNegativos: s(f.anticipos_negativos),
      deduccionesOcasionalesJson: detalle('deduccion'),
      bonosOcasionalesJson: detalle('bono'),
      heDetalle: x.horas.map((h) => ({
        fecha: texto(h.fecha),
        horas: s(h.horas),
        tipo: texto(h.tipo),
      })),
      ajusteDias: x.ajuste
        ? {
            dias: s(x.ajuste.valor),
            motivo: texto(x.ajuste.concepto),
            periodo: `${jnY(f.periodo_inicio)}|${jnY(f.periodo_fin)}`,
          }
        : null,
    };
    if (x.libranzas) {
      const l: Objeto = {};
      let suma = Decimal.CERO;
      x.libranzas.forEach((o, i) => {
        suma = suma.sumar(d(o.valor));
        l[String(i)] = {
          rowid: entero(o.rowid),
          descripcion: texto(o.descripcion),
          cuotas: texto(o.cuotas),
          valor: s(o.valor),
        };
      });
      l.suma = suma.toString();
      r.libranza = l;
    }
    return r;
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
