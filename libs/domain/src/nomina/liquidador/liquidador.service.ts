import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import {
  js as calculoJs,
  aplicarNovedades,
  calcularEmpleado,
  calcularRetencion,
  type CatalogosRetencion,
  diasTrabajados,
  type EntradaEmpleado,
  interesesCesantiasDelPeriodo,
  type ParametrosCalculo,
  periodoNomina,
  type ResultadoRetencion,
  type TipoNomina,
  type ValorJs,
  valorarHorasExtra,
} from '../calculo/index.js';
import { LiquidacionDatosService } from '../liquidacion-datos/liquidacion-datos.service.js';
import { NovedadesService } from '../novedades/novedades.service.js';
import { CATEGORIAS, type Categoria } from '../recargos/tipos.js';

type Obj = Record<string, unknown>;

/** Devengos y deducciones que nómina digita a mano en una fila (nombres de nomina2.js). */
export const CAMPOS_MANUALES = [
  'bonoOcasional',
  'deduccionOcasional',
  'dotacion',
  'bonificacion',
  'indemnizacion',
  'reintegro',
  'anticipos',
  'anticiposNegativos',
  'helpPay',
  'helpPayNs',
  'viaticos',
  'viaticosNs',
  'primaNs',
  'teletrabajo',
  'apoyo_sostenimiento',
  'sancionPrivada',
  'sancionPublica',
  'retencionIca',
] as const;
export type CampoManual = (typeof CAMPOS_MANUALES)[number];

/** Lo digitado para un empleado en la pantalla. */
export interface ManualEmpleado {
  /** Fuera de esta liquidación. */
  excluido?: boolean;
  /** Días quitados a mano y su motivo (queda como concepto de la liquidación). */
  ajusteDias?: number;
  ajusteMotivo?: string;
  /** Salario básico guardado en la liquidación que se edita (al reabrir manda sobre el actual). */
  salario?: string;
  /** Detalle de bonos y deducciones ocasionales (concepto, valor, cuenta) de la liquidación guardada. */
  bonosOcasionalesJson?: DetalleOcasional[];
  deduccionesOcasionalesJson?: DetalleOcasional[];
  horas?: Partial<Record<Categoria, number>>;
  detalleHoras?: Array<{ tipo: string; fecha?: string; horas: number }>;
  valores?: Partial<Record<CampoManual, string | number>>;
  /** Calcular la retención en la fuente con los valores de los catálogos del asistente. */
  retencion?: { catalogos?: CatalogosRetencion };
}

export interface DetalleOcasional {
  concepto?: string | null;
  valor: string | number;
  cuenta?: string | null;
}

export interface EntradaCalculo {
  anio: number;
  mes: number;
  periodo: number;
  /** 0 = todos. */
  centroCosto?: number;
  /** Liquidación que se edita (empleados con fila guardada aunque hoy estén inactivos). */
  idLiquidacion?: number;
  empleados?: Record<string, ManualEmpleado>;
}

export interface FilaCalculada {
  rowid: number;
  nombre: string;
  /** La fila con la forma de nomina2.js, lista para `POST /nominas` (aPayroll). */
  fila: Obj;
  /** Camino de la retención, si se pidió calcularla. */
  retencion: ResultadoRetencion['camino'] | null;
  /** Catálogos del asistente que aplican: mensuales (procedimiento 1) o semestrales (2 en junio y diciembre). */
  catalogosRetencion: 'mensual' | 'semestral' | null;
}

export interface ResultadoCalculo {
  inicio: string;
  fin: string;
  /** dd/mm/aaaa, como los espera el guardado. */
  inicioPeriodo: string;
  finPeriodo: string;
  diasComercial: number;
  tipoNomina: TipoNomina;
  filas: FilaCalculada[];
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const entero = (v: unknown, min: number, max: number, campo: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException({ error: `${campo}: valor inválido.` });
  }
  return n;
};
/** Monto digitado: número o texto decimal, nunca negativo. */
const monto = (v: unknown, campo: string): Decimal | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' && typeof v !== 'number') {
    throw new BadRequestException({ error: `${campo}: monto inválido.` });
  }
  let d: Decimal;
  try {
    d = Decimal.desdeTexto(String(v));
  } catch {
    throw new BadRequestException({ error: `${campo}: monto inválido.` });
  }
  if (Decimal.CERO.mayorQue(d))
    throw new BadRequestException({ error: `${campo}: no puede ser negativo.` });
  return d;
};
const texto = (d: Decimal) => d.toString();

/**
 * detalleOcasionalPayloadN2: el detalle guardado si suma el total (±0,5); si no, una línea con el
 * concepto por defecto. El concepto va con encodeURIComponent, como lo espera el guardado.
 */
function detalleOcasional(
  total: Decimal | undefined,
  detalle: DetalleOcasional[] | undefined,
  defecto: string,
): Array<{ concepto: string; valor: string; cuenta: string }> {
  const t = total ?? Decimal.CERO;
  let det = Array.isArray(detalle) ? detalle : null;
  if (det) {
    const suma = det.reduce<Decimal>((a, o) => a.sumar(montoSeguro(o.valor)), Decimal.CERO);
    if (suma.restar(t).absoluto().mayorQue(Decimal.desdeTexto('0.5'))) det = null;
  }
  if (!det)
    det = t.mayorQue(Decimal.CERO) ? [{ concepto: defecto, valor: t.toString(), cuenta: '' }] : [];
  return det
    .filter((o) => montoSeguro(o.valor).mayorQue(Decimal.CERO))
    .map((o) => ({
      concepto: encodeURIComponent(o.concepto || defecto),
      valor: montoSeguro(o.valor).toString(),
      cuenta: o.cuenta ?? '',
    }));
}
const montoSeguro = (v: unknown): Decimal => {
  if (typeof v !== 'string' && typeof v !== 'number') return Decimal.CERO;
  try {
    return Decimal.desdeTexto(String(v));
  } catch {
    return Decimal.CERO;
  }
};

/** detalleBonosRecurrentesPayloadN2: [{id, valor}] solo si cuadra con el total de bonos recurrentes. */
function detalleBonosRecurrentes(
  json: unknown,
  total: Decimal,
): Array<{ id: number; valor: string }> {
  const lista = Object.values((json ?? {}) as Record<string, Obj>)
    .filter((b) => !b.exclude && montoSeguro(b.valueSet ?? b.value).mayorQue(Decimal.CERO))
    .map((b) => ({ id: Number(b.rowid), valor: montoSeguro(b.valueSet ?? b.value) }));
  const suma = lista.reduce<Decimal>((a, b) => a.sumar(b.valor), Decimal.CERO);
  return suma.restar(total).absoluto().mayorQue(Decimal.desdeTexto('0.5'))
    ? []
    : lista.map((b) => ({ id: b.id, valor: b.valor.toString() }));
}

/** _retValoresComoLista: lo digitado distinto de 0 como "id-valor". */
function listaCatalogo(valores: Record<string, ValorJs> | undefined): string[] {
  return Object.entries(valores ?? {})
    .filter(([, v]) => calculoJs(v).mayorQue(Decimal.CERO) || Decimal.CERO.mayorQue(calculoJs(v)))
    .map(([id, v]) => `${id}-${calculoJs(v).toString()}`);
}

/** Lo que `abrir` devuelve para editar una liquidación guardada. */
export interface LiquidacionAbierta {
  id: number;
  ref: string;
  /** Validada: solo se puede ver. */
  soloLectura: boolean;
  anio: number;
  mes: number;
  periodo: number;
  centroCosto: number;
  fechaPago: string;
  empleados: Record<string, ManualEmpleado>;
}

/** Devengos y deducciones del borrador guardado que vuelven a la pantalla como digitados. */
const VALORES_BORRADOR: readonly CampoManual[] = [
  'bonoOcasional',
  'deduccionOcasional',
  'anticipos',
  'helpPay',
  'helpPayNs',
  'dotacion',
  'apoyo_sostenimiento',
  'teletrabajo',
  'bonificacion',
  'indemnizacion',
  'reintegro',
  'viaticos',
  'viaticosNs',
  'sancionPublica',
  'sancionPrivada',
  'anticiposNegativos',
];

/**
 * Liquidador en el servidor: arma la nómina del período (la pantalla de `nomina2.js` sin el
 * navegador) con `nomina/calculo` y las consultas que ya existen (empleados, novedades, vacaciones,
 * prima, intereses, recurrentes y retención). No escribe: el guardado sigue siendo `POST /nominas`.
 *
 * Las libranzas llegan de la pantalla (las activas del empleado, con su cuota) y se abonan al guardar.
 * Pendiente (docs/nomina.md, N3d): las horas automáticas de turnos (prefetchRecargosRotativos).
 */
@Injectable()
export class LiquidadorService {
  constructor(
    private readonly datos: LiquidacionDatosService,
    private readonly novedades: NovedadesService,
  ) {}

  async calcular(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoCalculo> {
    const c = (cuerpo ?? {}) as Obj;
    const anio = entero(c.anio, 2000, 2100, 'anio');
    const mes = entero(c.mes, 1, 12, 'mes');
    const periodo = entero(c.periodo ?? 1, 1, 4, 'periodo');
    const centroCosto = entero(c.centroCosto ?? 0, 0, 999_999_999, 'centroCosto');
    const idLiquidacion = entero(c.idLiquidacion ?? 0, 0, 999_999_999, 'idLiquidacion');
    const manuales = (
      typeof c.empleados === 'object' && c.empleados !== null ? c.empleados : {}
    ) as Record<string, ManualEmpleado>;

    const pantalla = await this.datos.pantalla(actor, idLiquidacion);
    const tipoNomina = (Number(pantalla.payTerm) || 2) as TipoNomina;
    if (tipoNomina !== 2 && periodo > (tipoNomina === 1 ? 4 : 1)) {
      throw new BadRequestException({ error: 'periodo: valor inválido.' });
    }
    if (tipoNomina === 2 && periodo > 2)
      throw new BadRequestException({ error: 'periodo: valor inválido.' });
    const p = periodoNomina(tipoNomina, anio, mes, periodo);
    const inicioPeriodo = dmy(p.inicio);
    const finPeriodo = dmy(p.fin);

    // Configuración del año (aplicarConfigAnio) sobre la de la empresa.
    const cfg = pantalla.configuracion;
    const delAnio = pantalla.configPorAnio[String(anio)] ?? {};
    const salarioMinimo = delAnio.salarioMinimo ?? cfg.salarioMinimo;
    const parametros: ParametrosCalculo = {
      tipoNomina,
      salarioMinimo: salarioMinimo,
      auxilioTransporte: delAnio.auxilioTransporte ?? cfg.auxtrans,
      salariosAuxilioTransporte: cfg.smTransporte,
      tasaSalud: cfg.salud,
      tasaPension: cfg.pension,
    };
    const uvt = (delAnio.uvt && delAnio.uvt !== '0' ? delAnio.uvt : cfg.uvt) as ValorJs;
    const porcentajes = {
      diurna: cfg.heRegular,
      nocturna: cfg.heNocturna,
      extraNocturna: cfg.heNexocturna,
      dominical: cfg.hedfRegular,
      dominicalNocturna: cfg.hedfNocturna,
      dominicalExtra: cfg.hedfExregular,
      dominicalExtraNocturna: cfg.hedfExnocturna,
    } as Record<Categoria, ValorJs>;

    // Empleados del centro de costo (con sus descendientes) y del período.
    const ccs = new Set<number>();
    if (centroCosto > 0) {
      const pendientes = [centroCosto];
      while (pendientes.length) {
        const id = pendientes.pop() as number;
        if (ccs.has(id)) continue;
        ccs.add(id);
        for (const h of pantalla.centrosCostos) if (h.fk_padre === id) pendientes.push(h.rowid);
      }
    }
    const guardados =
      idLiquidacion > 0
        ? await this.datos.empleadosLiquidacion(idLiquidacion, inicioPeriodo, finPeriodo)
        : [];
    const enPantalla = new Set(pantalla.aData.map((e) => e.rowid));
    const base = [...pantalla.aData, ...guardados.filter((e) => !enPantalla.has(e.rowid))];
    const empleados = base.filter(
      (e) =>
        !manuales[String(e.rowid)]?.excluido &&
        (centroCosto === 0 || ccs.has(Number(e.fk_centro_costo))),
    );
    const ids = empleados.map((e) => e.rowid);
    const consulta = { inicioPeriodo, finPeriodo, month: mes, period: periodo };
    const [ausencias, licencias, vacaciones, primas, intereses, recurrentes] = await Promise.all([
      this.novedades.ausenciasPeriodo(actor, inicioPeriodo, finPeriodo),
      this.novedades.licenciasPeriodo(actor, inicioPeriodo, finPeriodo, 0),
      this.datos.vacaciones(consulta),
      mes === 6 || mes === 12
        ? this.datos.primas(consulta)
        : Promise.resolve({} as Record<number, string>),
      mes === 1
        ? this.datos.interesesCesantias(consulta)
        : Promise.resolve({} as Record<number, string>),
      this.datos.recurrentesPeriodo({ fk_users: ids, inicioPeriodo, finPeriodo }) as Promise<
        Record<
          number,
          {
            bonosRecurrentes?: ValorJs;
            deduccionesRecurrentes?: ValorJs;
            bonosRecurrentesJson?: unknown;
            deduccionesRecurrentesJson?: unknown;
          }
        >
      >,
    ]);

    const filas: FilaCalculada[] = [];
    for (const e of empleados) {
      const m = manuales[String(e.rowid)] ?? {};
      // Al editar, el salario básico guardado en la liquidación (hidratarBorrador).
      const salario = (
        m.salario !== undefined && m.salario !== '' ? m.salario : e.salary
      ) as ValorJs;
      const diasBase = diasTrabajados(p, {
        fechaIngreso: (e.fechaingreso as string | null) ?? null,
        fechaRetiro: (e.dateemploymentend as string | null) ?? null,
      });
      const ajuste = Math.max(0, Number(m.ajusteDias) || 0);
      const diasPeriodo = Math.max(0, diasBase - ajuste);
      if (diasBase <= 0 && idLiquidacion === 0) continue;

      const conNovedades = aplicarNovedades(
        { salary: salario, diasPeriodo },
        {
          mes,
          ausencias: ausencias[e.rowid],
          licencias: licencias[e.rowid],
          vacaciones: vacaciones[e.rowid],
          prima: primas[e.rowid],
          recurrentes: recurrentes[e.rowid] ?? null,
        },
      );
      const horas = valorarHorasExtra(
        {
          salary: salario,
          es_rotativo: e.es_rotativo as ValorJs,
          semana_habil: e.semana_habil as ValorJs,
          dia_descanso: e.dia_descanso as ValorJs,
          horas: m.horas ?? {},
          detalle: m.detalleHoras ?? [],
        },
        { porcentajes, horasMes: pantalla.horasMensuales },
      );
      const valores: Partial<Record<CampoManual, Decimal>> = {};
      for (const k of CAMPOS_MANUALES) {
        const v = monto(m.valores?.[k], k);
        if (v) valores[k] = v;
      }
      const entrada: EntradaEmpleado = {
        ...(e as EntradaEmpleado),
        ...conNovedades,
        ...valores,
        salary: salario,
        interesesCesantias: interesesCesantiasDelPeriodo(
          tipoNomina,
          mes,
          periodo,
          intereses[e.rowid],
        ),
        diurnaTotal: horas.porCategoria.diurna,
        nocturnaTotal: horas.porCategoria.nocturna,
        extraNocturnaTotal: horas.porCategoria.extraNocturna,
        dominicalTotal: horas.porCategoria.dominical,
        dominicalNocturnaTotal: horas.porCategoria.dominicalNocturna,
        dominicalExtraTotal: horas.porCategoria.dominicalExtra,
        dominicalExtraNocturnaTotal: horas.porCategoria.dominicalExtraNocturna,
        // La retención solo existe si se calculó en esta pantalla.
        retencion: 0,
        allsalaries: undefined,
      };
      let r = calcularEmpleado(entrada, parametros);
      let camino: FilaCalculada['retencion'] = null;
      let retencion: Extract<ResultadoRetencion, { retencion: Decimal }> | null = null;
      if (m.retencion) {
        const datosRet = await this.datos.retencion(e.rowid, {
          withholdingmethod: e.withholdingmethod,
          health: r.salud.toString(),
          pension: r.pension.toString(),
          fondoSolidaridad: r.fondoSolidaridad.toString(),
          month: String(mes),
          period: String(periodo),
          inicioPeriodo,
          finPeriodo,
          periodSalary: salario,
          ispercent: e.withholdingpercent,
          tipo_contrato: e.id_contrato,
          payTerm: tipoNomina,
        });
        const ret = calcularRetencion(
          {
            ...(e as Obj),
            salary: salario,
            salarioDevengado: r.salarioDevengado,
            fondoSolidaridad: r.fondoSolidaridad,
          },
          datosRet,
          m.retencion.catalogos ?? {},
          {
            tipoNomina,
            periodo,
            modoQuincenal: String(cfg.retencionModoQuincenal ?? 'dividida'),
            quincenaCompleta: cfg.retencionQuincenaCompleta,
            uvt,
          },
        );
        camino = ret.camino;
        if ('retencion' in ret) {
          retencion = ret;
          entrada.retencion = ret.retencion;
          entrada.allsalaries = ret.allsalaries;
          r = calcularEmpleado(entrada, parametros);
        }
      }

      const fila: Obj = { ...e };
      for (const [k, v] of Object.entries(conNovedades))
        fila[k] = v instanceof Decimal ? texto(v) : v;
      for (const [k, v] of Object.entries(valores)) fila[k] = texto(v);
      for (const cat of CATEGORIAS) {
        fila[cat] = m.horas?.[cat] ?? 0;
        fila[`${cat}Total`] = texto(horas.porCategoria[cat]);
      }
      for (const [k, v] of Object.entries(r) as Array<[string, Decimal]>) fila[k] = texto(v);
      Object.assign(fila, {
        diasTrabajados: texto(conNovedades.diasTrabajados),
        interesesCesantias: texto(entrada.interesesCesantias as Decimal),
        totalDeductions: texto(r.totalDeducciones),
        retencion: retencion ? texto(retencion.retencion) : '0',
        allsalaries: retencion ? texto(retencion.allsalaries) : (e.allsalaries ?? null),
        withholdingpercent: retencion?.withholdingpercent
          ? texto(retencion.withholdingpercent)
          : (e.withholdingpercent ?? null),
        salary: texto(calculoJs(salario)),
        // El detalle por días de un tipo solo si suma las horas de ese tipo (si se cambiaron, se descarta).
        heDetalle: (m.detalleHoras ?? []).filter((x) => {
          const total = (m.detalleHoras ?? [])
            .filter((y) => y.tipo === x.tipo)
            .reduce((a, y) => a + (Number(y.horas) || 0), 0);
          return Math.abs(total - Number(m.horas?.[x.tipo as Categoria] ?? 0)) < 0.001;
        }),
        ajusteDias: ajuste
          ? {
              dias: ajuste,
              motivo: m.ajusteMotivo?.trim() || 'Ajuste manual de días',
              periodo: `${inicioPeriodo}|${finPeriodo}`,
            }
          : null,
        // Desgloses que el guardado registra por concepto (como _ejecutarCrearNomina).
        bonosOcasionalesJson: detalleOcasional(
          valores.bonoOcasional,
          m.bonosOcasionalesJson,
          'Bono ocasional',
        ),
        deduccionesOcasionalesJson: detalleOcasional(
          valores.deduccionOcasional,
          m.deduccionesOcasionalesJson,
          'Deducción ocasional',
        ),
        bonoOcasional: texto(valores.bonoOcasional ?? Decimal.CERO),
        deduccionOcasional: texto(valores.deduccionOcasional ?? Decimal.CERO),
        vacacionesDetalle:
          (vacaciones[e.rowid] as { detalle?: unknown } | undefined)?.detalle ?? [],
      });
      const rec = recurrentes[e.rowid];
      if (rec) {
        fila.bonosRecurrentesJson = rec.bonosRecurrentesJson ?? {};
        fila.deduccionesRecurrentesJson = rec.deduccionesRecurrentesJson ?? {};
      }
      fila.bonosRecurrentesDetalle = detalleBonosRecurrentes(
        fila.bonosRecurrentesJson,
        calculoJs(fila.bonosRecurrentes as ValorJs),
      );
      // Como _retRenderPaso4: el procedimiento 1 guarda el detalle y lo digitado en retencionJson; el
      // 2 guarda lo digitado en retencionJson y el detalle en retfntconfiguration.
      if (retencion && (camino === 'procedimiento-1' || camino === 'procedimiento-2')) {
        const det = Object.fromEntries(
          Object.entries(retencion.detalle).map(([k, v]) => [k, texto(v)]),
        );
        const cat = m.retencion?.catalogos ?? {};
        const listas = {
          withHoldingDefault: listaCatalogo(cat.trabajo),
          NonConstitutiveDefault: listaCatalogo(cat.noConstitutivos),
          ExemptIncomesDefault: listaCatalogo(cat.exentas),
        };
        if (camino === 'procedimiento-1') {
          fila.retencionJson = {
            ...det,
            withholdingbasepractice: texto(retencion.retencion),
            ...listas,
          };
        } else {
          const { salaryOnWithHoldingApplied, ...resto } = det;
          fila.retfntconfiguration = {
            totalOnWithHoldingApplied: salaryOnWithHoldingApplied,
            ...resto,
          };
          fila.retencionJson = listas;
        }
      }
      filas.push({
        rowid: e.rowid,
        nombre: typeof e.nombre === 'string' ? e.nombre : '',
        fila,
        retencion: camino,
        catalogosRetencion:
          camino === 'procedimiento-1'
            ? 'mensual'
            : camino === 'procedimiento-2'
              ? 'semestral'
              : null,
      });
    }
    return {
      inicio: p.inicio,
      fin: p.fin,
      inicioPeriodo,
      finPeriodo,
      diasComercial: p.diasComercial,
      tipoNomina,
      filas,
    };
  }

  /**
   * Una liquidación guardada lista para editar (hidratarBorrador de nomina2.js): su período, centro de
   * costo y fecha de pago, y lo digitado de cada empleado (horas, devengos, deducciones, días quitados,
   * salario guardado y el detalle de los ocasionales). Los empleados activos que no están en ella
   * quedan excluidos.
   */
  async abrir(actor: UsuarioAutenticado, idLiquidacion: number): Promise<LiquidacionAbierta> {
    if (!Number.isInteger(idLiquidacion) || idLiquidacion <= 0) {
      throw new BadRequestException({ error: 'Liquidación inválida.' });
    }
    const pantalla = await this.datos.pantalla(actor, idLiquidacion);
    if (pantalla.liqInicialId !== idLiquidacion) {
      throw new NotFoundException({ error: 'La liquidación no existe.' });
    }
    const borrador = (await this.datos.borrador(idLiquidacion, null)) as Record<number, Obj>;
    const empleados: Record<string, ManualEmpleado> = {};
    for (const [id, b] of Object.entries(borrador)) {
      const horas: Partial<Record<Categoria, number>> = {};
      for (const c of CATEGORIAS) {
        const h = Number(b[c] ?? 0);
        if (h > 0) horas[c] = h;
      }
      const valores: Partial<Record<CampoManual, string>> = {};
      for (const k of VALORES_BORRADOR) {
        const v = montoSeguro(b[k]);
        if (v.mayorQue(Decimal.CERO)) valores[k] = v.toString();
      }
      const ajCrudo: unknown = b.ajusteDias;
      const aj: { dias?: unknown; motivo?: unknown } | null =
        ajCrudo !== null && typeof ajCrudo === 'object' ? ajCrudo : null;
      const decodificar = (lista: unknown): DetalleOcasional[] =>
        (Array.isArray(lista) ? (lista as Obj[]) : []).map((o) => ({
          concepto: typeof o.concepto === 'string' ? o.concepto : null,
          valor: montoSeguro(o.valor).toString(),
          cuenta: typeof o.cuenta === 'string' ? o.cuenta : null,
        }));
      empleados[id] = {
        horas,
        detalleHoras: (Array.isArray(b.heDetalle)
          ? b.heDetalle
          : []) as ManualEmpleado['detalleHoras'],
        valores,
        ajusteDias: aj && Number(aj.dias) > 0 ? Number(aj.dias) : undefined,
        ajusteMotivo: aj && typeof aj.motivo === 'string' ? aj.motivo : undefined,
        salario: typeof b.salary === 'string' && b.salary !== '' ? b.salary : undefined,
        bonosOcasionalesJson: decodificar(b.bonosOcasionalesJson),
        deduccionesOcasionalesJson: decodificar(b.deduccionesOcasionalesJson),
      };
    }
    // Los activos que no se guardaron en ella (excluidos antes, o nuevos) quedan excluidos.
    if (Object.keys(borrador).length) {
      for (const e of pantalla.aData) {
        if (!borrador[e.rowid]) empleados[String(e.rowid)] = { excluido: true };
      }
    }
    return {
      id: idLiquidacion,
      ref: pantalla.liqInicialRef,
      soloLectura: pantalla.liqInicialReadonly,
      anio: pantalla.yearInicial,
      mes: pantalla.mesInicial,
      periodo: pantalla.periodoInicial,
      centroCosto: pantalla.liqInicialCentroCosto,
      fechaPago: (pantalla.fechaPagoInicial || '').slice(0, 10),
      empleados,
    };
  }
}
