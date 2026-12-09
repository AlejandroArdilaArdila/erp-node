import { BadRequestException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import {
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
  'libranza',
] as const;
export type CampoManual = (typeof CAMPOS_MANUALES)[number];

/** Lo digitado para un empleado en la pantalla. */
export interface ManualEmpleado {
  /** Fuera de esta liquidación. */
  excluido?: boolean;
  /** Días quitados a mano (con su motivo, que guarda el historial). */
  ajusteDias?: number;
  horas?: Partial<Record<Categoria, number>>;
  detalleHoras?: Array<{ tipo: string; fecha?: string; horas: number }>;
  valores?: Partial<Record<CampoManual, string | number>>;
  /** Calcular la retención en la fuente con los valores de los catálogos del asistente. */
  retencion?: { catalogos?: CatalogosRetencion };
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
 * Liquidador en el servidor: arma la nómina del período (la pantalla de `nomina2.js` sin el
 * navegador) con `nomina/calculo` y las consultas que ya existen (empleados, novedades, vacaciones,
 * prima, intereses, recurrentes y retención). No escribe: el guardado sigue siendo `POST /nominas`.
 *
 * Pendiente (docs/nomina.md, N3d): las horas automáticas de turnos (prefetchRecargosRotativos) y las
 * libranzas del período (hoy se digitan como valor).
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
    const empleados = pantalla.aData.filter(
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
        Record<number, { bonosRecurrentes?: ValorJs; deduccionesRecurrentes?: ValorJs }>
      >,
    ]);

    const filas: FilaCalculada[] = [];
    for (const e of empleados) {
      const m = manuales[String(e.rowid)] ?? {};
      const diasBase = diasTrabajados(p, {
        fechaIngreso: (e.fechaingreso as string | null) ?? null,
        fechaRetiro: (e.dateemploymentend as string | null) ?? null,
      });
      const ajuste = Math.max(0, Number(m.ajusteDias) || 0);
      const diasPeriodo = Math.max(0, diasBase - ajuste);
      if (diasBase <= 0 && idLiquidacion === 0) continue;

      const conNovedades = aplicarNovedades(
        { salary: e.salary as ValorJs, diasPeriodo },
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
          salary: e.salary as ValorJs,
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
          periodSalary: e.salary,
          ispercent: e.withholdingpercent,
          tipo_contrato: e.id_contrato,
          payTerm: tipoNomina,
        });
        const ret = calcularRetencion(
          {
            ...(e as Obj),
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
        heDetalle: m.detalleHoras ?? [],
        ajusteDias: ajuste ? { dias: ajuste, periodo: `${inicioPeriodo}|${finPeriodo}` } : null,
      });
      if (retencion)
        fila.retencionJson = Object.fromEntries(
          Object.entries(retencion.detalle).map(([k, v]) => [k, texto(v)]),
        );
      filas.push({
        rowid: e.rowid,
        nombre: typeof e.nombre === 'string' ? e.nombre : '',
        fila,
        retencion: camino,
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
}
